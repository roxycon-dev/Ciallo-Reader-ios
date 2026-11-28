/**
 * pagedTouchZones.ts —— 翻页容器内部的自定义触控分区判定（Android 1.6.9 对照）
 *
 * 权威源（只读）
 * ─────────────────────────────────────────────────────────────────────────────
 *   `ui/reader/TouchZones.kt` L66-107（1.6.9）
 *     L68-69 `List<TouchZone>?.zoneAt(point, size)`   → `zoneAt()`（@core/reader/touchZones）
 *     L71    `TouchZone?.allowsNativeSwipe()`          → `allowsNativeSwipe()`
 *     L90-97 `fastPageCommit(...)`                     → `fastPageCommit()`
 *     L102-107 `novelPageTap(x, width, edge)`          → `novelPageTap()`
 *   `ui/pageturn/PageTurnContainer.kt` L126-196 / L213-432
 *   `ui/pageturn/PageCurlReaderContainer.kt` L156-166 / L228-340
 *   `ui/reader/TouchZoneGestures.kt` L50-54 / L86-130
 *
 * 为什么需要这一层
 * ─────────────────────────────────────────────────────────────────────────────
 * 两个翻页容器在 Android 上是「原生翻页手势 + `touchZoneGestures` 分区层」**同一
 * 个节点**上的两层 `pointerInput`。iOS 侧只有 Pointer Events，没有 Initial/Main
 * 两个 pass 可以分层竞争，所以这里把 Kotlin 两层各自的职责抽成纯函数，由容器
 * 自己的手势状态机在 DOWN 时一次性选定「这次手势归谁」：
 *
 *   · `native` —— 走容器原有的翻页拖动 / 下拉书签 / 点击翻页（= Kotlin 的
 *     `PageTurnContainer.kt` L224-432 或 `PageCurlReaderContainer.kt` L228-340）；
 *   · `zone`   —— 走 `TouchZoneGestures.kt` 的分区语义（点击 = `zone.tap`，
 *     CONTROLS / SETTINGS 滑动在抬手越过距离时**只**分派一次，NONE 不动作）。
 *
 * 选路逐条对应 Kotlin：
 *
 *   PageTurnContainer.kt L226-228
 *     `if (!zone.allowsNativeSwipe() || latestMenuVisible && customZones != null) return`
 *   PageCurlReaderContainer.kt L232-233
 *     `if (!customZones.zoneAt(...).allowsNativeSwipe() || customZones != null && latestMenuVisible) return`
 *
 *   ⇒ 自定义区但菜单开着：原生手势整段让位（点击由分区层分派 CONTROLS）；
 *     命中区的 `swipe != PAGE`：原生手势让位（NONE 阻断翻页；CONTROLS / SETTINGS
 *     归分区层）；
 *     命中区 `swipe == PAGE` 或**落在空隙**（`zone == null`）：原生手势照旧，
 *     距离判定由各引擎的 native 结果 + `fastPageCommit` 覆盖。
 *
 * 单位约定：矩形是视口比例，`distanceDp * density` 是 px；Web 侧 `density = 1`
 * （CSS px ≙ dp，与 `touchZoneGestures.ts` 的默认值一致）。
 */

import { estimateVelocity } from '@ui/reader/touchZoneGestures';
import {
  allowsNativeSwipe,
  fastPageCommit,
  novelPageTap,
  zoneAt,
  type SwipeAction,
  type TouchAction,
  type TouchGestureDecision,
  type TouchVector,
  type TouchZone,
  type TouchZoneConfig,
} from '@core/reader/touchZones';

/** `TouchZoneGestures.kt` 调用点的 `defaultDistance`：两个分页容器都是 `{ it * .15f }`。 */
export const PAGED_DEFAULT_DISTANCE_RATIO = 0.15;

/**
 * `PageTurnContainer.kt:196` `defaultTap = { point, width -> novelPageTap(point.x, width, .28f) }`
 * —— 动画档（COVER / SLIDE / FADE）空隙点击的兜底分区宽度。
 */
