import Foundation
import Darwin
import Network

/// Failures produced while standing up or serving the restricted source proxy.
enum RestrictedSourceError: LocalizedError {
    case unavailable
    case bindTimeout
    case bind(String)
    case invalidHost(String)
    case nonPublicAddress
    case resolveFailed
    case connectionLimit
    case protocolViolation
    case authenticationFailed
    case connectFailed
    case cancelled

    var errorDescription: String? {
        switch self {
        case .unavailable: return "本机受限代理不可用"
        case .bindTimeout: return "本机受限代理监听启动超时"
        case .bind(let detail): return "本机受限代理监听失败：\(detail)"
        case .invalidHost(let host): return "主机名无效：\(host)"
        case .nonPublicAddress: return "目标地址不是公网地址"
        case .resolveFailed: return "目标域名解析失败"
        case .connectionLimit: return "本机受限代理连接数超限"
        case .protocolViolation: return "SOCKS5 协议错误"
        case .authenticationFailed: return "SOCKS5 认证失败"
        case .connectFailed: return "目标地址连接失败"
        case .cancelled: return "本机受限代理已取消"
        }
    }
}

/// A validated answer from getaddrinfo. Constructed only after the filter has
/// accepted every answer, and consumed with its exact bytes (never re-resolved).
struct RestrictedAddress {
    enum Family { case ipv4, ipv6 }

    let family: Family
    let bytes: [UInt8]

    /// NWEndpoint host built from the exact validated bytes; the textual form is
    /// produced by inet_ntop from those same bytes, not from a new lookup.
    var endpointHost: NWEndpoint.Host? {
        switch family {
        case .ipv4:
            guard bytes.count == 4, let text = RestrictedAddress.text(bytes, AF_INET), let address = IPv4Address(text) else { return nil }
            return .ipv4(address)
        case .ipv6:
            guard bytes.count == 16, let text = RestrictedAddress.text(bytes, AF_INET6), let address = IPv6Address(text) else { return nil }
            return .ipv6(address)
        }
    }

    private static func text(_ bytes: [UInt8], _ family: Int32) -> String? {
        var output = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
        let ok = bytes.withUnsafeBytes { raw in
            output.withUnsafeMutableBufferPointer { buffer in
                inet_ntop(family, raw.baseAddress, buffer.baseAddress, socklen_t(buffer.count)) != nil
            }
        }
        guard ok else { return nil }
        return output.withUnsafeBufferPointer { buffer in
            guard let base = buffer.baseAddress else { return nil }
            return String(cString: base)
        }
    }
}

/// Host syntax + address policy shared by the URL pre-gate and the SOCKS5
/// CONNECT path. Ungated so iOS 16 code can pre-gate and still fail closed
/// before any proxy is requested. There is deliberately no bypass switch.
enum RestrictedSourceHostPolicy {
    static func validateHost(_ host: String) throws {
        var name = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if name.hasPrefix("[") && name.hasSuffix("]") { name = String(name.dropFirst().dropLast()) }
        if name.hasSuffix(".") { name = String(name.dropLast()) }
        guard !name.isEmpty, name.utf8.count <= 253, name.utf8.allSatisfy({ $0 < 0x80 }) else {
            throw RestrictedSourceError.invalidHost(host)
        }
        if name.contains(":") {
            guard !name.contains("%"), let bytes = ipv6Bytes(name) else { throw RestrictedSourceError.invalidHost(host) }
            guard isPublicIPv6(bytes) else { throw RestrictedSourceError.nonPublicAddress }
            return
        }
        if let bytes = ipv4Bytes(name) {
            guard isPublicIPv4(bytes) else { throw RestrictedSourceError.nonPublicAddress }
            return
        }
        guard !looksNumeric(name) else { throw RestrictedSourceError.invalidHost(host) }
        let labels = name.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count >= 2 else { throw RestrictedSourceError.nonPublicAddress }
        for label in labels {
            let bytes = Array(label.utf8)
            guard (1...63).contains(bytes.count), bytes.first != 0x2d, bytes.last != 0x2d,
                  bytes.allSatisfy({ ($0 >= 0x61 && $0 <= 0x7a) || ($0 >= 0x30 && $0 <= 0x39) || $0 == 0x2d }) else {
                throw RestrictedSourceError.invalidHost(host)
            }
        }
        let reserved = ["localhost", "local", "internal", "home.arpa", "lan", "localdomain"]
        if let suffix = reserved.first(where: { name == $0 || name.hasSuffix("." + $0) }) {
            throw RestrictedSourceError.invalidHost(suffix)
        }
    }

