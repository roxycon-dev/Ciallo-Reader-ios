import Foundation
import AVFoundation
import Capacitor

/// Single-use, clipQueue-confined writer. The web player reads a Directory.Data
/// path into a Blob, so store PCM16 WAV rather than CAF or a web-facing URL.
private final class SpeechClipWriter {
    private static let directory = "cache/reader-speech"
    private static var documents: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    }
    let url: URL
    let path: String
    private var file: AVAudioFile?
    private var bytes = 0
    private var closed = false

    init?() {
        guard let documents = Self.documents else { return nil }
        path = "\(Self.directory)/system-\(UUID().uuidString).wav"
        url = documents.appendingPathComponent(path)
    }

    static func removeOrphans() {
        guard let folder = documents?.appendingPathComponent(directory),
              let files = try? FileManager.default.contentsOfDirectory(
                at: folder, includingPropertiesForKeys: [.isRegularFileKey]
              ) else { return }
        // The directory is shared with custom/online voices. A crash can leave
        // a partial WAV, but only our own UUID namespace is disposable.
        for url in files where url.pathExtension == "wav" {
            let stem = url.deletingPathExtension().lastPathComponent
            guard stem.hasPrefix("system-"), UUID(uuidString: String(stem.dropFirst(7))) != nil,
                  (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { continue }
            try? FileManager.default.removeItem(at: url)
        }
    }

    func discard() {
        closed = true
        file = nil
        try? FileManager.default.removeItem(at: url)
    }

    /// Returns true exactly once, after finalizing and reopening a nonempty WAV.
    func consume(_ buffer: AVAudioBuffer) throws -> Bool {
        guard !closed else { return false }
        do {
            guard let pcm = buffer as? AVAudioPCMBuffer else { throw CocoaError(.fileReadCorruptFile) }
            if pcm.frameLength == 0 {
                closed = true
                if #available(iOS 18.0, *) { file?.close() }
                file = nil // iOS 16/17 finalize the RIFF header on release
                guard bytes > 0, try AVAudioFile(forReading: url).length > 0 else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                return true
            }
            let format = pcm.format
            guard format.sampleRate.isFinite, format.sampleRate > 0, (1...2).contains(format.channelCount),
                  format.commonFormat != .otherFormat else { throw CocoaError(.fileReadCorruptFile) }
            bytes += Int(pcm.frameLength) * Int(format.channelCount) * 2
            guard bytes <= 8 * 1024 * 1024 else { throw CocoaError(.fileWriteOutOfSpace) }
            if file == nil {
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                                        withIntermediateDirectories: true)
                let settings: [String: Any] = [
                    AVFormatIDKey: kAudioFormatLinearPCM,
                    AVSampleRateKey: format.sampleRate,
                    AVNumberOfChannelsKey: format.channelCount,
                    AVLinearPCMBitDepthKey: 16,
                    AVLinearPCMIsFloatKey: false,
                    AVLinearPCMIsBigEndianKey: false
                ]
                file = try AVAudioFile(forWriting: url, settings: settings,
                                       commonFormat: format.commonFormat, interleaved: format.isInterleaved)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                var output = url
                try output.setResourceValues(values)
            }
            guard let file, file.processingFormat.sampleRate == format.sampleRate,
                  file.processingFormat.channelCount == format.channelCount,
                  file.processingFormat.commonFormat == format.commonFormat,
                  file.processingFormat.isInterleaved == format.isInterleaved else {
                throw CocoaError(.fileReadCorruptFile)
            }
            try file.write(from: pcm)
            return false
        } catch {
            discard()
            throw error
        }
    }
}

