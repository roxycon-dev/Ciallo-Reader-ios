/**
 * ttsManagerNextPlayer.test.ts —— 下一段播放器预准备（Kotlin `TtsManager.kt:430-466` /
 * `L498-523` 的 `nextMedia` / `prepareNextPlayer` / `closeNextMedia`）。
 *
 * 本批只锁「iOS/Web 端口能做到的那一半」，不承诺近无缝：
 *   · 只有 `players.supportsPreloading === true` 时才开**第二个独立播放器**；
 *   · 自动续段时**一次消费**已就绪的那个 —— 不再 `create()`、也不再 `setDataSource()`；
 *   · 预取还没就绪 / 已失败时走既有回退路径；
 *   · seek / 暂停 / 释放都会释放它，迟到的 `setDataSource` reject 不许波及新片段；
 *   · 没有该可选能力的端口（含全部既有 TTS 适配器）行为逐字不变。
 *
 * 假播放器**刻意不用** `platform/web-mock/speechClipPlayer`：那里的 `setDataSource`
 * 永远立刻 resolve，测不到「准备未就绪」与「release 之后才 reject」这两条时序。
 */
import { describe, expect, it, vi } from 'vitest';

import { TtsManager } from '@core/data/ttsManager';
import type { ListeningChapter } from '@core/data/listeningChapter';
import type { NetworkSpeech } from '@core/data/networkSpeech';
import { SpeechSource } from '@core/data/networkSpeech';
import type { SpeechClipPlayer, SpeechClipPlayerPort, TtsEngine } from '@platform/interfaces';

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

/** 每次 `edge()` 都挂起，由测试逐条放行。 */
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

interface PlayerRecord {
  readonly sources: string[];
  started: number;
  released: number;
  completion: (() => void) | null;
  resolveOpen: ((millis: number) => void) | null;
  rejectOpen: ((error: Error) => void) | null;
}

/**
 * 可控播放器端口。
 *
 * `supports` 决定是否挂上可选的 `supportsPreloading`；`auto`（可运行中改动）决定
 * `setDataSource` 立刻 resolve 还是挂起等测试放行。
 */
