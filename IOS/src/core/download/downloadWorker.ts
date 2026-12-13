import { abortable } from './abortable';
import { shouldRetryZLibraryDownload } from '@core/source/zlibrary/zLibraryBookReference';
import { PUBLIC_NOVEL_SOURCE_IDS, zLibraryDownloadPageError } from '@core/source/sourceText';
import { DEFAULT_ACCEPT, DEFAULT_ACCEPT_LANG, DEFAULT_USER_AGENT } from '@core/source/zlibrary/network/zLibraryHttpClient';
import type { DownloadInfo } from '@core/source/downloadInfo';
import type { SourceResult } from '@core/source/sourceResult';
import { clearGuestNovelCheckpoint } from './guestNovelCheckpoint';
import { openNovelArchive } from './novelArchive';
/**
 * Download worker — port of Android `DownloadWorker.kt`.
 *
 * Streaming download with Range/If-Range resume, .resume metadata, 416 restart,
 * HTML error detection, ixdzs8 TXT archive preprocessing, real-format validation
 * and novel import bookkeeping.
 *
 * Platform adaptations:
 * - WorkManager CoroutineWorker → async function + Semaphore(2) + 32-slot task locks.
 * - OkHttp streaming body → platform HttpClient returns the full body; the 64KB
 *   chunk loop, progress cadence (300ms UI / 2000ms DB) and validation order are
 *   preserved over that buffer.
 * - Foreground notification (getForegroundInfo) is Android UI — no core equivalent.
 * - zlibrary OkHttp client (encrypted cookies / DiamWall / ZLibraryDns) is injected
 *   as `zlibraryHttp` by the platform; `withResponse` picks it by sourceId.
 * - Cross-host header stripping is a network interceptor on OkHttp; the exact
 *   header list is ported as `stripSensitiveHeadersOnCrossHost` and applied to the
 *   request before it is sent when the platform client exposes the final URL path.
 */

import type {
  FileSystemApi,
  HttpClient,
  HttpRequest,
  HttpResponse,
  HttpStreamResponse,
  SecureStore,
} from '@platform/interfaces';
import type {
  DownloadTaskRecord,
  DownloadTaskState,
  DownloadTaskStore,
} from './downloadTaskRepository';
import {
  DownloadStatePending,
  downloadingState,
  errorState,
  pausedState,
  successState,
} from './downloadState';
import type { DownloadProgressBroadcaster } from './downloadProgressBroadcaster';
import type { NovelDownloadStore } from './novelDownloadStore';
import { prepareNovelTextArchive } from './novelTextArchive';
import { validateDownloadFile, validateFileIntegrity } from '../data/downloadFileValidator';
import { validateTail, validator as transferValidator } from '../data/downloadTransferPolicy';
import { isWholeBookNovelSource, WHOLE_BOOK_NOVEL_SOURCE_IDS, type SearchBook } from './downloadRequest';
import { originalBookId } from './downloadManager';
import {
  DOWNLOADED_COVER_REQUEST_TIMEOUT_MS,
  findBetterDownloadedCover,
  type DownloadedCoverRequestOptions,
} from '@core/library/downloadedCover';
import { GENERIC_COVER_USER_AGENT } from '@core/library/genericCoverLoader';
import { probeImageSize } from '@core/parser/imageBytes';

/**
 * Kotlin `DownloadWorker.doWork(): Result` 的三种终态 + `Result.retry()`。
 *
 * ⚠️ 端口的 retry 这一档此前不存在 —— 而 Kotlin L362 / L371 两处都返回 `Result.retry()`
 * （前台受限且尝试 < 5；网络暂时中断且尝试 < 5）。少了它，任何网络抖动都会被写成
 * `FAILED` 永久失败，而 Android 会由 WorkManager 按退避重排（见 E216）。
 *
 * `downloadManager.ts` 的 `runWorker(...)` 只 await 不消费返回值，所以扩这一档是安全的；
 * 真正的重排由平台任务层按 retry 决定。
 */
export type DownloadWorkerResult = 'success' | 'failure' | 'skipped' | 'retry';

/** Android downloads dir listing probe + bookshelf lookups. */
export interface BookshelfApi {
  getAllBooksSync(): Promise<
    Array<{ filePath: string | null; sourceId: string | null; comicId: string | null }>
  >;
  getBookBySourceResource(
    sourceId: string,
    bookId: string,
  ): Promise<{ filePath: string } | null>;
}

/** BookRepository import hooks used at download completion. */
export interface NovelBookImporter {
  importDownloadedNovel(filePath: string, book: SearchBook, replace: boolean): Promise<void>;
  importBookFromUri(
    filePath: string,
    fileName: string,
    sourceId: string,
    bookId: string,
  ): Promise<void>;
}

/**
 * Android `DownloadWorker.kt:332-345` 的「下载时顺手取更好的封面」落点。
 *
 * Kotlin 在 `repository.importDownloadedNovel(...)` / `importBookFromUri(...)` 之后拿到
 * `imported: Book`，再用：
 *   · `imported.coverUri`（非 http）当「本地已有封面」的宽度基准；
 *   · `novel?.book?.cover ?: latest.coverUrl` 当远程封面；
 *   · `db.bookDao().updateDownloadedCover(imported.id, imported.filePath, cover.absolutePath) == 1`
 *     把新封面写回书架（**条件更新**：id 与 filePath 都匹配才生效）。
 *
 * 这里只声明这三件事的最小形状 —— 仓储与 SQL 仍由宿主（`libraryAssembly`）持有，
 * `src/core` 不碰平台数据库 API。
 */
export interface DownloadedCoverBook {
  /** Android `Book.id`。 */
  id: number;
  /** Android `Book.filePath` —— 条件更新的第二个键。 */
  filePath: string;
  /** Android `Book.coverUri`；http(s) / data URL 表示「没有本地封面文件」。 */
  coverUri: string | null;
}

export interface DownloadedCoverApi {
  /**
   * 刚入库的那本书（Android `repository.importDownloadedNovel(...)` 的返回值）。
   * 宿主按 `(sourceId, comicId=bookId)` 查书架行 —— 与 `BookshelfApi` 同一条索引。
   */
  importedBook(
    sourceId: string,
    bookId: string,
  ): Promise<DownloadedCoverBook | null>;
  /**
   * `@Query("UPDATE books SET coverUri = :cover WHERE id = :id AND filePath = :filePath")`
   * —— 返回受影响行数；只有恰好 1 行才算写回成功。
   */
  updateDownloadedCover(id: number, filePath: string, coverPath: string): Promise<number>;
}

export interface BackgroundBookDownload {
  restorable(id: string): Promise<boolean>;
  discard(id: string): Promise<void>;
  consume<T>(id: string, sourceId: string, request: HttpRequest, progress: (written: number, total: number) => void,
    consumer: (response: HttpStreamResponse) => Promise<T>): Promise<{ value: T } | null>;
}

export interface DownloadWorkerDeps {
  http: HttpClient;
  /** Optional dedicated client for sourceId === 'zlibrary' (Android client vs publicClient). */
  zlibraryHttp?: HttpClient;
  background?: BackgroundBookDownload;
  networkConnected?: () => Promise<boolean>;
  resolveZLibraryChallenge?: (task: DownloadTaskRecord, referer: string, cookie: string | null, signal?: AbortSignal) => Promise<DownloadInfo | null>;
  recoverZLibraryDownload?: (task: DownloadTaskRecord, excluded: ReadonlySet<string>) => Promise<SourceResult<DownloadInfo>>;
  fs: FileSystemApi;
  secrets: SecureStore;
  dao: DownloadTaskStore;
  novels: NovelDownloadStore;
  broadcaster: DownloadProgressBroadcaster;
  books?: BookshelfApi;
  importer?: NovelBookImporter;
  downloadsDir: string;
  /** Monotonic ms — Android SystemClock.elapsedRealtime. */
  now?: () => number;
  /** AbortSignal replaces WorkManager cancellation (closes the in-flight request). */
  signal?: AbortSignal;
  /** Platform free-space probe — Android downloads.usableSpace. */
  getUsableSpace?: () => Promise<number> | number;
  /** Public chapter sources generate a complete EPUB into temp, without requesting the marker URL as a file. */
  generateBook?: (task: DownloadTaskRecord, temp: string, progress: (done: number, total: number) => Promise<void>, signal?: AbortSignal) => Promise<boolean>;
  /** Pre-upgrade inputData referer/cookie fields still present on old jobs. */
  legacyHeaders?: { referer?: string; cookie?: string };
  /**
   * Kotlin `CoroutineWorker.runAttemptCount` —— L358 `val retry = runAttemptCount < 5`、
   * L364-366 `runAttemptCount < 5` 与 `shouldRetryPublicNovel(..., runAttemptCount)`。
   * 平台任务层在每次重排时递增；缺省 0（= 第一次尝试）。
   */
  runAttemptCount?: number;
  /**
   * Kotlin L191-192 `(client.cookieJar as? EncryptedCookieJar)?.syncFromRawCookieString(cookie, host)`
   * —— 把原始 Cookie 串灌进加密 jar，后续 302 / 插图 / 恢复请求才会带上。
   *
   * 缺省 undefined（无 jar 的宿主）时跳过；Kotlin 的 `as?` 在 jar 不是加密实现时同样是 no-op。
   */
  cookieJar?: { syncFromRawCookieString(raw: string, domain: string): Promise<void> };
  /**
   * Android `db.bookDao()` 的那两半（`DownloadWorker.kt:332-345`）。
   *
   * 可选窄端口：缺省 `undefined` 时**跳过**「换更好的封面」这一步，下载主流程、
   * 导入与 `COMPLETED` 记账完全不变 —— 没有这个端口的宿主（web preview / 单测 /
   * 任何不接书库的 importer）行为与接入前完全一致，不会静默丢书或丢封面引用。
   */
  covers?: DownloadedCoverApi;
}

