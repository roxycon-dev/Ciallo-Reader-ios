/**
 * ttsManagerChapterPrefetch.test.ts —— `TtsManager` 的**章节数据**预取（`TtsManager.kt:304-330`、`L677-695`）。
 *
 * 本批只做「记忆 loader 的 Promise」，不做片段音频预取。三条不变量：
 *   ① 自动续章复用同一个 Promise —— loader 只被调用一次；
 *   ② 预取阶段的 reject 被吸收 —— 真正续章之前不出现 error；
 *   ③ 预取作用域含 loader + 播放代次 —— `cancelSpeech()` 之后不再复用旧结果。
 */
import { describe, expect, it, vi } from 'vitest';

import { TtsManager } from '@core/data/ttsManager';
import type { ListeningChapter } from '@core/data/listeningChapter';
import type { NetworkSpeech } from '@core/data/networkSpeech';
import { SpeechSource } from '@core/data/networkSpeech';
import { createMockSpeechClipPlayerPort } from '@platform/web-mock/speechClipPlayer';
import type { TtsEngine } from '@platform/interfaces';

function memoryPrefs() {
  const values = new Map<string, string | number | boolean>();
  return {
    values,
    getString: (key: string, fallback: string) => (typeof values.get(key) === 'string' ? (values.get(key) as string) : fallback),
    getInt: (key: string, fallback: number) => (typeof values.get(key) === 'number' ? (values.get(key) as number) : fallback),
    getBoolean: (key: string, fallback: boolean) => (typeof values.get(key) === 'boolean' ? (values.get(key) as boolean) : fallback),
    putString: (key: string, value: string) => void values.set(key, value),
    putInt: (key: string, value: number) => void values.set(key, value),
    putBoolean: (key: string, value: boolean) => void values.set(key, value),
    remove: (key: string) => void values.delete(key),
  };
}

function memoryFiles() {
  const paths = new Map<string, Uint8Array>();
  let counter = 0;
  return {
    paths,
    async createTemp(suffix: string): Promise<string> {
      counter += 1;
      return `/tmp/clip-${String(counter)}${suffix}`;
    },
    async write(path: string, bytes: Uint8Array): Promise<void> {
      paths.set(path, bytes);
    },
    async delete(path: string): Promise<void> {
      paths.delete(path);
    },
    async length(path: string): Promise<number> {
      return paths.get(path)?.length ?? 0;
    },
  };
}

function fakeEngine(): TtsEngine {
  return {
    async speak() {
      // Edge 路不碰引擎
    },
    async stop() {
      // no-op
    },
    async pause() {
      // no-op
    },
    async resume() {
      // no-op
    },
    async getVoices() {
      return [];
    },
  };
}

/** 只有一段正文的章节：第 0 段就是末段，`chunkEnd` 覆盖整段。 */
function singleParagraph(bookKey: string, chapterKey: string): ListeningChapter {
  const text = '正文';
  return {
    bookKey,
    chapterKey,
    bookTitle: '书名',
    title: chapterKey,
    paragraphs: [{ text, start: 0, end: text.length }],
  };
}

function build(players: ReturnType<typeof createMockSpeechClipPlayerPort>): TtsManager {
  const holder: { manager: TtsManager | null } = { manager: null };
  const network = {
    async edge() {
      return new Uint8Array([1, 2, 3]);
    },
    async custom() {
      return new Uint8Array([4, 5, 6]);
    },
    async voices() {
      return [];
    },
  } as unknown as NetworkSpeech;
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players,
    files: memoryFiles(),
    focus: { request: () => true, abandon: () => undefined },
    foreground: {
      // Android 的前台服务是另一个组件：`startForegroundService` 之后才回调 `serviceStarted`。
      start: (session: number): void => {
        queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: { setPlaying: () => undefined, setMetadata: () => undefined, setHandlers: () => undefined },
    scheduler: { post: () => ({ delayMs: 0 }), cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  manager.selectSource(SpeechSource.Edge);
  return manager;
}

/** 起播到「末段最后一块正在播」的状态，返回当前播放器。 */
async function playToEnd(
  players: ReturnType<typeof createMockSpeechClipPlayerPort>,
  manager: TtsManager,
  chapter: ListeningChapter,
  loader: (chapter: ListeningChapter) => Promise<ListeningChapter | null>,
): Promise<void> {
  await manager.play(chapter, null, 1, 1, loader);
  await vi.waitFor(() => expect(players.players.length).toBe(1));
  await vi.waitFor(() => expect(manager.get().playing).toBe(true));
}

describe('TtsManager 章节数据预取', () => {
  it('① 自动续章复用同一个 Promise：每个源章节的 loader 只调用一次', async () => {
    const players = createMockSpeechClipPlayerPort();
    const manager = build(players);
    const next = singleParagraph('b', 'c2');
    const loader = vi.fn(async (_source: ListeningChapter): Promise<ListeningChapter | null> => next);
    const callsFor = (chapterKey: string): number => loader.mock.calls.filter(([source]) => source.chapterKey === chapterKey).length;
    await playToEnd(players, manager, singleParagraph('b', 'c1'), loader);
    // 预取在 `playClip` 起播后触发（末段 + 最后一块），此时已经调用过一次 loader。
    await vi.waitFor(() => expect(callsFor('c1')).toBe(1));
    players.players[0]!.complete();
    await vi.waitFor(() => expect(manager.get().chapter?.chapterKey).toBe('c2'));
    // 自动续章吃的是同一个 Promise：c1 不会被再拉一遍（c2 起播后的预取是另一回事）。
    expect(callsFor('c1')).toBe(1);
  });

  it('② 预取阶段的 reject 被吸收；取消后不再复用陈旧结果', async () => {
    const players = createMockSpeechClipPlayerPort();
    const manager = build(players);
    const chapter = singleParagraph('b', 'c1');
    const loader = vi.fn(
      async (_source: ListeningChapter): Promise<ListeningChapter | null> => {
        throw new Error('network down');
      },
    );
    await playToEnd(players, manager, chapter, loader);
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    // 预取失败不得冒泡成 error —— 此时还没有真正自动续章。
    expect(manager.get().error).toBeNull();

    // 重新起播（`play` → `cancelSpeech`）：上一份记忆作废。
    await manager.play(chapter, null, 1, 1, loader);
    await vi.waitFor(() => expect(players.players.length).toBe(2));
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
    expect(manager.get().error).toBeNull();

    // 真正自动续章时才报「下一章加载失败」。
    players.players[1]!.complete();
    await vi.waitFor(() => expect(manager.get().error).toBe('下一章加载失败'));
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