export const PAGE_TURN_TAP_EDGE = 0.28;

/**
 * `PageTurnContainer.kt:129` minimal 档与 `PageCurlReaderContainer.kt:227`
 * `defaultTap = { point, width -> novelPageTap(point.x, width, 1f / 3f) }`。
 * iOS 侧没有 minimal 渲染分支，翻页容器统一按 0.28；卷页容器按 1/3。
 */
export const PAGE_CURL_TAP_EDGE = 1 / 3;

/** `LocalDensity.current.density` 的 Web 等价物（CSS px ≙ dp）。 */
export const PAGED_TOUCH_DENSITY = 1;

/**
 * `VelocityTracker` 的最小替代：按时间窗口保留样本，抬手时算 px/s。
 *
 * 与 `touchZoneGestures.ts` 的 `estimateVelocity()` 是同一套（100 ms 视界内首尾
 * 样本），这里只是把手势循环里「`velocity.addPosition(...)` 每次移动都调」的
 * Kotlin 写法包成一个对象，避免容器里散落三处数组操作。
 */
export class PagedVelocityTracker {
  private readonly samples: { x: number; y: number; t: number }[] = [];

  constructor(x: number, y: number, t = now()) {
    this.add(x, y, t);
  }

  add(x: number, y: number, t = now()): void {
    this.samples.push({ x, y, t });
    // 视界外两倍即淘汰，抬手时再按 100 ms 过滤（与 Kotlin 的环形缓冲同量级）。
    while (this.samples.length > 2 && t - (this.samples[0]?.t ?? t) > 200) this.samples.shift();
  }

  /** `VelocityTracker.calculateVelocity()` —— px/s。 */
  velocity(): { readonly x: number; readonly y: number } {
    return estimateVelocity(this.samples);
  }
}

