/**
 * 系统语音合成（`AVSpeechSynthesizer`）的 Capacitor 适配器。
 *
 * 中断语义**完全在原生插件里**（`ios/App/App/Plugins/TtsPlugin.swift`）：
 * `AVAudioSession.interruptionNotification` 的 began/ended（含 `.shouldResume`）
 * 由 Swift 侧消费，系统按原生偏好暂停，App 只在允许且用户没有显式暂停时恢复。
 *
 * 这里刻意**不**新增 `duck()` / `onAudioFocusChange()` 之类的方法：iOS 没有
 * Android `AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK` 的等价回调，AVAudioSession 只发布
 * 中断与「次要音频静音提示」通知。伪造一个 25% duck 的桥方法会让 TS 侧以为
 * 平台支持它，属于假的原生能力声明。见 `tests/unit/ttsInterruptionNative.test.ts`。
 */
import type { TtsEngine, TtsSpeakOptions, TtsVoice } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';

interface TtsPluginLike {
  speak(options: { text: string } & TtsSpeakOptions): Promise<void>;
  stop(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  getVoices(): Promise<{ voices?: TtsVoice[] }>;
}

const TTS_PLUGIN_ERROR = 'tts plugin not bound';

async function loadTtsPlugin(): Promise<TtsPluginLike> {
  try {
    const mod = (await import('@capacitor/core')) as unknown as {
      registerPlugin?: <T>(name: string) => T;
    };
    const register = mod.registerPlugin;
    if (!register) {
      throw new Error('missing registerPlugin export');
    }
    return nonThenablePlugin(register<TtsPluginLike>('Tts'));
  } catch {
    throw new Error(TTS_PLUGIN_ERROR);
  }
}

export class CapacitorTtsEngine implements TtsEngine {
  private plugin: TtsPluginLike | null = null;

  private async requirePlugin(): Promise<TtsPluginLike> {
    if (this.plugin === null) {
      this.plugin = await loadTtsPlugin();
    }
    return this.plugin;
  }

  async speak(text: string, options?: TtsSpeakOptions): Promise<void> {
    const plugin = await this.requirePlugin();
    const payload: { text: string } & TtsSpeakOptions = { text };
    if (options?.rate !== undefined) {
      payload.rate = options.rate;
    }
    if (options?.pitch !== undefined) {
      payload.pitch = options.pitch;
    }
    if (options?.lang !== undefined) {
      payload.lang = options.lang;
    }
    if (options?.voice !== undefined) {
      payload.voice = options.voice;
    }
    await plugin.speak(payload);
  }

  async stop(): Promise<void> {
    const plugin = await this.requirePlugin();
    await plugin.stop();
  }

  async pause(): Promise<void> {
    const plugin = await this.requirePlugin();
    await plugin.pause();
  }

  async resume(): Promise<void> {
    const plugin = await this.requirePlugin();
    await plugin.resume();
  }

  async getVoices(): Promise<TtsVoice[]> {
    const plugin = await this.requirePlugin();
    const res = await plugin.getVoices();
    return res.voices ?? [];
  }
}

export function createCapacitorTtsEngine(): CapacitorTtsEngine {
  return new CapacitorTtsEngine();
}
