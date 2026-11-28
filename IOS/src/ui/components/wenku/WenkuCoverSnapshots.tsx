/**
 * `ui/wenku/WenkuCoverSnapshots.kt`（143 行）的 React 层一半。
 *
 * 这个 Kotlin 文件其实是**两件事**：
 *   - `object WenkuCoverSnapshots` + `object WenkuFlightSources`（纯状态，L22-72）→ 已在
 *     `@core/wenku/parityNames` 里逐条移植（含 L23 `MAX_ENTRIES = 32` 的 accessOrder LRU）；
 *   - `@Composable fun WenkuCoverSnapshot(key, painter, maxEdgePx)`（L81-107）与
 *     `fun rasterizeWenkuCover(drawable, maxEdgePx)`（L109-143）→ **本文件**。
 *
 * Kotlin → TS 映射（本文件）
 * ────────────────────────
 *   L81-107  `WenkuCoverSnapshot(key, painter, maxEdgePx = 1080)` → `<WenkuCoverSnapshot>`
 *   L92-98   首次光栅化并 `put`                                 → `capture()` 第一段
 *   L96-99   `delay(420)` 后**再**光栅化一次覆盖（crossfade 全透明）→ `capture()` 第二段
 *   L109-143 `rasterizeWenkuCover(drawable, maxEdgePx)`          → `rasterizeWenkuCover()`
 *   L117-127 尺寸兜底（360 / ×1.4）与长边缩放                     → `wenkuCoverRasterSize()`
 *
 * 为什么必须做「第二次光栅化」：Coil 的 `.crossfade(true)` 把 drawable 包进
 * `CrossfadeDrawable`，`State.Success` 那一刻整张接近全透明 —— 直接把这一张丢给飞行层，
 * 纸飞起来是半透明的、能透出下面的目录（Kotlin L95-97 的实测记录，R14）。
 * 等 420ms 淡入跑完再抓一次覆盖；失败就保留第一次的结果。
 *
 * 平台差异（已登记 E222）
 * ─────────────────────
 *   - Coil `AsyncImagePainter.state` → 调用方直接把已解码的图像来源传进来
 *     （`<img>` / `ImageBitmap` / 已知尺寸的占位）。本工程没有 Coil。
 *   - `Bitmap.createScaledBitmap(…, filter = true)` → canvas `drawImage` 双线性 +
 *     `imageSmoothingQuality = 'high'`（与 `webGodCoverComposer` 的注释同一套理由）。
 *   - `Bitmap.Config.HARDWARE` 的软件复制分支不存在：Web 走 canvas，没有硬件位图概念。
 *   - 贴图句柄是 **data URL**，不是 `ImageBitmap` —— 飞行层要把它塞进 CSS
 *     `background-image`（WebGL 路径由 `webCurlGl` 自己 rasterise，不经这里）。
 */
import { useEffect, type ReactElement } from 'react';

import {
  WENKU_COVER_SNAPSHOT_MAX_ENTRIES,
  WenkuCoverSnapshots,
} from '@core/wenku/parityNames';

/** Kotlin L81 `maxEdgePx: Int = 1080`。 */
export const WENKU_COVER_SNAPSHOT_MAX_EDGE_PX = 1080;

/** Kotlin L96 `delay(420)`。 */
export const WENKU_COVER_SNAPSHOT_CROSSFADE_MS = 420;

/** Kotlin L124 `else 360`（固有宽度缺失时的兜底）。 */
export const WENKU_COVER_SNAPSHOT_FALLBACK_WIDTH = 360;
/** Kotlin L125 `(width * 1.4f).toInt()`（固有高度缺失时的兜底比例）。 */
export const WENKU_COVER_SNAPSHOT_FALLBACK_RATIO = 1.4;

/** 一张可直接进 CSS `background-image` 的飞行贴图。 */
export interface WenkuCoverSnapshotHandle {
  readonly width: number;
  readonly height: number;
  /** `data:image/png;base64,…`。 */
  readonly dataUrl: string;
}

/** 进程级单例：Kotlin `object WenkuCoverSnapshots` 只有一个。 */
export const wenkuCoverSnapshots = new WenkuCoverSnapshots<WenkuCoverSnapshotHandle>(
  WENKU_COVER_SNAPSHOT_MAX_ENTRIES,
);

