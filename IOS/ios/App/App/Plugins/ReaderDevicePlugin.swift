import UIKit
import Capacitor
#if DEBUG && targetEnvironment(simulator)
import WebKit
#endif

@objc(ReaderDevicePlugin)
public class ReaderDevicePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ReaderDevicePlugin"
    public let jsName = "ReaderDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setScreenAwake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeClipboard", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "volumeStats", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportStartup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "testConfiguration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportCapabilities", returnType: CAPPluginReturnPromise)
    ]

    @objc func testConfiguration(_ call: CAPPluginCall) {
        #if DEBUG && targetEnvironment(simulator)
        call.resolve(["enabled": ProcessInfo.processInfo.environment["CIALLO_NATIVE_TESTS"] == "1"])
        #else
        call.resolve(["enabled": false])
        #endif
    }

    #if DEBUG
    // Bind both diagnostics to the actual application process. Never accept this
    // identity from JS: a previous process may have left a valid-looking report.
    private func diagnosticSnapshot(_ fields: [String: Any]) -> [String: Any] {
        var result = fields
        result["timestamp"] = Date().timeIntervalSince1970
        #if targetEnvironment(simulator)
        if let launchID = ProcessInfo.processInfo.environment["CIALLO_LAUNCH_ID"] {
            result["launchID"] = launchID
            result["pid"] = ProcessInfo.processInfo.processIdentifier
            result["bundleID"] = Bundle.main.bundleIdentifier
            result["version"] = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString")
            result["build"] = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion")
        }
        #endif
        return result
    }
    #endif

    @objc func reportCapabilities(_ call: CAPPluginCall) {
        #if DEBUG && targetEnvironment(simulator)
        guard ProcessInfo.processInfo.environment["CIALLO_NATIVE_TESTS"] == "1" else { call.reject("Simulator tests are disabled"); return }
        do {
            let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            // `complete` 由 JS 在全部探针产出记录后才置真；CI 只认这一份终态快照。
            let result = diagnosticSnapshot(["checks": call.getArray("checks") ?? [], "complete": call.getBool("complete") ?? false,
                "expected": call.getInt("expected") ?? 0])
            try JSONSerialization.data(withJSONObject: result).write(to: root.appendingPathComponent("reader-capabilities.json"), options: .atomic)
            call.resolve()
        } catch { call.reject(error.localizedDescription) }
        #else
        call.reject("Simulator tests are disabled")
        #endif
    }

    #if DEBUG && targetEnvironment(simulator)
    // The simulator can retain Documents across installs. Check the model locations
    // before the bridge starts and again at readiness, not just the order of CI steps.
    private static func smokeModelsAbsent() -> Bool {
        let fm = FileManager.default
        guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first,
              let resources = Bundle.main.resourceURL else { return false }
        let folders = [
            docs.appendingPathComponent("manga_translate_models"),
            docs.appendingPathComponent("mangajanai"),
            docs.appendingPathComponent("mangajanai/full"),
            resources.appendingPathComponent("public/comic_enhancement")
        ]
        for folder in folders {
            do {
                let files = try fm.contentsOfDirectory(atPath: folder.path)
                if files.contains(where: { $0.lowercased().hasSuffix(".onnx") }) { return false }
            } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
                continue
            } catch { return false }
        }
        return true
    }

    private let modelsAbsentAtLaunch: Bool? = {
        guard ProcessInfo.processInfo.environment["CIALLO_LAUNCH_ID"]?.hasSuffix("-smoke") == true else { return nil }
        return ReaderDevicePlugin.smokeModelsAbsent()
    }()

    // StartupGate awaits reportStartup before it can mount the router. Poll only
    // after resolving the JS call, otherwise waiting for a screen would deadlock.
    // Only a fixed screen name crosses the bridge, never text from the library.
    private func waitForEntryScreen(at target: URL, until deadline: DispatchTime) {
        let probe = """
        (() => {
          if (document.visibilityState !== 'visible') return '';
          const page = document.querySelector('#root .onboarding-page, #root .home-page');
          if (!page || !page.innerText.trim()) return '';
          const rect = page.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1) return '';
          const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
          if (!hit || !page.contains(hit)) return '';
          return page.classList.contains('onboarding-page') ? 'onboarding' : 'bookshelf';
        })()
        """
        guard let webView = bridge?.webView else { return }
        webView.evaluateJavaScript(probe) { [weak self] value, error in
            guard let self = self else { return }
            let screen = value as? String ?? ""
            if screen.isEmpty && error == nil && DispatchTime.now() < deadline {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                    self?.waitForEntryScreen(at: target, until: deadline)
                }
                return
            }
            var fields: [String: Any] = screen.isEmpty
                ? ["phase": "error", "detail": error?.localizedDescription ?? "No visible entry screen"]
                : ["phase": "ready", "detail": "", "screen": screen]
            if let absent = self.modelsAbsentAtLaunch {
                let origin = self.bridge?.webView?.url
                fields["localWebView"] = origin?.scheme == "capacitor" && origin?.host == "localhost"
                fields["nativeTestsEnabled"] = ProcessInfo.processInfo.environment["CIALLO_NATIVE_TESTS"] == "1"
                fields["modelsAbsentAtLaunch"] = absent
                fields["modelsAbsentAtReady"] = ReaderDevicePlugin.smokeModelsAbsent()
            }
            do {
                try JSONSerialization.data(withJSONObject: self.diagnosticSnapshot(fields)).write(to: target, options: .atomic)
            } catch {
                NSLog("Unable to publish native entry screen: %@", error.localizedDescription)
            }
        }
    }
    #endif

    @objc func reportStartup(_ call: CAPPluginCall) {
        #if DEBUG
        do {
            var result = diagnosticSnapshot(["phase": call.getString("phase") ?? "unknown",
                "detail": call.getString("detail") ?? ""])
            let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            let target = root.appendingPathComponent("reader-startup.json")
            #if targetEnvironment(simulator)
            if result["launchID"] != nil && result["phase"] as? String == "ready" {
                result["phase"] = "rendering"
                try JSONSerialization.data(withJSONObject: result).write(to: target, options: .atomic)
                call.resolve()
                DispatchQueue.main.async { [weak self] in
                    self?.waitForEntryScreen(at: target, until: .now() + 30)
                }
                return
            }
            #endif
            try JSONSerialization.data(withJSONObject: result).write(to: target, options: .atomic)
            call.resolve()
        } catch { call.reject(error.localizedDescription) }
        #else
        call.resolve()
        #endif
    }

    @objc func setScreenAwake(_ call: CAPPluginCall) {
        guard let enabled = call.getBool("enabled") else {
            call.reject("enabled is required")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = enabled
            call.resolve()
        }
    }

    @objc func writeClipboard(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("text is required")
            return
        }
        DispatchQueue.main.async {
            UIPasteboard.general.string = text
            call.resolve()
        }
    }

    @objc func shareText(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("text is required")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("当前无法打开系统分享", "SHARE_UNAVAILABLE")
                return
            }
            let activity = UIActivityViewController(activityItems: [text], applicationActivities: nil)
            activity.title = call.getString("title")
            if let popover = activity.popoverPresentationController {
                popover.sourceView = host.view
                popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
                popover.permittedArrowDirections = []
            }
            activity.completionWithItemsHandler = { _, _, _, error in
                if let error = error { call.reject(error.localizedDescription) }
                else { call.resolve() }
            }
            host.present(activity, animated: true)
        }
    }

    @objc func volumeStats(_ call: CAPPluginCall) {
        do {
            let url = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask,
                                                  appropriateFor: nil, create: true)
            let values = try url.resourceValues(forKeys: [.volumeAvailableCapacityKey, .volumeTotalCapacityKey])
            guard let free = values.volumeAvailableCapacity, let total = values.volumeTotalCapacity else {
                call.reject("无法读取设备存储空间", "STORAGE_STATS_UNAVAILABLE")
                return
            }
            call.resolve(["freeBytes": free, "totalBytes": total])
        } catch { call.reject(error.localizedDescription, "STORAGE_STATS_UNAVAILABLE") }
    }
}
