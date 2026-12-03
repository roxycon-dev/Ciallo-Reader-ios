/**
 * pagedTouchZones.test.tsx —— 翻页容器内部的自定义触控分区（Android 1.6.9 对照）
 *
 * 权威源（只读）
 * ─────────────────────────────────────────────────────────────────────────────
 *   `ui/pageturn/PageTurnContainer.kt`        L126-129 / L185-196 / L213-432
 *   `ui/pageturn/PageCurlReaderContainer.kt`  L156-166 / L219-227 / L228-340
 *   `ui/reader/TouchZoneGestures.kt`          L50-54 / L56-133
 *   `ui/reader/TouchZones.kt`                 L60-71 / L72-101
 *
 * 本文件锁五件事：
 *   ① 选路：`native` vs `zone`（Kotlin 两条 `return@awaitEachGesture` 的让位规则）；
 *   ② 距离/阈值：`zone.distanceDp` 覆盖、`fastPageCommit` 只在快甩时覆盖 native；
 *   ③ 点击分派顺序：菜单 > 插图 > `zone.tap` > `novelPageTap` 兜底三分区；
 *   ④ 两个容器真实挂载后的行为：PAGE / 空隙走原生翻页、NONE 阻断、
 *      CONTROLS / SETTINGS 抬手越距只分派一次、多指取消、插图优先；
 *   ⑤ 不传新 props 的旧调用方行为逐值不变（回归保护）。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  TouchGestureDecision,
  allowsNativeSwipe,
  createTouchZone,
  novelPageTap,
  type TouchZone,
} from '@core/reader/touchZones';
import {
  PAGE_CURL_TAP_EDGE,
  PAGE_TURN_TAP_EDGE,
  PAGED_DEFAULT_DISTANCE_RATIO,
  customPageCommit,
  customZoneSwipeAction,
  customZoneSwipeThreshold,
  customZoneTapAction,
  pagedGestureRoute,
} from '@ui/components/pageturn/pagedTouchZones';
import { PageTurnContainer } from '@ui/components/pageturn/PageTurnContainer';
import { PageCurlReaderContainer } from '@ui/components/pageturn/PageCurlReaderContainer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

const WIDTH = 300;
const HEIGHT = 600;

/* ══════════════════════════════════════════════════════════════════════════════
   ① 选路 —— PageTurnContainer.kt L226-228 / PageCurlReaderContainer.kt L232-233
   ══════════════════════════════════════════════════════════════════════════════ */

const SIZE = { width: WIDTH, height: HEIGHT };

const LEFT_PAGE: TouchZone = createTouchZone('left', {
  left: 0,
  top: 0,
  right: 0.3,
  bottom: 1,
  tap: 'PREVIOUS',
  swipe: 'PAGE',
});
const BLOCK: TouchZone = createTouchZone('block', {
  left: 0.4,
  top: 0,
  right: 0.6,
  bottom: 1,
  tap: 'NONE',
  swipe: 'NONE',
});
const CONTROLS_SWIPE: TouchZone = createTouchZone('controls', {
  left: 0.7,
  top: 0,
  right: 0.9,
  bottom: 1,
  tap: 'CONTROLS',
  swipe: 'CONTROLS',
});
const SETTINGS_SWIPE: TouchZone = createTouchZone('settings', {
  left: 0.9,
  top: 0,
  right: 1,
  bottom: 1,
  tap: 'SETTINGS',
  swipe: 'SETTINGS',
});

