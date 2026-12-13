import Capacitor
import CoreGraphics
import CryptoKit
import Dispatch
import Foundation
import ImageIO
import OnnxRuntimeBindings

@objc(ReaderMangaModelsPlugin)
final class ReaderMangaModelsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ReaderMangaModelsPlugin"
    let jsName = "ReaderMangaModels"
    // Built in a closure so the DEBUG+simulator method is added by a statement rather
    // than by `#if` inside a collection literal.
    let pluginMethods: [CAPPluginMethod] = {
        var methods: [CAPPluginMethod] = [
            CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "commit", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "infer", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "mangaJaNaiMobileStatus", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "enhanceMangaJaNaiMobile", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "mangaJaNaiFullStatus", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "commitMangaJaNaiFullModel", returnType: CAPPluginReturnPromise),
            CAPPluginMethod(name: "enhanceMangaJaNaiFull", returnType: CAPPluginReturnPromise),
        ]
        #if DEBUG && targetEnvironment(simulator)
        methods.append(CAPPluginMethod(name: "mangaJaNaiSelfTest", returnType: CAPPluginReturnPromise))
        #endif
        return methods
    }()
    private struct Spec {
        let file: String
        let minimum: Int
        let sha256: String
        let width: Int
        let height: Int
    }
    private static let specs = [
        "det": Spec(file: "ppocr_det.onnx", minimum: 9_000_000, sha256: "d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e", width: 960, height: 960),
        "rec": Spec(file: "ppocr_rec.onnx", minimum: 19_000_000, sha256: "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634", width: 320, height: 48),
        "bubble": Spec(file: "mt_yolo_bubble.onnx", minimum: 4_000_000, sha256: "a01ad9477fac2b8815c2308c827c0a60a898f457a6692717201123911ba819c0", width: 1472, height: 1472),
    ]
    private static let limit = 128 * 1024 * 1024
    private let work = DispatchQueue(label: "reader.manga-models", qos: .userInitiated)
    private var environment: ORTEnv?
    private var sessions: [String: ORTSession] = [:]
    private var verified: [String: (stamp: String, size: Int)] = [:]
    private struct Output {
        let shape: [Int]
        let data: Data
    }
    // Outputs are kept outside WKWebView and read in bounded chunks.
    private var output: (id: String, tensors: [Output])?

    private static func failure(_ text: String) -> NSError {
        NSError(domain: "ReaderMangaModels", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
    }

    private func perform(_ call: CAPPluginCall, _ operation: @escaping () throws -> [String: Any]) {
        work.async {
            autoreleasepool {
                do { call.resolve(try operation()) }
                catch { call.reject(error.localizedDescription) }
            }
        }
    }

    private func model(_ call: CAPPluginCall) throws -> (String, Spec) {
        guard let key = call.getString("model"), let spec = Self.specs[key] else { throw Self.failure("翻译模型无效") }
        return (key, spec)
    }

    /// Canonical UUID only. `UUID(uuidString:)` also accepts non-canonical spellings,
    /// so the round trip is compared — `1-1-1-1-1` is rejected. Shared by the mobile
    /// bridge, the full bridge and the full staging commit, because all three turn
    /// the value into a path component.
    private static func canonicalUUID(_ value: String?, _ what: String) throws -> String {
        guard let value = value, let uuid = UUID(uuidString: value),
              value.lowercased() == uuid.uuidString.lowercased() else {
            throw failure("\(what)无效")
        }
        return value
    }

    private func location(_ spec: Spec, partial: Bool = false) throws -> URL {
        let docs = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true).resolvingSymlinksInPath()
        let folder = docs.appendingPathComponent("manga_translate_models", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var backupExcluded = folder
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        guard folder.resolvingSymlinksInPath().path == folder.path else { throw Self.failure("翻译模型目录无效") }
        try? backupExcluded.setResourceValues(values)
        let file = folder.appendingPathComponent(spec.file + (partial ? ".part" : ""))
        guard file.resolvingSymlinksInPath().path == file.path else { throw Self.failure("翻译模型路径无效") }
        return file
    }

    private func verify(_ file: URL, _ spec: Spec) throws -> Int {
        let stat = try file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey, .contentModificationDateKey, .creationDateKey])
        guard stat.isRegularFile == true, stat.isSymbolicLink != true, let size = stat.fileSize, size >= spec.minimum, size <= Self.limit else {
            throw Self.failure("模型下载不完整或文件过大")
        }
        let stamp = "\(size):\(stat.contentModificationDate?.timeIntervalSince1970 ?? 0):\(stat.creationDate?.timeIntervalSince1970 ?? 0)"
        if let prior = verified[file.path], prior.stamp == stamp { return prior.size }
        let stream = try FileHandle(forReadingFrom: file); defer { try? stream.close() }
        var digest = SHA256(), read = 0
        while let chunk = try stream.read(upToCount: 512 * 1024), !chunk.isEmpty {
            read += chunk.count
            guard read <= size else { throw Self.failure("翻译模型在校验时发生变化") }
            digest.update(data: chunk)
        }
        guard read == size, digest.finalize().map({ String(format: "%02x", Int($0)) }).joined() == spec.sha256 else {
            throw Self.failure("模型校验失败，请重试")
        }
        // Only installed files are memoized; a failed or interrupted .part can be replaced.
        if file.pathExtension == "onnx" { verified[file.path] = (stamp, size) }
        return size
    }

    @objc func status(_ call: CAPPluginCall) {
        perform(call) {
            var files: [String: Int] = [:]
            for (key, spec) in Self.specs {
                files[key] = (try? self.verify(self.location(spec), spec)) ?? 0
            }
            return ["files": files]
        }
    }

    @objc func commit(_ call: CAPPluginCall) {
        perform(call) {
            let (key, spec) = try self.model(call)
            let source = try self.location(spec, partial: true), target = try self.location(spec)
            let count = try self.verify(source, spec)
            self.sessions[key] = nil; self.verified[target.path] = nil
            if FileManager.default.fileExists(atPath: target.path) {
                _ = try FileManager.default.replaceItemAt(target, withItemAt: source)
            } else {
                try FileManager.default.moveItem(at: source, to: target)
            }
            return ["size": count]
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        perform(call) {
            guard self.output == nil else { throw Self.failure("翻译正在进行，请稍后重试") }
            self.sessions.removeAll(); self.verified.removeAll()
            for spec in Self.specs.values {
                for partial in [false, true] {
                    let file = try self.location(spec, partial: partial)
                    if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
                }
            }
            return [:]
        }
    }

    private func session(_ key: String, _ spec: Spec) throws -> ORTSession {
        let file = try location(spec)
        _ = try verify(file, spec)
        if let session = sessions[key] { return session }
        let env = try environment ?? ORTEnv(loggingLevel: .warning)
        environment = env
        let options = try ORTSessionOptions()
        try options.setIntraOpNumThreads(2)
        try options.setGraphOptimizationLevel(.basic)
        let session = try ORTSession(env: env, modelPath: file.path, sessionOptions: options)
        sessions[key] = session
        return session
    }

    private static func tensor(_ encoded: String, _ key: String, _ spec: Spec, _ validWidth: Int) throws -> ORTValue {
        guard encoded.count <= 16 * 1024 * 1024, let png = Data(base64Encoded: encoded),
              let source = CGImageSourceCreateWithData(png as CFData, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              props[kCGImagePropertyPixelWidth] as? Int == spec.width, props[kCGImagePropertyPixelHeight] as? Int == spec.height,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw failure("翻译输入图像无效") }
        let plane = spec.width * spec.height
        var pixels = [UInt8](repeating: 0, count: plane * 4)
        let floats = NSMutableData(length: 3 * plane * MemoryLayout<Float>.stride)!
        let values = floats.mutableBytes.bindMemory(to: Float.self, capacity: 3 * plane)
        let mean: [Float] = [0.485, 0.456, 0.406], deviation: [Float] = [0.229, 0.224, 0.225]
        try pixels.withUnsafeMutableBytes { raw in
            guard let ctx = CGContext(data: raw.baseAddress, width: spec.width, height: spec.height, bitsPerComponent: 8,
                                      bytesPerRow: spec.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue) else { throw failure("无法读取翻译输入图像") }
            ctx.setBlendMode(.copy)
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: spec.width, height: spec.height))
            for i in 0..<plane {
                if key == "rec" && i % spec.width >= validWidth { continue }
                for channel in 0..<3 {
                    let component = Float(raw[i * 4 + channel]) / 255
                    values[i + channel * plane] = key == "det" ? (component - mean[channel]) / deviation[channel] :
                        key == "rec" ? (component - 0.5) / 0.5 : component
                }
            }
        }
        return try ORTValue(tensorData: floats, elementType: .float, shape: [1, 3, NSNumber(value: spec.height), NSNumber(value: spec.width)])
    }

    @objc func infer(_ call: CAPPluginCall) {
        perform(call) {
            // A caller must release results before starting another inference.
            guard self.output == nil else { throw Self.failure("上一批翻译推理结果尚未释放") }
            let (key, spec) = try self.model(call)
            let validWidth = call.getInt("validWidth") ?? spec.width
            guard let image = call.getString("image"), (1...spec.width).contains(validWidth) else { throw Self.failure("翻译输入无效") }
            let session = try self.session(key, spec)
            guard let inputName = try session.inputNames().first else { throw Self.failure("翻译模型缺少输入") }
            let names = try session.outputNames()
            let input = try Self.tensor(image, key, spec, validWidth)
            let result = try session.run(withInputs: [inputName: input], outputNames: Set(names), runOptions: nil)
            let id = UUID().uuidString
            if key == "rec" {
                guard let name = names.first, let tensor = result[name] else { throw Self.failure("文字识别结果无效") }
                let info = try tensor.tensorTypeAndShapeInfo(), data = try tensor.tensorData()
                let shape = info.shape.map(\.intValue)
                guard info.elementType == .float, shape.count == 3, shape[0] == 1, (1...512).contains(shape[1]),
                      shape[2] == 18710, data.length == shape[1] * shape[2] * 4 else { throw Self.failure("文字识别结果形状无效") }
                let scores = data.bytes.bindMemory(to: Float.self, capacity: data.length / 4)
                var tokens: [Int] = [], confidence: [Float] = []
                for row in 0..<shape[1] {
                    let start = row * shape[2]
                    var best = 0
                    for i in 1..<shape[2] where scores[start + i] > scores[start + best] { best = i }
                    tokens.append(best); confidence.append(scores[start + best].isFinite ? scores[start + best] : 0)
                }
                return ["tokens": tokens, "confidence": confidence]
            }
            let outputs = try names.map { name -> Output in
                guard let value = result[name] else { throw Self.failure("翻译模型缺少输出") }
                let info = try value.tensorTypeAndShapeInfo(), data = try value.tensorData()
                guard info.elementType == .float, data.length <= 32 * 1024 * 1024 else { throw Self.failure("翻译模型输出无效") }
                return Output(shape: info.shape.map(\.intValue), data: Data(referencing: data))
            }
            self.output = (id, outputs)
            return ["id": id, "tensors": outputs.map { ["shape": $0.shape, "size": $0.data.count] }]
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        perform(call) {
            guard let output = self.output, output.id == call.getString("id"),
                  let index = call.getInt("index"), output.tensors.indices.contains(index),
                  let offset = call.getInt("offset"), let length = call.getInt("length"),
                  offset >= 0, length > 0, length <= 512 * 1024, offset <= output.tensors[index].data.count - length else {
                throw Self.failure("翻译结果读取范围无效")
            }
            return ["data": output.tensors[index].data.subdata(in: offset..<(offset + length)).base64EncodedString()]
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        perform(call) {
            if self.output?.id == call.getString("id") { self.output = nil }
            if call.getBool("sessions") == true { self.sessions.removeAll() }
            return [:]
        }
    }

    // MARK: - MangaJaNai span-mobile model (shared by the bridge and the self test)
    //
    // One pinned model, two allowed copies: the bundled
    // public/comic_enhancement/janai-span-mobile.onnx (that folder is a reference in
    // the App target, so it lands at exactly that bundle path) and the app-private
    // Documents/mangajanai/janai-span-mobile.onnx the simulator hook has always used.
    // Neither is downloaded, created or chosen by the caller. Both are verified by
    // exact byte count and SHA-256 before a session is built *or reused*, so
    // `available` is a digest check, never a file-presence check.

    private static let janaiModelFile = "janai-span-mobile.onnx"
    private static let janaiModelFolder = "mangajanai"
    private static let janaiBundleFolder = "public/comic_enhancement"
    private static let janaiModelBytes = 1_673_288
    private static let janaiModelSHA256 = "718b8670ab396a5174e5b4b38f9d3947beaac3afbe9647d494d65925180a2a7b"
    /// Pinned SPAN mobile I/O: 1x3x176x176 in, 1x3x352x352 out (2x, halo 24 -> 48).
    private static let janaiInputSide = 176
    private static let janaiOutputSide = 352
    /// 128 core + 2 x 24 halo = 176, doubled at the output: 256 usable core.
    private static let janaiCoreSide = 256
    /// `combineMangaJaNaiDetail` band height.
    private static let janaiBandHeight = 48
    /// 4096 x 4096: the largest page `enhanceMangaJaNaiMobile` will decode.
    private static let janaiMaxInputPixels = 16_777_216
    private static let janaiJobFolder = "jobs"
    private static let janaiInputFile = "input.argb"
    private static let janaiOutputFile = "output.argb"

    /// A verified model file. `stamp` covers the identity fields a cached session was
    /// built from, so a replaced or touched file drops the session instead of serving
    /// stale weights.
    private struct JanaiModel {
        let url: URL
        let bytes: Int
        let stamp: String
    }

    /// One ORT environment plus at most one cached session for one verified model file.
    /// Mobile and Full each own a slot, so replacing the full weights can never drop —
    /// or accidentally keep serving — the mobile session, and vice versa.
    private struct JanaiSlot {
        var environment: ORTEnv?
        var session: (path: String, stamp: String, session: ORTSession)?
    }

    private var janaiMobileSlot = JanaiSlot()
    private var janaiFullSlot = JanaiSlot()
    /// Memoized digest of the installed full model, keyed by its own stamp.
    private var janaiFullMemo: JanaiModel?

    /// Bundle copy first, then Documents. Both paths are fixed; nothing is created. The
    /// `Bundle.url(forResource:)` form is only a fallback for a flattened layout — the
    /// list is de-duplicated so a bad file is hashed once, not twice. Every base is
    /// resolved *before* joining, so a later mismatch after resolving can only come from
    /// a symlink below the base: the app container itself sits under `/var`, and
    /// comparing an unresolved bundle path with its resolved form would reject the
    /// legitimate bundled model.
    private static func janaiModelCandidates() throws -> [URL] {
        // Two `appendingPathComponent` calls, not one joined literal: a slash inside a
        // single component is not guaranteed to be treated as a separator.
        var urls = [Bundle.main.bundleURL.resolvingSymlinksInPath()
            .appendingPathComponent("public", isDirectory: true)
            .appendingPathComponent("comic_enhancement", isDirectory: true)
            .appendingPathComponent(janaiModelFile)]
        if let found = Bundle.main.url(forResource: "janai-span-mobile", withExtension: "onnx",
                                       subdirectory: janaiBundleFolder) {
            urls.append(found.resolvingSymlinksInPath())
        }
        urls.append(try janaiDocuments()
            .appendingPathComponent(janaiModelFolder, isDirectory: true)
            .appendingPathComponent(janaiModelFile))
        var seen = Set<String>()
        return urls.filter { seen.insert($0.standardizedFileURL.path).inserted }
    }

    private static func janaiDocuments() throws -> URL {
        try FileManager.default.url(for: .documentDirectory, in: .userDomainMask,
                                    appropriateFor: nil, create: false).resolvingSymlinksInPath()
    }

    /// Exact size, then SHA-256 over the whole file. A missing file, a symlink and wrong
    /// bytes all throw rather than degrade into "available". `file` is always built on a
    /// resolved base (bundle root or resolved Documents), so a remaining
    /// `resolvingSymlinksInPath() != path` difference means the entry itself is a link.
    ///
    /// Shared by the mobile copy (1_673_288 B) and the full copy (67_191_396 B): the
    /// pin is a parameter, the check itself is identical — one digest path, no second
    /// weaker one for the larger file.
    private static func pinnedModel(
        _ file: URL, bytes: Int, sha256: String, _ label: String
    ) throws -> JanaiModel {
        guard file.resolvingSymlinksInPath().path == file.path else {
            throw Self.failure("\(label) 模型路径无效")
        }
        let values = try file.resourceValues(forKeys: [
            .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey,
            .contentModificationDateKey, .creationDateKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true else {
            throw Self.failure("\(label) 模型路径无效")
        }
        guard values.fileSize == bytes else {
            throw Self.failure("\(label) 模型字节数不符：\(values.fileSize ?? -1)")
        }
        let stream = try FileHandle(forReadingFrom: file); defer { try? stream.close() }
        var digest = SHA256(), read = 0
        while let chunk = try stream.read(upToCount: 512 * 1024), !chunk.isEmpty {
            read += chunk.count
            guard read <= bytes else { throw Self.failure("\(label) 模型在校验时发生变化") }
            digest.update(data: chunk)
        }
        guard read == bytes,
              digest.finalize().map({ String(format: "%02x", Int($0)) }).joined() == sha256 else {
            throw Self.failure("\(label) 模型校验失败")
        }
        let stamp = "\(read):\(values.contentModificationDate?.timeIntervalSince1970 ?? 0)"
            + ":\(values.creationDate?.timeIntervalSince1970 ?? 0)"
        return JanaiModel(url: file, bytes: read, stamp: stamp)
    }

    private static func janaiInspect(_ file: URL) throws -> JanaiModel {
        try pinnedModel(file, bytes: janaiModelBytes,
                        sha256: janaiModelSHA256, "MangaJaNai")
    }

    /// The first candidate whose bytes are the pinned ones. The rejection names both
    /// allowed paths rather than leaking which check failed.
    private static func janaiVerifiedModel() throws -> JanaiModel {
        for file in try janaiModelCandidates() {
            if let model = try? janaiInspect(file) { return model }
        }
        throw failure(
            "MangaJaNai 模型缺失或校验失败：public/comic_enhancement/janai-span-mobile.onnx"
                + " 或 Documents/mangajanai/janai-span-mobile.onnx")
    }

    /// One CPU session, cached per verified file stamp. Graph level `.basic` and two
    /// intra-op threads are the translation-session policy, unchanged: the enhancement
    /// paths add no new runtime policy, only more models. Called only from the plugin's
    /// serial `work` queue, so the read-modify-write of a slot needs no extra lock.
    private static func openSession(_ slot: inout JanaiSlot, _ model: JanaiModel) throws -> ORTSession {
        if let cached = slot.session, cached.path == model.url.path, cached.stamp == model.stamp {
            return cached.session
        }
        // Drop the previous session before building one, so a failed open cannot leave
        // a session for the replaced file behind.
        slot.session = nil
        let env = try slot.environment ?? ORTEnv(loggingLevel: .warning)
        slot.environment = env
        let options = try ORTSessionOptions()
        try options.setIntraOpNumThreads(2)
        try options.setGraphOptimizationLevel(.basic)
        let session = try ORTSession(env: env, modelPath: model.url.path, sessionOptions: options)
        slot.session = (model.url.path, model.stamp, session)
        return session
    }

    private func janaiOpen(_ model: JanaiModel) throws -> ORTSession {
        try Self.openSession(&janaiMobileSlot, model)
    }

    /// One reusable NCHW input buffer (mobile: 1x3x176x176 = 371_712 B, full:
    /// 1x3x80x80 = 76_800 B). Allocated per call, not cached on the plugin: a failed
    /// run must not leave a tensor-sized block alive.
    private static func tensorBuffer(side: Int) throws -> NSMutableData {
        guard let buffer = NSMutableData(length: 3 * side * side * MemoryLayout<Float>.stride) else {
            throw failure("MangaJaNai 输入缓冲分配失败")
        }
        return buffer
    }

    /// The ORT turn for one tile, shared by the bridge, the full bridge and the self
    /// test: copy the engine's NCHW input into the reused buffer, run, copy the flat
    /// output back into the engine's view. Both views are valid only for the duration
    /// of the call. The geometry is a parameter (176/352 mobile, 80/160 full) so there
    /// is exactly one transport; the engine's own `InputTensor`/`OutputTensor` sides
    /// are checked against it every tile.
    private static func janaiInfer(
        session: ORTSession,
        inputName: String,
        outputNames: [String],
        buffer: NSMutableData,
        side: Int,
        outputSide: Int
    ) -> ReaderMangaJaNaiEngine.TileInfer {
        let inputBytes = 3 * side * side * MemoryLayout<Float>.stride
        let outputFloats = 3 * outputSide * outputSide
        return { input, output in
            guard input.side == side, input.sideArea == side * side,
                  output.side == outputSide, output.sideArea == outputSide * outputSide else {
                throw Self.failure("MangaJaNai 张量几何不符")
            }
            // `NSMutableData.mutableBytes` is already `UnsafeMutableRawPointer`.
            buffer.mutableBytes.copyMemory(from: input.planes, byteCount: inputBytes)
            let value = try ORTValue(tensorData: buffer, elementType: .float,
                                     shape: [1, 3, NSNumber(value: side), NSNumber(value: side)])
            let result = try session.run(withInputs: [inputName: value],
                                         outputNames: Set(outputNames), runOptions: nil)
            guard let name = outputNames.first, let tensor = result[name] else {
                throw Self.failure("MangaJaNai 模型缺少输出")
            }
            let info = try tensor.tensorTypeAndShapeInfo(), data = try tensor.tensorData()
            let shape = info.shape.map(\.intValue)
            guard info.elementType == .float, shape == [1, 3, outputSide, outputSide],
                  data.length == outputFloats * MemoryLayout<Float>.stride else {
                throw Self.failure("MangaJaNai 输出形状无效：\(shape)")
            }
            // ORT owns `data`; the engine's output view is only valid for this call.
            output.planes.update(from: data.bytes.bindMemory(to: Float.self, capacity: outputFloats),
                                 count: outputFloats)
        }
    }

    // MARK: - MangaJaNai mobile enhancement bridge
    //
    // Documents/mangajanai/jobs/<uuid>/input.argb -> output.argb, both little-endian
    // packed ARGB UInt32 (0xAARRGGBB), exactly `width * height` words. The caller has
    // already decoded and oriented the page; this layer owns the bounds, the file
    // contract and the atomic publish, and hands the pixels to
    // `ReaderMangaJaNaiEngine.run` — no sizing, tiling, packing, crop, seam or blend
    // arithmetic is repeated here.

    /// `{ available: boolean }` — true only while one of the two fixed copies hashes to
    /// the pinned digest. Nothing is created, downloaded or repaired by this call.
    @objc func mangaJaNaiMobileStatus(_ call: CAPPluginCall) {
        perform(call) {
            let available = (try? Self.janaiVerifiedModel()) != nil
            return ["available": available]
        }
    }

    /// `{ jobId, width, height, strength } -> { width, height }`. `width`/`height` are
    /// the caller's decoded page; the returned pair is the engine's output geometry
    /// (`MangaJaNai.outputSize`), which is what `output.argb` contains.
    @objc func enhanceMangaJaNaiMobile(_ call: CAPPluginCall) {
        perform(call) {
            // The enhancement holds a page, a 2x neural raster and the engine scratch
            // (tens of MB). Refuse while a translation result is still pinned by the
            // caller, so the two large native working sets never overlap; the caller
            // releases first and retries.
            guard self.output == nil else { throw Self.failure("翻译结果尚未释放，请稍后重试") }
            // Canonical UUID only; `canonicalUUID` compares the round trip, so
            // `1-1-1-1-1` is rejected.
            let jobId = try Self.canonicalUUID(call.getString("jobId"), "MangaJaNai 任务标识")
            guard let width = call.getInt("width"), let height = call.getInt("height"),
                  width > 0, height > 0 else {
                throw Self.failure("MangaJaNai 页面尺寸无效")
            }
            let (pixels, overflow) = width.multipliedReportingOverflow(by: height)
            guard !overflow, pixels <= Self.janaiMaxInputPixels else {
                throw Self.failure("MangaJaNai 页面超过 \(Self.janaiMaxInputPixels) 像素上限")
            }
            guard let strength = call.getDouble("strength"), strength.isFinite,
                  strength >= 0, strength <= 1 else {
                throw Self.failure("MangaJaNai 强度必须是 0 到 1 之间的有限数")
            }
            let model = try Self.janaiVerifiedModel()
            let session = try self.janaiOpen(model)
            let job = try self.janaiJob(jobId, under: [Self.janaiModelFolder, Self.janaiJobFolder],
                                        "MangaJaNai 任务目录")
            let input = try self.janaiInput(job, bytes: pixels * 4)
            let page = try ReaderMangaJaNaiPage(
                width: width, height: height,
                argb32: try Self.janaiDecode(input, pixels: pixels))
            guard let inputName = try session.inputNames().first else {
                throw Self.failure("MangaJaNai 模型缺少输入")
            }
            let outputNames = try session.outputNames()
            // Pinned 1x3x176x176 -> 1x3x352x352: the closure checks the engine's views
            // against these numbers on every tile, so drift fails instead of writing
            // past a buffer.
            guard outputNames.count == 1 else { throw Self.failure("MangaJaNai 模型输出数量不符") }
            let buffer = try Self.tensorBuffer(side: Self.janaiInputSide)
            let infer = Self.janaiInfer(session: session, inputName: inputName,
                                        outputNames: outputNames, buffer: buffer,
                                        side: Self.janaiInputSide, outputSide: Self.janaiOutputSide)
            let result = try ReaderMangaJaNaiEngine.run(
                page: page, working: nil, tileBudget: Int.max, strength: Float(strength),
                infer: infer)
            try self.janaiPublish(result.argb,
                                  to: job.appendingPathComponent(Self.janaiOutputFile))
            return ["width": result.width, "height": result.height]
        }
    }

    /// The job directory. Allowed spellings of the same UUID are tried (the caller's
    /// casing first, then lowercase and uppercase) because iOS volumes are
    /// case-sensitive and the staging side may have used either form; nothing outside
    /// `components` and no non-UUID name can be selected. Every component is checked
    /// against a resolved parent, so a symlinked `mangajanai`, `jobs` (or `full`) or job
    /// folder is rejected. Nothing is created — `input.argb` must already be staged, so
    /// a missing job is an error.
    private func janaiJob(_ id: String, under components: [String], _ label: String) throws -> URL {
        let root = try Self.janaiPath(components, label, creating: false)
        for name in [id, id.lowercased(), id.uppercased()] {
            let job = root.appendingPathComponent(name, isDirectory: true)
            if Self.janaiDirectory(job) { return job }
        }
        throw Self.failure("\(label)无效：Documents/\(components.joined(separator: "/"))/\(id.lowercased())")
    }

    /// A fixed component chain below the resolved Documents directory. Every level must
    /// be a real directory whose own path resolves to itself, so a symlinked
    /// `mangajanai` / `full` / `staging` / `<uuid>` can never redirect a read, a write
    /// or a delete outside its own folder. `creating` is used only by the full model
    /// commit; the read-only callers get a "not available" error instead.
    private static func janaiPath(_ components: [String], _ label: String, creating: Bool) throws -> URL {
        var url = try janaiDocuments()
        for name in components {
            url = url.appendingPathComponent(name, isDirectory: true)
            if creating, !FileManager.default.fileExists(atPath: url.path) {
                try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            }
            guard janaiDirectory(url) else { throw failure("\(label)无效") }
        }
        return url
    }

    /// A real directory whose own path resolves to itself. The parent is already
    /// resolved by the caller, so this cannot be fooled by `/var` -> `/private/var`.
    private static func janaiDirectory(_ url: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory)
            && isDirectory.boolValue && url.resolvingSymlinksInPath().path == url.path
    }

    /// `input.argb` must be a regular file of exactly `width * height * 4` bytes. The
    /// size is checked before reading and again after EOF, so a file swapped or grown
    /// mid-read is rejected instead of producing a half-page.
    private func janaiInput(_ job: URL, bytes: Int) throws -> URL {
        let file = job.appendingPathComponent(Self.janaiInputFile)
        guard file.resolvingSymlinksInPath().path == file.path else {
            throw Self.failure("MangaJaNai 输入数据无效")
        }
        let values = try file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true,
              values.fileSize == bytes else {
            throw Self.failure("MangaJaNai 输入数据无效：需要 \(bytes) 字节的 input.argb")
        }
        return file
    }

    /// Little-endian packed ARGB -> the engine's `0xAARRGGBB` words, streamed in whole
    /// pixels. Streamed rather than one `Data`: at the 16_777_216-pixel cap a second
    /// full copy would otherwise dominate the peak. Byte assembly instead of a
    /// `bindMemory` cast because a read buffer's alignment is not guaranteed, and up to
    /// three trailing bytes are carried between reads so a short read cannot shear a
    /// pixel across two chunks.
    private static func janaiDecode(_ file: URL, pixels: Int) throws -> [UInt32] {
        var argb = [UInt32](repeating: 0, count: pixels)
        let stream = try FileHandle(forReadingFrom: file)
        defer { try? stream.close() }
        var carry: [UInt8] = []
        carry.reserveCapacity(8)
        var index = 0
        while true {
            guard let data = try stream.read(upToCount: 64 * 1024), !data.isEmpty else { break }
            try data.withUnsafeBytes { raw in
                guard let source = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
                var offset = 0
                // Finish the pixel the previous read left open.
                while !carry.isEmpty && offset < data.count {
                    carry.append(source[offset])
                    offset += 1
                    if carry.count == 4 {
                        // Bounded *before* the store: an over-long file must throw, not
                        // write past `argb`.
                        guard index < pixels else {
                            throw failure("MangaJaNai 输入数据无效：超过 \(pixels) 像素")
                        }
                        argb[index] = UInt32(carry[0]) | (UInt32(carry[1]) << 8)
                            | (UInt32(carry[2]) << 16) | (UInt32(carry[3]) << 24)
                        index += 1
                        carry.removeAll(keepingCapacity: true)
                    }
                }
                while offset + 4 <= data.count {
                    guard index < pixels else {
                        throw failure("MangaJaNai 输入数据无效：超过 \(pixels) 像素")
                    }
                    argb[index] = UInt32(source[offset]) | (UInt32(source[offset + 1]) << 8)
                        | (UInt32(source[offset + 2]) << 16) | (UInt32(source[offset + 3]) << 24)
                    index += 1
                    offset += 4
                }
                while offset < data.count {
                    carry.append(source[offset])
                    offset += 1
                }
            }
        }
        guard index == pixels, carry.isEmpty else {
            throw failure("MangaJaNai 输入数据在校验时发生变化")
        }
        return argb
    }

    /// Atomic publish inside the job folder: write `output.argb.<uuid>.tmp`, sync it,
    /// then move/replace it over `output.argb`. The staging file is removed on every
    /// failure, so no reader can ever observe a partial page under the final name. A
    /// pre-existing symlink at the target would make `replaceItemAt` write through it,
    /// so it is refused first.
    private func janaiPublish(_ argb: [UInt32], to target: URL) throws {
        guard target.resolvingSymlinksInPath().path == target.path else {
            throw Self.failure("MangaJaNai 输出路径无效")
        }
        if let values = try? target.resourceValues(forKeys: [.isSymbolicLinkKey]),
           values.isSymbolicLink == true {
            throw Self.failure("MangaJaNai 输出路径无效")
        }
        let staging = target.deletingLastPathComponent()
            .appendingPathComponent("\(Self.janaiOutputFile).\(UUID().uuidString).tmp")
        guard FileManager.default.createFile(atPath: staging.path, contents: nil) else {
            throw Self.failure("MangaJaNai 输出文件无法创建")
        }
        var published = false
        defer { if !published { try? FileManager.default.removeItem(at: staging) } }
        // 16_384 pixels per write: 64 KiB, a whole number of ARGB words, so the loop
        // never splits a pixel across two writes.
        var chunk = [UInt8](repeating: 0, count: 4 * 16_384)
        let handle = try FileHandle(forWritingTo: staging)
        do {
            var index = 0
            while index < argb.count {
                var offset = 0
                while offset < chunk.count && index < argb.count {
                    let pixel = argb[index]
                    chunk[offset] = UInt8(pixel & 255)
                    chunk[offset + 1] = UInt8((pixel >> 8) & 255)
                    chunk[offset + 2] = UInt8((pixel >> 16) & 255)
                    chunk[offset + 3] = UInt8((pixel >> 24) & 255)
                    offset += 4
                    index += 1
                }
                try handle.write(contentsOf: Data(chunk[0..<offset]))
            }
            try handle.synchronize()
            try handle.close()
        } catch {
            try? handle.close()
            throw error
        }
        chunk.removeAll(keepingCapacity: false)
        if FileManager.default.fileExists(atPath: target.path) {
            _ = try FileManager.default.replaceItemAt(target, withItemAt: staging)
        } else {
            try FileManager.default.moveItem(at: staging, to: target)
        }
        published = true
    }

    // MARK: - MangaJaNai full ESRGAN model (Documents/mangajanai/full)
    //
    // A separate, much larger CPU network than the span-mobile one above: 67_191_396 B
    // FP32 ESRGAN, 1x3x80x80 in -> 1x3x160x160 out (48 core + 2 x 16 halo, 2x). The
    // pinned bytes are exactly the Android `MangaJaNaiFull.SHA256` /
    // `MODEL_BYTES` pair, and the file lives at ONE fixed path —
    // Documents/mangajanai/full/full.onnx — installed from
    // Documents/mangajanai/full/staging/<UUID>/full.onnx.part. Nothing is downloaded or
    // discovered here; the model arrives as a staged `.part` and is only ever moved
    // into place after it hashes to the pin.
    //
    // Full never shares the mobile model's bytes, session or geometry, and it has no
    // bundled copy (67 MB is not shipped in the web payload). Everything else it needs
    // — the resolved-Documents base, the symlink/directory checks, the digest scan and
    // the ORT session policy — is the same code the mobile path uses.

    private static let fullModelFolder = "full"
    private static let fullModelFile = "full.onnx"
    private static let fullStagingFolder = "staging"
    private static let fullPartSuffix = ".part"
    private static let fullModelBytes = 67_191_396
    private static let fullModelSHA256 = "c985d6b78ed1a659867cd5697ce80743ad9ddd73868f463e69c824f15f169eb0"
    /// Full I/O — the engine's own numbers, referenced rather than repeated, so the
    /// transport and the tiling contract cannot drift apart: 80 in, 160 out.
    private static let fullInputSide = ReaderMangaJaNaiFullGeometry.side
    private static let fullOutputSide = ReaderMangaJaNaiFullGeometry.outputSide
    /// Same 16_777_216-pixel page ceiling as the mobile bridge: Full does not lower the
    /// source, so the caller's decoded page is the whole memory bound.
    private static let fullMaxInputPixels = 16_777_216

    /// `Documents/mangajanai/full` — the install target's folder. Created only by the
    /// commit, after the staged bytes already verified; every read-only caller gets an
    /// error while it is absent instead of silently creating a directory tree from a
    /// status poll.
    private static func fullDirectory(creating: Bool) throws -> URL {
        try janaiPath([janaiModelFolder, fullModelFolder], "MangaJaNai 完整模型目录", creating: creating)
    }

    /// The full model's identity fields, read without opening or hashing the file. `nil`
    /// when the file is absent or unreadable, which is exactly "not available".
    private static func fileStamp(_ file: URL) -> String? {
        guard let values = try? file.resourceValues(forKeys: [
            .fileSizeKey, .contentModificationDateKey, .creationDateKey]),
              let size = values.fileSize else { return nil }
        return "\(size):\(values.contentModificationDate?.timeIntervalSince1970 ?? 0)"
            + ":\(values.creationDate?.timeIntervalSince1970 ?? 0)"
    }

    /// The one installed model. A missing file, a symlink, a wrong size and wrong bytes
    /// all throw, so `available` is a digest check, never a file-presence check.
    ///
    /// The digest result is memoized per file stamp because the file is 67 MB and the UI
    /// polls status; the stamp is re-read on every call, so a replaced or touched file
    /// re-hashes instead of being served from the memo. `janaiFullMemo` is cleared by
    /// the commit *before* it swaps the file.
    private static func fullVerifiedModel(memo: inout JanaiModel?) throws -> JanaiModel {
        let file = try fullDirectory(creating: false).appendingPathComponent(fullModelFile)
        if let stamp = fileStamp(file), let cached = memo,
           cached.url.path == file.path, cached.stamp == stamp {
            return cached
        }
        let model = try pinnedModel(
            file, bytes: fullModelBytes, sha256: fullModelSHA256, "MangaJaNai 完整")
        memo = model
        return model
    }

    /// `{ available: boolean }`. Never creates, downloads or repairs anything, and never
    /// touches a session — a status poll cannot disturb a run in flight.
    @objc func mangaJaNaiFullStatus(_ call: CAPPluginCall) {
        perform(call) {
            let available = (try? Self.fullVerifiedModel(memo: &self.janaiFullMemo)) != nil
            return ["available": available]
        }
    }

    /// `{ jobId } -> { available: boolean }`. `jobId` selects the staging folder only:
    /// `Documents/mangajanai/full/staging/<uuid>/full.onnx.part`. The staged bytes are
    /// verified against the pin *before* anything is replaced, and the install itself is
    /// a single atomic `replaceItemAt`/move — so an already-verified `full.onnx` is
    /// never deleted, truncated or half-overwritten by a failed commit. `available` is
    /// read back from the installed file, not assumed.
    ///
    /// The caller's staging file is consumed (moved) on success and left alone on
    /// failure, so a retry can re-use it. No path, size, digest or model choice comes
    /// from the caller.
    @objc func commitMangaJaNaiFullModel(_ call: CAPPluginCall) {
        perform(call) {
            let jobId = try Self.canonicalUUID(call.getString("jobId"), "MangaJaNai 完整模型任务标识")
            // The staging folder goes through the same UUID/casing/symlink-checked job
            // resolver as a job: `staging/<uuid>` and `jobs/<uuid>` differ only in name,
            // so there is one scoped path implementation, not a second weaker one.
            let job = try self.janaiJob(
                jobId, under: [Self.janaiModelFolder, Self.fullModelFolder, Self.fullStagingFolder],
                "MangaJaNai 完整模型暂存目录")
            let part = job.appendingPathComponent(Self.fullModelFile + Self.fullPartSuffix)
            // Verify the staged bytes against the *installed* contract first: same size,
            // same digest, regular file, no symlink. A `.part` that fails here is never
            // moved and no target directory is created, so the verified model already in
            // place cannot be damaged by a bad commit.
            _ = try Self.pinnedModel(
                part, bytes: Self.fullModelBytes, sha256: Self.fullModelSHA256, "MangaJaNai 完整")
            let directory = try Self.fullDirectory(creating: true)
            let target = directory.appendingPathComponent(Self.fullModelFile)
            guard target.resolvingSymlinksInPath().path == target.path else {
                throw Self.failure("MangaJaNai 完整模型路径无效")
            }
            if let values = try? target.resourceValues(forKeys: [.isSymbolicLinkKey]),
               values.isSymbolicLink == true {
                throw Self.failure("MangaJaNai 完整模型路径无效")
            }
            // Any cached session or memo was built from the file about to disappear; drop
            // them *before* the swap so a concurrent status/run cannot serve replaced
            // weights.
            self.janaiFullSlot.session = nil
            self.janaiFullMemo = nil
            // Stage the verified bytes *inside* the target directory, so the final step is
            // a same-directory atomic replace(2) rather than a cross-directory move. Until
            // that rename commits, the previous `full.onnx` stays intact and readable.
            let staged = directory.appendingPathComponent(
                "\(Self.fullModelFile).\(UUID().uuidString).tmp")
            try FileManager.default.moveItem(at: part, to: staged)
            var installed = false
            // Pre-swap failures put the verified `.part` back, so the caller can retry
            // with the same job without staging 67 MB again. Post-swap failures do not
            // run this: the new model is already in place.
            defer {
                if !installed { try? FileManager.default.moveItem(at: staged, to: part) }
            }
            if FileManager.default.fileExists(atPath: target.path) {
                _ = try FileManager.default.replaceItemAt(target, withItemAt: staged)
            } else {
                try FileManager.default.moveItem(at: staged, to: target)
            }
            installed = true
            // Read the installed file back: `available` is the post-commit digest, never
            // an assumption. A throw here leaves the (already verified) new file in
            // place, so the caller's next status poll can still succeed.
            let verifiedModel = try Self.fullVerifiedModel(memo: &self.janaiFullMemo)
            return ["available": verifiedModel.bytes == Self.fullModelBytes]
        }
    }

    /// `{ jobId, width, height, strength } -> { width, height }`.
    ///
    /// Documents/mangajanai/jobs/<uuid>/input.argb -> output.argb — the *same* job
    /// folder, file names and little-endian packed ARGB UInt32 (0xAARRGGBB) contract as
    /// the mobile bridge, so one caller-side codec and one job lifetime serve both; only
    /// the model, the session and the engine differ. The work handed to
    /// `ReaderMangaJaNaiFullEngine.run` is the full engine's: 48/16 tiling over the
    /// *original* resolution, 80 -> 160 per tile, linear blend. Nothing about sizing,
    /// tiling, packing, cropping, compositing or blending is repeated in this file, and no
    /// per-tile data is transported: the session closure reads and writes in-process.
    @objc func enhanceMangaJaNaiFull(_ call: CAPPluginCall) {
        perform(call) {
            // Same rule as mobile: the caller's translation tensors must be released
            // first, so two multi-tens-of-MB native working sets never overlap.
            guard self.output == nil else { throw Self.failure("翻译结果尚未释放，请稍后重试") }
            let jobId = try Self.canonicalUUID(call.getString("jobId"), "MangaJaNai 完整任务标识")
            guard let width = call.getInt("width"), let height = call.getInt("height"),
                  width > 0, height > 0 else {
                throw Self.failure("MangaJaNai 页面尺寸无效")
            }
            let (pixels, overflow) = width.multipliedReportingOverflow(by: height)
            guard !overflow, pixels <= Self.fullMaxInputPixels else {
                throw Self.failure("MangaJaNai 页面超过 \(Self.fullMaxInputPixels) 像素上限")
            }
            guard let strength = call.getDouble("strength"), strength.isFinite,
                  strength >= 0, strength <= 1 else {
                throw Self.failure("MangaJaNai 强度必须是 0 到 1 之间的有限数")
            }
            let model = try Self.fullVerifiedModel(memo: &self.janaiFullMemo)
            let session = try Self.openSession(&self.janaiFullSlot, model)
            let job = try self.janaiJob(
                jobId, under: [Self.janaiModelFolder, Self.janaiJobFolder], "MangaJaNai 任务目录")
            let input = try self.janaiInput(job, bytes: pixels * 4)
            let page = try ReaderMangaJaNaiPage(
                width: width, height: height,
                argb32: try Self.janaiDecode(input, pixels: pixels))
            guard let inputName = try session.inputNames().first else {
                throw Self.failure("MangaJaNai 模型缺少输入")
            }
            let outputNames = try session.outputNames()
            // Pinned 1x3x80x80 -> 1x3x160x160; checked per tile by the shared closure.
            guard outputNames.count == 1 else { throw Self.failure("MangaJaNai 模型输出数量不符") }
            let buffer = try Self.tensorBuffer(side: Self.fullInputSide)
            let infer = Self.janaiInfer(
                session: session, inputName: inputName, outputNames: outputNames, buffer: buffer,
                side: Self.fullInputSide, outputSide: Self.fullOutputSide)
            let result = try ReaderMangaJaNaiFullEngine.run(
                page: page, strength: Float(strength), infer: infer)
            try self.janaiPublish(result.argb,
                                  to: job.appendingPathComponent(Self.janaiOutputFile))
            return ["width": result.width, "height": result.height]
        }
    }

    // MARK: - MangaJaNai span-mobile self test (DEBUG + simulator only)
    //
    // Narrowly scoped CI hook on top of the shared model/session helpers above: it adds
    // only the deterministic fixture page, the expectations and the report. No path,
    // size, digest, strength or model choice comes from the caller, so the hook cannot
    // be steered to another file.
    //
    // The page is the portable fixture's deterministic input (180x140, splitmix64
    // seed 0x5EED00A1, HWC RGB) and is regenerated in-process — nothing is read from
    // the bundle. At that size the Android caps are inert (working == page, 2x2 grid,
    // 4 inferences), so the run exercises tile read, replication, NCHW packing, the
    // 48 px halo crop, both seam bands and the strength blend.
    //
    // Reported: dimensions, counts and small non-image fingerprints only —
    //   page.sha256     215f29d7725a6a506baf9cc6e8d19514ef56c7ef927ef14d6003b402817fa14e
    //   blend.neural    4e1cc551a36eb420bde5465a50c318f2b3e05a472ba02623bd77958863e97d82
    //   blend.combined  024b88106d3aa0084959abcdb01d680ac1c9409d43a034093259fa513b1f1adf
    // (fixture `blend.digests` is reference-only; ORT/EP versions may move the last bit,
    // so CI should compare samples within tolerance and treat digests as evidence.)
    //
    // Expected at the ten probe coordinates below, from
    // parity/fixtures/mangajanai-span-mobile-image.parity.json (atol 1.0):
    //   (0,0)      179,118,189      (255,0)    81,93,79       (256,0)   172,154,92
    //   (359,0)     69,61,29        (0,279)   165,231,54     (255,255) 162,90,165
    //   (256,256)  188,82,143       (359,279) 203,52,87      (179,139) 185,107,183
    //   (180,140)   65,55,199
    #if DEBUG && targetEnvironment(simulator)
    private static let janaiPageSeed: UInt64 = 0x5EED_00A1
    private static let janaiPageWidth = 180
    private static let janaiPageHeight = 140
    private static let janaiStrength: Float = 0.6
    /// Fixture-gated blend sample coordinates; every one is a `blend.samples` entry.
    private static let janaiProbes: [(x: Int, y: Int)] = [
        (0, 0), (255, 0), (256, 0), (359, 0), (0, 279),
        (255, 255), (256, 256), (359, 279), (179, 139), (180, 140),
    ]

    /// The hook's method and helpers sit inside the outer
    /// `#if DEBUG && targetEnvironment(simulator)` region, so a device or Release build
    /// contains no such method and `pluginMethods` never lists it. CI additionally has
    /// to opt in through the same environment flag the other simulator probes use.
    @objc func mangaJaNaiSelfTest(_ call: CAPPluginCall) {
        guard ProcessInfo.processInfo.environment["CIALLO_NATIVE_TESTS"] == "1" else {
            call.reject("Simulator tests are disabled")
            return
        }
        perform(call) {
            // The hook must not race the translation tensors or re-enter itself.
            guard self.output == nil else { throw Self.failure("翻译正在进行，请稍后重试") }
            return try self.janaiRun(try Self.janaiVerifiedModel())
        }
    }

    /// Runs the engine once and reports dimensions, counts and small fingerprints.
    private func janaiRun(_ model: JanaiModel) throws -> [String: Any] {
        // The ONNX contract is pinned literally (1x3x176x176 -> 1x3x352x352) in the
        // shared helpers above, which check the engine's `InputTensor`/`OutputTensor`
        // views at every inference, so drift fails loudly instead of writing past a
        // buffer.
        let side = Self.janaiInputSide
        let outputSide = Self.janaiOutputSide
        let inputFloats = 3 * side * side
        let outputFloats = 3 * outputSide * outputSide
        let modelBytes = model.bytes
        guard modelBytes == Self.janaiModelBytes else {
            throw Self.failure("MangaJaNai 模型字节数与契约不符")
        }
        let session = try janaiOpen(model)
        guard let inputName = try session.inputNames().first else { throw Self.failure("MangaJaNai 模型缺少输入") }
        let outputNames = try session.outputNames()
        guard outputNames.count == 1 else { throw Self.failure("MangaJaNai 模型输出数量不符") }

        let page = try Self.janaiPage()
        // Reused across the four tiles: 371_712 B in, 1_486_848 B out.
        let inputBytes = inputFloats * MemoryLayout<Float>.stride
        let inputData = try Self.tensorBuffer(side: side)
        let infer = Self.janaiInfer(session: session, inputName: inputName,
                                    outputNames: outputNames, buffer: inputData,
                                    side: side, outputSide: outputSide)

        let started = DispatchTime.now().uptimeNanoseconds
        let limits = ReaderMangaJaNaiLimits.mobile
        let pagePixels = Self.janaiPageWidth * Self.janaiPageHeight
        guard pagePixels <= limits.maxPagePixels,
              pagePixels <= limits.maxWorkingPixels,
              Swift.max(Self.janaiPageWidth, Self.janaiPageHeight) <= limits.maxWorkingEdge else {
            throw Self.failure("MangaJaNai 夹具超出移动端预算")
        }
        let result = try ReaderMangaJaNaiEngine.run(
            page: page, working: nil, tileBudget: Int.max, strength: Self.janaiStrength, limits: limits, infer: infer)
        let elapsed = DispatchTime.now().uptimeNanoseconds - started

        guard result.width == 360, result.height == 280,
              result.workingWidth == 180, result.workingHeight == 140,
              result.neuralWidth == 360, result.neuralHeight == 280,
              result.tileCount == 4, result.inferenceCount == 4,
              result.argb.count == 360 * 280, result.neuralArgb.count == 360 * 280 else {
            throw Self.failure("MangaJaNai 运行几何与夹具不符")
        }
        // Four distinct tiles, so the capacity-1 cache must not have short-circuited any
        // inference. `cacheHits` is reported rather than asserted: a hit would already
        // show up as `inferenceCount < 4` above.

        // Probe values come straight from the engine's final ARGB raster.
        var probes: [[Int]] = []
        for probe in Self.janaiProbes {
            let pixel = result.argb[probe.y * result.width + probe.x]
            probes.append([
                probe.x, probe.y,
                Int((pixel >> 16) & 255), Int((pixel >> 8) & 255), Int(pixel & 255),
            ])
        }

        // Reported memory is this run's actual ceiling, computed from the fixture size,
        // not the worst-case legal-page constant. Engine scratch is bounded and
        // independent of page size: sourceTile + input + output + core + cache + key,
        // which the engine documents as 3_679_232 B and which is recomputed here from
        // the pinned geometry (176 side, 256 core) rather than read out of the engine.
        let sideArea = side * side
        let coreArea = 3 * Self.janaiCoreSide * Self.janaiCoreSide
        let scratch = sideArea * 4          // sourceTile  (30_976 px)
            + inputFloats * 4               // input       (92_928 f)
            + outputFloats * 4              // output      (371_712 f)
            + coreArea * 4 * 2              // core + cache (196_608 f each)
            + sideArea * 4                  // cacheKey    (30_976 px)
        let neuralPixels = result.neuralWidth * result.neuralHeight
        let bandBytes = result.width * Self.janaiBandHeight * 4 * 2
        let runPeak = scratch
            + pagePixels * 4
            + neuralPixels * 4
            + pagePixels * 4
            + result.argb.count * 4
            + bandBytes
            + inputBytes
            + outputFloats * MemoryLayout<Float>.stride
        // Each nested object is explicitly `[String: Any]`: a heterogeneous literal
        // would otherwise need inference through `Any`, which Swift rejects outright.
        // Named `modelInfo`, not `model`: `model` is this function's parameter and is
        // still live above (`janaiOpen(model)`), so reusing the name here would shadow
        // it in the same scope. The sibling keys below follow the same `…Info` shape.
        let modelInfo: [String: Any] = ["file": Self.janaiModelFile, "bytes": modelBytes,
                                        "sha256": Self.janaiModelSHA256]
        let pageInfo: [String: Any] = ["width": Self.janaiPageWidth, "height": Self.janaiPageHeight,
                                       "pixels": pagePixels, "seed": String(Self.janaiPageSeed),
                                       "sha256": Self.janaiPageDigest]
        let inputInfo: [String: Any] = ["shape": [1, 3, side, side], "floats": inputFloats,
                                        "bytes": inputBytes]
        let outputInfo: [String: Any] = ["shape": [1, 3, outputSide, outputSide],
                                         "floats": outputFloats,
                                         "bytes": outputFloats * MemoryLayout<Float>.stride]
        let resultInfo: [String: Any] = ["width": result.width, "height": result.height,
                                         "workingWidth": result.workingWidth,
                                         "workingHeight": result.workingHeight,
                                         "neuralWidth": result.neuralWidth,
                                         "neuralHeight": result.neuralHeight,
                                         "tileCount": result.tileCount,
                                         "inferenceCount": result.inferenceCount,
                                         "cacheHits": result.cacheHits,
                                         "strength": Double(Self.janaiStrength)]
        let digests: [String: Any] = ["neural": Self.janaiDigest(result.neuralArgb),
                                      "combined": Self.janaiDigest(result.argb)]
        let budget: [String: Any] = ["engineScratchBytes": scratch,
                                     "runPeakBytes": runPeak,
                                     "worstCaseEnginePeakBytes": ReaderMangaJaNaiLimits.enginePeakBytes,
                                     "elapsedNanoseconds": Int(elapsed)]
        return [
            "model": modelInfo,
            "page": pageInfo,
            "input": inputInfo,
            "output": outputInfo,
            "result": resultInfo,
            "probes": probes,
            "digests": digests,
            "budget": budget,
            "provider": "CPUExecutionProvider",
        ]
    }

    /// splitmix64 high bytes -> HWC RGB, exactly as the fixture generator does, then
    /// widened to the engine's opaque ARGB order. 25_200 pixels, one allocation.
    private static func janaiPage() throws -> ReaderMangaJaNaiPage {
        var state = janaiPageSeed
        var argb = [UInt32](repeating: 0xFF00_0000, count: janaiPageWidth * janaiPageHeight)
        var raw = [UInt8](repeating: 0, count: 3 * janaiPageWidth * janaiPageHeight)
        for index in 0..<raw.count {
            state = state &+ 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            z ^= z >> 31
            raw[index] = UInt8((z >> 56) & 0xFF)
        }
        for pixel in 0..<argb.count {
            let base = pixel * 3
            argb[pixel] = 0xFF00_0000
                | (UInt32(raw[base]) << 16)
                | (UInt32(raw[base + 1]) << 8)
                | UInt32(raw[base + 2])
        }
        guard janaiDigest(raw) == janaiPageDigest else { throw failure("MangaJaNai 夹具页面不可复现") }
        return try ReaderMangaJaNaiPage(width: janaiPageWidth, height: janaiPageHeight, argb32: argb)
    }

    /// The fixture stores these rasters as little-endian `UInt32`, so the digest must be
    /// byte-identical to `page.sha256` / `blend.digests.*` to be comparable.
    private static func janaiDigest(_ pixels: [UInt32]) -> String {
        var bytes = [UInt8](repeating: 0, count: pixels.count * 4)
        for (index, pixel) in pixels.enumerated() {
            bytes[index * 4] = UInt8(pixel & 255)
            bytes[index * 4 + 1] = UInt8((pixel >> 8) & 255)
            bytes[index * 4 + 2] = UInt8((pixel >> 16) & 255)
            bytes[index * 4 + 3] = UInt8((pixel >> 24) & 255)
        }
        return janaiDigest(bytes)
    }

    private static func janaiDigest(_ bytes: [UInt8]) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", Int($0)) }.joined()
    }

    /// `page.sha256` of parity/fixtures/mangajanai-span-mobile-image.parity.json,
    /// independently reproduced from the recorded seed before this hook was written.
    private static let janaiPageDigest = "215f29d7725a6a506baf9cc6e8d19514ef56c7ef927ef14d6003b402817fa14e"
    #endif
}