/** Kotlin L117-127：`width`/`height` 的兜底与长边缩放（纯函数，测试直接核对）。 */
export function wenkuCoverRasterSize(
  intrinsicWidth: number,
  intrinsicHeight: number,
  maxEdgePx: number = WENKU_COVER_SNAPSHOT_MAX_EDGE_PX,
): { readonly width: number; readonly height: number } | null {
  const width = intrinsicWidth > 0 ? intrinsicWidth : WENKU_COVER_SNAPSHOT_FALLBACK_WIDTH;
  const height = intrinsicHeight > 0 ? intrinsicHeight : Math.trunc(width * WENKU_COVER_SNAPSHOT_FALLBACK_RATIO);
  // Kotlin L128 `if (width <= 0 || height <= 0) return null`
  if (width <= 0 || height <= 0) return null;
  const longest = Math.max(width, height);
  // Kotlin L130-132 `if (longest > maxEdgePx) maxEdgePx.toFloat() / longest else 1f`
  const scale = longest > maxEdgePx ? maxEdgePx / longest : 1;
  return {
    width: Math.max(1, Math.trunc(width * scale)),
    height: Math.max(1, Math.trunc(height * scale)),
  };
}

/** 可光栅化的图像来源，对应 Kotlin 的 `Drawable`。 */
export type WenkuCoverImageSource =
  | { readonly kind: 'element'; readonly element: HTMLImageElement }
  | { readonly kind: 'bitmap'; readonly bitmap: ImageBitmap }
  | { readonly kind: 'size'; readonly width: number; readonly height: number };

function intrinsicSize(source: WenkuCoverImageSource): { width: number; height: number } {
  if (source.kind === 'element') {
    return {
      width: source.element.naturalWidth || source.element.width,
      height: source.element.naturalHeight || source.element.height,
    };
  }
  if (source.kind === 'bitmap') return { width: source.bitmap.width, height: source.bitmap.height };
  return { width: source.width, height: source.height };
}

/**
 * L109-143 `rasterizeWenkuCover(drawable, maxEdgePx)`。
 *
 * Kotlin 的两条路径合并成一条：先拿底层位图（`BitmapDrawable.bitmap`）直接缩放；
 * 拿不到就建一张目标尺寸的空位图再 `drawable.draw(canvas)`。Web 侧 canvas
 * `drawImage` 一次就覆盖两种情形（源可以是 `<img>` / `ImageBitmap`，也可以只画底色）。
 *
 * 返回 `null` = 这张图拿不到像素（Kotlin 同样 `?: return null`），飞行层回落纸面底色。
 */
export function rasterizeWenkuCover(
  source: WenkuCoverImageSource | null,
  maxEdgePx: number = WENKU_COVER_SNAPSHOT_MAX_EDGE_PX,
): WenkuCoverSnapshotHandle | null {
  if (source === null) return null;
  const intrinsic = intrinsicSize(source);
  const size = wenkuCoverRasterSize(intrinsic.width, intrinsic.height, maxEdgePx);
  if (size === null) return null;
  // jsdom / Node worker 里没有 canvas：显式返回 null，不静默冒充成功
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) return null;
  // Kotlin `Bitmap.createScaledBitmap(software, widthPx, heightPx, filter = true)` 的等价物
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  if (source.kind === 'element') context.drawImage(source.element, 0, 0, size.width, size.height);
  else if (source.kind === 'bitmap') context.drawImage(source.bitmap, 0, 0, size.width, size.height);
  try {
    return { width: size.width, height: size.height, dataUrl: canvas.toDataURL('image/png') };
  } catch {
    // 跨域污染的 canvas 会抛 SecurityError —— 与 Kotlin「光栅化失败保留第一次结果」同语义
    return null;
  }
}

export interface WenkuCoverSnapshotProps {
  /** Kotlin `key: Any?` —— `null` 时什么也不做（占位封面）。 */
  readonly coverKey: string | null;
  /** 已解码的图像来源，对应 Kotlin 的 `painter`（`AsyncImagePainter.State.Success` 才有值）。 */
  readonly source: WenkuCoverImageSource | null;
  /** Kotlin `maxEdgePx: Int = 1080`。 */
  readonly maxEdgePx?: number;
}

/**
 * L81-107 `WenkuCoverSnapshot(key, painter, maxEdgePx)`。
 *
 * 副作用组件：把解码结果登记进 `wenkuCoverSnapshots`，不产出 DOM（返回 `null`）。
 */
export function WenkuCoverSnapshot(props: WenkuCoverSnapshotProps): ReactElement | null {
  const { coverKey, source, maxEdgePx = WENKU_COVER_SNAPSHOT_MAX_EDGE_PX } = props;
  useEffect(() => {
    if (coverKey === null || source === null) return undefined;
    let cancelled = false;
    const capture = (): void => {
      const handle = rasterizeWenkuCover(source, maxEdgePx);
      if (!cancelled) wenkuCoverSnapshots.put(coverKey, handle);
    };
    // L92-93 首次光栅化
    capture();
    // L96-99 等淡入跑完再抓一次覆盖；失败（handle === null）就保留第一次的结果
    const timer = setTimeout(() => {
      const opaque = rasterizeWenkuCover(source, maxEdgePx);
      if (!cancelled && opaque !== null) wenkuCoverSnapshots.put(coverKey, opaque);
    }, WENKU_COVER_SNAPSHOT_CROSSFADE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [coverKey, source, maxEdgePx]);
  return null;
}
