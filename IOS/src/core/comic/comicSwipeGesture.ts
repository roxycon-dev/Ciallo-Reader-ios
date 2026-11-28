/**
 * comicSwipeGesture.ts — 漫画阅读器的**触控分区滑动**语义（1.6.9）。
 *
 * 权威来源（只读）：
 *   · `ComicZoomGesture.kt` L409-413  `touchZoneGestures(config.touchZones, …, taps = false,
 *     zoomed = { state.isZoomed }, nativePageDrag = config.mode == MAGNETIC,
 *     nativeSwipeAvailable = true, pageSwipeEnabled = config.gestureSwipe)`
 *   · `ComicReaderCore.kt` L1762-1764 垂直滚动列表：`nativePageDrag = true, swipesWithChrome = true`
 *   · `TouchZoneGestures.kt` L53-119 的判定主体（`handToNative` / 消费 / 提交 / 分派）
 *
 * 为什么漫画要单独一层而不是直接用 `@ui/reader/touchZoneGestures`：
 *   共用绑定把 `nativePageDrag` 固化成 false（那是小说翻页容器的假设），而漫画有三种
 *   引擎：分页 / 磁吸 / 条漫。**PAGE 区在漫画里必须把拖动留给引擎**（分页滚动容器、
 *   磁吸拖拽、垂直滚动），只有「自定义完成距离（`distanceDp`）」和「非 PAGE」才由
 *   分区层接管。这条差别决定「PAGE / 空白区保留默认拖动」能否成立，因此按 Kotlin
 *   原文在这层重新表达，不去改共用函数（那是小说页与并行 worker 的所有权）。
 *
 * 本文件是纯逻辑（无 DOM / React / Compose），供 `@ui/components/comic/comicTouchZoneGesture`
 * 的 Pointer Events 绑定与单测共用。
 */

import {
  allowsNativeSwipe,
  pageSwipeAction,
  zoneAt,
  type SwipeAction,
  type TouchAction,
  type TouchZone,
  type TouchZoneConfig,
} from '@core/reader/touchZones';

/** `TouchZoneGestures.kt` L115 / `ComicZoomGesture.kt` 的 `850f * density` 速度门。 */
export const COMIC_SWIPE_FLING_GATE = 850;

/** 分区的滑动归属判定结果。 */
export interface ComicSwipePlan {
  /** DOWN 时刻锁定的命中矩形（`null` = 空白区 / 没有自定义区）。 */
  readonly zone: TouchZone | null;
  /** Kotlin L62 `val swipe = zone?.swipe ?: SwipeAction.PAGE` —— 空白区跟随阅读模式。 */
  readonly swipe: SwipeAction;
  /** Kotlin L61 `zone?.distanceDp?.dp?.toPx() ?: defaultDistance(...)`。 */
  readonly threshold: number;
  /** Kotlin L63-64 `handToNative` —— true 表示这次拖动交回引擎（原生滚动 / 磁吸 / Pager）。 */
  readonly handToNative: boolean;
}

export interface ComicSwipePlanArgs {
  readonly zones: TouchZoneConfig;
  /** 物理像素坐标（相对分区宿主）。 */
  readonly x: number;
  readonly y: number;
  readonly size: { readonly width: number; readonly height: number };
  /** 阅读轴：条漫 / TTB 为纵向。 */
  readonly vertical: boolean;
  /** Kotlin `defaultDistance(span)` —— 漫画传 `comicTurnTravel(span, density)`。 */
  readonly defaultDistance: (spanPx: number) => number;
  /** CSS px ≙ dp（Web 侧恒 1）。 */
  readonly density: number;
  /** Kotlin `nativePageDrag = config.mode == ComicMode.MAGNETIC`。 */
  readonly nativePageDrag: boolean;
  /**
   * Kotlin `nativeSwipeAvailable = true`（`ComicZoomGesture.kt` L412）。
   * 垂直滚动列表调用点（`ComicReaderCore.kt` L1762-1764）用的是 `nativePageDrag = true`，
   * 等价于这里传 `nativePageDrag: true`。
   */
  readonly nativeSwipeAvailable?: boolean;
}