/* ------------------------------------------------------------------ */
/* Companion: Semaphore(2) + Array(32) task locks (DownloadWorker.kt) */
/* ------------------------------------------------------------------ */

class Mutex {
  private tail: Promise<void> = Promise.resolve();

  async lock(): Promise<() => void> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.tail;
    this.tail = prev.then(() => next);
    await prev;
    return release;
  }

  async withLock<T>(block: () => Promise<T>): Promise<T> {
    const release = await this.lock();
    try {
      return await block();
    } finally {
      release();
    }
  }
}

function abortError(): Error {
  const err = new Error('download cancelled');
  err.name = 'AbortError';
  return err;
}

interface SlotWaiter {
  resolve(): void;
  detach(): void;
}

/**
 * kotlinx.coroutines.sync.Semaphore — `acquire()` is cancellable while a task is
 * queued for a slot, so pausing/cancelling a queued download must wake it up
 * instead of waiting for a free slot (parity with `slots.withPermit` + cancel).
 */
class Semaphore {
  private permits: number;
  private readonly waiters: SlotWaiter[] = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted === true) throw abortError();
    if (this.permits > 0) {
      this.permits -= 1;
      return () => {
        this.release();
      };
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(abortError());
      };
      const waiter: SlotWaiter = {
        resolve,
        detach: () => {
          signal?.removeEventListener('abort', onAbort);
        },
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
      // The signal may have aborted between the entry check and the listener.
      if (signal?.aborted === true) onAbort();
    });
    return () => {
      this.release();
    };
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next !== undefined) {
      next.detach();
      next.resolve();
    } else {
      this.permits += 1;
    }
  }

  async withPermit<T>(block: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await block();
    } finally {
      release();
    }
  }
}

const slots = new Semaphore(2);
const taskLocks: Mutex[] = Array.from({ length: 32 }, () => new Mutex());

/** Java String.hashCode — keeps lock-striping identical to Android. */
export function javaStringHashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) {
    h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  }
  return h;
}

export async function withTaskLock<T>(taskId: string, block: () => Promise<T>): Promise<T> {
  const lock = taskLocks[(javaStringHashCode(taskId) & 0x7fffffff) % taskLocks.length] as Mutex;
  return lock.withLock(block);
}

/* ── DownloadWorker.kt L43-60 两个失败分类器（companion object 内） ──────────
 *
 * 这两个函数此前**一个都没有移植**，而 `ComicDownloadWorker.kt` L59-60 完全依赖它们：
 *   `status = if (DownloadWorker.foregroundStartRestricted(e)) PAUSED else FAILED`
 *   `error  = DownloadWorker.failureMessage(e)`；`message(DownloadWorker.failureMessage(e))`
 * 端口当时退化成 `e.message ?? '章节下载失败'`，并外加了 Kotlin 没有的「下载失败：」前缀。
 *
 * 逐行映射：
 *   L43-47 `foregroundStartRestricted(error)`   → `foregroundStartRestricted()`
 *   L49-53 `failureMessage(message: String)`    → `failureMessage(string)`
 *   L55-60 `failureMessage(error: Throwable)`   → `failureMessage(error)`
 * 两个重载在 TS 里合成一个函数，靠 `typeof value === 'string'` 分派（Kotlin 的重载解析，
 * 在这里等价于「传的是 String 还是 Throwable」）。
 */

/** L44 `generateSequence(error) { it.cause }.take(8)` —— 最多检查 8 层（含自身）。 */
export const FOREGROUND_RESTRICTED_CAUSE_DEPTH = 8;
/** L45 `it.javaClass.simpleName.contains("ForegroundServiceStartNotAllowed")` —— **区分大小写**。 */
export const FOREGROUND_RESTRICTED_CLASS = 'ForegroundServiceStartNotAllowed';
/** L46 `it.message.orEmpty().contains("startForegroundService() not allowed", true)` —— 忽略大小写。 */
export const FOREGROUND_RESTRICTED_MESSAGE = 'startForegroundService() not allowed';
/** L50 / L56 两条分支的文案。 */
export const FOREGROUND_RESTRICTED_FAILURE = '后台启动受限，请重试';
/** L51 / L57 `message.contains("ENOSPC", true)` 的文案。 */
export const STORAGE_FULL_FAILURE = '存储空间不足';
/** L58 `error is java.io.IOException` 的文案。 */
export const IO_INTERRUPTED_FAILURE = '连接中断，请重试';
/** L52 `?: "下载失败，请重试"` 的兜底。 */
export const DOWNLOAD_FAILED_FALLBACK = '下载失败，请重试';
/** L52 `.take(120)` —— 首行最多 120 个字符。 */
export const FAILURE_MESSAGE_MAX_CHARS = 120;

/** `javaClass.simpleName` 的替身：`error.name`，其次构造函数名。 */
function simpleNameOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const named = (value as { name?: unknown }).name;
    if (typeof named === 'string' && named !== '') return named;
    const ctor = (value as { constructor?: { name?: unknown } }).constructor;
    if (ctor !== undefined && typeof ctor.name === 'string') return ctor.name;
  }
  return '';
}

/** `Throwable.message.orEmpty()` —— 非字符串 message 一律当空串（Kotlin 的 `orEmpty()` 同理）。 */
function messageOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const message = (value as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return '';
}

/** `Throwable.cause`（ES2022 `Error.cause`；非 Error 抛出物也接受 `cause` 字段）。 */
function causeOf(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return null;
  return (value as { cause?: unknown }).cause ?? null;
}

/**
 * L43-47：
 * ```
 * generateSequence(error) { it.cause }.take(8).any {
 *     it.javaClass.simpleName.contains("ForegroundServiceStartNotAllowed") ||
 *         it.message.orEmpty().contains("startForegroundService() not allowed", true)
 * }
 * ```
 *
 * 为什么必须走 cause 链：Android 12+ 把「后台启动前台服务」的拒绝包成
 * `ForegroundServiceStartNotAllowedException`，而它通常被 OkHttp / WorkManager 再包一两层，
 * 顶层 message 是「包裹者的说法」。只看顶层会把它判成普通失败（FAILED，不重试），
 * 用户看到「下载失败」而实际只是被系统限流，重试就好。
 */
export function foregroundStartRestricted(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < FOREGROUND_RESTRICTED_CAUSE_DEPTH; depth += 1) {
    if (current === null || current === undefined) return false;
    if (simpleNameOf(current).includes(FOREGROUND_RESTRICTED_CLASS)) return true;
    if (messageOf(current).toLowerCase().includes(FOREGROUND_RESTRICTED_MESSAGE.toLowerCase())) return true;
    current = causeOf(current);
  }
  return false;
}

/**
 * L49-53 `failureMessage(message: String)`：
 * ```
 * message.contains("startForegroundService() not allowed",true) || message.contains("ForegroundServiceStartNotAllowed") -> "后台启动受限，请重试"
 * message.contains("ENOSPC",true) -> "存储空间不足"
 * else -> message.lineSequence().firstOrNull()?.take(120)?.ifBlank { null } ?: "下载失败，请重试"
 * ```
 *
 * 三处细节：**只取首行**（不是整段）、**最多 120 字符**、首行为空白时回落兜底串。
 */
export function failureMessageForText(message: string): string {
  if (
    message.toLowerCase().includes(FOREGROUND_RESTRICTED_MESSAGE.toLowerCase()) ||
    message.includes(FOREGROUND_RESTRICTED_CLASS)
  ) {
    return FOREGROUND_RESTRICTED_FAILURE;
  }
  if (message.toLowerCase().includes('enospc')) return STORAGE_FULL_FAILURE;
  const firstLine = message.split(/\r\n|\r|\n/)[0] ?? '';
  const capped = firstLine.slice(0, FAILURE_MESSAGE_MAX_CHARS);
  return kotlinIsBlank(capped) ? DOWNLOAD_FAILED_FALLBACK : capped;
}

/**
 * Kotlin `String.isBlank()`（逐个字符走 `Char.isWhitespace()` → `java.lang.Character.isWhitespace`）的替身，
 * 服务 `L52` 那个 `?.ifBlank { null } ?: "下载失败，请重试"`。
 *
 * 为什么不能用 JS 的 `trim()`：两个空白集**不等价**，而且差在用户真会看到的地方。
 *   · `trim()` 会剥掉 U+00A0（NBSP）/ U+2007 / U+202F —— `Character.isWhitespace` 对这**三个是 false**
 *     （它们是非断行空格）。于是 `failureMessage("\u00A0")`：Kotlin 判「非空白」→ 原样把一个 NBSP
 *     交回 `Text(...)`；端口若用 `trim()` 就误判成空白 → 写死成「下载失败，请重试」，
 *     用户既看不到原因，也丢掉了原生桥原样带回来的那一条 `localizedDescription`。
 *   · `trim()` 还会剥掉 U+FEFF（BOM，Java 里是 Cf 不是空白）—— 前后缀一个 BOM 会让整条 message 变成兜底串。
 *   · 反过来 U+2028 / U+2029（Zl/Zp）与 U+3000（全角空格）两边都算空白，这部分是一致的。
 *
 * 集合口径照 `Character.isWhitespace`：Zs（去掉 00A0 / 2007 / 202F）+ Zl + Zp + `\t \n \u000B \f \r \u001C-\u001F`。
 *
 * 下面这组字符直接写成转义（`\u000B` 等）而**不用** `\v` / 字面控制符：前者在正则里是
 * 「显式指定码位」，`no-control-regex` 规则认；写成 `\v` 或裸控制字符会被 lint 判为
 * 「正则里混进了不可见的控制字符」，那正是这条规则要防的东西。
 */
