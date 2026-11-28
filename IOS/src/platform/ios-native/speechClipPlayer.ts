/**
 * 朗读合成音频的播放器 —— Capacitor 原生插件 `ReaderSpeechPlayer`。
 *
 * Kotlin 权威：`data/TtsManager.kt:322-353`（`playClip` / `makePlayer`）。
 * 原生实现用 `AVAudioPlayer`（`prepareToPlay()` 后 `duration` 精确、`seekTo` 能对齐帧，
 * 与 `MediaPlayer.seekTo(ms, SEEK_CLOSEST)` 最接近）。
 *
 * 插件契约（`ios/App/App/ReaderSpeechPlayer.swift` 由宿主实现）
 * ───────────────────────────────────────────────────────────
 *   open({ path })   → { duration }    （毫秒，等价 `setDataSource` + 预载完成）
 *   position()       → { position }    （毫秒，当前播放头）
 *   duration()       → { duration }
 *   play() / pause() / seek({ ms }) / release()
 * 事件：`completed`（播完）/ `failed`（解码或播放失败）
 *
 * ## 本端口必须守住的四条生命周期（与 `platform/web/speechClipPlayer.ts` 对齐）
 *
 * 1. **`create()` 之后立刻可用**：插件是 `await import('@capacitor/core')` 才拿到的，
 *    `TtsManager.playClip()` 却是 `create()` 下一行就 `await player.setDataSource(path)`。
 *    若 `setDataSource` 只看 `state.plugin`，第一个片段必然被误判成
 *    `plugin not bound` —— 于是每次起播都 `fail('无法播放语音音频')`。这里改成
 *    `await ready`：等到插件就绪（或就绪失败）再判。
 * 2. **一个播放器恰好释放一次**：`release()` 幂等（Kotlin `MediaPlayer.release()` 对同一句柄
 *    重复调用会抛）。第二次起一律 no-op，且不再碰插件。
 * 3. **未决的 `open` 必须在 `release()` 时当场结算**：`TtsManager.playClip()` 只
 *    `await` 一次，挂住就再也不会有下一条状态（停止 / 换段都会卡死在这一跳）。
 *    与 web 端口一致地 `resolve(0)`（不是 reject —— 用户按停止不该变成一条播放失败文案）。
 * 4. **释放之后明确拒绝**：`setDataSource` / `start` 必须 reject，绝不重新打开文件。
 * 5. **迟到的 `open` 只结算自己**：原生只有一个播放槽，被替换的旧 `open` 可能比新的晚回来；
 *    只有 `state.open === open` 的那一份才允许写 `duration` / `position`（见下方归属判定）。
 *
 *   `currentPosition()` 是**同步**签名（Kotlin `player.currentPosition` 也是同步属性），
 *   而插件的 `position()` 是异步的：因此播放期间用轻量轮询把播放头缓存下来，
 *   暂停 / 播完 / 释放时停表。少了这一步 `currentPosition()` 恒为 0，±15 秒跳转
 *   （`TtsManager.skipSeconds`）与 `pause()` 里记住的 `resumeTime` 全都对不上。
 */
import type { SpeechClipPlayer, SpeechClipPlayerPort } from '@platform/interfaces';
import { nonThenablePlugin } from './pluginProxy';

/** 插件缺失时的固定文案。 */
export const SPEECH_PLAYER_PLUGIN_MISSING = 'ReaderSpeechPlayer plugin not bound';

/** `release()` 之后不得再打开 / 起播（等价 Android 已 `release()` 的 `MediaPlayer`）。 */
export const SPEECH_PLAYER_RELEASED = '语音播放器已释放';

/** 播放头轮询间隔（毫秒）：只求 ±15 秒这种粒度，不必更密。 */
export const SPEECH_POSITION_POLL_MS = 400;