    /// Runs off the listener queue. Any non-public answer for any family rejects
    /// the whole set (mixed public/private DNS answers are refused).
    static func resolve(_ host: String) -> Result<[RestrictedAddress], Error> {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        hints.ai_protocol = IPPROTO_TCP
        var list: UnsafeMutablePointer<addrinfo>?
        // No service string: the port comes from the SOCKS5 request, and asking
        // for one here can fail with EAI_SERVICE on some platforms.
        guard getaddrinfo(host, nil, &hints, &list) == 0, let head = list else {
            return .failure(RestrictedSourceError.resolveFailed)
        }
        defer { freeaddrinfo(list) }
        var addresses: [RestrictedAddress] = []
        var seen = Set<String>()
        var cursor: UnsafeMutablePointer<addrinfo>? = head
        while let entry = cursor {
            let info = entry.pointee
            if info.ai_family == AF_INET, let raw = info.ai_addr {
                var value = raw.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
                let bytes = withUnsafeBytes(of: &value) { Array($0) }
                guard bytes.count == 4, isPublicIPv4(bytes) else { return .failure(RestrictedSourceError.nonPublicAddress) }
                let key = "4:" + bytes.map { String($0) }.joined(separator: ".")
                if seen.insert(key).inserted { addresses.append(RestrictedAddress(family: .ipv4, bytes: bytes)) }
            } else if info.ai_family == AF_INET6, let raw = info.ai_addr {
                var value = raw.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee.sin6_addr }
                let bytes = withUnsafeBytes(of: &value) { Array($0) }
                guard bytes.count == 16, isPublicIPv6(bytes) else { return .failure(RestrictedSourceError.nonPublicAddress) }
                let key = "6:" + bytes.map { String($0) }.joined(separator: ".")
                if seen.insert(key).inserted { addresses.append(RestrictedAddress(family: .ipv6, bytes: bytes)) }
            }
            cursor = info.ai_next
        }
        guard !addresses.isEmpty else { return .failure(RestrictedSourceError.resolveFailed) }
        return .success(addresses)
    }

    static func randomCredential() -> String {
        var generator = SystemRandomNumberGenerator()
        return (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255, using: &generator)) }.joined()
    }

    // MARK: - Literal parsing

    static func ipv4Bytes(_ text: String) -> [UInt8]? {
        var value = in_addr()
        guard inet_pton(AF_INET, text, &value) == 1 else { return nil }
        let bytes = withUnsafeBytes(of: &value) { Array($0) }
        return bytes.count == 4 ? bytes : nil
    }

    static func ipv6Bytes(_ text: String) -> [UInt8]? {
        var value = in6_addr()
        guard inet_pton(AF_INET6, text, &value) == 1 else { return nil }
        let bytes = withUnsafeBytes(of: &value) { Array($0) }
        return bytes.count == 16 ? bytes : nil
    }

    private static func looksNumeric(_ name: String) -> Bool {
        if name.hasPrefix("0x") { return true }
        let labels = name.split(separator: ".", omittingEmptySubsequences: false)
        return !labels.isEmpty && labels.allSatisfy { label in
            !label.isEmpty && label.utf8.allSatisfy { $0 >= 0x30 && $0 <= 0x39 }
        }
    }

    // MARK: - Filters

    /// Rejects every IANA special-purpose IPv4 block that is not globally
    /// reachable, including the shared, documentation, benchmark, multicast and
    /// reserved ranges and the broadcast address.
    static func isPublicIPv4(_ bytes: [UInt8]) -> Bool {
        guard bytes.count == 4 else { return false }
        let value = bytes.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        let blocked: [(UInt32, Int)] = [
            (0x00000000, 8),   // 0.0.0.0/8
            (0x0a000000, 8),   // 10.0.0.0/8
            (0x64400000, 10),  // 100.64.0.0/10
            (0x7f000000, 8),   // 127.0.0.0/8
            (0xa9fe0000, 16),  // 169.254.0.0/16
            (0xac100000, 12),  // 172.16.0.0/12
            (0xc0000000, 24),  // 192.0.0.0/24
            (0xc0000200, 24),  // 192.0.2.0/24
            (0xc0586300, 24),  // 192.88.99.0/24
            (0xc0a80000, 16),  // 192.168.0.0/16
            (0xc6120000, 15),  // 198.18.0.0/15
            (0xc6336400, 24),  // 198.51.100.0/24
            (0xcb007100, 24),  // 203.0.113.0/24
            (0xe0000000, 4),   // 224.0.0.0/4
            (0xf0000000, 4)    // 240.0.0.0/4 (contains 255.255.255.255)
        ]
        for (network, prefix) in blocked {
            let mask: UInt32 = prefix == 0 ? 0 : ~UInt32(0) << (32 - UInt32(prefix))
            if value & mask == network { return false }
        }
        return true
    }

    /// Allow global unicast after excluding reserved, transition and documentation ranges.
    static func isPublicIPv6(_ bytes: [UInt8]) -> Bool {
        guard bytes.count == 16 else { return false }
        guard bytes[0] & 0xe0 == 0x20 else { return false }
        let blocked: [([UInt8], Int)] = [
            ([0x20, 0x01, 0x00], 23),       // IETF special-purpose assignments
            ([0x20, 0x01, 0x0d, 0xb8], 32), // documentation
            ([0x20, 0x02], 16),             // 6to4
            ([0x3f, 0xfe], 16),             // retired 6bone
            ([0x3f, 0xff, 0x00], 20),       // documentation
        ]
        for (prefix, bits) in blocked where matches(bytes, prefix, bits) { return false }
        return true
    }

    private static func matches(_ address: [UInt8], _ prefix: [UInt8], _ bits: Int) -> Bool {
        let whole = bits / 8, remainder = bits % 8
        let required = whole + (remainder == 0 ? 0 : 1)
        // A mis-specified table entry blocks every address (fail closed) rather
        // than silently skipping a restricted range; DEBUG flags the mistake.
        guard prefix.count >= required, address.count >= required else {
            assertionFailure("地址过滤前缀长度不足：/\(bits)")
            return true
        }
        if whole > 0, Array(address[0..<whole]) != Array(prefix[0..<whole]) { return false }
        if remainder == 0 { return true }
        let mask = UInt8(truncatingIfNeeded: 0xff << (8 - remainder))
        return address[whole] & mask == prefix[whole] & mask
    }

    #if DEBUG
    /// Debug-only self tests for the literal filter and the resolver. Production
    /// code uses `validateHost` and the CONNECT-time resolver, never this helper.
    static func selfTest() -> [String] {
        var failures: [String] = []
        func valid(_ host: String) { if (try? validateHost(host)) == nil { failures.append("应接受：\(host)") } }
        func invalid(_ host: String) { if (try? validateHost(host)) != nil { failures.append("应拒绝：\(host)") } }
        valid("example.com")
        valid("8.8.8.8")
        valid("2606:4700:4700::1111")
        invalid("localhost")
        invalid("127.0.0.1")
        invalid("127.1")
        invalid("2130706433")
        invalid("0.0.0.0")
        invalid("10.1.2.3")
        invalid("100.64.0.1")
        invalid("169.254.1.1")
        invalid("172.16.0.1")
        invalid("192.0.0.1")
        invalid("192.168.1.1")
        invalid("198.18.0.1")
        invalid("224.0.0.1")
        invalid("255.255.255.255")
        invalid("[::1]")
        invalid("::")
        invalid("::ffff:8.8.8.8")
        invalid("64:ff9b::808:808")
        invalid("2002:808:808::1")
        invalid("2001:db8::1")
        invalid("3fff::1")
        invalid("fe80::1")
        invalid("fc00::1")
        invalid("ff02::1")
        invalid("example.local")
        invalid("printer")
        if case .success = resolve("localhost") { failures.append("解析器应拒绝 localhost") }
        if case .success = resolve("127.0.0.1") { failures.append("解析器应拒绝 127.0.0.1") }
        return failures
    }
    #endif
}

