/**
 * verticalNovelTouch.test.ts — 竖排正文的手势层（Android 1.6.9）。
 *
 * 权威源（只读）
 * ─────────────────────────────────────────────────────────────────────────────
 *   `ui/reader/VerticalNovelBody.kt`
 *     L60-63   `touchBinding` / `menuVisible` / `onTurnAtEdge` 形参
 *     L77-92   `view.onTap`（分区点击 / 90% 平滑滚动 / 边缘翻章 / CONTROLS）
 *     L184-228 `dispatchTouchEvent`（锁区 / 多指取消 / 夺取滑动 / 阈值派发）
 *     L123-130 `onSingleTapConfirmed`（图片优先、选区不切工具条）
 *
 * 本文件只锁这四段的行为，不重复 `touchZones.ts` 自身的模型测试。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { createTouchZone, type TouchZone } from '@core/reader/touchZones';
import { VerticalNovelBodyView } from '@ui/components/reader/VerticalNovelBody';
import {
  bindVerticalNovelTouch,
  verticalCanScroll,
  verticalScrollStep,
  verticalSwipeAction,
  verticalTapAction,
  verticalTapHitsImage,
  verticalTurnDirection,
  VERTICAL_TOUCH_OWNED_FLAG,
  VERTICAL_TOUCH_STEP_RATIO,
} from '@ui/reader/verticalNovelBody';
import type { VerticalNovelTouchBinding } from '@ui/reader/verticalNovelBody';

const VIEWPORT = { width: 400, height: 800 };

/** 一个带可配置尺寸与 `scrollBy` 的 `#reader` 滚动容器。 */
function makeReader(args: {
  scrollLeft?: number;
  scrollWidth?: number;
  clientWidth?: number;
} = {}): { element: HTMLElement; scrollBy: ReturnType<typeof vi.fn> } {
  const element = document.createElement('main');
  element.id = 'reader';
  Object.defineProperty(element, 'scrollWidth', { value: args.scrollWidth ?? 4000, configurable: true });
  Object.defineProperty(element, 'clientWidth', { value: args.clientWidth ?? VIEWPORT.width, configurable: true });
  element.scrollLeft = args.scrollLeft ?? 0;
  const scrollBy = vi.fn();
  Object.defineProperty(element, 'scrollBy', { value: scrollBy, configurable: true });
  document.body.appendChild(element);
  return { element, scrollBy };
}

function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: {
    x: number;
    y: number;
    id?: number;
    pointerType?: string;
    cancelable?: boolean;
  },
): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: init.cancelable ?? true,
    clientX: init.x,
    clientY: init.y,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: init.id ?? 1, configurable: true });
  if (init.pointerType !== undefined) {
    Object.defineProperty(event, 'pointerType', { value: init.pointerType, configurable: true });
  }
  return event;
}

function tapAt(x: number, y: number, on?: EventTarget): void {
  const host = on ?? document;
  host.dispatchEvent(pointer('pointerdown', { x, y }));
  host.dispatchEvent(pointer('pointerup', { x, y }));
}

const bindings: VerticalNovelTouchBinding[] = [];

function bind(options: Parameters<typeof bindVerticalNovelTouch>[2]): VerticalNovelTouchBinding {
  const binding = bindVerticalNovelTouch(window, document, options);
  bindings.push(binding);
  return binding;
}

afterEach(() => {
  for (const binding of bindings.splice(0)) binding.detach();
  document.body.innerHTML = '';
});

function zone(patch: Partial<TouchZone>): TouchZone {
  return createTouchZone('z', { left: 0, top: 0, right: 1, bottom: 1, ...patch });
}

/* ══════════════════════════ 纯函数（L79-93 / L216-220） ══════════════════════════ */

