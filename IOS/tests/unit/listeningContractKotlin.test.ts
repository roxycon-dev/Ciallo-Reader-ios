/**
 * listeningContractKotlin.test.ts —— 听书 TTS 契约的 **Kotlin 权威**审计（(a)-(e) 五项）。
 *
 * 为什么需要这份文件：行为测试天然看不到「面板能渲染的某个状态，状态机里根本没有生产者」
 * —— 没有用例会去点一个永远不出现的文案。本文件把契约逐条钉在 Kotlin 原文上。
 *
 * 口径（与全仓一致）：Kotlin 侧的事实一律经 `androidReference()` **真读**原文，
 * 不在本文件里复述常量；TS 侧要么读源码（判「有没有这个生产者 / 这道门禁 / 这个调用点」），
 * 要么跑真状态机（判行为）。
 *
 * 五项结论：
 *  (a) 面板可渲染的状态里，两个 `buffering` 文案**都有 TS 生产者**：`"正在准备语音"`
 *      （`speak()`，Kotlin L277）与 `"正在加载下一章"`（`advance()` 的 loader 分支，Kotlin L676）。
 *      —— 曾经的真发现（只有前者有生产者）已在接线批次补齐，本文件改为守住「两侧文案集合相等」。
 *  (b) `preparing → playing` 的唯一跃迁是前台服务 ack（`serviceStarted`）；`pause()` 是另一处
 *      清 `preparing` 的路径，与 Kotlin `L769` 逐字等价 —— 不是第二条推进路径。
 *  (c) 合成片段是**文件**（cacheDir/reader-speech），播放器按字节读成 blob URL；
 *      每个播放器恰好一份租约、`release()` 幂等（两次只回收一次）。
 *  (d) 第二播放器只在端口显式声明 `supportsPreloading === true` 时才创建（缺省 = 不支持）。
 *  (e) `TtsMediaHost.setHandlers` 现已接线（唯一接线点 `ttsManager.ts` 的 `startMediaSession()`）：
 *      绑定 Kotlin `MediaSession.Callback` 真正 override 的六个动作
 *      （pause / stop / nexttrack / previoustrack / seekforward / seekbackward），
 *      `play` / `seekto` 因 Kotlin 没有对应实现而**刻意不绑**。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { tr } from '@core/i18n';
import { androidReference } from '../helpers/androidReference';
import { TtsManager, resetTtsSessionCounter, type TtsManagerDeps } from '@core/data/ttsManager';
import { createListeningState, type ListeningChapter } from '@core/data/listeningChapter';
import { SpeechSource, type EdgeVoice, type NetworkSpeech } from '@core/data/networkSpeech';
import { listeningStatusText } from '@ui/reader/readerListeningPanel';
import type { SpeechClipPlayer, SpeechClipPlayerPort, TtsEngine } from '@platform/interfaces';
import { createTtsMediaHost, type TtsMediaHandlers, type TtsMediaHost, type TtsMediaMetadata } from '@platform/web/ttsMediaSession';
import { createWebSpeechClipPlayerPort } from '@platform/web/speechClipPlayer';

/* ══════════════════════ Kotlin 原文（只读） ══════════════════════ */

const ROOT = path.resolve(import.meta.dirname, '../..');

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8');
}

/** `src/` 下的源码（接线类判据只能读文本）。 */
function source(relative: string): string {
  return readFileSync(path.resolve(ROOT, relative), 'utf8');
}

const KT_TTS = kotlin('app/src/main/java/com/example/data/TtsManager.kt');
const KT_PANEL = kotlin('app/src/main/java/com/example/ui/reader/ReaderListeningPanel.kt');
const KT_SERVICE = kotlin('app/src/main/java/com/example/data/TtsPlaybackService.kt');
const KT_CHAPTER = kotlin('app/src/main/java/com/example/data/ListeningChapter.kt');

const TS_TTS = source('src/core/data/ttsManager.ts');
const TS_HOST = source('src/ui/reader/listeningHost.ts');
const TS_MEDIA = source('src/platform/web/ttsMediaSession.ts');