/// Native restricted source networking for iOS 17+. A loopback-only,
/// credential-authenticated SOCKS5 listener is published through
/// `ProxyConfiguration`, so URLSession keeps its own TLS and HTTP parsing while
/// this proxy resolves, validates and tunnels every destination. The caller
/// keeps redirects and deadlines.
@available(iOS 17.0, *)
final class RestrictedSourceProxy {
    typealias ConfigurationCompletion = (Result<ProxyConfiguration, Error>) -> Void

    static let maximumConnections = 64
    static let bindTimeout: TimeInterval = 5
    static let handshakeTimeout: TimeInterval = 20

    private let queue: DispatchQueue
    private let resolverQueue = DispatchQueue(label: "ciallo.restricted-source.resolve", qos: .utility, attributes: .concurrent)
    private let username = RestrictedSourceHostPolicy.randomCredential()
    private let password = RestrictedSourceHostPolicy.randomCredential()
    private var listener: NWListener?
    private var waiters: [ConfigurationCompletion] = []
    private var settled: Result<ProxyConfiguration, Error>?
    private var ready = false
    private var bindDeadline: DispatchWorkItem?
    private var tunnels: [ObjectIdentifier: RestrictedSourceTunnel] = [:]
    private var pendingResolutions = 0
    #if DEBUG
    private(set) var validatedTunnelCount = 0
    #endif

