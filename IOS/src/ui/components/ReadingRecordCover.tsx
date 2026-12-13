import { useState } from 'react';
import { checkSourceUrl } from '@core/source/networkCalls';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { nodeDomain } from '@core/library/zLibraryNodeConfig';
import { isImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { buildCoverRequestHeaders } from '@core/library/zLibraryCoverLoader';
import { usePrivateImageSrc } from '@ui/hooks/usePrivateImageSrc';
import { useSourceCover } from '@ui/hooks/useSourceCover';

/** Source-backed records use the active source session. Local files are decoded from app storage. */
export interface ReadingRecordCoverProps {
  /**
   * Kotlin `cover: Any` — a `Uri`, a `java.io.File`, or a plain URL/path.
   * `null`/`undefined` renders the fallback box (Coil would show its placeholder,
   * i.e. nothing, in that case).
   */
  cover: string | null | undefined;
  /** Kotlin `sourceId: String?` — `"zlibrary"` selects the Z-Library loader. */
  sourceId?: string | null;
  /** Legacy display hints for a record whose source is no longer installed. */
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
  if (/^https?:/i.test(cover)) {
    if (sourceId?.startsWith('js_import_')) return null;
    try {
      checkSourceUrl(cover);
      const parsed = new URL(cover);
      if (parsed.username || parsed.password) return null;
    } catch { return null; }
  }
  return withSourceReferer(cover, sourceId);
}

/** Compatibility for old history records without an installed source. */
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
  const source = props.sourceId ? getLibraryRuntime()?.sourceManager?.getSource(props.sourceId) ?? null : null;
  const managed = lane === 'imported' || (source !== null && lane === 'remote');
  const { attach, image, onError } = useSourceCover(managed ? props.cover ?? null : null, source);
  const localSrc = usePrivateImageSrc(lane === 'private' ? props.cover ?? null : null);
  const src = managed ? image : lane === 'private' ? localSrc : resolveCoverUrl(props.cover, props.sourceId ?? null);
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

  // A record must never serialize cookies or tokens into the DOM.
  const hint = !managed && lane === 'remote' ? props.headers?.Referer : null;
  const publicReferer = hint && /^https?:\/\/[a-z0-9.-]+(?::\d+)?\/$/i.test(hint) ? hint : null;

  return (
    <img
      ref={attach}
      className={['reading-record-cover', props.className ?? ''].filter(Boolean).join(' ')}
      src={src}
      alt={props.contentDescription ?? ''}
      style={{ objectFit: 'cover', ...props.style }}
      data-cover-lane={lane}
      data-cover-headers={publicReferer ? `Referer=${publicReferer}` : undefined}
      referrerPolicy="no-referrer"
      onError={managed ? onError : () => setFailedFor(src)}
    />
  );
}
