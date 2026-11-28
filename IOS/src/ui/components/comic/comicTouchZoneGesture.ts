/**
 * comicTouchZoneGesture.ts — 漫画阅读器的触控分区**滑动**层（Pointer Events 绑定）。
 *
 * Kotlin 对应：
 *   · `ComicZoomGesture.kt` L409-413  `Modifier.comicZoomable` 里的
 *     `touchZoneGestures(config.touchZones, { comicTurnTravel(it, density) }, onZoneAction,
 *      vertical = TTB && mode != DOUBLE, reverse = RTL, taps = false,
 *      zoomed = { state.isZoomed }, nativePageDrag = mode == MAGNETIC,
 *      nativeSwipeAvailable = true, pageSwipeEnabled = config.gestureSwipe)`
 *   · `ComicReaderCore.kt` L1762-1764 条漫列表：
 *     `touchZoneGestures(…, vertical = true, taps = false, nativePageDrag = true,
 *      swipesWithChrome = true)`
 *
 * 判定本体全部在 `@core/comic/comicSwipeGesture`（纯函数，可单测）。本文件只做
 * DOM 适配：
 *   * `pointerdown` 锁定命中矩形（中途不改判，同 Kotlin `awaitEachGesture`）；
 *   * `pointermove` 喂 `TouchGestureDecision`，仅「被本层接管」时 `preventDefault`；
 *   * **原生滚动压制走 `touchmove`**：`pointermove` 的 `preventDefault` 在移动
 *     Safari / Chrome 上不会阻止页面平移，只有非 passive 的 `touchmove` 才有效；
 *   * PAGE 区与空白区**不挂任何压制** ⇒ 分页容器的 scroll-snap 拖动、磁吸拖拽、
 *     条漫纵向滚动都保持原样（需求「PAGE 或 gap 保留默认拖动」）；
 *   * `NONE` 区压制原生滚动且**永不分派**；`CONTROLS` / `SETTINGS` 区压制原生
 *     滚动，过阈值后分派一次；PAGE + 自定义距离区压制原生滚动，按
 *     `fastPageCommit` 等价语义分派一次。
 *
 * 不编辑 `@ui/reader/touchZoneGestures`：那是小说阅读器与并行 worker 的所有权，
 * 且漫画的 `handToNative` 判据不同（见 core 模块头）。
 */

import { useEffect, useRef, type RefObject } from 'react';
import {
  comicSwipeAction,
  comicSwipeCommits,
  comicSwipeConsumes,
  comicSwipePlan,
  type ComicSwipePlan,
} from '@core/comic/comicSwipeGesture';
import { comicTurnTravel } from '@core/comic/comicTurnGesture';
import {
  TouchGestureDecision,
  type TouchAction,
  type TouchZoneConfig,
} from '@core/reader/touchZones';
import { estimateVelocity } from '@ui/reader/touchZoneGestures';

/** `viewConfiguration.touchSlop` 的 Web 等价（Compose 典型 8dp）。 */
export const COMIC_TOUCH_SLOP_PX = 8;