/** 抓出源码里所有 `buffering` 文案（Kotlin 赋值 / TS 对象字面量）。 */
function kotlinBufferingLiterals(text: string): string[] {
  return [...new Set([...text.matchAll(/buffering\s*=\s*"([^"]*)"/g)].map((match) => match[1] ?? ''))];
}

function tsBufferingLiterals(text: string): string[] {
  return [...new Set([...text.matchAll(/buffering:\s*'([^']*)'/g)].map((match) => match[1] ?? ''))];
}

/** 递归收集 `src/**` 的 .ts / .tsx（用于「有没有调用点」这类接线判据）。 */
function srcFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full);
    }
  };
  walk(path.join(ROOT, 'src'));
  return out;
}

/* ══════════════════════ 状态机夹具（无 DOM / 无网络） ══════════════════════ */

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

function fakeEngine(): TtsEngine {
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

/** 每次 `edge()` 立刻交回字节；记下被合成的正文。 */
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

function twoParagraphs(): ListeningChapter {
  const texts = ['第一段。', '第二段。'];
  return {
    bookKey: 'book:contract',
    chapterKey: 'chapter:1',
    bookTitle: '契约审计',
    title: '第一章',
    paragraphs: texts.map((text, index) => ({ text, start: index * 10, end: index * 10 + text.length })),
  };
}

interface PlayerRecord {
  readonly sources: string[];
  started: number;
  released: number;
}

/** 只记录「有没有被创建 / open 了什么 / 有没有 start」的播放器端口。 */
function recordingPlayers(supportsPreloading: boolean): {
  readonly port: SpeechClipPlayerPort;
  readonly records: PlayerRecord[];
} {
  const records: PlayerRecord[] = [];
  const port = {
    ...(supportsPreloading ? { supportsPreloading: true } : {}),
    create(): SpeechClipPlayer {
      const record: PlayerRecord = { sources: [], started: 0, released: 0 };
      records.push(record);
      return {
        async setDataSource(target: string) {
          record.sources.push(target);
          return 10_000;
        },
        currentPosition: () => 0,
        duration: () => 10_000,
        async start() {
          record.started += 1;
        },
        pause: () => undefined,
        seekTo: () => undefined,
        release() {
          record.released += 1;
        },
        onCompletion: () => undefined,
        onError: () => undefined,
      };
    },
  };
  return { port: port as SpeechClipPlayerPort, records };
}

interface Harness {
  readonly manager: TtsManager;
  readonly spoke: string[];
  readonly records: PlayerRecord[];
  readonly ackRequests: number[];
}

/**
 * 起一个真 `TtsManager`。`ack` 决定前台端口要不要自己回 `serviceStarted`
 * —— (b) 要证的正是「不回 ack 就永远不 playing」。
 *
 * `media` 可注入：接线类判据（(e)）需要一个会记录 `setHandlers` / `setMetadata` 的宿主。
 */
function buildHarness(input: {
  readonly supportsPreloading: boolean;
  readonly ack: boolean;
  readonly media?: TtsMediaHost;
}): Harness {
  const { network, spoke } = instantNetwork();
  const { port, records } = recordingPlayers(input.supportsPreloading);
  const ackRequests: number[] = [];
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
        ackRequests.push(session);
        if (input.ack) queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: input.media ?? { setPlaying: () => undefined, setMetadata: () => undefined, setHandlers: () => undefined },
    scheduler: { post: () => 0, cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  // Edge：`prepare()` 直接早退（只有 System 需要引擎），把观测点收窄到状态机本身。
  manager.selectSource(SpeechSource.Edge);
  return { manager, spoke, records, ackRequests };
}

async function flush(rounds = 60): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

afterEach(() => {
  vi.restoreAllMocks();
});

/* ══════════════════════ (a) 面板可渲染状态 → 生产者 ══════════════════════ */

describe('(a) 面板可渲染的每个状态，状态机里都要有生产者', () => {
  it('Kotlin 的两个 `buffering` 文案，TS 侧都已生产（`正在准备语音` / `正在加载下一章`）', () => {
    const kt = kotlinBufferingLiterals(KT_TTS);
    expect(kt).toContain('正在准备语音');
    expect(kt).toContain('正在加载下一章');
    // 两个文案落在不同分支：`advance()` 里有 loader 的那一支才是「正在加载下一章」。
    expect(KT_TTS).toContain('if (loader == null) {');
    expect(KT_TTS.split('buffering = "正在加载下一章"').length - 1).toBe(1);

    const ts = tsBufferingLiterals(TS_TTS);
    // TS 产出的文案不得自造：必须都能在 Kotlin 里找到。
    for (const literal of ts) expect(kt).toContain(literal);
    // 集合相等 —— 「Kotlin 有、TS 没有」的那一个（`正在加载下一章`）已补上生产者。
    expect(kt.filter((literal) => !ts.includes(literal))).toEqual([]);
    expect([...ts].sort()).toEqual([...kt].sort());
  });

  it('面板会把该文案原样渲染出来，所以「无生产者」是可见缺口而不是死代码', () => {
    expect(KT_PANEL).toContain('if (state.buffering != null) tr(state.buffering)');
    const shown = listeningStatusText({
      state: createListeningState({ buffering: '正在加载下一章' }),
      chapter: null,
      savedParagraph: null,
    });
    expect(shown).toBe(tr('正在加载下一章'));
    expect(shown).not.toBe('');
  });

  it('其余可渲染字段都有写入点（chapter/paragraph/playing/preparing/engineReady/error/completion/finished/timer）', () => {
    for (const field of [
      'chapter',
      'paragraph',
      'playing',
      'preparing',
      'engineReady',
      'error',
      'completion',
      'finished',
      'timer',
      'buffering',
    ]) {
      expect(KT_CHAPTER).toContain(field);
    }
    for (const producer of [
      'update({ engineReady: true })',
      'update({ playing: true, preparing: false })',
      'update({ finished: true })',
      'update({ completion: snapshot.completion + 1 })',
      'update({ timer: minutes })',
      'update({ error: message })',
      "update({ buffering: '正在准备语音' })",
    ]) {
      expect(TS_TTS).toContain(producer);
    }
  });
});

/* ══════════════════════ (b) 前台 ack 是唯一推进路径 ══════════════════════ */

describe('(b) `preparing → playing` 只能由前台服务的 ack 驱动', () => {
  it('Kotlin / TS 各自只有一处 `playing = true, preparing = false`，且唯一入口是 serviceStarted', () => {
    expect(KT_TTS.split('copy(playing = true, preparing = false)').length - 1).toBe(1);
    expect(KT_TTS).toContain('if (!foreground || (source == SpeechSource.System && !_state.value.engineReady) || !_state.value.preparing) return');
    expect(KT_TTS).toContain('internal fun serviceStarted(id: Long): Boolean {');
    expect(KT_SERVICE).toContain('if (requestedOwner.serviceStarted(id)) {');

    expect(TS_TTS.split('playing: true, preparing: false').length - 1).toBe(1);
    // `startWhenReady()` 的两个调用者：`initialized()` 与 `serviceStarted()`。
    expect(TS_TTS.split('this.startWhenReady()').length - 1).toBe(2);
  });

  it('没有 ack 就永远停在 preparing、一次合成都不发；ack 一到立刻 playing', async () => {
    resetTtsSessionCounter();
    const { manager, spoke, ackRequests } = buildHarness({ supportsPreloading: false, ack: false });
    await manager.play(twoParagraphs(), null, 1, 1);
    await flush();

    expect(ackRequests).toEqual([1]);
    expect(manager.get().preparing).toBe(true);
    expect(manager.get().playing).toBe(false);
    expect(spoke).toEqual([]);

    // 唯一的推进器：`serviceStarted(session)`。
    expect(manager.serviceStarted(1)).toBe(true);
    await flush();
    expect(manager.get().playing).toBe(true);
    expect(manager.get().preparing).toBe(false);
    expect(spoke.length).toBeGreaterThan(0);
    manager.release();
  });

  it('另一处清 `preparing` 的是 pause()（与 Kotlin L769 逐字等价，不是第二条推进路径）', async () => {
    resetTtsSessionCounter();
    const { manager } = buildHarness({ supportsPreloading: false, ack: false });
    await manager.play(twoParagraphs(), null, 1, 1);
    expect(manager.get().preparing).toBe(true);
    manager.pause();
    expect(manager.get().preparing).toBe(false);
    expect(manager.get().playing).toBe(false);
    expect(KT_TTS).toContain('update { copy(playing = false, preparing = false, buffering = null) }');
    expect(TS_TTS).toContain('this.update({ playing: false, preparing: false, buffering: null })');
  });
});

/* ══════════════════════ (c) 片段是字节，不是 https URL ══════════════════════ */

describe('(c) 合成片段按字节读入；每个播放器恰好一份 object URL 租约、恰好释放一次', () => {
  it('Kotlin 播的是 cacheDir/reader-speech 下的临时文件路径（不是 URL）', () => {
    expect(KT_TTS).toContain('File.createTempFile("clip-", ".wav", audioFolder)');
    expect(KT_TTS).toContain('File.createTempFile("clip-", ".mp3", audioFolder)');
    expect(KT_TTS).toContain('player.setDataSource(file.path)');
    // 装配层把「同一份 FS 的 readFile」交给播放器，逻辑路径才不会被当成 URL。
    expect(TS_HOST).toContain('readClipFile: (path) => fs.readFile(path)');
  });

  it('私有字节 → blob URL；release() 幂等，两次只回收一次', async () => {
    const bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00]);
    const created: { url: string; blob: Blob }[] = [];
    const revoked: string[] = [];
    const reads: string[] = [];
    const elements: FakeAudioElement[] = [];
    let urlSeq = 0;
    const port = createWebSpeechClipPlayerPort({
      readClipFile: async (target) => {
        reads.push(target);
        return bytes;
      },
      createAudio: () => {
        const element = new FakeAudioElement();
        elements.push(element);
        return element as unknown as HTMLAudioElement;
      },
      objectUrls: {
        createObjectURL: (blob) => {
          urlSeq += 1;
          const url = `blob:contract-${String(urlSeq)}`;
          created.push({ url, blob });
          return url;
        },
        revokeObjectURL: (url) => {
          revoked.push(url);
        },
      },
    });

    const player = port.create();
    const pending = player.setDataSource('cache/reader-speech/clip-1.mp3');
    await flush(8);
    const element = elements[0]!;
    element.duration = 1.5;
    element.emit('loadedmetadata');
    await expect(pending).resolves.toBe(1500);

    expect(reads).toEqual(['cache/reader-speech/clip-1.mp3']);
    expect(created).toHaveLength(1);
    expect(element.src.startsWith('blob:')).toBe(true);
    expect(element.src).not.toContain('reader-speech');
    expect(/^https?:/i.test(element.src)).toBe(false);

    player.release();
    player.release();
    expect(revoked).toEqual(['blob:contract-1']);
  });
});

