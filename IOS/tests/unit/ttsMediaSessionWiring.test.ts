/**
 * ttsMediaSessionWiring.test.ts —— 锁屏媒体会话的**接线**（`TtsMediaHost.setHandlers`）。
 *
 * 修的缺口（本文件就是它的防线）：
 *   `TtsMediaHost.setHandlers` 在 `src/` 里**零调用点**。端口声明了六个动作
 *   （`src/platform/web/ttsMediaSession.ts`），`listeningHost.ts` 也把它注入成 `deps.media`，
 *   但 `TtsManager` 一次都没解引用 —— 锁屏的播放/暂停/上一段/下一段/快进/快退全是死键。
 *
 * 口径：Kotlin 事实一律经 `androidReference()` 真读原文；TS 侧跑**真装配**
 * （`createListeningHostManager` → 真 `createTtsMediaHost` → 真 `TtsManager` 状态机），
 * 只把 `navigator.mediaSession` / `window.MediaMetadata` 换成受控替身。
 *
 * 覆盖：
 *   ① 绑定的动作集合 == `TtsPlaybackService.MediaSession.Callback` 覆写的那六个；
 *   ② `play` / `seekto` 因 Kotlin 没有实现（未 override、action 掩码里也没有）而**不绑**；
 *   ③ 六个动作逐一真的打到管理器上：pause / stop / 上一段 / 下一段 / ±15 秒；
 *   ④ 同一次前台服务生命周期内**不重绑**（处理器跨片段存活）；
 *   ⑤ `pause` / `stop` 之后全部解除（Kotlin `onDestroy` 的 `mediaSession?.release()`），
 *      下一次 `play()` 才重新建立会话。
 */
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SpeechSource } from '@core/data/networkSpeech';
import type { ListeningChapter } from '@core/data/listeningChapter';
import { MEDIA_SKIP_SECONDS } from '@core/data/ttsManager';
import type { FileSystemApi, PlatformBundle } from '@platform/index';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { createMockSpeechClipPlayerPort } from '@platform/web-mock/speechClipPlayer';
import { createListeningHostManager } from '@ui/reader/listeningHost';
import { androidReference } from '../helpers/androidReference';

const KT_SERVICE = readFileSync(androidReference('app/src/main/java/com/example/data/TtsPlaybackService.kt'), 'utf8');

/** `TtsPlaybackService.MediaSession.Callback` 真正覆写的六个方法（Kotlin L81-88）。 */
const KOTLIN_CALLBACKS = [
  'override fun onPause() { owner?.pause() }',
  'override fun onStop() { owner?.stop() }',
  'override fun onSkipToNext() { owner?.moveParagraph(1) }',
  'override fun onSkipToPrevious() { owner?.moveParagraph(-1) }',
  'override fun onFastForward() { owner?.skipSeconds(15) }',
  'override fun onRewind() { owner?.skipSeconds(-15) }',
];

/** 这六个回调在 Web `MediaSessionAction` 上的名字（= 端口实际绑定的 action）。 */
const WIRED_ACTIONS = ['nexttrack', 'pause', 'previoustrack', 'seekbackward', 'seekforward', 'stop'];

const CLIP_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00]);

/* ══════════════════════ 受控 mediaSession / MediaMetadata ══════════════════════ */

interface SessionSpy {
  playbackState: string;
  metadata: unknown;
  /** 每次 `setActionHandler(action, handler)` 的 action —— 用来数「有没有重复注册」。 */
  readonly registrations: string[];
  readonly handlers: Map<string, unknown>;
}

