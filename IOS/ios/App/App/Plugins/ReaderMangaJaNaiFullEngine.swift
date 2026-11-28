//
//  ReaderMangaJaNaiFullEngine.swift
//  App
//
//  Internal, GPU-free CPU tiling + strength blend for the pinned Android MangaJaNai
//  "Full" mode (novel-reader @ a9c3baa4):
//    • MangaJaNaiFull.kt L159-235 `enhance` — tiling loop L188-215, crop L193-196,
//      per-channel blend L202-209, scaled composition L212-213.
//    • MangaJaNaiTiles.readMangaJaNaiTile — clamped edge replication.
//    • MangaJaNaiFullRuntime.kt L20/L139 — the CPU base tile is 48 (only a passing GPU
//      probe raises `tile`; there is no GPU path on iOS, so 48 is the contract).
//
//  SCOPE — this file owns only the pure CPU page computation:
//    • fixed 48 core + 16 halo window (80 in / 160 out), no input downscale
//    • RGB Float32 NCHW packing, 2x core crop at halo*2
//    • original↔network linear blend at `strength`, un-rounded float, alpha preserved
//    • Android output bounds (MangaJaNai.outputSize) and its per-tile scaled blit
//    • cancel/progress polls where the authority polls them
//
//  DISTINCT FROM MOBILE — do not fold this into ReaderMangaJaNaiEngine.run:
//    • mobile lowers the plane (1400 edge / 900_000 px caps) and adds a residual
//      `(ai - low) * strength` on top of the full-detail original;
//    • Full never lowers the source, tiles the original resolution directly, and
//      blends the original toward the network value linearly. Tiles are 4x smaller
//      (48/16 vs 128/24) and the network is a 67_191_396 B FP32 ESRGAN graph.
//
//  REUSED, because they are the same contract: ReaderMangaJaNaiError,
//  ReaderMangaJaNaiPage, ReaderMangaJaNaiLimits (with Full caps below),
//  ReaderMangaJaNaiEngine.outputSize / .Control / .InputTensor / .OutputTensor /
//  .TileInfer / .byte(Double). The mobile geometry (128/24), its pack/crop/read
//  helpers and its banded residual are NOT reused — every stride differs.
//
//  NOT in scope, deliberately: ORT session creation, model download/verification,
//  file IO, plugin registration, Capacitor types, GPU/ncnn, status/localisation
//  strings, page locks, idle release. Inference arrives as one injected synchronous
//  closure over 1x3x80x80 -> 1x3x160x160 tensors; that closure is the whole seam a
//  plugin has to implement.
//
//  Also omitted on purpose: Android's capacity-1 tile cache (MangaJaNaiFull.kt L33).
//  It skips a network run for byte-identical 80x80 windows and never changes a
//  result, so dropping it costs throughput, not parity.
//
//  BUILD STATE: no Swift toolchain or iOS SDK exists on the authoring host, so this
//  file has NOT been compiled and no compiled or native parity is claimed. It is
//  checked by reading against the Kotlin above and
//  IOS/parity/fixtures/mangajanai-full.parity.json (fields mapped in the appendix).

// MARK: - Geometry
//
// Every number is a documented Android constant; the rest is derived, so the strides
// cannot drift from the fixture contract (48 / 16 / 80 / 96 / 160 / 32).

enum ReaderMangaJaNaiFullGeometry {
    /// `MangaJaNaiFullRuntime.tile` base value: the CPU path never raises it.
    static let tile = 48
    /// `MangaJaNaiFull.HALO` — smaller than mobile's 24 because the net is bigger.
    static let halo = 16
    /// Fixed 2x ESRGAN upscale.
    static let scale = 2
    /// 80: the clamped window handed to the network.
    static let side = tile + halo * 2
    /// 6_400 pixels / floats per input plane.
    static let sideArea = side * side
    /// 96: usable core inside the 2x output.
    static let coreSide = tile * scale
    /// 9_216 per cropped core plane.
    static let coreArea = coreSide * coreSide
    /// 160: network output edge.
    static let outputSide = side * scale
    /// 25_600: floats per output plane (Android spells this `area * 4`).
    static let outputPlaneArea = outputSide * outputSide
    /// 32: `HALO * 2`, the core offset inside the output (`haloOffsetInOutput`).
    static let haloOffset = halo * scale
    /// 19_200 floats: one 1x3x80x80 NCHW tensor.
    static let inputFloatCount = 3 * sideArea
    /// 76_800 floats: one 1x3x160x160 output (Android `area * 12`).
    static let outputFloatCount = 3 * outputPlaneArea
    /// 27_648 floats: one CHW 3x96x96 core.
    static let coreFloatCount = 3 * coreArea
    /// `MangaJaNaiFull.MODEL_BYTES`, recorded for the runtime layer; unused here.
    static let modelBytes = 67_191_396

