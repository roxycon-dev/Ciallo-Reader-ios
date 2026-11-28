/**
 * ttsManagerClipPrefetch.test.ts —— 远程（Edge / Custom）**片段音频**预取
 * （`TtsManager.kt:282-302`、`L296-302`、`L397-409`）。
 *
 * 与 `ttsManagerChapterPrefetch.test.ts` 的分工：那里锁的是「章节数据」的 Promise 记忆，
 * 这里锁的是「当前这一段还在播时，把接下来要播的那一段的音频文件先合成好」，
 * 以及自动推进时**复用**它而不是再合成一次。四条不变量：
 *   ① 起播后 arm **一个** Promise，且当前段照常播放（播放器不被换掉）；
 *   ② 自动续段时命中预取产物 —— 同一段不会二次合成；
 *   ③ 手动 seek 后旧的预取作废，迟到的临时文件被删掉；
 *   ④ System 路保持平台原有路径，不参与片段预取。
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

/** 每次 `edge()` 都挂起，由测试逐条放行 —— 便于观察「同时在飞几条」。 */
function deferredNetwork() {
  const calls: { readonly text: string; readonly settle: (bytes: Uint8Array) => void }[] = [];
  const network = {
    edge(text: string): Promise<Uint8Array> {
      return new Promise<Uint8Array>((resolve) => {
        calls.push({ text, settle: resolve });
      });
    },
    async custom(): Promise<Uint8Array> {
      return new Uint8Array([4, 5, 6]);
    },
    async voices() {
      return [];
    },
  };
  return { network: network as unknown as NetworkSpeech, calls };
}

/** 两段都很短：每段自成一块，因此第二段的预取目标是**下一段**。 */
function twoParagraphs(): ListeningChapter {
  const texts = ['第一段。', '第二段。'];
  return {
    bookKey: 'b',
    chapterKey: 'c1',
    bookTitle: '书名',
    title: 'c1',
    paragraphs: texts.map((text, index) => ({ text, start: index, end: index + text.length })),
  };
}

function build(network: NetworkSpeech) {
  const files = memoryFiles();
  const players = createMockSpeechClipPlayerPort();
  const holder: { manager: TtsManager | null } = { manager: null };
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players,
    files,
    focus: { request: () => true, abandon: () => undefined },
    foreground: {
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
  return { manager, players, files };
}

describe('TtsManager 远程片段预取', () => {
  it('① 当前段照常播放的同时只 arm 一个 Promise；② 自动续段复用产物、不再合成', async () => {
    const { network, calls } = deferredNetwork();
    const { manager, players, files } = build(network);

    await manager.play(twoParagraphs(), null, 1, 1);
    // 先只有「当前段」这一条请求。
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.text).toBe('第一段。');

    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(players.players).toHaveLength(1));
    await vi.waitFor(() => expect(players.players[0]!.sources).toEqual(['/tmp/clip-1.mp3']));
    // ① arm 的是**下一段**，且当前播放器没有被换掉（仍在播第一段）。
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.text).toBe('第二段。');
    expect(players.players).toHaveLength(1);

    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    // 产物先落进缓存，此时不该有第三个请求，也不该抢先换播放器。
    await vi.waitFor(() => expect(files.paths.has('/tmp/clip-2.mp3')).toBe(true));
    expect(calls).toHaveLength(2);
    expect(players.players).toHaveLength(1);

    // ② 播完第一段 → 自动推进到第二段：直接命中预取产物，没有新的网络请求。
    players.players[0]!.complete();
    await vi.waitFor(() => expect(manager.get().paragraph).toBe(1));
    await vi.waitFor(() => expect(players.players).toHaveLength(2));
    expect(players.players[1]!.sources[0]).toBe('/tmp/clip-2.mp3');
    expect(calls).toHaveLength(2);
    expect(manager.get().error).toBeNull();
  });

  it('③ 手动 seek 作废旧预取，迟到的临时文件被删除且不报错', async () => {
    const { network, calls } = deferredNetwork();
    const { manager, players, files } = build(network);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(players.players[0]!.sources).toEqual(['/tmp/clip-1.mp3']));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.text).toBe('第二段。');
    // 此刻只有「第一段」的产物在缓存/磁盘上；预取的临时文件还没落盘。
    expect([...files.paths.keys()]).toEqual(['/tmp/clip-1.mp3']);

    // 手动 seek：`cancelSpeech()` → 预取作废（在飞的 Promise 靠代次丢弃）。
    manager.seek(0);
    await vi.waitFor(() => expect(players.players[0]!.released).toHaveLength(1));
    // 第一段已缓存，seek 回去直接命中，不会再合成一次；随后会重新 arm 一次预取。
    await vi.waitFor(() => expect(players.players[1]!.sources).toEqual(['/tmp/clip-1.mp3']));
    await vi.waitFor(() => expect(calls).toHaveLength(3));

    // 迟到的那一份（seek 之前 arm 的）必须被删掉，而不是留在磁盘上。
    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(files.paths.has('/tmp/clip-2.mp3')).toBe(false));

    // 重新 arm 的那一份照常入缓存，证明失效只作用于旧 Promise。
    calls[2]!.settle(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(files.paths.has('/tmp/clip-3.mp3')).toBe(true));
    expect([...files.paths.keys()].sort()).toEqual(['/tmp/clip-1.mp3', '/tmp/clip-3.mp3']);
    expect(manager.get().error).toBeNull();
  });

  it('④ System 路保持平台原有路径：不起片段预取', async () => {
    const { network, calls } = deferredNetwork();
    const { manager, players } = build(network);
    manager.selectSource(SpeechSource.System);
    expect(manager.source).toBe(SpeechSource.System);
    await manager.play(twoParagraphs(), null, 1, 1);
    // System 路不触网，也就不可能有任何预取请求。
    await vi.waitFor(() => expect(manager.get().engineReady || manager.get().error !== null).toBe(true));
    expect(calls).toHaveLength(0);
    expect(players.players).toHaveLength(0);
  });
});