/* ══════════════════════ (d) 预载只对声明了能力的端口生效 ══════════════════════ */

describe('(d) 第二播放器只在端口显式声明 supportsPreloading 时才创建', () => {
  it('Kotlin 无条件 `setNextMediaPlayer`；TS 的门禁是「缺省 = 不支持」且在方法第一行', () => {
    expect(KT_TTS).toContain('current.setNextMediaPlayer(next)');
    expect(KT_TTS).toContain('private fun prepareNextPlayer(clip: SpeechClip, file: File) {');
    expect(TS_TTS).toMatch(
      /private prepareNextPlayer\(scope: ClipScope, path: string\): void \{\r?\n\s+if \(!supportsPreloading\(this\.deps\.players\)\) return;/,
    );
    expect(TS_TTS).toContain('return port.supportsPreloading === true;');
  });

  it('能力端口：第二段被另一个播放器提前 open（尚未 start）；无能力端口：一个都不多建', async () => {
    resetTtsSessionCounter();
    const capable = buildHarness({ supportsPreloading: true, ack: true });
    await capable.manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(capable.records.length).toBe(2));
    expect(capable.records[1]!.started).toBe(0);
    expect(capable.records[1]!.sources).toHaveLength(1);
    capable.manager.release();

    resetTtsSessionCounter();
    const plain = buildHarness({ supportsPreloading: false, ack: true });
    await plain.manager.play(twoParagraphs(), null, 1, 1);
    await flush();
    expect(plain.records).toHaveLength(1);
    plain.manager.release();
  });
});