    static func assertSelfConsistent() {
        precondition(side == 80 && sideArea == 6_400)
        precondition(coreSide == 96 && coreArea == 9_216)
        precondition(outputSide == 160 && outputPlaneArea == 25_600 && haloOffset == 32)
        precondition(inputFloatCount == 19_200 && outputFloatCount == 76_800)
        precondition(coreFloatCount == 27_648)
        precondition(outputPlaneArea == 4 * sideArea, "the crop plane stride depends on this")
        precondition(outputSide == side * scale && coreSide == tile * scale)
    }
}

// MARK: - Checked arithmetic

private enum FullCheck {
    @inline(__always)
    static func multiply(_ left: Int, _ right: Int, _ what: String) throws -> Int {
        let (value, overflow) = left.multipliedReportingOverflow(by: right)
        guard !overflow, value >= 0 else {
            throw ReaderMangaJaNaiError.limitExceeded("\(what): \(left) * \(right) overflows Int")
        }
        return value
    }
}

// MARK: - Per-tile geometry (the only place a tile's rect is computed)

/// One tile of the 48-grid over the *source* resolution (Full never lowers it).
/// Android `readMangaJaNaiTile(source, x, y, tileSize, HALO)` plus the L199-202 window.
struct ReaderMangaJaNaiFullTile: Equatable {
    let x: Int
    let y: Int
    /// Clamped source rect.
    let readLeft: Int
    let readTop: Int
    let readRight: Int
    let readBottom: Int
    /// Top-left of the clamped rect inside the 80x80 window (Kotlin `dx`, `dy`).
    let insetX: Int
    let insetY: Int
    let readWidth: Int
    let readHeight: Int
    /// 2x carry size: `min(48, source - origin) * 2` (Kotlin `tw`, `th`).
    let carryWidth: Int
    let carryHeight: Int

    var replicatedLeft: Int { insetX }
    var replicatedTop: Int { insetY }
    var replicatedRight: Int { ReaderMangaJaNaiFullGeometry.side - insetX - readWidth }
    var replicatedBottom: Int { ReaderMangaJaNaiFullGeometry.side - insetY - readHeight }

    init(x: Int, y: Int, width: Int, height: Int) {
        let tile = ReaderMangaJaNaiFullGeometry.tile
        let halo = ReaderMangaJaNaiFullGeometry.halo
        let readLeft = Swift.max(0, x - halo)
        let readTop = Swift.max(0, y - halo)
        let readRight = Swift.min(width, x + tile + halo)
        let readBottom = Swift.min(height, y + tile + halo)
        self.x = x
        self.y = y
        self.readLeft = readLeft
        self.readTop = readTop
        self.readRight = readRight
        self.readBottom = readBottom
        self.insetX = readLeft - x + halo
        self.insetY = readTop - y + halo
        self.readWidth = readRight - readLeft
        self.readHeight = readBottom - readTop
        self.carryWidth = Swift.min(tile, width - x) * ReaderMangaJaNaiFullGeometry.scale
        self.carryHeight = Swift.min(tile, height - y) * ReaderMangaJaNaiFullGeometry.scale
    }
}

// MARK: - Engine

enum ReaderMangaJaNaiFullEngine {

    // MARK: Reused seams

    typealias Control = ReaderMangaJaNaiEngine.Control
    typealias InputTensor = ReaderMangaJaNaiEngine.InputTensor
    typealias OutputTensor = ReaderMangaJaNaiEngine.OutputTensor
    typealias TileInfer = ReaderMangaJaNaiEngine.TileInfer

    /// Full has no downscale, so the "working" plane _is_ the page and the three
    /// working caps are inert (kept only so the shared `ReaderMangaJaNaiLimits` type
    /// is reused unchanged). The inference ceiling is the tile count of the largest
    /// square page that fits the page cap: 6000x6000 / 48^2 = 15_625, rounded up to
    /// 2^14. It only rejects pathological 1xN pages, where Full would otherwise queue
    /// hundreds of thousands of 80x80 runs.
    static let limits = ReaderMangaJaNaiLimits(
        maxPagePixels: 36_000_000,
        maxWorkingPixels: 36_000_000,
        maxWorkingEdge: 36_000_000,
        maxOutputPixels: 4_000_000,
        maxOutputEdge: 3_200,
        maxInferences: 16_384)

