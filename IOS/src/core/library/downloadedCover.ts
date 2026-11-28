/**
 * `library/DownloadedCover.kt`（Android 1.6.8，74 行）—— 下载时顺手取更好的封面。
 *
 * ```kotlin
 * internal object DownloadedCover {
 *     private fun width(options: BitmapFactory.Options): Int =
 *         minOf(options.outWidth, options.outHeight * 7 / 10).coerceAtLeast(0)   // L17-18
 *
 *     fun originalUrl(cover: String): String                                      // L23-30
 *     suspend fun betterImage(context, cover, local, sourceId, sourceHeaders): ByteArray?  // L32-73
 * }
 * ```
 *
 * 三条语义：
 *   ① **只认 MangaDex 的缩放后缀**：`uploads.mangadex.org/covers/…xxx.256.jpg` / `.512.jpg`
 *      去掉后缀才是原图；其他站点的 URL 原样返回（`originalUrl` 保持不变）。
 *   ② `width()` 是「竖版裁切里真正能用的宽度」—— `min(outWidth, outHeight * 7 / 10)`，
 *      因为封面显示成 44×62 的竖图时只会用到中间那一竖条。用它决定「新图是不是更好」。
 *   ③ `betterImage` 在整个流程上有 **5 秒总超时**、每个候选 URL **4 秒请求超时**、
 *      **12 MiB** 上限，并且 `ixdzs8` / `wenku8_library` 两站要带 `Referer`
 *      （否则它们的图床直接 403）。任何异常都被吞掉 —— 取不到更好的封面不能打断下载。
 */

// 安全策略复用（不新造一套）：字面量内网目标与非 HTTPS 凭据。
import { checkSourceUrl, insecureCredentialViolation } from '../source/networkCalls';

/** `DownloadedCover.kt:18` `options.outHeight * 7 / 10` 的分母，竖版裁切比例。 */
export const COVER_CROP_DENOMINATOR = 10;
/** `DownloadedCover.kt:18` 的分子。 */
export const COVER_CROP_NUMERATOR = 7;
/** `DownloadedCover.kt:40` `withTimeoutOrNull(5_000)` —— 整个「找更好的封面」的预算。 */
export const DOWNLOADED_COVER_TIMEOUT_MS = 5000;
/** `DownloadedCover.kt:57` `timeout(4, SECONDS)` —— 单个候选 URL 的请求超时。 */
export const DOWNLOADED_COVER_REQUEST_TIMEOUT_MS = 4000;
/** `DownloadedCover.kt:63` `readImportBytes(12 * 1024 * 1024)`。 */
export const DOWNLOADED_COVER_MAX_BYTES = 12 * 1024 * 1024;

/** `DownloadedCover.kt:23-30` 会去后缀的 MangaDex 缩放后缀（顺序即匹配顺序）。 */
export const MANGADEX_COVER_SUFFIXES = ['.256.jpg', '.512.jpg'] as const;
/** `DownloadedCover.kt:26` `if (url.host != "uploads.mangadex.org" || !path.startsWith("/covers/"))`。 */
export const MANGADEX_COVER_HOST = 'uploads.mangadex.org';
export const MANGADEX_COVER_PATH_PREFIX = '/covers/';

/**
 * `DownloadedCover.kt:32-47` 需要 `Referer` 的两站：
 *
 * ```kotlin
 * when (sourceId) {
 *     "ixdzs8" -> mapOf("Referer" to "https://ixdzs8.com/")
 *     "wenku8_library" -> mapOf("Referer" to "https://wenku8.ywy.moe/")
 *     else -> emptyMap()
 * }
 * ```
 */
export const DOWNLOADED_COVER_REFERERS: Readonly<Record<string, string>> = {
  ixdzs8: 'https://ixdzs8.com/',
  wenku8_library: 'https://wenku8.ywy.moe/',
};

/**
 * `DownloadedCover.kt:17-18` `width(options)` —— 竖版裁切里真正可用的宽度。
 *
 * ```kotlin
 * minOf(options.outWidth, options.outHeight * 7 / 10).coerceAtLeast(0)
 * ```
 *
 * `outWidth` / `outHeight` 是 `BitmapFactory.Options.inJustDecodeBounds = true` 解出来的
 * 原始像素尺寸（不解码像素本身）。
 */
export function downloadedCoverWidth(width: number, height: number): number {
  return Math.max(0, Math.min(width, Math.trunc((height * COVER_CROP_NUMERATOR) / COVER_CROP_DENOMINATOR)));
}

/**
 * `DownloadedCover.kt:23-30` `originalUrl(cover)`。
 *
 * 只处理 MangaDex；其余 URL（含非法 URL）一律原样返回。
 */
