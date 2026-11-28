/**
 * speechNativeClipPlayer.test.ts —— 原生朗读播放器（`platform/ios-native/speechClipPlayer.ts`）
 * 的生命周期契约。
 *
 * 回归的 bug（本文件就是它的防线）：
 *   `create()` 只做了「异步去拿插件」，返回的那个 `setDataSource` 却**只看当时有没有插件**。
 *   而 `TtsManager.playClip()`（`src/core/data/ttsManager.ts:878,887`）是
 *   `create()` 的下一行就 `await player.setDataSource(path)` —— 插件（`await import`）
 *   根本还没到，于是第一个片段必被误判成 `plugin not bound`，
 *   每次起播都 `fail('无法播放语音音频')`。真机表现就是「听书永远起不了播」。
 *
 * 另外三条同样是「不挂住 / 不重复释放」的硬要求（与 web 端口逐条对齐）：
 *   · `release()` 幂等：`TtsManager` 会在 `closeMedia()` / `cancelSpeech()` / 替换播放器等多条
 *     路径上重复调用，同一句柄只允许真正 release 一次；
 *   · `release()` 必须当场结算未决的 `open()`：`playClip()` 只 `await` 一次，挂住就再没有
 *     下一条状态（停止 / 换段会永久卡住）；
 *   · 释放之后 `setDataSource` / `start` 明确 reject，绝不重新打开文件。
 *
 * 全程替身：假 Capacitor 插件（`vi.mock`）+ 假计时器（只在播放头轮询那一条启用），
 * 无原生、无音频解码、无网络。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const open = vi.fn(async (_options: { path: string }) => ({ duration: 4_200 }));
const position = vi.fn(async () => ({ position: 0 }));
const duration = vi.fn(async () => ({ duration: 4_200 }));
const play = vi.fn(async () => undefined);
const pause = vi.fn(async () => undefined);
const seek = vi.fn(async (_options: { ms: number }) => undefined);
const release = vi.fn(async () => undefined);

vi.mock('@capacitor/core', () => ({
  registerPlugin: vi.fn((name: string) => {
    if (name !== 'ReaderSpeechPlayer') throw new Error(`unexpected plugin name: ${name}`);
    return {
      open,
      position,
      duration,
      play,
      pause,
      seek,
      release,
      addListener: () => ({ remove: async () => undefined }),
    };
  }),
}));

import {
  SPEECH_PLAYER_PLUGIN_MISSING,
  SPEECH_PLAYER_RELEASED,
  SPEECH_POSITION_POLL_MS,
  createNativeSpeechClipPlayerPort,
} from '@platform/ios-native/speechClipPlayer';

beforeEach(() => {
  open.mockClear();
  position.mockClear();
  position.mockResolvedValue({ position: 0 });
  duration.mockClear();
  play.mockClear();
  pause.mockClear();
  seek.mockClear();
  release.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('原生朗读播放器：create() 之后立刻 setDataSource 必须可用', () => {
  it('不 await 任何东西，紧跟 create() 的 setDataSource 也能打开片段', async () => {
    const player = createNativeSpeechClipPlayerPort().create();
    // 与 `TtsManager.playClip()` 完全同样的时序：create() 的下一行就 open。
    const opened = player.setDataSource('cache/reader-speech/clip-1.mp3');

    await expect(opened).resolves.toBe(4_200);
    expect(open).toHaveBeenCalledExactlyOnceWith({ path: 'cache/reader-speech/clip-1.mp3' });
    expect(player.duration()).toBe(4_200);
    expect(player.currentPosition()).toBe(0);
    player.release();
  });

  it('start() 同样等插件就绪，随后把播放头轮询起来（暂停即停表）', async () => {
    vi.useFakeTimers();
    const player = createNativeSpeechClipPlayerPort().create();
    await player.setDataSource('cache/reader-speech/clip-2.mp3');
    await expect(player.start()).resolves.toBeUndefined();
    expect(play).toHaveBeenCalledTimes(1);

    position.mockResolvedValue({ position: 1_500 });
    await vi.advanceTimersByTimeAsync(SPEECH_POSITION_POLL_MS);
    // `currentPosition()` 是同步签名，只能读缓存；轮询负责把它刷新到最新。
    expect(position).toHaveBeenCalled();
    expect(player.currentPosition()).toBe(1_500);

    // pause() 停表：之后再推进时间也不该继续问插件。
    player.pause();
    const callsAfterPause = position.mock.calls.length;
    await vi.advanceTimersByTimeAsync(SPEECH_POSITION_POLL_MS * 3);
    expect(position.mock.calls.length).toBeLessThanOrEqual(callsAfterPause + 1);
    player.release();
  });

  it('seekTo 先写播放头再交给插件（同步签名不能被 await 拖住）', async () => {
    const player = createNativeSpeechClipPlayerPort().create();
    await player.setDataSource('cache/reader-speech/clip-3.mp3');
    // 端口签名要求两参（`SpeechClipPlayer.seekTo(ms, mode)`）：Android 侧就是
    // `seekTo(ms, SEEK_CLOSEST)`，原生实现忽略 mode，语义按 'closest' 传。
    player.seekTo(900, 'closest');
    expect(player.currentPosition()).toBe(900);
    await vi.waitFor(() => expect(seek).toHaveBeenCalledWith({ ms: 900 }));
    player.release();
  });
});

describe('原生朗读播放器：释放恰好一次，未决 open 当场结算', () => {
  it('release() 幂等：重复调用只真正释放一次', async () => {
    const player = createNativeSpeechClipPlayerPort().create();
    await player.setDataSource('cache/reader-speech/clip-4.mp3');

    player.release();
    player.release();
    player.release();
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  it('open 还悬着就 release：当场 resolve(0)，绝不挂住调用方', async () => {
    /** 由 `open` 的实现自己发信号：确定性地等到「这一次 open 已经发出且未结算」。 */
    const opened = { notify: (): void => undefined };
    /**
     * 同一个坑：闭包里赋的值在闭包外不被 TS 的收窄跟踪（`let x: Fn | null = null` 在外面
     * 仍是 `null`，可选调用就退化成 `never`）。用持有者对象承接，类型保持为函数。
     */
    const lateOpen = { settle: (_value: { duration: number }): void => undefined };
    const openIssued = new Promise<void>((resolve) => {
      opened.notify = resolve;
    });
    open.mockImplementationOnce(
      () =>
        new Promise<{ duration: number }>((resolve) => {
          lateOpen.settle = resolve;
          opened.notify();
        }),
    );

    const player = createNativeSpeechClipPlayerPort().create();
    const pending = player.setDataSource('cache/reader-speech/clip-5.mp3');
    await openIssued;

    player.release();
    // 结算的是 0（不是 reject）：用户按停止不该变成一条播放失败文案。
    // 真挂住时这里会等到套件超时 —— 那正是要防的失败形态。
    await expect(pending).resolves.toBe(0);

    // 迟到的原生 open 回来时已经释放：不许改状态、不许重复释放。
    lateOpen.settle({ duration: 9_999 });
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(player.duration()).toBe(0);
  });

  it('释放之后 setDataSource / start 都明确 reject（不重新打开文件）', async () => {
    const player = createNativeSpeechClipPlayerPort().create();
    await player.setDataSource('cache/reader-speech/clip-6.mp3');
    player.release();

    await expect(player.setDataSource('cache/reader-speech/clip-6.mp3')).rejects.toThrow(SPEECH_PLAYER_RELEASED);
    await expect(player.start()).rejects.toThrow(SPEECH_PLAYER_RELEASED);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('插件不可用时如实报固定文案（不静默挂住、也不冒泡 vitest 的 mock 错误）', async () => {
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({}));
    const mod = await import('@platform/ios-native/speechClipPlayer');
    const player = mod.createNativeSpeechClipPlayerPort().create();
    await expect(player.setDataSource('cache/reader-speech/clip-7.mp3')).rejects.toThrow(
      SPEECH_PLAYER_PLUGIN_MISSING,
    );
    player.release();
    vi.doUnmock('@capacitor/core');
    vi.resetModules();
  });
});