describe('pagedGestureRoute（Kotlin 两层 pointerInput 的让位规则）', () => {
  it('没有自定义区（null / undefined）⇒ 永远 native，legacy 行为不变', () => {
    for (const zones of [null, undefined] as const) {
      const route = pagedGestureRoute(zones, { x: 150, y: 300 }, SIZE, false);
      expect(route).toEqual({ zone: null, custom: null, owner: 'native' });
    }
    // 即便菜单开着：Kotlin 的 `latestMenuVisible && customZones != null` 第 2 项为假
    expect(pagedGestureRoute(null, { x: 150, y: 300 }, SIZE, true).owner).toBe('native');
  });

  it('命中 swipe=PAGE 的区 ⇒ native（原生拖动照旧）', () => {
    const route = pagedGestureRoute([LEFT_PAGE], { x: 30, y: 300 }, SIZE, false);
    expect(route.zone?.id).toBe('left');
    expect(route.owner).toBe('native');
  });

  it('命中 NONE / CONTROLS / SETTINGS ⇒ zone（`allowsNativeSwipe()` 为假）', () => {
    expect(pagedGestureRoute([BLOCK], { x: 150, y: 300 }, SIZE, false).owner).toBe('zone');
    expect(pagedGestureRoute([CONTROLS_SWIPE], { x: 240, y: 300 }, SIZE, false).owner).toBe('zone');
    expect(pagedGestureRoute([SETTINGS_SWIPE], { x: 285, y: 300 }, SIZE, false).owner).toBe('zone');
    // 三条非 PAGE 的 swipe 全为假（与 TouchZones.kt L71 `allowsNativeSwipe()` 一致）
    expect(allowsNativeSwipe(BLOCK)).toBe(false);
    expect(allowsNativeSwipe(CONTROLS_SWIPE)).toBe(false);
    expect(allowsNativeSwipe(SETTINGS_SWIPE)).toBe(false);
  });

  it('落在空隙（没有任何矩形命中）⇒ native，但 custom 非 null（点击走分区兜底）', () => {
    const zones = [LEFT_PAGE, CONTROLS_SWIPE];
    const route = pagedGestureRoute(zones, { x: WIDTH * 0.5, y: HEIGHT / 2 }, SIZE, false);
    expect(route.zone).toBeNull();
    expect(route.custom).toBe(zones);
    expect(route.owner).toBe('native');
  });

  it('最后命中的矩形优先（`TouchZone.hit` 的 last-or-null）', () => {
    const overlay = createTouchZone('overlay', {
      left: 0,
      top: 0,
      right: 0.3,
      bottom: 1,
      tap: 'SETTINGS',
      swipe: 'NONE',
    });
    // 两块完全重叠：后入列者（overlay）胜，且它 swipe=NONE ⇒ 归分区层
    const route = pagedGestureRoute([LEFT_PAGE, overlay], { x: 30, y: 300 }, SIZE, false);
    expect(route.zone?.id).toBe('overlay');
    expect(route.owner).toBe('zone');
  });

  it('自定义区 + 菜单打开 ⇒ 一律 zone（Kotlin `latestMenuVisible && customZones != null`）', () => {
    // 命中 PAGE 区也一样让位：菜单开着时点击只收起菜单
    expect(pagedGestureRoute([LEFT_PAGE], { x: 30, y: 300 }, SIZE, true).owner).toBe('zone');
    // 空隙同样归分区层（`zoneAt` 为 null，但 custom 非 null）
    const gap = pagedGestureRoute([LEFT_PAGE], { x: WIDTH * 0.9, y: 300 }, SIZE, true);
    expect(gap.zone).toBeNull();
    expect(gap.owner).toBe('zone');
  });

  it('0 尺寸首帧不抛错（`coerceAtLeast(1)`）', () => {
    expect(() =>
      pagedGestureRoute([LEFT_PAGE], { x: 0, y: 0 }, { width: 0, height: 0 }, false),
    ).not.toThrow();
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 阈值 / 完成判定 —— TouchZoneGestures.kt L51-53 / TouchZones.kt L90-97
   ══════════════════════════════════════════════════════════════════════════════ */

describe('customZoneSwipeThreshold（`distanceDp?.dp?.toPx() ?: defaultDistance`）', () => {
  it('没配 distanceDp ⇒ 0.15 × 容器宽度（两个容器共同的 defaultDistance）', () => {
    expect(PAGED_DEFAULT_DISTANCE_RATIO).toBe(0.15);
    expect(customZoneSwipeThreshold(null, 1000)).toBeCloseTo(150, 9);
    expect(customZoneSwipeThreshold(LEFT_PAGE, 1000)).toBeCloseTo(150, 9);
  });

  it('配了 distanceDp ⇒ dp × density（Web 侧 density = 1）', () => {
    const zone = createTouchZone('z', { distanceDp: 64 });
    expect(customZoneSwipeThreshold(zone, 1000)).toBe(64);
    expect(customZoneSwipeThreshold(zone, 1000, 2)).toBe(128);
    // distanceDp = 0 也算「配了」（Kotlin 只有 null 才回落；0 会被 normalized 夹到 12）
    expect(customZoneSwipeThreshold(createTouchZone('z', { distanceDp: 0 }), 1000)).toBe(0);
  });
});

describe('customPageCommit（`fastPageCommit(zone?.distanceDp, …)`）', () => {
  const fastLeft = { x: -1200, y: 0 };

  it('distanceDp == null ⇒ 原样返回引擎的 native 判定（默认调用方不受影响）', () => {
    expect(customPageCommit(null, { x: -20, y: 0 }, { x: 0, y: 0 }, true)).toBe(true);
    expect(customPageCommit(null, { x: -20, y: 0 }, { x: 0, y: 0 }, false)).toBe(false);
    // 没配距离的区同样只是「转发」
    expect(customPageCommit(LEFT_PAGE, { x: -20, y: 0 }, fastLeft, false)).toBe(false);
    expect(customPageCommit(LEFT_PAGE, { x: -20, y: 0 }, fastLeft, true)).toBe(true);
  });

  it('慢拖 + 配了距离 ⇒ 仍看 native（距离阈值只在快甩时生效）', () => {
    const zone = createTouchZone('z', { distanceDp: 300 });
    expect(customPageCommit(zone, { x: -50, y: 0 }, { x: -400, y: 0 }, true)).toBe(true);
    expect(customPageCommit(zone, { x: -50, y: 0 }, { x: -400, y: 0 }, false)).toBe(false);
  });

  it('快甩 + 配了距离 ⇒ 用距离覆盖 native（两个引擎共用同一规则）', () => {
    const zone = createTouchZone('z', { distanceDp: 100 });
    // 越过距离：即便引擎 native 判否也提交
    expect(customPageCommit(zone, { x: -200, y: 0 }, fastLeft, false)).toBe(true);
    // 未越距离：即便引擎 native 判是也回弹
    expect(customPageCommit(zone, { x: -50, y: 0 }, fastLeft, true)).toBe(false);
    // 反向快甩（回拉）恒为 false
    expect(customPageCommit(zone, { x: -200, y: 0 }, { x: 1200, y: 0 }, true)).toBe(false);
  });
});

describe('customZoneTapAction（TouchZoneGestures.kt L101-107 的分派顺序）', () => {
  const base = {
    zone: null,
    menuVisible: false,
    x: 10,
    width: WIDTH,
    edge: PAGE_TURN_TAP_EDGE,
    imageHandled: false,
  } as const;

  it('菜单打开 ⇒ CONTROLS（优先于分区点击与插图）', () => {
    expect(customZoneTapAction({ ...base, zone: LEFT_PAGE, menuVisible: true })).toBe('CONTROLS');
    expect(
      customZoneTapAction({ ...base, zone: LEFT_PAGE, menuVisible: true, imageHandled: true }),
    ).toBe('CONTROLS');
  });

  it('插图已接管 ⇒ null（不分派，Kotlin 只有 else 分支）', () => {
    expect(customZoneTapAction({ ...base, zone: LEFT_PAGE, imageHandled: true })).toBeNull();
    expect(customZoneTapAction({ ...base, imageHandled: true })).toBeNull();
  });

  it('命中区 ⇒ 取 zone.tap（含 NONE）', () => {
    expect(customZoneTapAction({ ...base, zone: LEFT_PAGE })).toBe('PREVIOUS');
    expect(customZoneTapAction({ ...base, zone: BLOCK })).toBe('NONE');
    expect(customZoneTapAction({ ...base, zone: CONTROLS_SWIPE })).toBe('CONTROLS');
  });

  it('空隙 ⇒ novelPageTap 兜底（PageTurn 0.28 / PageCurl 1/3）', () => {
    expect(PAGE_TURN_TAP_EDGE).toBe(0.28);
    expect(PAGE_CURL_TAP_EDGE).toBeCloseTo(1 / 3, 12);
    // 0.28：x=20 → PREVIOUS，x=150 → CONTROLS，x=290 → NEXT
    expect(customZoneTapAction({ ...base, x: 20, edge: PAGE_TURN_TAP_EDGE })).toBe('PREVIOUS');
    expect(customZoneTapAction({ ...base, x: 150, edge: PAGE_TURN_TAP_EDGE })).toBe('CONTROLS');
    expect(customZoneTapAction({ ...base, x: 290, edge: PAGE_TURN_TAP_EDGE })).toBe('NEXT');
    // 与 novelPageTap 逐值一致（不另造边界）
    for (const x of [0, 83, 84, 150, 216, 217, 299]) {
      expect(customZoneTapAction({ ...base, x, edge: PAGE_CURL_TAP_EDGE })).toBe(
        novelPageTap(x, WIDTH, PAGE_CURL_TAP_EDGE),
      );
    }
  });
});

describe('customZoneSwipeAction（CONTROLS / SETTINGS 只在越过距离时分派一次）', () => {
  const below = (): TouchGestureDecision => {
    const decision = new TouchGestureDecision(8, 45);
    decision.update(20, 0);
    return decision;
  };
  const beyond = (): TouchGestureDecision => {
    const decision = new TouchGestureDecision(8, 45);
    decision.update(60, 0);
    return decision;
  };

  it('PAGE / NONE / 空隙 ⇒ null（PAGE 已由引擎原生拖动承担）', () => {
    expect(customZoneSwipeAction(LEFT_PAGE, beyond())).toBeNull();
    expect(customZoneSwipeAction(BLOCK, beyond())).toBeNull();
    expect(customZoneSwipeAction(null, beyond())).toBeNull();
  });

  it('CONTROLS / SETTINGS：越过距离才分派', () => {
    expect(customZoneSwipeAction(CONTROLS_SWIPE, below())).toBeNull();
    expect(customZoneSwipeAction(CONTROLS_SWIPE, beyond())).toBe('CONTROLS');
    expect(customZoneSwipeAction(SETTINGS_SWIPE, below())).toBeNull();
    expect(customZoneSwipeAction(SETTINGS_SWIPE, beyond())).toBe('SETTINGS');
  });

  it('多指取消后即便越距也不分派', () => {
    const decision = new TouchGestureDecision(8, 45);
    decision.update(60, 0, 2);
    expect(decision.cancelled).toBe(true);
    expect(customZoneSwipeAction(CONTROLS_SWIPE, decision)).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 两个容器真实挂载后的行为
   ══════════════════════════════════════════════════════════════════════════════ */

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
  readonly element: HTMLElement;
}

const originalResizeObserver = globalThis.ResizeObserver;
const originalRaf = globalThis.requestAnimationFrame;
const originalNow = performance.now;
let virtualNow = 0;

beforeEach(() => {
  document.body.innerHTML = '';
  virtualNow = 0;
  // 每一帧推进 1000ms：`animateNumber` 的首帧即 t=1，动画链同步跑完。
  vi.spyOn(performance, 'now').mockImplementation(() => virtualNow);
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    virtualNow += 1000;
    cb(virtualNow);
    return 1;
  }) as typeof requestAnimationFrame;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  // jsdom 没有布局：给容器一个固定尺寸与原点矩形。
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => WIDTH,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => HEIGHT,
  });
  HTMLElement.prototype.getBoundingClientRect = function rect(): DOMRect {
    return {
      left: 0,
      top: 0,
      right: WIDTH,
      bottom: HEIGHT,
      width: WIDTH,
      height: HEIGHT,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

afterEach(() => {
  for (const key of ['clientWidth', 'clientHeight'] as const) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  }
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  globalThis.requestAnimationFrame = originalRaf;
  globalThis.ResizeObserver = originalResizeObserver;
  void originalNow;
});

async function mount(element: React.ReactElement): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(element);
  });
  const container = host.firstElementChild;
  if (!(container instanceof HTMLElement)) throw new Error('容器未渲染');
  return { root, host, element: container };
}

async function unmount(m: Mounted): Promise<void> {
  await act(async () => {
    m.root.unmount();
  });
  m.host.remove();
}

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
  Object.defineProperty(event, 'buttons', { value: type === 'pointerup' ? 0 : 1 });
  return event as unknown as PointerEvent;
}

/** 一次完整手势：DOWN 在元素上，MOVE / UP 走 window（容器的监听在 window 捕获阶段）。 */
async function gesture(
  container: HTMLElement,
  from: { x: number; y: number },
  to: { x: number; y: number },
  opts: { readonly pointerId?: number; readonly secondPointer?: boolean } = {},
): Promise<void> {
  const id = opts.pointerId ?? 1;
  await act(async () => {
    container.dispatchEvent(pointerEvent('pointerdown', from.x, from.y, id));
  });
  if (from.x !== to.x || from.y !== to.y) {
    await act(async () => {
      window.dispatchEvent(pointerEvent('pointermove', to.x, to.y, id));
    });
  }
  if (opts.secondPointer === true) {
    await act(async () => {
      container.dispatchEvent(pointerEvent('pointerdown', to.x, to.y, id + 1));
    });
  }
  await act(async () => {
    window.dispatchEvent(pointerEvent('pointerup', to.x, to.y, id));
  });
  if (opts.secondPointer === true) {
    await act(async () => {
      window.dispatchEvent(pointerEvent('pointerup', to.x, to.y, id + 1));
    });
  }
}

interface Harness {
  readonly next: ReturnType<typeof vi.fn<() => void>>;
  readonly prev: ReturnType<typeof vi.fn<() => void>>;
  readonly center: ReturnType<typeof vi.fn<() => void>>;
  readonly actions: string[];
}

function newHarness(): Harness {
  return {
    next: vi.fn<() => void>(),
    prev: vi.fn<() => void>(),
    center: vi.fn<() => void>(),
    actions: [],
  };
}

function pageTurnElement(
  h: Harness,
  extra: Partial<React.ComponentProps<typeof PageTurnContainer>> = {},
): React.ReactElement {
  return (
    <PageTurnContainer
      pageTurnMode={1}
      currentContent={<div>current</div>}
      nextContent={<div>next</div>}
      prevContent={<div>prev</div>}
      onNextPage={h.next}
      onPrevPage={h.prev}
      onClickCenter={h.center}
      onClickLeft={h.prev}
      onClickRight={h.next}
      {...extra}
    />
  );
}

function pageCurlElement(
  h: Harness,
  extra: Partial<React.ComponentProps<typeof PageCurlReaderContainer>> = {},
): React.ReactElement {
  return (
    <PageCurlReaderContainer
      currentContent={<div>current</div>}
      nextContent={<div>next</div>}
      prevContent={<div>prev</div>}
      onNextPage={h.next}
      onPrevPage={h.prev}
      onClickCenter={h.center}
      menuVisible={false}
      {...extra}
    />
  );
}

const ZONES_ALL_PAGE: readonly TouchZone[] = [
  createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'CONTROLS', swipe: 'PAGE' }),
];
const ZONES_NONE: readonly TouchZone[] = [
  createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'NONE', swipe: 'NONE' }),
];
const ZONES_CONTROLS: readonly TouchZone[] = [
  createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'CONTROLS', swipe: 'CONTROLS' }),
];
const ZONES_SETTINGS: readonly TouchZone[] = [
  createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'SETTINGS', swipe: 'SETTINGS' }),
];

