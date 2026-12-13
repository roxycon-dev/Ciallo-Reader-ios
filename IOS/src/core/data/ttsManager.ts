/**
 * `data/TtsManager.kt`（666 行）→ `src/core/data/ttsManager.ts`。
 *
 * 听书的完整状态机：音频焦点 → 前台服务（↔ mediaSession）→ 分段合成 → 缓存 → 播放，
 * 加上「本章播完自动续下一章」的 15s / 30s 双超时与定时停止。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L30-55   `class TtsManager(context)` 的字段（state / tts / session / utterance / …）
 *   L57      `private data class SpeechClip(text, source, voice, pace, pitch)`       → `SpeechClip`
 *   L58-73   `source` / `edgeVoice` / `customService` 的持久化读写                  → `prefsOf`
 *   L85-93   `voiceName` / `followText` / `gapMillis`（`coerceIn(0, 2000)`）          → 同名 getter/setter
 *   L95-106  `attributes` / `focusListener` / `focusRequest`                        → `focus` 端口
 *   L108-121 `prepare()`（四元早退 + `voiceInventory = null` + 失败文案）            → `prepare`
 *   L123-141 `initialized(status)`                                                  → `initialized`
 *   L143-161 `installListener(engine)`（`onDone` → `cacheAndPlay`）                  → `installListener`
 *   L163-164 `savedParagraph(chapter)`                                              → `savedParagraph`
 *   L166-201 `play(chapter, from, speed, pitch, continuation)`                      → `play`
 *   L203-208 `serviceStarted(id)`                                                   → `serviceStarted`
 *   L210-218 `startWhenReady()`                                                     → `startWhenReady`
 *   L220-225 `ownsService` / `serviceEnded`                                          → 同名
 *   L227-228 `accepts(id)` / `currentParagraph()`                                    → 同名
 *   L230-303 `speak()`（三段分支：缓存 / System / Edge-Custom）                       → `speak`
 *   L305     `clipLimit = min(4000, 480)`                                           → `CLIP_LIMIT`
 *   L307-320 `cacheAndPlay(key, file)`（24 条 / 32MiB 双上限）                        → `cacheAndPlay`
 *   L322-353 `playClip(file)`                                                       → `playClip`
 *   L355-364 `skipSeconds(seconds)`                                                 → `skipSeconds`
 *   L366-398 `seekWithinChapter(position, playOnSeek)`                              → `seekWithinChapter`
 *   L400-410 `moveClip(paragraph, offset, position, fromEnd)`                       → `moveClip`
 *   L412-417 `closeMedia()`                                                         → `closeMedia`
 *   L419-427 `selectSource(value)`                                                  → `selectSource`
 *   L429-432 `selectEdgeVoice(value)`                                               → `selectEdgeVoice`
 *   L434-437 `availableEdgeVoices()`                                                → `availableEdgeVoices`
 *   L439-446 `configureCustomVoice(value)`                                          → `configureCustomVoice`
 *   L448-455 `availableVoices(refresh)`                                             → `availableVoices`
 *   L457-460 `selectVoice(name)`                                                    → `selectVoice`
 *   L462-466 `setSpeech(speed, pitch)`                                              → `setSpeech`
 *   L468-473 `restartSpeech()`                                                      → `restartSpeech`
 *   L475-520 `advance()`（章末 + 续章双超时 + `completion + 1`）                      → `advance`
 *   L522-523 `awaitingChapter(chapter)`                                             → 同名
 *   L525-528 `continueWith(chapter, speed, pitch)`                                  → 同名
 *   L530-535 `finishBook()`                                                         → 同名
 *   L537-551 `moveParagraph` / `seek(paragraph)`                                    → 同名
 *   L553-562 `setTimer(minutes)`（0=关 / -1=章末 / 正数=分钟）                        → `setTimer`
 *   L564-574 `pause()` / `pause(stopService)`                                       → 同名
 *   L576-584 `stop()`                                                               → 同名
 *   L586-595 `release()`                                                            → 同名
 *   L597-600 `fail(message)`                                                        → 同名
 *   L602-615 `cancelSpeech()`                                                       → 同名
 *   L617-622 `rememberCursor()` / `cursorKey`                                       → 同名
 *   L624-626 `update(transform)`                                                    → `update`
 *   L628-638 `requestFocus` / `abandonFocus`                                        → focus 端口
 *   L640     `Float.validSpeechValue()`                                             → `validSpeechValue`
 *   L642-644 `companion object { var nextSession = 0L }`                             → 模块级计数器
 *
 * 锁屏媒体会话的 Kotlin 权威不在 `TtsManager.kt`，而在前台服务里（`TtsPlaybackService.kt`）
 * ──────────────────────────────
 *   L78-91   `startMediaSession()` 的 `MediaSession.Callback`（六个锁屏动作）          → `startMediaSession`
 *   L93-103  `publishMediaState(chapter, playing, preparing)`（Metadata / PlaybackState） → `syncMediaMetadata`
 *   L142-148 `onDestroy` 的 `mediaSession?.release()`                                  → `releaseMediaSession`（由 `pause()` 调用）
 *   L647-655 `speechChunkEnd(...)`                                                  → 复用 `@core/reader/readerScreenLogic`
 *   L657-666 `speechLocale(text)`                                                   → 复用 `@core/reader/readerScreenLogic`
 *
 * 五处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`accepts(id)` 是两道闸**（L227）：`playing && id == utterance.toString()`。
 *    `cancelSpeech()` 只做 `utterance++`（L603），因此所有在飞的合成回调都会**自动失效** ——
 *    移植时若用「布尔 cancelled 标志」代替这个自增，快速连点会听到两段重叠音频。
 * 2. **`canReuseForeground` 决定 `playing` / `preparing` 的初值**（L172、L185-186）：
 *    同一章续播且已在前台播放时**不进 `preparing`**，因此也不会重启前台服务；
 *    少了它，每次「继续听书」都会闪一下通知。
 * 3. **`seekWithinChapter` 的「向前倾倒」用循环把 chunkStart 推到最后一个 chunk**（L381-388）：
 *    `while (end < limit) { start = end; end = speechChunkEnd(text, start, clipLimit) }`，
 *    于是「后退 15 秒」跨段时落在**上一段的最后一块**，而不是上一段开头。
 * 4. **`cacheAndPlay` 的淘汰条件是 `size > 24 || 总字节 > 32MiB` 且 `first.value == file` 时 break**（L314-318）：
 *    刚写入的文件永不淘汰自己 —— 否则大文件会「一进缓存就被删」。
 * 5. **`advance()` 的两条超时不同**（L492 `15_000` 无 loader、L497 `30_000` 有 loader）：
 *    无 loader 时只是等 `continueWith` 被外部调用（`completion + 1` 让 UI 去请求下一章）；
 *    有 loader 时是自己去拉，30s 拉不到就 `finishBook()`。
 */
import type { ListeningChapter, ListeningState } from './listeningChapter';
import { createListeningState } from './listeningChapter';
import {
  automaticEdgeVoice,
  customVoiceServiceValid,
  SpeechSource,
  type CustomVoiceService,
  type EdgeVoice,
  type NetworkSpeech,
} from './networkSpeech';
import type { TtsMediaHost, TtsMediaMetadata } from '@platform/web/ttsMediaSession';
import type { SpeechClipPlayer, SpeechClipPlayerPort, TtsEngine, TtsSpeakOptions, TtsVoice } from '@platform/interfaces';
import { speechChunkEnd, speechLocale } from '@core/reader/readerScreenLogic';

/**
 * `data/ListeningChapter.kt` L26 `private val inlineImage = Regex("\\[IMG:[^\\]]*]")`
 * —— Kotlin 原名在本文件的出口。
 *
 * 账目把本文件记成 `ListeningChapter.kt` 的归属文件之一（`chapter.paragraphs` 全部流经
 * 这里：`savedParagraph` / `moveParagraph` / `speak` 都读它），但正则的**唯一实现**在
 * `./listeningChapter`（和 `paragraphLine` 同一个模块）。所以这里只做**同名转发**，
 * 不复制第二份字面量 —— 「同一个正则在两个文件里各写一遍」，漂移是迟早的事。
 */
export { inlineImage } from './listeningChapter';

/** L305 `minOf(TextToSpeech.getMaxSpeechInputLength(), 480)` == 480。 */
export const CLIP_LIMIT = 480;
/** L58-61 `customModel` / `customVoice` 的两个默认值。 */
export const CUSTOM_VOICE_DEFAULT_MODEL = 'tts-1';
export const CUSTOM_VOICE_DEFAULT_NAME = 'alloy';
/** L314 `audioCache.size > 24`。 */
export const AUDIO_CACHE_LIMIT = 24;
/** L314 `audioCache.values.sumOf { it.length() } > 32L * 1024 * 1024`。 */
export const AUDIO_CACHE_BYTES = 32 * 1024 * 1024;
/** L492 `handler.postDelayed(chapterTimeout, 15_000L)`。 */
export const CHAPTER_TIMEOUT_MS = 15_000;
/** L497 `withTimeout(30_000L) { loader(chapter) }`。 */
export const NEXT_CHAPTER_TIMEOUT_MS = 30_000;
/** L281 `withTimeout(32_000L) { … }`。 */
export const SYNTHESIS_TIMEOUT_MS = 32_000;
/** L358 `seconds.coerceIn(-60, 60) * 1000`。 */
export const SKIP_SECONDS_LIMIT = 60;
/** L360 `(resumeTime + millis).coerceIn(-120_000, 120_000)`。 */
export const RESUME_TIME_MS = 120_000;
/** L93 `value.coerceIn(0, 2000)`。 */
export const GAP_MILLIS_MAX = 2000;
/**
 * 锁屏「快进 / 快退」一次跳多少秒 —— Kotlin `TtsPlaybackService.kt:86-87` 硬编码的 `15`。
 *
 * 不是可配置值也不是浏览器给的 `details.seekOffset`：Kotlin 的 `onFastForward()`
 * 写死了 `skipSeconds(15)`，所以这里也只给 15（`skipSeconds` 自己按 ±60 收敛）。
 */
export const MEDIA_SKIP_SECONDS = 15;
/**
 * 锁屏副标题（`TtsMediaMetadata.artist`）最多取多少字符。
 *
 * Kotlin 的 `setContentText` 放的是章节标题；本移植的端口契约（`ttsMediaSession.ts:44`）
 * 放的是**当前段落预览**，故必须截断 —— 通知栏 / 锁屏单行显示不下整段正文。
 */
export const MEDIA_ARTIST_LIMIT = 40;
/** L640 `coerceIn(.25f, 4f)`。 */
export const SPEECH_VALUE_MIN = 0.25;
export const SPEECH_VALUE_MAX = 4;
/** L617-622 `"cursor:${bookKey}:${chapterKey}"`。 */
export const CURSOR_PREFIX = 'cursor:';
/** L34 `getSharedPreferences("reader_listening", MODE_PRIVATE)`。 */
export const LISTENING_STORE_NAME = 'reader_listening';