export function originalUrl(cover: string): string {
  let url: URL;
  try {
    url = new URL(cover);
  } catch {
    return cover;
  }
  if (url.host !== MANGADEX_COVER_HOST || !url.pathname.startsWith(MANGADEX_COVER_PATH_PREFIX)) return cover;
  const suffix = MANGADEX_COVER_SUFFIXES.find((candidate) => url.pathname.endsWith(candidate));
  if (suffix === undefined) return cover;
  url.pathname = url.pathname.slice(0, -suffix.length);
  return url.toString();
}

/** `DownloadedCover.betterImage` 的候选顺序：`listOf(original, url).distinct()`（L39）。 */
export function downloadedCoverCandidates(cover: string): readonly string[] {
  const original = originalUrl(cover);
  return original === cover ? [cover] : [original, cover];
}

/** `DownloadedCover.kt:45-49` 的请求头：`sourceHeaders?.invoke(candidate).orEmpty().ifEmpty { 站点默认 }`。 */
export function downloadedCoverHeaders(
  sourceId: string,
  sourceHeaders: Readonly<Record<string, string>> | null,
): Readonly<Record<string, string>> {
  if (sourceHeaders !== null && Object.keys(sourceHeaders).length > 0) return sourceHeaders;
  const referer = DOWNLOADED_COVER_REFERERS[sourceId];
  return referer === undefined ? {} : { Referer: referer };
}

/**
 * `DownloadedCover.betterImage` 的判定：`if (width(bounds) > existing) return bytes`（L68）。
 *
 * 即：**新封面必须严格更宽**才采纳；同宽或更窄都保留原来的本地图。
 * `existing` 是本地已有封面的 `width(local)`（文件不存在时为 0）。
 */
export function downloadedCoverIsBetter(existingWidth: number, candidateWidth: number): boolean {
  return candidateWidth > existingWidth;
}

/* ══════════════ IO 选择：betterImage 的注入式移植（1.6.9 补口） ══════════════ */

/**
 * 端口新增（非 Kotlin）：候选请求开始前要求的最小剩余预算。
 *
 * `withTimeoutOrNull(5_000)` 在只剩几毫秒时**仍会**进入下一次 `execute()`，随即被取消 ——
 * 一次注定失败的建连/心跳。留一点余量直接收手，结果（`null`）与 Kotlin 相同。
 */
export const DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS = 250;

/** 平台实际签名适配器收到的每次请求参数（`Request.Builder` + `readImportBytes` 的上限）。 */
export interface DownloadedCoverRequestOptions {
  /** `DownloadedCover.kt:45-49` 解析出的请求头（站点 Referer 或调用方给的）。 */
  readonly headers: Readonly<Record<string, string>>;
  /** 父取消 + 总预算 + 单请求超时，三者的并集。 */
  readonly signal: AbortSignal;
  /** `readImportBytes(12 * 1024 * 1024)` 的字节上限，恒为 {@link DOWNLOADED_COVER_MAX_BYTES}。 */
  readonly maxBytes: number;
}

/**
 * 真正发请求的适配器 —— **必须由宿主注入已签名的平台实现**。
 *
 * 返回 `null` 表示该候选不可用（非 2xx、空正文、被取消……），不要抛异常来表达这一点。
 * 本文件不出现 `fetch`、不持有网络能力，也不做重定向/凭据策略以外的任何网络决策。
 */
export type DownloadedCoverRequest = (
  url: string,
  options: DownloadedCoverRequestOptions,
) => Promise<Uint8Array | null>;

/** `BitmapFactory.Options.outWidth/outHeight` 的最小形状。 */
export interface DownloadedCoverSize {
  readonly width: number;
  readonly height: number;
}

/**
 * `BitmapFactory.decodeByteArray(bytes, 0, size, bounds)` 的替身（`inJustDecodeBounds`）。
 *
 * 返回 `null` = 解不出边界（= Android 的 `outWidth <= 0`），该候选被丢弃。
 * 可以是 async（宿主可能用 `createImageBitmap` 之类的异步探针）。
 */
export type DownloadedCoverImageSize = (
  bytes: Uint8Array,
) => DownloadedCoverSize | null | Promise<DownloadedCoverSize | null>;

