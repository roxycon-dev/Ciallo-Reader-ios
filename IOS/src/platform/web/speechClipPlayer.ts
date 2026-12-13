/**
 * 朗读合成音频的播放器 —— 浏览器 `HTMLAudioElement`。
 *
 * Kotlin 权威：`data/TtsManager.kt:322-353`（`MediaPlayer` + `setDataSource` +
 * `setOnPreparedListener` / `setOnCompletionListener` / `setOnErrorListener`）。
 *
 * 一一对应
 * ────────
 *   `setDataSource(path)` → `new Audio(path)` + 等 `loadedmetadata`，返回 `duration * 1000`
 *   `currentPosition()`   → `audio.currentTime * 1000`
 *   `duration()`          → `audio.duration * 1000`
 *   `start()`             → `audio.play()`
 *   `pause()`             → `audio.pause()`
 *   `seekTo(ms, mode)`    → `audio.currentTime = ms / 1000`（浏览器只有「就近」一种语义）
 *   `release()`           → `pause()` + `removeAttribute('src')` + `load()`（释放解码器）
 *
 * 两种 `path`，必须分开对待
 * ────────────────────────
 *   · **真实 URL**（`https:` / `blob:` / `data:` / 同源静态文件）——`https://…/clip.mp3` 这类
 *     能直接交给 `audio.src`。没有注入 `readClipFile` 时保持这条原语义不变。
 *   · **app 私有逻辑路径**（`cache/reader-speech/clip-…mp3`，由 `TtsManager` 的
 *     `TtsClipFileSystem` 产出）——iOS 侧这些文件落在 Capacitor `Directory.Data` 下，
 *     **不是 URL**。原先把它们直接塞进 `audio.src`，WKWebView 会按相对地址去请求
 *     `https://<app>/cache/reader-speech/clip-…mp3`，那是一个不存在的 HTTP 资源，
 *     于是 ① 白跑一次网络请求；② 真正的合成音频永远播不出来。
 *
 *   注入 `readClipFile`（`platform.fs.readFile`）之后：字节 → `Blob`（带正确的
 *   `audio/mpeg` / `audio/wav` MIME）→ `URL.createObjectURL` → `audio.src`。
 *   WKWebView 与 Safari 都原生支持 blob URL 的媒体解码，不需要碰 `<a>` / `FileReader`。
 *
 * object URL 的租约（生命周期）
 * ────────────────────────────
 *   一个播放器实例同一时刻**至多一份**租约，且每个片段**恰好**一份：
 *     · 替换（再次 `setDataSource`）→ 先回收旧租约，再建新的；
 *     · 打开失败（`error` 事件 / 读盘或建 URL 抛错）→ 当场回收，不等 `release()`；
 *     · `release()` → 回收（幂等，第二次不再 revoke）；
 *     · 迟到的异步（读盘/建 URL 回来时已被释放或已被替换）→ 见 `alive()` 检查，
 *       建出来的 URL 立刻 revoke，绝不写进 `leaseUrl`。
 *
 *   未决的 `setDataSource` 在 `release()` 时**必须当场结算**：`TtsManager.playClip()`
 *   只有一次 `await`，挂住就再也不会有下一条状态；同时 `loadedmetadata` / `error`
 *   监听器一律摘掉，迟到的媒体事件不会再碰已释放的元素。
 *
 * 差异（登记在 `docs/PARITY_EXCEPTIONS.md`）：Android `seekTo(ms, SEEK_CLOSEST)` 能落到
 * 最近的可解码帧，`HTMLAudioElement` 的 `currentTime` 由浏览器内部对齐 —— 误差在一帧内，
 * 对「±15 秒」这种粒度无影响。
 */
import type { SpeechClipPlayer, SpeechClipPlayerPort } from '@platform/interfaces';

/** 没有 DOM / `Audio` 时的固定文案。 */
export const AUDIO_ELEMENT_UNAVAILABLE = 'HTMLAudioElement 不可用：当前宿主没有 Audio 构造器。';

/** 读不到 app 私有片段文件（路径不存在 / 权限 / 宿主未实现 `readFile`）。 */
export const SPEECH_CLIP_SOURCE_UNAVAILABLE = '无法读取语音音频文件';

/** 注入了 `readClipFile` 却拿不到 Blob URL —— 不静默退回「把逻辑路径当 URL」。 */
export const SPEECH_CLIP_URL_UNAVAILABLE = '当前宿主不支持 Blob URL，无法播放语音音频';