interface SpeechPlayerPlugin {
  open(options: { path: string }): Promise<{ duration: number }>;
  position(): Promise<{ position: number }>;
  duration(): Promise<{ duration: number }>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(options: { ms: number }): Promise<void>;
  release(): Promise<void>;
  addListener(
    eventName: 'completed' | 'failed',
    listener: (payload: never) => void,
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

async function loadPlugin(): Promise<SpeechPlayerPlugin> {
  // 取模块 / 取 `registerPlugin` / 注册插件，三步任一处失败都折成同一条固定文案：
  // 宿主的 mock 或裁剪版本上，命名导出缺失是在**属性访问**处才抛的，所以不能只包住 import。
  try {
    const mod = (await import('@capacitor/core')) as unknown as { registerPlugin?: <T>(name: string) => T };
    const register = mod.registerPlugin;
    if (!register) throw new Error(SPEECH_PLAYER_PLUGIN_MISSING);
    return nonThenablePlugin(register<SpeechPlayerPlugin>('ReaderSpeechPlayer'));
  } catch {
    throw new Error(SPEECH_PLAYER_PLUGIN_MISSING);
  }
}

function unboundPlayer(): SpeechClipPlayer {
  const reason = new Error(SPEECH_PLAYER_PLUGIN_MISSING);
  return {
    setDataSource: () => Promise.reject(reason),
    currentPosition: () => 0,
    duration: () => 0,
    start: () => Promise.reject(reason),
    pause: () => undefined,
    seekTo: () => undefined,
    release: () => undefined,
    onCompletion: () => undefined,
    onError: (listener) => {
      queueMicrotask(() => listener(reason));
    },
  };
}

/** 一次 `open` 的结算句柄（`TtsManager.playClip` 只 await 这一次）。 */
interface PendingOpen {
  readonly promise: Promise<number>;
  settle(duration: number): void;
  fail(error: Error): void;
}

function pendingOpen(): PendingOpen {
  let settled = false;
  let resolveOpen: (duration: number) => void = () => undefined;
  let rejectOpen: (error: Error) => void = () => undefined;
  const promise = new Promise<number>((resolve, reject) => {
    resolveOpen = resolve;
    rejectOpen = reject;
  });
  return {
    promise,
    settle(duration: number): void {
      if (settled) return;
      settled = true;
      resolveOpen(duration);
    },
    fail(error: Error): void {
      if (settled) return;
      settled = true;
      rejectOpen(error);
    },
  };
}

export function createNativeSpeechClipPlayerPort(): SpeechClipPlayerPort {
  return {
    create(): SpeechClipPlayer {
      const state: {
        plugin: SpeechPlayerPlugin | null;
        duration: number;
        position: number;
        completion: (() => void) | null;
        failure: ((error: Error) => void) | null;
        released: boolean;
        open: PendingOpen | null;
        poll: ReturnType<typeof setInterval> | null;
      } = {
        plugin: null,
        duration: 0,
        position: 0,
        completion: null,
        failure: null,
        released: false,
        open: null,
        poll: null,
      };

      /** 插件就绪（或就绪失败）之后才 resolve —— reason 非空表示拿不到插件。 */
      let readyError: Error | null = null;
      const ready = (async (): Promise<void> => {
        try {
          const plugin = await loadPlugin();
          if (state.released) {
            await plugin.release().catch(() => undefined);
            return;
          }
          state.plugin = plugin;
          await Promise.resolve(
            plugin.addListener('completed', () => {
              state.position = state.duration;
              stopPolling();
              state.completion?.();
            }),
          );
          await Promise.resolve(
            plugin.addListener('failed', () => {
              stopPolling();
              state.failure?.(new Error('无法播放语音音频'));
            }),
          );
        } catch (error) {
          readyError = error instanceof Error ? error : new Error(SPEECH_PLAYER_PLUGIN_MISSING);
          state.plugin = null;
          // 没有插件就是没有播放器：已经挂上的监听立刻收到失败（与旧行为一致）。
          queueMicrotask(() => state.failure?.(new Error(SPEECH_PLAYER_PLUGIN_MISSING)));
        }
      })();

      /** 播放头缓存：同步 API 读这里的值，异步 `position()` 负责刷新它。 */
      const refreshPosition = (): void => {
        const plugin = state.plugin;
        if (plugin === null || state.released) return;
        void plugin
          .position()
          .then((value) => {
            if (state.released) return;
            if (Number.isFinite(value.position)) state.position = Math.max(value.position, 0);
          })
          .catch(() => undefined);
      };

      const stopPolling = (): void => {
        if (state.poll !== null) {
          clearInterval(state.poll);
          state.poll = null;
        }
      };

      /** 起播期间保持播放头新鲜（`currentPosition()` 是同步签名，只能靠缓存）。 */
      const startPolling = (): void => {
        if (state.released || state.poll !== null) return;
        state.poll = setInterval(refreshPosition, SPEECH_POSITION_POLL_MS);
        const handle = state.poll as unknown as { unref?: () => void };
        // Node 宿主（探针 / 单测）下别让这个表把进程吊住。
        handle.unref?.();
      };

      const releasePlugin = (): void => {
        const plugin = state.plugin;
        state.plugin = null;
        if (plugin !== null) void plugin.release().catch(() => undefined);
      };

      return {
        async setDataSource(path: string): Promise<number> {
          if (state.released) throw new Error(SPEECH_PLAYER_RELEASED);
          // 等插件就绪：`create()` 的下一行就被 `TtsManager` 调用，这时插件通常还没到。
          await ready;
          if (state.released) throw new Error(SPEECH_PLAYER_RELEASED);
          if (readyError !== null) throw readyError;
          const plugin = state.plugin;
          if (plugin === null) throw new Error(SPEECH_PLAYER_PLUGIN_MISSING);

          // 换片段：上一份还在 open 就先结算掉（它已经不可能完成）。
          state.open?.settle(0);
          const open = pendingOpen();
          state.open = open;
          /**
           * ⚠️ 这里**不能** `await plugin.open(...)`：原生 open 可能永不返回（解码卡住、
           * 插件被系统回收），而 `release()` 只在 `state.open` 上结算。一旦先 await，
           * 函数体就停在那一行，`return open.promise` 永远执行不到 —— 调用方
           * （`TtsManager.playClip`）于是永久挂起，用户按停止也解不开。
           * 因此：立刻返回 `open.promise`，让插件的结果在后台把它结算掉。
           */
          void plugin
            .open({ path })
            .then((result) => {
              /**
               * ⚠️ 归属判定：只有**这一份** `open` 仍是当前的（`state.open === open`）才允许
               * 写 `duration` / `position`。原生只有一个播放槽，被替换 / 被释放的旧 `open`
               * 完全可能比新的一份**晚**回来；旧代码不看归属就直接写，迟到的那一份会把
               * 新片段的时长盖成旧值、把播放头清回 0 —— `currentPosition()` 于是与真实的
               * 解码位置脱节（`pause()` 记下的 `resumeTime`、±15 秒跳转全部对不上）。
               * 与 web 端口的 `alive()` 代次检查同义。
               */
              const current = state.open === open;
              if (current) state.open = null;
              // 已释放 / 已被新片段取代：这一份结果无人认领，只结算自己（幂等）。
              if (!current || state.released) {
                open.settle(0);
                return;
              }
              state.duration = Number.isFinite(result.duration) ? result.duration : 0;
              state.position = 0;
              open.settle(state.duration);
            })
            .catch((error: unknown) => {
              // 同上：迟到的失败不许改写当前片段的状态，也不许把别人的 `open` 判死。
              const current = state.open === open;
              if (current) state.open = null;
              if (!current || state.released) return;
              open.fail(error instanceof Error ? error : new Error(SPEECH_PLAYER_PLUGIN_MISSING));
            });
          return open.promise;
        },
        currentPosition(): number {
          return state.position;
        },
        duration(): number {
          return state.duration;
        },
        async start(): Promise<void> {
          if (state.released) throw new Error(SPEECH_PLAYER_RELEASED);
          await ready;
          if (state.released) throw new Error(SPEECH_PLAYER_RELEASED);
          if (readyError !== null) throw readyError;
          const plugin = state.plugin;
          if (plugin === null) throw new Error(SPEECH_PLAYER_PLUGIN_MISSING);
          await plugin.play();
          startPolling();
        },
        pause(): void {
          stopPolling();
          if (state.released) return;
          refreshPosition();
          const plugin = state.plugin;
          if (plugin === null) return;
          void plugin.pause().catch(() => undefined);
        },
        seekTo(ms: number): void {
          if (state.released) return;
          state.position = Math.max(ms, 0);
          const plugin = state.plugin;
          if (plugin === null) return;
          void plugin
            .seek({ ms: state.position })
            .then(refreshPosition)
            .catch(() => undefined);
        },
        release(): void {
          // 幂等：`TtsManager` 会在 `closeMedia()` / `cancelSpeech()` / 替换播放器等多条
          // 路径上重复 `release()`，同一句柄只允许真正释放一次。
          if (state.released) return;
          state.released = true;
          stopPolling();
          // 未决的 open 必须当场结算：`playClip()` 只 await 一次，挂住就再没有下一条状态。
          const open = state.open;
          state.open = null;
          open?.settle(0);
          releasePlugin();
        },
        onCompletion(listener: () => void): void {
          state.completion = listener;
        },
        onError(listener: (error: Error) => void): void {
          state.failure = listener;
        },
      };
    },
  };
}

export { unboundPlayer };