/** `createTtsMediaHost` 在装配时捕获两者 —— 必须**先**装替身，再建 manager。 */
function installMediaSession(): SessionSpy {
  const spy: SessionSpy = { playbackState: 'none', metadata: null, registrations: [], handlers: new Map() };
  const session = {
    get playbackState(): string {
      return spy.playbackState;
    },
    set playbackState(value: string) {
      spy.playbackState = value;
    },
    get metadata(): unknown {
      return spy.metadata;
    },
    set metadata(value: unknown) {
      spy.metadata = value;
    },
    setActionHandler(action: string, handler: unknown): void {
      spy.registrations.push(action);
      spy.handlers.set(action, handler);
    },
  };
  Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true, writable: true });
  // jsdom 没有 `MediaMetadata`：端口在 `setMetadata()` 里遇到它 `undefined` 会直接早退。
  class FakeMediaMetadata {
    readonly title: string;
    readonly artist: string;
    readonly album: string;
    constructor(init: { title?: string; artist?: string; album?: string } = {}) {
      this.title = init.title ?? '';
      this.artist = init.artist ?? '';
      this.album = init.album ?? '';
    }
  }
  try {
    Object.defineProperty(window, 'MediaMetadata', { value: FakeMediaMetadata, configurable: true, writable: true });
  } catch {
    (window as unknown as { MediaMetadata: unknown }).MediaMetadata = FakeMediaMetadata;
  }
  return spy;
}

/** 当前**可点**的动作（值为函数的那些；置 null 的解除动作会被过滤掉）。 */
function availableActions(spy: SessionSpy): string[] {
  return [...spy.handlers.entries()]
    .filter(([, handler]) => typeof handler === 'function')
    .map(([action]) => action)
    .sort();
}

function action(spy: SessionSpy, name: string): () => void {
  const handler = spy.handlers.get(name);
  expect(typeof handler, `动作 ${name} 应该已绑定`).toBe('function');
  return handler as () => void;
}

/* ══════════════════════ 夹具 ══════════════════════ */

/** 一章两段（长度 6 / 4，足以让 ±15 秒留在同一片段内）。 */
function twoParagraphChapter(): ListeningChapter {
  const lines = ['风从山谷吹来', '灯还亮着'];
  let offset = 0;
  const paragraphs = lines.map((text) => {
    const start = offset;
    offset += text.length + 1;
    return { text, start, end: start + text.length };
  });
  return { bookKey: 'book:media', chapterKey: 'chapter:1', bookTitle: '锁屏接线', title: '第一章', paragraphs };
}

/** 只放行合成请求的假平台：HTTP 直接回一段 mp3 字节（不联网）。 */
function fakePlatform(fs: FileSystemApi): PlatformBundle {
  return {
    fs,
    tts: {
      speak: async () => undefined,
      stop: async () => undefined,
      pause: async () => undefined,
      resume: async () => undefined,
      getVoices: async () => [],
    },
    http: {
      async request() {
        return { status: 200, headers: {}, body: CLIP_BYTES, url: 'https://tts.example/v1/audio/speech' };
      },
    },
  } as unknown as PlatformBundle;
}

interface Harness {
  readonly manager: ReturnType<typeof createListeningHostManager>;
  readonly players: ReturnType<typeof createMockSpeechClipPlayerPort>;
  readonly media: SessionSpy;
}

function buildHarness(): Harness {
  const fs = new MemoryFileSystem();
  const players = createMockSpeechClipPlayerPort();
  const media = installMediaSession();
  const manager = createListeningHostManager({ platform: fakePlatform(fs), fs, players });
  manager.selectSource(SpeechSource.Custom);
  manager.configureCustomVoice({
    url: 'https://tts.example/v1/audio/speech',
    token: '',
    model: 'tts-1',
    voice: 'alloy',
  });
  return { manager, players, media };
}

/** 让「ack → speak → 合成 → 落盘 → 起播」的微任务链跑完。 */
async function flush(rounds = 60): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

/* ══════════════════════ ① 绑定的动作集合 ══════════════════════ */