    // MARK: Grid

    /// `ceil(edge / 48)` in a non-overflowing quotient/remainder form.
    static func tilesAcross(_ edge: Int) -> Int {
        guard edge > 0 else { return 0 }
        let tile = ReaderMangaJaNaiFullGeometry.tile
        return edge / tile + (edge % tile == 0 ? 0 : 1)
    }

    // MARK: Tensor packing and crop

    /// `MangaJaNaiFull.pack`: R, G, B planes of `side * side` floats, byte / 255.
    static func packInput(tile: [UInt32], into input: inout [Float]) throws {
        let area = ReaderMangaJaNaiFullGeometry.sideArea
        guard tile.count == area else {
            throw ReaderMangaJaNaiError.invalidLength("tile has \(tile.count) pixels, expected \(area)")
        }
        guard input.count == ReaderMangaJaNaiFullGeometry.inputFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "input has \(input.count) floats, expected \(ReaderMangaJaNaiFullGeometry.inputFloatCount)")
        }
        for index in 0..<area {
            let pixel = tile[index]
            input[index] = Float((pixel >> 16) & 255) / 255
            input[area + index] = Float((pixel >> 8) & 255) / 255
            input[area * 2 + index] = Float(pixel & 255) / 255
        }
    }

    /// `MangaJaNaiFull.kt L193-196`: copy the 3x96x96 core out of the flat 1x3x160x160
    /// output. Plane stride 25_600 (`area * 4`), row stride 160 (`SIDE * 2`), in-plane
    /// offset 32 (`HALO * 2`).
    static func cropCore(output: [Float], into core: inout [Float]) throws {
        guard output.count == ReaderMangaJaNaiFullGeometry.outputFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "output has \(output.count) floats, expected \(ReaderMangaJaNaiFullGeometry.outputFloatCount)")
        }
        guard core.count == ReaderMangaJaNaiFullGeometry.coreFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "core has \(core.count) floats, expected \(ReaderMangaJaNaiFullGeometry.coreFloatCount)")
        }
        ReaderMangaJaNaiFullGeometry.assertSelfConsistent()
        output.withUnsafeBufferPointer { source in
            core.withUnsafeMutableBufferPointer { destination in
                guard let sourceBase = source.baseAddress,
                      let destinationBase = destination.baseAddress else { return }
                cropCore(output: sourceBase, into: destinationBase)
            }
        }
    }

    static func cropCore(output: UnsafePointer<Float>, into core: UnsafeMutablePointer<Float>) {
        let coreSide = ReaderMangaJaNaiFullGeometry.coreSide
        let coreArea = ReaderMangaJaNaiFullGeometry.coreArea
        let rowStride = ReaderMangaJaNaiFullGeometry.outputSide
        let planeStride = ReaderMangaJaNaiFullGeometry.outputPlaneArea
        let offset = ReaderMangaJaNaiFullGeometry.haloOffset
        for channel in 0..<3 {
            let plane = channel * planeStride
            for row in 0..<coreSide {
                let from = plane + (row + offset) * rowStride + offset
                core.advanced(by: channel * coreArea + row * coreSide)
                    .update(from: output.advanced(by: from), count: coreSide)
            }
        }
    }

    // MARK: Tile read with clamped edge replication

    /// `MangaJaNaiTiles.readMangaJaNaiTile`: one rectangular read of the clamped
    /// window, then the exact fill order (left/right of each read row, then the
    /// missing top rows, then the missing bottom rows). `target` is fully overwritten.
    static func readTile(
        _ page: ReaderMangaJaNaiPage,
        geometry: ReaderMangaJaNaiFullTile,
        into target: inout [UInt32]
    ) throws {
        let side = ReaderMangaJaNaiFullGeometry.side
        let area = ReaderMangaJaNaiFullGeometry.sideArea
        guard target.count == area else {
            throw ReaderMangaJaNaiError.invalidLength("tile has \(target.count) pixels, expected \(area)")
        }
        guard geometry.readWidth > 0, geometry.readHeight > 0 else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "empty read rect for tile \(geometry.x),\(geometry.y)")
        }
        guard geometry.readRight <= page.width, geometry.readBottom <= page.height,
              geometry.insetX >= 0, geometry.insetY >= 0,
              geometry.insetX + geometry.readWidth <= side,
              geometry.insetY + geometry.readHeight <= side else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "tile \(geometry.x),\(geometry.y) read rect exceeds \(page.width)x\(page.height)")
        }
        let pagePixels = try FullCheck.multiply(page.width, page.height, "page pixels")
        switch page.storage {
        case .argb32(let source):
            guard source.count == pagePixels else {
                throw ReaderMangaJaNaiError.invalidLength(
                    "page has \(source.count) pixels, expected \(pagePixels)")
            }
            source.withUnsafeBufferPointer { pixels in
                target.withUnsafeMutableBufferPointer { destination in
                    guard let sourceBase = pixels.baseAddress,
                          let destinationBase = destination.baseAddress else { return }
                    for row in 0..<geometry.readHeight {
                        let from = (geometry.readTop + row) * page.width + geometry.readLeft
                        let to = (geometry.insetY + row) * side + geometry.insetX
                        destinationBase.advanced(by: to)
                            .update(from: sourceBase.advanced(by: from), count: geometry.readWidth)
                    }
                }
            }
        case .planarRGB(let red, let green, let blue):
            red.withUnsafeBufferPointer { redPixels in
                green.withUnsafeBufferPointer { greenPixels in
                    blue.withUnsafeBufferPointer { bluePixels in
                        target.withUnsafeMutableBufferPointer { destination in
                            guard let redBase = redPixels.baseAddress,
                                  let greenBase = greenPixels.baseAddress,
                                  let blueBase = bluePixels.baseAddress,
                                  let destinationBase = destination.baseAddress else { return }
                            for row in 0..<geometry.readHeight {
                                let from = (geometry.readTop + row) * page.width + geometry.readLeft
                                let to = (geometry.insetY + row) * side + geometry.insetX
                                for column in 0..<geometry.readWidth {
                                    let index = from + column
                                    destinationBase[to + column] = 0xFF00_0000
                                        | (UInt32(redBase[index]) << 16)
                                        | (UInt32(greenBase[index]) << 8)
                                        | UInt32(blueBase[index])
                                }
                            }
                        }
                    }
                }
            }
        }
        target.withUnsafeMutableBufferPointer { buffer in
            replicateEdges(buffer, geometry: geometry)
        }
    }

    private static func replicateEdges(
        _ buffer: UnsafeMutableBufferPointer<UInt32>,
        geometry: ReaderMangaJaNaiFullTile
    ) {
        let side = ReaderMangaJaNaiFullGeometry.side
        guard let base = buffer.baseAddress else { return }
        for row in geometry.insetY..<(geometry.insetY + geometry.readHeight) {
            let rowBase = row * side
            if geometry.insetX > 0 {
                let value = base[rowBase + geometry.insetX]
                for column in 0..<geometry.insetX { base[rowBase + column] = value }
            }
            let rightStart = rowBase + geometry.insetX + geometry.readWidth
            let rightEnd = rowBase + side
            if rightStart < rightEnd {
                let value = base[rightStart - 1]
                for column in rightStart..<rightEnd { base[column] = value }
            }
        }
        if geometry.insetY > 0 {
            let first = geometry.insetY * side
            for row in 0..<geometry.insetY {
                base.advanced(by: row * side).update(from: base.advanced(by: first), count: side)
            }
        }
        let bottomStart = geometry.insetY + geometry.readHeight
        if bottomStart < side {
            let last = (bottomStart - 1) * side
            for row in bottomStart..<side {
                base.advanced(by: row * side).update(from: base.advanced(by: last), count: side)
            }
        }
    }

    // MARK: Blend (MangaJaNaiFull.kt L202-209)

    /// Android's per-pixel composition, written literally:
    ///   original = sourceTile[(row/2 + HALO) * SIDE + col/2 + HALO]
    ///   to       = core[channel * coreArea + i].coerceIn(0, 1) * 255      // un-rounded
    ///   out      = (from + (to - from) * strength).roundToInt()           // Float32
    /// Alpha is taken from `original` (`and -0x1000000`), never from the network.
    /// `blended` uses the 96-wide core stride, exactly like Android's `pixels` array.
    static func blend(
        tile: [UInt32],
        core: [Float],
        geometry: ReaderMangaJaNaiFullTile,
        strength: Float,
        into blended: inout [UInt32]
    ) throws {
        let side = ReaderMangaJaNaiFullGeometry.side
        let halo = ReaderMangaJaNaiFullGeometry.halo
        let coreSide = ReaderMangaJaNaiFullGeometry.coreSide
        let coreArea = ReaderMangaJaNaiFullGeometry.coreArea
        guard tile.count == ReaderMangaJaNaiFullGeometry.sideArea else {
            throw ReaderMangaJaNaiError.invalidLength("tile has \(tile.count) pixels, expected 6400")
        }
        guard core.count == ReaderMangaJaNaiFullGeometry.coreFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "core has \(core.count) floats, expected \(ReaderMangaJaNaiFullGeometry.coreFloatCount)")
        }
        guard blended.count == coreArea else {
            throw ReaderMangaJaNaiError.invalidLength("blended has \(blended.count) pixels, expected \(coreArea)")
        }
        guard geometry.carryWidth > 0, geometry.carryHeight > 0,
              geometry.carryWidth <= coreSide, geometry.carryHeight <= coreSide else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "carry window \(geometry.carryWidth)x\(geometry.carryHeight) does not fit the core")
        }
        // Kotlin `strength.coerceIn(0f, 1f)`; a non-finite strength disables the
        // correction instead of poisoning every pixel (same rule as the mobile engine).
        let amount = strength.isFinite ? Swift.min(Swift.max(strength, 0), 1) : 0
        // Android raises on the first non-finite `value` it touches (L206). For a
        // rectangular carry window that is exactly "any non-finite in the wrapped
        // 3 x th x tw region", so one cheap sweep replaces a per-pixel check.
        for channel in 0..<3 {
            let plane = channel * coreArea
            for row in 0..<geometry.carryHeight {
                let base = plane + row * coreSide
                for column in 0..<geometry.carryWidth where !core[base + column].isFinite {
                    throw ReaderMangaJaNaiError.nonFiniteOutput(
                        "tile \(geometry.x),\(geometry.y) channel \(channel) is not finite "
                            + "at \(column),\(row)")
                }
            }
        }
        for row in 0..<geometry.carryHeight {
            let coreRow = row * coreSide
            let sourceRow = (row / 2 + halo) * side + halo
            for column in 0..<geometry.carryWidth {
                let index = coreRow + column
                let original = tile[sourceRow + column / 2]
                var pixel = original & 0xFF00_0000
                for channel in 0..<3 {
                    let shift = 16 - channel * 8
                    let from = Float((original >> UInt32(shift)) & 255)
                    let to = Swift.min(Swift.max(core[channel * coreArea + index], 0), 1) * 255
                    let total = from + (to - from) * amount
                    let rounded = (total + 0.5).rounded(.down)
                    let channelByte = Swift.min(Swift.max(rounded, 0), 255)
                    pixel |= UInt32(channelByte) << UInt32(shift)
                }
                blended[index] = pixel
            }
        }
    }

    // MARK: Composition into the Android-sized output

    /// Android draws each tile's `tw x th` window into `output` at
    /// `RectF(x * sx, y * sy, (x + tw/2) * sx, (y + th/2) * sy)` with
    /// `sx = width / source.width`. At an exact 2x page that rect is integral and the
    /// draw is a 1:1 row copy; otherwise `outputSize`'s 3200-edge / 4 Mpixel caps have
    /// shrunk the page and Canvas resamples (bilinear, clamped edges).
    private static func composite(
        tile: [UInt32],
        geometry: ReaderMangaJaNaiFullTile,
        into output: inout [UInt32],
        outputWidth: Int,
        outputHeight: Int,
        scaleX: Double,
        scaleY: Double,
        exactDouble: Bool
    ) throws {
        let coreSide = ReaderMangaJaNaiFullGeometry.coreSide
        guard tile.count == ReaderMangaJaNaiFullGeometry.coreArea else {
            throw ReaderMangaJaNaiError.invalidLength("blended has \(tile.count) pixels, expected 9216")
        }
        try tile.withUnsafeBufferPointer { source in
            try output.withUnsafeMutableBufferPointer { destination in
                guard let tileBase = source.baseAddress, let outputBase = destination.baseAddress else {
                    throw ReaderMangaJaNaiError.invalidLength("composite buffers are empty")
                }
                if exactDouble {
                    try blitDirect(
                        tile: tileBase,
                        tileStride: coreSide,
                        width: geometry.carryWidth,
                        height: geometry.carryHeight,
                        output: outputBase,
                        outputWidth: outputWidth,
                        outputHeight: outputHeight,
                        outputX: geometry.x * ReaderMangaJaNaiFullGeometry.scale,
                        outputY: geometry.y * ReaderMangaJaNaiFullGeometry.scale)
                } else {
                    try blitScaled(
                        tile: tileBase,
                        tileStride: coreSide,
                        width: geometry.carryWidth,
                        height: geometry.carryHeight,
                        output: outputBase,
                        outputWidth: outputWidth,
                        outputHeight: outputHeight,
                        left: Double(geometry.x) * scaleX,
                        top: Double(geometry.y) * scaleY,
                        right: (Double(geometry.x) + Double(geometry.carryWidth) / 2) * scaleX,
                        bottom: (Double(geometry.y) + Double(geometry.carryHeight) / 2) * scaleY)
                }
            }
        }
    }

    private static func blitDirect(
        tile: UnsafePointer<UInt32>,
        tileStride: Int,
        width: Int,
        height: Int,
        output: UnsafeMutablePointer<UInt32>,
        outputWidth: Int,
        outputHeight: Int,
        outputX: Int,
        outputY: Int
    ) throws {
        guard width > 0, height > 0, width <= tileStride,
              outputX >= 0, outputY >= 0,
              outputX <= outputWidth - width, outputY <= outputHeight - height else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "full tile window \(width)x\(height) at \(outputX),\(outputY) does not fit "
                    + "\(outputWidth)x\(outputHeight)")
        }
        for row in 0..<height {
            let to = (outputY + row) * outputWidth + outputX
            output.advanced(by: to)
                .update(from: tile.advanced(by: row * tileStride), count: width)
        }
    }

    private static func blitScaled(
        tile: UnsafePointer<UInt32>,
        tileStride: Int,
        width: Int,
        height: Int,
        output: UnsafeMutablePointer<UInt32>,
        outputWidth: Int,
        outputHeight: Int,
        left: Double,
        top: Double,
        right: Double,
        bottom: Double
    ) throws {
        let destinationWidth = right - left
        let destinationHeight = bottom - top
        guard width > 0, height > 0, width <= tileStride,
              destinationWidth > 0, destinationHeight > 0,
              left.isFinite, top.isFinite, right.isFinite, bottom.isFinite,
              left > -1, top > -1,
              right < Double(outputWidth) + 1, bottom < Double(outputHeight) + 1 else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "full tile destination rect is outside \(outputWidth)x\(outputHeight)")
        }
        // Android clips the destination rect to the bitmap; `Canvas` covers the pixel
        // whose centre falls inside [left, right) x [top, bottom).
        let x0 = Swift.max(0, Swift.min(outputWidth, Int((left - 0.5).rounded(.up))))
        let x1 = Swift.max(0, Swift.min(outputWidth, Int((right - 0.5).rounded(.up))))
        let y0 = Swift.max(0, Swift.min(outputHeight, Int((top - 0.5).rounded(.up))))
        let y1 = Swift.max(0, Swift.min(outputHeight, Int((bottom - 0.5).rounded(.up))))
        guard x0 < x1, y0 < y1 else { return }
        let scaleX = Double(width) / destinationWidth
        let scaleY = Double(height) / destinationHeight
        for y in y0..<y1 {
            let fy = (Double(y) + 0.5 - top) * scaleY - 0.5
            let rowBase = y * outputWidth
            for x in x0..<x1 {
                let fx = (Double(x) + 0.5 - left) * scaleX - 0.5
                output[rowBase + x] = sample(
                    tile, tileStride: tileStride, width: width, height: height, fx: fx, fy: fy)
            }
        }
    }

    /// Pixel-centre bilinear with clamped edges over the tile window only (the tile
    /// bitmap's `tw x th` source rect), rounding half up through the engine's shared
    /// `byte(_: Double)`. Alpha interpolates with the colour channels; every source
    /// here is opaque unless the caller's page carried alpha.
    @inline(__always)
    private static func sample(
        _ tile: UnsafePointer<UInt32>,
        tileStride: Int,
        width: Int,
        height: Int,
        fx: Double,
        fy: Double
    ) -> UInt32 {
        let x0 = Int(fx.rounded(.down))
        let y0 = Int(fy.rounded(.down))
        let tx = fx - Double(x0)
        let ty = fy - Double(y0)
        let xa = Swift.min(Swift.max(x0, 0), width - 1)
        let xb = Swift.min(Swift.max(x0 + 1, 0), width - 1)
        let ya = Swift.min(Swift.max(y0, 0), height - 1)
        let yb = Swift.min(Swift.max(y0 + 1, 0), height - 1)
        let p00 = tile[ya * tileStride + xa]
        let p10 = tile[ya * tileStride + xb]
        let p01 = tile[yb * tileStride + xa]
        let p11 = tile[yb * tileStride + xb]
        let w00 = (1 - tx) * (1 - ty)
        let w10 = tx * (1 - ty)
        let w01 = (1 - tx) * ty
        let w11 = tx * ty
        func channel(_ shift: UInt32) -> UInt32 {
            ReaderMangaJaNaiEngine.byte(
                Double((p00 >> shift) & 255) * w00
                    + Double((p10 >> shift) & 255) * w10
                    + Double((p01 >> shift) & 255) * w01
                    + Double((p11 >> shift) & 255) * w11)
        }
        return (channel(24) << 24) | (channel(16) << 16) | (channel(8) << 8) | channel(0)
    }

    // MARK: Run

    struct PageResult {
        let width: Int
        let height: Int
        /// `0xAARRGGBB`, `width x height`, row-major, alpha preserved from the page.
        let argb: [UInt32]
        let tileCount: Int
        let inferenceCount: Int
    }

    /// One whole-page Full pass (Kotlin `enhance` with the model/engine/status/idle
    /// layers removed).
    ///
    /// - `page`: the original-resolution, already-oriented page. Full never lowers it;
    ///   there is deliberately no "working plane" parameter.
    /// - `infer`: called once per tile, row-major (`y` outer then `x`), with a
    ///   1x3x80x80 input view and a 1x3x160x160 output view to fill.
    ///
    /// Cancellation is polled once per tile, exactly where Kotlin calls `cancelled()`
    /// (L189). Full defines no deadline of its own, so `Control`'s optional deadline is
    /// honoured only if the caller supplies one.
    static func run(
        page: ReaderMangaJaNaiPage,
        strength: Float,
        limits: ReaderMangaJaNaiLimits = ReaderMangaJaNaiFullEngine.limits,
        control: Control = Control(),
        infer: TileInfer
    ) throws -> PageResult {
        ReaderMangaJaNaiFullGeometry.assertSelfConsistent()
        let pagePixels = try FullCheck.multiply(page.width, page.height, "page pixels")
        guard pagePixels <= limits.maxPagePixels else {
            throw ReaderMangaJaNaiError.limitExceeded(
                "page \(page.width)x\(page.height) = \(pagePixels) px exceeds \(limits.maxPagePixels)")
        }

        // Android `MangaJaNai.outputSize(source.width, source.height)`: at most 2x,
        // 3200 edge, 4_000_000 pixels — reused, not re-derived.
        let out = ReaderMangaJaNaiEngine.outputSize(width: page.width, height: page.height)
        let outputPixels = try FullCheck.multiply(out.width, out.height, "output pixels")
        guard Swift.max(out.width, out.height) <= limits.maxOutputEdge,
              outputPixels <= limits.maxOutputPixels else {
            throw ReaderMangaJaNaiError.limitExceeded(
                "output \(out.width)x\(out.height) exceeds the documented Android caps")
        }

        let total = try FullCheck.multiply(
            tilesAcross(page.width), tilesAcross(page.height), "tile count")
        guard total > 0 else {
            throw ReaderMangaJaNaiError.invalidDimensions("page produced no tiles")
        }
        guard total <= limits.maxInferences else {
            throw ReaderMangaJaNaiError.limitExceeded(
                "grid \(total) exceeds \(limits.maxInferences) inferences")
        }

        let scaleX = Double(out.width) / Double(page.width)
        let scaleY = Double(out.height) / Double(page.height)
        let exactDouble = scaleX == 2 && scaleY == 2

        // Bounded scratch (Android's own buffers, 48/16 sizes):
        //   sourceTile   6_400 UInt32 ( 25_600 B)
        //   input       19_200 Float  ( 76_800 B)
        //   output      76_800 Float  (307_200 B)
        //   core        27_648 Float  (110_592 B)
        //   blended      9_216 UInt32 ( 36_864 B)
        var sourceTile = [UInt32](repeating: 0, count: ReaderMangaJaNaiFullGeometry.sideArea)
        var input = [Float](repeating: 0, count: ReaderMangaJaNaiFullGeometry.inputFloatCount)
        var output = [Float](repeating: 0, count: ReaderMangaJaNaiFullGeometry.outputFloatCount)
        var core = [Float](repeating: 0, count: ReaderMangaJaNaiFullGeometry.coreFloatCount)
        var blended = [UInt32](repeating: 0, count: ReaderMangaJaNaiFullGeometry.coreArea)
        // Android's `Bitmap.createBitmap` is zero-filled; any pixel no tile reaches
        // stays transparent (only possible with a sub-1x capped output).
        var argb = [UInt32](repeating: 0, count: outputPixels)

        var completed = 0
        var inferences = 0
        var lastPercent = -1

        var y = 0
        while y < page.height {
            var x = 0
            while x < page.width {
                try control.check()
                let geometry = ReaderMangaJaNaiFullTile(
                    x: x, y: y, width: page.width, height: page.height)
                try readTile(page, geometry: geometry, into: &sourceTile)
                try packInput(tile: sourceTile, into: &input)
                try input.withUnsafeBufferPointer { inputBuffer in
                    try output.withUnsafeMutableBufferPointer { outputBuffer in
                        guard let inputBase = inputBuffer.baseAddress,
                              let outputBase = outputBuffer.baseAddress else {
                            throw ReaderMangaJaNaiError.invalidLength("tensor views are empty")
                        }
                        try infer(
                            InputTensor(
                                planes: inputBase,
                                side: ReaderMangaJaNaiFullGeometry.side,
                                sideArea: ReaderMangaJaNaiFullGeometry.sideArea),
                            OutputTensor(
                                planes: outputBase,
                                side: ReaderMangaJaNaiFullGeometry.outputSide,
                                sideArea: ReaderMangaJaNaiFullGeometry.outputPlaneArea))
                    }
                }
                inferences += 1
                try cropCore(output: output, into: &core)
                try blend(
                    tile: sourceTile, core: core, geometry: geometry,
                    strength: strength, into: &blended)
                try composite(
                    tile: blended, geometry: geometry, into: &argb,
                    outputWidth: out.width, outputHeight: out.height,
                    scaleX: scaleX, scaleY: scaleY, exactDouble: exactDouble)

                completed += 1
                let percent = completed * 100 / total
                if percent != lastPercent {
                    lastPercent = percent
                    control.progress(percent)
                }
                x += ReaderMangaJaNaiFullGeometry.tile
            }
            y += ReaderMangaJaNaiFullGeometry.tile
        }

        return PageResult(
            width: out.width,
            height: out.height,
            argb: argb,
            tileCount: total,
            inferenceCount: inferences)
    }
}

