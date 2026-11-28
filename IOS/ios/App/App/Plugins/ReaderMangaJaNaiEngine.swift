//
//  ReaderMangaJaNaiEngine.swift
//  App
//
//  Internal, GPU-free port of the pinned Android MangaJaNai mobile page pipeline
//  (novel-reader @ a9c3baa4: MangaJaNai.kt / MangaJaNaiTiles.kt / MangaJaNaiMobile.kt).
//
//  SCOPE — this file owns, and only owns, the working-plane computation:
//    • working/output size policy             (MangaJaNai.kt L133-136, MangaJaNaiMobile.kt L12-23)
//    • 128 core + 24 halo clamped tile read   (MangaJaNaiTiles.readMangaJaNaiTile)
//    • RGB Float32 NCHW packing               (MangaJaNai.enhance.packInput)
//    • 2x halo*2 core crop from 3x352x352     (MangaJaNai.kt L206-209)
//    • Swift-owned 2x seam assembly           (MangaJaNai.kt L214-222)
//    • banded original-detail residual blend   (MangaJaNaiMobile.combineMangaJaNaiDetail)
//    • cancel/deadline/progress polls around the above
//
//  NOT in scope, deliberately: plugin registration, Capacitor types, ORT, model
//  download/verification, assets, bounded-session policy, UI, status/localisation
//  strings, page locks, idle release, and the deadline/penalize bookkeeping that
//  belongs to the runtime. Inference arrives as one injected synchronous closure —
//  that closure is the entire seam an ORT-backed plugin has to implement.
//
//  ACCESS — `internal` throughout. This is a private app engine in the App target,
//  so there is no reason to export the geometry table, the tile grid, the
//  pointer-taking kernels or the pure fixture helpers beyond the module. The
//  contract a plugin in this target may use is only:
//    ReaderMangaJaNaiError, ReaderMangaJaNaiPage (+ .Storage),
//    ReaderMangaJaNaiLimits, ReaderMangaJaNaiEngine.Control/.InputTensor/
//    .OutputTensor/.TileInfer/.PageResult, .run(...), .mobileInputSize(...),
//    .neuralBudgetNanoseconds(...), .tileBudget(...).
//  Everything else is an implementation detail and may change freely.
//
//  BUILD STATE: written against the pinned Kotlin, the TS port in
//  IOS/src/core/comic/{mangaJaNai,mangaJaNaiTiles,mangaJaNaiMobile}.ts, and
//  IOS/parity/fixtures/mangajanai-span-mobile-image.parity.json. No Swift compiler
//  or iOS SDK exists on the authoring host, so this file has NOT been compiled and
//  no compiled or native parity is claimed. The appendix maps fixture fields.
//

import Dispatch

// MARK: - Errors

enum ReaderMangaJaNaiError: Error, Equatable, CustomStringConvertible {
    /// A dimension is non-positive, or a value is not on the tile grid.
    case invalidDimensions(String)
    /// A buffer's element count does not match the geometry it is used with.
    case invalidLength(String)
    /// A checked computation would exceed a documented mobile budget.
    case limitExceeded(String)
    /// The backend produced a non-finite value inside the cropped core.
    case nonFiniteOutput(String)
    /// `Control.isCancelled()` returned true between tiles.
    case cancelled
    /// `Control.deadlineUptimeNanoseconds` had already passed between tiles.
    case deadlineExceeded

    var description: String {
        switch self {
        case .invalidDimensions(let detail):
            return "MangaJaNai geometry: \(detail)"
        case .invalidLength(let detail):
            return "MangaJaNai buffer: \(detail)"
        case .limitExceeded(let detail):
            return "MangaJaNai budget: \(detail)"
        case .nonFiniteOutput(let detail):
            return "MangaJaNai output: \(detail)"
        case .cancelled:
            return "MangaJaNai cancelled"
        case .deadlineExceeded:
            return "MangaJaNai deadline exceeded"
        }
    }
}

// MARK: - Checked arithmetic

private enum MjnCheck {
    @inline(__always)
    static func multiply(_ left: Int, _ right: Int, _ what: String) throws -> Int {
        let (value, overflow) = left.multipliedReportingOverflow(by: right)
        guard !overflow, value >= 0 else {
            throw ReaderMangaJaNaiError.limitExceeded("\(what): \(left) * \(right) overflows Int")
        }
        return value
    }

    @inline(__always)
    static func positive(_ value: Int, _ what: String) throws -> Int {
        guard value > 0 else {
            throw ReaderMangaJaNaiError.invalidDimensions("\(what) must be > 0, got \(value)")
        }
        return value
    }
}

// MARK: - Contract constants
//
// Every number is a documented Android constant. `side` is derived from tile and
// halo, and every other stride from those, so the geometry cannot drift from the
// fixture contract.

enum ReaderMangaJaNaiGeometry {
    /// `MangaJaNai.TILE`
    static let tile = 128
    /// `MangaJaNai.HALO`
    static let halo = 24
    /// Fixed network upscale baked into the SPAN mobile graph.
    static let scale = 2
    /// `MangaJaNai.SIDE` = 176: the clamped window handed to the network.
    static let side = tile + halo * 2
    /// 30_976 pixels / floats per input plane.
    static let sideArea = side * side
    /// `TILE * 2` = 256: the usable core inside the 2x output.
    static let coreSide = tile * scale
    /// 65_536 per cropped core plane.
    static let coreArea = coreSide * coreSide
    /// 352: network output edge (`SIDE * 2`).
    static let outputSide = side * scale
    /// 123_904: floats per output plane. Android addresses the flat output as
    /// `c * area * 4 + (row + HALO*2) * SIDE * 2 + HALO*2`, and `area * 4` is
    /// exactly `(2 * SIDE)^2 == outputPlaneArea`.
    static let outputPlaneArea = outputSide * outputSide
    /// 48: `HALO * 2`, the core's row/column offset inside the output.
    static let haloOffset = halo * scale
    /// 92_928 floats: one 1x3x176x176 NCHW tensor.
    static let inputFloatCount = 3 * sideArea
    /// 371_712 floats: one 1x3x352x352 output (Android `area * 12`).
    static let outputFloatCount = 3 * outputPlaneArea
    /// 196_608 floats: one CHW 3x256x256 core.
    static let coreFloatCount = 3 * coreArea
    /// `MangaJaNai.MODEL_BYTES`, recorded for the runtime layer; unused here.
    static let modelBytes = 1_673_288