/** 上一份加载被新的 `setDataSource` / `release` 取代。 */
export const SPEECH_CLIP_LOAD_SUPERSEDED = '语音音频加载已被替换';

/** `player.release()` 之后不得再起播（等价 Android `MediaPlayer` 的 `IllegalStateException`）。 */
export const SPEECH_CLIP_PLAYER_RELEASED = '语音播放器已释放';

/** 解码 / 播放失败（与 `TtsManager` 的中文文案一致）。 */
export const SPEECH_CLIP_PLAYBACK_FAILED = '无法播放语音音频';

/** 合成片段实际能出现的两种封装。 */
export type SpeechClipMime = 'audio/mpeg' | 'audio/wav';

/** Blob URL 的最小端口（默认取宿主 `URL`；测试注入假实现以断言租约次数）。 */
export interface SpeechClipObjectUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

export interface WebSpeechClipPlayerOptions {
  /**
   * app 私有逻辑路径 → 字节（装配处传 `platform.fs.readFile`）。
   *
   * 给了它就**不会**再把路径当 URL 塞进 `audio.src`；省略时保持原语义
   * （调用方给的是真 URL）。两者的判据是「调用方有没有装配 FS」，
   * 不做 `http(s)://` 前缀嗅探 —— 那是猜，猜错了就是静默失败。
   */
  readonly readClipFile?: (path: string) => Promise<Uint8Array>;
  /** `Audio` 构造器（默认宿主全局；测试注入受控假元素，`null` = 模拟无 DOM 宿主）。 */
  readonly createAudio?: (() => HTMLAudioElement) | null;
  /** Blob URL API（默认宿主 `URL`）。 */
  readonly objectUrls?: SpeechClipObjectUrlApi;
}

function looksLikeWav(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const ascii = (from: number): string =>
    String.fromCharCode(bytes[from] ?? 0, bytes[from + 1] ?? 0, bytes[from + 2] ?? 0, bytes[from + 3] ?? 0);
  return ascii(0) === 'RIFF' && ascii(8) === 'WAVE';
}

function looksLikeMp3(bytes: Uint8Array): boolean {
  if (bytes.length < 3) return false;
  const first = bytes[0] ?? 0;
  const second = bytes[1] ?? 0;
  const third = bytes[2] ?? 0;
  // `ID3` 标签头，或直接以 MPEG 音频帧同步字开头（11 个 1）。
  return (first === 0x49 && second === 0x44 && third === 0x33) || (first === 0xff && (second & 0xe0) === 0xe0);
}

/**
 * 片段的 MIME：**先看字节**（合成产物可能被写成 `.wav` 后缀的 MP3，或反过来），
 * 字节认不出来时再看扩展名，最后按 Edge / 自定义语音的默认产物 `.mp3` 收尾。
 */