describe('verticalTapAction（L80-81）', () => {
  it('没有自定义区时回落到 CONTROLS（空隙也一样）', () => {
    expect(verticalTapAction(null, { x: 10, y: 10 }, VIEWPORT, false)).toBe('CONTROLS');
    expect(verticalTapAction(undefined, { x: 399, y: 799 }, VIEWPORT, false)).toBe('CONTROLS');
  });

  it('命中矩形取该区的 tap；未命中的空隙仍是 CONTROLS', () => {
    const zones = [createTouchZone('right', { left: 0.6, top: 0, right: 1, bottom: 1, tap: 'NEXT' })];
    expect(verticalTapAction(zones, { x: 390, y: 400 }, VIEWPORT, false)).toBe('NEXT');
    expect(verticalTapAction(zones, { x: 20, y: 400 }, VIEWPORT, false)).toBe('CONTROLS');
  });

  it('菜单开着时恒为 CONTROLS（优先于分区）', () => {
    const zones = [createTouchZone('right', { left: 0.6, top: 0, right: 1, bottom: 1, tap: 'NEXT' })];
    expect(verticalTapAction(zones, { x: 390, y: 400 }, VIEWPORT, true)).toBe('CONTROLS');
  });
});

describe('verticalTurnDirection（L85）', () => {
  it('next.xor(vertical-rl)', () => {
    expect(verticalTurnDirection(true, true)).toBe(-1);
    expect(verticalTurnDirection(true, false)).toBe(1);
    expect(verticalTurnDirection(false, true)).toBe(1);
    expect(verticalTurnDirection(false, false)).toBe(-1);
  });
});

describe('verticalCanScroll（L86）', () => {
  it('vertical-rl 的 scrollLeft 区间是 [-max, 0]', () => {
    const scroller = { scrollLeft: 0, scrollWidth: 1000, clientWidth: 400 };
    expect(verticalCanScroll(scroller, -1, true)).toBe(true);
    expect(verticalCanScroll(scroller, 1, true)).toBe(false);
    expect(verticalCanScroll({ ...scroller, scrollLeft: -600 }, 1, true)).toBe(true);
    expect(verticalCanScroll({ ...scroller, scrollLeft: -600 }, -1, true)).toBe(false);
  });

  it('横向排布是 [0, max]', () => {
    const scroller = { scrollLeft: 0, scrollWidth: 1000, clientWidth: 400 };
    expect(verticalCanScroll(scroller, 1, false)).toBe(true);
    expect(verticalCanScroll(scroller, -1, false)).toBe(false);
    expect(verticalCanScroll({ ...scroller, scrollLeft: 600 }, 1, false)).toBe(false);
  });

  it('内容不足一屏时两个方向都滚不动', () => {
    const scroller = { scrollLeft: 0, scrollWidth: 300, clientWidth: 400 };
    expect(verticalCanScroll(scroller, -1, true)).toBe(false);
    expect(verticalCanScroll(scroller, 1, false)).toBe(false);
  });
});

describe('verticalScrollStep（L87）', () => {
  it('innerWidth * 0.9', () => {
    expect(VERTICAL_TOUCH_STEP_RATIO).toBe(0.9);
    expect(verticalScrollStep({ clientWidth: 400 })).toBeCloseTo(360);
    expect(verticalScrollStep({ clientWidth: 0 })).toBe(0);
  });
});

describe('verticalSwipeAction（L216-220）', () => {
  it('只把 CONTROLS / SETTINGS 派发出去', () => {
    expect(verticalSwipeAction(zone({ swipe: 'CONTROLS' }))).toBe('CONTROLS');
    expect(verticalSwipeAction(zone({ swipe: 'SETTINGS' }))).toBe('SETTINGS');
    expect(verticalSwipeAction(zone({ swipe: 'NONE' }))).toBeNull();
    expect(verticalSwipeAction(zone({ swipe: 'PAGE' }))).toBeNull();
  });
});

describe('verticalTapHitsImage（L124）', () => {
  it('img 与其 /open/ 锚点都算图片命中', () => {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/open/3');
    const img = document.createElement('img');
    anchor.appendChild(img);
    document.body.appendChild(anchor);
    expect(verticalTapHitsImage(img)).toBe(true);
    expect(verticalTapHitsImage(anchor)).toBe(true);
  });

  it('普通正文节点 / null 不算', () => {
    const span = document.createElement('span');
    document.body.appendChild(span);
    expect(verticalTapHitsImage(span)).toBe(false);
    expect(verticalTapHitsImage(null)).toBe(false);
  });
});

/* ══════════════════════════ 点击分派（L77-92 / L123-130） ══════════════════════════ */