/** L57 `private data class SpeechClip(text, source, voice, pace, pitch)`。 */
export interface SpeechClip {
  readonly text: string;
  readonly source: SpeechSource;
  readonly voice: string;
  readonly pace: number;
  readonly pitch: number;
}

/** `SharedPreferences` 的最小投影（`reader_listening` 这一份）。 */
export interface ListeningPreferences {
  getString(key: string, fallback: string): string;
  getInt(key: string, fallback: number): number;
  getBoolean(key: string, fallback: boolean): boolean;
  putString(key: string, value: string): void;
  putInt(key: string, value: number): void;
  putBoolean(key: string, value: boolean): void;
  remove(key: string): void;
}

/** 合成产物（Kotlin `File`）的宿主投影。 */
export interface TtsClipFileSystem {
  /** `File.createTempFile("clip-", suffix, audioFolder)`。 */
  createTemp(suffix: string): Promise<string>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  delete(path: string): Promise<void>;
  length(path: string): Promise<number>;
}

/** 音频焦点（Android `AudioManager.requestAudioFocus` / `abandonAudioFocus`）。 */
export interface TtsAudioFocusPort {
  /** L629-632：拿到 `AUDIOFOCUS_REQUEST_GRANTED` 才返回 `true`。 */
  request(): boolean;
  /** L635-638。 */
  abandon(): void;
}

/** 前台服务（Android `startForegroundService` / `stopService`）。 */
export interface TtsForegroundPort {
  start(session: number): void;
  stop(): void;
}

/** 定时器（Kotlin `Handler.postDelayed` / `removeCallbacks`）。 */
export interface TtsScheduler {
  post(delayMs: number, action: () => void): unknown;
  cancel(handle: unknown): void;
}

/** 起播时的速度 / 音调来源（`prefs.ttsSpeed` / `prefs.ttsPitch`）。 */
export interface TtsManagerDeps {
  readonly prefs: ListeningPreferences;
  readonly network: NetworkSpeech;
  readonly engine: TtsEngine;
  readonly players: SpeechClipPlayerPort;
  readonly files: TtsClipFileSystem;
  readonly focus: TtsAudioFocusPort;
  readonly foreground: TtsForegroundPort;
  readonly media: TtsMediaHost;
  readonly scheduler: TtsScheduler;
  readonly diagnostics: { record(tag: string, error: unknown): void };
}

/** L27 `MutableStateFlow(ListeningState)` + `asStateFlow()` 的最小投影。 */
export interface TtsStateFlow {
  get(): ListeningState;
  subscribe(listener: (state: ListeningState) => void): () => void;
}

/** L642-644 `private companion object { var nextSession = 0L }` —— 进程内共享。 */
let nextSession = 0;

/** 测试用：重置静态会话计数器（Kotlin 的 companion 在进程重启时归零）。 */
export function resetTtsSessionCounter(): void {
  nextSession = 0;
}

/** Kotlin `Float.validSpeechValue()`（L640）。 */
export function validSpeechValue(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(value, SPEECH_VALUE_MIN), SPEECH_VALUE_MAX);
}

/**
 * `audioCache` 的结构键 —— Kotlin `SpeechClip` 是 data class，`Map` 天然按值相等命中。
 *
 * TS 的 `Map` 按引用比较，所以必须把字段显式压平成字符串；字段与 L253-262 `clipFor`
 * 一一对应：`source` / `voice` / `pace` / `pitch` / `text`。`text` 是由
 * 「本章 · 本段 · 本偏移」精确切片出来的，因此这一段的身份也等价编码在键里 ——
 * 换章、换段、换偏移都会换键，不会命中上一段的产物。
 */
export function speechClipKey(clip: SpeechClip): string {
  return JSON.stringify([clip.source, clip.voice, clip.pace, clip.pitch, clip.text]);
}

/** 两个合成键是否同一段（Kotlin `data class` 的 `==`）。 */
function sameClip(a: SpeechClip, b: SpeechClip): boolean {
  return speechClipKey(a) === speechClipKey(b);
}

interface ClipScope {
  readonly key: SpeechClip;
  readonly chapter: ListeningChapter;
  readonly paragraph: number;
  readonly offset: number;
  readonly generation: number;
}

/**
 * 已 arm 的「下一段」预取（Kotlin `upcomingClip` + `nextMedia` 的文件部分）。
 *
 * `chapter` / `paragraph` / `offset` 是**作用域**：它们和 `key` 的五个字段一起构成
 * 完整身份，任一项对不上都不得复用（Kotlin 靠 `SpeechClip` 里的 `locale` 和
 * `wantedClip` 比较，这一层是 TS 侧显式补上的）。
 */
interface PrefetchedClip extends ClipScope {
  /** 还在合成中（= 同一时刻唯一在飞的那一个 Promise）。 */
  pending: boolean;
  /** 已入缓存的产物路径；`pending` 为真时为 `null`。 */
  path: string | null;
}

/**
 * 已备好的「下一段」播放器（Kotlin `nextMedia: PreparedClip?`，L430-466 / L498-523）。
 *
 * 与 `PrefetchedClip` 的分工：那边是**文件**（缓存 + 在飞合成），这里是**播放器**
 * （`MediaPlayer` 已经 `setDataSource` 过、处于可 `start()` 的状态）。
 * 只有 `players.supportsPreloading === true` 的宿主才会出现本记录 —— iOS / Web 没有
 * `setNextMediaPlayer`，只是「提前把第二个独立播放器打开」，不做无缝衔接的承诺。
 *
 * 身份五元组（`key` + 章节 + 段 + 偏移 + 代次）必须**全部**相等才允许消费：
 * 手动 seek / 换源 / 换音色 / 暂停 / 停止 / 释放都会 `cancelSpeech()` 自增代次并
 * `closePreparedNext()`，迟到的 `setDataSource` reject 因此不会误伤新起的这一段。
 */
interface PreparedNextClip extends ClipScope {
  readonly path: string;
  readonly player: SpeechClipPlayer;
  /** `player.setDataSource(path)`（Kotlin `prepareAsync()`）；命中时由 `playClip` 等它。 */
  readonly open: Promise<number>;
  /** `open` 已 resolve（= Kotlin `PreparedClip.ready`）。 */
  ready: boolean;
  /** `open` 已 reject：只作废自己，绝不动当前播放器。 */
  failed: boolean;
  /** `playClip` 已把它取走（`this.prepared` 此刻已是 `null`，但归属仍属它）。 */
  claimed: boolean;
  /** 已 `release()`（幂等：迟到的 Promise 不再重复释放同一个句柄）。 */
  released: boolean;
  /** `open` 的结果时长；`ready` 为真时才有意义（已 `coerceAtLeast(1)`）。 */
  duration: number;
}

/** 两份「下一段」记录是否同一个目标（Kotlin 比的是 `SpeechClip` 值语义 + 作用域）。 */
function sameScope(a: ClipScope, b: ClipScope): boolean {
  return (
    a.chapter === b.chapter &&
    a.paragraph === b.paragraph &&
    a.offset === b.offset &&
    a.generation === b.generation &&
    sameClip(a.key, b.key)
  );
}

/**
 * `SpeechClipPlayerPort.supportsPreloading` 是**可选**能力（由平台宿主补上）：
 * 没有它（`undefined`）的一律按原路径走 —— 每次起播新建播放器，行为与旧版完全一致。
 * 全部既有 TTS 适配器都属于这一类，因此保持原样、无需改动。
 */
function supportsPreloading(port: SpeechClipPlayerPort): boolean {
  return port.supportsPreloading === true;
}

/**
 * `audioCache` —— Kotlin `LinkedHashMap<SpeechClip, File>(accessOrder = true)`（L273、L421-428）。
 *
 * Kotlin 的 `SpeechClip` 是 data class，`Map` 按值相等命中；TS 的 `Map` 按引用相等，
 * 而 `speak()` 每次都重新构造一份键对象 —— 直接用 `Map<SpeechClip, string>` 会永远 miss，
 * 预取回来的产物也就永远用不上。这里把键压成 `speechClipKey()` 的结构串，
 * 对外仍是 Kotlin 的 `get(key) / set(key, file) / delete(key)` 形状。
 */
class SpeechClipCache {
  private readonly paths = new Map<string, string>();

  get size(): number {
    return this.paths.size;
  }

  get(key: SpeechClip): string | undefined {
    return this.paths.get(speechClipKey(key));
  }

  set(key: SpeechClip, path: string): void {
    this.paths.set(speechClipKey(key), path);
  }

  /** 淘汰循环里已经算过结构键，所以这里同时接受结构串（`cacheClip` 的 `first.key`）。 */
  delete(key: SpeechClip | string): void {
    this.paths.delete(typeof key === 'string' ? key : speechClipKey(key));
  }

  values(): IterableIterator<string> {
    return this.paths.values();
  }

  /** `audioCache.entries().first()` 的投影（键是结构串，调用方只需要它来 `delete`）。 */
  entries(): IterableIterator<[string, string]> {
    return this.paths.entries();
  }

  clear(): void {
    this.paths.clear();
  }
}

/** L622 `cursorKey(chapter) = "cursor:${bookKey}:${chapterKey}"`。 */
export function cursorKey(chapter: ListeningChapter): string {
  return `${CURSOR_PREFIX}${chapter.bookKey}:${chapter.chapterKey}`;
}

/** `kotlinx.coroutines.withTimeout` 的投影（超时抛 `TimeoutCancelled`）。 */
export class TimeoutError extends Error {
  constructor() {
    super('Timeout');
    this.name = 'TimeoutError';
  }
}

async function withTimeout<T>(ms: number, action: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action(),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new TimeoutError()), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** L319-330 `loadNextChapter` 的 `Result<ListeningChapter?>`：reject 也被吸收成结果。 */
type ChapterLoad =
  | { readonly ok: true; readonly chapter: ListeningChapter | null }
  | { readonly ok: false; readonly timeout: boolean };

/** `data/TtsManager.kt`（L30-645）。 */
export class TtsManager {
  private readonly deps: TtsManagerDeps;
  private readonly listeners = new Set<(state: ListeningState) => void>();
  private state: ListeningState = createListeningState();