function controllablePort(options: { supports: boolean; auto: boolean }) {
  const records: PlayerRecord[] = [];
  const state = { auto: options.auto };
  const port = {
    ...(options.supports ? { supportsPreloading: true } : {}),
    create(): SpeechClipPlayer {
      const record: PlayerRecord = {
        sources: [],
        started: 0,
        released: 0,
        completion: null,
        resolveOpen: null,
        rejectOpen: null,
      };
      const player: SpeechClipPlayer = {
        setDataSource(path: string): Promise<number> {
          record.sources.push(path);
          if (state.auto) return Promise.resolve(10_000);
          return new Promise<number>((resolve, reject) => {
            record.resolveOpen = resolve;
            record.rejectOpen = reject;
          });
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
        onCompletion(listener: () => void): void {
          record.completion = listener;
        },
        onError: () => undefined,
      };
      records.push(record);
      return player;
    },
  };
  return { port: port as SpeechClipPlayerPort & { supportsPreloading?: boolean }, records, state };
}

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

function build(network: NetworkSpeech, players: SpeechClipPlayerPort) {
  const holder: { manager: TtsManager | null } = { manager: null };
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players,
    files: memoryFiles(),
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
  return manager;
}

describe('TtsManager 下一段播放器预准备（可选 supportsPreloading）', () => {
  it('① 能力端口：预先 open 第二个播放器；自动续段一次消费、不重开文件', async () => {
    const { network, calls } = deferredNetwork();
    const { port, records } = controllablePort({ supports: true, auto: true });
    const manager = build(network, port);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(records[0]!.sources).toEqual(['/tmp/clip-1.mp3']));
    await vi.waitFor(() => expect(records[0]!.started).toBeGreaterThan(0));

    // 第二段合成回来后立刻被**另一个**播放器 open 好，但还没 start（不抢当前段）。
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(records).toHaveLength(2));
    expect(records[1]!.sources).toEqual(['/tmp/clip-2.mp3']);
    expect(records[1]!.started).toBe(0);

    // 自动续段：直接接管第二个播放器；`setDataSource` 不会再来一遍。
    const opensBefore = records.reduce((total, record) => total + record.sources.length, 0);
    records[0]!.completion?.();
    await vi.waitFor(() => expect(manager.get().paragraph).toBe(1));
    await vi.waitFor(() => expect(records[1]!.started).toBeGreaterThan(0));
    expect(records).toHaveLength(2);
    expect(records[1]!.sources).toEqual(['/tmp/clip-2.mp3']);
    expect(records.reduce((total, record) => total + record.sources.length, 0)).toBe(opensBefore);
    expect(calls).toHaveLength(2);
    expect(manager.get().error).toBeNull();
  });

  it('② 准备还在飞：自动续段走既有回退路径，不卡住也不报错', async () => {
    const { network, calls } = deferredNetwork();
    const { port, records, state } = controllablePort({ supports: true, auto: false });
    const manager = build(network, port);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(records).toHaveLength(1));
    records[0]!.resolveOpen?.(10_000);
    await vi.waitFor(() => expect(records[0]!.started).toBeGreaterThan(0));

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    // 第二个播放器已创建，但 open 一直悬着（未就绪）。
    await vi.waitFor(() => expect(records).toHaveLength(2));
    expect(records[1]!.sources).toEqual(['/tmp/clip-2.mp3']);
    expect(records[1]!.started).toBe(0);

    state.auto = true;
    records[0]!.completion?.();
    await vi.waitFor(() => expect(manager.get().paragraph).toBe(1));
    // 未就绪的那一个被释放；起播换成一个新播放器（既有路径）。
    await vi.waitFor(() => expect(records.length).toBeGreaterThanOrEqual(3));
    await vi.waitFor(() => expect(records[2]!.started).toBeGreaterThan(0));
    expect(records[1]!.released).toBeGreaterThanOrEqual(1);
    expect(records[2]!.sources).toEqual(['/tmp/clip-2.mp3']);
    expect(manager.get().error).toBeNull();
  });

  it('③ seek / 暂停都会还回第二个播放器；迟到的 reject 不波及新片段', async () => {
    const { network, calls } = deferredNetwork();
    const { port, records } = controllablePort({ supports: true, auto: true });
    const manager = build(network, port);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(records[0]!.started).toBeGreaterThan(0));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(records).toHaveLength(2));
    expect(records[1]!.started).toBe(0);

    // 手动 seek：旧的那一个被释放，随后按新位置重新准备一个。
    manager.seek(0);
    await vi.waitFor(() => expect(records[1]!.released).toBeGreaterThanOrEqual(1));
    await vi.waitFor(() => expect(records.length).toBeGreaterThanOrEqual(3));
    await vi.waitFor(() => expect(records[2]!.started).toBeGreaterThan(0));
    expect(manager.get().error).toBeNull();

    // 迟到的失败：只作用在自己身上（不 fail、不停新片段）。
    records[1]!.rejectOpen?.(new Error('late'));
    await vi.waitFor(() => expect(manager.get().playing).toBe(true));
    expect(records[2]!.released).toBe(0);
    expect(manager.get().error).toBeNull();

    // 暂停同样要还回已备好的下一段。
    await vi.waitFor(() => expect(records.length).toBeGreaterThanOrEqual(4));
    manager.pause();
    await vi.waitFor(() => expect(records[3]!.released).toBeGreaterThanOrEqual(1));
    expect(manager.get().playing).toBe(false);
    expect(manager.get().error).toBeNull();
  });

  it('⑤ 准备失败（reject）不污染播放：释放自己，自动续段退回既有路径', async () => {
    const { network, calls } = deferredNetwork();
    const { port, records, state } = controllablePort({ supports: true, auto: false });
    const manager = build(network, port);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(records).toHaveLength(1));
    records[0]!.resolveOpen?.(10_000);
    await vi.waitFor(() => expect(records[0]!.started).toBeGreaterThan(0));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(records).toHaveLength(2));

    // 第二播放器 open 失败：只作废它自己。
    records[1]!.rejectOpen?.(new Error('cannot open'));
    await vi.waitFor(() => expect(records[1]!.released).toBeGreaterThanOrEqual(1));
    expect(manager.get().playing).toBe(true);
    expect(manager.get().error).toBeNull();

    // 自动续段：走既有路径，重新建一个播放器把第二段播起来。
    state.auto = true;
    records[0]!.completion?.();
    await vi.waitFor(() => expect(manager.get().paragraph).toBe(1));
    await vi.waitFor(() => expect(records.length).toBeGreaterThanOrEqual(3));
    await vi.waitFor(() => expect(records[2]!.started).toBeGreaterThan(0));
    expect(records[2]!.sources).toEqual(['/tmp/clip-2.mp3']);
    expect(manager.get().error).toBeNull();
  });

  it('④ 没有 supportsPreloading 的端口：一个第二播放器都不建（行为不变）', async () => {
    const { network, calls } = deferredNetwork();
    const { port, records } = controllablePort({ supports: false, auto: true });
    const manager = build(network, port);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.settle(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(records[0]!.started).toBeGreaterThan(0));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.settle(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(manager.get().playing).toBe(true));
    // 第二段已进缓存，但始终只有当前这一个播放器 —— 没有预准备。
    expect(records).toHaveLength(1);

    // 自动续段：照旧现场新建并 open 一次。
    records[0]!.completion?.();
    await vi.waitFor(() => expect(manager.get().paragraph).toBe(1));
    await vi.waitFor(() => expect(records).toHaveLength(2));
    expect(records[1]!.sources).toEqual(['/tmp/clip-2.mp3']);
    expect(records[1]!.started).toBeGreaterThan(0);
    expect(manager.get().error).toBeNull();
  });
});
