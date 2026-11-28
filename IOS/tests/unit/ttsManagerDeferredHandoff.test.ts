/**
 * ttsManagerDeferredHandoff.test.ts —— 「下一段正在预取，前台正好推进到它」这条交接路径
 * （Kotlin `TtsManager.kt:278-279` 的 `buffering` + 让位、`L397-417` 的
 * `completeBuild` / `failBuild`、`L482` / `L573` / `L769` 的 `buffering = null`）。
 *
 * 锁的是那条 P0：`speak()` 发现同一段正在预取时**不重复发请求**，只置
 * `wantedDeferred` + `buffering = '正在准备语音'`，起播交给预取。于是预取的那一个
 * Promise 就成了这段音频唯一的出口 —— 它 reject / 超时 / 交出无效音频（0 字节）时，
 * 若仍按「预取失败一律吞掉」处理，就会留下 `playing = true` 且永久
 * `'正在准备语音'` 的死状态。
 *
 * 七条不变量：
 *   ① 交接成功：产物到达即起播，`buffering` 收敛，无残留错误；
 *   ② 交接失败（reject）：与**现场合成**完全相同的失败语义（`playing=false` + 文案）；
 *   ③ 交接失败（无效字节）：`朗读请求失败`，临时文件已删；
 *   ④ 交接失败（超时）：`在线语音连接超时`；
 *   ⑤ 后台推测性预取失败保持静默，且之后真正播到那一段时会重新合成；
 *   ⑥ 迟到的失败（seek 之后）不许覆盖新片段，`buffering` 由暂停收敛；
 *   ⑦ 交接中暂停：`buffering` 立刻清空，随后的 reject 也不再冒错误。
 */
import { describe, expect, it, vi } from 'vitest';

import { TimeoutError, TtsManager } from '@core/data/ttsManager';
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

interface EdgeCall {
  readonly text: string;
  resolve(bytes: Uint8Array): void;
  reject(error: unknown): void;
}