describe('锁屏动作：绑定集合 == Kotlin Callback 覆写的六个', () => {
  it('Kotlin 只覆写六个方法，没有 onPlay / onSeekTo', () => {
    for (const callback of KOTLIN_CALLBACKS) expect(KT_SERVICE).toContain(callback);
    expect(KT_SERVICE).not.toContain('override fun onPlay()');
    expect(KT_SERVICE).not.toContain('override fun onSeekTo(');
    // 连 PlaybackState 的 action 掩码里也没有 ACTION_PLAY / ACTION_SEEK_TO。
    expect(KT_SERVICE).toContain('PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_NEXT or');
    expect(KT_SERVICE).toContain('PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_REWIND');
    expect(KT_SERVICE).not.toContain('ACTION_PLAY');
    expect(KT_SERVICE).not.toContain('ACTION_SEEK_TO');
  });

  it('真装配后锁屏上可点的正好六个；play / seekto 不绑', async () => {
    const { manager, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();

    expect(availableActions(media)).toEqual(WIRED_ACTIONS);
    // `onPlay` / `onSeekTo` 没有 Kotlin 实现 —— 不凭空造动作，锁屏上不该出现这两键。
    expect(media.handlers.has('play')).toBe(false);
    expect(media.handlers.has('seekto')).toBe(false);
    manager.release();
  });
});

/* ══════════════════════ ③ 六个动作打到管理器上 ══════════════════════ */

describe('六个动作逐一落到管理器（Kotlin 的 `owner?.x()` 等价）', () => {
  it('pause → `pause()`；媒体会话落回 paused', async () => {
    const { manager, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();
    expect(manager.get().playing).toBe(true);

    action(media, 'pause')();
    expect(manager.get().playing).toBe(false);
    expect(manager.get().preparing).toBe(false);
    expect(media.playbackState).toBe('paused');
  });

  it('nexttrack / previoustrack → `moveParagraph(±1)`（段级，不换章）', async () => {
    const { manager, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();

    action(media, 'nexttrack')();
    await flush();
    expect(manager.get().paragraph).toBe(1);
    expect(manager.get().chapter?.chapterKey).toBe('chapter:1');

    action(media, 'previoustrack')();
    await flush();
    expect(manager.get().paragraph).toBe(0);
    expect(manager.get().chapter?.chapterKey).toBe('chapter:1');
    manager.release();
  });

  it('seekforward / seekbackward → `skipSeconds(±15)`（Kotlin 硬编码 15，不用浏览器给的 10）', async () => {
    const { manager, players, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();
    expect(MEDIA_SKIP_SECONDS).toBe(15);

    const player = players.players[0];
    if (player === undefined) throw new Error('起播后应该恰好有一个播放器');

    player.setPosition(5_000);
    action(media, 'seekforward')();
    // 5000 + 15_000 —— 不是 `details.seekOffset` 的 10 秒。
    expect(player.seeks.at(-1)?.ms).toBe(20_000);

    player.setPosition(20_000);
    action(media, 'seekbackward')();
    expect(player.seeks.at(-1)?.ms).toBe(5_000);
    // 仍在同一章同一段（±15 秒没有跨段）。
    expect(manager.get().paragraph).toBe(0);
    manager.release();
  });

  it('stop → `stop()`：清章、解除全部动作、清掉 metadata（不泄漏）', async () => {
    const { manager, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();
    expect(media.metadata).not.toBeNull();

    action(media, 'stop')();

    expect(manager.get().chapter).toBeNull();
    expect(availableActions(media)).toEqual([]);
    expect(media.metadata).toBeNull();
    // 端口把六个动作逐个置了 null（`mediaSession.release()` 的等价物）。
    for (const name of WIRED_ACTIONS) expect(media.handlers.get(name) ?? null).toBeNull();
  });
});

/* ══════════════════════ ④ 生命周期：不重绑 / 释放后重建 ══════════════════════ */

describe('生命周期', () => {
  it('同一次前台服务内不重绑（处理器跨片段 / 跨段存活）', async () => {
    const { manager, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();
    const initial = media.registrations.length;
    expect(initial).toBe(WIRED_ACTIONS.length);

    action(media, 'nexttrack')();
    await flush();
    action(media, 'previoustrack')();
    await flush();

    // 换段两次（各自的 cancelSpeech → speak → playClip 都跑过）后没有一次新的注册。
    expect(media.registrations.length).toBe(initial);
    expect(availableActions(media)).toEqual(WIRED_ACTIONS);
    manager.release();
  });

  it('pause 之后解除；下一次 play 才重建会话（= 每个前台会话重新指向同一个 owner）', async () => {
    const { manager, media } = buildHarness();
    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();
    const bound = media.registrations.length;

    manager.pause();
    expect(availableActions(media)).toEqual([]);
    expect(media.registrations.length).toBe(bound + WIRED_ACTIONS.length);

    await manager.play(twoParagraphChapter(), null, 1, 1);
    await flush();
    expect(availableActions(media)).toEqual(WIRED_ACTIONS);
    expect(media.playbackState).toBe('playing');
    manager.release();
  });
});
