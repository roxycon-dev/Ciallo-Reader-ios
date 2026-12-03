import Foundation
import AVFoundation
import Capacitor

@objc(TtsPlugin)
public class TtsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TtsPlugin"
    public let jsName = "Tts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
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

    private func performSpeak(_ call: CAPPluginCall, voice: AVSpeechSynthesisVoice?) {
        guard let text = call.getString("text"), !text.isEmpty else {
            call.reject("text is required")
            return
        }

        let utterance = AVSpeechUtterance(string: text)
        let rawRate = call.getDouble("rate") ?? 1.0
        let rate = rawRate.isFinite ? rawRate : 1.0
        let clampedRate = min(max(rate, 0.25), 4.0)
        utterance.rate = Float(min(max(clampedRate * 0.5, 0.0), 1.0))

        let rawPitch = call.getDouble("pitch") ?? 1.0
        let pitch = rawPitch.isFinite ? rawPitch : 1.0
        let clampedPitch = min(max(pitch, 0.25), 4.0)
        utterance.pitchMultiplier = Float(min(max(clampedPitch, 0.5), 2.0))

        utterance.voice = voice

        let utteranceId = UUID().uuidString
        currentUtteranceId = utteranceId
        utteranceIds[ObjectIdentifier(utterance)] = utteranceId
        pendingSpeakCall = call
        synthesizer.speak(utterance)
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
