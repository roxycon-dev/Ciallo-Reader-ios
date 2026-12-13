/**
 * ttsInterruptionNative.test.ts —— iOS TTS 原生中断路径的**契约**测试。
 *
 * 权威差分：Android `4df54b36`（1.6.11 / 272）→ `30e3e723`（1.6.13 / 275）。
 * `data/TtsManager.kt` 在 1.6.13 把「任何焦点变化都 pause」改成：
 *   · `ttsFocusShouldPause` —— `AUDIOFOCUS_LOSS` / `AUDIOFOCUS_LOSS_TRANSIENT` 才暂停；
 *   · `ttsFocusShouldDuck` —— 仅 `AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK` 时把
 *     `media` / `nextMedia` 的 `setVolume` 压到 `0.25`，`AUDIOFOCUS_GAIN` 还原 `1.0`；
 *   · `setWillPauseWhenDucked(false)`、新建播放器按当前 `ducked` 设初值、
 *     `pause()` 里先 `setDucked(false)` 再 `abandonFocus()`。
 *
 * iOS 侧**没有** can-duck 回调可接：AVAudioSession 只发布
 * `interruptionNotification`（began/ended + `.shouldResume`）与
 * `silenceSecondaryAudioHintNotification`；通知类混音由系统直接压混，不会先问 App
 * 「要不要 duck 25%」。WebKit 也没有对应的 JS 事件（`ttsMediaSession.ts` 只能用
 * `visibilitychange` / `pagehide` 近似「退后台即暂停」）。因此本移植**不伪造**
 * `AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK` 回调，也不宣称 25% duck 已在 iOS 生效；
 * 只落实 AVAudioSession 真实提供的契约：
 *   ① 系统按原生偏好暂停（App 不抢着 pause）；
 *   ② `ended` 且 `.shouldResume`、且不是用户显式暂停、且合成器确实处于 paused
 *      才恢复；
 *   ③ 用户显式 `pause()` 之后，`ended` 绝不自动恢复（保留用户意图）；
 *   ④ 暂停 / 停止 / 中断开始时去掉 `.duckOthers`，让被本 App 压混的其他 App 增益
 *      还原；`ended` 不恢复时进一步交还会话（`.notifyOthersOnDeactivation`），
 *      显式 `resume()` 会重新激活，因此不会留下「暂停住又起不来」的卡死；
 *   ⑤ `stop()` / 新 `speak()` 清空中断状态，迟到的 `ended` 不会复活播放。
 *
 * 合成片段（Edge / Custom）走 `HTMLAudioElement` / `ReaderSpeechPlayer`，中断由
 * WebKit / `AVAudioPlayer` 自己的原生语义处理，本插件不接管、不改变它们；因此这里
 * 的改动不会抢走片段播放的原生中断处理，也不会因改 TTS 状态而停掉正在播的片段。
 *
 * Windows 无 Swift 工具链，故这里对 `TtsPlugin.swift` 做**源码契约**断言（与
 * `tests/unit/ipaSecurityDeclaration.test.ts` 读 `Info.plist` 同一口径），并在
 * 注释里明确「哪些能在 Windows 证明、哪些不能」。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PLUGIN_PATH = path.join(ROOT, 'ios/App/App/Plugins/TtsPlugin.swift');
const PLUGIN = readFileSync(PLUGIN_PATH, 'utf8').replace(/\r\n/g, '\n');

describe('TtsPlugin.swift 的 AVAudioSession 中断契约', () => {
  it('只注册原生真实存在的 interruptionNotification（没有自造 can-duck 回调）', () => {
    expect(PLUGIN).toContain('AVAudioSession.interruptionNotification');
    expect(PLUGIN).toContain('AVAudioSessionInterruptionTypeKey');
    expect(PLUGIN).toContain('AVAudioSessionInterruptionOptionKey');
    // 新增的是片段生成与清理，不是模拟的音频焦点回调。
    expect(PLUGIN.match(/CAPPluginMethod\(name:/g)).toHaveLength(8);
    for (const name of ['synthesize', 'cancelSynthesis', 'releaseClip']) {
      expect(PLUGIN).toContain(`CAPPluginMethod(name: "${name}"`);
      expect(PLUGIN).toContain(`@objc func ${name}(_ call: CAPPluginCall)`);
    }
    expect(PLUGIN).not.toContain('CAPPluginMethod(name: "duck"');
    expect(PLUGIN).not.toContain('CAPPluginMethod(name: "setDucked"');
  });

  it('began 只记录「曾在中中断期间播放」，暂停交给系统原生偏好', () => {
    expect(PLUGIN).toContain('case .began:');
    // 原生偏好：系统自己暂停；这里不得再调 pauseSpeaking/stopSpeaking。
    // 判据是「还有未结算的 speak 请求」，它比系统暂停后的 isSpeaking 更稳。
    expect(PLUGIN).toContain('self.interruptedWhileSpeaking = self.pendingSpeakCall != nil');
    const began = PLUGIN.slice(PLUGIN.indexOf('case .began:'), PLUGIN.indexOf('case .ended:'));
    expect(began).not.toContain('pauseSpeaking');
    expect(began).not.toContain('stopSpeaking');
    // 中断期间本 App 不再出声，就不该继续把其他 App 压混。
    expect(began).toContain('applyPlaybackCategory(duckOthers: false)');
  });

  it('ended 仅在 shouldResume + 用户未显式暂停 + 确实 paused 时恢复', () => {
    expect(PLUGIN).toContain('options.contains(.shouldResume)');
    expect(PLUGIN).toContain('&& !self.userPaused');
    expect(PLUGIN).toContain('&& self.synthesizer.isPaused');
    // 恢复前重新激活会话（按原生契约），并还原 duck 选项。
    expect(PLUGIN).toContain('try? self.applyPlaybackCategory(duckOthers: true)');
    expect(PLUGIN).toContain('AVAudioSession.sharedInstance().setActive(true)');
    expect(PLUGIN).toContain('self.synthesizer.continueSpeaking()');
  });

  it('显式暂停清掉 duckOthers 并锁住 userPaused；resume 反向恢复', () => {
    const pause = PLUGIN.slice(PLUGIN.indexOf('private func performPause'), PLUGIN.indexOf('@objc func resume'));
    expect(pause).toContain('userPaused = true');
    expect(pause).toContain('try? applyPlaybackCategory(duckOthers: false)');

    const resume = PLUGIN.slice(PLUGIN.indexOf('private func performResume'), PLUGIN.indexOf('@objc func getVoices'));
    expect(resume).toContain('userPaused = false');
    expect(resume).toContain('try? applyPlaybackCategory(duckOthers: true)');
  });

  it('speak / stop 清空中断与用户暂停状态，避免迟到的 ended 复活播放', () => {
    const speak = PLUGIN.slice(PLUGIN.indexOf('@objc func speak'), PLUGIN.indexOf('private func performSpeak'));
    expect(speak).toContain('self.userPaused = false');
    expect(speak).toContain('self.interruptedWhileSpeaking = false');

    const stop = PLUGIN.slice(PLUGIN.indexOf('private func performStop'), PLUGIN.indexOf('@objc func pause'));
    expect(stop).toContain('userPaused = false');
    expect(stop).toContain('interruptedWhileSpeaking = false');
    // stop 也要交还增益（对应 Kotlin `abandonFocus()`），不能只在 didFinish 里做。
    expect(stop).toContain('applyPlaybackCategory(duckOthers: false)');
  });

  it('ended 不恢复时撤销 duckOthers 并交还会话；显式 resume 能重新激活续播', () => {
    const ended = PLUGIN.slice(PLUGIN.indexOf('case .ended:'), PLUGIN.indexOf('@unknown default:'));
    expect(ended).toContain('guard resume else {');
    expect(ended).toContain('try? self.applyPlaybackCategory(duckOthers: false)');
    expect(ended).toContain('options: [.notifyOthersOnDeactivation]');
    // 只有「确实要恢复」才重新挂 duckOthers；两条分支互斥，不会同时写。
    const restoreIndex = ended.indexOf('applyPlaybackCategory(duckOthers: false)');
    const duckIndex = ended.indexOf('applyPlaybackCategory(duckOthers: true)');
    expect(restoreIndex).toBeGreaterThan(-1);
    expect(duckIndex).toBeGreaterThan(restoreIndex);

    // `ended` 可能把会话关掉而合成器仍 paused：显式 resume 必须能重新激活。
    const resume = PLUGIN.slice(PLUGIN.indexOf('private func performResume'), PLUGIN.indexOf('@objc func getVoices'));
    expect(resume).toContain('try? AVAudioSession.sharedInstance().setActive(true)');
    expect(resume).toContain('_ = synthesizer.continueSpeaking()');
  });

  it('插件释放时移除中断观察者，避免向已销毁实例派发', () => {
    expect(PLUGIN).toContain('deinit {');
    expect(PLUGIN).toContain('NotificationCenter.default.removeObserver(');
    expect(PLUGIN).toContain('name: AVAudioSession.interruptionNotification');
  });

  it('duckOthers 是唯一增益开关，且释放会话时通知其他 App 还原', () => {
    expect(PLUGIN).toContain('options: duckOthers ? [.duckOthers] : []');
    expect(PLUGIN).toContain('.notifyOthersOnDeactivation');
    // 不伪造 Android 的 25% setVolume：iOS 没有 can-duck 线索，写了就是假声明。
    // `AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK` 只允许出现在解释性注释里（说明为什么不做），
    // 不能作为代码常量 / 方法名出现。
    const duckMentions = PLUGIN.split('\n').filter((line) =>
      line.includes('AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK'),
    );
    expect(duckMentions.length).toBeGreaterThan(0);
    for (const line of duckMentions) expect(line.trim().startsWith('//')).toBe(true);
    expect(PLUGIN).not.toContain('canDuck');
    expect(PLUGIN).not.toContain('setVolume');
  });
});
