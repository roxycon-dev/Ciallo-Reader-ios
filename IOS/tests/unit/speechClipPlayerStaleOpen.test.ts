/**
 * speechClipPlayerStaleOpen.test.ts —— 原生朗读播放器：**迟到的 `open` 只结算自己**。
 *
 * 回归的 bug（本文件就是它的防线）：
 *   `setDataSource()` 换片段时会把上一份未决的 `open` 当场 `settle(0)`，但那只结算了
 *   **调用方的 Promise** —— 原生 `plugin.open()` 并没有被取消。原生只有一个播放槽，
 *   上一份完全可能比新的一份**晚**回来，而旧实现不看归属就直接写
 *   `state.duration = …; state.position = 0`：
 *     · `duration()` 被旧片段的时长覆盖 → `playClip()` 的 `seekFromEnd` 与
 *       `seekWithinChapter()` 的边界都按错的时长算；
 *     · `currentPosition()` 被清回 0 → `pause()` 记下的 `resumeTime`、±15 秒跳转全错。
 *
 * Kotlin 权威（`androidReference()` 真读原文）：`data/TtsManager.kt` 的
 * `playClip(clip, file)` / `makePlayer(clip, file)` —— Kotlin 每次起播都**新建**
 * `MediaPlayer`、旧句柄当场 `release()`，所以「旧 open 改写新播放器状态」这种形态在
 * Android 上不存在；本端口只有一个播放槽，必须自己补代次判定（与
 * `platform/web/speechClipPlayer.ts` 的 `alive()` 同义）。
 *
 * 同族的两条生命周期约束（与 `speechNativeClipPlayer.test.ts` 互补）：
 *   · 交给插件的是**文件路径**（Kotlin `player.setDataSource(file.path)`）—— 字节落盘在
 *     `TtsManager`，播放器不自己读字节；
 *   · 一个播放器**恰好** `release()` 一次（Kotlin `MediaPlayer.release()` 重复调用会抛）。
 */
import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const open = vi.fn(async (_options: { path: string }) => ({ duration: 4_200 }));
const position = vi.fn(async () => ({ position: 0 }));
const play = vi.fn(async () => undefined);
const pause = vi.fn(async () => undefined);
const seek = vi.fn(async (_options: { ms: number }) => undefined);
const release = vi.fn(async () => undefined);

vi.mock('@capacitor/core', () => ({
  // 刻意用普通函数而不是 `vi.fn`：模块工厂在 `vi.restoreAllMocks()` 之后仍要能用。
  registerPlugin: (name: string) => {
    if (name !== 'ReaderSpeechPlayer') throw new Error(`unexpected plugin name: ${name}`);
    return {
      open,
      position,
      duration: async () => ({ duration: 4_200 }),
      play,
      pause,
      seek,
      release,
      addListener: () => ({ remove: async () => undefined }),
    };
  },
}));

import { createNativeSpeechClipPlayerPort } from '@platform/ios-native/speechClipPlayer';

/** 一次可手动结算 / 失败的 `plugin.open()`（用来制造「旧的比新的晚回来」）。 */
interface DeferredOpen {
  readonly promise: Promise<{ duration: number }>;
  readonly resolve: (value: { duration: number }) => void;
  readonly fail: (error: Error) => void;
}

function deferredOpen(): DeferredOpen {
  let settle: (value: { duration: number }) => void = () => undefined;
  let rejectOpen: (error: Error) => void = () => undefined;
  const promise = new Promise<{ duration: number }>((resolve, reject) => {
    settle = resolve;
    rejectOpen = reject;
  });
  return {
    promise,
    resolve: (value) => {
      settle(value);
    },
    fail: (error) => {
      rejectOpen(error);
    },
  };
}

async function flush(rounds = 30): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

beforeEach(() => {
  open.mockReset();
  open.mockImplementation(async (_options: { path: string }) => ({ duration: 4_200 }));
  position.mockReset();
  position.mockResolvedValue({ position: 0 });
  play.mockClear();
  pause.mockClear();
  seek.mockClear();
  release.mockReset();
  release.mockResolvedValue(undefined);
});