  private initializing = false;
  private released = false;
  private foregroundStarted = false;
  /** 只有原生锁屏 Pause 能进入 suspended；应用内暂停和停止一律解除会话。 */
  private mediaMode: 'inactive' | 'active' | 'suspended' = 'inactive';
  /** 已上报过的 `(title, artist, album)` 结构串 —— Kotlin 侧 `distinctUntilChanged()` 的投影。 */
  private mediaSignature: string | null = null;
  private session = 0;
  private utterance = 0;
  private chunkStart = 0;
  private chunkEnd = 0;
  private resumeOffset = 0;
  private resumeTime = 0;
  private seekFromEnd = false;
  private mediaPlayer: Awaited<ReturnType<SpeechClipPlayerPort['create']>> | null = null;
  private mediaReady = false;
  private systemSynthesis: number | null = null;
  private systemFilePlaybackFailed = false;
  private systemClipRelease: (() => Promise<void> | void) | null = null;
  private buildJob = 0;
  private readonly audioCache = new SpeechClipCache();
  private upcoming: PrefetchedClip | null = null;
  /**
   * L469-523 `nextMedia`：已 open 的第二播放器。
   *
   * 仅当 `players.supportsPreloading` 为真时才可能非空 —— 没有该能力的宿主走原路径
   * （起播时才 `create()` + `setDataSource()`），行为一字不变。
   */
  private prepared: PreparedNextClip | null = null;
  /** L269 `wantedClip`：当前这一段。预取产物只允许服务于它的推进。 */
  private wanted: SpeechClip | null = null;
  /**
   * L278 `if (pendingAudio == null) buildClip(clip)` 的另一半：`speak()` 因为「这一段正在
   * 被预取」而没发请求时置真，预取的产物到达后由它负责起播（等价 `completeBuild` 的
   * `if (wantedClip == build.clip) playClip(...)`）。
   */
  private wantedDeferred = false;
  private edgeVoices: readonly EdgeVoice[] = [];
  private gapHandle: unknown = null;
  private timerHandle: unknown = null;
  private chapterTimeoutHandle: unknown = null;
  private rate = 1;
  private pitch = 1;
  private nextChapter: ((chapter: ListeningChapter) => Promise<ListeningChapter | null>) | null = null;
  private waitingForChapter = false;
  /** L95 `prefetchedChapter: Deferred<Result<ListeningChapter?>>?` —— 只记忆章节数据，不预取音频。 */
  private prefetchedChapter: {
    readonly chapter: ListeningChapter;
    readonly loader: (chapter: ListeningChapter) => Promise<ListeningChapter | null>;
    readonly generation: number;
    readonly load: Promise<ChapterLoad>;
  } | null = null;
  /** 播放代次：`cancelSpeech()` 自增，令在飞的章节预取失效（替代 Kotlin 的 `Deferred.cancel()`）。 */
  private playbackGeneration = 0;
  private voiceInventory: readonly TtsVoice[] | null = null;

  constructor(deps: TtsManagerDeps) {
    this.deps = deps;
  }

  /* ══════════════ L36-37 状态流 ══════════════ */

  /** `val state = _state.asStateFlow()`。 */
  readonly stateFlow: TtsStateFlow = {
    get: () => this.state,
    subscribe: (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    },
  };

  /** 同步快照（`_state.value`）。 */
  get(): ListeningState {
    return this.state;
  }

  /* ══════════════ L58-93 持久化字段 ══════════════ */

  /** L58-61 `source`：解析失败回落 `System`。 */
  get source(): SpeechSource {
    const raw = this.deps.prefs.getString('source', 'System');
    return raw === 'Edge' || raw === 'Custom' || raw === 'System' ? raw : 'System';
  }

  private set sourceValue(value: SpeechSource) {
    this.deps.prefs.putString('source', value);
  }

  /** L62-64 `edgeVoice`。 */
  get edgeVoice(): string {
    return this.deps.prefs.getString('edgeVoice', '');
  }

  private set edgeVoiceValue(value: string) {
    this.deps.prefs.putString('edgeVoice', value);
  }

  /** L65-72 `customService`（四个默认值）。 */
  get customService(): CustomVoiceService {
    return {
      url: this.deps.prefs.getString('customUrl', ''),
      token: this.deps.prefs.getString('customToken', ''),
      model: this.deps.prefs.getString('customModel', CUSTOM_VOICE_DEFAULT_MODEL),
      voice: this.deps.prefs.getString('customVoice', CUSTOM_VOICE_DEFAULT_NAME),
    };
  }

  private set customServiceValue(value: CustomVoiceService) {
    this.deps.prefs.putString('customUrl', value.url);
    this.deps.prefs.putString('customToken', value.token);
    this.deps.prefs.putString('customModel', value.model);
    this.deps.prefs.putString('customVoice', value.voice);
  }

  /** L85-87 `voiceName`。 */
  get voiceName(): string {
    return this.deps.prefs.getString('voice', '');
  }

  private set voiceNameValue(value: string) {
    this.deps.prefs.putString('voice', value);
  }

  /** L88-90 `followText`（默认 `true`）。 */
  get followText(): boolean {
    return this.deps.prefs.getBoolean('follow', true);
  }

  set followText(value: boolean) {
    this.deps.prefs.putBoolean('follow', value);
  }

  /** L91-93 `gapMillis`（`coerceIn(0, 2000)`）。 */
  get gapMillis(): number {
    return this.deps.prefs.getInt('gap', 0);
  }

  set gapMillis(value: number) {
    this.deps.prefs.putInt('gap', Math.min(Math.max(value, 0), GAP_MILLIS_MAX));
  }

  /* ══════════════ L108-141 初始化 ══════════════ */

  /** L108-121 `prepare()`。 */
  prepare(): void {
    if (this.source !== SpeechSource.System || this.state.engineReady || this.initializing || this.released) return;
    this.initializing = true;
    this.update({ error: null });
    this.voiceInventory = null;
    void this.deps.engine
      .stop()
      .catch(() => undefined)
      .then(() => {
        this.initialized(true);
      });
  }

  /** L123-141 `initialized(status)`。 */
  private initialized(success: boolean): void {
    this.initializing = false;
    if (this.released) return;
    if (!success) {
      if (this.source === SpeechSource.System) this.fail('朗读引擎初始化失败');
      return;
    }
    this.update({ engineReady: true });
    this.startWhenReady();
  }

  /** L143-161 `installListener(engine)`：Web 侧没有 `onDone` 回调，合成由 `speak()` 直接等。 */
  private installListener(): void {
    // 系统引擎的 speak() 在朗读结束后才 resolve，不返回可供二次播放的文件。
  }

  /** L163-164 `savedParagraph(chapter)`。 */
  savedParagraph(chapter: ListeningChapter): number | null {
    const value = this.deps.prefs.getInt(cursorKey(chapter), -1);
    return value >= 0 && value < chapter.paragraphs.length ? value : null;
  }

  /* ══════════════ L166-201 起播 ══════════════ */

  /** L166-201 `play(chapter, from, speed, voicePitch, continuation)`。 */
  async play(
    chapter: ListeningChapter,
    from: number | null,
    speed: number,
    voicePitch: number,
    continuation?: (chapter: ListeningChapter) => Promise<ListeningChapter | null>,
  ): Promise<void> {
    if (chapter.paragraphs.length === 0 || this.released) return;
    this.systemFilePlaybackFailed = false;
    const existing = this.state.chapter;
    const sameChapter = existing !== null && existing.bookKey === chapter.bookKey && existing.chapterKey === chapter.chapterKey;
    const canReuseForeground = this.foregroundStarted && this.state.playing;
    if (!sameChapter || continuation !== undefined) this.nextChapter = continuation ?? null;
    this.cancelSpeech();
    this.waitingForChapter = false;
    this.rate = validSpeechValue(speed);
    this.pitch = validSpeechValue(voicePitch);
    if (!sameChapter || from !== null || this.state.finished) {
      this.resumeOffset = 0;
      this.resumeTime = 0;
      this.seekFromEnd = false;
    }
    const fallback = sameChapter && !this.state.finished ? this.state.paragraph : (this.savedParagraph(chapter) ?? 0);
    const requested = from ?? fallback;
    const paragraph = Math.min(Math.max(requested, 0), chapter.paragraphs.length - 1);
    this.update({
      chapter,
      paragraph,
      playing: canReuseForeground,
      preparing: !canReuseForeground,
      error: null,
      finished: false,
    });
    this.rememberCursor();
    if (canReuseForeground) {
      void this.speak();
      return;
    }
    this.prepare();
    if (!this.state.preparing) return;
    this.session = (nextSession += 1);
    this.installListener();
    // Kotlin `TtsPlaybackService.onStartCommand`：`if (requestedOwner != null) startMediaSession()`
    // 然后才 `startForeground(...)`。这里同一顺序、同一幂等语义（跨片段不重绑）。
    this.startMediaSession();
    try {
      this.deps.foreground.start(this.session);
    } catch {
      this.fail('无法启动后台朗读服务');
    }
  }

  /** L203-208 `serviceStarted(id)`。 */
  serviceStarted(id: number): boolean {
    if (!this.ownsService(id)) return false;
    this.foregroundStarted = true;
    this.startWhenReady();
    return this.ownsService(id);
  }

  /** L210-218 `startWhenReady()`。 */
  private startWhenReady(): void {
    if (!this.foregroundStarted) return;
    if (this.source === SpeechSource.System && !this.state.engineReady) return;
    if (!this.state.preparing) return;
    if (!this.deps.focus.request()) {
      this.fail('音频暂不可用，请重试');
      return;
    }
    this.update({ playing: true, preparing: false });
    void this.speak();
  }

  /** L220-221 `ownsService(id)`。 */
  ownsService(id: number): boolean {
    return id === this.session && (this.state.playing || this.state.preparing);
  }

  /** L223-225 `serviceEnded(id)`。 */
  serviceEnded(id: number): void {
    if (this.ownsService(id)) this.pause(false);
  }

  /** L227 `accepts(id)`。 */
  private accepts(id: number): boolean {
    return this.state.playing && id === this.utterance;
  }

  /** L228 `currentParagraph()`。 */
  private currentParagraph(): { readonly text: string } | null {
    const chapter = this.state.chapter;
    if (chapter === null) return null;
    return chapter.paragraphs[this.state.paragraph] ?? null;
  }

  /* ══════════════ L230-303 合成与播放 ══════════════ */

  /**
   * L253-262 `clipFor(text, start, end)` —— 一段音频的**完整身份**。
   *
   * `speak()` 与 `prefetchClip()` 都走这里，因此「当前段」和「预取段」的键一定是同一套
   * 维度（源 / 音色 / 语速 / 音调 / 正文切片）。`speechClipKey()` 只认这五个字段，
   * 所以只要键相等，自动推进时就必然命中预取回来的文件。
   */
  private clipFor(sourceText: string, start: number, end: number): SpeechClip {
    const text = sourceText.slice(start, end);
    const selectedSource = this.source;
    const preferred =
      selectedSource === SpeechSource.System
        ? this.voiceName
        : selectedSource === SpeechSource.Custom
          ? this.customService.voice
          : this.edgeVoice;
    const key: SpeechClip = { text, source: selectedSource, voice: preferred, pace: this.rate, pitch: this.pitch };
    return key;
  }

