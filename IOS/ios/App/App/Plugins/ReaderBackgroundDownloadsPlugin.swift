import Capacitor
import CryptoKit
import Foundation

private func backgroundFailure(_ text: String) -> NSError {
    NSError(domain: "ReaderBackgroundDownload", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
}

/// One durable session. Only unauthenticated HTTPS transfers enter this session:
/// iOS follows background redirects without calling the app's redirect delegate.
///
/// Recovery mirrors Android DownloadWorker's `.tmp` + `.resume` checkpoint:
/// URLSession hands back `NSURLSessionDownloadTaskResumeData` when an attempt is
/// interrupted, so those bytes are parked next to a fingerprint stamp and only a
/// retry of the same request may reuse them. An explicit pause keeps the parked
/// bytes; an explicit discard leaves a tombstone so a late delegate callback
/// cannot resurrect cancelled work (including after a relaunch).
final class ReaderBackgroundDownloadSession: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    static let shared = ReaderBackgroundDownloadSession()
    static let identifier = "com.aistudio.ciallo.reader.background-books"
    private static let maxBytes: Int64 = 512 * 1024 * 1024
    private static let maxResumeBytes = 4 * 1024 * 1024
    private let queue = DispatchQueue(label: "reader.background-downloads", qos: .utility)
    private var callbacks: [() -> Void] = []
    /// Task identifiers whose delegate callbacks are stale (paused, discarded or replaced).
    private var discarded = Set<Int>()
    /// Per-key attempt counter: callbacks of a superseded attempt must not write files.
    private var generations: [String: Int] = [:]
    private var taskGenerations: [Int: Int] = [:]
    private var activeTasks: [String: URLSessionDownloadTask] = [:]
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        config.isDiscretionary = false
        config.sessionSendsLaunchEvents = true
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 3600
        config.httpMaximumConnectionsPerHost = 4
        let delegates = OperationQueue()
        delegates.maxConcurrentOperationCount = 1; delegates.underlyingQueue = queue
        return URLSession(configuration: config, delegate: self, delegateQueue: delegates)
    }()
    private struct Item: Codable {
        let fingerprint: String
        let status: Int?
        let headers: [String: String]?
        let url: String?
        let size: Int64?
        let error: String?
    }

    func connect(completion: (() -> Void)? = nil) {
        queue.async {
            if let completion = completion { self.callbacks.append(completion) }
            _ = self.session
        }
    }

    private func files(_ key: String, _ ext: String) throws -> URL {
        var root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .standardizedFileURL.resolvingSymlinksInPath().appendingPathComponent("reader-background-books", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        guard root.resolvingSymlinksInPath().path == root.path else { throw backgroundFailure("后台下载目录无效") }
        var values = URLResourceValues(); values.isExcludedFromBackup = true; try? root.setResourceValues(values)
        return root.appendingPathComponent(key + "." + ext)
    }

    private func metadata(_ key: String) -> Item? {
        guard let path = try? files(key, "json"),
              let data = try? Data(contentsOf: path), data.count <= 300 * 1024 else { return nil }
        return try? JSONDecoder().decode(Item.self, from: data)
    }

    private func save(_ item: Item, key: String) throws {
        try JSONEncoder().encode(item).write(to: files(key, "json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func discard(_ key: String) throws {
        try Data().write(to: files(key, "discard"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        for ext in ["json", "body", "resume", "fingerprint", "request"] {
            if let path = try? files(key, ext) { try? FileManager.default.removeItem(at: path) }
        }
    }

    /// Stale terminal state only; a fingerprint-matched resume checkpoint survives
    /// until the replacing attempt reports its own outcome.
    private func clearResult(_ key: String) {
        for ext in ["json", "body", "discard"] {
            if let path = try? files(key, ext) { try? FileManager.default.removeItem(at: path) }
        }
    }

    /// The fingerprint and attempt token that own the slot survive relaunch.
    private func claim(_ key: String, request: String) throws {
        try Data(request.utf8).write(to: files(key, "request"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func owns(_ key: String, request: String) -> Bool {
        guard let path = try? files(key, "request"),
              let owner = try? String(contentsOf: path, encoding: .utf8) else { return true }
        return owner == request
    }

    private func identity(_ task: URLSessionTask) -> (key: String, fingerprint: String, request: String)? {
        let parts = task.taskDescription?.split(separator: ".", omittingEmptySubsequences: false)
        guard let parts = parts, parts.count == 2 || parts.count == 3,
              Self.isKey(String(parts[0])), Self.isKey(String(parts[1])) else { return nil }
        if parts.count == 3 && UUID(uuidString: String(parts[2])) == nil { return nil }
        return (String(parts[0]), String(parts[1]), parts.dropFirst().joined(separator: "."))
    }

    static func isKey(_ key: String) -> Bool { key.count == 64 && key.allSatisfy { "0123456789abcdef".contains($0) } }

    private func tasks(_ block: @escaping ([String: URLSessionDownloadTask]) -> Void) {
        session.getAllTasks { tasks in
            self.queue.async {
                var current = self.activeTasks.filter { key, task in
                    task.state != .completed && task.state != .canceling &&
                        !self.hasDiscardIntent(key) && self.isCurrent(task)
                }
                for task in tasks {
                    guard let item = self.identity(task) else { continue }
                    guard let download = task as? URLSessionDownloadTask, task.state != .completed,
                          task.state != .canceling, !self.discarded.contains(task.taskIdentifier) else { continue }
                    guard !self.hasDiscardIntent(item.key), self.isCurrent(task) else {
                        self.retire(task, key: item.key)
                        continue
                    }
                    current[item.key] = current[item.key] ?? download
                }
                self.activeTasks = current
                block(current)
            }
        }
    }

    /* ---------- attempt identity: late callbacks cannot overwrite replacement work ---------- */

    @discardableResult
    private func advance(_ key: String) -> Int {
        let next = (generations[key] ?? 0) + 1
        generations[key] = next
        return next
    }

    private func generation(of task: URLSessionTask) -> Int? {
        if let known = taskGenerations[task.taskIdentifier] { return known }
        guard let item = identity(task) else { return nil }
        let value = generations[item.key, default: 0]
        taskGenerations[task.taskIdentifier] = value
        return value
    }

    private func isCurrent(_ task: URLSessionTask) -> Bool {
        guard let item = identity(task), let value = generation(of: task), owns(item.key, request: item.request) else { return false }
        return value == generations[item.key, default: 0]
    }

    private func retire(_ task: URLSessionTask, key: String) {
        discarded.insert(task.taskIdentifier)
        if activeTasks[key]?.taskIdentifier == task.taskIdentifier { activeTasks[key] = nil }
        task.cancel()
    }

    /* ---------- recoverable checkpoint (Android `.resume` + validator equivalent) ---------- */

    private func hasResume(_ key: String, fingerprint: String) -> Bool {
        guard let stamp = try? String(contentsOf: files(key, "fingerprint"), encoding: .utf8), stamp == fingerprint,
              let path = try? files(key, "resume"),
              let size = try? path.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return false }
        return size > 0 && size <= Self.maxResumeBytes
    }

    private func parkedResume(_ key: String, fingerprint: String) -> Data? {
        guard hasResume(key, fingerprint: fingerprint),
              let data = try? Data(contentsOf: files(key, "resume")), !data.isEmpty else { return nil }
        return data
    }

    private func saveResume(_ data: Data, key: String, fingerprint: String) throws {
        try data.write(to: files(key, "resume"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        try Data(fingerprint.utf8).write(to: files(key, "fingerprint"), options: .atomic)
    }

    private func clearResume(_ key: String) {
        for ext in ["resume", "fingerprint"] {
            if let path = try? files(key, ext) { try? FileManager.default.removeItem(at: path) }
        }
    }

    private func hasDiscardIntent(_ key: String) -> Bool {
        guard let path = try? files(key, "discard") else { return false }
        return FileManager.default.fileExists(atPath: path.path)
    }

    private func completed(_ item: Item, key: String) -> Bool {
        guard item.status != nil, let size = item.size, let body = try? files(key, "body"),
              let found = try? body.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return false }
        return Int64(found) == size
    }

    /* ---------- plugin operations ---------- */

    func start(_ call: CAPPluginCall, key: String, request: URLRequest, fingerprint: String) {
        queue.async {
            self.tasks { tasks in
                if let task = tasks[key], self.identity(task)?.fingerprint == fingerprint { call.resolve(); return }
                let wasDiscarded = self.hasDiscardIntent(key)
                // Only a *validated* completion short-circuits; a metadata row whose body is
                // gone must be restarted instead of reporting a phantom "ready".
                if !wasDiscarded, let item = self.metadata(key), item.fingerprint == fingerprint,
                   self.completed(item, key: key) { call.resolve(); return }
                // Read the parked checkpoint before a fresh attempt clears terminal state.
                let resume = wasDiscarded ? nil : self.parkedResume(key, fingerprint: fingerprint)
                do {
                    let directory = try self.files(key, "body").deletingLastPathComponent()
                    let capacity = try directory.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity ?? 0
                    guard capacity >= 16 * 1024 * 1024 else { throw backgroundFailure("存储空间不足，请清理后重试") }
                    let owner = fingerprint + "." + UUID().uuidString
                    try self.claim(key, request: owner)
                    if let old = tasks[key] { self.retire(old, key: key) }
                    if wasDiscarded { self.clearResume(key) }
                    // Clears stale body/error state *and* an old discard tombstone: this
                    // start is a new explicit intent for the same request fingerprint.
                    // The fingerprint-matched checkpoint stays on disk until the new
                    // attempt produces its own outcome, so a failed hand-off loses nothing.
                    self.clearResult(key)
                    let generation = self.advance(key)
                    let task = resume.map { self.session.downloadTask(withResumeData: $0) } ?? self.session.downloadTask(with: request)
                    task.taskDescription = key + "." + owner
                    self.taskGenerations[task.taskIdentifier] = generation
                    self.activeTasks[key] = task
                    task.resume()
                    call.resolve()
                } catch { call.reject(error.localizedDescription) }
            }
        }
    }

    func status(_ call: CAPPluginCall, key: String) {
        queue.async {
            self.tasks { tasks in
                if self.hasDiscardIntent(key) { call.resolve(["state": "missing"]); return }
                // A validated completion is authoritative; a stale failure must never
                // shadow a live retry that `start` already relaunched.
                if let item = self.metadata(key), let status = item.status, let headers = item.headers,
                   let url = item.url, let size = item.size, self.completed(item, key: key) {
                    call.resolve(["state": "ready", "status": status, "headers": headers, "url": url, "size": size]); return
                }
                if let task = tasks[key] {
                    call.resolve(["state": "running", "written": task.countOfBytesReceived, "total": task.countOfBytesExpectedToReceive]); return
                }
                if let item = self.metadata(key) {
                    if let error = item.error {
                        call.resolve(["state": "failed", "error": error, "resume": self.hasResume(key, fingerprint: item.fingerprint)]); return
                    }
                    if item.status != nil {
                        call.resolve(["state": "failed", "error": "后台下载文件不完整", "resume": self.hasResume(key, fingerprint: item.fingerprint)]); return
                    }
                }
                call.resolve(["state": "missing"])
            }
        }
    }

    func read(_ call: CAPPluginCall, key: String, offset: Int64, length: Int) {
        queue.async {
            do {
                guard !self.hasDiscardIntent(key), let size = self.metadata(key)?.size,
                      offset <= size - Int64(length) else { throw backgroundFailure("后台下载文件读取范围无效") }
                let handle = try FileHandle(forReadingFrom: self.files(key, "body")); defer { try? handle.close() }
                try handle.seek(toOffset: UInt64(offset))
                let bytes = try handle.read(upToCount: length) ?? Data()
                guard bytes.count == length else { throw backgroundFailure("后台下载文件不完整") }
                call.resolve(["data": bytes.base64EncodedString()])
            } catch { call.reject(error.localizedDescription) }
        }
    }

    func stop(_ call: CAPPluginCall, key: String, keep: Bool) {
        queue.async {
            self.tasks { tasks in
                if !keep {
                    // Persist cancellation before removing data or releasing the session task.
                    do {
                        try self.discard(key)
                        self.advance(key)
                        if let task = tasks[key] { self.retire(task, key: key) }
                        call.resolve()
                    } catch {
                        call.reject(error.localizedDescription)
                    }
                    return
                }
                guard let task = tasks[key] else { call.resolve(); return }
                self.discarded.insert(task.taskIdentifier)
                if self.activeTasks[key]?.taskIdentifier == task.taskIdentifier { self.activeTasks[key] = nil }
                let fingerprint = self.identity(task)?.fingerprint
                let generation = self.generation(of: task)
                task.cancel(byProducingResumeData: { data in
                    self.queue.async {
                        // A replacement attempt owns the key now: its files must win.
                        guard generation == nil || generation == self.generations[key, default: 0],
                              !self.hasDiscardIntent(key) else { call.resolve(); return }
                        if let data = data, let fingerprint = fingerprint, !data.isEmpty, data.count <= Self.maxResumeBytes {
                            do {
                                try self.saveResume(data, key: key, fingerprint: fingerprint)
                                // Keep the fingerprint-bound checkpoint *and* a row so
                                // `status`/`restorable` can see the paused work.
                                try self.save(Item(fingerprint: fingerprint, status: nil, headers: nil, url: nil,
                                                    size: nil, error: "后台下载已暂停"), key: key)
                            } catch { self.clearResume(key) }
                        } else {
                            self.clearResume(key)
                            if let fingerprint = fingerprint {
                                try? self.save(Item(fingerprint: fingerprint, status: nil, headers: nil, url: nil,
                                                    size: nil, error: "后台下载已暂停"), key: key)
                            }
                        }
                        call.resolve()
                    }
                })
            }
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let item = identity(downloadTask), !hasDiscardIntent(item.key),
              !discarded.contains(downloadTask.taskIdentifier), isCurrent(downloadTask) else { return }
        if totalBytesWritten > Self.maxBytes || totalBytesExpectedToWrite > Self.maxBytes {
            clearResume(item.key)
            try? save(Item(fingerprint: item.fingerprint, status: nil, headers: nil, url: nil, size: nil, error: "下载文件过大"), key: item.key)
            // A terminal verdict owns the key: the cancel callback must not rewrite it.
            discarded.insert(downloadTask.taskIdentifier)
            downloadTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let item = identity(downloadTask), isCurrent(downloadTask),
              !discarded.contains(downloadTask.taskIdentifier), !hasDiscardIntent(item.key) else { return }
        do {
            guard let response = downloadTask.response as? HTTPURLResponse, let final = response.url,
                  final.scheme?.lowercased() == "https",
                  let size = try location.resourceValues(forKeys: [.fileSizeKey]).fileSize, Int64(size) <= Self.maxBytes else {
                throw backgroundFailure("后台下载响应无效或超过大小限制")
            }
            var headers: [String: String] = [:]
            for (key, value) in response.allHeaderFields { headers[String(describing: key).lowercased()] = String(describing: value) }
            guard headers.reduce(0, { $0 + $1.key.utf8.count + $1.value.utf8.count }) <= 256 * 1024 else { throw backgroundFailure("后台下载响应头过大") }
            var status = response.statusCode
            // A download task resumed by Foundation can report 206 even though
            // its temp file contains the combined body from the original GET.
            if status == 206, let range = headers["content-range"], let total = range.split(separator: "/").last,
               Int64(total) == Int64(size) {
                status = 200
                headers.removeValue(forKey: "content-range")
                headers["content-length"] = String(size)
            }
            // A validated completion for this exact request stays authoritative.
            if let existing = metadata(item.key), existing.fingerprint == item.fingerprint, completed(existing, key: item.key) { return }
            let file = try files(item.key, "body")
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            try FileManager.default.moveItem(at: location, to: file)
            clearResume(item.key)
            try save(Item(fingerprint: item.fingerprint, status: status, headers: headers,
                          url: final.absoluteString, size: Int64(size), error: nil), key: item.key)
        } catch {
            clearResult(item.key)
            clearResume(item.key)
            discarded.insert(downloadTask.taskIdentifier)
            try? save(Item(fingerprint: item.fingerprint, status: nil, headers: nil, url: nil, size: nil, error: error.localizedDescription), key: item.key)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let item = identity(task) else { return }
        let stale = !isCurrent(task) || hasDiscardIntent(item.key)
        taskGenerations.removeValue(forKey: task.taskIdentifier)
        if activeTasks[item.key]?.taskIdentifier == task.taskIdentifier { activeTasks[item.key] = nil }
        if discarded.remove(task.taskIdentifier) != nil { return } // explicit pause/discard owns the state
        if stale { return }
        // Never overwrite a matching validated completion or a newer request's work.
        if let existing = metadata(item.key), existing.fingerprint != item.fingerprint || existing.status != nil { return }
        guard let failure = error else { return }
        let ns = failure as NSError
        if let data = ns.userInfo[NSURLSessionDownloadTaskResumeData] as? Data, !data.isEmpty, data.count <= Self.maxResumeBytes {
            // URLSession reported recoverable bytes: keep them bound to this request
            // fingerprint so the next attempt of the same request resumes, and tell
            // the caller the interruption is resumable.
            do {
                try saveResume(data, key: item.key, fingerprint: item.fingerprint)
                try? save(Item(fingerprint: item.fingerprint, status: nil, headers: nil, url: nil, size: nil, error: "后台下载连接中断"), key: item.key)
            } catch {
                clearResume(item.key)
                try? save(Item(fingerprint: item.fingerprint, status: nil, headers: nil, url: nil, size: nil, error: "后台下载连接中断"), key: item.key)
            }
        } else {
            // No native checkpoint was reported this time. A checkpoint parked for the
            // same request fingerprint (e.g. by an explicit pause before relaunch) is
            // still valid — drop it only when it belongs to a different request.
            if let stamp = try? String(contentsOf: files(item.key, "fingerprint"), encoding: .utf8), stamp != item.fingerprint {
                clearResume(item.key)
            }
            // Without a checkpoint the JS worker falls back to its own HTTP Range resume.
            try? save(Item(fingerprint: item.fingerprint, status: nil, headers: nil, url: nil, size: nil, error: "后台下载连接中断"), key: item.key)
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let pending = callbacks; callbacks.removeAll()
        DispatchQueue.main.async { for callback in pending { callback() } }
    }
}

@objc(ReaderBackgroundDownloadsPlugin)
final class ReaderBackgroundDownloadsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ReaderBackgroundDownloadsPlugin"
    let jsName = "ReaderBackgroundDownloads"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]
    private let downloads = ReaderBackgroundDownloadSession.shared
    private func key(_ call: CAPPluginCall) -> String? {
        guard let key = call.getString("key"), ReaderBackgroundDownloadSession.isKey(key) else {
            call.reject("后台下载任务无效"); return nil
        }
        return key
    }
    @objc func start(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        guard let raw = call.getString("url"), raw.utf8.count <= 16 * 1024, let url = URL(string: raw),
              url.scheme?.lowercased() == "https", url.host != nil, url.user == nil, url.password == nil else {
            call.reject("后台下载需要公开 HTTPS 链接"); return
        }
        let headers = call.getObject("headers") ?? [:]
        let allowed = ["accept", "accept-encoding", "user-agent"]
        var request = URLRequest(url: url); request.httpShouldHandleCookies = false
        var identity = raw + "\n"
        for name in headers.keys.sorted() {
            guard allowed.contains(name.lowercased()), let value = headers[name] as? String,
                  value.utf8.count <= 4096, !value.contains("\r"), !value.contains("\n"), !value.contains("\0") else {
                call.reject("后台下载不能附带登录凭据"); return
            }
            request.setValue(value, forHTTPHeaderField: name); identity += "\(name.lowercased()):\(value)\n"
        }
        let fingerprint = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", Int($0)) }.joined()
        downloads.start(call, key: key, request: request, fingerprint: fingerprint)
    }
    @objc func status(_ call: CAPPluginCall) { if let key = key(call) { downloads.status(call, key: key) } }
    @objc func stop(_ call: CAPPluginCall) { if let key = key(call) { downloads.stop(call, key: key, keep: call.getBool("keep") == true) } }
    @objc func read(_ call: CAPPluginCall) {
        guard let key = key(call), let offset = call.getDouble("offset"), offset.isFinite,
              offset >= 0, offset <= 512 * 1024 * 1024, offset == offset.rounded(.down),
              let length = call.getInt("length"), (1...512 * 1024).contains(length) else {
            call.reject("后台下载读取参数无效"); return
        }
        downloads.read(call, key: key, offset: Int64(offset), length: length)
    }
}
