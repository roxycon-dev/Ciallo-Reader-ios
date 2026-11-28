/**
 * ttsMediaMetadata.test.ts —— 锁屏元数据（`setMetadata`）与「正在加载下一章」的**生产者**。
 *
 * 修的两个缺口：
 *   ② `setMetadata` 从未被调用 —— 锁屏只剩播放态，没有书名/章节名；
 *   ④ Kotlin `TtsManager.kt:676` 在 `advance()` 的 **loader 分支**写
 *      `buffering = "正在加载下一章"`，TS 侧只写 `"正在准备语音"`，而面板优先渲染
 *      `buffering` —— 于是那条用户可见状态在本移植里根本没有生产者。
 *
 * 口径：Kotlin 事实经 `androidReference()` 真读；TS 侧跑真 `TtsManager` 状态机，
 * 媒体宿主换成会记录入参的替身（`setHandlers` / `setMetadata`）。
 */
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SpeechSource, type EdgeVoice, type NetworkSpeech } from '@core/data/networkSpeech';
import type { ListeningChapter } from '@core/data/listeningChapter';
import {
  MEDIA_ARTIST_LIMIT,
  TtsManager,
  resetTtsSessionCounter,
  type TtsManagerDeps,
} from '@core/data/ttsManager';
import type { TtsMediaHandlers, TtsMediaHost, TtsMediaMetadata } from '@platform/web/ttsMediaSession';
import type { SpeechClipPlayer, SpeechClipPlayerPort } from '@platform/interfaces';
import { androidReference } from '../helpers/androidReference';

const KT_TTS = readFileSync(androidReference('app/src/main/java/com/example/data/TtsManager.kt'), 'utf8');
const KT_SERVICE = readFileSync(androidReference('app/src/main/java/com/example/data/TtsPlaybackService.kt'), 'utf8');

/* ══════════════════════ 夹具 ══════════════════════ */

function memoryPrefs(): TtsManagerDeps['prefs'] {
  const values = new Map<string, string | number | boolean>();
  return {
    getString: (key, fallback) => (typeof values.get(key) === 'string' ? (values.get(key) as string) : fallback),
    getInt: (key, fallback) => (typeof values.get(key) === 'number' ? (values.get(key) as number) : fallback),
    getBoolean: (key, fallback) => (typeof values.get(key) === 'boolean' ? (values.get(key) as boolean) : fallback),
    putString: (key, value) => void values.set(key, value),
    putInt: (key, value) => void values.set(key, value),
    putBoolean: (key, value) => void values.set(key, value),
    remove: (key) => void values.delete(key),
  };
}

function memoryFiles(): TtsManagerDeps['files'] {
  const paths = new Map<string, Uint8Array>();
  let counter = 0;
  return {
    async createTemp(suffix) {
      counter += 1;
      return `/tmp/clip-${String(counter)}${suffix}`;
    },
    async write(target, bytes) {
      paths.set(target, bytes);
    },
    async delete(target) {
      paths.delete(target);
    },
    async length(target) {
      return paths.get(target)?.length ?? 0;
    },
  };
}

function fakeEngine(): TtsManagerDeps['engine'] {
  return {
    async speak() {},
    async stop() {},
    async pause() {},
    async resume() {},
    async getVoices() {
      return [];
    },
  };
}

/** 每次 `edge()` 立刻交回字节，并记下被合成的正文。 */
function instantNetwork(): { readonly network: NetworkSpeech; readonly spoke: string[] } {
  const spoke: string[] = [];
  const network = {
    async edge(text: string): Promise<Uint8Array> {
      spoke.push(text);
      return new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);
    },
    async custom(): Promise<Uint8Array> {
      return new Uint8Array([1, 2, 3]);
    },
    async voices(): Promise<EdgeVoice[]> {
      return [];
    },
  };
  return { network: network as unknown as NetworkSpeech, spoke };
}

interface HarnessedPlayer {
  /** `start()` 次数。 */
  started: number;
  readonly seeks: number[];
  readonly sources: string[];
  /** 手动触发 `onCompletion`（= MediaPlayer 播完，驱动 `advance()`）。 */
  complete(): void;
}

function recordingPlayers(): { readonly port: SpeechClipPlayerPort; readonly records: HarnessedPlayer[] } {
  const records: HarnessedPlayer[] = [];
  const port = {
    create(): SpeechClipPlayer {
      let completion: (() => void) | null = null;
      const record: HarnessedPlayer = {
        started: 0,
        seeks: [],
        sources: [],
        complete: () => {
          completion?.();
        },
      };
      records.push(record);
      return {
        async setDataSource(path: string) {
          record.sources.push(path);
          return 30_000;
        },
        currentPosition: () => 0,
        duration: () => 30_000,
        async start() {
          record.started += 1;
        },
        pause: () => undefined,
        seekTo: (millis: number) => {
          record.seeks.push(millis);
        },
        release: () => undefined,
        onCompletion: (listener: () => void) => {
          completion = listener;
        },
        onError: () => undefined,
      };
    },
  };
  return { port: port as SpeechClipPlayerPort, records };
}