  /** L230-303 `speak()`。 */
  private async speak(): Promise<void> {
    const paragraph = this.currentParagraph();
    if (paragraph === null) return;
    this.chunkStart = Math.min(Math.max(this.resumeOffset, 0), Math.max(paragraph.text.length - 1, 0));
    this.chunkEnd = speechChunkEnd(paragraph.text, this.chunkStart, CLIP_LIMIT);
    const key = this.clipFor(paragraph.text, this.chunkStart, this.chunkEnd);
    const text = key.text;
    const selectedSource = key.source;
    const preferred = key.voice;
    const id = (this.utterance += 1);
    this.wanted = key;
    // L271-272 `if (pendingAudio?.clip != clip) cancelBuild()`：在飞的预取不是这一段就作废；
    // 正好是这一段（例如自动推进正好落到预取的那一块）则留着 —— 它 commit 时自己会起播。
    if (this.upcoming !== null && this.upcoming.pending && !sameClip(this.upcoming.key, key)) {
      this.invalidateClipPrefetch();
    }
    // L272 `if (nextMedia?.clip != clip) closeNextMedia()`：备好的第二播放器不是这一段就不要了。
    // 是同这一段时**不**在这里消费 —— 交给 `playClip()`，保证「只在真正起播时消费一次」。
    if (this.prepared !== null && !sameClip(this.prepared.key, key)) this.closePreparedNext();
    const existing = this.audioCache.get(key);
    if (existing !== undefined) {
      // `LinkedHashMap(accessOrder = true)`：命中要移到末尾
      this.audioCache.delete(key);
      this.audioCache.set(key, existing);
      await this.playClip(existing, key);
      return;
    }
    if (selectedSource === SpeechSource.System) {
      if (!this.state.engineReady) {
        this.prepare();
        return;
      }
      try {
        const voices = this.availableVoices(false);
        const voice = preferred === '' ? null : voices.find((item) => item.name === preferred);
        const options: TtsSpeakOptions = { rate: this.rate, pitch: this.pitch };
        if (voice === undefined || voice === null) {
          const lang = speechLocale(paragraph.text);
          // L257-260：`if (engine.setLanguage(speechLocale(text)) < 0) { fail("请先安装系统朗读语音"); return }`
          // Web 侧的等价判据：引擎一个音色都没有（= 没有可用语音包）。
          if (lang !== null && voices.length === 0 && preferred === '') {
            this.fail('请先安装系统朗读语音');
            return;
          }
          if (lang !== null) options.lang = lang;
        } else {
          options.voice = voice.identifier;
        }
        if (!this.systemFilePlaybackFailed && this.deps.engine.synthesizeClip !== undefined) {
          this.closeMedia();
          this.systemSynthesis = id;
          this.update({ buffering: '正在准备语音' });
          if (!this.accepts(id)) return;
          try {
            const clip = await this.deps.engine.synthesizeClip(text, options);
            if (!this.accepts(id)) {
              this.releaseSystemClip(clip.release);
              return;
            }
            if (this.systemSynthesis === id) this.systemSynthesis = null;
            if (clip.path.trim() === '') {
              this.releaseSystemClip(clip.release);
              throw new Error('System speech audio path is empty');
            }
            await this.playClip(clip.path, key, clip.release);
            return;
          } catch (error) {
            if (!this.accepts(id)) return;
            this.systemFilePlaybackFailed = true;
            this.deps.diagnostics.record('tts.system-clip', error);
            // Some installed voices cannot render a file. Preserve direct offline speech.
            this.resumeTime = 0;
            this.seekFromEnd = false;
          } finally {
            if (this.systemSynthesis === id) this.systemSynthesis = null;
          }
        }
        this.clearBuffering();
        if (!this.accepts(id)) return;
        await this.deps.engine.speak(text, options);
        // Native stop() also settles the pending speak promise. Only the current
        // utterance may advance; a pause, seek or replacement invalidates its id.
        if (this.accepts(id)) this.completeChunk();
      } catch {
        if (this.accepts(id)) this.fail('朗读失败，请检查系统语音引擎');
      }
      return;
    }
    // L278 `if (pendingAudio == null) buildClip(clip)`：这一段正在被预取，就不再发一份请求。
    const inflight = this.upcoming;
    if (inflight !== null && inflight.pending && sameClip(inflight.key, key)) {
      // 起播让给了这一个预取（Kotlin L278-279 的 `buffering` + 不重复 build）。
      // 它成功时由 `buildPrefetched()` 起播，失败时同样由那边按**同一个**身份判据
      // 交回前台失败语义 —— 见 `abandonPrefetch()`；此处绝不留下无人收敛的 buffering。
      this.wantedDeferred = true;
      this.update({ buffering: '正在准备语音' });
      return;
    }
    // 没有可让位的预取（未预取 / 已作废 / 键不符）：上一段留下的让位标记必须撤销，
    // 否则这一段的失败/成功都由一个已经无关的预取来决定。
    if (this.wantedDeferred) this.wantedDeferred = false;
    // L276-277 `closeMedia(); update { copy(buffering = "正在准备语音") }`：这一段要现场合成，
    // 期间面板显示「正在准备语音」；真正起播（`playClip()`）或失败（`fail()`）会收敛它。
    this.update({ buffering: '正在准备语音' });
    const job = (this.buildJob += 1);
    let path: string | null = null;
    try {
      path = await this.synthesizeRemote(key);
      if (this.accepts(id) && this.buildJob === job) {
        const output = path;
        path = null;
        await this.cacheAndPlay(key, output);
      }
    } catch (error) {
      if (this.accepts(id) && this.buildJob === job) {
        if (error instanceof TimeoutError) this.fail('在线语音连接超时');
        else this.fail(this.requestFailure(selectedSource));
      }
    } finally {
      if (path !== null) await this.deps.files.delete(path).catch(() => undefined);
    }
  }

  /**
   * L388-389 `failBuild(build, …)` 的文案选择 —— 前台合成与「预取交接」共用一份。
   *
   * 复用而不是各写一遍：让位给预取的那一段失败时，用户看到的必须是和现场合成
   * 完全相同的那句话，否则同一段音频只因「谁先发了请求」而给出不同报错。
   */
  private requestFailure(selectedSource: SpeechSource): string {
    return selectedSource === SpeechSource.Edge ? 'Edge 语音连接失败' : '自定义语音请求失败';
  }

  /**
   * 在线合成失败 → 用户文案（超时优先，与 L384-389 的两个 catch 一一对应）。
   *
   * 只给**预取交接**用：它没有自己的 `speak()` 栈帧，只能把失败翻译成同一个文案
   * 再交给 `fail()`。前台路径仍就地处理，保持与 Kotlin 相同的分支形状。
   */
  private synthesisFailure(error: unknown, selectedSource: SpeechSource): string {
    if (error instanceof TimeoutError) return '在线语音连接超时';
    return this.requestFailure(selectedSource);
  }

  /**
   * L359-394 `buildClip()` 的在线分支（Edge / Custom）—— `speak()` 与预取共用。
   *
   * 只负责「拿到字节 → 落一个临时文件」，返回该路径；校验、入缓存、起播由
   * `storeClip()` / `cacheAndPlay()` 负责，失败的临时文件由调用方的 `finally` 删。
   * 复用同一份实现是刻意的：预取拿到的文件和正常起播拿到的文件必须走**同一套**
   * 鉴权、超时与落盘逻辑，否则预取产物与缓存里的条目会不是同一种东西。
   */
  private async synthesizeRemote(key: SpeechClip): Promise<string> {
    const custom = this.customService;
    const text = key.text;
    const voice =
      this.edgeVoices.find((item) => item.name === key.voice) ??
      (key.voice.trim() === ''
        ? null
        : {
            name: key.voice,
            locale: key.voice.slice(0, Math.max(key.voice.lastIndexOf('-'), 0)),
            label: key.voice,
          }) ??
      automaticEdgeVoice(speechLocale(text) ?? 'zh');
    const bytes = await withTimeout(SYNTHESIS_TIMEOUT_MS, async () =>
      key.source === SpeechSource.Edge
        ? this.deps.network.edge(text, voice, key.pace, key.pitch)
        : // 与 Kotlin 的 `network.custom(clip.text, custom, clip.pace)` 等价：
          // `clipFor()` 用 `this.rate` 快照 pace，且换语速一定先 `cancelSpeech()` 作废在飞的预取，
          // 所以任何「还会被采纳」的键都满足 `key.pace === this.rate`。
          this.deps.network.custom(text, custom, this.rate),
    );
    const output = await this.deps.files.createTemp('.mp3');
    try {
      await this.deps.files.write(output, bytes);
    } catch (error) {
      await this.deps.files.delete(output).catch(() => undefined);
      throw error;
    }
    return output;
  }

  /** Advance after either direct speech or file playback finishes. */
  private completeChunk(): void {
    this.wanted = null;
    this.wantedDeferred = false;
    const text = this.currentParagraph()?.text ?? '';
    if (this.chunkEnd < text.length) {
      this.resumeOffset = this.chunkEnd;
      this.resumeTime = 0;
      void this.speak();
    } else {
      this.advance();
    }
  }

  /** L307-320 `cacheAndPlay(key, file)`。 */
  private async cacheAndPlay(key: SpeechClip, path: string): Promise<void> {
    if (!(await this.storeClip(key, path))) {
      this.fail('朗读请求失败');
      return;
    }
    await this.playClip(path, key);
  }

  /**
   * `cacheAndPlay` 的校验 + 入缓存 + 淘汰部分（L307-318），起播留给调用方。
   *
   * 预取与正常起播共用这一段，所以两边写进 `audioCache` 的条目形状完全一致，
   * 自动推进时的命中判定不会出现「预取的入不了、入缓存的又 miss」。
   * 校验不通过时自己删文件并返回 `false`。
   */
  private async storeClip(key: SpeechClip, path: string): Promise<boolean> {
    const length = await this.deps.files.length(path);
    if (length <= 0) {
      await this.deps.files.delete(path).catch(() => undefined);
      return false;
    }
    const previous = this.audioCache.get(key);
    this.audioCache.delete(key);
    this.audioCache.set(key, path);
    if (previous !== undefined && previous !== path) await this.deps.files.delete(previous).catch(() => undefined);
    while (this.audioCache.size > AUDIO_CACHE_LIMIT || (await this.cacheBytes()) > AUDIO_CACHE_BYTES) {
      const first = this.audioCache.entries().next();
      if (first.done === true) break;
      const [firstKey, firstPath] = first.value;
      if (firstPath === path) break;
      this.audioCache.delete(firstKey);
      await this.deps.files.delete(firstPath).catch(() => undefined);
    }
    return true;
  }

  private async cacheBytes(): Promise<number> {
    let total = 0;
    for (const path of this.audioCache.values()) total += await this.deps.files.length(path);
    return total;
  }