/* ══════════════════════ (e) 锁屏 / 远程命令 ══════════════════════ */

interface MediaSessionStub {
  playbackState: string;
  metadata: unknown;
  readonly handlers: Map<string, unknown>;
}

function stubMediaSession(): MediaSessionStub {
  const stub: MediaSessionStub = { playbackState: 'none', metadata: null, handlers: new Map() };
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    writable: true,
    value: {
      get playbackState(): string {
        return stub.playbackState;
      },
      set playbackState(value: string) {
        stub.playbackState = value;
      },
      get metadata(): unknown {
        return stub.metadata;
      },
      set metadata(value: unknown) {
        stub.metadata = value;
      },
      setActionHandler(action: string, handler: unknown): void {
        stub.handlers.set(action, handler);
      },
    },
  });
  return stub;
}

/** `ttsMediaSession.ts` 里实际绑定的动作名（源码级：`bind('x')` 与 `setActionHandler('x')` 两种写法）。 */
function boundActions(text: string): string[] {
  const found = [
    ...[...text.matchAll(/bind\('([a-z]+)'/g)].map((match) => match[1] ?? ''),
    ...[...text.matchAll(/setActionHandler\('([a-z]+)'/g)].map((match) => match[1] ?? ''),
  ];
  return [...new Set(found)].sort();
}

/** 记录 `TtsMediaHost` 三次调用的宿主替身（(e) 的接线判据用它看「绑了什么 / 报了什么」）。 */
interface RecordingMedia {
  readonly host: TtsMediaHost;
  /** 每次 `setHandlers` 的入参（按调用顺序）。 */
  readonly handlerCalls: TtsMediaHandlers[];
  /** 每次 `setMetadata` 的入参（含 `null`）。 */
  readonly metadata: (TtsMediaMetadata | null)[];
}

function recordingMedia(): RecordingMedia {
  const handlerCalls: TtsMediaHandlers[] = [];
  const metadata: (TtsMediaMetadata | null)[] = [];
  return {
    handlerCalls,
    metadata,
    host: {
      setPlaying: () => undefined,
      setMetadata: (info) => void metadata.push(info),
      setHandlers: (handlers) => void handlerCalls.push(handlers),
    },
  };
}

/** 一次 `setHandlers` 里真正给了的 handler —— 也就是这一次绑定出来的动作集合。 */
function boundHandlerNames(handlers: TtsMediaHandlers): string[] {
  return Object.entries(handlers)
    .filter(([, handler]) => typeof handler === 'function')
    .map(([name]) => name)
    .sort();
}

describe('(e) 锁屏 / 远程命令', () => {
  it('Kotlin 的 MediaSession.Callback 覆盖 pause/stop/next/prev 与 ±15 秒', () => {
    expect(KT_SERVICE).toContain('override fun onPause() { owner?.pause() }');
    expect(KT_SERVICE).toContain('override fun onStop() { owner?.stop() }');
    expect(KT_SERVICE).toContain('override fun onSkipToNext() { owner?.moveParagraph(1) }');
    expect(KT_SERVICE).toContain('override fun onSkipToPrevious() { owner?.moveParagraph(-1) }');
    expect(KT_SERVICE).toContain('override fun onFastForward() { owner?.skipSeconds(15) }');
    expect(KT_SERVICE).toContain('override fun onRewind() { owner?.skipSeconds(-15) }');
  });

  it('端口层已具备六个动作的绑定能力（play/pause/stop/next/prev/seekto）', () => {
    const session = stubMediaSession();
    const media = createTtsMediaHost(() => undefined);
    const calls: string[] = [];
    const handlers: TtsMediaHandlers = {
      onPlay: () => calls.push('play'),
      onPause: () => calls.push('pause'),
      onStop: () => calls.push('stop'),
      onNext: () => calls.push('next'),
      onPrevious: () => calls.push('prev'),
      onSeek: (positionMs) => calls.push(`seek:${String(positionMs)}`),
    };
    media.setHandlers(handlers);

    expect([...session.handlers.keys()].sort()).toEqual([
      'nexttrack',
      'pause',
      'play',
      'previoustrack',
      'seekto',
      'stop',
    ]);
    for (const action of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack', 'seekto']) {
      const handler = session.handlers.get(action);
      expect(typeof handler).toBe('function');
      (handler as (details?: { seekTime?: number }) => void)(action === 'seekto' ? { seekTime: 1234 } : undefined);
    }
    expect(calls).toEqual(['play', 'pause', 'stop', 'next', 'prev', 'seek:1234']);
  });

  it('已接线：src/ 只有一个接线点，绑的正是 Kotlin Callback 覆写的六个动作；play / seekto 刻意不绑', async () => {
    // ── 接线点：只有一个文件既拿到 `TtsMediaHost` 又调用 `setHandlers` ────────────
    // 判据刻意收窄到「TTS 媒体宿主」这一族：`setHandlers` 这个名字在 WebView 客户端
    // （`jsPlatform.ts:283` / `cfWebViewSolver.ts:205`）上另有同名方法，按纯字面扫会误伤。
    const callers = srcFiles()
      .filter((file) => path.basename(file) !== 'ttsMediaSession.ts')
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        return text.includes('TtsMediaHost') && /\.setHandlers\s*\(/.test(text);
      })
      .map((file) => path.relative(ROOT, file));
    expect(callers).toEqual([path.join('src', 'core', 'data', 'ttsManager.ts')]);

    // 消费者真的**解引用**了 `deps.media` —— 不再只是声明那个字段。
    expect(TS_TTS).toContain('this.deps.media.setHandlers(');
    expect(TS_TTS).toContain('this.deps.media.setMetadata(');

    // ── 端口补齐 Kotlin `onFastForward / onRewind` 的两个动作 ────────────────────
    // 源码级清单：`play` / `seekto` 是端口**有能力**绑、但 Kotlin 没有实现因而没绑的两个。
    expect(boundActions(TS_MEDIA)).toEqual([
      'nexttrack',
      'pause',
      'play',
      'previoustrack',
      'seekbackward',
      'seekforward',
      'seekto',
      'stop',
    ]);

    // ── 运行时：真状态机绑上去的动作集合 ────────────────────────────────────────
    resetTtsSessionCounter();
    const media = recordingMedia();
    const harness = buildHarness({ supportsPreloading: false, ack: true, media: media.host });
    await harness.manager.play(twoParagraphs(), null, 1, 1);
    await flush();

    // 只有一次绑定（跨片段不重绑：Kotlin `if (mediaSession != null) return`）。
    expect(media.handlerCalls).toHaveLength(1);
    expect(boundHandlerNames(media.handlerCalls[0]!)).toEqual([
      'onNext',
      'onPause',
      'onPrevious',
      'onSeekBackward',
      'onSeekForward',
      'onStop',
    ]);
    // Kotlin 没 override `onPlay` / `onSeekTo`：恢复播放与锁屏拖进度条**不接线**，
    // 这两项没有 Kotlin 等价实现，不凭空造动作。
    expect(KT_SERVICE).not.toContain('override fun onPlay()');
    expect(KT_SERVICE).not.toContain('override fun onSeekTo(');

    // ── `stop()` 之后不许残留（`onDestroy` 的 `mediaSession?.release()`）─────────
    harness.manager.stop();
    expect(media.handlerCalls).toHaveLength(2);
    expect(boundHandlerNames(media.handlerCalls[1]!)).toEqual([]);
    expect(media.metadata.length).toBeGreaterThan(0);
    expect(media.metadata.at(-1)).toBeNull();
    harness.manager.release();
  });
});

/* ── 受控假 Audio（只证 `src` 与媒体事件，不碰真实解码） ── */

class FakeAudioElement {
  src = '';
  preload = '';
  currentTime = 0;
  duration = Number.NaN;

  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  addEventListener(type: string, listener: (event: Event) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  load(): void {
    // 由用例手动驱动 `loadedmetadata`
  }

  play(): Promise<void> {
    return Promise.resolve();
  }

  pause(): void {
    // no-op
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }

  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(new Event(type));
  }
}