// eslint-disable-next-line no-control-regex -- 这一行**就是**在描述 Kotlin 的空白集，控制字符是刻意的
const KOTLIN_BLANK_PATTERN = /^[\t\n\u000B\f\r\u001C-\u001F \u1680\u2000-\u2006\u2008-\u200A\u2028\u2029\u205F\u3000]*$/;

/** `String.isBlank()`；空串同样是 blank（`Character` 逐字符判定对空串恒真）。 */
export function kotlinIsBlank(text: string): boolean {
  return KOTLIN_BLANK_PATTERN.test(text);
}

/**
 * `error is java.io.IOException` 的判据（平台差异，见 E214）。
 *
 * JS 没有 `IOException` 类型，所以判据是三条**显式**路径，缺一条就会把一整族传输层
 * 失败从「连接中断，请重试」错判成「把底层英文原文怼到界面上」：
 *
 *   1. `name === 'IOException'` 或 `ioError: true` —— 端口自己打的标记（{@link ioError}）；
 *   2. {@link PLATFORM_IO_ERROR_NAMES} —— 平台传输层抛出的**具名**错误。iOS 的
 *      `URLSession` 超时在 JS 侧是 `DOMException`/`Error` 且 `name === 'TimeoutError'`
 *      （`AbortSignal.timeout` 与我们的原生桥一致），连接失败是 `fetch` 的 `TypeError`；
 *      书源层把 Kotlin 的 `IOException` 统一成 `SourceNetworkError`（`sourceHttp.ts:56-67`）；
 *   3. {@link isTimeoutFailure} / {@link isTransportFailure} 的文案判据 —— 原生桥把
 *      `URLError` 的 `localizedDescription` 原样 reject 上来（`ReaderHttpPlugin.swift`
 *      里全是 `call.reject(error.localizedDescription)`），既没有 name 也没有标记。
 *
 * 为什么 2、3 必须算进 `IOException`：Kotlin 侧 `java.net.SocketTimeoutException`、
 * `ConnectException`、`UnknownHostException`、`InterruptedIOException`、`EOFException`
 * **全都是** `java.io.IOException` 的子类，于是 `failureMessage(Throwable)` 的第二支、
 * `shouldRetryPublicNovel` 的第一支、以及 `L364-372` 的「非 zlibrary 且 attempt < 5」
 * 一支在 Android 上是同一个判据。漏了它们，一次 `read timed out` 就会：
 *   · 界面显示 `The request timed out.`（英文原文）而不是「连接中断，请重试」；
 *   · 直接写 `FAILED` 而不是退避重试 —— Android 会重试到 5 次。
 */
export function isIoFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  if (simpleNameOf(error) === 'IOException') return true;
  if ((error as { ioError?: unknown }).ioError === true) return true;
  if (isTimeoutFailure(error)) return true;
  return isTransportFailure(error);
}

/**
 * `java.net.SocketTimeoutException` / `java.io.InterruptedIOException` 的替身。
 *
 * 两条判据都是**收敛**的具名/固定文案，不做「含 timeout 就当超时」的通配 ——
 * 服务端返回的正文里出现该词不该被当成连接失败。
 */
export function isTimeoutFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const name = simpleNameOf(error);
  if (TIMEOUT_ERROR_NAMES.has(name)) return true;
  return TIMEOUT_ERROR_PATTERN.test(messageOf(error));
}

/**
 * `java.net.{Connect,Socket,UnknownHost,SSL}Exception` / `EOFException` 的替身 ——
 * 传输层「连不上 / 断了 / 握手失败」这一族，同样是 `IOException` 的子类。
 */
export function isTransportFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  if (TRANSPORT_ERROR_NAMES.has(simpleNameOf(error))) return true;
  return TRANSPORT_ERROR_PATTERN.test(messageOf(error));
}

/** `DOMException`/`Error` 里表示「超时」的 name（`AbortSignal.timeout` 用第一个）。 */
export const TIMEOUT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'TimeoutError',
  'SocketTimeoutException',
  'InterruptedIOException',
  'TimeoutException',
]);

/**
 * 原生桥 / fetch 的超时文案。
 *
 * `HTTP 请求超时（1200000ms）` 是端口自己的定时器（`nativeByteHttpTransport.ts:57`、
 * `capacitorHttpClient.ts:409`）；`The request timed out.` 是 `URLError.timedOut` 的
 * `localizedDescription`（iOS 英文机）；`ETIMEDOUT` 是 fetch 的网络栈。
 */
const TIMEOUT_ERROR_PATTERN = /请求超时|timed out|etimedout|timeoutexception/i;

/** 传输层具名错误 —— 逐条都是 Java 里 `java.io.IOException` 的子类。 */
export const TRANSPORT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'ConnectException',
  'SocketException',
  'UnknownHostException',
  'SSLException',
  'EOFException',
  'FileNotFoundException',
  /** 端口对 `IOException` 的显式替身（`sourceHttp.ts:62-67`）。 */
  'SourceNetworkError',
]);

/**
 * `URLError` 的英文 `localizedDescription` —— 原生桥直接 reject 这些句子，
 * 到了 JS 侧只剩 message。逐条对应 Android 的 `IOException` 子类，所以都算 IO。
 */
const TRANSPORT_ERROR_PATTERN =
  /internet connection appears to be offline|network connection was lost|could not connect to the server|hostname could not be found|secure connection|could not establish a secure|connection reset|broken pipe|failed to fetch|load failed|连接已取消|无法连接到服务器/i;

/**
 * `java.io.IOException` 的构造替身（`name` + `ioError` 双标记，见 `isIoFailure`）。
 *
 * 为什么必须有类型替身：Kotlin 的 catch 用 `e is java.io.IOException` 分派「可重试」，
 * 而 `DownloadWorker.kt` 里有两处**故意**抛 IOException 来触发重试 ——
 * L204 抛 IOException（网络暂时不可用 HTTP n）与 L262 抛 EOFException（文件下载不完整，将尝试续传）。
 * 端口若抛普通 `Error`，这两处都会被判成永久失败。
 */
export function ioError(message: string): Error {
  const error = new Error(message);
  error.name = 'IOException';
  (error as { ioError?: boolean }).ioError = true;
  return error;
}

/** L262 `java.io.EOFException(...)` —— `IOException` 的子类，name 保留以区分文案来源。 */
export function eofError(message: string): Error {
  const error = ioError(message);
  error.name = 'EOFException';
  return error;
}

/**
 * L203 `setOf(408,429,500,502,503,504)` —— 这六码 Kotlin 抛 IOError（网络暂时不可用 HTTP n），
 * 于是下游走「网络暂时中断，将从已保存章节继续下载」+ `Result.retry()`。
 *
 * 端口此前把它们并进「下载失败（HTTP n）」的普通 Error 分支 → 直接 FAILED，
 * 一次 502 就让整本书永久失败。
 */
export const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);

/** L193 `listOf("ncdn","cdn-zlib","s3proxy","dln")` —— 这四个 CDN 主机不吃会话 Cookie。 */
export const CDN_HOST_MARKERS = ['ncdn', 'cdn-zlib', 's3proxy', 'dln'] as const;

/** L358 / L365 的重试上限 5。 */
export const PUBLIC_NOVEL_RETRY_LIMIT = 5;
/** L65 `error is SourceException.NetworkError`。 */
export const NETWORK_ERROR_CLASS = 'NetworkError';

/**
 * L61-67 `shouldRetryPublicNovel(sourceId, error, attempt)`：
 *
 * ```kotlin
 * if (sourceId !in PublicNovelSources.ids || attempt >= 5) return false
 * if (error.message?.contains("ENOSPC", true) == true) return false
 * return error is java.io.IOException && error !is java.io.FileNotFoundException ||
 *     error is SourceException.NetworkError &&
 *     (error.cause is java.io.IOException || Regex("HTTP (?:408|429|5[0-9]{2})\\b").containsMatchIn(error.message.orEmpty()))
 * ```
 *
 * 三处只有读原文才会注意到的细节：
 * 1. 只对 `PublicNovelSources.ids`（quanben / ihuaben / sfacg / fanqie）生效，**不是** 9 个
 *    `WholeBookNovelSources` —— 后者含 auto_novel / ixdzs8 等逐章源，它们各有自己的重试路径；
 * 2. `error.message?.contains(...)` 用的是 `?.`：message 为 null 时**不**短路，继续往下判；
 * 3. `&&` 优先于 `||`：即「IOException 且非 FileNotFound」与
 *    「NetworkError 且有 IO cause 或 408/429/5xx」两条并列。
 */