    init(queue: DispatchQueue) {
        self.queue = queue
    }

    deinit {
        bindDeadline?.cancel()
        // Listener and tunnel state is queue-owned; cancel on that queue after
        // releasing `self` instead of racing the queue from deinit's thread.
        let queue = self.queue
        let listener = self.listener
        let pending = Array(tunnels.values)
        queue.async {
            listener?.cancel()
            for tunnel in pending { tunnel.cancel() }
        }
    }

    /// Completes on `queue`. Repeated calls share one listener; a failure is
    /// replayed, so callers on iOS 16 (or after a bind failure) fail closed.
    func configuration(_ completion: @escaping (Result<ProxyConfiguration, Error>) -> Void) {
        queue.async { self.requestConfiguration(completion) }
    }

    /// URL pre-gate: literal addresses are filtered here, and domain answers are
    /// filtered again at CONNECT time (this gate never replaces that check).
    static func validateHost(_ host: String) throws {
        try RestrictedSourceHostPolicy.validateHost(host)
    }

    private func requestConfiguration(_ completion: @escaping ConfigurationCompletion) {
        if let settled = settled { completion(settled); return }
        waiters.append(completion)
        guard listener == nil else { return }
        start()
    }

    private func start() {
        do {
            let parameters = NWParameters.tcp
            parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
            let listener = try NWListener(using: parameters, on: .any)
            self.listener = listener
            listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
            listener.stateUpdateHandler = { [weak self] state in self?.handle(state) }
            listener.start(queue: queue)
            let deadline = DispatchWorkItem { [weak self] in self?.fail(.bindTimeout) }
            bindDeadline = deadline
            queue.asyncAfter(deadline: .now() + Self.bindTimeout, execute: deadline)
        } catch {
            fail(.bind(error.localizedDescription))
        }
    }