/** {@link findBetterDownloadedCover} 的入参。 */
export interface FindBetterDownloadedCoverArgs {
  /** `betterImage(cover = …)`：书本记录的远程封面 URL。非 HTTP(S) → 直接 `null`。 */
  readonly coverUrl: string;
  /** 本地已有封面字节（Kotlin 的 `local: File?`）。缺省视为「没有本地图」`width = 0`。 */
  readonly currentBytes?: Uint8Array | undefined;
  /** 宿主注入的已签名平台请求器。 */
  readonly request: DownloadedCoverRequest;
  /** 宿主注入的边界探针（`inJustDecodeBounds` 等价物）。 */
  readonly imageSize: DownloadedCoverImageSize;
  /** 父取消（下载任务取消 / 页面卸载）。取消 = 抛 `AbortError`，与 Kotlin 的 `CancellationException` 一致。 */
  readonly signal?: AbortSignal | undefined;
  /** `betterImage(sourceId = …)`：只用于选站点默认 `Referer`，其余值不产生请求头。 */
  readonly sourceId?: string | undefined;
  /** `betterImage(sourceHeaders = …)`：按候选 URL 取头；返回空表/`null` 时回落到站点默认（`ifEmpty`）。 */
  readonly sourceHeaders?:
    | ((url: string) => Readonly<Record<string, string>> | null | Promise<Readonly<Record<string, string>> | null>)
    | undefined;
}

function downloadedCoverAbortError(): DOMException {
  return new DOMException('下载封面已取消', 'AbortError');
}

/**
 * 父取消判据。
 *
 * 单独成一个函数是有原因的：直接写 `parent?.aborted === true` 会让 TS 在第一次判断后
 * 把 `aborted` 收窄成 `false`（`AbortSignal.aborted` 是 readonly boolean），
 * 后面的重复判断会被判成「类型无交集」。`aborted` 是**会变**的运行时状态，
 * 收窄在这里本来就是错的 —— 走函数调用可以拿到每次的实时值。
 */
function downloadedCoverAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** 大小写不敏感取值 —— OkHttp 的 `request.header(name)` 语义。 */
function downloadedCoverHeader(
  headers: Readonly<Record<string, string>>,
  name: string,
): string | null {
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? null : (headers[key] ?? null);
}

/** 把多个取消源并成一个信号；`dispose()` 摘掉全部监听（不留悬挂 handler）。 */
function downloadedCoverLink(
  sources: ReadonlyArray<AbortSignal | undefined>,
): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const removers: Array<() => void> = [];
  for (const source of sources) {
    if (source === undefined) continue;
    if (source.aborted) {
      controller.abort();
      break;
    }
    const onAbort = (): void => controller.abort();
    source.addEventListener('abort', onAbort, { once: true });
    removers.push(() => source.removeEventListener('abort', onAbort));
  }
  return {
    signal: controller.signal,
    dispose: () => {
      for (const remove of removers) remove();
    },
  };
}