export interface ComicTouchZoneSwipeOptions {
  /** Kotlin `config.touchZones` —— `null` 时整层不挂（legacy 手势继续生效）。 */
  readonly zones: TouchZoneConfig;
  /** Kotlin `enabled`（默认 true）。 */
  readonly enabled?: boolean;
  /** 阅读轴为纵向（条漫 / TTB）。 */
  readonly vertical: boolean;
  /** RTL —— PAGE 方向取反（Kotlin `reverse`）。 */
  readonly reverse: boolean;
  /** CSS px ≙ dp（Web 恒 1）。 */
  readonly density?: number;
  /** Kotlin `nativePageDrag = config.mode == ComicMode.MAGNETIC`（条漫调用点传 true）。 */
  readonly nativePageDrag: boolean;
  /** Kotlin `pageSwipeEnabled = config.gestureSwipe`。 */
  readonly pageSwipeEnabled: boolean;
  /** Kotlin `zoomed = { state.isZoomed }` —— 放大中不接管（双指/拖图优先）。 */
  readonly zoomed?: (() => boolean) | undefined;
  /** Kotlin `onZoneAction`。 */
  readonly onAction: (action: TouchAction) => void;
  /** Kotlin `viewConfiguration.touchSlop`。 */
  readonly slop?: number;
  /** Kotlin `defaultDistance`，漫画恒为 `comicTurnTravel(span, density)`。 */
  readonly defaultDistance?: ((spanPx: number) => number) | undefined;
  /**
   * Kotlin `menuVisible` —— 竖条漫调用点 `swipesWithChrome = true` 时不拦。
   *
   * 漫画两个调用点都传 `taps = false`（点按由缩放层 `comicZoomable` 负责），故本层
   * 没有 tap 分支，也没有 `taps` 开关：这里只处理 DOWN→MOVE→UP 的**滑动**。
   */
  readonly menuVisible?: boolean;
  /** Kotlin `swipesWithChrome`。 */
  readonly swipesWithChrome?: boolean;
}

export interface ComicTouchZoneSwipeBinding {
  detach(): void;
  update(options: ComicTouchZoneSwipeOptions): void;
}

/** 单次 DOWN→UP 的手势运行态（Kotlin `awaitEachGesture` 的局部变量）。 */
interface ComicSwipeRun {
  readonly pointerId: number;
  readonly downX: number;
  readonly downY: number;
  readonly width: number;
  readonly height: number;
  readonly plan: ComicSwipePlan;
  readonly decision: TouchGestureDecision;
  owned: boolean;
  dispatched: boolean;
  readonly samples: { x: number; y: number; t: number }[];
}