export function shouldRetryPublicNovel(
  sourceId: string,
  error: unknown,
  attempt: number,
  isIo: (value: unknown) => boolean = isIoFailure,
): boolean {
  if (!PUBLIC_NOVEL_SOURCE_IDS.has(sourceId) || attempt >= PUBLIC_NOVEL_RETRY_LIMIT) return false;
  const message = messageOf(error);
  if (message.toLowerCase().includes('enospc')) return false;
  if (isIo(error) && simpleNameOf(error) !== 'FileNotFoundException') return true;
  if (simpleNameOf(error) !== NETWORK_ERROR_CLASS) return false;
  return isIo(causeOf(error)) || /HTTP (?:408|429|5[0-9]{2})\b/.test(message);
}

/**
 * L55-60 `failureMessage(error: Throwable)` —— 与 L49-53 的 `String` 重载同名的另一支：
 * ```
 * foregroundStartRestricted(error) -> "后台启动受限，请重试"
 * error.message.orEmpty().contains("ENOSPC", true) -> "存储空间不足"
 * error is java.io.IOException -> "连接中断，请重试"
 * else -> failureMessage(error.message.orEmpty())
 * ```
 * 顺序即语义：`IOException` 那条**先于**兜底，所以一个 message 为空的 `IOException`
 * 给的是「连接中断，请重试」而不是「下载失败，请重试」。
 */
export function failureMessageForError(error: unknown, isIo: (value: unknown) => boolean = isIoFailure): string {
  if (foregroundStartRestricted(error)) return FOREGROUND_RESTRICTED_FAILURE;
  if (messageOf(error).toLowerCase().includes('enospc')) return STORAGE_FULL_FAILURE;
  if (isIo(error)) return IO_INTERRUPTED_FAILURE;
  return failureMessageForText(messageOf(error));
}

/**
 * Kotlin 的两个同名重载合成一个入口：`failureMessage("文本")` / `failureMessage(error)`。
 * 传字符串走 L49-53，传其它走 L55-60。
 */
export function failureMessage(value: unknown, isIo: (value: unknown) => boolean = isIoFailure): string {
  return typeof value === 'string' ? failureMessageForText(value) : failureMessageForError(value, isIo);
}

/** Run a worker task under the companion task lock + download slot semaphore. */
export async function runDownloadWorker(
  taskId: string,
  deps: DownloadWorkerDeps,
): Promise<DownloadWorkerResult> {
  return withTaskLock(taskId, () => performDownloadTask(taskId, deps));
}

/* ------------------------------------------------------------------ */
/* File helpers over FileSystemApi (File/RandomAccessFile subset)     */
/* ------------------------------------------------------------------ */

export function nameWithoutExtension(path: string): string {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(0, dot) : base;
}

/** Join a downloads directory and a file name with a single forward slash. */
export function joinPath(dir: string, name: string): string {
  const d = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  return `${d}/${name}`;
}

async function fileExists(fs: FileSystemApi, path: string): Promise<boolean> {
  try {
    return await fs.exists(path);
  } catch {
    return false;
  }
}

async function fileLength(fs: FileSystemApi, path: string): Promise<number> {
  try {
    if (!(await fs.exists(path))) return 0;
    return fs.size ? await fs.size(path) : (await fs.readFile(path)).length;
  } catch {
    return 0;
  }
}

async function deleteQuietly(fs: FileSystemApi, path: string): Promise<void> {
  try {
    if (await fs.exists(path)) {
      await fs.delete(path);
    }
  } catch {
    // best-effort
  }
}

async function renameFile(fs: FileSystemApi, from: string, to: string): Promise<void> {
  if (fs.move) { await fs.move(from, to); return; }
  const data = await fs.readFile(from);
  await fs.writeFile(to, data);
  await fs.delete(from);
}

interface ResumeMetadata {
  url?: string;
  validator?: string;
  total?: number;
  complete?: boolean;
  generated?: boolean;
}

async function readResume(fs: FileSystemApi, path: string): Promise<ResumeMetadata | null> {
  try {
    if (!(await fs.exists(path))) return null;
    const text = new TextDecoder().decode(await fs.readFile(path));
    return JSON.parse(text) as ResumeMetadata;
  } catch {
    return null;
  }
}

async function writeResume(
  fs: FileSystemApi,
  path: string,
  metadata: ResumeMetadata,
): Promise<void> {
  const bytes = new TextEncoder().encode(JSON.stringify(metadata));
  if (fs.writeFileAtomic) await fs.writeFileAtomic(path, bytes); else await fs.writeFile(path, bytes);
}

/* ------------------------------------------------------------------ */
/* Request guards / HTML error detection (withResponse + isHtmlError)  */
/* ------------------------------------------------------------------ */

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) return headers[key];
  }
  return undefined;
}

/**
 * Android network interceptor: strip credential headers when the next hop
 * changes host or scheme (redirect to another origin).
 */
export function stripSensitiveHeadersOnCrossHost(origin: string, request: HttpRequest): HttpRequest {
  const o = new URL(origin);
  const n = new URL(request.url);
  if (n.host === o.host && n.protocol === o.protocol) {
    return request;
  }
  const headers: Record<string, string> = { ...(request.headers ?? {}) };
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (
      lower === 'cookie' ||
      lower === 'authorization' ||
      lower === 'proxy-authorization' ||
      lower === 'x-api-key'
    ) {
      delete headers[key];
    }
  }
  return { ...request, headers };
}

/**
 * Cancellation closes the active socket even during a blocking body read —
 * here the platform client request is awaited under the abort signal.
 */
export async function withResponse<T>(
  http: HttpClient,
  zlibraryHttp: HttpClient | undefined,
  request: HttpRequest,
  sourceId: string,
  block: (response: HttpResponse) => Promise<T>,
): Promise<T> {
  const origin = request.url;
  const client = sourceId === 'zlibrary' ? (zlibraryHttp ?? http) : http;
  const guarded = stripSensitiveHeadersOnCrossHost(origin, request);
  const response = await client.request(guarded);
  return block(response);
}

interface DownloadResponse extends HttpResponse { size: number; chunks: AsyncIterable<Uint8Array>; }
async function withDownloadResponse<T>(http: HttpClient, zlibraryHttp: HttpClient | undefined, request: HttpRequest, sourceId: string, block: (response: DownloadResponse) => Promise<T>, background?: { port: BackgroundBookDownload; id: string; progress: (written: number, total: number) => void }): Promise<T> {
  const client = sourceId === 'zlibrary' ? zlibraryHttp ?? http : http;
  const guarded = stripSensitiveHeadersOnCrossHost(request.url, request);
  const consume = async (response: HttpStreamResponse): Promise<T> => {
    const iterator = response.chunks[Symbol.asyncIterator]();
    /*
     * Kotlin 的 `peekBody(n)` 只是「看一眼」，流仍能完整读；等价做法是**预读到 n 字节为止并保留**，
     * 再把预读的块原样作为 chunks 的开头吐出去 —— 既不丢字节，也保证 body 覆盖前 n 字节
     * （不足 n 就是全部）。Kotlin L214 传的是 `peekBody(32 * 1024)`，端口此前只留 4096，
     * 而配额页的关键词可能落在 4 KiB 之后。
     */
    const buffered: Uint8Array[] = [];
    let bufferedLength = 0,
      exhausted = false;
    while (bufferedLength < RESPONSE_PEEK_BYTES && !exhausted) {
      const next = await iterator.next();
      if (next.done) {
        exhausted = true;
        break;
      }
      buffered.push(next.value);
      bufferedLength += next.value.length;
    }
    const peek = new Uint8Array(Math.min(bufferedLength, RESPONSE_PEEK_BYTES));
    let cursor = 0;
    for (const part of buffered) {
      if (cursor >= peek.length) break;
      const take = Math.min(part.length, peek.length - cursor);
      peek.set(part.subarray(0, take), cursor);
      cursor += take;
    }
    async function* chunks() {
      for (const part of buffered) yield part;
      if (exhausted) return;
      while (true) {
        const next = await iterator.next();
        if (next.done) break;
        yield next.value;
      }
    }
    try {
      return await block({ status: response.status, headers: response.headers, url: response.url, size: response.size, body: peek, chunks: chunks() });
    } finally {
      await iterator.return?.();
    }
  };
  if (background) {
    const result = await background.port.consume(background.id, sourceId, guarded, background.progress, consume);
    if (result) return result.value;
  }
  if (client.consume) return client.consume(guarded, consume);
  const response = await client.request(guarded);
  async function* chunks() { yield response.body; }
  return consume({ ...response, size: response.body.length, chunks: chunks() });
}

/**
 * `withDownloadResponse` 的预读上限 —— Kotlin `response.peekBody(32 * 1024).string()`（L214）。
 *
 * `isHtmlError` 只需要前 4096（Kotlin `peekBody(4096)`），但配额页的关键词可能更靠后，
 * 所以统一预读 32 KiB 再由两处各取所需。
 */
export const RESPONSE_PEEK_BYTES = 32 * 1024;