  /**
   * L322-353 `playClip(file)` + L468-489 `playClip(clip, file)` 的「命中已备好的第二播放器」分支。
   *
   * 命中时**直接接管**那个播放器：不再 `create()`、也不再 `setDataSource()` ——
   * 这正是「一次消费、不重开文件」的全部含义。没命中（未备好 / 已失败 / 身份不符）
   * 就退回原路径，一个分支不多。
   */
  private async playClip(
    path: string,
    key?: SpeechClip,
    releaseSystem: (() => Promise<void> | void) | null = null,
  ): Promise<void> {
    const matched = key === undefined ? null : this.takePreparedNext(key);
    this.closeMedia();
    this.systemClipRelease = releaseSystem;
    let player: SpeechClipPlayer;
    try {
      player = matched?.player ?? this.deps.players.create();
    } catch (error) {
      this.closeMedia();
      throw error;
    }
    this.mediaPlayer = player;
    let duration: number;
    if (matched !== null) {
      // 命中的记录一定 `ready`（`takePreparedNext` 的判据），文件早已 open 完 ——
      // 这里绝不再 `setDataSource()` 一次。
      duration = Math.max(Number.isFinite(matched.duration) ? matched.duration : 0, 1);
    } else {
      try {
        duration = await player.setDataSource(path);
        if (releaseSystem !== null && (!Number.isFinite(duration) || duration <= 0)) {
          throw new Error('System speech audio has no valid duration');
        }
      } catch (error) {
        // A stale open must not stop or restart a replacement clip.
        if (this.mediaPlayer === player) {
          this.closeMedia();
          if (releaseSystem !== null) throw error;
          this.fail('无法播放语音音频');
        }
        return;
      }
    }
    // 等待期间被 `cancelSpeech()` / 新起播换掉：只释放自己的句柄，绝不去碰新片段。
    if (this.mediaPlayer !== player) {
      if (matched !== null) this.releasePrepared(matched);
      else if (releaseSystem === null) player.release();
      return;
    }
    if (matched !== null) {
      matched.duration = Math.max(Number.isFinite(duration) ? duration : 0, 1);
      duration = matched.duration;
    }
    this.mediaReady = true;
    const position = this.seekFromEnd ? duration + this.resumeTime : this.resumeTime;
    this.seekFromEnd = false;
    this.seekWithinChapter(position, true, duration);
    // A carried seek may already have opened another chunk.
    if (this.mediaPlayer !== player || !this.state.playing) return;
    player.onCompletion(() => {
      if (this.mediaPlayer !== player || !this.state.playing) return;
      this.completeChunk();
    });
    player.onExternalPause?.(() => {
      // WKWebView 可能只发元素暂停而没有媒体按键；不把它当作显式锁屏 Pause。
      if (this.mediaPlayer === player && this.state.playing) this.pause();
    });
    player.onError(() => {
      if (this.mediaPlayer !== player) return;
      this.fail('无法播放语音音频');
    });
    try {
      await player.start();
    } catch (error) {
      // 只有仍是当前播放器时才报错 —— 旧播放器的迟到 reject 不许打断新起的那一段。
      if (this.mediaPlayer === player) {
        if (releaseSystem !== null) {
          this.closeMedia();
          throw error;
        }
        this.fail('无法播放语音音频');
      }
      return;
    }
    // `start()` 期间可能被 `cancelSpeech()` 关掉播放器：只有它仍是当前播放器才预取。
    if (this.mediaPlayer === player) {
      // L482 `update { copy(buffering = null) }`：真正起播了，面板不该再显示「正在准备语音」。
      this.clearBuffering();
      this.prefetchChapter();
      this.prefetchNextClip();
    }
  }

  /**
   * L304-317 `prefetchChapter()` 的章节数据部分。
   *
   * 与 Kotlin 的差异（本批刻意收窄）：只把 loader 的 Promise 记忆下来，
   * **不**在这里 `prefetchClip(first, 0)` —— 预取音频片段留给后续批次。
   */
  private prefetchChapter(): void {
    const chapter = this.state.chapter;
    if (chapter === null) return;
    const loader = this.nextChapter;
    if (loader === null || this.state.timer === -1 || this.prefetchedChapter !== null) return;
    if (!this.state.playing || this.waitingForChapter) return;
    if (this.state.paragraph !== chapter.paragraphs.length - 1) return;
    // L282-291：只有当「末段已到最后一个 chunk」时 `prefetchNextClip()` 才落到 `prefetchChapter()`。
    if (this.chunkEnd < (this.currentParagraph()?.text.length ?? 0)) return;
    this.prefetchedChapter = {
      chapter,
      loader,
      generation: this.playbackGeneration,
      load: this.loadNextChapter(chapter, loader),
    };
  }

  /** L319-330 `loadNextChapter(...)`：把 reject 收进 `Result`，预取阶段绝不 `fail()`。 */
  private async loadNextChapter(
    chapter: ListeningChapter,
    loader: (chapter: ListeningChapter) => Promise<ListeningChapter | null>,
  ): Promise<ChapterLoad> {
    try {
      return { ok: true, chapter: await withTimeout(NEXT_CHAPTER_TIMEOUT_MS, () => loader(chapter)) };
    } catch (error) {
      return { ok: false, timeout: error instanceof TimeoutError };
    }
  }

  /** L681 `prefetchedChapter = null` + L679 `preload?.await()`：同一 Promise 只取一次。 */
  private takePrefetched(
    chapter: ListeningChapter,
    loader: (chapter: ListeningChapter) => Promise<ListeningChapter | null>,
  ): Promise<ChapterLoad> | null {
    const memo = this.prefetchedChapter;
    if (memo === null) return null;
    this.prefetchedChapter = null;
    if (memo.chapter !== chapter || memo.loader !== loader || memo.generation !== this.playbackGeneration) return null;
    return memo.load;
  }

  /** L751-752 / L811-812 `prefetchedChapter?.cancel(); prefetchedChapter = null`。 */
  private invalidatePrefetch(): void {
    this.prefetchedChapter = null;
  }

  /* ══════════════ L282-317 / L296-302 片段音频预取 ══════════════ */

  /**
   * L282-294 `prefetchNextClip()`：当前这一段还在播，就把**接下来要播的那一段**备好。
   *
   * 两跳：本段还有下一块 → 预取本段下一块；本段已是最后一块 → 预取下段开头；
   * 本章已是最后一段 → 交给 `prefetchChapter()`（章节数据，本文件既有的那条路）。
   */
  private prefetchNextClip(): void {
    const snapshot = this.state;
    const chapter = snapshot.chapter;
    const current = this.currentParagraph()?.text;
    if (chapter === null || current === undefined || !snapshot.playing) return;
    if (this.waitingForChapter) return;
    const sameParagraph = this.chunkEnd < current.length;
    if (sameParagraph) {
      this.prefetchClip(current, this.chunkEnd, chapter, snapshot.paragraph, this.chunkEnd);
      return;
    }
    const following = chapter.paragraphs[snapshot.paragraph + 1]?.text;
    if (following === undefined) {
      // L288-291 `upcomingClip = null; prefetchChapter()`：本章没有「下一段」了，
      // 已 open 的那个播放器也没有归属，立刻还回去（不让它悬到改动之后）。
      this.upcoming = null;
      this.closePreparedNext();
      this.prefetchChapter();
      return;
    }
    this.prefetchClip(following, 0, chapter, snapshot.paragraph + 1, 0);
  }

  /**
   * L296-302 `prefetchClip(text, start)` + L498-502 `prepareNextPlayer`。
   *
   * 两条路分工：
   *   · **文件**（本方法）—— 产物走与正常起播完全相同的 `synthesizeRemote()` /
   *     `storeClip()`（同一套鉴权、超时、校验、缓存淘汰），自动推进时 `speak()` 在
   *     `audioCache` 里命中它，不会二次合成；
   *   · **播放器**（`prepareNextPlayer`）—— 仅当 `players.supportsPreloading === true`
   *     时，才用第二个独立播放器 `create()` + `setDataSource()` 把文件提前 open 好，
   *     自动推进时由 `playClip()` 接管它，不再重开文件。
   *
   * 没有该能力的宿主（以及永远没有 `setNextMediaPlayer` 的 Web / iOS 端口）只走文件那条路，
   * 行为与之前逐字相同。
   */
  private prefetchClip(
    text: string,
    start: number,
    chapter: ListeningChapter,
    paragraph: number,
    offset: number,
  ): void {
    if (this.released) return;
    // System 路保持平台原有路径（浏览器不产出音频文件），不参与片段预取。
    if (this.source === SpeechSource.System) return;
    const end = speechChunkEnd(text, start, CLIP_LIMIT);
    const key = this.clipFor(text, start, end);
    const already = this.upcoming;
    if (
      already !== null &&
      already.chapter === chapter &&
      already.paragraph === paragraph &&
      already.offset === offset &&
      sameClip(already.key, key)
    ) {
      // 文件已经备好（`prepareNextPlayer` 幂等，同一作用域不会开第二个播放器）：
      // 上一次 open 可能还没轮到或已失败，这里补一次机会。
      if (already.path !== null) {
        this.prepareNextPlayer(
          { key, chapter, paragraph, offset, generation: already.generation },
          already.path,
        );
      }
      return;
    }
    // 换了一块：上一份预取作废（在飞的 Promise 由 commit 时的身份校验丢弃）。
    this.upcoming = null;
    const cached = this.audioCache.get(key);
    if (cached !== undefined) {
      this.upcoming = {
        key,
        chapter,
        paragraph,
        offset,
        generation: this.playbackGeneration,
        pending: false,
        path: cached,
      };
      this.prepareNextPlayer({ key, chapter, paragraph, offset, generation: this.playbackGeneration }, cached);
      return;
    }
    const entry: PrefetchedClip = {
      key,
      chapter,
      paragraph,
      offset,
      generation: this.playbackGeneration,
      pending: true,
      path: null,
    };
    this.upcoming = entry;
    void this.buildPrefetched(entry);
  }

  /**
   * 预取的那一个 Promise（Kotlin L370-393 的协程体 + L397-417 `completeBuild` / `failBuild`）。
   *
   * 三处刻意与正常起播不同：
   *   ① 失败**默认静默** —— 后台推测性预取不 `fail()`；但若前台此刻正**等它起播**
   *      （`speak()` 让位，见 `wantedDeferred`），则由 `abandonPrefetch()` 交回与
   *      现场合成完全相同的失败语义 —— 否则 `playing=true` + `buffering` 会永久悬住；
   *   ② 每次都重新核对身份（`currentPrefetch()` = `upcoming === entry` + 播放代次 + 章节）——
   *      手动 seek / 换源 / 换音色 / 暂停 / 停止 / 释放之后，旧结果一律丢弃；
   *   ③ 迟到的临时文件在 `finally` 里删 —— 被丢弃的产物不会留在磁盘上。
   */
  private async buildPrefetched(entry: PrefetchedClip): Promise<void> {
    let path: string | null = null;
    try {
      path = await this.synthesizeRemote(entry.key);
      if (!this.currentPrefetch(entry)) return;
      const stored = await this.storeClip(entry.key, path);
      const output = path;
      path = null;
      if (!stored) {
        // 无效音频（0 字节 / 读不出长度）：`storeClip()` 已删文件。等它起播的前台
        // 必须收到与现场 `cacheAndPlay()` 同一条文案（Kotlin L399-402 `failBuild`）。
        this.abandonPrefetch(entry, '朗读请求失败');
        return;
      }
      if (!this.currentPrefetch(entry)) {
        // 校验/入缓存期间被作废：文件已归 `audioCache` 管理，不当作迟到临时文件删。
        return;
      }
      entry.pending = false;
      entry.path = output;
      // L407 `if (wantedClip == build.clip) playClip(build.clip, file)`：`speak()` 当时
      // 把起播让给了这一个预取（`wantedDeferred`），产物到了就由这里起播，不多不少一次。
      // 判据与失败路径共用 `deferredHandoff()`，成功/失败对「是不是同一段」的定义只有一个。
      if (this.deferredHandoff(entry)) {
        this.wantedDeferred = false;
        // 立刻就要起播这一段：不必再开第二播放器（那一个只会马上被换掉）。
        await this.playClip(output, entry.key);
        return;
      }
      // L408 `else if (upcomingClip == build.clip) prepareNextPlayer(build.clip, file)`：
      // 产物落盘后开第二播放器（不支持预 loading 的宿主这里是 no-op）。
      this.prepareNextPlayer(entry, output);
    } catch (error) {
      // 预取失败不冒泡（Kotlin 同样只在真正播到这一段时才报文案）——
      // 但「前台正在等它」的那一种情况例外，见 `abandonPrefetch()`。
      this.abandonPrefetch(entry, this.synthesisFailure(error, entry.key.source));
    } finally {
      if (path !== null) await this.deps.files.delete(path).catch(() => undefined);
    }
  }