    static func assertSelfConsistent() {
        precondition(
            outputPlaneArea == 4 * sideArea,
            "4 * SIDE * SIDE must equal (2 * SIDE)^2; the crop plane stride depends on it")
        precondition(outputSide == side * scale && coreSide == tile * scale)
        precondition(inputFloatCount == 3 * sideArea && coreFloatCount == 3 * coreArea)
    }
}

// MARK: - Budgets
//
// Derived from the Android mobile caps rather than invented per page:
//   working edge <= 1400, working area <= 900_000  (MangaJaNaiMobile.mangaMobileInputSize)
//   output edge  <= 3200, output area  <= 4_000_000 (MangaJaNai.outputSize)
//   grid         <= ceil(1400/128)^2 = 121 inferences
// `maxPagePixels` is the one bound Android does not state (it accepts any Bitmap).
// 36_000_000 covers a full 600 dpi A4 scan (4961 x 7016 = 34_806_376) and bounds the
// caller's page plus the single 2x neural raster.

struct ReaderMangaJaNaiLimits {
    var maxPagePixels: Int
    var maxWorkingPixels: Int
    var maxWorkingEdge: Int
    var maxOutputPixels: Int
    var maxOutputEdge: Int
    var maxInferences: Int

    init(
        maxPagePixels: Int = 36_000_000,
        maxWorkingPixels: Int = 900_000,
        maxWorkingEdge: Int = 1_400,
        maxOutputPixels: Int = 4_000_000,
        maxOutputEdge: Int = 3_200,
        maxInferences: Int = 121
    ) {
        self.maxPagePixels = maxPagePixels
        self.maxWorkingPixels = maxWorkingPixels
        self.maxWorkingEdge = maxWorkingEdge
        self.maxOutputPixels = maxOutputPixels
        self.maxOutputEdge = maxOutputEdge
        self.maxInferences = maxInferences
    }

    static let mobile = ReaderMangaJaNaiLimits()

    /// Engine-owned peak for the worst legal page, excluding the caller's page and
    /// any backend tensors. Neural is the dominant term: a 1400x1400 working plane
    /// becomes a 2800x2800 ARGB raster, i.e. 7_840_000 px, not 3_600_000.
    ///   scratch   3_679_232 B (tile 123_904 + input 371_712 + output 1_486_848
    ///                          + core 786_432 + cached 786_432 + key 123_904)
    ///   neural   31_360_000 B (2 * 1400 x 2 * 1400 = 7_840_000 px, ARGB)
    ///   output   16_000_000 B (4_000_000 px, ARGB)
    ///   bands     1_228_800 B (2 x 3200 x 48, ARGB)
    ///   working   3_600_000 B (900_000 px, ARGB)
    static let enginePeakBytes = 55_868_032
}

// MARK: - Page input: already oriented, already plane-backed

/// A decoded page in the orientation the reader will display. Rotation and decode
/// are the caller's job; this type never guesses an orientation and never resizes
/// on ingest.
///
/// Two storages are accepted so the caller hands over exactly what it has:
///   • `.argb32` — Android `ARGB_8888` order (`0xAARRGGBB`); alpha is ignored and
///     forced to `0xFF` everywhere this file writes pixels.
///   • `.planarRGB` — the three `UInt8` planes, which is what a lowered working
///     plane usually already is. It still normalises through ARGB per tile so there
///     is exactly one packing path (`packInput`).
struct ReaderMangaJaNaiPage {
    enum Storage {
        case argb32([UInt32])
        case planarRGB(red: [UInt8], green: [UInt8], blue: [UInt8])
    }

    let width: Int
    let height: Int
    let storage: Storage

    init(width: Int, height: Int, argb32: [UInt32]) throws {
        _ = try MjnCheck.positive(width, "page width")
        _ = try MjnCheck.positive(height, "page height")
        let count = try MjnCheck.multiply(width, height, "page pixels")
        guard argb32.count == count else {
            throw ReaderMangaJaNaiError.invalidLength(
                "argb32 has \(argb32.count) pixels, expected \(count) for \(width)x\(height)")
        }
        self.width = width
        self.height = height
        self.storage = .argb32(argb32)
    }

    init(width: Int, height: Int, red: [UInt8], green: [UInt8], blue: [UInt8]) throws {
        _ = try MjnCheck.positive(width, "page width")
        _ = try MjnCheck.positive(height, "page height")
        let count = try MjnCheck.multiply(width, height, "page pixels")
        guard red.count == count, green.count == count, blue.count == count else {
            throw ReaderMangaJaNaiError.invalidLength(
                "planar planes are \(red.count)/\(green.count)/\(blue.count), expected \(count)")
        }
        self.width = width
        self.height = height
        self.storage = .planarRGB(red: red, green: green, blue: blue)
    }

    /// Truncating hand-off with no element copy; used for the neural raster so the
    /// same resampler can be reused without a page-sized duplicate.
    init(width: Int, height: Int, sharing argb32: [UInt32]) {
        self.width = width
        self.height = height
        self.storage = .argb32(argb32)
    }
}

// MARK: - Per-tile geometry (single source of truth)

/// One tile of the working grid. Every derived number the pipeline needs lives here,
/// so the read rect, the clamp fill, the 2x placement and the fixture expectations
/// cannot disagree.
struct ReaderMangaJaNaiTileGeometry: Equatable {
    /// Grid origin in working-plane space (a multiple of `TILE`).
    let x: Int
    let y: Int
    /// Clamped source rect (`Bitmap.getPixels` rect).
    let readLeft: Int
    let readTop: Int
    let readRight: Int
    let readBottom: Int
    /// Top-left of the clamped rect inside the 176x176 window (Kotlin `dx`, `dy`).
    let insetX: Int
    let insetY: Int
    let readWidth: Int
    let readHeight: Int
    /// 2x carry size: `min(TILE, working - origin) * 2`.
    let carryWidth: Int
    let carryHeight: Int