function nowMs(): number {
  return typeof performance === 'object' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Kotlin `Modifier.touchZoneGestures(…, taps = false, …)` 的漫画 DOM 版。
 *
 * 一次 DOWN→UP 独占（`ComicSwipeRun`），命中矩形在 DOWN 时锁定；
 * **每个手势至多分派一次**（`dispatched` 闸门，第二次 `pointerup` / 重复事件无效）。
 */
export function bindComicTouchZoneSwipe(
  element: HTMLElement,
  initial: ComicTouchZoneSwipeOptions,
): ComicTouchZoneSwipeBinding {
  let options = initial;
  const activePointers = new Set<number>();
  let run: ComicSwipeRun | null = null;
  let blockedUntilAllUp = false;
  /** 本次触摸是否已确认「该区不归原生滚动」。 */
  let suppressTouch: { x: number; y: number; id: number; plan: ComicSwipePlan } | null = null;

  const density = (): number => {
    const value = options.density;
    return value === undefined || !Number.isFinite(value) || value <= 0 ? 1 : value;
  };
  const slop = (): number => {
    const value = options.slop;
    return value === undefined || !Number.isFinite(value) || value < 0
      ? COMIC_TOUCH_SLOP_PX
      : value;
  };
  const isZoomed = (): boolean => options.zoomed?.() === true;
  const defaultDistance = (span: number): number =>
    options.defaultDistance !== undefined ? options.defaultDistance(span) : comicTurnTravel(span, density());
  const menuBlocks = (): boolean =>
    options.menuVisible === true && options.swipesWithChrome !== true;

  const planAt = (
    clientX: number,
    clientY: number,
  ): { plan: ComicSwipePlan; width: number; height: number } | null => {
    const zones = options.zones;
    if (zones === null || options.enabled === false) return null;
    const rect = element.getBoundingClientRect();
    const width = Math.max(rect.width, 1);
    const height = Math.max(rect.height, 1);
    const plan = comicSwipePlan({
      zones,
      x: clientX - rect.left,
      y: clientY - rect.top,
      size: { width, height },
      vertical: options.vertical,
      defaultDistance,
      density: density(),
      nativePageDrag: options.nativePageDrag,
    });
    return { plan, width, height };
  };

  const stopRun = (): void => {
    run = null;
  };

  /** Kotlin L100-129 —— 抬手后的唯一一次提交。 */
  const finish = (current: ComicSwipeRun): void => {
    if (current.dispatched) {
      stopRun();
      return;
    }
    current.dispatched = true;
    // L100 `if (decision.cancelled || currentZoom() || up.pressed) return`
    if (current.decision.cancelled || isZoomed()) {
      stopRun();
      return;
    }
    const decision = current.decision;
    if (!decision.moved) {
      stopRun();
      return;
    }
    // L108 `(!currentMenu || swipesWithChrome)` —— 竖条漫 swipesWithChrome = true
    if (menuBlocks()) {
      stopRun();
      return;
    }
    const dx = decision.dx;
    const dy = decision.dy;
    const vertical = options.vertical;
    const axisVelocity = (() => {
      const v = estimateVelocity(current.samples);
      return vertical ? v.y : v.x;
    })();
    const commit = comicSwipeCommits({
      plan: current.plan,
      dx,
      dy,
      axisVelocity,
      vertical,
      density: density(),
      owned: current.owned,
      pageSwipeEnabled: options.pageSwipeEnabled,
      moved: decision.moved,
      cancelled: decision.cancelled,
    });
    if (!commit) {
      stopRun();
      return;
    }
    const action = comicSwipeAction(current.plan, dx, dy, vertical, options.reverse === true);
    if (action !== null) options.onAction(action);
    stopRun();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    activePointers.add(event.pointerId);
    // L58 `if (currentZoom() || down.isConsumed) return`
    if (isZoomed() || event.defaultPrevented) return;
    if (blockedUntilAllUp) return;
    if (run !== null) {
      // L82 `event.changes.count { it.pressed } > 1` ⇒ 取消本次手势
      run.decision.update(run.decision.dx, run.decision.dy, 2, false);
      stopRun();
      blockedUntilAllUp = true;
      return;
    }
    const resolved = planAt(event.clientX, event.clientY);
    if (resolved === null) return;
    const { plan, width, height } = resolved;
    run = {
      pointerId: event.pointerId,
      downX: event.clientX,
      downY: event.clientY,
      width,
      height,
      plan,
      decision: new TouchGestureDecision(slop(), plan.threshold),
      owned: false,
      dispatched: false,
      samples: [{ x: event.clientX, y: event.clientY, t: nowMs() }],
    };
    // 不在引擎层抓指针：cell 的缩放层（Kotlin `comicZoomable` 的兄弟修饰符）会
    // 自己抓指针，抢走 capture 会让双指捏合 / QuickZoom 收不到后续事件。
    // 引擎层是 `inset: 0` 的全屏节点，指针抬起必然在它内部 ⇒ 事件照样冒泡到这里。
  };

  const onPointerMove = (event: PointerEvent): void => {
    const current = run;
    if (current === null || current.pointerId !== event.pointerId) return;
    const pointers = Math.max(activePointers.size, 1);
    const consumed = event.defaultPrevented && !current.owned;
    current.samples.push({ x: event.clientX, y: event.clientY, t: nowMs() });
    if (current.samples.length > 20) current.samples.shift();
    const dx = event.clientX - current.downX;
    const dy = event.clientY - current.downY;
    current.decision.update(dx, dy, pointers, consumed);
    if (current.decision.cancelled || isZoomed()) {
      stopRun();
      return;
    }
    if (!current.decision.moved) return;
    if (comicSwipeConsumes(current.plan, { x: dx, y: dy }, options.vertical)) {
      current.owned = true;
      if (event.cancelable) event.preventDefault();
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    const current = run;
    if (current !== null && current.pointerId === event.pointerId) finish(current);
    if (activePointers.size === 0) blockedUntilAllUp = false;
  };

  const onPointerCancel = (event: PointerEvent): void => {
    activePointers.delete(event.pointerId);
    const current = run;
    if (current !== null && current.pointerId === event.pointerId) stopRun();
    if (activePointers.size === 0) blockedUntilAllUp = false;
  };

  /**
   * `touchstart` 只做记录（passive）——此时还分不清是点按还是滑动，
   * 真正的压制在 `touchmove` 过 slop 后才发生。
   */
  const onTouchStart = (event: TouchEvent): void => {
    suppressTouch = null;
    if (event.touches.length !== 1) return;
    if (isZoomed() || options.zones === null || options.enabled === false) return;
    const touch = event.touches[0];
    if (touch === undefined) return;
    const resolved = planAt(touch.clientX, touch.clientY);
    if (resolved === null) return;
    const { plan } = resolved;
    // PAGE / 空白区：原生滚动照旧，绝不 preventDefault。
    if (plan.handToNative) return;
    suppressTouch = { x: touch.clientX, y: touch.clientY, id: touch.identifier, plan };
  };

  const onTouchMove = (event: TouchEvent): void => {
    const start = suppressTouch;
    if (start === null) return;
    const touch = event.touches.length === 1 ? event.touches[0] : undefined;
    if (touch === undefined || start.id !== touch.identifier) return;
    if (!event.cancelable) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.hypot(dx, dy) <= slop()) return;
    // NONE 区也必须压制：它显式「禁用此区滑动」，不能让页面继续滚。
    event.preventDefault();
  };

  const onTouchEnd = (): void => {
    suppressTouch = null;
  };

  const onContextMenu = (event: Event): void => {
    // 只有「本层接管」的手势才抑制系统菜单；PAGE / 空白区把一切留给引擎与缩放层
    // （那里的长按 / 双击逻辑各自管理 contextmenu），避免误伤。
    if (run !== null && !run.plan.handToNative) event.preventDefault();
  };

  element.addEventListener('pointerdown', onPointerDown, { passive: false });
  element.addEventListener('pointermove', onPointerMove, { passive: false });
  element.addEventListener('pointerup', onPointerUp, { passive: true });
  element.addEventListener('pointercancel', onPointerCancel, { passive: true });
  element.addEventListener('contextmenu', onContextMenu);
  element.addEventListener('touchstart', onTouchStart, { passive: true });
  element.addEventListener('touchmove', onTouchMove, { passive: false });
  element.addEventListener('touchend', onTouchEnd);
  element.addEventListener('touchcancel', onTouchEnd);

  return {
    detach: () => {
      stopRun();
      activePointers.clear();
      blockedUntilAllUp = false;
      suppressTouch = null;
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', onPointerUp);
      element.removeEventListener('pointercancel', onPointerCancel);
      element.removeEventListener('contextmenu', onContextMenu);
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchEnd);
    },
    update: (next: ComicTouchZoneSwipeOptions) => {
      options = next;
    },
  };
}