// MARK: - Appendix: fixture mapping
//
// IOS/parity/fixtures/mangajanai-full.parity.json is the contract. Page 48x48
// (seed 1592590577, splitmix64 high bytes, HWC RGB), strength 0.6, one tile.
//
// fixture field                         symbol in this file
// ------------------------------------  --------------------------------------------
// contract.tile / halo / side           ReaderMangaJaNaiFullGeometry.tile/halo/side
// contract.coreSide                     .coreSide (96)
// contract.haloOffsetInOutput           .haloOffset (32)
// contract.layout/normalize             packInput(): input[i], input[area+i], input[2*area+i]
// tile.read.{left,top,right,bottom,     ReaderMangaJaNaiFullTile.readLeft/readTop/
//   dx,dy,width,height}                   readRight/readBottom/insetX/insetY/readWidth/readHeight
// tile.read.replicatedLeft/Top/Right/   .replicatedLeft/.replicatedTop/.replicatedRight/
//   Bottom                                .replicatedBottom (all 16 at 0,0)
// tile.input.shape 1x3x80x80            InputTensor(side: 80, sideArea: 6_400)
// tile.expected.shape 1x3x160x160       OutputTensor(side: 160, sideArea: 25_600)
// core.crop.planeStride 25_600          outputPlaneArea == 4 * sideArea
// core.crop.rowStride 160               outputSide
// core.crop.offsetRow/Column 32         haloOffset
// core.samples (CHW 3x96x96)            cropCore(): core[c * coreArea + row * 96 + column]
// blend.samples source                  sourceTile[(row/2 + 16) * 80 + col/2 + 16]
// blend.samples to                      min(max(core[…], 0), 1) * 255 — un-rounded
// blend.samples value                   blend(): floor(from + (to - from) * 0.6 + 0.5)
// page.output 96x96                     ReaderMangaJaNaiEngine.outputSize(48, 48), 2x exact
// page.grid.columns/rows/inferences 1   tilesAcross(48) == 1 each
// blend.digests                         reference only, "reported, not gated"
//
// Evidence guidance for a harness: this file is source-only on Windows. The 8-bit
// blend samples are integer-exact and can be recomputed by hand from the fixture's
// `source` / `unrounded` fields without running Swift; nothing here is a claim that
// the file compiled or that a device produced these bytes.