    var replicatedLeft: Int { insetX }
    var replicatedTop: Int { insetY }
    var replicatedRight: Int { ReaderMangaJaNaiGeometry.side - insetX - readWidth }
    var replicatedBottom: Int { ReaderMangaJaNaiGeometry.side - insetY - readHeight }
    /// Placement in the 2x neural raster.
    var outputX: Int { x * ReaderMangaJaNaiGeometry.scale }
    var outputY: Int { y * ReaderMangaJaNaiGeometry.scale }

    /// The only place a tile's geometry is computed.
    init(x: Int, y: Int, workingWidth: Int, workingHeight: Int) {
        let tile = ReaderMangaJaNaiGeometry.tile
        let halo = ReaderMangaJaNaiGeometry.halo
        let readLeft = Swift.max(0, x - halo)
        let readTop = Swift.max(0, y - halo)
        let readRight = Swift.min(workingWidth, x + tile + halo)
        let readBottom = Swift.min(workingHeight, y + tile + halo)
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
        self.carryWidth = Swift.min(tile, workingWidth - x) * ReaderMangaJaNaiGeometry.scale
        self.carryHeight = Swift.min(tile, workingHeight - y) * ReaderMangaJaNaiGeometry.scale
    }
}

// MARK: - Engine

enum ReaderMangaJaNaiEngine {

    // MARK: Sizing policy — the only implementations of these formulas

    /// `MangaJaNaiMobile.mangaMobileInputSize`. Two composed caps — absolute edge
    /// (1400) and area (900_000) — then a 0.93 shrink loop until the grid fits
    /// `tileBudget`. The first resize rounds half up; the loop truncates, and mixing
    /// the two would change results (1400x1400 with budget 512: 949 vs 948).
    /// Kotlin's `Long` tile product stays exact in `Int` because the caps bound both
    /// edges by 1400.
    static func mobileInputSize(
        width: Int,
        height: Int,
        tileBudget: Int
    ) -> (width: Int, height: Int) {
        guard width > 0, height > 0 else { return (Swift.max(1, width), Swift.max(1, height)) }
        let edgeCap = 1_400.0 / Double(Swift.max(width, height))
        let areaCap = (900_000.0 / (Double(width) * Double(height))).squareRoot()
        let scale = Swift.min(1.0, Swift.min(edgeCap, areaCap))
        var scaledWidth = Swift.max(1, roundHalfUp(Double(width) * scale))
        var scaledHeight = Swift.max(1, roundHalfUp(Double(height) * scale))
        let budget = Swift.max(1, tileBudget)
        while tilesAcross(scaledWidth) * tilesAcross(scaledHeight) > budget {
            scaledWidth = Swift.max(1, Int(Double(scaledWidth) * 0.93))
            scaledHeight = Swift.max(1, Int(Double(scaledHeight) * 0.93))
        }
        return (scaledWidth, scaledHeight)
    }

    /// `MangaJaNai.outputSize`: at most 2x, 3200 edge, 4_000_000 pixels. A very large
    /// page therefore yields an output *smaller* than the source — the pinned
    /// Android behaviour, not a bug to fix here.
    static func outputSize(width: Int, height: Int) -> (width: Int, height: Int) {
        guard width > 0, height > 0 else { return (Swift.max(1, width), Swift.max(1, height)) }
        let edgeCap = 3_200.0 / Double(Swift.max(width, height))
        let areaCap = (4_000_000.0 / (Double(width) * Double(height))).squareRoot()
        let scale = Swift.min(2.0, Swift.min(edgeCap, areaCap))
        return (
            Swift.max(1, roundHalfUp(Double(width) * scale)),
            Swift.max(1, roundHalfUp(Double(height) * scale)))
    }

    /// `ceil(edge / TILE)` as a non-overflowing quotient/remainder form, so an
    /// caller passing an absurd edge gets a big number rather than a trap.
    static func tilesAcross(_ edge: Int) -> Int {
        guard edge > 0 else { return 0 }
        let tile = ReaderMangaJaNaiGeometry.tile
        return edge / tile + (edge % tile == 0 ? 0 : 1)
    }

    /// The full grid, row-major, y outer then x inner — the Android inference order.
    /// Returns `[]` for non-positive dimensions instead of looping forever, and the
    /// reservation is overflow-checked so an out-of-budget call cannot trap.
    static func tiles(workingWidth: Int, workingHeight: Int) -> [ReaderMangaJaNaiTileGeometry] {
        guard workingWidth > 0, workingHeight > 0 else { return [] }
        let tile = ReaderMangaJaNaiGeometry.tile
        var result: [ReaderMangaJaNaiTileGeometry] = []
        let (capacity, overflow) = tilesAcross(workingWidth)
            .multipliedReportingOverflow(by: tilesAcross(workingHeight))
        result.reserveCapacity(overflow ? 0 : capacity)
        var y = 0
        while y < workingHeight {
            var x = 0
            while x < workingWidth {
                result.append(ReaderMangaJaNaiTileGeometry(
                    x: x, y: y, workingWidth: workingWidth, workingHeight: workingHeight))
                x += tile
            }
            y += tile
        }
        return result
    }

    // MARK: Tensor packing, crop and seam assembly

