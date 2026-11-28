/**
 * comicTouchZoneSwipe.test.tsx —— 漫画触控分区的**滑动**语义（Android 1.6.9）。
 *
 * 权威：
 *   · `ComicZoomGesture.kt` L409-413（分页 / 磁吸：`nativePageDrag = mode == MAGNETIC`,
 *     `nativeSwipeAvailable = true`, `pageSwipeEnabled = gestureSwipe`, `taps = false`）
 *   · `ComicReaderCore.kt` L1762-1764（条漫：`nativePageDrag = true`, `swipesWithChrome = true`）
 *   · `TouchZoneGestures.kt` L53-119（`handToNative` / 消费 / 提交 / 分派）
 *   · `ComicChapterEdgeGesture.kt` L60-61（跨章外翻的分区闸门）
 *   · `ComicScrollMetrics.kt` L36-40（`pageFraction` 一屏 0.9 的步进）
 *
 * 要钉住的四条运行时契约（本任务点名的缺口）：
 *   ① PAGE 区 / 空白区**保留默认拖动**（不 preventDefault、不分派）；
 *   ② `NONE` 区压制原生滑动且**永不**分派；
 *   ③ `SETTINGS` / `CONTROLS` 只在**过阈值**后分派，且**一个手势一次**；
 *   ④ 预览草稿（`activeTouchZones`）生效时同一手势仍只分派一次。
 */
import { describe, expect, it } from 'vitest';

import {
  COMIC_SWIPE_FLING_GATE,
  comicSwipeAction,
  comicSwipeCommits,
  comicSwipeConsumes,
  comicSwipePlan,
  comicSwipeSuppressesNative,
  comicZoneAllowsEngineSwipe,
  type ComicSwipePlan,
} from '@core/comic/comicSwipeGesture';
import { comicTurnTravel } from '@core/comic/comicTurnGesture';
import { createTouchZone, type TouchZone, type TouchZoneConfig } from '@core/reader/touchZones';
import { bindComicTouchZoneSwipe } from '@ui/components/comic/comicTouchZoneGesture';

const WIDTH = 300;
const HEIGHT = 600;

/** 左 0..1/3 = NONE，中 1/3..2/3 = PAGE 空白等价，右 2/3..1 = SETTINGS 的三分区替身。 */
const ZONES: readonly TouchZone[] = [
  createTouchZone('dead', { left: 0, top: 0, right: 1 / 3, bottom: 1, swipe: 'NONE' }),
  createTouchZone('page', { left: 1 / 3, top: 0, right: 2 / 3, bottom: 1, swipe: 'PAGE' }),
  createTouchZone('settings', { left: 2 / 3, top: 0, right: 1, bottom: 1, swipe: 'SETTINGS' }),
];

const planArgs = {
  size: { width: WIDTH, height: HEIGHT },
  vertical: false,
  defaultDistance: (span: number) => comicTurnTravel(span, 1),
  density: 1,
  nativePageDrag: false,
  nativeSwipeAvailable: true,
} as const;

function plan(
  zones: TouchZoneConfig,
  x: number,
  y = HEIGHT / 2,
  extra: Partial<Parameters<typeof comicSwipePlan>[0]> = {},
): ComicSwipePlan {
  return comicSwipePlan({ ...planArgs, zones, x, y, ...extra });
}