/**
 * React 版：把绑定挂到 `ref` 指向的元素上。
 *
 * 结构与 Kotlin `if (zones == null || !enabled) this` 对齐：`zones === null` 或
 * `enabled === false` ⇒ 完全不挂监听，legacy 手势（Pager / 滚动 / 双指缩放）保持原样。
 * 只在结构变化（zones 引用 / enabled / vertical / reverse / nativePageDrag /
 * pageSwipeEnabled）时重绑，回调每帧通过 `binding.update()` 同步。
 */
export function useComicTouchZoneSwipe(
  ref: RefObject<HTMLElement | null>,
  options: ComicTouchZoneSwipeOptions,
): void {
  const optionsRef = useRef<ComicTouchZoneSwipeOptions>(options);
  const bindingRef = useRef<ComicTouchZoneSwipeBinding | null>(null);
  const { zones, enabled, vertical, reverse, nativePageDrag, pageSwipeEnabled } = options;

  useEffect(() => {
    const element = ref.current;
    if (element === null || zones === null || enabled === false) return undefined;
    const binding = bindComicTouchZoneSwipe(element, optionsRef.current);
    bindingRef.current = binding;
    return () => {
      binding.detach();
      bindingRef.current = null;
    };
  }, [ref, zones, enabled, vertical, reverse, nativePageDrag, pageSwipeEnabled]);

  useEffect(() => {
    bindingRef.current?.update(options);
  });
}
