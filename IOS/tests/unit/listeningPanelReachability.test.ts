/**
 * listeningPanelReachability.test.ts —— 听书面板**能渲染的每一个状态，都要有可达的生产者**。
 *
 * 为什么要专门写一份：行为用例只会点「用户点得到的路径」，永远不会去点一个面板里有分支、
 * 但状态机从不产出的文案。本文件把 `ReaderListeningPanel.kt:161-162` 的五个分支
 * （`buffering` → `preparing` → `playing` → `finished && chapter != null` → `chapter != null`）
 * 逐条**跑真状态机**推到可渲染为止，而不是只比对源码字符串：
 *
 *   · `正在准备语音`（经 `buffering`）：起播时这一段要现场合成（Edge / 自定义）；
 *   · `正在准备语音`（经 `preparing`）：前台服务还没 ack；
 *   · `朗读中`：ack 之后真正在播；
 *   · `正在加载下一章`：末段播完、且**装过**自动续章 loader（Kotlin `TtsManager.kt:676`）；
 *   · `本章已播完`：末段播完、`timer == -1` → `setTimer(0)` + `pause()`；
 *   · `可续听`：有章节但没在播；
 *   · 空串：什么都没开始过。
 *
 * Kotlin 权威一律经 `androidReference()` 真读原文（面板的优先级链、两个 `buffering`
 * 文案的唯一写入点、`pause()` 的三字段一起清）。TS 侧不读字符串断言「有没有这段代码」，
 * 而是驱动真 `TtsManager` 让面板函数返回 Kotlin 的那句话。
 */
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { createListeningState, type ListeningChapter } from '@core/data/listeningChapter';
import { SpeechSource, type EdgeVoice, type NetworkSpeech } from '@core/data/networkSpeech';
import { TtsManager, resetTtsSessionCounter, type TtsManagerDeps } from '@core/data/ttsManager';
import { tr } from '@core/i18n';
import { listeningStatusText } from '@ui/reader/readerListeningPanel';
import type { SpeechClipPlayer, SpeechClipPlayerPort, TtsEngine } from '@platform/interfaces';

/* ══════════════════════ Kotlin 原文（只读） ══════════════════════ */

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8');
}

const KT_TTS = kotlin('app/src/main/java/com/example/data/TtsManager.kt');
const KT_PANEL = kotlin('app/src/main/java/com/example/ui/reader/ReaderListeningPanel.kt');

/* ══════════════════════ 夹具（无 DOM / 无网络） ══════════════════════ */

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
      return `/tmp/reach-${String(counter)}${suffix}`;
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

interface PlayerRecord {
  readonly paths: string[];
  completion: (() => void) | null;
  started: number;
  released: number;
}

