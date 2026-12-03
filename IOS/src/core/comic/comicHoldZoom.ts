/**
 * comicHoldZoom.ts — 漫画阅读器专用的长按放大过渡（只服务 ComicReaderPage）。
 *
 * 权威：Android 兄弟提交 `92b7f922`（1.6.12 / 274，`ComicZoomGesture.kt`）：
 *   · `COMIC_ZOOM_ANIM_MS = 220` —— 双击档位、长按放大、松手还原共用同一时长；
 *   · `animateHoldZoomIn(target, focal)` —— 长按不再 `snapZoomTo` 瞬跳，而是在
 *     220ms 内逐帧插值；动画期间手指位移累计到 `holdPanX/Y`，由动画帧合成；
 *   · `targetOffsets(targetScale, focal)` —— 以当前倍率/偏移为起点，把 focal
 *     点钉在原处，并按**目标倍率**的平移边界夹紧；
 *   · 每帧 `offsetX/Y` 再按**当前倍率**的边界夹紧（两端都在界内时无焦点漂移）。
 *
 * 这里只放纯数学，不碰 Compose / DOM / 共享的小说翻页引擎。UI 层用
 * `requestAnimationFrame` 驱动同一组函数；测试直接喂确定性进度值。
 */

/** `ComicZoomGesture.kt:51 COMIC_ZOOM_ANIM_MS`。 */
export const COMIC_ZOOM_ANIM_MS = 220

/** `animateHoldZoomIn` 的目标上限：`minOf(2.8f, mediumScale())`。 */
export const COMIC_HOLD_ZOOM_MAX_SCALE = 2.8

/** 与 `ComicZoomState(maxScale = 5f)` 一致。 */
export const COMIC_ZOOM_MIN_SCALE = 1
export const COMIC_ZOOM_MAX_SCALE = 5

/** 容器与内容（scale = 1 时）的显示尺寸，单位 px。 */
export interface ComicZoomViewport {
  readonly containerWidth: number
  readonly containerHeight: number
  readonly contentWidth: number
  readonly contentHeight: number
}

/** `screen = origin + (content - origin) * scale + offset`；内容居中时 origin = 容器中心。 */
export interface ComicZoomView {
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
}

/** 一次过渡的起止状态；`targetOffset` 已按目标倍率的边界夹紧。 */
export interface ComicZoomTransition {
  readonly viewport: ComicZoomViewport
  readonly start: ComicZoomView
  readonly targetScale: number
  readonly targetOffsetX: number
  readonly targetOffsetY: number
}

export interface ComicZoomPanLimit {
  readonly x: number
  readonly y: number
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

/**
 * `ComicZoomState.panRangeX/Y` 的对称形式：内容居中时左右/上下余量相等，
 * 即 `max(0, (content * scale - container) / 2)`。
 */
export function comicZoomPanLimit(viewport: ComicZoomViewport, scale: number): ComicZoomPanLimit {
  const w = Math.max(0, (viewport.contentWidth * scale - viewport.containerWidth) / 2)
  const h = Math.max(0, (viewport.contentHeight * scale - viewport.containerHeight) / 2)
  return { x: finiteOr(w, 0), y: finiteOr(h, 0) }
}

/**
 * `targetOffsets(tScale, focal)`：保持 focal 下的内容点不动所需的落定偏移，
 * 再按目标倍率的平移边界夹紧。focal 缺省为容器中心。
 */
export function planComicZoomTransition(
  viewport: ComicZoomViewport,
  from: ComicZoomView,
  targetScale: number,
  focal?: { readonly x: number; readonly y: number },
): ComicZoomTransition {
  const tScale = clamp(finiteOr(targetScale, from.scale), COMIC_ZOOM_MIN_SCALE, COMIC_ZOOM_MAX_SCALE)
  const cx = viewport.containerWidth / 2
  const cy = viewport.containerHeight / 2
  const f = focal ?? { x: cx, y: cy }
  const pX = from.scale > 0 ? (f.x - cx - from.offsetX) / from.scale : 0
  const pY = from.scale > 0 ? (f.y - cy - from.offsetY) / from.scale : 0
  const limit = comicZoomPanLimit(viewport, tScale)
  return {
    viewport,
    start: { scale: from.scale, offsetX: from.offsetX, offsetY: from.offsetY },
    targetScale: tScale,
    targetOffsetX: clamp(f.x - cx - pX * tScale, -limit.x, limit.x),
    targetOffsetY: clamp(f.y - cy - pY * tScale, -limit.y, limit.y),
  }
}

/**
 * 过渡中的一帧：倍率与偏移按同一进度插值，再叠加长按期间的跟手位移
 * （`holdPan`），最后按**当前倍率**的边界夹紧。
 *
 * 与 Kotlin 一致：跟手量只在界内保留，顶到边界时裁掉超出部分且不累积，
 * 所以松手不会跳变。
 */
export function comicZoomTransitionFrame(
  transition: ComicZoomTransition,
  progress: number,
  holdPan: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): ComicZoomView {
  const p = clamp(finiteOr(progress, 0), 0, 1)
  const scale =
    transition.start.scale + (transition.targetScale - transition.start.scale) * p
  const limit = comicZoomPanLimit(transition.viewport, scale)
  return {
    scale,
    offsetX: clamp(
      transition.start.offsetX + (transition.targetOffsetX - transition.start.offsetX) * p + holdPan.x,
      -limit.x,
      limit.x,
    ),
    offsetY: clamp(
      transition.start.offsetY + (transition.targetOffsetY - transition.start.offsetY) * p + holdPan.y,
      -limit.y,
      limit.y,
    ),
  }
}

/** 过渡落定帧（`animateHoldZoomIn` 结束后的结算，含动画结束后才累计的跟手量）。 */
export function comicZoomTransitionSettled(
  transition: ComicZoomTransition,
  holdPan: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): ComicZoomView {
  return comicZoomTransitionFrame(transition, 1, holdPan)
}

/** `minOf(2.8f, mediumScale())`；mediumScale 非法时回退 2.5（与 Kotlin 的兜底同值）。 */
export function comicHoldZoomTargetScale(mediumScale: number): number {
  const medium = Number.isFinite(mediumScale) ? mediumScale : 2.5
  return Math.min(COMIC_HOLD_ZOOM_MAX_SCALE, Math.max(COMIC_ZOOM_MIN_SCALE, medium))
}