/** Android DownloadWorker.isHtmlError — peekBody(4096) + Content-Type check. */
export function isHtmlError(response: HttpResponse, format: string): boolean {
  const sample = new TextDecoder()
    .decode(response.body.subarray(0, 4096))
    .replace(/^\s+/, '')
    .toLowerCase();
  const contentType = headerValue(response.headers, 'Content-Type') ?? '';
  const html =
    contentType.toLowerCase().includes('text/html') ||
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html');
  if (!html) return false;
  if (format !== 'txt') return true;
  // Literal HTML in a TXT book is valid; only known challenge/error markers reject it.
  return [
    'diamwall',
    'checking your browser',
    'verifying your browser',
    'daily limit',
    'page not found',
    'solve this captcha',
  ].some((it) => sample.includes(it));
}

function ensureActive(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw abortError();
  }
}

function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && 'name' in e && e.name === 'AbortError';
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
  return new Uint8Array(digest);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* performTask (DownloadWorker.performTask)                            */
/* ------------------------------------------------------------------ */

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

export async function performDownloadTask(
  taskId: string,
  deps: DownloadWorkerDeps,
  recovery: { count: number; excluded: ReadonlySet<string> } = { count: 0, excluded: new Set() },
): Promise<DownloadWorkerResult> {
  const { fs, dao, secrets, novels, broadcaster } = deps;
  const now = deps.now ?? (() => performance.now());
  const downloadsDir = deps.downloadsDir;

  const task = await dao.getTask(taskId);
  if (task == null) return 'failure';
  if (task.status === 'PAUSED' || task.status === 'CANCELLED') return 'skipped';

  const format = task.format.toLowerCase().trim();
  if (!/^[a-z0-9]{1,10}$/.test(format)) return 'failure';
  const finalFile = task.filePath;
  // File(task.filePath).canonicalFile.parentFile != downloads.canonicalFile → failure
  const parent = finalFile.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
  const downloadsNorm = downloadsDir.replace(/\\/g, '/').replace(/\/+$/, '');
  if (parent !== downloadsNorm) return 'failure';

  const temp = joinPath(downloadsDir, `${nameWithoutExtension(finalFile)}.tmp`);
  const resume = joinPath(downloadsDir, `${nameWithoutExtension(finalFile)}.resume`);
  let total = task.totalBytes;
  let generatedDone: number | undefined;
  let validatingRemote = false;

  try {
    const savedHeadersRaw = await secrets.get(`download:${taskId}`);
    const savedHeaders: Record<string, string> =
      savedHeadersRaw != null ? (JSON.parse(savedHeadersRaw) as Record<string, string>) : {};
    // Existing jobs may still contain the pre-upgrade header fields.
    const referer = deps.legacyHeaders?.referer;
    if (referer != null && referer.trim() !== '' && !('Referer' in savedHeaders)) {
      savedHeaders['Referer'] = referer;
    }
    const cookieLegacy = deps.legacyHeaders?.cookie;
    if (cookieLegacy != null && cookieLegacy.trim() !== '' && !('Cookie' in savedHeaders)) {
      savedHeaders['Cookie'] = cookieLegacy;
    }
    const requestHeaders = savedHeaders;
    // setForeground(getForegroundInfo()) — Android foreground notification, no core port.

    return await slots.withPermit(async (): Promise<DownloadWorkerResult> => {
      ensureActive(deps.signal);
      const tempLen = await fileLength(fs, temp);
      /*
       * Kotlin L133-134：
       *   if (task.sourceId in PublicNovelSources.ids) maxOf(temp.length(), task.downloadedBytes)
       *   else temp.length()
       * 公共小说源逐章抓取时 temp 是边写边拼的，重启后 temp 可能比数据库记录的少
       * （最后一章还没落盘），取 maxOf 才不会让进度条倒退。
       */
      const reportedLen = PUBLIC_NOVEL_SOURCE_IDS.has(task.sourceId)
        ? Math.max(tempLen, task.downloadedBytes)
        : tempLen;
      await dao.updateProgressAndStatus(taskId, 'DOWNLOADING', reportedLen, total, null);

      // Failed imports can be retried from the completed file without consuming another download.
      const metadata = await readResume(fs, resume);
      const finalExists = await fileExists(fs, finalFile);
      const completedLocal =
        finalExists && metadata != null && metadata.url === task.downloadUrl && metadata.complete === true;

      // Retrying a failed import reuses the file; remember whether it carries our chapter manifest.
      let generated = completedLocal && metadata?.generated === true;
      if (!completedLocal) {
        validatingRemote = true;
        generated = await deps.generateBook?.(task, temp, async (done, count) => {
          ensureActive(deps.signal);
          generatedDone = done; total = count;
          broadcaster.updateState(taskId, downloadingState(done, count, count > 0 ? clamp01(done / count) : 0));
          await dao.updateProgressAndStatus(taskId, 'DOWNLOADING', done, count, null, undefined, count > 0 ? clamp01(done / count) : 0);
        }, deps.signal) ?? false;
        if (!generated) {
        let offset = tempLen > 0 ? tempLen : 0;
        const validator = metadata?.validator != null && metadata.validator !== '' ? metadata.validator : null;
        if (metadata?.url !== task.downloadUrl || validator == null) {
          offset = 0;
        }

        const zlibrary = task.sourceId === 'zlibrary';
        /*
         * Kotlin L177-183：
         *   .header("User-Agent", if (task.sourceId == "zlibrary")
         *       ZLibraryHttpClient.DEFAULT_USER_AGENT else "Mozilla/5.0 (Linux; Android) CialloReader/1.1")
         *   if (task.sourceId == "zlibrary") .header("Accept", DEFAULT_ACCEPT)
         *       .header("Accept-Language", DEFAULT_ACCEPT_LANG)
         *
         * 端口此前 UA 恒为 CialloReader、且没有 Accept / Accept-Language —— Z-Library 的下载网关
         * 对这三个头比对浏览器身份，缺了会被判成脚本请求直接返回验证页（E216）。
         */
        const baseHeaders: Record<string, string> = {
          'Accept-Encoding': 'identity',
          'User-Agent': zlibrary ? DEFAULT_USER_AGENT : 'Mozilla/5.0 (Linux; Android) CialloReader/1.1',
        };
        if (zlibrary) {
          baseHeaders['Accept'] = DEFAULT_ACCEPT;
          baseHeaders['Accept-Language'] = DEFAULT_ACCEPT_LANG;
        }
        for (const [key, value] of Object.entries(requestHeaders)) {
          const lower = key.toLowerCase();
          if (
            lower !== 'cookie' &&
            lower !== 'range' &&
            lower !== 'if-range' &&
            lower !== 'accept-encoding'
          ) {
            baseHeaders[key] = value;
          }
        }
        const host = new URL(task.downloadUrl).host;
        const cookie = headerValue(requestHeaders, 'Cookie');
        /*
         * Kotlin L187-193：
         *   val sessionHost = requestHeaders["Referer"]?.let { it.toHttpUrl().host }
         *   val allowSession = task.sourceId != "zlibrary" ||
         *       (sessionHost != null && (host == sessionHost || host.endsWith(".$sessionHost")))
         *   if (!cookie.isNullOrBlank() && allowSession && none { it in host }) builder.header("Cookie", cookie)
         *
         * 端口此前只有 `host === cookieHost` —— **没有子域放行**。Z-Library 的下载链常见
         * `z-lib.sk` → `downloads.z-lib.sk`（会话 Cookie 必须跟着走子域），端口会把
         * Cookie 丢掉，于是下载永远是未登录状态（E216）。
         */
        let sessionHost: string | null = null;
        if (zlibrary) {
          const entry = headerValue(requestHeaders, 'Referer');
          if (entry !== undefined) {
            try { sessionHost = new URL(entry).host; } catch { sessionHost = null; }
          }
        }
        const allowSession =
          !zlibrary || (sessionHost !== null && (host === sessionHost || host.endsWith(`.${sessionHost}`)));
        // Kotlin L191-192：只对 zlibrary + allowSession + 非空 Cookie 同步（且不要求非 CDN）
        if (zlibrary && allowSession && cookie != null && cookie.trim() !== '' && deps.cookieJar !== undefined) {
          await deps.cookieJar.syncFromRawCookieString(cookie, host);
        }
        if (
          cookie != null &&
          cookie.trim() !== '' &&
          allowSession &&
          !CDN_HOST_MARKERS.some((h) => host.includes(h))
        ) {
          baseHeaders['Cookie'] = cookie;
        }
        if (offset > 0 && validator != null) {
          baseHeaders['Range'] = `bytes=${offset}-`;
          baseHeaders['If-Range'] = validator;
        }

        let request: HttpRequest = { url: task.downloadUrl, method: 'GET', headers: baseHeaders, timeoutMs: 3_600_000, ...(deps.signal ? { signal: deps.signal } : {}) };
        let rangeRestarted = false;

        for (;;) {
          const restart = await withDownloadResponse(
            deps.http,
            deps.zlibraryHttp,
            request,
            task.sourceId,
            async (response) => {
              // A 416 is not proof of file completeness. Restart safely once.
              if (response.status === 416 && offset > 0 && !rangeRestarted) return true;
              /*
               * Kotlin L203-204：这六码抛 `java.io.IOException("网络暂时不可用（HTTP n）")`，
               * 下游因此走「网络暂时中断，将从已保存章节继续下载」+ `Result.retry()`。
               *
               * 注意 429 在集合里 —— 所以下面那条 `请求过于频繁，请稍后重试（HTTP 429）`
               * 在**原文里就是死代码**（L203 先于 L209 命中）。端口保持同一顺序，不为「修好」它而调换。
               */
              if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
                throw ioError(`网络暂时不可用（HTTP ${response.status}）`);
              }
              if (!(response.status >= 200 && response.status < 300)) {
                throw new Error(
                  response.status === 401 || response.status === 403
                    ? WHOLE_BOOK_NOVEL_SOURCE_IDS.has(task.sourceId)
                      ? `源站拒绝免登录下载，请稍后重试或换源（HTTP ${response.status}）`
                      : `下载授权已失效，请重新登录或重新获取链接（HTTP ${response.status}）`
                    : response.status === 429
                      ? '请求过于频繁，请稍后重试（HTTP 429）'
                      : `下载失败（HTTP ${response.status}）`,
                );
              }
              if (isHtmlError(response, format)) {
                /*
                 * Kotlin L212-216：
                 *   val quota = if (task.sourceId == "zlibrary")
                 *       zLibraryDownloadPageError(response.peekBody(32 * 1024).string()) else null
                 *   error(quota ?: "服务器返回了验证或错误页，下载链接可能已过期，请重新获取链接")
                 *
                 * `peekBody(n).string()` 用 UTF-8；端口由 `withDownloadResponse` 的 32 KiB 预读提供同一样本。
                 * 少了这一支，「今日下载额度已用尽」这类可行动的原因会被压成泛化的「链接可能已过期」。
                 */
                const quota =
                  task.sourceId === 'zlibrary' ? zLibraryDownloadPageError(new TextDecoder().decode(response.body)) : null;
                throw new Error(quota ?? '服务器返回了验证或错误页，下载链接可能已过期，请重新获取链接');
              }
              const bodyLength = response.size;
              const append = response.status === 206 && offset > 0;
              if (response.status === 206) {
                if (!append) {
                  throw new Error('服务器意外返回部分文件');
                }
                total = validateTail(headerValue(response.headers, 'Content-Range') ?? null, offset, bodyLength);
                const returned = transferValidator(
                  headerValue(response.headers, 'ETag') ?? null,
                  headerValue(response.headers, 'Last-Modified') ?? null,
                );
                if (returned !== null && returned !== validator) {
                  throw new Error('续传文件版本发生变化，请重新下载');
                }
                const previousTotal = metadata?.total ?? 0;
                if (!(previousTotal <= 0 || previousTotal === total)) {
                  throw new Error('续传文件大小发生变化');
                }
              } else {
                if (response.status !== 200) {
                  throw new Error('服务器未返回完整文件');
                }
                offset = 0;
                total = bodyLength;
              }
              if (deps.getUsableSpace !== undefined) {
                const usable = await deps.getUsableSpace();
                if (!(total <= 0 || usable >= total - offset + 16 * 1024 * 1024)) {
                  throw new Error('存储空间不足，请清理后重试');
                }
              }
              // Truncate before replacing metadata: a crash cannot pair an old prefix
              // with a new validator. (FileOutputStream(temp, append) runs first on Android;
              // metadata is written before any body byte reaches the temp file.)
              const nextValidator = transferValidator(
                headerValue(response.headers, 'ETag') ?? null,
                headerValue(response.headers, 'Last-Modified') ?? null,
              );
              // Native appends persist each chunk. Truncate before changing the
              // validator so interruption cannot pair an old prefix with new metadata.
              if (fs.appendFile && !append) await fs.writeFile(temp, new Uint8Array());
              await writeResume(fs, resume, {
                url: task.downloadUrl,
                validator: nextValidator ?? '',
                total,
                complete: false,
              });

              const existingTemp = append && !fs.appendFile ? await fs.readFile(temp) : new Uint8Array(0);
              let downloaded = offset;
              let lastUi = 0;
              let lastDb = 0;
              const parts: Uint8Array[] = [];
              if (append && existingTemp.length > 0) {
                parts.push(existingTemp);
              }
              for await (const body of response.chunks) {
                for (let i = 0; i < body.length; i += 64 * 1024) {
                  ensureActive(deps.signal);
                  const end = Math.min(i + 64 * 1024, body.length);
                  const slice = body.subarray(i, end);
                  if (downloaded + slice.length > total) throw new Error('下载数据超过声明长度');
                  if (fs.appendFile) await fs.appendFile(temp, slice); else parts.push(slice);
                  downloaded += slice.length;
                  ensureActive(deps.signal);
                  const nowMs = now();
                  if (nowMs - lastUi >= 300) {
                    lastUi = nowMs;
                    broadcaster.updateState(
                      taskId,
                      downloadingState(downloaded, total, total > 0 ? clamp01(downloaded / total) : 0),
                    );
                  }
                  if (nowMs - lastDb >= 2000) {
                    lastDb = nowMs;
                    await dao.updateProgressAndStatus(taskId, 'DOWNLOADING', downloaded, total, null);
                  }
                }
              }
              /*
               * Kotlin L262 `if(total>0 && downloaded!=total) throw java.io.EOFException("文件下载不完整，将尝试续传")`。
               *
               * 三处都必须照抄：
               * 1. **`total > 0` 前置** —— 服务器不给 `Content-Length` 时 `body.contentLength()` 是 -1，
               *    端口的 `downloaded !== total` 会**恒真**，于是任何分块响应都被判成「下载不完整」；
               * 2. `EOFException` 是 `IOException` 的子类（`eofError`），下游才会走重试而不是 FAILED；
               * 3. 文案是「将尝试续传」（对用户说明后续动作），不是「请恢复下载」。
               */
              if (total > 0 && downloaded !== total) {
                throw eofError('文件下载不完整，将尝试续传');
              }
              if (!fs.appendFile) {
                const merged = new Uint8Array(downloaded); let cursor = 0;
                for (const part of parts) { merged.set(part, cursor); cursor += part.length; }
                await fs.writeFile(temp, merged);
              }
              return false;
            },
            deps.background ? {
              port: deps.background, id: taskId,
              progress(written, expected) {
                const current = offset + written, full = expected > 0 ? offset + expected : 0;
                broadcaster.updateState(taskId, downloadingState(current, full, full > 0 ? clamp01(current / full) : 0));
              },
            } : undefined,
          );
          if (!restart) break;
          rangeRestarted = true;
          offset = 0;
          const nextHeaders: Record<string, string> = { ...(request.headers ?? {}) };
          delete nextHeaders['Range'];
          delete nextHeaders['If-Range'];
          request = { ...request, headers: nextHeaders };
        }

        if (task.sourceId === 'ixdzs8' && format === 'txt') {
          const textPath = await prepareNovelTextArchive(temp, {
            fs,
            now,
            signal: deps.signal,
            getUsableSpace: deps.getUsableSpace,
          });
          if (textPath == null) {
            throw new Error('网文源未返回 TXT 打包文件，请重试');
          }
          try {
            // The text bytes cannot resume against the archive's validator.
            await writeResume(fs, resume, { url: task.downloadUrl, complete: false });
            // check(temp.delete() && text.renameTo(temp)) { "无法保存小说文本" }
            if (await fileExists(fs, temp)) {
              await fs.delete(temp);
            }
            await renameFile(fs, textPath, temp);
          } finally {
            await deleteQuietly(fs, textPath);
          }
        }

        }
        ensureActive(deps.signal);
        const integrity = await checkFileIntegrity(fs, temp, format);
        if (!integrity.valid) {
          throw new Error(integrity.htmlErrorHint ?? '下载文件格式校验失败');
        }
        validatingRemote = false;
        const actualFormat = integrity.actualFormat ?? format;
        const actualFile = joinPath(
          downloadsDir,
          `${nameWithoutExtension(finalFile)}.${actualFormat}`,
        );
        // check(!actualFile.exists() || actualFile.delete()) { "无法替换旧下载文件" }
        if (await fileExists(fs, actualFile)) {
          await fs.delete(actualFile);
        }
        // check(temp.renameTo(actualFile)) { "无法保存下载文件" }
        await renameFile(fs, temp, actualFile);
        const actualLen = await fileLength(fs, actualFile);
        await dao.insertOrUpdate({
          ...task,
          status: 'DOWNLOADING',
          format: actualFormat,
          filePath: actualFile,
          downloadedBytes: actualLen,
          totalBytes: actualLen,
          progress: 1,
        });
        const completeMetadata = { ...((await readResume(fs, resume)) ?? {}), url: task.downloadUrl };
        await writeResume(fs, resume, { ...completeMetadata, complete: true, generated });
      }

      const latestRow = await dao.getTask(taskId);
      if (latestRow == null) {
        throw new Error('下载任务已取消');
      }
      let latest: DownloadTaskRecord = latestRow;
      const file = latest.filePath;
      const finalIntegrity = await checkFileIntegrity(fs, file, latest.format);
      if (!finalIntegrity.valid) {
        throw new Error('下载文件损坏，请重新下载');
      }
      latest = { ...latest, format: finalIntegrity.actualFormat ?? latest.format };

      const pending = await novels.pending(taskId);
      const novel =
        pending != null &&
        isWholeBookNovelSource(task.sourceId) &&
        pending.book.sourceId === task.sourceId &&
        pending.book.id === originalBookId(task.id, task.sourceId)
          ? pending
          : null;

      const importer = deps.importer;
      const books = deps.books;
      // A successful transfer is not necessarily a complete book. Count only
      // chapters actually written, not progress events (which include skips).
      let notice: string | null = null;
      if (novel != null && generated) {
        const archive = await openNovelArchive(fs, file, task.sourceId, novel.book.id);
        if (archive.missingCount > 0) {
          notice = `已保存 ${archive.ids.size} 章，缺 ${archive.missingCount} 章，可在目录补下`;
        } else if (novel.chapterIds || !archive.complete) {
          notice = `已保存 ${archive.ids.size} 章`;
        }
      }
      if (novel != null) {
        const baseline = await novels.baseline(novel.book.sourceId, novel.book.id);
        const old = await books?.getBookBySourceResource(novel.book.sourceId, novel.book.id);
        const baselineInfo = baseline?.novelInfo;
        const newInfo = novel.book.novelInfo;
        if (
          novel.replace &&
          old != null &&
          baselineInfo != null &&
          novelInfoHas(baselineInfo) &&
          newInfo != null &&
          novelInfoHas(newInfo) &&
          novelInfoRev(baselineInfo) !== novelInfoRev(newInfo)
        ) {
          const oldPath = old.filePath.replace(/^file:\/\//, '');
          const oldFp = await fingerprint(fs, oldPath);
          const newFp = await fingerprint(fs, file);
          if (oldFp != null && newFp != null && bytesEqual(oldFp, newFp)) {
            throw new Error('源站整本下载包尚未更新，已保留本地版本；请稍后重试');
          }
        }
        if (importer != null) {
          await importer.importDownloadedNovel(
            file,
            { ...novel.book, format: latest.format },
            novel.replace,
          );
        }
      } else if (importer != null) {
        await importer.importBookFromUri(
          file,
          `${task.title}.${latest.format}`,
          task.sourceId,
          originalBookId(task.id, task.sourceId),
        );
      }

      /*
       * Kotlin L332-345：导入成功后、`COMPLETED` 之前换一张更好的封面。
       *
       * `remoteCover = novel?.book?.cover ?: latest.coverUrl`；`currentCover` 是
       * `imported.coverUri`（非 http）指向的本地文件。整段在 `NonCancellable` 里，
       * 所以这里**不传** `deps.signal`（暂停边界也要做完，预算仍由 helper 的 5 秒封顶）。
       * 只有真的跑过导入（`importer != null`）才有 `imported` 这本书。
       */
      if (importer != null) {
        await applyBetterDownloadedCover(
          deps,
          task,
          latest,
          originalBookId(task.id, task.sourceId),
          novel?.book.cover ?? latest.coverUrl,
        );
      }

      // Once import commits, finish bookkeeping even if pause arrives at that
      // boundary (Android withContext(NonCancellable) — no ensureActive here).
      if (novel != null) {
        await novels.imported(taskId);
      }
      const doneLen = await fileLength(fs, file);
      await dao.insertOrUpdate({
        ...latest,
        status: 'COMPLETED',
        errorMessage: notice,
        downloadedBytes: doneLen,
        totalBytes: doneLen,
        progress: 1,
      } as DownloadTaskRecord);
      await secrets.remove(`download:${taskId}`);
      if (generatedDone !== undefined) await clearGuestNovelCheckpoint(fs, temp).catch(() => {});
      broadcaster.updateState(taskId, successState(file, notice));
      return 'success';
    }, deps.signal);
  } catch (e) {
    if (isAbortError(e)) {
      // Explicit cancel deleted the row; never recreate or rebroadcast it.
      const latest = await dao.getTask(taskId);
      if (latest != null && (latest.status === 'DOWNLOADING' || latest.status === 'PAUSED')) {
        const len = generatedDone ?? await fileLength(fs, temp);
        await dao.updateProgressAndStatus(taskId, 'PAUSED', len, total, null);
        broadcaster.updateState(taskId, pausedState(len, total));
      }
      throw e;
    }
    /*
     * Kotlin L355 `val message = failureMessage(e)` —— 四条分类（前台受限 / ENOSPC /
     * IOException / 首行截 120）。端口此前自造「存储空间不足，请清理后重试」，
     * 与 Android 的「存储空间不足」不一致（E214 遗留，本轮闭环）。
     */
    let message = failureMessage(e);
    const attempt = deps.runAttemptCount ?? 0;

    /*
     * Kotlin L356-363：前台受限 → 尝试 < 5 时 PENDING + retry，否则 PAUSED + failure。
     * `maxOf(temp.length(), latest.downloadedBytes)` 与 L360 逐字一致。
     */
    if (foregroundStartRestricted(e)) {
      const latestRow = await dao.getTask(taskId);
      if (latestRow == null) return 'skipped';
      const retry = attempt < PUBLIC_NOVEL_RETRY_LIMIT;
      const len = Math.max(await fileLength(fs, temp), latestRow.downloadedBytes);
      await dao.updateProgressAndStatus(taskId, retry ? 'PENDING' : 'PAUSED', len, total, message);
      broadcaster.updateState(taskId, retry ? DownloadStatePending : pausedState(latestRow.downloadedBytes, total));
      return retry ? 'retry' : 'failure';
    }

    /*
     * Kotlin L364-372：
     *   shouldRetryPublicNovel(...) ||
     *   (sourceId != "zlibrary" && runAttemptCount < 5 && e is IOException &&
     *       e !is FileNotFoundException && e.message?.contains("ENOSPC") != true)
     *   → PENDING + 「网络暂时中断，将从已保存章节继续下载」+ Result.retry()
     *
     * 端口此前**完全没有这一支**：任何 socket reset / 超时都直接 FAILED，
     * 而 Android 会重试 5 次（E216）。
     */
    if (
      shouldRetryPublicNovel(task.sourceId, e, attempt) ||
      (task.sourceId !== 'zlibrary' &&
        attempt < PUBLIC_NOVEL_RETRY_LIMIT &&
        isIoFailure(e) &&
        simpleNameOf(e) !== 'FileNotFoundException' &&
        !messageOf(e).toLowerCase().includes('enospc'))
    ) {
      const latestRow = await dao.getTask(taskId);
      if (latestRow == null) return 'skipped';
      const len = Math.max(await fileLength(fs, temp), latestRow.downloadedBytes);
      await dao.updateProgressAndStatus(taskId, 'PENDING', len, total, '网络暂时中断，将从已保存章节继续下载');
      broadcaster.updateState(taskId, DownloadStatePending);
      return 'retry';
    }
    if (validatingRemote && deps.networkConnected && !await deps.networkConnected().catch(() => true)) {
      const latest = await dao.getTask(taskId);
      if (latest && latest.status !== 'PAUSED' && latest.status !== 'CANCELLED') {
        const length = generatedDone ?? await fileLength(fs, temp);
        await dao.updateProgressAndStatus(taskId, 'PENDING', length, total, null);
        broadcaster.updateState(taskId, DownloadStatePending);
      }
      return 'skipped';
    }
    if (validatingRemote && task.sourceId === 'zlibrary' && recovery.count < 2 &&
      deps.recoverZLibraryDownload && shouldRetryZLibraryDownload(message) && !deps.signal?.aborted) {
      const excluded = new Set(recovery.excluded);
      let referer: string | undefined, cookie: string | undefined;
      try {
        const stored = JSON.parse(await secrets.get(`download:${taskId}`) ?? '{}') as Record<string, string>;
        referer = headerValue(stored, 'Referer'); cookie = headerValue(stored, 'Cookie');
      } catch { /* An old job may have no usable header record. */ }
      try { excluded.add(new URL(referer || task.downloadUrl).hostname.toLowerCase()); } catch { /* No valid previous host. */ }
      broadcaster.updateState(taskId, DownloadStatePending);
      try {
        let fromBrowser: DownloadInfo | null = null;
        if (recovery.count === 0 && referer && deps.resolveZLibraryChallenge && /验证或错误页|服务器未返回完整文件|HTTP 403/i.test(message)) {
          fromBrowser = await abortable(deps.resolveZLibraryChallenge(task, referer, cookie ?? null, deps.signal), deps.signal);
        }
        const result = fromBrowser ? { kind: 'success' as const, data: fromBrowser }
          : await abortable(deps.recoverZLibraryDownload(task, excluded), deps.signal);
        ensureActive(deps.signal);
        if (result.kind === 'success') {
          const latest = await dao.getTask(taskId);
          if (!latest) return 'skipped';
          const next = { ...result.data.headers, ...(result.data.referer ? { Referer: result.data.referer } : {}) };
          const raw = JSON.stringify(next);
          if (raw.length > 32 * 1024) throw new Error('下载请求头过大');
          if (Object.keys(next).length) await secrets.set(`download:${taskId}`, raw);
          else await secrets.remove(`download:${taskId}`);
          await dao.insertOrUpdate({ ...latest, downloadUrl: result.data.url, status: 'PENDING',
            downloadedBytes: 0, totalBytes: 0, errorMessage: null, progress: 0 });
          return performDownloadTask(taskId, deps, { count: recovery.count + 1, excluded: fromBrowser ? recovery.excluded : excluded });
        }
        if (result.exception.message) message += '；' + result.exception.message;
      } catch (error) {
        if (isAbortError(error) || deps.signal?.aborted) {
          const length = await fileLength(fs, temp);
          await dao.updateProgressAndStatus(taskId, 'PAUSED', length, total, null);
          broadcaster.updateState(taskId, pausedState(length, total));
          throw abortError();
        }
        if (error instanceof Error && error.message) message += '；' + error.message;
      }
    }
    if ((await dao.getTask(taskId)) != null) {
      const len = await fileLength(fs, temp);
      await dao.updateProgressAndStatus(taskId, 'FAILED', len, total, message);
      broadcaster.updateState(taskId, errorState(message));
    }
    return 'failure';
  }
}