/** 让一次 await 也受预算约束：适配器即使无视 `signal` 也不会把调用方拖过期限。 */
function downloadedCoverWithin<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => {});
    return Promise.reject(downloadedCoverAbortError());
  }
  const guarded = work.catch((error: unknown) => {
    if (signal.aborted) throw downloadedCoverAbortError();
    throw error;
  });
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(downloadedCoverAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    void guarded.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/**
 * `DownloadedCover.kt:32-73` `suspend fun betterImage(...)` 的端口。
 *
 * 逐条对应：
 *   · L39  `cover.toHttpUrlOrNull() ?: return null` → 解析失败 / 非 HTTP(S) → `null`；
 *   · L40  `existing = width(local)` → {@link downloadedCoverWidth}`(currentBytes)`，缺省 0；
 *   · L42  `withTimeoutOrNull(5_000)` → 总预算 {@link DOWNLOADED_COVER_TIMEOUT_MS}，
 *          同时罩住请求**与**边界探测（Kotlin 的 `withTimeout` 罩的是整个块）；
 *   · L43  `listOf(original, url).distinct()` → {@link downloadedCoverCandidates}；
 *   · L45-49 `sourceHeaders?.invoke(candidate).orEmpty().ifEmpty { 站点默认 }`
 *          → {@link downloadedCoverHeaders}（空表才回落，`else -> emptyMap()`）；
 *   · L52-54 `Request.Builder().url(candidate).header(…)` → 只作为参数交给注入的 `request`；
 *   · L57  `timeout(4, SECONDS)` → 每次请求 `min(4_000, 剩余预算)`；
 *   · L60  `readImportBytes(12 * 1024 * 1024)` → `maxBytes`，超限/空正文按坏图丢弃；
 *   · L62-64 `decodeByteArray(…, inJustDecodeBounds)` + `width(bounds) > existing`
 *          → {@link downloadedCoverIsBetter}（严格更宽才换）；
 *   · L65-69 `catch (CancellationException) { throw }` / `catch (_) { }`
 *          → 父取消抛 `AbortError`，其余异常吞掉继续下一个候选。
 *
 * 额外的安全约束（来自 `core/source/networkCalls`）：
 *   · {@link checkSourceUrl} —— 字面量内网/回环/`.local` 目标直接跳过该候选；
 *   · {@link insecureCredentialViolation} —— 非 HTTPS 目标**绝不**携带
 *     `Cookie` / `Authorization` / `Proxy-Authorization`，命中即跳过该候选（不发请求）。
 *
 * 不做的事：不落盘、不改页面、不读全局网络配置；没有候选可用时安静返回 `null`
 * （取不到更好的封面不能打断下载）。
 */
export async function findBetterDownloadedCover(
  args: FindBetterDownloadedCoverArgs,
): Promise<Uint8Array | null> {
  const parent = args.signal;
  if (downloadedCoverAborted(parent)) throw downloadedCoverAbortError();
  let cover: URL;
  try {
    cover = new URL(args.coverUrl);
  } catch {
    return null;
  }
  if (cover.protocol !== 'http:' && cover.protocol !== 'https:') return null;

  const deadline = Date.now() + DOWNLOADED_COVER_TIMEOUT_MS;
  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), DOWNLOADED_COVER_TIMEOUT_MS);
  try {
    let existingSize: DownloadedCoverSize | null = null;
    if (args.currentBytes !== undefined) {
      try {
        existingSize = await downloadedCoverWithin(
          Promise.resolve(args.imageSize(args.currentBytes)),
          budget.signal,
        );
      } catch {
        if (downloadedCoverAborted(parent)) throw downloadedCoverAbortError();
        existingSize = null;
      }
    }
    const existing =
      existingSize === null ? 0 : downloadedCoverWidth(existingSize.width, existingSize.height);

    for (const candidate of downloadedCoverCandidates(cover.toString())) {
      if (downloadedCoverAborted(parent)) throw downloadedCoverAbortError();
      const remaining = deadline - Date.now();
      if (remaining < DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS) return null;

      let supplied: Readonly<Record<string, string>> | null = null;
      if (args.sourceHeaders !== undefined) {
        try {
          supplied = await downloadedCoverWithin(
            Promise.resolve(args.sourceHeaders(candidate)),
            budget.signal,
          );
        } catch {
          if (downloadedCoverAborted(parent)) throw downloadedCoverAbortError();
          // 头拿不到就不发这次请求（比 Kotlin 更保守：不带未知的凭据集合出门）。
          continue;
        }
      }

      const headers = downloadedCoverHeaders(args.sourceId ?? '', supplied);
      try {
        checkSourceUrl(candidate);
        if (insecureCredentialViolation(candidate, (name) => downloadedCoverHeader(headers, name)) !== null) {
          continue;
        }
      } catch {
        continue;
      }

      // 取头是 async 的，可能吃掉大半预算 —— 重算剩余，别拿过期的值当单请求超时。
      const left = deadline - Date.now();
      if (left < DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS) return null;
      const attempt = downloadedCoverLink([parent, budget.signal]);
      const requestTimeout = new AbortController();
      const requestTimer = setTimeout(
        () => requestTimeout.abort(),
        Math.min(DOWNLOADED_COVER_REQUEST_TIMEOUT_MS, left),
      );
      const requestLink = downloadedCoverLink([attempt.signal, requestTimeout.signal]);
      let bytes: Uint8Array | null = null;
      try {
        bytes = await downloadedCoverWithin(
          Promise.resolve(
            args.request(candidate, {
              headers: { ...headers },
              signal: requestLink.signal,
              maxBytes: DOWNLOADED_COVER_MAX_BYTES,
            }),
          ),
          requestLink.signal,
        );
      } catch {
        bytes = null;
      } finally {
        clearTimeout(requestTimer);
        requestLink.dispose();
        attempt.dispose();
      }
      if (downloadedCoverAborted(parent)) throw downloadedCoverAbortError();
      if (bytes === null || bytes.length === 0 || bytes.length > DOWNLOADED_COVER_MAX_BYTES) continue;

      let size: DownloadedCoverSize | null = null;
      try {
        size = await downloadedCoverWithin(Promise.resolve(args.imageSize(bytes)), budget.signal);
      } catch {
        if (downloadedCoverAborted(parent)) throw downloadedCoverAbortError();
        size = null;
      }
      if (size === null) continue;
      if (downloadedCoverIsBetter(existing, downloadedCoverWidth(size.width, size.height))) return bytes;
    }
    // 预算耗尽与「所有候选都不更好」同样返回 null —— 不打断下载。
    return null;
  } finally {
    clearTimeout(budgetTimer);
  }
}