@objc(TtsPlugin)
public class TtsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TtsPlugin"
    public let jsName = "Tts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "synthesize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelSynthesis", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "releaseClip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getVoices", returnType: CAPPluginReturnPromise)
    ]

    private let synthesizer = AVSpeechSynthesizer()
    private var pendingSpeakCall: CAPPluginCall?
    private var currentUtteranceId: String?
    private var utteranceIds: [ObjectIdentifier: String] = [:]
    private var requestGeneration = 0
    private let voiceQueue = DispatchQueue(label: "ciallo.speech.voices", qos: .userInitiated)
    // A render never changes the playback session, queue or delegate of direct speech.
    // Request identity and ownership of completed URLs are confined to the main queue.
    private let clipQueue = DispatchQueue(label: "ciallo.speech.files", qos: .userInitiated)
    private let renderVoices = DispatchQueue(label: "ciallo.speech.renderVoices", qos: .userInitiated)
    private var rendering: (writer: SpeechClipWriter, synth: AVSpeechSynthesizer, call: CAPPluginCall)?
    private var finishedClips: [URL] = []
    private var observesInterruptions = false
    /// An explicit user pause must survive an `interruption ended` notification.
    private var userPaused = false
    /// Whether an interruption began while this utterance was speaking/paused.
    private var interruptedWhileSpeaking = false

    private func identifier(of utterance: AVSpeechUtterance) -> String {
        utteranceIds[ObjectIdentifier(utterance)] ?? ""
    }

    public override func load() {
        super.load()
        synthesizer.delegate = self
        clipQueue.async { SpeechClipWriter.removeOrphans() }
        if !observesInterruptions {
            observesInterruptions = true
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(handleAudioSessionInterruption(_:)),
                name: AVAudioSession.interruptionNotification,
                object: nil
            )
        }
    }

    deinit {
        let pending = rendering?.writer
        let completed = finishedClips
        clipQueue.async {
            pending?.discard()
            for url in completed { try? FileManager.default.removeItem(at: url) }
        }
        if observesInterruptions {
            NotificationCenter.default.removeObserver(
                self,
                name: AVAudioSession.interruptionNotification,
                object: nil
            )
        }
    }

    /// Re-applies the same category/mode, switching only `.duckOthers`.
    ///
    /// Android 1.6.13 `TtsManager.kt` replaces the old "any focus change pauses"
    /// with `ttsFocusShouldPause` / `ttsFocusShouldDuck` and a 0.25 gain for
    /// `AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK`, restoring 1.0 on `AUDIOFOCUS_GAIN`.
    /// iOS has **no** can-duck focus callback: AVAudioSession publishes only
    /// `interruptionNotification` (began/ended + `.shouldResume`) and
    /// `silenceSecondaryAudioHintNotification`; notifications mix over
    /// `.playback` audio instead of asking the app to duck. Fabricating a
    /// can-duck callback here would be a fake native claim, so the native
    /// preferred interruption handling (system pauses; resume only when
    /// `.shouldResume` and the user did not pause) is kept. This helper is the
    /// closest honest equivalent of `setDucked(true/false)`: it controls only
    /// whether *other* apps are ducked by our session, and dropping
    /// `.duckOthers` on pause restores their pre-duck gain.
    private func applyPlaybackCategory(duckOthers: Bool) throws {
        try AVAudioSession.sharedInstance().setCategory(
            .playback,
            mode: .spokenAudio,
            options: duckOthers ? [.duckOthers] : []
        )
    }

    @objc private func handleAudioSessionInterruption(_ notification: Notification) {
        guard
            let info = notification.userInfo,
            let rawType = info[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: rawType)
        else {
            return
        }

        DispatchQueue.main.async {
            switch type {
            case .began:
                // Native preferred handling: the system pauses synthesis itself.
                // Only remember that a resume may be offered when it ends.
                // `pendingSpeakCall` is the request that has not finished or been
                // cancelled yet, so it survives the system's own pause (isSpeaking
                // may already be false / isPaused may not be set yet).
                self.interruptedWhileSpeaking = self.pendingSpeakCall != nil
                // We are no longer producing audio, so stop ducking other apps
                // for the duration of the interruption (best effort: changing the
                // category can fail while the session is interrupted; the ended
                // branch retries the restore).
                try? self.applyPlaybackCategory(duckOthers: false)
            case .ended:
                let rawOptions = (info[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0
                let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
                let shouldResume = options.contains(.shouldResume)
                let resume = shouldResume
                    && self.interruptedWhileSpeaking
                    && !self.userPaused
                    && self.synthesizer.isPaused
                self.interruptedWhileSpeaking = false
                guard resume else {
                    // Not resuming (no `.shouldResume`, or the user paused, or the
                    // system already ended synthesis): drop `.duckOthers` and hand
                    // the session back so other apps' gain is restored instead of
                    // staying ducked behind a session that is not playing. The
                    // utterance stays at the system's paused position; an explicit
                    // `resume()`/`stop()` still settles it and cannot wedge.
                    if !self.synthesizer.isSpeaking {
                        try? self.applyPlaybackCategory(duckOthers: false)
                        try? AVAudioSession.sharedInstance().setActive(
                            false,
                            options: [.notifyOthersOnDeactivation]
                        )
                    }
                    return
                }
                try? self.applyPlaybackCategory(duckOthers: true)
                try? AVAudioSession.sharedInstance().setActive(true)
                _ = self.synthesizer.continueSpeaking()
            @unknown default:
                break
            }
        }
    }

    @objc func speak(_ call: CAPPluginCall) {
        guard let text = call.getString("text"), !text.isEmpty else { call.reject("text is required"); return }
        DispatchQueue.main.async {
            self.requestGeneration += 1
            let generation = self.requestGeneration
            self.synthesizer.stopSpeaking(at: .immediate)
            self.finishPendingSpeak(rejectMessage: nil)
            // A new utterance is fresh playback: it clears both the explicit
            // user pause and any interruption bookkeeping from the old one.
            self.userPaused = false
            self.interruptedWhileSpeaking = false
            self.pendingSpeakCall = call
            self.voiceQueue.async {
                // A cold system voice database can block on XPC for a minute.
                // Resolve voices and activate audio without blocking UIKit.
                let voiceId = call.getString("voice") ?? ""
                let language = call.getString("lang") ?? ""
                let voice = !voiceId.isEmpty ? AVSpeechSynthesisVoice(identifier: voiceId)
                    : !language.isEmpty ? AVSpeechSynthesisVoice(language: language) : nil
                var preparationError: String?
                if !voiceId.isEmpty && voice == nil { preparationError = "unknown voice identifier" }
                if preparationError == nil {
                    do {
                        try self.applyPlaybackCategory(duckOthers: true)
                        try AVAudioSession.sharedInstance().setActive(true)
                    } catch { preparationError = error.localizedDescription }
                }
                let resolvedError = preparationError
                DispatchQueue.main.async {
                    guard generation == self.requestGeneration else { return }
                    if let message = resolvedError { self.finishPendingSpeak(rejectMessage: message); return }
                    self.performSpeak(call, voice: voice)
                }
            }
        }
    }

    private func makeUtterance(_ text: String, rawRate: Double, rawPitch: Double) -> AVSpeechUtterance {
        let utterance = AVSpeechUtterance(string: text)
        let rate = rawRate.isFinite ? rawRate : 1.0
        let clampedRate = min(max(rate, 0.25), 4.0)
        utterance.rate = Float(min(max(clampedRate * 0.5, 0.0), 1.0))

        let pitch = rawPitch.isFinite ? rawPitch : 1.0
        let clampedPitch = min(max(pitch, 0.25), 4.0)
        utterance.pitchMultiplier = Float(min(max(clampedPitch, 0.5), 2.0))
        return utterance
    }

    private func performSpeak(_ call: CAPPluginCall, voice: AVSpeechSynthesisVoice?) {
        guard let text = call.getString("text"), !text.isEmpty else {
            call.reject("text is required")
            return
        }
        let utterance = makeUtterance(text, rawRate: call.getDouble("rate") ?? 1,
                                      rawPitch: call.getDouble("pitch") ?? 1)
        utterance.voice = voice

        let utteranceId = UUID().uuidString
        currentUtteranceId = utteranceId
        utteranceIds[ObjectIdentifier(utterance)] = utteranceId
        pendingSpeakCall = call
        synthesizer.speak(utterance)
    }

    @objc func synthesize(_ call: CAPPluginCall) {
        guard let text = call.getString("text"), text.utf16.count <= 4096,
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let writer = SpeechClipWriter() else {
            call.reject("Expected a nonempty speech segment and an available cache")
            return
        }
        let voiceId = call.getString("voiceId") ?? ""
        let language = call.getString("lang") ?? ""
        let rate = call.getDouble("rate") ?? 1
        let pitch = call.getDouble("pitch") ?? 1
        let volume = call.getDouble("volume") ?? 1
        DispatchQueue.main.async {
            self.abortRender("Synthesis superseded")
            self.rendering = (writer, AVSpeechSynthesizer(), call)
            // Also covers voice lookup and voices which never deliver a final buffer.
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self, weak writer] in
                guard let self, let writer, self.rendering?.writer === writer else { return }
                self.abortRender("Speech synthesis timed out")
            }
            // A cold lookup must not hold the direct-speech fallback queue.
            self.renderVoices.async { [weak self, weak writer] in
                guard writer != nil else { return }
                let voice = !voiceId.isEmpty ? AVSpeechSynthesisVoice(identifier: voiceId)
                    : !language.isEmpty ? AVSpeechSynthesisVoice(language: language) : nil
                DispatchQueue.main.async { [weak self, weak writer] in
                    guard let self, let writer, self.rendering?.writer === writer else { return }
                    if !voiceId.isEmpty && voice == nil {
                        self.abortRender("unknown voice identifier")
                        return
                    }
                    let utterance = self.makeUtterance(text, rawRate: rate, rawPitch: pitch)
                    utterance.voice = voice
                    utterance.volume = Float(volume.isFinite ? min(max(volume, 0), 1) : 1)
                    self.writeClip(utterance, writer: writer) { url, path in
                        call.resolve(["uri": url.absoluteString, "path": path])
                    }
                }
            }
        }
    }

    private func writeClip(_ utterance: AVSpeechUtterance, writer: SpeechClipWriter,
                           ready: @escaping (URL, String) -> Void) {
        rendering?.synth.write(utterance, toBufferCallback: { [weak self, weak writer] buffer in
            guard let self, let writer else { return }
            // Consume each PCM buffer before returning it to AVFoundation. Never
            // retain borrowed sample memory or queue an entire chapter in RAM.
            do {
                guard try self.clipQueue.sync(execute: { try writer.consume(buffer) }) else { return }
                DispatchQueue.main.async {
                    guard self.rendering?.writer === writer else { return }
                    self.rendering = nil
                    self.finishedClips.append(writer.url)
                    if self.finishedClips.count > 2 {
                        let expired = self.finishedClips.removeFirst()
                        self.clipQueue.async { try? FileManager.default.removeItem(at: expired) }
                    }
                    ready(writer.url, writer.path)
                }
            } catch {
                DispatchQueue.main.async {
                    guard self.rendering?.writer === writer else { return }
                    self.abortRender("Could not generate a playable speech clip")
                }
            }
        })
    }

    private func abortRender(_ reason: String) {
        guard let pending = rendering else { return }
        rendering = nil
        let writer = pending.writer
        clipQueue.async { writer.discard() }
        pending.synth.stopSpeaking(at: .immediate)
        pending.call.reject(reason)
    }

    @objc func cancelSynthesis(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.abortRender("Synthesis cancelled")
            call.resolve()
        }
    }

    @objc func releaseClip(_ call: CAPPluginCall) {
        let uri = call.getString("uri")
        DispatchQueue.main.async {
            // Never convert a caller-supplied string into a deletion target.
            guard let index = self.finishedClips.firstIndex(where: { $0.absoluteString == uri }) else {
                call.resolve()
                return
            }
            let url = self.finishedClips.remove(at: index)
            self.clipQueue.async {
                try? FileManager.default.removeItem(at: url)
                call.resolve()
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.performStop(call) }
    }

    private func performStop(_ call: CAPPluginCall) {
        requestGeneration += 1
        userPaused = false
        interruptedWhileSpeaking = false
        synthesizer.stopSpeaking(at: .immediate)
        // Restore other apps' gain even when there is no pending speak call left
        // (nothing to deactivate asynchronously in `finishPendingSpeak`).
        try? applyPlaybackCategory(duckOthers: false)
        finishPendingSpeak(rejectMessage: nil)
        call.resolve()
    }

    @objc func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.performPause(call) }
    }

    private func performPause(_ call: CAPPluginCall) {
        // An explicit user pause is final: a later `interruption ended` must not
        // resume it. Dropping `.duckOthers` also restores other apps' gain now
        // instead of waiting for the utterance to finish.
        userPaused = true
        if synthesizer.isSpeaking {
            synthesizer.pauseSpeaking(at: .word)
        }
        try? applyPlaybackCategory(duckOthers: false)
        call.resolve()
    }

    @objc func resume(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.performResume(call) }
    }

    private func performResume(_ call: CAPPluginCall) {
        userPaused = false
        if synthesizer.isPaused {
            // `ended` without `.shouldResume` may have deactivated the session
            // while keeping the utterance paused; an explicit user resume must
            // re-activate it before continuing or the audio never comes back.
            try? applyPlaybackCategory(duckOthers: true)
            try? AVAudioSession.sharedInstance().setActive(true)
            _ = synthesizer.continueSpeaking()
        }
        call.resolve()
    }

    @objc func getVoices(_ call: CAPPluginCall) {
        voiceQueue.async { self.performGetVoices(call) }
    }

    private func performGetVoices(_ call: CAPPluginCall) {
        let voices: [[String: String]] = AVSpeechSynthesisVoice.speechVoices().map { voice in
            [
                "identifier": voice.identifier,
                "name": voice.name,
                "language": voice.language
            ]
        }
        call.resolve(["voices": voices])
    }

    private func finishPendingSpeak(rejectMessage: String?) {
        guard let pending = pendingSpeakCall else {
            return
        }
        pendingSpeakCall = nil
        currentUtteranceId = nil
        voiceQueue.async { try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) }
        if let message = rejectMessage {
            pending.reject(message)
        } else {
            pending.resolve()
        }
    }
}

extension TtsPlugin: AVSpeechSynthesizerDelegate {
    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        if identifier(of: utterance) == currentUtteranceId {
            finishPendingSpeak(rejectMessage: nil)
        }
        notifyListeners("ttsFinish", data: ["utteranceId": identifier(of: utterance)])
        utteranceIds.removeValue(forKey: ObjectIdentifier(utterance))
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        if identifier(of: utterance) == currentUtteranceId {
            finishPendingSpeak(rejectMessage: nil)
        }
        notifyListeners("ttsCancel", data: ["utteranceId": identifier(of: utterance)])
        utteranceIds.removeValue(forKey: ObjectIdentifier(utterance))
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didPause utterance: AVSpeechUtterance) {
        notifyListeners("ttsPause", data: ["utteranceId": identifier(of: utterance)])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didContinue utterance: AVSpeechUtterance) {
        notifyListeners("ttsResume", data: ["utteranceId": identifier(of: utterance)])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString characterRange: NSRange, utterance: AVSpeechUtterance) {
        notifyListeners("ttsProgress", data: [
            "utteranceId": identifier(of: utterance),
            "location": characterRange.location,
            "length": characterRange.length
        ])
    }
}