    /// `MangaJaNai.enhance.packInput`, element for element: three `Float32` planes in
    /// R, G, B order, each `side * side`, value = channel byte / 255.
    static func packInput(tile: [UInt32], into input: inout [Float]) throws {
        let area = ReaderMangaJaNaiGeometry.sideArea
        guard tile.count == area else {
            throw ReaderMangaJaNaiError.invalidLength("tile has \(tile.count) pixels, expected \(area)")
        }
        guard input.count == ReaderMangaJaNaiGeometry.inputFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "input has \(input.count) floats, expected \(ReaderMangaJaNaiGeometry.inputFloatCount)")
        }
        for index in 0..<area {
            let pixel = tile[index]
            input[index] = Float((pixel >> 16) & 255) / 255
            input[area + index] = Float((pixel >> 8) & 255) / 255
            input[area * 2 + index] = Float(pixel & 255) / 255
        }
    }

    /// `MangaJaNai.kt L206-209`: copy the 3x256x256 core out of the flat
    /// 1x3x352x352 output. The plane stride is `outputPlaneArea` (Android spells it
    /// `area * 4`, the same number), the row stride is `outputSide` (Android
    /// `SIDE * 2`) and the in-plane offset is `haloOffset` (Android `HALO * 2`).
    static func cropCore(output: [Float], into core: inout [Float]) throws {
        guard output.count == ReaderMangaJaNaiGeometry.outputFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "output has \(output.count) floats, expected \(ReaderMangaJaNaiGeometry.outputFloatCount)")
        }
        guard core.count == ReaderMangaJaNaiGeometry.coreFloatCount else {
            throw ReaderMangaJaNaiError.invalidLength(
                "core has \(core.count) floats, expected \(ReaderMangaJaNaiGeometry.coreFloatCount)")
        }
        ReaderMangaJaNaiGeometry.assertSelfConsistent()
        output.withUnsafeBufferPointer { source in
            core.withUnsafeMutableBufferPointer { destination in
                guard let sourceBase = source.baseAddress,
                      let destinationBase = destination.baseAddress else { return }
                cropCore(output: sourceBase, into: destinationBase)
            }
        }
    }

    /// Non-throwing core shared by the array and pointer entry points.
    static func cropCore(output: UnsafePointer<Float>, into core: UnsafeMutablePointer<Float>) {
        let coreSide = ReaderMangaJaNaiGeometry.coreSide
        let coreArea = ReaderMangaJaNaiGeometry.coreArea
        let rowStride = ReaderMangaJaNaiGeometry.outputSide
        let planeStride = ReaderMangaJaNaiGeometry.outputPlaneArea
        let offset = ReaderMangaJaNaiGeometry.haloOffset
        for channel in 0..<3 {
            let plane = channel * planeStride
            for row in 0..<coreSide {
                let from = plane + (row + offset) * rowStride + offset
                let to = channel * coreArea + row * coreSide
                core.advanced(by: to).update(from: output.advanced(by: from), count: coreSide)
            }
        }
    }

    /// Swift-owned 2x seam assembly: clamp and round each core value to 8-bit, force
    /// alpha `0xFF`, and write the `carryWidth x carryHeight` window at `(2x, 2y)`.
    /// This is Android's `Canvas.drawBitmap(tile, Rect(0,0,tw,th), RectF(2x,2y,...))`,
    /// which is a 1:1 blit and therefore a row copy. The tile geometry is passed in —
    /// this function never recomputes it.
    static func assembleSeam(
        core: UnsafePointer<Float>,
        geometry: ReaderMangaJaNaiTileGeometry,
        neural: UnsafeMutablePointer<UInt32>,
        neuralWidth: Int,
        neuralHeight: Int
    ) {
        let coreArea = ReaderMangaJaNaiGeometry.coreArea
        let coreSide = ReaderMangaJaNaiGeometry.coreSide
        precondition(
            geometry.carryWidth <= coreSide && geometry.carryHeight <= coreSide,
            "carry window must fit inside the 256x256 core")
        precondition(
            geometry.outputX >= 0 && geometry.outputY >= 0
                && geometry.outputX + geometry.carryWidth <= neuralWidth,
            "seam write exceeds the neural raster width")
        precondition(
            geometry.outputY + geometry.carryHeight <= neuralHeight,
            "seam write exceeds the neural raster height")
        for row in 0..<geometry.carryHeight {
            let base = (geometry.outputY + row) * neuralWidth + geometry.outputX
            let coreRow = row * coreSide
            for column in 0..<geometry.carryWidth {
                let index = coreRow + column
                let red = byte(core[index])
                let green = byte(core[coreArea + index])
                let blue = byte(core[coreArea * 2 + index])
                neural[base + column] = 0xFF00_0000 | (red << 16) | (green << 8) | blue
            }
        }
    }

    /// `(x.coerceIn(0f, 1f) * 255f).roundToInt()`. Non-finite maps to 0, matching
    /// Kotlin `Float.roundToInt()`; `run` rejects non-finite cores before this point,
    /// so that arm is defence in depth.
    @inline(__always)
    static func byte(_ value: Float) -> UInt32 {
        guard value.isFinite else { return 0 }
        let clamped = Swift.min(Swift.max(value, 0), 1)
        return UInt32((clamped * 255 + 0.5).rounded(.down))
    }

    @inline(__always)
    static func byte(_ value: Double) -> UInt32 {
        guard value.isFinite else { return 0 }
        return UInt32(Swift.min(Swift.max((value + 0.5).rounded(.down), 0), 255))
    }

    // MARK: Tile read with clamped edge replication

    /// `MangaJaNaiTiles.readMangaJaNaiTile`: one rectangular read of the clamped
    /// window, then the exact fill order — left and right of each read row from that
    /// row's nearest pixel, then the missing top rows from the first read row, then
    /// the missing bottom rows from the last. `target` is a `side x side` row-major
    /// ARGB buffer which is fully overwritten.
    static func readTile(
        _ page: ReaderMangaJaNaiPage,
        geometry: ReaderMangaJaNaiTileGeometry,
        into target: inout [UInt32]
    ) throws {
        let side = ReaderMangaJaNaiGeometry.side
        let area = ReaderMangaJaNaiGeometry.sideArea
        guard target.count == area else {
            throw ReaderMangaJaNaiError.invalidLength("tile has \(target.count) pixels, expected \(area)")
        }
        guard geometry.readWidth > 0, geometry.readHeight > 0 else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "empty read rect for tile \(geometry.x),\(geometry.y)")
        }
        guard geometry.readRight <= page.width, geometry.readBottom <= page.height else {
            throw ReaderMangaJaNaiError.invalidDimensions(
                "tile \(geometry.x),\(geometry.y) read rect exceeds \(page.width)x\(page.height)")
        }
        switch page.storage {
        case .argb32(let source):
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
        geometry: ReaderMangaJaNaiTileGeometry
    ) {
        let side = ReaderMangaJaNaiGeometry.side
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

    // MARK: Tile cache key (Android capacity 1)

    /// `Arrays.hashCode(IntArray)` under wrapping `Int32` arithmetic, i.e. Kotlin's
    /// `contentHashCode`. Used only as a pre-filter; the authoritative test stays the
    /// element comparison, so a hash divergence could cost time but never correctness.
    static func tileHash(_ tile: [UInt32]) -> Int32 {
        var hash: Int32 = 1
        for pixel in tile {
            hash = hash &* 31 &+ Int32(bitPattern: pixel)
        }
        return hash
    }

    // MARK: Resampling — the one documented portability decision

    /// Pixel-centre bilinear with clamped edges, standing in for `Canvas` +
    /// `Paint(FILTER_BITMAP_FLAG)` as documented by the TS port
    /// (`mangaJaNaiMobile.ts` `bilinearPixel` / `drawPixTileFiltered`).
    ///
    /// Portability notes, deliberate and recorded:
    ///   • Skia filters in fixed point and its last-bit rounding is implementation
    ///     defined. This kernel accumulates in `Double` and rounds half up, which
    ///     reproduced the fixture's `blend.digests.detail` SHA-256 exactly — it is the
    ///     kernel the fixture was generated against. The fixture still gates blend
    ///     samples at atol 1.0, never bitwise.
    ///   • Kotlin draws the neural raster with `drawBitmap(src, null, dst)` and the
    ///     bands with `RectF(0, -y, w, h - y)`. Both mean "sample full-canvas output
    ///     row `originY + row`", so this signature states that directly and the
    ///     negative-rect trick disappears without moving any sample coordinate.
    ///   • Alpha is always `0xFF`: the Android blend only preserves the detail alpha,
    ///     and every source here is opaque.
    static func resample(
        into destination: inout [UInt32],
        destinationWidth: Int,
        originY: Int,
        rows: Int,
        canvasWidth: Int,
        canvasHeight: Int,
        source: ReaderMangaJaNaiPage
    ) throws {
        guard destinationWidth > 0, rows > 0, canvasWidth > 0, canvasHeight > 0 else {
            throw ReaderMangaJaNaiError.invalidDimensions("resample geometry is empty")
        }
        let required = try MjnCheck.multiply(destinationWidth, rows, "resample rows")
        guard destination.count >= required else {
            throw ReaderMangaJaNaiError.invalidLength(
                "destination has \(destination.count) pixels, expected at least \(required)")
        }
        let sourceWidth = source.width
        let sourceHeight = source.height
        let scaleX = Double(sourceWidth) / Double(canvasWidth)
        let scaleY = Double(sourceHeight) / Double(canvasHeight)
        let sampler: (Int) -> UInt32
        switch source.storage {
        case .argb32(let pixels):
            sampler = { pixels[$0] }
        case .planarRGB(let red, let green, let blue):
            sampler = {
                0xFF00_0000
                    | (UInt32(red[$0]) << 16)
                    | (UInt32(green[$0]) << 8)
                    | UInt32(blue[$0])
            }
        }
        for row in 0..<rows {
            let fy = (Double(originY + row) + 0.5) * scaleY - 0.5
            let y0 = Int(fy.rounded(.down))
            let ty = fy - Double(y0)
            let topRow = Swift.min(Swift.max(y0, 0), sourceHeight - 1) * sourceWidth
            let bottomRow = Swift.min(Swift.max(y0 + 1, 0), sourceHeight - 1) * sourceWidth
            let destinationRow = row * destinationWidth
            for column in 0..<destinationWidth {
                let fx = (Double(column) + 0.5) * scaleX - 0.5
                let x0 = Int(fx.rounded(.down))
                let tx = fx - Double(x0)
                let xa = Swift.min(Swift.max(x0, 0), sourceWidth - 1)
                let xb = Swift.min(Swift.max(x0 + 1, 0), sourceWidth - 1)
                let p00 = sampler(topRow + xa)
                let p10 = sampler(topRow + xb)
                let p01 = sampler(bottomRow + xa)
                let p11 = sampler(bottomRow + xb)
                let w00 = (1 - tx) * (1 - ty)
                let w10 = tx * (1 - ty)
                let w01 = (1 - tx) * ty
                let w11 = tx * ty
                func channel(_ shift: UInt32) -> UInt32 {
                    byte(Double((p00 >> shift) & 255) * w00
                        + Double((p10 >> shift) & 255) * w10
                        + Double((p01 >> shift) & 255) * w01
                        + Double((p11 >> shift) & 255) * w11)
                }
                destination[destinationRow + column] =
                    0xFF00_0000 | (channel(16) << 16) | (channel(8) << 8) | channel(0)
            }
        }
    }

    /// Whole-page resize, used for the working plane and for the detail base.
    static func resized(
        _ page: ReaderMangaJaNaiPage,
        width: Int,
        height: Int
    ) throws -> ReaderMangaJaNaiPage {
        let count = try MjnCheck.multiply(width, height, "resized pixels")
        var pixels = [UInt32](repeating: 0xFF00_0000, count: count)
        try resample(
            into: &pixels,
            destinationWidth: width,
            originY: 0,
            rows: height,
            canvasWidth: width,
            canvasHeight: height,
            source: page)
        return ReaderMangaJaNaiPage(width: width, height: height, sharing: pixels)
    }

    // MARK: Control seam

    struct Control {
        /// Polled between tiles, exactly where Kotlin calls `checkCancelled()`.
        var isCancelled: () -> Bool
        /// Absolute `DispatchTime.uptimeNanoseconds`; checked between tiles.
        var deadlineUptimeNanoseconds: UInt64?
        /// Percent complete, emitted only when the integer percentage changes.
        var progress: (Int) -> Void

        init(
            isCancelled: @escaping () -> Bool = { false },
            deadlineUptimeNanoseconds: UInt64? = nil,
            progress: @escaping (Int) -> Void = { _ in }
        ) {
            self.isCancelled = isCancelled
            self.deadlineUptimeNanoseconds = deadlineUptimeNanoseconds
            self.progress = progress
        }

        func check() throws {
            if isCancelled() { throw ReaderMangaJaNaiError.cancelled }
            if let deadline = deadlineUptimeNanoseconds,
               DispatchTime.now().uptimeNanoseconds >= deadline {
                throw ReaderMangaJaNaiError.deadlineExceeded
            }
        }
    }

    // MARK: Inference seam

    /// Input view; valid only for the duration of the call.
    struct InputTensor {
        /// 3 planes of `side * side` floats, R then G then B.
        let planes: UnsafePointer<Float>
        let side: Int
        let sideArea: Int

        func plane(_ channel: Int) -> UnsafeBufferPointer<Float> {
            UnsafeBufferPointer(start: planes + channel * sideArea, count: sideArea)
        }
    }

    /// Output view the backend must fill completely: 3 planes of
    /// `outputSide * outputSide` floats, R then G then B, i.e. 1x3x352x352.
    /// Pre-allocated and reused by the engine — never retained.
    struct OutputTensor {
        let planes: UnsafeMutablePointer<Float>
        let side: Int
        let sideArea: Int

        func plane(_ channel: Int) -> UnsafeMutableBufferPointer<Float> {
            UnsafeMutableBufferPointer(start: planes + channel * sideArea, count: sideArea)
        }
    }

    /// Synchronous. Called once per uncached tile, in row-major grid order. The
    /// plugin wraps a cached ORT session here; it must not retain either view and
    /// must return only after all `3 * outputSide * outputSide` floats are written.
    typealias TileInfer = (_ input: InputTensor, _ output: OutputTensor) throws -> Void

    // MARK: Neural budget (pure; the runtime owns measuring `tileNanoseconds`)

    /// `neuralBudget = min(3_200_000_000, deadline - now - 700_000_000)`. A
    /// non-positive result means the page must not start (Android
    /// `MangaJaNaiBudgetExceeded`, and no partial result is kept).
    static func neuralBudgetNanoseconds(
        deadlineUptimeNanoseconds: UInt64,
        nowUptimeNanoseconds: UInt64
    ) -> Int64 {
        let deadline = Int64(clamping: deadlineUptimeNanoseconds)
        let now = Int64(clamping: nowUptimeNanoseconds)
        let (remaining, overflow) = deadline.subtractingReportingOverflow(now)
        guard !overflow else { return Int64.min }
        let (budget, underflow) = remaining.subtractingReportingOverflow(700_000_000)
        guard !underflow else { return Int64.min }
        return Swift.min(3_200_000_000, budget)
    }

    /// `countBudget = neuralBudget / (tileNanoseconds * 1.4)`, at least 1.
    /// `tileNanoseconds <= 0` means "not measured yet" and collapses to 1; a
    /// non-positive neural budget also collapses to 1 so the caller's own
    /// `MangaJaNaiBudgetExceeded` check stays authoritative.
    static func tileBudget(neuralBudgetNanoseconds: Int64, tileNanoseconds: Double) -> Int {
        guard tileNanoseconds > 0, neuralBudgetNanoseconds > 0 else { return 1 }
        let ceiling = Double(ReaderMangaJaNaiLimits.mobile.maxInferences)
        let count = Double(neuralBudgetNanoseconds) / (tileNanoseconds * 1.4)
        guard count.isFinite, count >= 1 else { return 1 }
        // Clamped before the Int conversion: `mobileInputSize` can never produce a
        // grid larger than 121 at the documented 1400 px edge, so the cap is a no-op
        // for a real page and only protects the conversion.
        return Int(Swift.min(count, ceiling))
    }

    // MARK: Run

    struct PageResult {
        let width: Int
        let height: Int
        /// Final blended page, ARGB `0xAARRGGBB`, `width x height`, row-major.
        let argb: [UInt32]
        /// Pre-blend 2x neural raster, ARGB, `neuralWidth x neuralHeight`.
        let neuralArgb: [UInt32]
        let neuralWidth: Int
        let neuralHeight: Int
        let workingWidth: Int
        let workingHeight: Int
        let tileCount: Int
        let inferenceCount: Int
        let cacheHits: Int
    }

    /// Whole working-plane pass.
    ///
    /// - `page`: full-detail, already-oriented source (drives the detail base).
    /// - `working`: the already-lowered plane. Pass `nil` to have the engine lower it
    ///   with `mobileInputSize` + `resized`; pass a plane the caller already
    ///   normalised (e.g. from a shared downscale path) to keep one image pipeline.
    ///   Its caps are re-checked here, so a caller cannot widen the Android budget.
    /// - `tileBudget`: `Int.max` means "no neural-throughput cap", which is exactly
    ///   the un-capped `mobileInputSize` behaviour at fixture sizes.
    static func run(
        page: ReaderMangaJaNaiPage,
        working suppliedWorking: ReaderMangaJaNaiPage? = nil,
        tileBudget: Int = Int.max,
        strength: Float,
        limits: ReaderMangaJaNaiLimits = .mobile,
        control: Control = Control(),
        infer: TileInfer
    ) throws -> PageResult {
        ReaderMangaJaNaiGeometry.assertSelfConsistent()
        let pagePixels = try MjnCheck.multiply(page.width, page.height, "page pixels")
        guard pagePixels <= limits.maxPagePixels else {
            throw ReaderMangaJaNaiError.limitExceeded(
                "page \(page.width)x\(page.height) = \(pagePixels) px exceeds \(limits.maxPagePixels)")
        }

        let working: ReaderMangaJaNaiPage
        if let suppliedWorking = suppliedWorking {
            let pixels = try MjnCheck.multiply(
                suppliedWorking.width, suppliedWorking.height, "working pixels")
            guard pixels <= limits.maxWorkingPixels else {
                throw ReaderMangaJaNaiError.limitExceeded(
                    "working \(suppliedWorking.width)x\(suppliedWorking.height) = \(pixels) px "
                        + "exceeds \(limits.maxWorkingPixels)")
            }
            guard Swift.max(suppliedWorking.width, suppliedWorking.height) <= limits.maxWorkingEdge else {
                throw ReaderMangaJaNaiError.limitExceeded(
                    "working edge \(Swift.max(suppliedWorking.width, suppliedWorking.height)) "
                        + "exceeds \(limits.maxWorkingEdge)")
            }
            working = suppliedWorking
        } else {
            let size = mobileInputSize(
                width: page.width, height: page.height, tileBudget: tileBudget)
            if size.width == page.width && size.height == page.height {
                working = page
            } else {
                working = try resized(page, width: size.width, height: size.height)
            }
        }

        let neuralWidth = try MjnCheck.multiply(
            working.width, ReaderMangaJaNaiGeometry.scale, "neural width")
        let neuralHeight = try MjnCheck.multiply(
            working.height, ReaderMangaJaNaiGeometry.scale, "neural height")
        let neuralPixels = try MjnCheck.multiply(neuralWidth, neuralHeight, "neural pixels")

        let grid = tiles(workingWidth: working.width, workingHeight: working.height)
        guard !grid.isEmpty else {
            throw ReaderMangaJaNaiError.invalidDimensions("working plane produced no tiles")
        }
        guard grid.count <= limits.maxInferences else {
            throw ReaderMangaJaNaiError.limitExceeded(
                "grid \(grid.count) exceeds \(limits.maxInferences) inferences")
        }

        let out = outputSize(width: page.width, height: page.height)
        let outputPixels = try MjnCheck.multiply(out.width, out.height, "output pixels")
        guard Swift.max(out.width, out.height) <= limits.maxOutputEdge,
              outputPixels <= limits.maxOutputPixels else {
            throw ReaderMangaJaNaiError.limitExceeded(
                "output \(out.width)x\(out.height) exceeds the documented Android caps")
        }

        // Bounded scratch, sized exactly like the Android buffers:
        //   sourceTile  30_976 UInt32 (123_904 B, Android IntArray(area))
        //   input       92_928 Float  (371_712 B)
        //   output     371_712 Float  (1_486_848 B, Android area * 12)
        //   core       196_608 Float  (786_432 B, Android coreValues)
        //   cached     196_608 Float  (786_432 B, the capacity-1 cache's output copy)
        //   cacheKey    30_976 UInt32 (123_904 B, the cache's input copy)
        //   neural     neuralPixels   (<= 31_360_000 B at 2800x2800)
        var sourceTile = [UInt32](repeating: 0, count: ReaderMangaJaNaiGeometry.sideArea)
        var input = [Float](repeating: 0, count: ReaderMangaJaNaiGeometry.inputFloatCount)
        var output = [Float](repeating: 0, count: ReaderMangaJaNaiGeometry.outputFloatCount)
        var core = [Float](repeating: 0, count: ReaderMangaJaNaiGeometry.coreFloatCount)
        var cached = [Float](repeating: 0, count: ReaderMangaJaNaiGeometry.coreFloatCount)
        var cacheKey = [UInt32](repeating: 0, count: ReaderMangaJaNaiGeometry.sideArea)
        var cacheHash: Int32 = 0
        var cacheValid = false
        var neural = [UInt32](repeating: 0xFF00_0000, count: neuralPixels)

        var completed = 0
        var inferences = 0
        var cacheHits = 0
        var lastPercent = -1
        let total = grid.count

        for geometry in grid {
            try control.check()
            try readTile(working, geometry: geometry, into: &sourceTile)
            let hash = tileHash(sourceTile)
            let hit = cacheValid && hash == cacheHash && cacheKey == sourceTile

            if hit {
                cacheHits += 1
                cached.withUnsafeBufferPointer { pointer in
                    guard let base = pointer.baseAddress else { return }
                    neural.withUnsafeMutableBufferPointer { destination in
                        guard let destinationBase = destination.baseAddress else { return }
                        assembleSeam(
                            core: base,
                            geometry: geometry,
                            neural: destinationBase,
                            neuralWidth: neuralWidth,
                            neuralHeight: neuralHeight)
                    }
                }
            } else {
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
                                side: ReaderMangaJaNaiGeometry.side,
                                sideArea: ReaderMangaJaNaiGeometry.sideArea),
                            OutputTensor(
                                planes: outputBase,
                                side: ReaderMangaJaNaiGeometry.outputSide,
                                sideArea: ReaderMangaJaNaiGeometry.outputPlaneArea))
                    }
                }
                inferences += 1
                try output.withUnsafeBufferPointer { outputBuffer in
                    try core.withUnsafeMutableBufferPointer { coreBuffer in
                        guard let outputBase = outputBuffer.baseAddress,
                              let coreBase = coreBuffer.baseAddress else {
                            throw ReaderMangaJaNaiError.invalidLength("core view is empty")
                        }
                        cropCore(output: outputBase, into: coreBase)
                        guard !containsNonFinite(coreBase, count: ReaderMangaJaNaiGeometry.coreFloatCount) else {
                            throw ReaderMangaJaNaiError.nonFiniteOutput(
                                "tile \(geometry.x),\(geometry.y) produced a non-finite core")
                        }
                    }
                }
                core.withUnsafeBufferPointer { pointer in
                    guard let base = pointer.baseAddress else { return }
                    neural.withUnsafeMutableBufferPointer { destination in
                        guard let destinationBase = destination.baseAddress else { return }
                        assembleSeam(
                            core: base,
                            geometry: geometry,
                            neural: destinationBase,
                            neuralWidth: neuralWidth,
                            neuralHeight: neuralHeight)
                    }
                }
                cached = core
                cacheKey = sourceTile
                cacheHash = hash
                cacheValid = true
            }

            completed += 1
            let percent = completed * 100 / total
            if percent != lastPercent {
                lastPercent = percent
                control.progress(percent)
            }
        }

        let argb = try combine(
            detail: page,
            low: working,
            neural: neural,
            neuralWidth: neuralWidth,
            neuralHeight: neuralHeight,
            width: out.width,
            height: out.height,
            strength: strength,
            control: control)

        return PageResult(
            width: out.width,
            height: out.height,
            argb: argb,
            neuralArgb: neural,
            neuralWidth: neuralWidth,
            neuralHeight: neuralHeight,
            workingWidth: working.width,
            workingHeight: working.height,
            tileCount: total,
            inferenceCount: inferences,
            cacheHits: cacheHits)
    }

    private static func containsNonFinite(_ base: UnsafePointer<Float>, count: Int) -> Bool {
        for index in 0..<count where !base[index].isFinite { return true }
        return false
    }

    // MARK: Detail composition

    /// `MangaJaNaiMobile.combineMangaJaNaiDetail`, band by band: draw the original
    /// scaled to the output, then add `(ai - low) * strength` per channel, keeping
    /// alpha. Only `width x min(48, height)` scratch is allocated, never two extra
    /// full pages. `strength <= 0` returns the plain resized original, exactly like
    /// the Kotlin early return. Arithmetic is `Float32` (Kotlin's `Int + Float`),
    /// rounded half up and clamped to 0...255.
    static func combine(
        detail: ReaderMangaJaNaiPage,
        low: ReaderMangaJaNaiPage,
        neural: [UInt32],
        neuralWidth: Int,
        neuralHeight: Int,
        width: Int,
        height: Int,
        strength: Float,
        control: Control = Control()
    ) throws -> [UInt32] {
        let count = try MjnCheck.multiply(width, height, "output pixels")
        let expectedNeural = try MjnCheck.multiply(neuralWidth, neuralHeight, "neural pixels")
        guard neural.count == expectedNeural else {
            throw ReaderMangaJaNaiError.invalidLength(
                "neural has \(neural.count) pixels, expected \(expectedNeural)")
        }
        var result = [UInt32](repeating: 0xFF00_0000, count: count)
        try resample(
            into: &result,
            destinationWidth: width,
            originY: 0,
            rows: height,
            canvasWidth: width,
            canvasHeight: height,
            source: detail)
        // Kotlin `strength.coerceIn(0f, 1f)`; a non-finite strength disables the
        // correction rather than poisoning every pixel.
        let blend = strength.isFinite ? Swift.min(Swift.max(strength, 0), 1) : 0
        if blend <= 0 { return result }

        let neuralPage = ReaderMangaJaNaiPage(
            width: neuralWidth, height: neuralHeight, sharing: neural)
        let bandHeight = Swift.min(48, height)
        let bandPixels = try MjnCheck.multiply(width, bandHeight, "band pixels")
        var lowBand = [UInt32](repeating: 0, count: bandPixels)
        var aiBand = [UInt32](repeating: 0, count: bandPixels)

        var y = 0
        while y < height {
            try control.check()
            let rows = Swift.min(bandHeight, height - y)
            try resample(
                into: &lowBand,
                destinationWidth: width,
                originY: y,
                rows: rows,
                canvasWidth: width,
                canvasHeight: height,
                source: low)
            try resample(
                into: &aiBand,
                destinationWidth: width,
                originY: y,
                rows: rows,
                canvasWidth: width,
                canvasHeight: height,
                source: neuralPage)
            for row in 0..<rows {
                let base = (y + row) * width
                let bandBase = row * width
                for column in 0..<width {
                    let index = base + column
                    let bandIndex = bandBase + column
                    let original = result[index]
                    var pixel = original & 0xFF00_0000
                    for channel in 0..<3 {
                        let shift = UInt32(16 - channel * 8)
                        let from = Float((original >> shift) & 255)
                        let delta = Float(Int((aiBand[bandIndex] >> shift) & 255)
                            - Int((lowBand[bandIndex] >> shift) & 255))
                        let total = from + delta * blend
                        let value = total.isFinite
                            ? Swift.min(Swift.max((total + 0.5).rounded(.down), 0), 255)
                            : 0
                        pixel |= UInt32(value) << shift
                    }
                    result[index] = pixel
                }
            }
            y += bandHeight
        }
        return result
    }

    // MARK: Half-up rounding

    /// Kotlin `Float.roundToInt()` for non-negative values: `floor(x + 0.5)`.
    @inline(__always)
    static func roundHalfUp(_ value: Double) -> Int {
        Int((value + 0.5).rounded(.down))
    }
}