function novelInfoHas(info: NonNullable<SearchBook['novelInfo']>): boolean {
  return (
    (info.updatedAt != null && info.updatedAt.trim() !== '') ||
    (info.latestChapter != null && info.latestChapter.trim() !== '') ||
    info.chapterCount != null ||
    info.volumeCount != null
  );
}

function novelInfoRev(info: NonNullable<SearchBook['novelInfo']>): string {
  return [
    info.updatedAt ?? '',
    info.latestChapter ?? '',
    info.chapterCount != null ? String(info.chapterCount) : '',
    info.volumeCount != null ? String(info.volumeCount) : '',
  ].join('|');
}

/* ------------------------------------------------------------------ */
/* Downloaded-cover refresh (DownloadWorker.kt:332-345)               */
/* ------------------------------------------------------------------ */

/**
 * Android `File(context.filesDir, "download_covers")` —— `downloads` 的**兄弟**目录。
 *
 * `downloadsDir` 就是 `filesDir/downloads`，所以剥掉最后一段即 `filesDir`；
 * 该段为空（web-mock 的宿主根）时用相对的 `download_covers`，与 Capacitor
 * `Directory.Data` 的根一致。
 */
export function downloadedCoversDir(downloadsDir: string): string {
  const norm = downloadsDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash >= 0 ? `${norm.slice(0, slash)}/download_covers` : 'download_covers';
}