    private func handle(_ state: NWListener.State) {
        switch state {
        case .ready:
            guard let port = listener?.port else { fail(.bind("监听端口无效")); return }
            var configuration = ProxyConfiguration(socksv5Proxy: .hostPort(host: .ipv4(.loopback), port: port))
            // The loopback proxy is the only path: never fall back to a system
            // proxy or a direct connection if it cannot be used.
            configuration.allowFailover = false
            configuration.applyCredential(username: username, password: password)
            bindDeadline?.cancel(); bindDeadline = nil
            succeed(configuration)
        case .failed(let error):
            fail(.bind(error.localizedDescription))
        case .cancelled:
            fail(.cancelled)
        default:
            break
        }
    }

    private func succeed(_ configuration: ProxyConfiguration) {
        guard settled == nil else { return }
        settled = .success(configuration)
        ready = true
        let pending = waiters; waiters.removeAll()
        for completion in pending { completion(.success(configuration)) }
    }

    private func fail(_ error: RestrictedSourceError) {
        if case .failure? = settled { return }
        settled = .failure(error)
        ready = false
        bindDeadline?.cancel(); bindDeadline = nil
        listener?.cancel(); listener = nil
        let pending = waiters; waiters.removeAll()
        for completion in pending { completion(.failure(error)) }
    }

    /// Connections that arrive before the configuration is published are dropped.
    private func accept(_ connection: NWConnection) {
        guard ready, tunnels.count < Self.maximumConnections else { connection.cancel(); return }
        let key = ObjectIdentifier(connection)
        let tunnel = RestrictedSourceTunnel(queue: queue, client: connection, username: username, password: password,
                                            resolve: { [weak self] host, completion in
                                                guard let self = self else { completion(.failure(RestrictedSourceError.cancelled)); return }
                                                guard self.pendingResolutions < 16 else {
                                                    completion(.failure(RestrictedSourceError.connectionLimit)); return
                                                }
                                                self.pendingResolutions += 1
                                                self.resolverQueue.async {
                                                    let result = RestrictedSourceHostPolicy.resolve(host)
                                                    self.queue.async { self.pendingResolutions -= 1; completion(result) }
                                                }
                                            },
                                            validated: { [weak self] in
                                                #if DEBUG
                                                self?.validatedTunnelCount += 1
                                                #endif
                                            },
                                            finished: { [weak self] in self?.tunnels.removeValue(forKey: key) })
        tunnels[key] = tunnel
        tunnel.start()
    }

    #if DEBUG
    /// Debug-only self tests for the host filter and resolver. Production uses
    /// `validateHost` and the CONNECT-time resolver, never this helper.
    static func selfTest() -> [String] { RestrictedSourceHostPolicy.selfTest() }
    #endif
}

/// One authenticated SOCKS5 conversation. All state is on the proxy queue;
/// reads are exact and bounded, each send gates the next read (backpressure),
/// and each direction shuts down independently (half-close).
@available(iOS 17.0, *)
private final class RestrictedSourceTunnel {
    private let queue: DispatchQueue
    private let client: NWConnection
    private let username: String
    private let password: String
    private let resolve: (String, @escaping (Result<[RestrictedAddress], Error>) -> Void) -> Void
    private let validated: () -> Void
    private let finished: () -> Void

    private var outbound: NWConnection?
    private var buffer = Data()
    private var replied = false
    private var established = false
    private var closed = false
    private var deadline: DispatchWorkItem?
    private var clientInputClosed = false
    private var remoteInputClosed = false

    init(queue: DispatchQueue, client: NWConnection, username: String, password: String,
         resolve: @escaping (String, @escaping (Result<[RestrictedAddress], Error>) -> Void) -> Void,
         validated: @escaping () -> Void,
         finished: @escaping () -> Void) {
        self.queue = queue
        self.client = client
        self.username = username
        self.password = password
        self.resolve = resolve
        self.validated = validated
        self.finished = finished
    }