/**
 * `TouchZoneGestures.kt` L59-64：
 *
 * ```kotlin
 * val zone = zones.zoneAt(down.position, size)
 * val defaultThreshold = currentDistance((if (vertical) size.height else size.width).toFloat())
 * val threshold = zone?.distanceDp?.dp?.toPx() ?: defaultThreshold
 * val swipe = zone?.swipe ?: SwipeAction.PAGE
 * val handToNative = swipe == SwipeAction.PAGE &&
 *     (nativePageDrag || nativeSwipeAvailable && zone?.distanceDp == null)
 * ```
 *
 * 三点容易写反的语义：
 *   ① 空白区（`zone == null`）**不是**「不执行操作」——它是 `PAGE`，必须保留默认拖动；
 *   ② `nativePageDrag`（磁吸 / 条漫）下 PAGE 区永远交回引擎，哪怕配了自定义距离；
 *   ③ 分页模式下配了 `distanceDp` 的 PAGE 区**不**交回引擎——由分区层用
 *      `fastPageCommit` 的阈值语义接管（否则自定义距离形同虚设）。
 */
export function comicSwipePlan(args: ComicSwipePlanArgs): ComicSwipePlan {
  const density = Number.isFinite(args.density) && args.density > 0 ? args.density : 1;
  const zone = zoneAt(args.zones, { x: args.x, y: args.y }, args.size);
  const span = args.vertical ? args.size.height : args.size.width;
  const threshold =
    zone !== null && zone.distanceDp !== null
      ? zone.distanceDp * density
      : args.defaultDistance(span);
  const swipe: SwipeAction = zone?.swipe ?? 'PAGE';
  const nativeSwipeAvailable = args.nativeSwipeAvailable !== false;
  const handToNative =
    swipe === 'PAGE' && (args.nativePageDrag || (nativeSwipeAvailable && zone?.distanceDp == null));
  return { zone, swipe, threshold, handToNative };
}

/**
 * `TouchZoneGestures.kt` L84-86 —— 拖动是否要消费（阻止引擎滚动）：
 *
 * ```kotlin
 * val onPagingAxis = if (vertical) abs(delta.y) > abs(delta.x) else abs(delta.x) > abs(delta.y)
 * if (decision.moved && !handToNative && (swipe != SwipeAction.PAGE || onPagingAxis)) {
 *     change.consume(); owned = true
 * }
 * ```
 *
 * 交回引擎（`handToNative`）时永不消费；PAGE 只在**阅读轴主导**时消费（横向抖动留给
 * 引擎自己的轴判定）；非 PAGE 区一旦移动就消费 —— 它们要么执行自定义动作，要么显式
 * 禁用（`NONE`），两种都不该让页面继续滚。
 */
export function comicSwipeConsumes(
  plan: ComicSwipePlan,
  delta: { readonly x: number; readonly y: number },
  vertical: boolean,
): boolean {
  if (plan.handToNative) return false;
  if (plan.swipe === 'PAGE') {
    return vertical
      ? Math.abs(delta.y) > Math.abs(delta.x)
      : Math.abs(delta.x) > Math.abs(delta.y);
  }
  return true;
}

/**
 * 原生滚动是否必须被压制（`preventDefault`）。
 *
 * 消费判定与压制判定不同：PAGE 区在非阅读轴上不消费（不 `preventDefault`），
 * 但「该区不归引擎」这件事在 DOWN 时就已确定，浏览器侧必须从 touchmove 起就挡住
 * 原生平移，否则 iOS 早已进入惯性滚动。故非 PAGE / 自定义距离的 PAGE ⇒ 压制。
 */
export function comicSwipeSuppressesNative(plan: ComicSwipePlan): boolean {
  return !plan.handToNative;
}