  /** `upcoming === entry` + 代次 + 章节：预取产物此刻是否还属于「下一段」。 */
  private currentPrefetch(entry: PrefetchedClip): boolean {
    return this.upcoming === entry && entry.generation === this.playbackGeneration && this.state.chapter === entry.chapter;
  }

  /**
   * 在飞的预取失败：先**撤销**它（否则 `speak()` 会继续把起播让给一个永远不会
   * resolve 的 Promise，`buffering` 永久悬住），再按身份决定是否报错。
   *
   * 判据是「完全同一个目标」：`wantedDeferred` 仍为真、预取记录仍是当前那一个、
   * 代次/章节/段/偏移全部未变、且 `wanted` 的键相同。任一项不符 —— 后台推测性
   * 预取失败或迟到的失败 —— 保持静默。
   *
   * 报错走 `fail()`（= Kotlin `failBuild` → `fail`）：`pause()` 同时把
   * `playing/buffering` 一起收敛，且 `cancelSpeech()` 会作废其余在飞的预取，
   * 不会有旧文案压过新片段。
   */
  private abandonPrefetch(entry: PrefetchedClip, message: string): void {
    const deferred = this.deferredHandoff(entry);
    // 失败的那一份不能再被 `speak()` 当作「正在预取」而继续让位 —— 下一次
    // `speak()` 必须像 `pendingAudio == null` 那样自己合成（Kotlin L278）。
    if (this.upcoming === entry) this.upcoming = null;
    if (deferred) this.fail(message);
  }

  /**
   * 前台是否正把起播让给这一份预取 ——「精确当前」的五项判据。
   *
   * 段/偏移与 `key` 都核对：`speak()` 之后用户又跳走（`seek` / `moveParagraph`）
   * 会让 `wanted` 与 `chunkStart/chunkEnd` 一起变，失败因此不会误报到新片段上。
   */
  private deferredHandoff(entry: PrefetchedClip): boolean {
    if (!this.wantedDeferred || !this.state.playing) return false;
    if (this.upcoming !== entry) return false;
    if (entry.generation !== this.playbackGeneration) return false;
    if (this.state.chapter !== entry.chapter) return false;
    if (entry.paragraph !== this.state.paragraph) return false;
    if (entry.offset !== this.chunkStart) return false;
    const wanted = this.wanted;
    return wanted !== null && sameClip(wanted, entry.key);
  }

  /** L803-807 `closeNextMedia()` 的文件侧：丢下已备好的下一段，起播逻辑下次再预取。 */
  private invalidateClipPrefetch(): void {
    this.upcoming = null;
  }

  /* ══════════════ L430-466 / L498-523 第二播放器（next-player） ══════════════ */

  /**
   * L498-502 `prepareNextPlayer(clip, file)` —— 用一个**独立**的第二播放器提前 open
   * 下一段的文件，让自动推进时省掉 `create()` + `setDataSource()` 的开销。
   *
   * 与 Kotlin 的分工差异（本批刻意收窄，属于「端口能力缺口」而非行为漂移）：
   *   · 只有 `players.supportsPreloading === true` 的宿主才会走到这里；没有该能力
   *     （含全部既有 TTS 适配器与 web-mock）时**一个播放器都不建**，行为逐字不变；
   *   · 不做 `setNextMediaPlayer` 的原子挂接 —— 那需要原生 `MediaPlayer`，本端口没有，
   *     所以**不承诺无缝/近无缝衔接**：接缝上仍是「上一段结束 → 下一段 start()」。
   *     这是 iOS/Web 端口的固有缺口，不靠 TS 侧「假装」补齐。
   *
   * 身份校验（`sameScope`）保证同一作用域只 open 一次；失败/被关闭的记录不会复活
   * （等下一次 `prefetchClip` 换作用域时重建）。
   */
  private prepareNextPlayer(scope: ClipScope, path: string): void {
    if (!supportsPreloading(this.deps.players)) return;
    // L300 只在「当前这一段还在播」时 prepare：暂停/定时停止之后不再占第二个播放器。
    if (!this.state.playing || this.released) return;
    if (scope.generation !== this.playbackGeneration) return;
    if (this.state.chapter !== scope.chapter) return;
    const existing = this.prepared;
    // 同一作用域只 open 一次（失败的记录也留着，等下一次换作用域时重建 —— Kotlin
    // `if (nextMedia?.clip == clip) return` 同款早退）。
    if (existing !== null && sameScope(existing, scope)) return;
    this.closePreparedNext();
    const player = this.deps.players.create();
    let open: Promise<number>;
    try {
      open = player.setDataSource(path);
    } catch {
      // 同步抛（某些宿主实现）：按「准备失败」处理，不动当前播放器。
      try {
        player.release();
      } catch {
        // 已释放句柄，忽略。
      }
      return;
    }
    const entry: PreparedNextClip = {
      key: scope.key,
      chapter: scope.chapter,
      paragraph: scope.paragraph,
      offset: scope.offset,
      generation: scope.generation,
      path,
      player,
      open,
      ready: false,
      failed: false,
      claimed: false,
      released: false,
      duration: 0,
    };
    this.prepared = entry;
    // `.then/.catch` 两条路都先查归属：迟到的结果不许影响此刻正在播的那一段。
    void entry.open
      .then((duration) => {
        if (this.isStalePrepared(entry)) return;
        entry.ready = true;
        entry.duration = Math.max(Number.isFinite(duration) ? duration : 0, 1);
        // L439-441 `setOnPreparedListener`：`nextMedia?.player` 才轮到挂接。
        // 本端口没有 `setNextMediaPlayer`，所以这里只把 ready 记下来，起播让给 playClip。
      })
      .catch(() => {
        // L452-459 `setOnErrorListener`：`nextMedia?.player === failed` →
        // `closeNextMedia()` + 丢缓存条目。**先查归属**：
        // 已关掉的记录（release 之后才 reject）直接忽略，绝不 `fail()`
        // 到此刻正在播的新片段上，也绝不去 `stop()` 它。
        if (entry.released || this.prepared !== entry) return;
        entry.failed = true;
        this.closePreparedNext();
      });
  }

  /**
   * L469-479 `playClip` 的「命中 `nextMedia`」分支：把已备好的播放器**取走一次**。
   *
   * 身份五元组 + 代次全等、且 `ready`（`player.setDataSource()` 已 resolve）才取；
   * 取走后 `this.prepared = null`，同一个播放器绝不会被消费第二次 ——
   * 「一次消费、不重开文件」是结构保证，不靠计数器。
   *
   * 还在 `prepareAsync()` 中（`ready === false`）时**不**等它：真实宿主的字节解析
   * 可能很慢，自动续段不能被一个纯优化卡住 —— 走既有回退路径（现场 `create()` +
   * `setDataSource()`），已备的那一个在这里释放掉。
   */
  private takePreparedNext(key: SpeechClip): PreparedNextClip | null {
    const entry = this.prepared;
    if (entry === null) return null;
    if (
      !entry.ready ||
      entry.failed ||
      entry.released ||
      entry.generation !== this.playbackGeneration ||
      this.state.chapter !== entry.chapter ||
      entry.paragraph !== this.state.paragraph ||
      entry.offset !== this.chunkStart ||
      !sameClip(entry.key, key)
    ) {
      this.closePreparedNext();
      return null;
    }
    this.prepared = null;
    entry.claimed = true;
    return entry;
  }

  /**
   * 迟到的 `open` 结果是否已经与「下一段」无关。
   *
   * `claimed`（已被 `playClip` 取走）不算失效 —— 那时归属已经转给播放流程，
   * 由 `playClip` 自己的 `mediaPlayer !== player` 判据负责。
   */
  private isStalePrepared(entry: PreparedNextClip): boolean {
    if (entry.released || entry.failed) return true;
    if (entry.claimed) return false;
    return entry.generation !== this.playbackGeneration || this.prepared !== entry;
  }

  /** 单个句柄释放（幂等）。 */
  private releasePrepared(entry: PreparedNextClip): void {
    if (entry.released) return;
    entry.released = true;
    entry.ready = false;
    try {
      entry.player.release();
    } catch {
      // `MediaPlayer.release()` 对已释放句柄会抛：迟到的释放路径上吞掉。
    }
  }

  /**
   * L515-523 `closeNextMedia()`：丢掉「下一段」。
   *
   * 所有会改变「下一段是谁 / 还播不播」的路径都收敛到 `cancelSpeech()`，由它调用本方法：
   * 手动 seek / 换段 / 换源 / 换音色 / 换语速 / 暂停 / 停止 / 切换 / 释放 /
   * 定时到点 / 预取失败。已 `claimed` 的记录不在 `this.prepared` 里，因此不会误伤
   * 正在起播的那一个。
   */
  private closePreparedNext(): void {
    const entry = this.prepared;
    this.prepared = null;
    if (entry !== null) this.releasePrepared(entry);
  }

  /** L355-364 `skipSeconds(seconds)`。 */
  skipSeconds(seconds: number): void {
    if (this.state.chapter === null || this.state.finished || this.waitingForChapter) return;
    // L525-539 `skipSeconds` 里 `linkedPlayer` 的那两行：手动跳转后「下一段」要重新判定，
    // 已 open 的第二播放器先关掉（新位置起播后会重新预取/prepare 一个）。
    this.closePreparedNext();
    const player = this.mediaPlayer;
    const millis = Math.min(Math.max(seconds, -SKIP_SECONDS_LIMIT), SKIP_SECONDS_LIMIT) * 1000;
    if (player === null || !this.mediaReady) {
      this.resumeTime = Math.min(Math.max(this.resumeTime + millis, -RESUME_TIME_MS), RESUME_TIME_MS);
    } else {
      this.seekWithinChapter(player.currentPosition() + millis, false);
    }
  }