    func start() {
        client.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled: self?.close()
            default: break
            }
        }
        let deadline = DispatchWorkItem { [weak self] in
            guard let self = self, !self.closed, !self.established else { return }
            self.failReply(0x04)
        }
        self.deadline = deadline
        queue.asyncAfter(deadline: .now() + RestrictedSourceProxy.handshakeTimeout, execute: deadline)
        client.start(queue: queue)
        readGreeting()
    }

    func cancel() {
        deadline?.cancel(); deadline = nil
        close()
    }

    // MARK: - Handshake

    private func readGreeting() {
        readExactly(2) { result in
            guard case .success(let header) = result, header[0] == 0x05, header[1] > 0 else {
                self.failReply(0x01); return
            }
            self.readExactly(Int(header[1])) { methods in
                guard case .success(let bytes) = methods else { self.failReply(0x01); return }
                guard bytes.contains(0x02) else {
                    self.send(self.client, Data([0x05, 0xff])) { _ in self.close() }
                    return
                }
                self.send(self.client, Data([0x05, 0x02])) { sent in
                    guard sent else { self.close(); return }
                    self.readAuth()
                }
            }
        }
    }

    private func readAuth() {
        readExactly(2) { result in
            guard case .success(let header) = result, header[0] == 0x01, header[1] > 0 else {
                self.failReply(0x01); return
            }
            self.readExactly(Int(header[1])) { name in
                guard case .success(let nameBytes) = name else { self.failReply(0x01); return }
                self.readExactly(1) { length in
                    guard case .success(let lengthBytes) = length, let secretLength = lengthBytes.first else {
                        self.failReply(0x01); return
                    }
                    self.readExactly(Int(secretLength)) { secret in
                        guard case .success(let secretBytes) = secret else { self.failReply(0x01); return }
                        let offeredName = String(decoding: nameBytes, as: UTF8.self)
                        let offeredSecret = String(decoding: secretBytes, as: UTF8.self)
                        let matches = Self.matches(offeredName, self.username) && Self.matches(offeredSecret, self.password)
                        self.send(self.client, Data([0x01, matches ? 0x00 : 0x01])) { sent in
                            // RFC 1929: after a failed status the server closes;
                            // it must not emit a CONNECT reply.
                            guard sent, matches else { self.close(); return }
                            self.readRequest()
                        }
                    }
                }
            }
        }
    }

    private func readRequest() {
        readExactly(4) { result in
            guard case .success(let header) = result, header[0] == 0x05, header[2] == 0x00 else {
                self.failReply(0x01); return
            }
            guard header[1] == 0x01 else { self.failReply(0x07); return }
            switch header[3] {
            case 0x01:
                self.readExactly(4) { address in
                    guard case .success(let bytes) = address, RestrictedSourceHostPolicy.isPublicIPv4(bytes) else {
                        self.failReply(0x02); return
                    }
                    self.readPort { port in self.connect([RestrictedAddress(family: .ipv4, bytes: bytes)], index: 0, port: port) }
                }
            case 0x04:
                self.readExactly(16) { address in
                    guard case .success(let bytes) = address, RestrictedSourceHostPolicy.isPublicIPv6(bytes) else {
                        self.failReply(0x02); return
                    }
                    self.readPort { port in self.connect([RestrictedAddress(family: .ipv6, bytes: bytes)], index: 0, port: port) }
                }
            case 0x03:
                self.readExactly(1) { length in
                    guard case .success(let lengthBytes) = length, let count = lengthBytes.first, count > 0 else {
                        self.failReply(0x08); return
                    }
                    self.readExactly(Int(count)) { name in
                        guard case .success(let nameBytes) = name, nameBytes.allSatisfy({ $0 < 0x80 }) else {
                            self.failReply(0x08); return
                        }
                        let host = String(decoding: nameBytes, as: UTF8.self)
                        guard (try? RestrictedSourceProxy.validateHost(host)) != nil else {
                            self.failReply(0x02); return
                        }
                        self.readPort { port in
                            self.resolve(host) { result in
                                switch result {
                                case .success(let addresses):
                                    guard !addresses.isEmpty else { self.failReply(0x04); return }
                                    self.connect(addresses, index: 0, port: port)
                                case .failure(let error):
                                    self.failReply(Self.replyCode(error))
                                }
                            }
                        }
                    }
                }
            default:
                self.failReply(0x08)
            }
        }
    }

    private func readPort(_ body: @escaping (UInt16) -> Void) {
        readExactly(2) { result in
            guard case .success(let bytes) = result, bytes.count == 2 else { self.failReply(0x01); return }
            let port = UInt16(bytes[0]) << 8 | UInt16(bytes[1])
            guard port > 0 else { self.failReply(0x01); return }
            body(port)
        }
    }

    // MARK: - Outbound

    /// Tries validated answers in resolver order. Each attempt uses that answer's
    /// exact bytes; nothing is re-resolved and no socket options are chosen.
    private func connect(_ addresses: [RestrictedAddress], index: Int, port: UInt16) {
        guard !closed else { return }
        guard index < addresses.count else { failReply(0x05); return }
        connect(addresses[index], next: index + 1 < addresses.count ? (addresses, index + 1, port) : nil, port: port)
    }

    private func connect(_ address: RestrictedAddress, next: ([RestrictedAddress], Int, UInt16)?, port: UInt16) {
        guard !closed, let host = address.endpointHost, let endpointPort = NWEndpoint.Port(rawValue: port) else {
            if let next = next { connect(next.0, index: next.1, port: next.2) } else { failReply(0x03) }
            return
        }
        let parameters = NWParameters.tcp
        // Connect the validated address directly: system proxy bypassed, no
        // client-selected local endpoint or socket options.
        parameters.preferNoProxies = true
        let connection = NWConnection(host: host, port: endpointPort, using: parameters)
        outbound = connection
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self = self, let connection = connection, self.outbound === connection, !self.closed else { return }
            switch state {
            case .ready:
                self.deadline?.cancel(); self.deadline = nil
                self.replySuccess()
            case .failed:
                self.outbound?.stateUpdateHandler = nil
                self.outbound?.cancel()
                self.outbound = nil
                if let next = next { self.connect(next.0, index: next.1, port: next.2) } else { self.failReply(0x05) }
            case .cancelled:
                if !self.replied, let next = next {
                    self.outbound = nil
                    self.connect(next.0, index: next.1, port: next.2)
                } else {
                    self.failReply(0x05)
                }
            default:
                break
            }
        }
        connection.start(queue: queue)
    }

    private func replySuccess() {
        guard !closed, !replied else { return }
        replied = true
        established = true
        validated()
        // The handshake deadline must not fire once the destination is ready.
        deadline?.cancel(); deadline = nil
        send(client, Self.reply(0x00)) { sent in
            guard sent else { self.close(); return }
            self.startRelay()
        }
    }

    private func failReply(_ code: UInt8) {
        guard !closed else { return }
        guard !replied else { close(); return }
        replied = true
        send(client, Self.reply(code)) { _ in self.close() }
    }

    // MARK: - Relay

    private func startRelay() {
        guard !closed, let outbound = outbound else { close(); return }
        guard !buffer.isEmpty else { pumpClient(); pumpRemote(); return }
        let pending = buffer
        buffer.removeAll(keepingCapacity: false)
        outbound.send(content: pending, contentContext: .defaultStream, isComplete: false, completion: .contentProcessed { [weak self] error in
            guard let self = self, !self.closed else { return }
            if error != nil { self.close(); return }
            self.pumpClient(); self.pumpRemote()
        })
    }

    private func pumpClient() {
        guard !closed, !clientInputClosed, let outbound = outbound else { return }
        client.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { [weak self] data, _, isComplete, _ in
            guard let self = self, !self.closed else { return }
            if let data = data, !data.isEmpty {
                // The next receive waits for this send, so a fast client cannot
                // outrun a slow destination.
                outbound.send(content: data, contentContext: .defaultStream, isComplete: false, completion: .contentProcessed { [weak self] sendError in
                    guard let self = self, !self.closed else { return }
                    if sendError != nil { self.close(); return }
                    if isComplete { self.finishClient() } else { self.pumpClient() }
                })
            } else if isComplete {
                self.finishClient()
            } else {
                self.close()
            }
        }
    }

    private func finishClient() {
        guard !closed, !clientInputClosed, let outbound = outbound else { return }
        clientInputClosed = true
        outbound.send(content: nil as Data?, contentContext: .defaultStream, isComplete: true, completion: .contentProcessed { [weak self] error in
            guard let self = self, !self.closed else { return }
            if error != nil { self.close() } else { self.finishIfBothClosed() }
        })
    }

    private func pumpRemote() {
        guard !closed, !remoteInputClosed, let outbound = outbound else { return }
        outbound.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { [weak self] data, _, isComplete, _ in
            guard let self = self, !self.closed else { return }
            if let data = data, !data.isEmpty {
                self.client.send(content: data, contentContext: .defaultStream, isComplete: false, completion: .contentProcessed { [weak self] sendError in
                    guard let self = self, !self.closed else { return }
                    if sendError != nil { self.close(); return }
                    if isComplete { self.finishRemote() } else { self.pumpRemote() }
                })
            } else if isComplete {
                self.finishRemote()
            } else {
                self.close()
            }
        }
    }

    private func finishRemote() {
        guard !closed, !remoteInputClosed else { return }
        remoteInputClosed = true
        client.send(content: nil as Data?, contentContext: .defaultStream, isComplete: true, completion: .contentProcessed { [weak self] error in
            guard let self = self, !self.closed else { return }
            if error != nil { self.close() } else { self.finishIfBothClosed() }
        })
    }

    private func finishIfBothClosed() {
        if clientInputClosed && remoteInputClosed { close() }
    }

    private func close() {
        guard !closed else { return }
        closed = true
        deadline?.cancel(); deadline = nil
        client.stateUpdateHandler = nil
        outbound?.stateUpdateHandler = nil
        client.cancel()
        outbound?.cancel()
        outbound = nil
        buffer.removeAll(keepingCapacity: false)
        finished()
    }

    // MARK: - Helpers

    private func send(_ connection: NWConnection, _ data: Data, completion: @escaping (Bool) -> Void) {
        connection.send(content: data, contentContext: .defaultStream, isComplete: false, completion: .contentProcessed { error in
            completion(error == nil)
        })
    }

    /// Exact, bounded, fragment-tolerant read. One receive is outstanding at a
    /// time and the pending handshake buffer never exceeds 1 KiB.
    private func readExactly(_ count: Int, _ completion: @escaping (Result<[UInt8], Error>) -> Void) {
        guard !closed else { return }
        if buffer.count >= count {
            let bytes = Array(buffer.prefix(count))
            buffer.removeFirst(count)
            completion(.success(bytes))
            return
        }
        guard count <= 1024 else { failReply(0x01); return }
        let maximum = min(256, count - buffer.count)
        client.receive(minimumIncompleteLength: 1, maximumLength: maximum) { [weak self] data, _, isComplete, error in
            guard let self = self, !self.closed else { return }
            if let data = data, !data.isEmpty {
                self.buffer.append(data)
            } else if isComplete || error != nil {
                self.failReply(0x01); return
            } else {
                self.failReply(0x01); return
            }
            self.readExactly(count, completion)
        }
    }

    private static func reply(_ code: UInt8) -> Data {
        Data([0x05, code, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
    }

    private static func replyCode(_ error: Error) -> UInt8 {
        if let error = error as? RestrictedSourceError {
            switch error {
            case .nonPublicAddress, .invalidHost: return 0x02
            case .connectionLimit: return 0x05
            case .resolveFailed: return 0x04
            default: return 0x01
            }
        }
        return 0x01
    }

    private static func matches(_ value: String, _ expected: String) -> Bool {
        let lhs = Array(value.utf8), rhs = Array(expected.utf8)
        guard lhs.count == rhs.count else { return false }
        var difference: UInt8 = 0
        for index in 0..<lhs.count { difference |= lhs[index] ^ rhs[index] }
        return difference == 0
    }
}