export interface ComicSwipeCommitArgs {
  readonly plan: ComicSwipePlan;
  readonly dx: number;
  readonly dy: number;
  /** 阅读轴速度（px/s）。 */
  readonly axisVelocity: number;
  readonly vertical: boolean;
  readonly density: number;
  /** Kotlin `owned` —— 本次手势确实被分区层消费过。 */
  readonly owned: boolean;
  /** Kotlin `pageSwipeEnabled = config.gestureSwipe`。 */
  readonly pageSwipeEnabled: boolean;
  /** Kotlin `decision.moved`。 */
  readonly moved: boolean;
  /** Kotlin `decision.cancelled`（多指 / 已消费）。 */
  readonly cancelled?: boolean;
}

/**
 * `TouchZoneGestures.kt` L108-118 的提交判定（漫画调用点 `menuVisible = false`）：
 *
 * ```kotlin
 * SwipeAction.PAGE -> if (!pageSwipeEnabled || !owned) false else {
 *     abs(delta) > abs(cross) && abs(delta) >= threshold &&
 *         delta * axisVelocity >= -850f * density * abs(delta)
 * }
 * SwipeAction.CONTROLS, SwipeAction.SETTINGS -> decision.isSwipe(vertical)
 * SwipeAction.NONE -> false
 * ```
 *
 * PAGE 用「轴主导 + 阈值 + 反向甩回否决」的自有判定；`CONTROLS` / `SETTINGS` 走
 * `decision.isSwipe(vertical)` —— 即**欧氏距离 ≥ 阈值**（`TouchZones.kt` L143-144），
 * 所以它们只在过阈值后分派一次。`NONE` 永远不分派。
 */
export function comicSwipeCommits(args: ComicSwipeCommitArgs): boolean {
  if (!args.moved || args.cancelled === true) return false;
  const density = Number.isFinite(args.density) && args.density > 0 ? args.density : 1;
  switch (args.plan.swipe) {
    case 'PAGE': {
      if (!args.pageSwipeEnabled || !args.owned) return false;
      const delta = args.vertical ? args.dy : args.dx;
      const cross = args.vertical ? args.dx : args.dy;
      return (
        Math.abs(delta) > Math.abs(cross) &&
        Math.abs(delta) >= args.plan.threshold &&
        delta * args.axisVelocity >= -COMIC_SWIPE_FLING_GATE * density * Math.abs(delta)
      );
    }
    case 'CONTROLS':
    case 'SETTINGS':
      return Math.hypot(args.dx, args.dy) >= args.plan.threshold;
    default:
      return false;
  }
}

/**
 * `TouchZoneGestures.kt` L121-129 —— 要分派的动作。`null` 表示本次手势不产生动作。
 *
 * PAGE 的方向由 `pageSwipeAction()`（L101-104，`negative.xor(reverse)`）决定；
 * `CONTROLS` / `SETTINGS` 直接映射；`NONE` 无动作。
 */
export function comicSwipeAction(
  plan: ComicSwipePlan,
  dx: number,
  dy: number,
  vertical: boolean,
  reverse: boolean,
): TouchAction | null {
  switch (plan.swipe) {
    case 'PAGE':
      return pageSwipeAction(dx, dy, vertical, reverse);
    case 'CONTROLS':
      return 'CONTROLS';
    case 'SETTINGS':
      return 'SETTINGS';
    default:
      return null;
  }
}

/**
 * 分区层是否可以参与「首末页外翻 / 跨章」（`ComicChapterEdgeGesture.kt` L60-61、
 * `ComicZoomGesture.kt` L763、`ComicHarismCurl.kt` L386 / L444）。
 *
 * `nativeOnlyWithoutDistance = true`（分页调用点）时，配了自定义距离的 PAGE 区也把
 * 跨章手势收归自己 —— 否则「这一区有独立阈值」与「跨章判定用另一套阈值」会互相打架。
 */
export function comicZoneAllowsEngineSwipe(
  zones: TouchZoneConfig,
  x: number,
  y: number,
  size: { readonly width: number; readonly height: number },
  nativeOnlyWithoutDistance = false,
): boolean {
  const zone = zoneAt(zones, { x, y }, size);
  if (!allowsNativeSwipe(zone)) return false;
  return !(nativeOnlyWithoutDistance && zone !== null && zone.distanceDp !== null);
}