  /** L366-398 `seekWithinChapter(position, playOnSeek)`。 */
  private seekWithinChapter(position: number, playOnSeek: boolean, knownDuration?: number): void {
    const player = this.mediaPlayer;
    if (player === null) return;
    const chapter = this.state.chapter;
    if (chapter === null) return;
    const paragraph = this.state.paragraph;
    const length = this.currentParagraph()?.text.length ?? 0;
    const duration = Math.max(knownDuration ?? player.duration(), 1);
    const hasNext = this.chunkEnd < length || paragraph < chapter.paragraphs.length - 1;
    const hasPrevious = this.chunkStart > 0 || paragraph > 0;
    if (position >= duration && hasNext) {
      const sameParagraph = this.chunkEnd < length;
      void this.moveClip(
        sameParagraph ? paragraph : paragraph + 1,
        sameParagraph ? this.chunkEnd : 0,
        position - duration,
        false,
      );
      return;
    }
    if (position < 0 && hasPrevious) {
      const target = this.chunkStart === 0 ? paragraph - 1 : paragraph;
      const text = chapter.paragraphs[target]?.text ?? '';
      const limit = target === paragraph ? this.chunkStart : text.length;
      let start = 0;
      let end = speechChunkEnd(text, start, CLIP_LIMIT);
      while (end < limit) {
        start = end;
        end = speechChunkEnd(text, start, CLIP_LIMIT);
      }
      void this.moveClip(target, start, position, true);
      return;
    }
    const safe = Math.min(Math.max(position, 0), duration - 1);
    this.resumeTime = safe;
    if (safe > 0 || !playOnSeek) player.seekTo(safe, 'closest');
  }

  /** L400-410 `moveClip(paragraph, offset, position, fromEnd)`。 */
  private async moveClip(paragraph: number, offset: number, position: number, fromEnd: boolean): Promise<void> {
    this.closeMedia();
    this.resumeOffset = offset;
    this.resumeTime = position;
    this.seekFromEnd = fromEnd;
    if (this.state.paragraph !== paragraph) {
      this.update({ paragraph });
      this.rememberCursor();
    }
    await this.speak();
  }

  /** L412-417 `closeMedia()`。 */
  private closeMedia(): void {
    const player = this.mediaPlayer;
    this.mediaPlayer = null;
    this.mediaReady = false;
    const release = this.systemClipRelease;
    this.systemClipRelease = null;
    try {
      player?.release();
    } finally {
      if (release !== null) this.releaseSystemClip(release);
    }
  }

  private releaseSystemClip(release: () => Promise<void> | void): void {
    void Promise.resolve().then(release).catch(() => undefined);
  }

  /* ══════════════ L419-473 选择器 ══════════════ */

  /** L419-427 `selectSource(value)`。 */
  selectSource(value: SpeechSource): void {
    if (this.source === value) return;
    this.pause();
    this.sourceValue = value;
    this.resumeTime = 0;
    this.seekFromEnd = false;
    this.update({ error: null });
    this.prepare();
  }

  /** L429-432 `selectEdgeVoice(value)`。 */
  selectEdgeVoice(value: string): void {
    this.edgeVoiceValue = value;
    void this.restartSpeech();
  }

  /** L434-437 `availableEdgeVoices()`。 */
  async availableEdgeVoices(): Promise<readonly EdgeVoice[]> {
    if (this.edgeVoices.length === 0) this.edgeVoices = await this.deps.network.voices();
    return this.edgeVoices;
  }

  /** L439-446 `configureCustomVoice(value)`。 */
  configureCustomVoice(value: CustomVoiceService): void {
    if (!customVoiceServiceValid(value)) throw new Error('require failed: value.valid()');
    this.pause();
    this.customServiceValue = value;
    for (const path of this.audioCache.values()) void this.deps.files.delete(path).catch(() => undefined);
    this.audioCache.clear();
    this.update({ error: null });
  }

  /** L448-455 `availableVoices(refresh)`。 */
  availableVoices(refresh = false): readonly TtsVoice[] {
    if (refresh) this.voiceInventory = null;
    if (!this.state.engineReady) return [];
    if (this.voiceInventory !== null) return this.voiceInventory;
    const cached = this.engineVoicesCache;
    this.voiceInventory = cached;
    return cached;
  }

  /** `tts.voices` 是 async 的，这里用上一次 `refreshVoices()` 的结果做同步快照（Kotlin 是同步 API）。 */
  private engineVoicesCache: readonly TtsVoice[] = [];

  /** 真正去引擎拉一次音色（Kotlin `tts?.voices` 同步返回，Web 需要 await）。 */
  async refreshVoices(): Promise<readonly TtsVoice[]> {
    try {
      const voices = await this.deps.engine.getVoices();
      this.engineVoicesCache = [...voices].sort((a, b) => {
        const byLocale = a.language.localeCompare(b.language);
        if (byLocale !== 0) return byLocale;
        return a.name.localeCompare(b.name);
      });
    } catch {
      this.engineVoicesCache = [];
    }
    this.voiceInventory = this.engineVoicesCache;
    return this.engineVoicesCache;
  }

  /** L457-460 `selectVoice(name)`。 */
  selectVoice(name: string): void {
    this.voiceNameValue = name;
    this.systemFilePlaybackFailed = false;
    void this.restartSpeech();
  }

  /** L462-466 `setSpeech(speed, voicePitch)`。 */
  setSpeech(speed: number, voicePitch: number): void {
    this.rate = validSpeechValue(speed);
    this.pitch = validSpeechValue(voicePitch);
    void this.restartSpeech();
  }

  /** L468-473 `restartSpeech()`。 */
  private async restartSpeech(): Promise<void> {
    if (!this.state.playing || this.waitingForChapter) return;
    const player = this.mediaPlayer;
    this.resumeTime = this.mediaReady && player !== null ? player.currentPosition() : this.resumeTime;
    this.cancelSpeech();
    await this.speak();
  }

  /* ══════════════ L475-535 章末推进 ══════════════ */

  /** L475-520 `advance()`。 */
  private advance(): void {
    const snapshot = this.state;
    const chapter = snapshot.chapter;
    if (chapter === null) return;
    this.closeMedia();
    this.resumeOffset = 0;
    this.resumeTime = 0;
    this.seekFromEnd = false;
    if (snapshot.paragraph === chapter.paragraphs.length - 1) {
      this.deps.prefs.remove(cursorKey(chapter));
      this.update({ finished: true });
      if (snapshot.timer === -1) {
        this.setTimer(0);
        this.pause();
        return;
      }
      this.waitingForChapter = true;
      const loader = this.nextChapter;
      if (loader === null) {
        this.chapterTimeoutHandle = this.deps.scheduler.post(CHAPTER_TIMEOUT_MS, () => {
          this.chapterTimeoutHandle = null;
          this.finishBook();
        });
        this.update({ completion: snapshot.completion + 1 });
        return;
      }
      // L676 `update { copy(buffering = "正在加载下一章") }` —— **只在有 loader 的这一支**：
      // 没有 loader 时是「等外部（UI）调 `continueWith`」，面板该显示「本章已播完」而不是
      // 「正在加载下一章」（Kotlin 的 if/else 正是这么分的）。收敛路径与 Kotlin 一致：
      // 拿到下一章 → `play()` → `speak()` 改写成「正在准备语音」→ 起播清空；
      // 拿不到 / 失败 / 定时停止 → `finishBook()` / `fail()` → `pause()` 一并清空。
      this.update({ buffering: '正在加载下一章' });
      void (async () => {
        // L677-679：命中预取就只 await 那**一个** Promise，不再调一次 loader。
        const preloaded = this.takePrefetched(chapter, loader);
        const result = preloaded === null ? null : await preloaded;
        if (!this.awaitingChapter(chapter)) return;
        let next: ListeningChapter | null;
        if (result === null) {
          try {
            next = await withTimeout(NEXT_CHAPTER_TIMEOUT_MS, () => loader(chapter));
          } catch (error) {
            if (error instanceof TimeoutError) {
              next = null;
            } else if (this.awaitingChapter(chapter)) {
              this.fail('下一章加载失败');
              return;
            } else {
              return;
            }
          }
        } else if (!result.ok) {
          // 预取阶段吞掉的失败，到真正自动续章时才报（Kotlin `result.isFailure → fail(...)`）。
          if (!result.timeout) {
            this.fail('下一章加载失败');
            return;
          }
          next = null;
        } else {
          next = result.chapter;
        }
        if (!this.awaitingChapter(chapter)) return;
        if (next === null || next.paragraphs.length === 0) this.finishBook();
        else await this.play(next, 0, this.rate, this.pitch, loader);
      })();
      return;
    }
    this.update({ paragraph: snapshot.paragraph + 1 });
    this.rememberCursor();
    if (this.gapMillis === 0) {
      void this.speak();
      return;
    }
    this.gapHandle = this.deps.scheduler.post(this.gapMillis, () => {
      this.gapHandle = null;
      if (this.state.playing) void this.speak();
      // 定时/暂停让这一段不再继续：已 open 的下一段播放器没有意义，立刻还回去。
      else this.closePreparedNext();
    });
  }

  /** L522-523 `internal fun awaitingChapter(chapter: ListeningChapter)` —— `internal`，模块内可见。 */
  awaitingChapter(chapter: ListeningChapter): boolean {
    return this.waitingForChapter && this.state.chapter === chapter;
  }

  /** L525-528 `continueWith(chapter, speed, pitch)`。 */
  async continueWith(chapter: ListeningChapter, speed: number, pitch: number): Promise<void> {
    if (!this.waitingForChapter) return;
    if (this.state.chapter?.bookKey !== chapter.bookKey) return;
    if (chapter.paragraphs.length === 0) this.finishBook();
    else await this.play(chapter, 0, speed, pitch);
  }

  /** L530-535 `finishBook()`。 */
  finishBook(): void {
    if (!this.waitingForChapter) return;
    this.waitingForChapter = false;
    this.setTimer(0);
    this.pause();
  }

  /** L537 `moveParagraph(delta) = seek(state.paragraph + delta)`。 */
  moveParagraph(delta: number): void {
    this.seek(this.state.paragraph + delta);
  }

  /** L539-551 `seek(paragraph)`。 */
  seek(paragraph: number): void {
    const snapshot = this.state;
    const chapter = snapshot.chapter;
    if (chapter === null) return;
    if (paragraph < 0 || paragraph >= chapter.paragraphs.length) return;
    this.cancelSpeech();
    this.waitingForChapter = false;
    this.resumeOffset = 0;
    this.resumeTime = 0;
    this.seekFromEnd = false;
    this.update({ paragraph, error: null, finished: false });
    this.rememberCursor();
    if (snapshot.playing) void this.speak();
  }