describe('ComicSwipeGesture：handToNative 判据（TouchZoneGestures.kt L59-64）', () => {
  it('PAGE 区在分页引擎下默认交回引擎（保留默认拖动）', () => {
    const p = plan(ZONES, 150);
    expect(p.zone?.id).toBe('page');
    expect(p.swipe).toBe('PAGE');
    expect(p.handToNative).toBe(true);
    expect(comicSwipeSuppressesNative(p)).toBe(false);
    expect(comicSwipeConsumes(p, { x: 120, y: 8 }, false)).toBe(false);
  });

  it('空白区按 PAGE 处理 —— gap 也保留默认拖动（不是「不执行操作」）', () => {
    const gap = createTouchZone('only', { left: 0, top: 0, right: 0.1, bottom: 1 });
    const p = plan([gap], 250);
    expect(p.zone).toBeNull();
    expect(p.swipe).toBe('PAGE');
    expect(p.handToNative).toBe(true);
    expect(comicSwipeSuppressesNative(p)).toBe(false);
  });

  it('zones === null（没配过自定义区）⇒ 全屏都是空白区，原生拖动照旧', () => {
    const p = plan(null, 150);
    expect(p.zone).toBeNull();
    expect(p.handToNative).toBe(true);
    expect(comicSwipeSuppressesNative(p)).toBe(false);
  });

  it('NONE 区压制原生滑动，但永不产生动作', () => {
    const p = plan(ZONES, 40);
    expect(p.zone?.swipe).toBe('NONE');
    expect(p.handToNative).toBe(false);
    expect(comicSwipeSuppressesNative(p)).toBe(true);
    expect(comicSwipeConsumes(p, { x: 120, y: 4 }, false)).toBe(true);
    expect(
      comicSwipeCommits({
        plan: p,
        dx: 400,
        dy: 0,
        axisVelocity: 0,
        vertical: false,
        density: 1,
        owned: true,
        pageSwipeEnabled: true,
        moved: true,
      }),
    ).toBe(false);
    expect(comicSwipeAction(p, 400, 0, false, false)).toBeNull();
  });

  it('SETTINGS / CONTROLS 区同样压制原生滑动（它们有归属）', () => {
    const settings = plan(ZONES, 275);
    expect(settings.handToNative).toBe(false);
    expect(comicSwipeSuppressesNative(settings)).toBe(true);
    expect(comicSwipeAction(settings, -120, 0, false, false)).toBe('SETTINGS');

    const controlsZone = createTouchZone('c', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'CONTROLS' });
    expect(comicSwipeAction(plan([controlsZone], 150), -120, 0, false, false)).toBe('CONTROLS');
  });

  it('磁吸 / 条漫（nativePageDrag = true）：PAGE 区即使配了自定义距离也交回引擎', () => {
    const withDistance = [
      createTouchZone('p', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', distanceDp: 90 }),
    ];
    const p = plan(withDistance, 150, HEIGHT / 2, { nativePageDrag: true });
    expect(p.threshold).toBe(90);
    expect(p.handToNative).toBe(true);
    expect(comicSwipeSuppressesNative(p)).toBe(false);
  });

  it('分页引擎：PAGE + distanceDp 由分区层接管（阈值语义才不被绕过）', () => {
    const withDistance = [
      createTouchZone('p', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', distanceDp: 90 }),
    ];
    const p = plan(withDistance, 150, HEIGHT / 2, { nativePageDrag: false });
    expect(p.threshold).toBe(90);
    expect(p.handToNative).toBe(false);
    expect(comicSwipeSuppressesNative(p)).toBe(true);
  });

  it('threshold：zone.distanceDp 优先，否则 defaultDistance(阅读轴跨度)', () => {
    expect(plan(ZONES, 150).threshold).toBeCloseTo(comicTurnTravel(WIDTH, 1), 6);
    // 纵向阅读时用高度算跨度
    expect(plan(ZONES, 150, 300, { vertical: true }).threshold).toBeCloseTo(
      comicTurnTravel(HEIGHT, 1),
      6,
    );
  });
});

describe('ComicSwipeGesture：提交判定（TouchZoneGestures.kt L108-118）', () => {
  const pagePlan = plan(ZONES, 150);

  const commit = (over: Partial<Parameters<typeof comicSwipeCommits>[0]>) =>
    comicSwipeCommits({
      plan: pagePlan,
      dx: -120,
      dy: 0,
      axisVelocity: -1200,
      vertical: false,
      density: 1,
      owned: true,
      pageSwipeEnabled: true,
      moved: true,
      ...over,
    });

  it('PAGE：未过阈值 / 未 owned / 手势关闭 / 反向甩回 都是 false', () => {
    expect(commit({ dx: -(pagePlan.threshold - 1) })).toBe(false);
    expect(commit({ dx: -pagePlan.threshold })).toBe(true);
    expect(commit({ owned: false })).toBe(false);
    expect(commit({ pageSwipeEnabled: false })).toBe(false);
    expect(commit({ moved: false })).toBe(false);
    expect(commit({ cancelled: true })).toBe(false);
    // `delta * axisVelocity < -850 * density * abs(delta)` ⇒ 反向甩回否决
    expect(commit({ axisVelocity: 2000 })).toBe(false);
  });

  it('PAGE：非阅读轴主导不算翻页（横向抖动留给引擎的轴判定）', () => {
    expect(commit({ dx: -10, dy: -200 })).toBe(false);
  });

  it('CONTROLS / SETTINGS 只在欧氏距离 ≥ 阈值时成立（过阈值一次）', () => {
    const settings = plan(ZONES, 275);
    const base = {
      plan: settings,
      dy: 0,
      axisVelocity: 0,
      vertical: false,
      density: 1,
      owned: false,
      pageSwipeEnabled: true,
      moved: true,
    } as const;
    expect(comicSwipeCommits({ ...base, dx: -(settings.threshold - 1) })).toBe(false);
    expect(comicSwipeCommits({ ...base, dx: -settings.threshold })).toBe(true);
    // 垂直分量同样计入欧氏距离
    expect(comicSwipeCommits({ ...base, dx: 0, dy: settings.threshold })).toBe(true);
  });

  it('850dp/s 速度门只作用于 PAGE（常量与 Kotlin 一致）', () => {
    expect(COMIC_SWIPE_FLING_GATE).toBe(850);
  });
});

describe('ComicSwipeGesture：PAGE 方向与 reverse（ComicZoomGesture 的 reverse = RTL）', () => {
  const pagePlan = plan(ZONES, 150);

  it('LTR：左滑 NEXT、右滑 PREVIOUS', () => {
    expect(comicSwipeAction(pagePlan, -120, 0, false, false)).toBe('NEXT');
    expect(comicSwipeAction(pagePlan, 120, 0, false, false)).toBe('PREVIOUS');
  });

  it('RTL：取反', () => {
    expect(comicSwipeAction(pagePlan, -120, 0, false, true)).toBe('PREVIOUS');
    expect(comicSwipeAction(pagePlan, 120, 0, false, true)).toBe('NEXT');
  });

  it('纵向（条漫）：上滑 NEXT、下滑 PREVIOUS', () => {
    expect(comicSwipeAction(pagePlan, 0, -120, true, false)).toBe('NEXT');
    expect(comicSwipeAction(pagePlan, 0, 120, true, false)).toBe('PREVIOUS');
  });
});

describe('ComicZoneAllowsEngineSwipe：跨章 / 边缘退出的分区闸门', () => {
  const size = { width: WIDTH, height: HEIGHT };

  it('PAGE / 空白 / null 放行；NONE / CONTROLS / SETTINGS 拦下', () => {
    expect(comicZoneAllowsEngineSwipe(null, 150, 300, size)).toBe(true);
    expect(comicZoneAllowsEngineSwipe(ZONES, 150, 300, size)).toBe(true); // page
    expect(comicZoneAllowsEngineSwipe(ZONES, 40, 300, size)).toBe(false); // NONE
    expect(comicZoneAllowsEngineSwipe(ZONES, 275, 300, size)).toBe(false); // SETTINGS
  });

  it('`nativeOnlyWithoutDistance` 时自定义距离的 PAGE 区也拦下（ComicReaderCore.kt L1281）', () => {
    const withDistance = [
      createTouchZone('p', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', distanceDp: 72 }),
    ];
    expect(comicZoneAllowsEngineSwipe(withDistance, 150, 300, size, false)).toBe(true);
    expect(comicZoneAllowsEngineSwipe(withDistance, 150, 300, size, true)).toBe(false);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   DOM 层：一次手势一次分派 / PAGE 与 gap 不碰原生滚动
   ══════════════════════════════════════════════════════════════════════════════ */

function pointerEvent(type: string, x: number, y: number, id = 1): PointerEvent {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: id === 1 });
  return event as unknown as PointerEvent;
}

function touchEvent(type: string, x: number, y: number, id = 1): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: [{ identifier: id, clientX: x, clientY: y }] });
  return event;
}

interface Harness {
  readonly host: HTMLDivElement;
  readonly actions: string[];
  readonly detach: () => void;
  /** 一次完整手势：DOWN → 若干 MOVE（含原生 touch）→ UP（重复 UP 用来验证只分派一次）。 */
  swipe(x: number, dx: number, dy?: number): void;
  readonly suppressed: boolean[];
}

function harness(
  zones: TouchZoneConfig,
  over: Partial<Parameters<typeof bindComicTouchZoneSwipe>[1]> = {},
): Harness {
  const host = document.createElement('div');
  host.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: WIDTH,
      height: HEIGHT,
      right: WIDTH,
      bottom: HEIGHT,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.append(host);
  const actions: string[] = [];
  const suppressed: boolean[] = [];
  const binding = bindComicTouchZoneSwipe(host, {
    zones,
    vertical: false,
    reverse: false,
    density: 1,
    nativePageDrag: false,
    pageSwipeEnabled: true,
    onAction: (action) => actions.push(action),
    ...over,
  });

  const swipe = (x: number, dx: number, dy = 0): void => {
    const y = HEIGHT / 2;
    host.dispatchEvent(pointerEvent('pointerdown', x, y));
    host.dispatchEvent(touchEvent('touchstart', x, y));
    // 两段位移：先一小段（验证阈值前不分派），再走完全程
    host.dispatchEvent(pointerEvent('pointermove', x + dx / 2, y + dy / 2));
    host.dispatchEvent(pointerEvent('pointermove', x + dx, y + dy));
    const move = touchEvent('touchmove', x + dx, y + dy);
    host.dispatchEvent(move);
    suppressed.push(move.defaultPrevented);
    host.dispatchEvent(pointerEvent('pointerup', x + dx, y + dy));
    // 重复 UP：Kotlin 里抬手分支只走一次，这里验证 `dispatched` 闸门
    host.dispatchEvent(pointerEvent('pointerup', x + dx, y + dy));
    host.dispatchEvent(touchEvent('touchend', x + dx, y + dy));
  };

  return { host, actions, detach: () => binding.detach(), swipe, suppressed };
}

describe('bindComicTouchZoneSwipe：DOM 层运行时契约', () => {
  it('PAGE 区滑动：不压原生滚动、不分派（保留默认拖动）', () => {
    const h = harness(ZONES);
    h.swipe(150, -140);
    expect(h.suppressed).toEqual([false]);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('空白区（gap）滑动：同样不压原生滚动、不分派', () => {
    const h = harness([createTouchZone('tiny', { left: 0, top: 0, right: 0.05, bottom: 1 })]);
    h.swipe(150, -140);
    expect(h.suppressed).toEqual([false]);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('NONE 区：压制原生滚动但永不产生动作', () => {
    const h = harness(ZONES);
    h.swipe(40, -140);
    expect(h.suppressed).toEqual([true]);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('SETTINGS 区：过阈值后分派一次，且压制原生滚动', () => {
    const h = harness(ZONES);
    h.swipe(275, -140);
    expect(h.suppressed).toEqual([true]);
    expect(h.actions).toEqual(['SETTINGS']);
    h.detach();
    h.host.remove();
  });

  it('SETTINGS 区未过阈值：不分派（自定义手势只在过阈值后 dispatch）', () => {
    const h = harness(ZONES);
    // 阈值 = comicTurnTravel(300, 1) = 64 > 20
    h.swipe(275, -20);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('一个手势只分派一次（重复 pointerup / 重复事件不会叠加）', () => {
    const h = harness(ZONES);
    h.swipe(275, -140);
    h.swipe(275, -140);
    expect(h.actions).toEqual(['SETTINGS', 'SETTINGS']);
    h.detach();
    h.host.remove();
  });

  it('预览草稿（activeTouchZones = draft）生效时按草稿矩形命中，仍只分派一次', () => {
    const draft: readonly TouchZone[] = [
      createTouchZone('draft-settings', {
        left: 0,
        top: 0,
        right: 0.4,
        bottom: 1,
        swipe: 'SETTINGS',
      }),
    ];
    const h = harness(draft);
    h.swipe(40, -140);
    expect(h.actions).toEqual(['SETTINGS']);
    h.detach();
    h.host.remove();
  });

  it('PAGE + 自定义距离（分页引擎）：压制原生滚动，过阈值分派方向', () => {
    const zones = [
      createTouchZone('p', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', distanceDp: 72 }),
    ];
    const h = harness(zones);
    h.swipe(150, -140);
    expect(h.suppressed).toEqual([true]);
    expect(h.actions).toEqual(['NEXT']);
    h.detach();
    h.host.remove();
  });

  it('磁吸 / 条漫（nativePageDrag = true）：PAGE + 自定义距离仍交回引擎', () => {
    const zones = [
      createTouchZone('p', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', distanceDp: 72 }),
    ];
    const h = harness(zones, { nativePageDrag: true });
    h.swipe(150, -140);
    expect(h.suppressed).toEqual([false]);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('zoomed() 为真时整层让位（双指缩放 / 放大后拖图优先）', () => {
    const h = harness(ZONES, { zoomed: () => true });
    h.swipe(275, -140);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('多指取消：第二根手指落下后本次手势不产生动作', () => {
    const h = harness(ZONES);
    h.host.dispatchEvent(pointerEvent('pointerdown', 275, HEIGHT / 2, 1));
    h.host.dispatchEvent(pointerEvent('pointerdown', 150, HEIGHT / 2, 2));
    h.host.dispatchEvent(pointerEvent('pointermove', 150, HEIGHT / 2, 2));
    h.host.dispatchEvent(pointerEvent('pointerup', 150, HEIGHT / 2, 2));
    h.host.dispatchEvent(pointerEvent('pointerup', 275, HEIGHT / 2, 1));
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });

  it('zones === null ⇒ 整层不挂载（legacy 手势完全不受影响）', () => {
    const h = harness(null);
    h.swipe(150, -140);
    expect(h.suppressed).toEqual([false]);
    expect(h.actions).toEqual([]);
    h.detach();
    h.host.remove();
  });
});