/** 带 scheme 的不是本地封面文件（Android `startsWith("http")` 的推广）。 */
const NON_LOCAL_COVER_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Android `imported.coverUri?.takeUnless { it.startsWith("http") }?.let { File(...) }`
 * 与 `DownloadedCover.width(file)`：读本地已有封面的字节，作为「更宽才换」的基准。
 *
 * 返回 `undefined` = 没有可用的本地封面（Kotlin `local == null || !isFile` → `width = 0`）。
 * 三条拒绝：空串；带 scheme 的（`http(s)` / `data:` / `blob:`）—— 远程 URL 当本地路径读
 * 是无效路径；含 `..` 段的相对路径 —— 不允许读到应用目录之外。
 */
async function readLocalCoverBytes(
  fs: FileSystemApi,
  coverUri: string | null,
): Promise<Uint8Array | undefined> {
  if (coverUri === null) return undefined;
  const path = coverUri.startsWith('file://') ? coverUri.slice('file://'.length) : coverUri;
  if (path.trim() === '' || NON_LOCAL_COVER_SCHEME.test(path)) return undefined;
  if (path.replace(/\\/g, '/').split('/').includes('..')) return undefined;
  try {
    if (!(await fs.exists(path))) return undefined;
    const bytes = await fs.readFile(path);
    return bytes.length > 0 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/**
 * {@link findBetterDownloadedCover} 注入的请求器 —— 走**既有**的 `HttpClient` 端口。
 *
 * 与 Android `GenericCoverLoader.client(context)` 的语义对齐：
 *   · 只带 `User-Agent`（+ 站点防盗链 `Referer`，由 helper 决定），**绝不**携带下载任务的
 *     `Cookie` / `Authorization` 等私有凭据（Android 这条链上也没有 cookie jar 注入）；
 *   · `readImportBytes(12 MiB)` → `maxResponseBytes`；非 2xx / 空正文 / 超限一律 `null`
 *     （该候选被丢弃，不抛错）；
 *   · `timeout(4, SECONDS)` → `timeoutMs`，`signal` 原样透传给平台传输层（可取消）。
 */
async function requestDownloadedCover(
  http: HttpClient,
  url: string,
  options: DownloadedCoverRequestOptions,
): Promise<Uint8Array | null> {
  try {
    const response = await http.request({
      url,
      method: 'GET',
      headers: { 'User-Agent': GENERIC_COVER_USER_AGENT, ...options.headers },
      signal: options.signal,
      maxResponseBytes: options.maxBytes,
      timeoutMs: DOWNLOADED_COVER_REQUEST_TIMEOUT_MS,
    });
    if (response.status < 200 || response.status >= 300) return null;
    if (response.body.length === 0 || response.body.length > options.maxBytes) return null;
    return response.body;
  } catch {
    return null;
  }
}

/**
 * Android `DownloadWorker.kt:332-345` —— 导入之后、`COMPLETED` 之前换一张更好的封面。
 *
 * ```kotlin
 * val currentCover = imported.coverUri?.takeUnless { it.startsWith("http") }?.let { File(...) }
 * val remoteCover = novel?.book?.cover ?: latest.coverUrl
 * withContext(NonCancellable) {
 *     val betterCover = DownloadedCover.betterImage(context, remoteCover, currentCover, latest.sourceId)
 *     if (betterCover != null) {
 *         val folder = File(context.filesDir, "download_covers").apply { mkdirs() }
 *         val cover = File(folder, "${UUID.randomUUID()}.img")
 *         runCatching {
 *             cover.writeBytes(betterCover)
 *             check(db.bookDao().updateDownloadedCover(imported.id, imported.filePath, cover.absolutePath) == 1)
 *         }.onFailure { cover.delete() }
 *     }
 * }
 * ```
 *
 * 五条硬约束（逐条对齐 Kotlin）：
 *   1. **取不到更好的封面绝不打断下载** —— 整个步骤的所有异常都被吞掉；
 *   2. 先写 `.tmp` 再改名，**绝不**留下半个 `.img`；写盘失败/条件更新失败都删掉成品，
 *      失败时**保留** `imported.coverUri` 指向的当前本地封面；
 *   3. 条件更新（`id` + `filePath`）必须恰好命中 1 行，否则导入已被替换/删除 ——
 *      删除刚写的封面（Android `check(... == 1)`）；
 *   4. 任务行已消失（用户取消删了行）时不再落任何封面 —— 避免「过期完成」写回已删的书；
 *   5. 不碰 `src/core/library/**`、不改书库其它字段：封面字节与仓储都只经注入端口，
 *      也不上传/外发任何内容（`findBetterDownloadedCover` 只做一次 GET）。
 */
async function applyBetterDownloadedCover(
  deps: DownloadWorkerDeps,
  task: DownloadTaskRecord,
  latest: DownloadTaskRecord,
  resourceId: string,
  remoteCover: string | null,
): Promise<void> {
  const api = deps.covers;
  if (api === undefined || remoteCover === null || remoteCover.trim() === '') return;
  const fs = deps.fs;
  let coverPath: string | null = null;
  let tempPath: string | null = null;
  try {
    // 4) 取消删行之后不再写封面，也不重建行。
    const current = await deps.dao.getTask(task.id);
    if (current === null || current.status === 'CANCELLED') return;

    const imported = await api.importedBook(task.sourceId, resourceId);
    if (imported === null || !(imported.id > 0) || imported.filePath.trim() === '') return;

    const currentBytes = await readLocalCoverBytes(fs, imported.coverUri);
    const better = await findBetterDownloadedCover({
      coverUrl: remoteCover,
      ...(currentBytes !== undefined ? { currentBytes } : {}),
      request: (url, options) => requestDownloadedCover(deps.http, url, options),
      imageSize: probeImageSize,
      sourceId: latest.sourceId,
    });
    if (better === null || better.length === 0) return;

    // 请求期间用户取消会删掉任务行 —— 再确认一次，避免为已取消的任务落封面。
    const afterFetch = await deps.dao.getTask(task.id);
    if (afterFetch === null || afterFetch.status === 'CANCELLED') return;

    const dir = downloadedCoversDir(deps.downloadsDir);
    coverPath = `${dir}/${crypto.randomUUID()}.img`;
    tempPath = `${coverPath}.tmp`;
    // 2) 先写 `.tmp` 再改名：中断只会留下可清理的临时文件。
    await fs.writeFile(tempPath, better);
    await renameFile(fs, tempPath, coverPath);
    tempPath = null;

    // 3) `UPDATE books SET coverUri = ? WHERE id = ? AND filePath = ?` 必须命中 1 行。
    const updated = await api
      .updateDownloadedCover(imported.id, imported.filePath, coverPath)
      .catch(() => 0);
    if (updated === 1) coverPath = null; // 已归属书架行，不再清理
  } catch {
    // 1) 取不到更好的封面 / 写盘失败 / 仓储拒绝 —— 都不能打断下载。
  } finally {
    if (tempPath !== null) await deleteQuietly(fs, tempPath);
    if (coverPath !== null) await deleteQuietly(fs, coverPath);
  }
}

async function checkFileIntegrity(fs: FileSystemApi, path: string, format: string) {
  if (fs.readRange && fs.size) return validateDownloadFile({ size: await fs.size(path), read: (offset, length) => fs.readRange!(path, offset, length) }, format);
  return validateFileIntegrity(await fs.readFile(path), format);
}

async function fingerprint(fs: FileSystemApi, path: string): Promise<Uint8Array | null> {
  try {
    if (!(await fs.exists(path))) return null;
    return fs.sha256 ? await fs.sha256(path) : await sha256(await fs.readFile(path));
  } catch {
    return null;
  }
}

export type { DownloadTaskState };