export function speechClipMime(path: string, bytes?: Uint8Array): SpeechClipMime {
  if (bytes !== undefined && looksLikeWav(bytes)) return 'audio/wav';
  if (bytes !== undefined && looksLikeMp3(bytes)) return 'audio/mpeg';
  const withoutQuery = path.replace(/[?#].*$/, '').toLowerCase();
  if (withoutQuery.endsWith('.wav') || withoutQuery.endsWith('.wave')) return 'audio/wav';
  return 'audio/mpeg';
}

/** 宿主 `URL` 的 Blob 半边；宿主没有（Node worker / 老 WebView）时返回 `null`。 */
function defaultObjectUrls(): SpeechClipObjectUrlApi | null {
  if (typeof URL === 'undefined') return null;
  if (typeof URL.createObjectURL !== 'function' || typeof URL.revokeObjectURL !== 'function') return null;
  return {
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
  };
}

/** 宿主 `Audio` 构造器；没有时返回 `null`（调用方回落到固定错误的播放器）。 */
function defaultCreateAudio(): (() => HTMLAudioElement) | null {
  if (typeof Audio === 'undefined') return null;
  return () => new Audio();
}

export function createWebSpeechClipPlayerPort(
  options: WebSpeechClipPlayerOptions = {},
): SpeechClipPlayerPort {
  const readClipFile = options.readClipFile;
  const makeAudio = options.createAudio === undefined ? defaultCreateAudio() : options.createAudio;
  // 没有注入 FS 的调用方不需要 Blob URL，也就别在 import 时碰 `URL`。
  const urlApi = readClipFile === undefined ? null : (options.objectUrls ?? defaultObjectUrls());

  return {
    /**
     * 声明「可以预载」的唯一依据：每次 `create()` 都 new 一个**独立**的
     * `HTMLAudioElement`，两个实例各自加载、互不干扰（`setDataSource` 只碰自己的元素），
     * 所以「先备好下一段、再切过去」在 Web 侧成立。
     *
     * 宿主没有 `Audio` 构造器时 `create()` 交出的是一碰就报错的占位播放器，
     * 谈不上预载 —— 此时如实声明 `false`。
     */
    supportsPreloading: makeAudio !== null,
    create(): SpeechClipPlayer {
      if (makeAudio === null) {
        const reason = new Error(AUDIO_ELEMENT_UNAVAILABLE);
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
      const audio = makeAudio();
      audio.preload = 'auto';
      let errored: ((error: Error) => void) | null = null;
      const onAudioError = (): void => {
        errored?.(new Error(SPEECH_CLIP_PLAYBACK_FAILED));
      };
      audio.addEventListener('error', onAudioError);

      /**
       * 代次：每次 `setDataSource` / `release` 自增。异步步骤（读盘、建 URL、媒体事件）
       * 回来时都必须重新核对，否则「旧片段的字节」会盖在「新片段」上。
       */
      let generation = 0;
      let released = false;
      let externalPause: (() => void) | null = null;
      const onAudioPause = (): void => {
        // 自然结束也可能先派发 pause；迟到的事件可能已经不再反映当前播放状态。
        if (released || !audio.paused || audio.ended || audio.error) return;
        externalPause?.();
      };
      /** 当前这份 object URL 的租约（只有注入 `readClipFile` 时才可能非空）。 */
      let leaseUrl: string | null = null;
      /** 正在进行的加载（覆盖「读盘」与「等 loadedmetadata」两个阶段）。 */
      let pending: PendingLoad | null = null;

      interface PendingLoad {
        readonly generation: number;
        /** 正常结算：resolve 时长（毫秒）。幂等。 */
        settle(durationMs: number): void;
        /** 失败 / 被替换：reject。幂等。 */
        fail(error: Error): void;
      }

      /** 回收当前租约，**幂等** —— 第二次调用不会再 revoke 同一个 URL。 */
      const revokeLease = (): void => {
        const url = leaseUrl;
        leaseUrl = null;
        if (url === null || urlApi === null) return;
        try {
          urlApi.revokeObjectURL(url);
        } catch {
          // 宿主已销毁（页面卸载）：revoke 失败不影响任何后续逻辑
        }
      };

      /** 摘掉一次加载的媒体监听器（成功、失败、替换、释放四条路都必须走到）。 */
      let detachAttempt: (() => void) | null = null;
      const detachListeners = (): void => {
        const detach = detachAttempt;
        detachAttempt = null;
        detach?.();
      };

      const beginLoad = (gen: number): {
        readonly promise: Promise<number>;
        readonly entry: PendingLoad;
        readonly alive: () => boolean;
      } => {
        let settled = false;
        let resolveDuration: (durationMs: number) => void = () => undefined;
        let rejectLoad: (error: Error) => void = () => undefined;
        const promise = new Promise<number>((resolve, reject) => {
          resolveDuration = resolve;
          rejectLoad = reject;
        });
        const finish = (action: () => void): void => {
          if (settled) return;
          settled = true;
          if (pending !== null && pending.generation === gen) pending = null;
          detachListeners();
          action();
        };
        const entry: PendingLoad = {
          generation: gen,
          settle: (durationMs: number) => {
            finish(() => {
              resolveDuration(durationMs);
            });
          },
          fail: (error: Error) => {
            finish(() => {
              rejectLoad(error);
            });
          },
        };
        pending = entry;
        return { promise, entry, alive: () => !settled && gen === generation };
      };

      /**
       * 把 `src` 交给元素并等 `loadedmetadata`。
       *
       * 监听器在四个出口都摘：`loadedmetadata` / `error` / 被 `settle`·`fail` 结算 /
       * 代次过期后的迟到事件。`error` 分支顺手回收租约 —— 打不开的片段留着 URL 只是泄漏。
       */
      const attachSource = (
        src: string,
        entry: PendingLoad,
        alive: () => boolean,
      ): void => {
        const onLoaded = (): void => {
          detach();
          if (!alive()) return;
          const millis = Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0;
          // A private clip with no usable timeline must not look like a
          // one-millisecond success: system speech can fall back to direct TTS.
          entry.settle(Math.max(millis, readClipFile === undefined ? 1 : 0));
        };
        const onFailed = (): void => {
          detach();
          if (!alive()) return;
          revokeLease();
          entry.fail(new Error(SPEECH_CLIP_PLAYBACK_FAILED));
        };
        const detach = (): void => {
          audio.removeEventListener('loadedmetadata', onLoaded);
          audio.removeEventListener('error', onFailed);
          if (detachAttempt === detach) detachAttempt = null;
        };
        detachAttempt = detach;
        audio.addEventListener('loadedmetadata', onLoaded);
        audio.addEventListener('error', onFailed);
        try {
          audio.src = src;
          audio.load();
        } catch {
          detach();
          revokeLease();
          entry.fail(new Error(SPEECH_CLIP_PLAYBACK_FAILED));
        }
      };

      return {
        setDataSource(path: string): Promise<number> {
          if (released) return Promise.reject(new Error(SPEECH_CLIP_PLAYER_RELEASED));
          audio.removeEventListener('pause', onAudioPause);
          generation += 1;
          const gen = generation;
          // 上一次加载还没结束：先结算它（它已经不可能完成），再回收它的租约。
          const previous = pending;
          pending = null;
          previous?.fail(new Error(SPEECH_CLIP_LOAD_SUPERSEDED));
          revokeLease();

          const load = beginLoad(gen);
          if (readClipFile === undefined) {
            attachSource(path, load.entry, load.alive);
            return load.promise;
          }
          if (urlApi === null) {
            load.entry.fail(new Error(SPEECH_CLIP_URL_UNAVAILABLE));
            return load.promise;
          }
          void (async () => {
            let bytes: Uint8Array;
            try {
              bytes = await readClipFile(path);
            } catch (error) {
              load.entry.fail(new Error(SPEECH_CLIP_SOURCE_UNAVAILABLE, { cause: error }));
              return;
            }
            // 读盘期间被释放或替换：字节已经没用了，绝不能建成 URL 再漏出去。
            if (!load.alive()) return;
            if (bytes.length === 0) {
              load.entry.fail(new Error(SPEECH_CLIP_SOURCE_UNAVAILABLE));
              return;
            }
            let url: string;
            try {
              url = urlApi.createObjectURL(
                new Blob([bytes as Uint8Array<ArrayBuffer>], { type: speechClipMime(path, bytes) }),
              );
            } catch (error) {
              // A WebView may expose the API but refuse the allocation.
              load.entry.fail(new Error(SPEECH_CLIP_URL_UNAVAILABLE, { cause: error }));
              return;
            }
            if (!load.alive()) {
              // 建 URL 与检查之间被抢占：这一份租约没人认领，当场回收。
              urlApi.revokeObjectURL(url);
              return;
            }
            leaseUrl = url;
            attachSource(url, load.entry, load.alive);
          })();
          return load.promise;
        },
        currentPosition(): number {
          return Math.round(audio.currentTime * 1000);
        },
        duration(): number {
          return Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0;
        },
        async start(): Promise<void> {
          if (released) throw new Error(SPEECH_CLIP_PLAYER_RELEASED);
          if (externalPause !== null) audio.addEventListener('pause', onAudioPause);
          await audio.play();
        },
        pause(): void {
          audio.removeEventListener('pause', onAudioPause);
          audio.pause();
        },
        seekTo(ms: number): void {
          audio.currentTime = Math.max(ms, 0) / 1000;
        },
        release(): void {
          released = true;
          audio.removeEventListener('pause', onAudioPause);
          externalPause = null;
          generation += 1;
          const load = pending;
          pending = null;
          revokeLease();
          // 未决的 `setDataSource` 必须**当场**结算：`TtsManager.playClip()` 只 await 一次，
          // 挂住就再也不会有下一条状态。这里 resolve(0) 而不是 reject —— Kotlin 的
          // `release()` 只是断开 listener，不该把「用户按了停止」变成一条播放失败文案。
          load?.settle(0);
          detachListeners();
          audio.removeEventListener('error', onAudioError);
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        },
        onCompletion(listener: () => void): void {
          audio.addEventListener('ended', listener);
        },
        onExternalPause(listener: () => void): void {
          externalPause = listener;
        },
        onError(listener: (error: Error) => void): void {
          errored = listener;
        },
      };
    },
  };
}
