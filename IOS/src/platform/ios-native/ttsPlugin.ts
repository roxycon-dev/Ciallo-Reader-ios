/**
 * 系统语音合成（`AVSpeechSynthesizer`）的 Capacitor 适配器。
 *
 * 直接朗读的中断语义在原生插件里（`ios/App/App/Plugins/TtsPlugin.swift`）：
 * `AVAudioSession.interruptionNotification` 的 began/ended（含 `.shouldResume`）
 * 由 Swift 侧消费，系统按原生偏好暂停，App 只在允许且用户没有显式暂停时恢复。
 *
 * 这里刻意**不**新增 `duck()` / `onAudioFocusChange()` 之类的方法：iOS 没有
 * Android `AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK` 的等价回调，AVAudioSession 只发布
 * 中断与「次要音频静音提示」通知。伪造一个 25% duck 的桥方法会让 TS 侧以为
 * 平台支持它，属于假的原生能力声明。见 `tests/unit/ttsInterruptionNative.test.ts`。
 */
import type { TtsEngine, TtsSpeakOptions, TtsVoice } from '@platform/interfaces';
import { registeredPluginMethods } from './pluginContract';
import { nonThenablePlugin } from './pluginProxy';

interface ClipRequest {
  text: string;
  voiceId?: string;
  lang?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
}

interface TtsPluginLike {
  speak(options: { text: string } & TtsSpeakOptions): Promise<void>;
  synthesize(options: ClipRequest): Promise<{ uri: string; path: string }>;
  cancelSynthesis(): Promise<void>;
  releaseClip(options: { uri: string }): Promise<void>;
  stop(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  getVoices(): Promise<{ voices?: TtsVoice[] }>;
}

const TTS_PLUGIN_ERROR = 'tts plugin not bound';
const SYSTEM_CLIP_URI = /^file:\/\/\/[^?#]+\/(cache\/reader-speech\/system-[\w-]+\.wav)$/;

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
  private plugin: Promise<TtsPluginLike> | null = null;
  readonly synthesizeClip?: NonNullable<TtsEngine['synthesizeClip']>;
  readonly cancelSynthesis?: NonNullable<TtsEngine['cancelSynthesis']>;

  constructor() {
    // Capacitor 的代理会为任何属性返回函数；旧宿主缺少任一环节时只用直接朗读。
    const methods = registeredPluginMethods('Tts');
    if (!methods?.has('synthesize') || !methods.has('cancelSynthesis') || !methods.has('releaseClip')) return;

    this.synthesizeClip = async (text, options) => {
      const plugin = await this.requirePlugin();
      const request: ClipRequest = { text };
      if (options?.voice !== undefined) request.voiceId = options.voice;
      if (options?.lang !== undefined) request.lang = options.lang;
      if (options?.rate !== undefined) request.rate = options.rate;
      if (options?.pitch !== undefined) request.pitch = options.pitch;
      if (options?.volume !== undefined) request.volume = options.volume;
      const { path, uri } = await plugin.synthesize(request);
      // 播放器通过 Directory.Data 读取相对路径；只有原生清理接口接收绝对 URI。
      const expectedPath = typeof uri === 'string' ? SYSTEM_CLIP_URI.exec(uri)?.[1] : undefined;
      if (!expectedPath) throw new Error('系统语音文件地址无效');
      if (path !== expectedPath) {
        await plugin.releaseClip({ uri }).catch(() => undefined);
        throw new Error('系统语音文件路径无效');
      }
      let released: Promise<void> | undefined;
      return { path, release: () => released ??= plugin.releaseClip({ uri }) };
    };
    this.cancelSynthesis = async () => {
      const plugin = await this.requirePlugin();
      await plugin.cancelSynthesis();
    };
  }

  private requirePlugin(): Promise<TtsPluginLike> {
    // 首次加载期间若紧接着收到取消，两次操作必须按请求顺序落到同一个插件。
    return this.plugin ??= loadTtsPlugin().catch((error: unknown) => {
      this.plugin = null;
      throw error;
    });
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