interface RecordingMedia {
  readonly host: TtsMediaHost;
  /** 每次 `setHandlers` 的入参。 */
  readonly handlerSets: TtsMediaHandlers[];
  /** 每次 `setMetadata` 的入参（含 `null`）。 */
  readonly metadata: (TtsMediaMetadata | null)[];
}

function recordingMedia(): RecordingMedia {
  const handlerSets: TtsMediaHandlers[] = [];
  const metadata: (TtsMediaMetadata | null)[] = [];
  return {
    handlerSets,
    metadata,
    host: {
      setPlaying: () => undefined,
      setMetadata: (info) => void metadata.push(info),
      setHandlers: (handlers) => void handlerSets.push(handlers),
    },
  };
}

function chapter(chapterKey: string, title: string, lines: readonly string[]): ListeningChapter {
  let offset = 0;
  const paragraphs = lines.map((text) => {
    const start = offset;
    offset += text.length + 1;
    return { text, start, end: start + text.length };
  });
  return { bookKey: 'book:media', chapterKey, bookTitle: '锁屏接线', title, paragraphs };
}

interface Harness {
  readonly manager: TtsManager;
  readonly media: RecordingMedia;
  readonly records: HarnessedPlayer[];
  readonly spoke: string[];
}

function buildHarness(): Harness {
  const { network, spoke } = instantNetwork();
  const { port, records } = recordingPlayers();
  const media = recordingMedia();
  const holder: { manager: TtsManager | null } = { manager: null };
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players: port,
    files: memoryFiles(),
    focus: { request: () => true, abandon: () => undefined },
    foreground: {
      start: (session: number): void => {
        // `TtsPlaybackService.onStartCommand` 的 ack（真实 IPC 一样是异步的）。
        queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: media.host,
    scheduler: { post: () => 0, cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  // Edge：`prepare()` 直接早退（只有 System 需要引擎），观测点收窄到状态机本身。
  manager.selectSource(SpeechSource.Edge);
  return { manager, media, records, spoke };
}

/** 让「ack → speak → 合成 → 落盘 → 起播」的微任务链跑完。 */
async function flush(rounds = 80): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolveIt: ((value: T) => void) | null = null;
  const promise = new Promise<T>((resolve) => {
    resolveIt = resolve;
  });
  return {
    promise,
    resolve: (value: T) => {
      resolveIt?.(value);
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

/* ══════════════════════ ② 锁屏元数据 ══════════════════════ */

describe('② 锁屏元数据：会话建立即上屏，章/段变化跟着走，stop 清空', () => {
  it('Kotlin 从当前章节的 book/chapter 构造 MediaMetadata；通知是书名 + 章节名', () => {
    expect(KT_SERVICE).toContain('.putString(MediaMetadata.METADATA_KEY_TITLE, chapter?.title)');
    expect(KT_SERVICE).toContain('.putString(MediaMetadata.METADATA_KEY_ARTIST, chapter?.bookTitle)');
    expect(KT_SERVICE).toContain('.setContentTitle(chapter?.bookTitle ?: AppLocale.t("听书"))');
    expect(KT_SERVICE).toContain('.setContentText(chapter?.title)');
    // 服务只在「章节 / 播放态 / 准备态」真正变化时重发（distinctUntilChanged）。
    expect(KT_SERVICE).toContain(
      'requestedOwner.state.map { Triple(it.chapter, it.playing, it.preparing || it.buffering != null) }.distinctUntilChanged()',
    );
  });

  it('绑定即上屏：书名 / 章节名 / 当前段预览，且只报一次（ack、buffering 都不重复报）', async () => {
    resetTtsSessionCounter();
    const { manager, media } = buildHarness();
    await manager.play(chapter('chapter:1', '第一章', ['第一段。', '第二段。']), null, 1, 1);
    await flush();

    expect(media.metadata).toHaveLength(1);
    expect(media.metadata[0]).toEqual({ title: '锁屏接线', artist: '第一段。', album: '第一章' });
    manager.release();
  });

  it('段变 → 重报（副标题跟着当前段走）；无变化的状态更新不重报', async () => {
    resetTtsSessionCounter();
    const { manager, media } = buildHarness();
    await manager.play(chapter('chapter:1', '第一章', ['第一段。', '第二段。']), null, 1, 1);
    await flush();

    manager.seek(1);
    await flush();
    expect(media.metadata.at(-1)).toEqual({ title: '锁屏接线', artist: '第二段。', album: '第一章' });

    const before = media.metadata.length;
    manager.setTimer(5);
    manager.setTimer(0);
    // 只有 timer 变了：书名/章节名/副标题一字未动 ⇒ 不重复上报（Kotlin 的 distinctUntilChanged）。
    expect(media.metadata).toHaveLength(before);
    manager.release();
  });

  it('换章（前台不重启的那条路）→ 元数据跟着换', async () => {
    resetTtsSessionCounter();
    const { manager, media } = buildHarness();
    await manager.play(chapter('chapter:1', '第一章', ['第一段。']), null, 1, 1);
    await flush();
    expect(media.metadata).toHaveLength(1);

    await manager.play(chapter('chapter:2', '第二章', ['新章首段。']), null, 1, 1);
    await flush();
    expect(media.metadata.at(-1)).toEqual({ title: '锁屏接线', artist: '新章首段。', album: '第二章' });
    manager.release();
  });

  it('stop() → `setMetadata(null)` + 动作全部解除（Kotlin `mediaSession?.release()`）', async () => {
    resetTtsSessionCounter();
    const { manager, media } = buildHarness();
    await manager.play(chapter('chapter:1', '第一章', ['第一段。']), null, 1, 1);
    await flush();
    expect(media.metadata.at(-1)).not.toBeNull();

    manager.stop();
    expect(media.metadata.at(-1)).toBeNull();
    expect(Object.keys(media.handlerSets.at(-1) ?? {})).toEqual([]);
    expect(KT_SERVICE).toContain('mediaSession?.release()');
    manager.release();
  });

  it('会话未建立时不上报（= Kotlin `mediaSession == null`）', () => {
    resetTtsSessionCounter();
    const { manager, media } = buildHarness();
    manager.setTimer(5);
    expect(media.metadata).toEqual([]);
    expect(media.handlerSets).toEqual([]);
    manager.release();
  });

  it('超长正文只取前 40 字（端口把副标题当段落预览，单行放不下）', async () => {
    resetTtsSessionCounter();
    const long = '字'.repeat(MEDIA_ARTIST_LIMIT + 5);
    const { manager, media } = buildHarness();
    await manager.play(chapter('chapter:1', '第一章', [long]), null, 1, 1);
    await flush();
    expect(media.metadata[0]?.artist).toBe(`${'字'.repeat(MEDIA_ARTIST_LIMIT)}…`);
    manager.release();
  });
});

/* ══════════════════════ ④ 「正在加载下一章」的生产者 ══════════════════════ */

describe('④ `advance()` 跨章时写「正在加载下一章」（Kotlin L676 的同一分支）', () => {
  it('Kotlin 只在 loader 非空的那一支写它，且只写一次', () => {
    expect(KT_TTS).toContain('if (loader == null) {');
    expect(KT_TTS).toContain('update { copy(buffering = "正在加载下一章") }');
    expect(KT_TTS.split('buffering = "正在加载下一章"').length - 1).toBe(1);
    // 顺序：先等外部续章（completion+1）或先写 buffering，二者互斥。
    expect(KT_TTS.indexOf('update { copy(completion = completion + 1) }')).toBeLessThan(
      KT_TTS.indexOf('buffering = "正在加载下一章"'),
    );
  });

  it('有 loader：章末触发 advance() 后立刻出现该文案，拿到下一章后收敛为 null', async () => {
    resetTtsSessionCounter();
    const { manager, media, records } = buildHarness();
    const next = chapter('chapter:2', '第二章', ['下一章首段。']);
    const pending = deferred<ListeningChapter | null>();
    const loader = async (): Promise<ListeningChapter | null> => pending.promise;

    await manager.play(chapter('chapter:1', '第一章', ['唯一一段。']), null, 1, 1, loader);
    await flush();
    expect(manager.get().playing).toBe(true);
    expect(manager.get().buffering).toBeNull();

    const player = records[0];
    if (player === undefined) throw new Error('起播后应该恰好有一个播放器');
    player.complete();

    // Kotlin L676：`waitingForChapter = true` 之后、真正去拉下一章之前写这条文案。
    expect(manager.get().buffering).toBe('正在加载下一章');
    expect(manager.get().finished).toBe(true);

    pending.resolve(next);
    await vi.waitFor(() => expect(manager.get().chapter?.chapterKey).toBe('chapter:2'));
    await vi.waitFor(() => expect(manager.get().buffering).toBeNull());
    // 章变了，锁屏元数据也跟着换。
    expect(media.metadata.at(-1)).toEqual({ title: '锁屏接线', artist: '下一章首段。', album: '第二章' });
    manager.release();
  });

  it('没有 loader：走 `completion + 1` 的 15s 等待，**不写**「正在加载下一章」', async () => {
    resetTtsSessionCounter();
    const { manager, records } = buildHarness();
    await manager.play(chapter('chapter:1', '第一章', ['唯一一段。']), null, 1, 1);
    await flush();

    const player = records[0];
    if (player === undefined) throw new Error('起播后应该恰好有一个播放器');
    player.complete();

    expect(manager.get().finished).toBe(true);
    expect(manager.get().completion).toBe(1);
    expect(manager.get().buffering).toBeNull();
    manager.release();
  });
});