function now(): number {
  return typeof performance === 'object' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** 这次 DOWN→UP 由谁负责（Kotlin 两层 pointerInput 的让位规则）。 */
export type PagedGestureOwner = 'native' | 'zone';

export interface PagedGestureRoute {
  /** DOWN 时锁定的命中矩形（Kotlin「起手命中，全程不改判」）。 */
  readonly zone: TouchZone | null;
  /** `touchZones === null/undefined` 表示从未自定义 ⇒ legacy 手势 / 兜底三分区。 */
  readonly custom: readonly TouchZone[] | null;
  readonly owner: PagedGestureOwner;
}

/**
 * Kotlin 的两条让位规则合成一次判定：
 *
 * ```kotlin
 * // PageTurnContainer.kt L226-228
 * val zone = customZones.zoneAt(down.position, size)
 * if (!zone.allowsNativeSwipe() || latestMenuVisible && customZones != null) return@awaitEachGesture
 * // PageCurlReaderContainer.kt L232-233
 * if (!customZones.zoneAt(down.position, size).allowsNativeSwipe() ||
 *     customZones != null && latestMenuVisible) return@awaitEachGesture
 * ```
 *
 * `zones` 为 `null` / `undefined`（= 从未配置）时 `zoneAt` 恒 `null`、`allowsNativeSwipe`
 * 恒 `true` ⇒ 永远 `native`，legacy 调用方行为不变。
 */
export function pagedGestureRoute(
  zones: TouchZoneConfig | undefined,
  point: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
  menuVisible: boolean,
): PagedGestureRoute {
  const custom = zones ?? null;
  const zone = zoneAt(custom, point, size);
  if (custom !== null && menuVisible) return { zone, custom, owner: 'zone' };
  if (!allowsNativeSwipe(zone)) return { zone, custom, owner: 'zone' };
  return { zone, custom, owner: 'native' };
}

/**
 * `TouchZoneGestures.kt` L51-53 / L60-61：
 *
 * ```kotlin
 * val defaultThreshold = currentDistance(if (vertical) size.height else size.width)
 * val threshold = zone?.distanceDp?.dp?.toPx() ?: defaultThreshold
 * ```
 *
 * 分页容器 `vertical = false`，`currentDistance = { it * .15f }`。
 */
export function customZoneSwipeThreshold(
  zone: TouchZone | null,
  spanPx: number,
  density = PAGED_TOUCH_DENSITY,
): number {
  if (zone !== null && zone.distanceDp !== null) return zone.distanceDp * density;
  return spanPx * PAGED_DEFAULT_DISTANCE_RATIO;
}

/**
 * `TouchZoneGestures.kt` L100-108 —— 分区层抬手的点击分派：
 *
 * ```kotlin
 * if (holdFired) Unit
 * else if (up.uptimeMillis - down.uptimeMillis >= 1000 && currentHold != null) currentHold?.invoke()
 * else if (currentMenu) currentAction(TouchAction.CONTROLS)
 * else if (currentImage?.invoke(down.position) != true)
 *     currentAction(zone?.tap ?: currentDefaultTap(down.position, size.width))
 * ```
 *
 * 顺序照抄：**菜单优先于插图**、插图优先于分区点击；命中空隙回落到
 * `novelPageTap(x, width, edge)`（PageTurn 0.28 / PageCurl 1/3）。
 * 长按与 `holdFired` 由调用方的计时器处理，不经过这里。
 *
 * 返回 `null` = 这次点击已有归属（正文插图已打开全屏），**不分派**任何 action
 * —— Kotlin 的 `else if (image != true) currentAction(...)` 只有 else 分支。
 */
export function customZoneTapAction(args: {
  readonly zone: TouchZone | null;
  readonly menuVisible: boolean;
  readonly x: number;
  readonly width: number;
  readonly edge: number;
  readonly imageHandled: boolean;
}): TouchAction | null {
  if (args.menuVisible) return 'CONTROLS';
  if (args.imageHandled) return null;
  return args.zone?.tap ?? novelPageTap(args.x, args.width, args.edge);
}

/**
 * `TouchZoneGestures.kt` L108-130 —— 滑动分派（PAGE 已交给引擎原生拖动，
 * 这里只判 `CONTROLS` / `SETTINGS`，`NONE` 恒不动作）：
 *
 * ```kotlin
 * SwipeAction.CONTROLS, SwipeAction.SETTINGS -> decision.isSwipe(vertical)
 * SwipeAction.NONE -> false
 * ```
 *
 * 返回 `null` = 本次手势不产生动作。调用点保证只在抬手时调用一次。
 */
export function customZoneSwipeAction(
  zone: TouchZone | null,
  decision: TouchGestureDecision,
): TouchAction | null {
  const swipe: SwipeAction = zone?.swipe ?? 'PAGE';
  if (swipe === 'CONTROLS') return decision.isSwipe(false) ? 'CONTROLS' : null;
  if (swipe === 'SETTINGS') return decision.isSwipe(false) ? 'SETTINGS' : null;
  return null;
}

/**
 * `fastPageCommit(zone?.distanceDp, delta, velocity, density, nativeCommit)` 的调用封装。
 *
 * `distanceDp == null` 时`fastPageCommit` 原样返回 `nativeCommit`，所以默认调用方
 * （没有自定义距离）的完成判定与改造前逐值相同 —— 只有区里显式配了 `distanceDp`
 * 的**快速甩动**才会覆盖各引擎自己的 native 判定（Android 语义：距离阈值只在
 * 快甩时才生效，慢拖仍看 native）。
 */
export function customPageCommit(
  zone: TouchZone | null,
  delta: TouchVector,
  velocity: TouchVector,
  nativeCommit: boolean,
  density = PAGED_TOUCH_DENSITY,
): boolean {
  return fastPageCommit(zone?.distanceDp ?? null, delta, velocity, density, nativeCommit);
}
