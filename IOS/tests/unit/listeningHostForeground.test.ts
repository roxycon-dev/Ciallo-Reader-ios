/**
 * listeningHostForeground.test.ts —— 前台服务的 **ack** 接线（`listeningHost` 这一侧）。
 *
 * 回归的 bug（本文件就是它的防线）：
 *   `createListeningManagerDeps()` 的 `foreground.start` 曾是 `() => undefined`。
 *   `TtsManager.play()` 起播后只把 `preparing` 置位、`startService(session)` 之外什么都不做；
 *   真正把状态推到 `playing` 的 `startWhenReady()` 只在 `serviceStarted(id)` 里被调用。
 *   于是产品里（自定义 TTS 面板点播放）**永远停在「正在准备语音」**，`speak()` 一次都不发，
 *   e2e `tts-clip-file-playback.spec.ts` 第 2 例正是卡在这一跳。
 *
 * 这里只断言这一条接线，且断言**真实的起播跃迁**（不是字符串）：
 *   ① `play()` → 微任务 ack → `playing=true / preparing=false` → 播放器真的 `start()`；
 *   ② `stop()`（`pause`）撤销尚未送达的 ack —— 迟到的 ack 不许把已停的会话复活；
 *   ③ 新会话取代旧会话：旧会话的迟到 ack 被丢弃，只有当前会话生效；
 *   ④ 归属槽换实例后，旧实例的迟到 ack 被丢弃（ack 只回给同一个 manager）。
 *
 * 全程端口替身：内存 FS + 假播放器 + 假 HTTP + 假 mediaSession，无网络、无真实解码、
 * 不碰任何 Android 服务，也不注册锁屏回调（无监听递归）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SpeechSource } from '@core/data/networkSpeech';
import type { ListeningChapter } from '@core/data/listeningChapter';
import type { PlatformBundle, FileSystemApi } from '@platform/index';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { createMockSpeechClipPlayerPort } from '@platform/web-mock/speechClipPlayer';
import {
  createListeningHostManager,
  type ListeningServiceBinding,
} from '@ui/reader/listeningHost';

const CLIP_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00]);

/** 第一章第一段的正文 —— 「真正起播」= 合成的是这一段。 */
const FIRST_LINE = '风从山谷吹来';

/** 一章两段，与 `spokenParagraphs` 的“一行一段”形状一致。 */
function fixtureChapter(): ListeningChapter {
  const lines = [FIRST_LINE, '灯还亮着'];
  let offset = 0;
  const paragraphs = lines.map((text) => {
    const start = offset;
    offset += text.length + 1;
    return { text, start, end: start + text.length };
  });
  return {
    bookKey: 'book:host',
    chapterKey: 'chapter:1',
    bookTitle: '宿主接线验收',
    title: '第一章',
    paragraphs,
  };
}

interface MediaSessionSpy {
  playbackState: string;
  readonly handlers: Map<string, unknown>;
}

/** `createTtsMediaHost` 在装配时捕获 `navigator.mediaSession` —— 必须在建 manager 之前装。 */
function stubMediaSession(): MediaSessionSpy {
  const spy: MediaSessionSpy = { playbackState: 'none', handlers: new Map() };
  const session = {
    get playbackState(): string {
      return spy.playbackState;
    },
    set playbackState(value: string) {
      spy.playbackState = value;
    },
    metadata: null,
    setActionHandler(action: string, handler: unknown): void {
      spy.handlers.set(action, handler);
    },
  };
  Object.defineProperty(navigator, 'mediaSession', {
    value: session,
    configurable: true,
    writable: true,
  });
  return spy;
}

/** 只放行合成请求的假平台：HTTP 直接回一段 mp3 字节（不联网）。 */
function fakePlatform(fs: FileSystemApi, calls: { readonly synth: string[] }): PlatformBundle {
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
      async request(spec: { readonly body?: Uint8Array }) {
        // 记下 `input`：既能数请求次数，也能证明合成的是**当前这一段**正文。
        const payload: { input?: string } =
          spec.body === undefined ? {} : (JSON.parse(new TextDecoder().decode(spec.body)) as { input?: string });
        calls.synth.push(payload.input ?? '');
        return { status: 200, headers: {}, body: CLIP_BYTES, url: 'https://tts.example/v1/audio/speech' };
      },
    },
  } as unknown as PlatformBundle;
}

/** 让整条“ack → speak → 合成 → 落盘 → 起播”的微任务链跑完（不含计时器）。 */
async function flush(rounds = 40): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

interface Harness {
  readonly manager: ReturnType<typeof createListeningHostManager>;
  readonly players: ReturnType<typeof createMockSpeechClipPlayerPort>;
  readonly binding: ListeningServiceBinding;
  /** 每次 `POST /v1/audio/speech` 的 `input`（= 被合成的那一段正文）。 */
  readonly synthCalls: string[];
  readonly media: MediaSessionSpy;
}