describe('bindVerticalNovelTouch — 点击', () => {
  it('空隙 / 无自定义区 → CONTROLS（onToggleChrome）', () => {
    const onToggleChrome = vi.fn();
    bind({ touchZones: null, menuVisible: false, mode: 'vertical-rl', onToggleChrome });
    tapAt(200, 400);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
  });

  it('菜单开着 → 只收起菜单，不执行分区动作', () => {
    const onToggleChrome = vi.fn();
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ tap: 'SETTINGS' })],
      menuVisible: true,
      mode: 'vertical-rl',
      onToggleChrome,
      onTouchAction,
    });
    tapAt(200, 400);
    expect(onToggleChrome).toHaveBeenCalledTimes(1);
    expect(onTouchAction).not.toHaveBeenCalled();
  });

  it('NEXT 可滚动时按 90% 平滑横滚，不触发边缘翻章', () => {
    const { scrollBy } = makeReader();
    const onTurnAtEdge = vi.fn();
    bind({
      touchZones: [zone({ tap: 'NEXT' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTurnAtEdge,
    });
    tapAt(200, 400);
    expect(onTurnAtEdge).not.toHaveBeenCalled();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy.mock.calls[0]?.[0]).toEqual({
      left: -verticalScrollStep({ clientWidth: VIEWPORT.width }),
      behavior: 'smooth',
    });
  });

  it('PREVIOUS 在 vertical-rl 起点就已是边缘 → onTurnAtEdge(false)', () => {
    const { scrollBy } = makeReader();
    const onTurnAtEdge = vi.fn();
    bind({
      touchZones: [zone({ tap: 'PREVIOUS' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTurnAtEdge,
    });
    tapAt(200, 400);
    expect(scrollBy).not.toHaveBeenCalled();
    expect(onTurnAtEdge).toHaveBeenCalledWith(false);
  });

  it('NEXT 在已滚到尽头时 → onTurnAtEdge(true)', () => {
    const { scrollBy } = makeReader({ scrollLeft: -3600 });
    const onTurnAtEdge = vi.fn();
    bind({
      touchZones: [zone({ tap: 'NEXT' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTurnAtEdge,
    });
    tapAt(200, 400);
    expect(scrollBy).not.toHaveBeenCalled();
    expect(onTurnAtEdge).toHaveBeenCalledWith(true);
  });

  it('SETTINGS / CONTENTS 等转交 onTouchAction，不切工具条', () => {
    const onToggleChrome = vi.fn();
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ tap: 'SETTINGS' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome,
      onTouchAction,
    });
    tapAt(200, 400);
    expect(onTouchAction).toHaveBeenCalledWith('SETTINGS');
    expect(onToggleChrome).not.toHaveBeenCalled();
  });

  it('点在正文插图上时不做点击分派（图片优先）', () => {
    const onToggleChrome = vi.fn();
    const anchor = document.createElement('a');
    anchor.setAttribute('href', '/open/0');
    const img = document.createElement('img');
    anchor.appendChild(img);
    document.body.appendChild(anchor);
    bind({ touchZones: null, menuVisible: false, mode: 'vertical-rl', onToggleChrome });
    tapAt(200, 400, img);
    expect(onToggleChrome).not.toHaveBeenCalled();
  });

  it('存在选区时保持原生行为，不切工具条', () => {
    const onToggleChrome = vi.fn();
    const paragraph = document.createElement('p');
    paragraph.textContent = '竖排正文';
    document.body.appendChild(paragraph);
    const range = document.createRange();
    range.setStart(paragraph.firstChild as Text, 0);
    range.setEnd(paragraph.firstChild as Text, 2);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    bind({ touchZones: null, menuVisible: false, mode: 'vertical-rl', onToggleChrome });
    tapAt(200, 400);
    expect(onToggleChrome).not.toHaveBeenCalled();
    selection?.removeAllRanges();
  });

  it('位移超过 touchSlop 的抬手不算点击', () => {
    const onToggleChrome = vi.fn();
    bind({ touchZones: null, menuVisible: false, mode: 'vertical-rl', onToggleChrome });
    document.dispatchEvent(pointer('pointerdown', { x: 100, y: 100 }));
    document.dispatchEvent(pointer('pointerup', { x: 140, y: 100 }));
    expect(onToggleChrome).not.toHaveBeenCalled();
  });

  it('长按后的抬手不算点击', () => {
    const onToggleChrome = vi.fn();
    bind({
      touchZones: null,
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome,
      longPressMs: 1,
    });
    document.dispatchEvent(pointer('pointerdown', { x: 100, y: 100 }));
    const started = performance.now();
    while (performance.now() - started < 3) {
      /* 等过 longPressMs */
    }
    document.dispatchEvent(pointer('pointerup', { x: 100, y: 100 }));
    expect(onToggleChrome).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════ 滑动归属（L184-228） ══════════════════════════ */

describe('bindVerticalNovelTouch — 滑动', () => {
  it('NONE 区夺取滑动但抬手不派发动作，且抑制伪点击', () => {
    const actions: string[] = [];
    const binding = bind({
      touchZones: [zone({ swipe: 'NONE' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: () => actions.push('chrome'),
      onTouchAction: (action) => actions.push(action),
    });
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700 }));
    const move = pointer('pointermove', { x: 200, y: 300 });
    document.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(true); // 横向原生平移被拦下
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 300 }));
    expect(actions).toEqual([]);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    binding.detach();
  });

  it('CONTROLS 区滑动超过阈值 → onTouchAction(CONTROLS)', () => {
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ swipe: 'CONTROLS' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTouchAction,
    });
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700 }));
    document.dispatchEvent(pointer('pointermove', { x: 200, y: 300 }));
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 300 }));
    expect(onTouchAction).toHaveBeenCalledWith('CONTROLS');
  });

  it('位移不足 width*0.15 的滑动不派发动作', () => {
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ swipe: 'CONTROLS' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTouchAction,
    });
    // 400 * .15 = 60 → 只移动 20px（仍越过 slop 以夺取手势）
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700 }));
    document.dispatchEvent(pointer('pointermove', { x: 200, y: 680 }));
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 680 }));
    expect(onTouchAction).not.toHaveBeenCalled();
  });

  it('distanceDp 覆盖默认阈值', () => {
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ swipe: 'SETTINGS', distanceDp: 200 })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTouchAction,
    });
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700 }));
    document.dispatchEvent(pointer('pointermove', { x: 200, y: 550 })); // 150 < 200
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 550 }));
    expect(onTouchAction).not.toHaveBeenCalled();
  });

  it('PAGE 区把滑动留给原生翻页（不夺取、不拦默认）', () => {
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ swipe: 'PAGE' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
      onTouchAction,
    });
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700 }));
    const move = pointer('pointermove', { x: 200, y: 300 });
    document.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(false);
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 300 }));
    expect(onTouchAction).not.toHaveBeenCalled();
  });

  it('没有自定义区（zone 为 null）时同样放行原生滑动', () => {
    bind({
      touchZones: null,
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: vi.fn(),
    });
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700 }));
    const move = pointer('pointermove', { x: 200, y: 300 });
    document.dispatchEvent(move);
    expect(move.defaultPrevented).toBe(false);
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 300 }));
  });
});