describe.each([
  ['PageTurnContainer', pageTurnElement, '.page-turn-container'],
  ['PageCurlReaderContainer', pageCurlElement, '.page-curl-container'],
] as const)('%s 的触控分区接线', (_name, makeElement, selector) => {
  it('不传 touchZones ⇒ 旧的三分区点击与拖动翻页照旧（向后兼容）', async () => {
    const h = newHarness();
    const m = await mount(makeElement(h));
    expect(m.host.querySelector(selector)).not.toBeNull();

    // 右侧 1/3 点击 ⇒ 下一页
    await gesture(m.element, { x: 270, y: 300 }, { x: 270, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(h.actions).toEqual([]);

    // 左滑超过 15% 宽 ⇒ 下一页（原生拖动）
    h.next.mockClear();
    await gesture(m.element, { x: 260, y: 300 }, { x: 60, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);

    await unmount(m);
  });

  it('命中 PAGE 区 ⇒ 原生拖动照旧完成翻页', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, { touchZones: ZONES_ALL_PAGE, onTouchAction: (a) => h.actions.push(a) }),
    );

    await gesture(m.element, { x: 260, y: 300 }, { x: 60, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);
    // PAGE 的滑动由引擎承担，分区层不分派
    expect(h.actions).toEqual([]);

    await unmount(m);
  });

  it('命中 NONE 区 ⇒ 阻断翻页（拖动与点击都不翻页）', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, { touchZones: ZONES_NONE, onTouchAction: (a) => h.actions.push(a) }),
    );

    await gesture(m.element, { x: 260, y: 300 }, { x: 60, y: 300 });
    expect(h.next).not.toHaveBeenCalled();
    expect(h.prev).not.toHaveBeenCalled();

    // 点击（tap = NONE）也不动作，但也不触发原生三分区
    await gesture(m.element, { x: 270, y: 300 }, { x: 270, y: 300 });
    expect(h.next).not.toHaveBeenCalled();
    expect(h.actions).toEqual(['NONE']);

    await unmount(m);
  });

  it('CONTROLS 区：滑过距离只分派一次 CONTROLS；抖动则不分派', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, { touchZones: ZONES_CONTROLS, onTouchAction: (a) => h.actions.push(a) }),
    );

    // 300 * 0.15 = 45px 阈值
    await gesture(m.element, { x: 200, y: 300 }, { x: 100, y: 300 });
    expect(h.actions).toEqual(['CONTROLS']);

    h.actions.length = 0;
    await gesture(m.element, { x: 200, y: 300 }, { x: 190, y: 300 });
    expect(h.actions).toEqual([]);

    await unmount(m);
  });

  it('SETTINGS 区：同样只分派一次', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, { touchZones: ZONES_SETTINGS, onTouchAction: (a) => h.actions.push(a) }),
    );
    await gesture(m.element, { x: 200, y: 300 }, { x: 100, y: 300 });
    expect(h.actions).toEqual(['SETTINGS']);
    await unmount(m);
  });

  it('CONTROLS 区点击 ⇒ zone.tap 的 CONTROLS（不是翻页）', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, { touchZones: ZONES_CONTROLS, onTouchAction: (a) => h.actions.push(a) }),
    );
    await gesture(m.element, { x: 270, y: 300 }, { x: 270, y: 300 });
    expect(h.actions).toEqual(['CONTROLS']);
    expect(h.next).not.toHaveBeenCalled();
    await unmount(m);
  });

  it('多指取消：第二根手指落下后整笔手势不产生动作', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, { touchZones: ZONES_CONTROLS, onTouchAction: (a) => h.actions.push(a) }),
    );

    await gesture(m.element, { x: 200, y: 300 }, { x: 100, y: 300 }, { secondPointer: true });
    expect(h.actions).toEqual([]);

    // 全部抬起后下一笔手势恢复
    await gesture(m.element, { x: 200, y: 300 }, { x: 100, y: 300 });
    expect(h.actions).toEqual(['CONTROLS']);

    await unmount(m);
  });

  it('插图命中优先：onImageTapAt 为真时不分派分区点击', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, {
        touchZones: ZONES_CONTROLS,
        onTouchAction: (a) => h.actions.push(a),
        onImageTapAt: () => true,
      }),
    );
    await gesture(m.element, { x: 270, y: 300 }, { x: 270, y: 300 });
    expect(h.actions).toEqual([]);
    await unmount(m);
  });

  it('菜单打开（自定义区存在）⇒ 点击只分派 CONTROLS', async () => {
    const h = newHarness();
    const m = await mount(
      makeElement(h, {
        touchZones: ZONES_SETTINGS,
        menuVisible: true,
        onTouchAction: (a) => h.actions.push(a),
      }),
    );
    await gesture(m.element, { x: 270, y: 300 }, { x: 270, y: 300 });
    expect(h.actions).toEqual(['CONTROLS']);
    await unmount(m);
  });

  it('分区点击 NEXT / PREVIOUS ⇒ 由容器自己播放翻页动画后回调宿主', async () => {
    const h = newHarness();
    const zones = [
      createTouchZone('left', { left: 0, top: 0, right: 0.5, bottom: 1, tap: 'PREVIOUS' }),
      createTouchZone('right', { left: 0.5, top: 0, right: 1, bottom: 1, tap: 'NEXT' }),
    ];
    const m = await mount(
      makeElement(h, { touchZones: zones, onTouchAction: (a) => h.actions.push(a) }),
    );

    // MIN_DISTANCE 默认 null ⇒ swipe=PAGE 会走原生；这里只验点击
    await gesture(m.element, { x: 270, y: 300 }, { x: 270, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(h.actions).toEqual([]);

    await gesture(m.element, { x: 30, y: 300 }, { x: 30, y: 300 });
    expect(h.prev).toHaveBeenCalledTimes(1);

    await unmount(m);
  });

  it('空隙点击 ⇒ 兜底三分区（未被分区覆盖的区域仍可翻页）', async () => {
    const h = newHarness();
    const zones = [
      createTouchZone('middle', {
        left: 0.4,
        top: 0,
        right: 0.6,
        bottom: 1,
        tap: 'CONTROLS',
        swipe: 'PAGE',
      }),
    ];
    const m = await mount(
      makeElement(h, { touchZones: zones, onTouchAction: (a) => h.actions.push(a) }),
    );

    // 右边缘不在任何矩形内 ⇒ novelPageTap(x, 300, 0.28) = NEXT
    await gesture(m.element, { x: 290, y: 300 }, { x: 290, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(h.actions).toEqual([]);

    // 中间命中区 ⇒ CONTROLS
    await gesture(m.element, { x: 150, y: 300 }, { x: 150, y: 300 });
    expect(h.actions).toEqual(['CONTROLS']);

    await unmount(m);
  });

  it('下拉书签仍然可用（自定义区之外的原生手势未被破坏）', async () => {
    const h = newHarness();
    const onToggleBookmark = vi.fn();
    const m = await mount(
      makeElement(h, {
        touchZones: [
          createTouchZone('rightOnly', {
            left: 0.6,
            top: 0,
            right: 1,
            bottom: 1,
            tap: 'NEXT',
            swipe: 'PAGE',
          }),
        ],
        onToggleBookmark,
        onTouchAction: (a) => h.actions.push(a),
      }),
    );

    // 左侧下落、向下拖过 160px 原始位移 ⇒ 保存书签
    await gesture(m.element, { x: 40, y: 100 }, { x: 40, y: 300 });
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
    expect(h.next).not.toHaveBeenCalled();

    await unmount(m);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑥ 3D 卷页按拖动方向选前进 / 后退（Android 1.6.11 / 273）

   `PageCurlReaderContainer.kt` 于 bfcdb627 把 `StartEndDragInteraction` 换成
   `GestureDragInteraction`：forward 只要求「end.x < start.x」、backward 只要求
   「end.x > start.x」，起手落在左半屏还是右半屏不再参与判定。iOS 端此前把拖动
   轴夹在 `[-w, 0]`，只能前进、右拖永远回弹 —— 与 pin 273 的实际行为不符。
   ══════════════════════════════════════════════════════════════════════════════ */

describe('PageCurlReaderContainer 3D 卷页的拖动方向（Android 1.6.11 / 273）', () => {
  it('左半屏起手向左拖 ⇒ 前进（不是回弹）', async () => {
    const h = newHarness();
    const m = await mount(pageCurlElement(h));
    // 起点 80px 在左半屏：旧 `StartEndDragInteraction` 会选 backward 并回弹。
    await gesture(m.element, { x: 80, y: 300 }, { x: 20, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(h.prev).not.toHaveBeenCalled();
    await unmount(m);
  });

  it('任意位置向右拖 ⇒ 后退（起手位置不参与判定）', async () => {
    const h = newHarness();
    const m = await mount(pageCurlElement(h));
    await gesture(m.element, { x: 100, y: 300 }, { x: 280, y: 300 });
    expect(h.prev).toHaveBeenCalledTimes(1);
    expect(h.next).not.toHaveBeenCalled();
    await unmount(m);
  });

  it('慢速短拖不提交，且上一笔回弹的残余位移不带进下一笔', async () => {
    const h = newHarness();
    const m = await mount(pageCurlElement(h));

    // 20px 慢拖 < 10% 屏宽（300 × 0.1 = 30px）⇒ 回弹，不翻页。
    await gesture(m.element, { x: 150, y: 300 }, { x: 130, y: 300 });
    expect(h.next).not.toHaveBeenCalled();
    expect(h.prev).not.toHaveBeenCalled();

    // 紧接着再拖 10px：若沿用上一笔的 -20px 残余，会越过提交阈值。
    await gesture(m.element, { x: 150, y: 300 }, { x: 140, y: 300 });
    expect(h.next).not.toHaveBeenCalled();
    expect(h.prev).not.toHaveBeenCalled();

    // 真正的长拖仍然照常前进。
    await gesture(m.element, { x: 260, y: 300 }, { x: 60, y: 300 });
    expect(h.next).toHaveBeenCalledTimes(1);

    await unmount(m);
  });
});