/** 每次 `edge()` 都挂起：由测试决定它是成功、失败还是超时。 */
function deferredNetwork() {
  const calls: EdgeCall[] = [];
  const network = {
    edge(text: string): Promise<Uint8Array> {
      return new Promise<Uint8Array>((resolve, reject) => {
        calls.push({ text, resolve, reject });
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

/** 两段都很短：每段自成一块，因此「下一段」就是下一个 paragraph。 */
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

/**
 * 走到「交接中」这一步：第一段播起来 → 预取第二段（在飞）→ 第一段播完自动推进。
 *
 * `advance()` 不 `cancelSpeech()`，所以推进到第二段时那一个预取**仍然有效**，
 * `speak()` 于是让位（`wantedDeferred` + `buffering = '正在准备语音'`）。
 */
async function intoDeferredHandoff() {
  const { network, calls } = deferredNetwork();
  const { manager, players, files } = build(network);

  await manager.play(twoParagraphs(), null, 1, 1);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  calls[0]!.resolve(new Uint8Array([1, 2, 3]));
  await vi.waitFor(() => expect(players.players[0]?.sources).toEqual(['/tmp/clip-1.mp3']));
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]!.text).toBe('第二段。');

  // 第一段播完 → advance() 落到第二段：正好就是预取的那一段。
  players.players[0]!.complete();
  await vi.waitFor(() => expect(manager.get().paragraph).toBe(1));
  await vi.waitFor(() => expect(manager.get().buffering).toBe('正在准备语音'));
  expect(manager.get().playing).toBe(true);
  // 让位期间**没有**第二个请求（预取那一个就是唯一出口）。
  expect(calls).toHaveLength(2);
  // 交接还没完成：仍然只有第一段那一个播放器。
  expect(players.players).toHaveLength(1);
  return { manager, players, files, calls };
}

describe('TtsManager 预取交接（下一段在飞时前台推进到它）', () => {
  it('① 交接成功：产物到达即起播，buffering 收敛、没有残留错误', async () => {
    const { manager, players, calls } = await intoDeferredHandoff();

    calls[1]!.resolve(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(players.players).toHaveLength(2));
    await vi.waitFor(() => expect(players.players[1]!.started.length).toBeGreaterThan(0));

    expect(players.players[1]!.sources).toEqual(['/tmp/clip-2.mp3']);
    // 交接产物直接起播，不再二次合成。
    expect(calls).toHaveLength(2);
    expect(manager.get().paragraph).toBe(1);
    expect(manager.get().playing).toBe(true);
    // 真正起播即清空 `buffering`，否则面板会一直显示「正在准备语音」。
    expect(manager.get().buffering).toBeNull();
    expect(manager.get().error).toBeNull();
  });

  it('② 交接中 reject：给出与现场合成相同的失败语义，且之后仍能重新合成', async () => {
    const { manager, players, calls } = await intoDeferredHandoff();

    calls[1]!.reject(new Error('socket closed'));
    await vi.waitFor(() => expect(manager.get().error).toBe('Edge 语音连接失败'));

    // 与 `speak()` 的 catch 分支同一条文案 + 同一个收敛动作（`fail()` → `pause()`）。
    expect(manager.get().playing).toBe(false);
    expect(manager.get().buffering).toBeNull();
    expect(players.players).toHaveLength(1);

    // 失败的那一份已被撤销：重新起播必须**自己合成**，不会被一个死预取永远让位。
    await manager.play(twoParagraphs(), 1, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.text).toBe('第二段。');
    expect(manager.get().error).toBeNull();
    // 现场合成期间照常显示「正在准备语音」（Kotlin L277），真正起播后才清空。
    expect(manager.get().buffering).toBe('正在准备语音');
    expect(players.players).toHaveLength(1);

    calls[2]!.resolve(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(players.players[1]?.sources).toEqual(['/tmp/clip-2.mp3']));
    await vi.waitFor(() => expect(manager.get().buffering).toBeNull());
    expect(manager.get().playing).toBe(true);
  });

  it('③ 交接中交出无效音频（0 字节）：朗读请求失败，临时文件已删', async () => {
    const { manager, files, calls } = await intoDeferredHandoff();

    calls[1]!.resolve(new Uint8Array(0));
    await vi.waitFor(() => expect(manager.get().error).toBe('朗读请求失败'));

    expect(manager.get().playing).toBe(false);
    expect(manager.get().buffering).toBeNull();
    // 无效产物既不进缓存也不留在磁盘上。
    expect(files.paths.has('/tmp/clip-2.mp3')).toBe(false);
    expect([...files.paths.keys()]).toEqual(['/tmp/clip-1.mp3']);
  });

  it('④ 交接中超时：在线语音连接超时（同一个 catch 分支，`withTimeout` 也以 TimeoutError reject）', async () => {
    const { manager, calls } = await intoDeferredHandoff();

    calls[1]!.reject(new TimeoutError());
    await vi.waitFor(() => expect(manager.get().error).toBe('在线语音连接超时'));

    expect(manager.get().playing).toBe(false);
    expect(manager.get().buffering).toBeNull();
  });

  it('⑤ 后台推测性预取失败保持静默；之后真正播到那一段时会重新合成', async () => {
    const { network, calls } = deferredNetwork();
    const { manager, players } = build(network);

    await manager.play(twoParagraphs(), null, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]!.resolve(new Uint8Array([1, 2, 3]));
    await vi.waitFor(() => expect(players.players[0]!.started.length).toBeGreaterThan(0));
    // 当前段还在播，第二段只是「后台推测」。
    await vi.waitFor(() => expect(calls).toHaveLength(2));

    calls[1]!.reject(new Error('speculative failure'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 推测性失败不冒泡：照常播第一段，没有错误、没有 buffering。
    expect(manager.get().playing).toBe(true);
    expect(manager.get().paragraph).toBe(0);
    expect(manager.get().error).toBeNull();
    expect(manager.get().buffering).toBeNull();

    // 播到第二段：失败的那份已撤销，于是现场合成（而不是让位给永远不会来的产物）。
    players.players[0]!.complete();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.text).toBe('第二段。');
    await vi.waitFor(() => expect(manager.get().buffering).toBe('正在准备语音'));

    calls[2]!.resolve(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(players.players[1]?.sources).toEqual(['/tmp/clip-2.mp3']));
    await vi.waitFor(() => expect(manager.get().buffering).toBeNull());
    expect(manager.get().playing).toBe(true);
    expect(manager.get().error).toBeNull();
  });

  it('⑥ 交接中 seek 走开：迟到的失败不覆盖新片段；暂停也会清空 buffering', async () => {
    const { manager, players, calls } = await intoDeferredHandoff();

    // 用户跳回第一段：`cancelSpeech()` 作废在飞的交接，随后现场合成第二段。
    manager.seek(1);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.text).toBe('第二段。');

    // 迟到的失败：身份已不符（不是当前那一份、段/偏移也变了）→ 保持静默。
    calls[1]!.reject(new Error('late failure'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.get().error).toBeNull();
    expect(manager.get().playing).toBe(true);
    expect(manager.get().paragraph).toBe(1);

    // 新的那一份照常起播并收敛 buffering。
    calls[2]!.resolve(new Uint8Array([7, 8, 9]));
    await vi.waitFor(() => expect(players.players[1]?.sources).toEqual(['/tmp/clip-2.mp3']));
    await vi.waitFor(() => expect(manager.get().buffering).toBeNull());

    // 暂停：`playing = false` 与 `buffering = null` 一步收敛（Kotlin L769）。
    manager.pause();
    expect(manager.get().playing).toBe(false);
    expect(manager.get().buffering).toBeNull();
    expect(manager.get().error).toBeNull();
  });

  it('⑦ 交接中暂停：buffering 立刻清空；之后那次 reject 不许再冒出一条错误', async () => {
    const { manager, players, calls } = await intoDeferredHandoff();

    // 暂停（Kotlin L769）—— `buffering` 与 `playing` 同步收敛，不等那个 Promise。
    manager.pause();
    expect(manager.get().playing).toBe(false);
    expect(manager.get().buffering).toBeNull();
    expect(manager.get().error).toBeNull();
    expect(players.players).toHaveLength(1);

    // 在飞的交接随 `cancelSpeech()` 一起作废：迟到的失败保持静默（不许把面板点亮成错误）。
    calls[1]!.reject(new Error('late failure after pause'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(manager.get().playing).toBe(false);
    expect(manager.get().buffering).toBeNull();
    expect(manager.get().error).toBeNull();
    expect(players.players).toHaveLength(1);

    // 再次起播：失败的那份已撤销，必须自己合成（不会被永久的让位卡死）。
    await manager.play(twoParagraphs(), 1, 1, 1);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]!.text).toBe('第二段。');
    expect(manager.get().error).toBeNull();
  });
});