// MARK: - Appendix: fixture mapping
//
// IOS/parity/fixtures/mangajanai-span-mobile-image.parity.json is the contract.
// Page 180x140 (seed 0x5EED00A1, splitmix64 high bytes, HWC RGB), strength 0.6.
// The Android caps are inert at that size, so working == page and
// `mobileInputSize` must return (180, 140) for any budget >= 4.
//
// fixture field                      symbol in this file
// ---------------------------------  ------------------------------------------------
// contract.tile / halo / side        ReaderMangaJaNaiGeometry.tile/halo/side (128/24/176)
// contract.coreSide                  .coreSide (256)
// contract.haloOffsetInOutput        .haloOffset (48)
// contract.layout NCHW, RGB order    packInput(): input[i], input[area+i], input[2*area+i]
// contract.normalize uint8/255       packInput(): Float(byte) / 255
// page.reduced 180x140               mobileInputSize() -> caps inert, equals the page
// page.output 360x280                outputSize()
// page.grid.columns/rows             tiles(workingWidth:workingHeight:).count == 4
// tiles[*].read.{left,top,right,     ReaderMangaJaNaiTileGeometry.readLeft/readTop/
//   bottom,dx,dy,width,height}         readRight/readBottom/insetX/insetY/readWidth/readHeight
// tiles[*].read.replicatedLeft/Top/  .replicatedLeft/.replicatedTop/
//   Right/Bottom                       .replicatedRight/.replicatedBottom
// tiles[*].core.outputWidth/Height   .carryWidth/.carryHeight
//                                    (256x256, 104x256, 256x24, 104x24)
// tiles[*].core.neuralX / neuralY    .outputX/.outputY (2x grid origin)
// tiles[*].crop.planeStride          outputPlaneArea == 4 * sideArea == 123_904
// tiles[*].crop.rowStride            outputSide == 352
// tiles[*].crop.offsetRow/Column     haloOffset == 48
// tiles[*].samples                   cropCore() output, CHW:
//                                    core[c * coreArea + row * coreSide + column]
// blend.samples low / ai / delta     resample(working) / resample(neural) at output coords
// blend.samples value                combine() at those coords (atol 1.0)
// blend.bandHeight 48                min(48, height) inside combine()
// blend.digests                      SHA-256 of the ARGB rasters as little-endian UInt32
//
// WARNING — pageSamples are page-space, not 2x. The fixture stores
// `core[channel][y - tileY][x - tileX]`, so coreIndex stays in 0...127 and addresses
// only the top-left quadrant of the 256x256 core: an fp32 core fingerprint, not a
// neural-raster coordinate. A harness comparing pageSamples must use the page-space
// index; the doubled index is only for the neural raster and blend samples.
//
// Evidence status: never compiled or run here, so nothing below is a compiled or
// native-parity claim. Verified independently against the fixture only: tile read
// rects, replication counts, the 92_928-float plane layout, both crop strides, the
// 48 recorded blend samples, band height, and `blend.digests.detail`.