describe('bindVerticalNovelTouch — 多指取消', () => {
  it('第二根手指落下后，本次手势不产生点击也不产生滑动动作', () => {
    const onToggleChrome = vi.fn();
    const onTouchAction = vi.fn();
    bind({
      touchZones: [zone({ swipe: 'CONTROLS' })],
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome,
      onTouchAction,
    });
    document.dispatchEvent(pointer('pointerdown', { x: 200, y: 700, id: 1 }));
    document.dispatchEvent(pointer('pointerdown', { x: 220, y: 700, id: 2 }));
    document.dispatchEvent(pointer('pointermove', { x: 200, y: 200, id: 1 }));
    document.dispatchEvent(pointer('pointerup', { x: 200, y: 200, id: 1 }));
    document.dispatchEvent(pointer('pointerup', { x: 220, y: 700, id: 2 }));
    expect(onToggleChrome).not.toHaveBeenCalled();
    expect(onTouchAction).not.toHaveBeenCalled();
  });

  it('pointercancel 后抬手不派发', () => {
    const onToggleChrome = vi.fn();
    bind({ touchZones: null, menuVisible: false, mode: 'vertical-rl', onToggleChrome });
    document.dispatchEvent(pointer('pointerdown', { x: 100, y: 100 }));
    document.dispatchEvent(pointer('pointercancel', { x: 100, y: 100 }));
    document.dispatchEvent(pointer('pointerup', { x: 100, y: 100 }));
    expect(onToggleChrome).not.toHaveBeenCalled();
  });
});