  /** L553-562 `setTimer(minutes)`。 */
  setTimer(minutes: number): void {
    if (this.timerHandle !== null) {
      this.deps.scheduler.cancel(this.timerHandle);
      this.timerHandle = null;
    }
    this.update({ timer: minutes });
    // L746-752：定时停止（-1）会作废已记忆的续章数据，避免「停在章末」后仍自动续章。
    if (minutes === -1) this.invalidatePrefetch();
    if (minutes > 0) {
      this.timerHandle = this.deps.scheduler.post(minutes * 60_000, () => {
        this.timerHandle = null;
        this.setTimer(0);
        this.pause();
      });
    }
  }

  /* ══════════════ 锁屏媒体会话（`TtsPlaybackService.kt:78-103`） ══════════════ */

  /**
   * Kotlin `TtsPlaybackService.kt:78-91` `startMediaSession()` —— 建会话 + 挂 `MediaSession.Callback`。
   *
   * 调用点只有一处：`play()` 里 `foreground.start(session)` 之前（Kotlin `onStartCommand`：
   * `if (requestedOwner != null) startMediaSession()` 然后才 `startForeground(...)`）。
   * 幂等：active 对应 Kotlin 的 `if (mediaSession != null) return`，所以
   * 「下一段 / 下一章 / 换段」这些**同一次前台服务生命周期内**的推进不会重绑 ——
   * 处理器因此跨片段存活。
   *
   * 只绑 Kotlin 真正 override 的六个动作（Kotlin `TtsPlaybackService.kt:81-88`）：
   *   `onPause` → `pauseFromMedia()`、`onStop` → `stop()`、`onSkipToNext` → `moveParagraph(1)`、
   *   `onSkipToPrevious` → `moveParagraph(-1)`、`onFastForward` → `skipSeconds(+15)`、
   *   `onRewind` → `skipSeconds(-15)`。
   *
   * **刻意不绑**（Kotlin 没有对应实现，不凭空造动作）：
   *   · `onPlay` —— 播放中不绑。iOS 仅在锁屏明确暂停后临时切换为 play/stop。
   *   · `onSeek`（`seekto`）—— `onSeekTo` 未被 override，`ACTION_SEEK_TO` 也不在掩码里，
   *     状态上报的是 `PLAYBACK_POSITION_UNKNOWN`；管理器里也没有「绝对毫秒」入口
   *     （`seekWithinChapter` 是私有的、且拿到的是**当前片段内**的位置，不是整章的毫秒）。
   *     因此锁屏拖动进度条不接线，`seekforward` / `seekbackward` 才是 Kotlin 的那两个键。
   */
  private startMediaSession(): void {
    if (this.mediaMode === 'active') return;
    this.mediaMode = 'active';
    this.deps.media.setHandlers({
      onPause: () => this.pauseFromMedia(),
      onStop: () => this.stop(),
      onNext: () => this.moveParagraph(1),
      onPrevious: () => this.moveParagraph(-1),
      onSeekForward: () => this.skipSeconds(MEDIA_SKIP_SECONDS),
      onSeekBackward: () => this.skipSeconds(-MEDIA_SKIP_SECONDS),
    });
    // Kotlin 服务在 `serviceStarted(id)` 之后订阅状态流并立刻 `publishMediaState(...)` 一次：
    // 绑定即上屏，不必等到下一次状态变化。
    this.syncMediaMetadata();
  }

  private pauseFromMedia(): void {
    if (this.mediaMode !== 'active') return;
    const { chapter, playing, finished } = this.state;
    const session = this.session;
    this.pausePlayback(true);
    // 暂停通知可能已让订阅者停止或切换播放，不得覆盖新的会话。
    if (this.mediaMode !== 'active' || this.session !== session) return;
    // 章末等待续章、尚未起播或宿主不支持 Play 时，不保留可能重读旧章的入口。
    if (chapter !== null && playing && !finished && this.deps.media.setPausedHandlers?.({
      onPlay: () => {
        if (this.mediaMode !== 'suspended' || this.session !== session || this.state.chapter !== chapter) return;
        // null 保留段落、分片和播放时间；原有前台确认和音频焦点检查仍然生效。
        void this.play(chapter, null, this.rate, this.pitch);
      },
      onStop: () => this.stop(),
    })) {
      this.mediaMode = 'suspended';
      return;
    }
    this.releaseMediaSession();
  }

  /**
   * Kotlin `TtsPlaybackService.kt:142-148` `onDestroy`：`scope.cancel()` + `mediaSession?.release()`。
   *
   * 调用点是 `pause()`（`stopService` 之后的 `onDestroy`）。两件事一起做，缺一不可：
   *   ① 解除全部动作 —— 否则 `stop()` 之后锁屏按钮仍然点得进一个已停的状态机；
   *   ② 清掉 metadata —— `release()` 之后通知 / 锁屏条目整体消失，标题不该继续挂着。
   */
  private releaseMediaSession(): void {
    if (this.mediaMode === 'inactive') return;
    this.mediaMode = 'inactive';
    this.mediaSignature = null;
    this.deps.media.setHandlers({});
    this.deps.media.setMetadata(null);
  }

  /**
   * Kotlin `TtsPlaybackService.kt:93-103` `publishMediaState(...)` + `:114-133` `notification(...)`
   * 的元数据那一半。
   *
   * Kotlin 每章只换一次 `MediaMetadata`（`state.map { Triple(chapter, playing, preparing) }
   * .distinctUntilChanged()`），标题取 `chapter.title`、副标题取 `chapter.bookTitle`；
   * 通知的 `contentTitle` 是书名、`contentText` 是章节标题。端口的字段契约
   * （`ttsMediaSession.ts:40-47`）把这三者落成 `title`=书名、`album`=章节标题、
   * `artist`=当前段落预览 —— 因此**章变 / 段变**都要重报，同一份内容不重复上报。
   */
  private syncMediaMetadata(): void {
    // 会话没建（= Kotlin `mediaSession == null`）：没有可写的面板，也不该在释放后复活它。
    if (this.mediaMode === 'inactive') return;
    const info = this.mediaMetadata();
    const signature = info === null ? null : JSON.stringify([info.title, info.artist, info.album]);
    if (signature === this.mediaSignature) return;
    this.mediaSignature = signature;
    this.deps.media.setMetadata(info);
  }

  /** 当前状态对应的锁屏元数据；没有章节（= `stop()` 之后）时为 `null`。 */
  private mediaMetadata(): TtsMediaMetadata | null {
    const chapter = this.state.chapter;
    if (chapter === null) return null;
    const text = (chapter.paragraphs[this.state.paragraph]?.text ?? '').trim();
    const preview = text.length > MEDIA_ARTIST_LIMIT ? `${text.slice(0, MEDIA_ARTIST_LIMIT)}…` : text;
    return { title: chapter.bookTitle, artist: preview, album: chapter.title };
  }

  /* ══════════════ L564-615 暂停 / 停止 / 释放 ══════════════ */

  /** L564 `pause() = pause(stopService = true)`。 */
  pause(stopService = true): void {
    this.pausePlayback(stopService);
    this.releaseMediaSession();
  }

  private pausePlayback(stopService: boolean): void {
    this.waitingForChapter = false;
    this.foregroundStarted = false;
    const player = this.mediaPlayer;
    if (this.mediaReady && player !== null) this.resumeTime = player.currentPosition();
    this.update({ playing: false, preparing: false, buffering: null });
    this.cancelSpeech();
    this.deps.focus.abandon();
    if (stopService) this.deps.foreground.stop();
  }

  /** L576-584 `stop()`。 */
  stop(): void {
    this.pause();
    this.setTimer(0);
    this.nextChapter = null;
    this.resumeOffset = 0;
    this.resumeTime = 0;
    this.seekFromEnd = false;
    this.update({ chapter: null, paragraph: 0, error: null, finished: false });
  }

  /** L586-595 `release()`。 */
  release(): void {
    this.released = true;
    this.stop();
    for (const path of this.audioCache.values()) void this.deps.files.delete(path).catch(() => undefined);
    this.audioCache.clear();
    void this.deps.engine.stop().catch(() => undefined);
  }

  /** L597-600 `fail(message)`。 */
  private fail(message: string): void {
    this.pause();
    this.update({ error: message });
  }

  /** L602-615 `cancelSpeech()`。 */
  private cancelSpeech(): void {
    this.utterance += 1;
    if (this.systemSynthesis !== null) {
      this.systemSynthesis = null;
      void this.deps.engine.cancelSynthesis?.().catch(() => undefined);
    }
    this.playbackGeneration += 1;
    this.invalidatePrefetch();
    // L803-807：手动 seek / 换源 / 换音色 / 换语速 / 暂停 / 停止 / 释放全会走到这里，
    // 因此片段预取只用挂在这一处就能全部失效（在飞的 Promise 靠代次丢弃）。
    this.invalidateClipPrefetch();
    // L803 `closeNextMedia()`：已 open 的第二播放器同样在这里释放 —— 代次自增让
    // 迟到的 `setDataSource` resolve/reject 全部认不出自己，绝不会影响新起的那一段。
    this.closePreparedNext();
    this.wanted = null;
    this.wantedDeferred = false;
    this.closeMedia();
    this.buildJob += 1;
    if (this.chapterTimeoutHandle !== null) {
      this.deps.scheduler.cancel(this.chapterTimeoutHandle);
      this.chapterTimeoutHandle = null;
    }
    if (this.gapHandle !== null) {
      this.deps.scheduler.cancel(this.gapHandle);
      this.gapHandle = null;
    }
    void this.deps.engine.stop().catch(() => undefined);
  }

  /** L617-619 `rememberCursor()`。 */
  private rememberCursor(): void {
    const snapshot = this.state;
    if (snapshot.chapter !== null) {
      this.deps.prefs.putInt(cursorKey(snapshot.chapter), snapshot.paragraph);
    }
  }

  /**
   * L482 / L573 / L769 `update { copy(buffering = null) }` 的共同点：**只有真的
   * 起播 / 换片段 / 暂停这条链才收敛 `buffering`**。写在同一个地方是为了让
   * 「清空」永远与 `wantedDeferred` 的撤销同一步发生 —— 只清一半就会留下
   * `playing=true` 且永久显示「正在准备语音」的那种悬住状态。
   */
  private clearBuffering(): void {
    if (this.state.buffering !== null) this.update({ buffering: null });
  }

  /** L624-626 `update(transform)`。 */
  private update(patch: Partial<ListeningState>): void {
    this.state = { ...this.state, ...patch };
    // Kotlin 服务对 `_state` 的收集（`TtsPlaybackService.kt:66-73`）：会话活着时，
    // 每次状态变化都可能换掉通知 / 锁屏上的书名与章节 —— 章变、段变都要跟着走。
    // `syncMediaMetadata()` 自带「同一份内容不重复上报」与「会话未建立就不写」两道门。
    this.syncMediaMetadata();
    for (const listener of [...this.listeners]) listener(this.state);
  }
}