function recordingPlayers(): { readonly port: SpeechClipPlayerPort; readonly records: PlayerRecord[] } {
  const records: PlayerRecord[] = [];
  const port = {
    create(): SpeechClipPlayer {
      const record: PlayerRecord = { paths: [], completion: null, started: 0, released: 0 };
      records.push(record);
      return {
        async setDataSource(target: string) {
          record.paths.push(target);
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
        onCompletion: (listener) => {
          record.completion = listener;
        },
        onError: () => undefined,
      };
    },
  };
  return { port: port as SpeechClipPlayerPort, records };
}

/** `edge()` 立刻交回字节（默认），或按用例给的那一个（例如永不 resolve）。 */
function fakeNetwork(edge?: () => Promise<Uint8Array>): { network: NetworkSpeech; spoke: string[] } {
  const spoke: string[] = [];
  const network = {
    async edge(text: string): Promise<Uint8Array> {
      spoke.push(text);
      return edge === undefined ? new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]) : edge();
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

interface Harness {
  readonly manager: TtsManager;
  readonly records: PlayerRecord[];
  readonly spoke: string[];
}

/** 起一个真 `TtsManager`（Edge 源：`prepare()` 直接早退，观测点收窄到状态机本身）。 */
function build(options: { readonly ack: boolean; readonly edge?: () => Promise<Uint8Array> }): Harness {
  const { network, spoke } = fakeNetwork(options.edge);
  const { port, records } = recordingPlayers();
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
        if (options.ack) queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: { setPlaying: () => undefined, setMetadata: () => undefined, setHandlers: () => undefined },
    scheduler: { post: () => 0, cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  manager.selectSource(SpeechSource.Edge);
  return { manager, records, spoke };
}

function chapter(texts: readonly string[]): ListeningChapter {
  return {
    bookKey: 'book:reachability',
    chapterKey: 'chapter:1',
    bookTitle: '状态可达性',
    title: '第一章',
    paragraphs: texts.map((text, index) => ({ text, start: index * 20, end: index * 20 + text.length })),
  };
}

/** 面板那一行文案（`chapter` / `savedParagraph` 都取「面板自己那份为空」的最严组合）。 */
function status(manager: TtsManager): string {
  return listeningStatusText({ state: manager.get(), chapter: null, savedParagraph: null });
}

async function flush(rounds = 60): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

afterEach(() => {
  resetTtsSessionCounter();
});

/* ══════════════════════ Kotlin 锚点 ══════════════════════ */

describe('面板的优先级链与 Kotlin 逐字一致', () => {
  it('`ReaderListeningPanel.kt:161-162` 的五级 else-if 链', () => {
    expect(KT_PANEL).toContain('Text(if (state.buffering != null) tr(state.buffering) else if (state.preparing) tr("正在准备语音")');
    expect(KT_PANEL).toContain('else if (state.playing) tr("朗读中")');
    expect(KT_PANEL).toContain('else if (state.finished && state.chapter != null) tr("本章已播完")');
    expect(KT_PANEL).toContain('if (state.chapter != null || chapter?.let(manager::savedParagraph) != null) tr("可续听") else ""');
  });

  it('`ListeningState` 的十个字段（含 1.6.8 的 `buffering`）与 TS 默认值一一对应', () => {
    const kotlinChapter = kotlin('app/src/main/java/com/example/data/ListeningChapter.kt');
    for (const field of [
      'val chapter: ListeningChapter? = null',
      'val paragraph: Int = 0',
      'val playing: Boolean = false',
      'val preparing: Boolean = false',
      'val engineReady: Boolean = false',
      'val error: String? = null',
      'val completion: Long = 0',
      'val finished: Boolean = false',
      'val timer: Int = 0',
      'val buffering: String? = null',
    ]) {
      expect(kotlinChapter).toContain(field);
    }
    // 默认构造必须与上面十个默认值同构（不是「恰好有个 buffering 字段」）。
    expect(createListeningState()).toEqual({
      chapter: null,
      paragraph: 0,
      playing: false,
      preparing: false,
      engineReady: false,
      error: null,
      completion: 0,
      finished: false,
      timer: 0,
      buffering: null,
    });
  });
});

/* ══════════════════════ 五个分支逐条跑到「可渲染」 ══════════════════════ */

describe('面板可渲染的五个状态，全部由真状态机产出', () => {
  it('「正在准备语音」经 `preparing`：前台还没 ack', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: false });
    await harness.manager.play(chapter(['第一段。', '第二段。']), null, 1, 1);
    await flush();

    expect(harness.manager.get().preparing).toBe(true);
    // 这一支走的是 `preparing`，不是 `buffering`（Kotlin L209 `preparing = !canReuseForeground`）。
    expect(harness.manager.get().buffering).toBeNull();
    expect(status(harness.manager)).toBe(tr('正在准备语音'));
    harness.manager.release();
  });

  it('「正在准备语音」经 `buffering`：这一段要现场合成（Kotlin L277）', async () => {
    resetTtsSessionCounter();
    const never = (): Promise<Uint8Array> => new Promise<Uint8Array>(() => undefined);
    const harness = build({ ack: true, edge: never });
    await harness.manager.play(chapter(['第一段。']), null, 1, 1);
    await flush();

    expect(harness.manager.get().playing).toBe(true);
    expect(harness.manager.get().preparing).toBe(false);
    // 生产者写的是**具体文案**，面板原样 `tr(state.buffering)`。
    expect(harness.manager.get().buffering).toBe('正在准备语音');
    expect(status(harness.manager)).toBe(tr('正在准备语音'));
    harness.manager.release();
  });

  it('「朗读中」：ack 之后起播，`buffering` 已收敛', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: true });
    await harness.manager.play(chapter(['第一段。', '第二段。']), null, 1, 1);
    await flush();

    expect(harness.manager.get().playing).toBe(true);
    expect(harness.manager.get().preparing).toBe(false);
    expect(harness.manager.get().buffering).toBeNull();
    expect(harness.records[0]?.started).toBeGreaterThanOrEqual(1);
    expect(status(harness.manager)).toBe(tr('朗读中'));
    harness.manager.release();
  });

  it('「正在加载下一章」：装过 loader 的末段播完（Kotlin L676），且优先于「朗读中」', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: true });
    const loader = (): Promise<ListeningChapter | null> => new Promise<ListeningChapter | null>(() => undefined);
    await harness.manager.play(chapter(['只有一段。']), null, 1, 1, loader);
    await flush();
    expect(harness.manager.get().playing).toBe(true);

    // 末段播完 → `advance()` 的 loader 分支。
    harness.records[0]?.completion?.();
    await flush();

    expect(harness.manager.get().finished).toBe(true);
    // `playing` 仍为真：面板必须让 `buffering` 压过「朗读中」（Kotlin 的 if/else 顺序）。
    expect(harness.manager.get().playing).toBe(true);
    expect(harness.manager.get().buffering).toBe('正在加载下一章');
    expect(status(harness.manager)).toBe(tr('正在加载下一章'));
    // 有 loader 的那一支**不**发 `completion + 1`（那是不带 loader 时才有的外部信号）。
    expect(harness.manager.get().completion).toBe(0);
    harness.manager.release();
  });

  it('「本章已播完」：`timer == -1` 的末段播完 → setTimer(0) + pause()（Kotlin L485-488）', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: true });
    await harness.manager.play(chapter(['只有一段。']), null, 1, 1);
    await flush();
    harness.manager.setTimer(-1);

    harness.records[0]?.completion?.();
    await flush();

    expect(harness.manager.get().finished).toBe(true);
    expect(harness.manager.get().playing).toBe(false);
    expect(harness.manager.get().chapter).not.toBeNull();
    expect(harness.manager.get().buffering).toBeNull();
    expect(status(harness.manager)).toBe(tr('本章已播完'));
    harness.manager.release();
  });

  it('「可续听」：有章节、没在播；「空串」：什么都没开始过', async () => {
    resetTtsSessionCounter();
    const harness = build({ ack: true });
    expect(status(harness.manager)).toBe('');
    await harness.manager.play(chapter(['第一段。', '第二段。']), null, 1, 1);
    await flush();
    harness.manager.pause();
    expect(harness.manager.get().chapter).not.toBeNull();
    expect(harness.manager.get().finished).toBe(false);
    expect(status(harness.manager)).toBe(tr('可续听'));
    harness.manager.release();
  });
});

/* ══════════════════════ 两个 `buffering` 文案的唯一写入点 ══════════════════════ */

describe('`buffering` 的文案都只有固定几处写入点，且与 Kotlin 同字', () => {
  it('Kotlin: 「正在准备语音」两处（L277 起播前 / L487 备好的播放器还没 ready）、「正在加载下一章」一处（L676）；`pause()` 一并清空', () => {
    // `speak()` 与 `playClip()` 各写一次 —— 少一处就会在「第二段用预取文件起播」时把
    // 「正在准备语音」留在面板上（`playing` 已被置真，文案却不收敛）。
    expect(KT_TTS.split('buffering = "正在准备语音"').length - 1).toBe(2);
    expect(KT_TTS.split('buffering = "正在加载下一章"').length - 1).toBe(1);
    expect(KT_TTS).toContain('update { copy(playing = false, preparing = false, buffering = null) }');
  });
});