function buildHarness(binding?: ListeningServiceBinding): Harness {
  const fs = new MemoryFileSystem();
  const synthCalls: string[] = [];
  const players = createMockSpeechClipPlayerPort();
  const media = stubMediaSession();
  const manager = createListeningHostManager({
    platform: fakePlatform(fs, { synth: synthCalls }),
    fs,
    players,
    ...(binding === undefined ? {} : { binding }),
  });
  // 自定义语音：正是产品里“自定义 TTS 面板”的那条路径（也是 e2e 复现的那个 source）。
  manager.selectSource(SpeechSource.Custom);
  manager.configureCustomVoice({
    url: 'https://tts.example/v1/audio/speech',
    token: '',
    model: 'tts-1',
    voice: 'alloy',
  });
  return {
    manager,
    players,
    binding: binding ?? { current: manager },
    synthCalls,
    media,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('listeningHost 的前台服务 ack', () => {
  it('play() 之后由宿主的 ack 推到真正起播（playing=true、播放器 start()、合成请求发出）', async () => {
    const { manager, players, synthCalls, media } = buildHarness();

    // 不 await：`play()` 同步走到 `foreground.start()` 就交还控制权，
    // 这就是「服务还没 onStartCommand」的那一刻（Android 上是真实 IPC 延迟）。
    const playing = manager.play(fixtureChapter(), null, 1, 1);
    expect(manager.get().playing).toBe(false);
    expect(manager.get().preparing).toBe(true);
    expect(synthCalls.length).toBe(0);

    await playing;
    await flush();

    const state = manager.get();
    expect(state.playing).toBe(true);
    expect(state.preparing).toBe(false);
    expect(state.error).toBeNull();
    // 真的发了一份合成请求（第一段正文），并且真的建了一个播放器、真的 `start()` 过，
    // 播的正是落盘的那份片段文件。
    // 第二份请求是「下一段」的预取（`prefetchNextClip`），不属于起播本身。
    expect(synthCalls[0]).toBe(FIRST_LINE);
    expect(synthCalls.filter((text) => text === FIRST_LINE).length).toBe(1);
    expect(players.players.length).toBe(1);
    const player = players.players[0];
    expect(player?.sources.length).toBe(1);
    expect(player?.sources[0]).toContain('reader-speech');
    expect(player?.started.length).toBeGreaterThanOrEqual(1);
    // 被 ack 之后才请求音频焦点（等价 `requestAudioFocus`）并上报播放态。
    expect(media.playbackState).toBe('playing');
  });

  it('stop() 撤销尚未送达的 ack：迟到的 ack 不会让已停的会话复活', async () => {
    const { manager, players, synthCalls, media } = buildHarness();

    const playing = manager.play(fixtureChapter(), null, 1, 1);
    manager.pause(); // = `stopService`（`stopSelfResult`），赶在 ack 送达之前
    expect(media.playbackState).toBe('paused');

    await playing;
    await flush();

    expect(manager.get().playing).toBe(false);
    expect(manager.get().preparing).toBe(false);
    expect(synthCalls.length).toBe(0);
    expect(players.players.length).toBe(0);
    // `stop()` 仍然把媒体会话落回 paused，没有被迟到的 ack 改回 playing。
    expect(media.playbackState).toBe('paused');
  });

  it('新会话取代旧会话：旧会话的迟到 ack 被丢弃，只有当前会话生效', async () => {
    const { manager, players, synthCalls } = buildHarness();

    const first = manager.play(fixtureChapter(), null, 1, 1);
    manager.pause();
    const second = manager.play(fixtureChapter(), null, 1, 1);
    await Promise.all([first, second]);
    await flush();

    expect(manager.get().playing).toBe(true);
    // 只有当前会话那一次 ack 生效 ⇒ 第一段正文只被合成一次、播放器只建一个。
    // （第二份请求是这一段的「下一段」预取，两次会话都发也只是同一段，不受 ack 次数影响。）
    expect(synthCalls.filter((text) => text === FIRST_LINE).length).toBe(1);
    expect(players.players.length).toBe(1);
    expect(players.players[0]?.started.length).toBeGreaterThanOrEqual(1);
  });

  it('归属槽换实例后，旧实例的迟到 ack 被丢弃（ack 只会回给同一个 manager）', async () => {
    const binding: ListeningServiceBinding = { current: null };
    const { manager, players, synthCalls } = buildHarness(binding);
    expect(binding.current).toBe(manager);

    const playing = manager.play(fixtureChapter(), null, 1, 1);
    // 模拟管理器被替换（重建 / 释放）：服务端此刻指向的是**另一个**实例。
    binding.current = { serviceStarted: () => true } as unknown as typeof manager;

    await playing;
    await flush();

    // 旧实例一次都没被 ack：仍停在 preparing，没有合成、没有起播。
    expect(manager.get().playing).toBe(false);
    expect(manager.get().preparing).toBe(true);
    expect(synthCalls.length).toBe(0);
    expect(players.players.length).toBe(0);
  });
});
