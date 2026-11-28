import { useState } from 'react';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { nodeDomain } from '@core/library/zLibraryNodeConfig';
import { isImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { buildCoverRequestHeaders } from '@core/library/zLibraryCoverLoader';
import { usePrivateImageSrc } from '@ui/hooks/usePrivateImageSrc';
import { useSourceCover } from '@ui/hooks/useSourceCover';

/**
 * Kotlin → TS map
 * ──────────────
 * - `ui/components/ReadingRecordCover.kt` (26 non-blank lines) — FULL PORT
 *   line 15-27 `internal fun ReadingRecordCover(cover, sourceId, headers,
 *              contentDescription, modifier)`
 *
 * Kotlin body verbatim:
 *   val request = remember(context, cover, headers) {
 *     ImageRequest.Builder(context).data(cover).apply {
 *       headers.forEach { (name, value) -> addHeader(name, value) }
 *     }.build()
 *   }
 *   AsyncImage(model = request,
 *     imageLoader = if (sourceId == "zlibrary") ZLibraryCoverLoader.get(context)
 *                   else GenericCoverLoader.get(context),
 *     contentDescription = contentDescription,
 *     contentScale = ContentScale.Crop,
 *     modifier = modifier)
 *
 * ADAPTATION — Coil `AsyncImage` → `<img onError>` fallback
 * ────────────────────────────────────────────────────────
 * ① `ImageRequest.Builder().data(cover)` 接受的是 `Any`：`Uri` / `File` / URL / 裸路径
 *    **全部交给 Coil**，Coil 对 `File`/`content://`/`file://` 自己读字节。所以
 *    `StatisticsScreen.kt:723-733` 的 `localBook?.coverUri`（**应用私有路径**，
 *    `localBookImport.ts:198` 的 `imports/<uuid>/cover.<ext>`）在 Android 上画得出来。
 *    iOS 没有 Coil，WKWebView **读不了应用私有路径**（见 `usePrivateImageSrc.ts:5`），
 *    因此封面句柄分三路：
 *      · 导入源媒体引用 → `useSourceCover`（既有受限传输，见 ③）；
 *      · `http(s):` / `data:` / `blob:` / `capacitor:` → 直接当 `src`；
 *      · 其余（裸路径、`file://`）→ `usePrivateImageSrc` 读字节换成 `blob:` 地址。
 *    裸路径不再拼成 `file://…` 塞给 `<img>` —— 那在 WKWebView 里必然是裂图，
 *    而本地封面是统计页最常出现的一种（本地导入的书）。
 * ② `headers` — Coil attached them to the network request. A plain `<img>` cannot
 *    set request headers, so they are emitted as a `data-cover-headers` payload for
 *    a caller that swaps in an authenticated loader (fetch + blob URL). Only for the
 *    direct remote lane: a local `blob:` cover has no request to attach them to.
 *    This is the one functional gap; see the report.
 * ③ `ZLibraryCoverLoader` vs `GenericCoverLoader` differed in cookie/Referer
 *    injection; the web equivalent is the `sourceId` switch below, which appends
 *    the Referer as a query parameter, since that is what Z-Library's hotlink guard
 *    actually inspects. Only `http(s)` handles get it — a local path never does.
 * ④ `contentScale = ContentScale.Crop` → `object-fit: cover`.
 */
export interface ReadingRecordCoverProps {
  /**
   * Kotlin `cover: Any` — a `Uri`, a `java.io.File`, or a plain URL/path.
   * `null`/`undefined` renders the fallback box (Coil would show its placeholder,
   * i.e. nothing, in that case).
   */
  cover: string | null | undefined;
  /** Kotlin `sourceId: String?` — `"zlibrary"` selects the Z-Library loader. */
  sourceId?: string | null;
  /** Kotlin `headers: Map<String, String>` — see note ② above. */
  headers?: Record<string, string>;
  contentDescription?: string | null;
  className?: string;
  style?: React.CSSProperties;
}

/** Z-Library's hotlink guard keys off the Referer, which a URL param can carry. */
export const ZLIBRARY_SOURCE_ID = 'zlibrary';

/** `<img>` 能自己取到的地址（WKWebView 打开得动的 scheme）。 */
const DIRECT_IMAGE_URL = /^(https?:|data:|blob:|capacitor:)/i;

/**
 * 封面句柄的处理车道：
 *   · `imported`  —— 导入源媒体引用（受限传输）；
 *   · `remote`    —— `http(s)` / `data:` / `blob:` / `capacitor:`，直接上屏；
 *   · `private`   —— 应用私有路径（裸路径 / `file://`），必须读字节换 `blob:`；
 *   · `none`      —— 没有封面。
 */
export type CoverLane = 'imported' | 'remote' | 'private' | 'none';

export function coverLane(cover: string | null | undefined): CoverLane {
  const value = cover ?? null;
  if (value === null || value.trim() === '') return 'none';
  if (isImportedMediaReference(value)) return 'imported';
  return DIRECT_IMAGE_URL.test(value) ? 'remote' : 'private';
}

/**
 * Resolve the Coil `cover: Any` handle to a browser-loadable URL.
 *
 * 只处理 `remote` 车道：应用私有路径返回 `null`，因为 `<img>` 读不了它
 * （调用方要走 {@link coverLane} / `usePrivateImageSrc`）。
 */
export function resolveCoverUrl(
  cover: string | null | undefined,
  sourceId: string | null,
): string | null {
  const lane = coverLane(cover);
  if (lane !== 'remote' || cover == null) return null;
  return withSourceReferer(cover, sourceId);
}

/**
 * The Z-Library loader set a Referer header; the URL equivalent is `?referer=`.
 *
 * ⚠️ **值优先取节点域名，不是页面 origin。** Kotlin `ZLibraryCoverLoader.kt:47` 的拦截器写的是
 * `header("Referer", "https://${ZLibraryNodeConfig.domain}/")` —— 防盗链校验的是「请求来自
 * Z-Library 站内」，而 WebView 的 origin 是 `capacitor://localhost` 或某个本地端口，
 * 发给 covers.* 只会被判成外站盗链。此前一律用 `window.location.origin`，等于给防盗链
 * 递了一张「我不是本站」的名片。
 *
 * 回退：节点域名还没恢复时（`ZLibraryNodeConfig.domain` 初始值就是空串，启动后才由
 * `ZLibraryNodeManager.restoreSelection()` 写回），保留迁移前的 origin 行为，而不是拼出
 * Kotlin 那句 `https:///`（那是个不可用地址，会把封面变成必然 403）。两条分支都只是
 * 「尽力带上一个 Referer」；真正的凭据通道是 `data-cover-headers` + 鉴权加载器（见 ②）。
 */
function withSourceReferer(url: string, sourceId: string | null): string {
  if (sourceId !== ZLIBRARY_SOURCE_ID) return url;
  // 只有 http(s) 句柄能带查询参数：`data:` / `blob:` / `capacitor:` 上追加会毁掉 URL。
  if (!/^https?:/i.test(url)) return url;
  if (url.includes('referer=')) return url;
  if (typeof window === 'undefined') return url;
  const referer = sourceReferer(url);
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}referer=${encodeURIComponent(referer)}`;
}

/**
 * `https://<节点域名>/`（Kotlin `ZLibraryCoverLoader.kt:47`）；域名未知时退回页面 origin。
 * 走 `buildCoverRequestHeaders` 而不是在这里拼字符串：那是已移植的拦截器本体，
 * 两处各写一份必然漂移。
 */
function sourceReferer(url: string): string {
  let domain = '';
  try {
    domain = nodeDomain();
  } catch {
    // 与 Kotlin 的 `runCatching { ZLibraryNodeConfig.domain }.getOrDefault("")` 同义。
    domain = '';
  }
  if (domain.trim() === '') return window.location.origin;
  return buildCoverRequestHeaders({
    url,
    cookie: null,
    nodeCookie: null,
    nodeDomain: domain,
  }).Referer ?? `https://${domain}/`;
}

export function ReadingRecordCover(props: ReadingRecordCoverProps) {
  const lane = coverLane(props.cover);
  const source = lane === 'imported' && props.sourceId
    ? getLibraryRuntime()?.sourceManager?.getSource(props.sourceId) ?? null
    : null;
  const { attach, image } = useSourceCover(lane === 'imported' ? props.cover ?? null : null, source);
  /*
   * Keep the local decoder mounted for the whole private-lane lifetime (hook order must
   * stay unconditional), but hand it `null` on every other lane so it never reads bytes.
   */
  const localSrc = usePrivateImageSrc(lane === 'private' ? props.cover ?? null : null);
  const src = lane === 'imported' ? image : lane === 'private' ? localSrc : resolveCoverUrl(props.cover, props.sourceId ?? null);
  // The latch is keyed on the URL, so a *new* cover automatically starts clean —
  // exactly what Kotlin's `remember(context, cover, headers)` rebuild did. React's
  // documented "adjust state during render" pattern avoids a `setState` in an
  // effect (`react-hooks/set-state-in-effect`).
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const failed = failedFor !== null && failedFor === src;

  if (failedFor !== null && failedFor !== src) {
    setFailedFor(null);
  }

  if (src === null || failed) {
    return (
      <span
        ref={attach}
        className={['reading-record-cover', props.className ?? ''].filter(Boolean).join(' ')}
        style={props.style}
        role="img"
        aria-label={props.contentDescription ?? ''}
      />
    );
  }

  // `headers` 是远端请求的凭据载荷；本地 `blob:` 封面没有请求，不能挂上去。
  const headers = lane === 'remote' ? props.headers ?? {} : {};
  const headerKeys = Object.keys(headers);
  const headerSig =
    headerKeys.length > 0
      ? headerKeys.map((k) => `${k}=${headers[k] ?? ''}`).join('&')
      : '';

  return (
    <img
      ref={attach}
      className={['reading-record-cover', props.className ?? ''].filter(Boolean).join(' ')}
      src={src}
      alt={props.contentDescription ?? ''}
      style={{ objectFit: 'cover', ...props.style }}
      data-cover-lane={lane}
      data-cover-headers={headerSig === '' ? undefined : headerSig}
      onError={() => setFailedFor(src)}
    />
  );
}