describe('bindVerticalNovelTouch — 生命周期', () => {
  it('接管期间置 __readerTouchOwned，detach 后还原并停止响应', () => {
    const onToggleChrome = vi.fn();
    const binding = bind({
      touchZones: null,
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome,
    });
    const owned = window as unknown as Record<string, unknown>;
    expect(owned[VERTICAL_TOUCH_OWNED_FLAG]).toBe(true);

    binding.detach();
    expect(owned[VERTICAL_TOUCH_OWNED_FLAG]).toBeUndefined();

    tapAt(100, 100);
    expect(onToggleChrome).not.toHaveBeenCalled();
  });

  it('update() 立即换用新回调', () => {
    const first = vi.fn();
    const second = vi.fn();
    const binding = bind({
      touchZones: null,
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: first,
    });
    binding.update({
      touchZones: null,
      menuVisible: false,
      mode: 'vertical-rl',
      onToggleChrome: second,
    });
    tapAt(100, 100);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

/* ══════════════════════════ iframe 接线（组件层） ══════════════════════════ */

const BODY_BASE = {
  title: '第一章',
  text: '竖排正文\n第二段',
  spans: [],
  marks: [],
  mode: 'vertical-rl',
  fontSize: 18,
  lineHeight: 28,
  foreground: 0xff000000,
  background: 0xffffffff,
  offset: 0,
  highlight: null,
  onOffset: () => undefined,
  onToggleChrome: () => undefined,
  onSelect: () => undefined,
  onImage: () => undefined,
  resolveImage: async () => null,
} as const;

let mountedRoot: ReturnType<typeof createRoot> | null = null;
let mountedHost: HTMLDivElement | null = null;

async function mountBody(extra: Record<string, unknown>): Promise<HTMLIFrameElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mountedRoot = root;
  mountedHost = host;
  await act(async () => {
    root.render(createElement(VerticalNovelBodyView, { ...BODY_BASE, ...extra } as never));
  });
  const frame = host.querySelector('iframe');
  if (frame === null) throw new Error('missing iframe');
  return frame;
}

async function unmountBody(): Promise<void> {
  const root = mountedRoot;
  mountedRoot = null;
  if (root !== null) await act(async () => root.unmount());
  mountedHost?.remove();
  mountedHost = null;
}

afterEach(async () => {
  await unmountBody();
});

describe('VerticalNovelBodyView — iframe 手势接线', () => {
  it('四个手势 props 全缺省时不接管（保留 BRIDGE_SCRIPT 的 chrome 上报）', async () => {
    const frame = await mountBody({});
    const win = frame.contentWindow as unknown as Record<string, unknown> | null;
    expect(win?.[VERTICAL_TOUCH_OWNED_FLAG]).toBeUndefined();
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-scripts');
  });

  it('提供 touchZones 时在 iframe 的真实 document 上挂监听并接管', async () => {
    const onTouchAction = vi.fn();
    const frame = await mountBody({
      touchZones: [createTouchZone('all', { left: 0, top: 0, right: 1, bottom: 1, tap: 'SETTINGS' })],
      menuVisible: false,
      onTouchAction,
      onTurnAtEdge: () => undefined,
    });
    const win = frame.contentWindow as Window | null;
    const owned = win as unknown as Record<string, unknown> | null;
    const doc = frame.contentDocument;
    expect(doc).not.toBeNull();
    expect(owned?.[VERTICAL_TOUCH_OWNED_FLAG]).toBe(true);

    const down = pointer('pointerdown', { x: 100, y: 100 });
    const up = pointer('pointerup', { x: 100, y: 100 });
    await act(async () => {
      doc!.dispatchEvent(down);
      doc!.dispatchEvent(up);
    });
    expect(onTouchAction).toHaveBeenCalledWith('SETTINGS');
    // sandbox 姿态不变
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-scripts');
  });

  it('卸载后摘掉监听并还原接管标记', async () => {
    const frame = await mountBody({
      touchZones: null,
      menuVisible: false,
      onTouchAction: vi.fn(),
      onTurnAtEdge: () => undefined,
    });
    const win = frame.contentWindow as unknown as Record<string, unknown> | null;
    expect(win?.[VERTICAL_TOUCH_OWNED_FLAG]).toBe(true);
    await unmountBody();
    expect(win?.[VERTICAL_TOUCH_OWNED_FLAG]).toBeUndefined();
  });
});