describe('迟到的 open 只结算自己：不改写当前片段的 duration / position', () => {
  it('旧片段晚回来不会把新片段的时长盖成旧值，也不把播放头清回 0', async () => {
    const stale = deferredOpen();
    const current = deferredOpen();
    open.mockImplementationOnce(() => stale.promise).mockImplementationOnce(() => current.promise);

    const player = createNativeSpeechClipPlayerPort().create();
    const first = player.setDataSource('cache/reader-speech/clip-a.mp3');
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith({ path: 'cache/reader-speech/clip-a.mp3' });

    // 换片段：上一份「不可能完成」，当场结算 0（`playClip()` 只 await 一次）。
    const second = player.setDataSource('cache/reader-speech/clip-b.mp3');
    await flush();
    expect(open).toHaveBeenCalledTimes(2);
    await expect(first).resolves.toBe(0);

    current.resolve({ duration: 2_000 });
    await expect(second).resolves.toBe(2_000);
    expect(player.duration()).toBe(2_000);

    // 播放头走到 1.2 秒（原生 `position()` 是异步的，这里让它如汇报当前位置）。
    player.seekTo(1_200, 'closest');
    position.mockResolvedValue({ position: 1_200 });
    await flush();
    expect(player.currentPosition()).toBe(1_200);

    // 旧 open 这时才回来：无人认领 → 只结算自己，状态一个字段都不许动。
    stale.resolve({ duration: 9_999 });
    await flush();
    expect(player.duration()).toBe(2_000);
    expect(player.currentPosition()).toBe(1_200);
    await vi.waitFor(() => expect(seek).toHaveBeenLastCalledWith({ ms: 1_200 }));

    player.release();
  });

  it('旧 open 迟到失败既不会把新片段判死，也不会冒泡成未处理拒绝', async () => {
    const stale = deferredOpen();
    const current = deferredOpen();
    open.mockImplementationOnce(() => stale.promise).mockImplementationOnce(() => current.promise);

    const player = createNativeSpeechClipPlayerPort().create();
    const first = player.setDataSource('cache/reader-speech/clip-c.mp3');
    await flush();
    const second = player.setDataSource('cache/reader-speech/clip-d.mp3');
    await flush();
    await expect(first).resolves.toBe(0);

    stale.fail(new Error('stale decode failed'));
    await flush();
    expect(player.duration()).toBe(0);

    current.resolve({ duration: 1_500 });
    await expect(second).resolves.toBe(1_500);
    expect(player.duration()).toBe(1_500);
    player.release();
  });
});

describe('文件路径交给原生播放器；每个播放器恰好释放一次', () => {
  it('Kotlin 用 `player.setDataSource(file.path)`（字节落盘在 TtsManager，播放器不读字节）', () => {
    const kotlin = readFileSync(androidReference('app/src/main/java/com/example/data/TtsManager.kt'), 'utf8');
    expect(kotlin).toContain('val file = File.createTempFile("clip-", ".wav", audioFolder)');
    expect(kotlin).toContain('val output = File.createTempFile("clip-", ".mp3", audioFolder)');
    expect(kotlin).toContain('player.setDataSource(file.path)');
    // 释放只有各句柄自己那一处（`closeMedia` / `closeNextMedia`）。
    expect(kotlin).toContain('player?.release()');
    expect(kotlin).toContain('next.player.release()');
  });

  it('插件拿到的是逻辑路径；`release()` 每个播放器恰好一次', async () => {
    const port = createNativeSpeechClipPlayerPort();
    /**
     * 原生只有一个播放槽（`ReaderSpeechPlayer` 是单例插件），所以端口**如实不声明**
     * `supportsPreloading` —— 缺省 = 不支持（`platform/interfaces.ts` 的契约）。
     * `TtsManager.prepareNextPlayer()` 因此不会在 iOS 上多建第二个播放器。
     */
    expect(port.supportsPreloading).toBeUndefined();

    const first = port.create();
    await first.setDataSource('cache/reader-speech/clip-e.mp3');
    const second = port.create();
    await second.setDataSource('cache/reader-speech/clip-f.mp3');

    expect(open).toHaveBeenNthCalledWith(1, { path: 'cache/reader-speech/clip-e.mp3' });
    expect(open).toHaveBeenNthCalledWith(2, { path: 'cache/reader-speech/clip-f.mp3' });

    first.release();
    first.release();
    second.release();
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(2));
  });
});
