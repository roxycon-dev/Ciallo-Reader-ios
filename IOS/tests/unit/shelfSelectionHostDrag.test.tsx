// @vitest-environment jsdom
/**
 * `ShelfSelectionHost` 的真实手势链 —— jsdom + createRoot + act（不用 SSR 快照）。
 *
 * 为什么必须挂真的组件
 * --------------------
 * 这一轮修的是一条完全不可达的链路，而它不可达的原因只在「事件顺序」里能看出来：
 *
 *   长按已选中的书 → Kotlin 在 withTimeout 到时就 beginDrag()（phase = DRAGGING）
 *                  → 之后的 pointermove 才喂 moveDrag() → hoverTarget 才会命中
 *                  → 抬手时 endDrag() 交出落点 → dropSink.emit() 分派四路业务回调
 *
 * 移植版把 beginDrag() 放进了 onPointerUp，于是 DRAGGING 只存在了同一个 up 调用栈的
 * 一瞬间：onPointerMove 的 DRAGGING 分支、moveDrag、hoverTarget、
 * drop::cat:: / drop::favcat:: / drop::favorite / drop::new 四路分派全是死代码。
 * 静态断言（在源码里找字符串）挡不住这种回归 —— 必须真的按下、等长按、移动、抬手，
 * 再看业务回调有没有被调用。
 *
 * jsdom 的三处缺口（都在测试里就地补，不改产品代码）
 * -------------------------------------------------
 *  · Element.prototype.setPointerCapture / hasPointerCapture 不存在 → 补空实现；
 *  · window.matchMedia 不存在 → 补一个 matches:false 的桩（走全量动画分支）；
 *  · getBoundingClientRect 一律返回 0×0 —— 而宿主把 hostTop = y / hostBottom = y + height
 *    交给 pickTarget，后者要求落点胶囊「完整可见」（r.top >= hostTop && r.bottom <= hostBottom）。
 *    高度为 0 时任何胶囊都不可能完整可见，hoverTarget 永远是 null。所以给宿主一个
 *    有尺寸的视口矩形（等价于真机上 Box(Modifier.fillMaxSize())）。
 */
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DROP_TARGET_FAVORITE,
  DROP_TARGET_NEW,
  LONG_PRESS_MS,
  PICK_UP_MS,
  ShelfPhase,
  categoryDropTargetId,
  createShelfSelectionState,
  dropTargetOfCategory,
  dropTargetOfFavoriteCategory,
  type ShelfRect,
  type ShelfSelectionState,
} from '@ui/components/shelf/ShelfSelectionState';
import { useShelfSelectionHost } from '@ui/components/shelf/ShelfSelectionHost';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  if (typeof Element.prototype.setPointerCapture !== 'function') {
    Element.prototype.setPointerCapture = () => undefined;
    Element.prototype.releasePointerCapture = () => undefined;
    Element.prototype.hasPointerCapture = () => false;
  }
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      left: 0,
      top: 0,
      right: 400,
      bottom: 800,
      width: 400,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

type HostApi = ReturnType<typeof useShelfSelectionHost>;

interface HarnessProps {
  state: ShelfSelectionState;
  currentCategory: string;
  onDropToCategory: (items: string[], category: string) => void;
  onDropToFavorite: (items: string[]) => void;
  onDropToFavoriteCategory: (items: string[], category: string) => void;
  onCreateCategoryThenDrop: (items: string[]) => void;
  onTapItem: (key: string) => void;
  categories?: string[];
  favoriteCategories?: string[];
  gesturesEnabled?: boolean;
}

const mounted: { root: Root; host: HTMLDivElement }[] = [];

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => {
      root.unmount();
    });
    host.remove();
  }
});

/**
 * `api` 是**读取器**而不是快照：`useShelfSelectionHost` 每次渲染都返回一个新对象，
 * 挂载时捕获的那份永远是首次渲染的（`hoverTarget` 恒为 null）。
 */
function mountHost(props: HarnessProps): {
  state: ShelfSelectionState;
  api: () => HostApi;
  host: HTMLDivElement;
} {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ root, host: container });
  const holder: { api: HostApi | null } = { api: null };

  function Probe(): ReactNode {
    const api = useShelfSelectionHost({
      state: props.state,
      categories: props.categories ?? [props.currentCategory],
      currentCategory: props.currentCategory,
      showFavoriteTarget: true,
      onDropToCategory: props.onDropToCategory,
      onDropToFavorite: props.onDropToFavorite,
      onDropToFavoriteCategory: props.onDropToFavoriteCategory,
      onCreateCategoryThenDrop: props.onCreateCategoryThenDrop,
      onTapItem: props.onTapItem,
      scrollBy: () => undefined,
      coverOf: () => null,
      favoriteCategories: props.favoriteCategories ?? [],
      aliveKeys: new Set(props.state.selected),
      // `exactOptionalPropertyTypes` 下不能显式传 undefined，只在真有值时展开
      ...(props.gesturesEnabled === undefined ? {} : { gesturesEnabled: props.gesturesEnabled }),
      children: null,
    });
    holder.api = api;
    return (
      <div
        data-shelf-host="true"
        onPointerDown={api.onPointerDown}
        onPointerMove={api.onPointerMove}
        onPointerUp={(event) => {
          api.onPointerUp(event);
          api.finishDrag();
        }}
      />
    );
  }

  act(() => {
    root.render(<Probe />);
  });
  const read = (): HostApi => {
    const api = holder.api;
    if (api === null) throw new Error('host did not render');
    return api;
  };
  read();
  return { state: props.state, api: read, host: container };
}

/**
 * 事件必须 dispatch 在**内层** [data-shelf-host] 上，不能打到 root 容器：
 * React 19 把监听器挂在容器上、再按 event.target 的祖先链做模拟冒泡 ——
 * 直接打到容器时链路里没有那个 div，onPointerDown 一次都不会触发
 * （表现就是「event 明明发了，phase 还停在 BROWSE」）。
 */
function hostElement(container: HTMLDivElement): HTMLElement {
  const inner = container.querySelector('[data-shelf-host="true"]');
  return inner instanceof HTMLElement ? inner : container;
}

function pointerEvent(type: string, x: number, y: number, pointerId = 1): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    clientX: { value: x },
    clientY: { value: y },
  });
  return event;
}

function fire(type: string, container: HTMLDivElement, x: number, y: number): void {
  act(() => {
    hostElement(container).dispatchEvent(pointerEvent(type, x, y));
  });
}

function rect(left: number, top: number, right: number, bottom: number): ShelfRect {
  return { left, top, right, bottom };
}

/** 注册一本书的整卡 + 封面几何（封面 = 同一矩形，归位动画的落点依据）。 */
function registerBook(state: ShelfSelectionState, key: string): void {
  state.registerItem(key, rect(0, 0, 100, 160));
  state.registerCover(key, rect(0, 0, 100, 160));
}

function baseProps(state: ShelfSelectionState): HarnessProps {
  return {
    state,
    currentCategory: '默认',
    onDropToCategory: vi.fn(),
    onDropToFavorite: vi.fn(),
    onDropToFavoriteCategory: vi.fn(),
    onCreateCategoryThenDrop: vi.fn(),
    onTapItem: vi.fn(),
  };
}

describe('ShelfSelectionHost：长按 → 拿起 → 拖到分类（Kotlin L612–679 的事件顺序）', () => {
  it('长按已选中的书在计时器到时就进入 DRAGGING，抬手时交出落点', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      /*
       * ⚠️ 落点必须同时出现在 `categories` 里：宿主用
       * `aliveTargets = categories ∪ favoriteCategories ∪ {♡, ＋新建}` 裁剪几何表
       * （Kotlin L682–694），没在名单里的落点矩形会被 `pruneGeometry` 当场删掉 ——
       * 这正是那段 KDoc 要防的「删掉的分类矩形还在，手指划过空白也命中」。
       */
      props.categories = ['默认', '旅行'];
      const harness = mountHost(props);

      registerBook(state, '1');
      state.registerDropTarget(dropTargetOfCategory('旅行'), rect(300, 400, 420, 450));

      state.enterSelection('1');
      expect(state.phase).toBe(ShelfPhase.SELECTING);

      fire('pointerdown', harness.host, 50, 80);
      expect(PICK_UP_MS).toBe(250);
      act(() => {
        vi.advanceTimersByTime(PICK_UP_MS);
      });
      // 关键：到点即 DRAGGING —— 这一步以前要等抬手才发生
      expect(state.phase).toBe(ShelfPhase.DRAGGING);
      expect(state.dragging).toEqual(['1']);

      fire('pointermove', harness.host, 350, 430);
      expect(state.hoverTarget).toBe(dropTargetOfCategory('旅行'));
      expect(harness.api().hoverTarget).toBe(dropTargetOfCategory('旅行'));

      fire('pointerup', harness.host, 350, 430);
      expect(props.onDropToCategory).toHaveBeenCalledWith(['1'], '旅行');
      // ④ 分支显式退出多选（书已经不在当前分类里）
      expect(state.phase).toBe(ShelfPhase.BROWSE);
      expect(state.selected.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('当前分类不注册为落点 ⇒ 松手是无效落点：保持选中 + 回弹，不调业务', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      const harness = mountHost(props);

      registerBook(state, '1');
      expect(categoryDropTargetId('默认', '默认')).toBeNull();
      // 即使有人错误地把它登记成落点，宿主 ④ 的兜底也必须回弹而不是退出多选
      state.registerDropTarget(dropTargetOfCategory('默认'), rect(300, 400, 420, 450));

      state.enterSelection('1');
      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(PICK_UP_MS);
      });
      expect(state.phase).toBe(ShelfPhase.DRAGGING);
      fire('pointermove', harness.host, 350, 430);
      expect(state.hoverTarget).toBe(dropTargetOfCategory('默认'));

      fire('pointerup', harness.host, 350, 430);
      expect(props.onDropToCategory).not.toHaveBeenCalled();
      // 回弹：保持 SELECTING + 选中，并进入归位飞行（真实卡片继续藏着）
      expect(state.phase).toBe(ShelfPhase.SELECTING);
      expect([...state.selected]).toEqual(['1']);
      expect(state.flyingHome.has('1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('拖到「＋新建分类」→ exitSelection + onCreateCategoryThenDrop', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      const harness = mountHost(props);

      registerBook(state, '1');
      state.registerDropTarget(DROP_TARGET_NEW, rect(300, 400, 420, 450));

      state.enterSelection('1');
      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(PICK_UP_MS);
      });
      fire('pointermove', harness.host, 350, 430);
      expect(state.hoverTarget).toBe(DROP_TARGET_NEW);
      fire('pointerup', harness.host, 350, 430);
      expect(props.onCreateCategoryThenDrop).toHaveBeenCalledWith(['1']);
      expect(state.phase).toBe(ShelfPhase.BROWSE);
    } finally {
      vi.useRealTimers();
    }
  });

  it('拖到「我喜欢的」分类 → 归入该收藏分类（⑤ 分支）', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      props.favoriteCategories = ['热血'];
      const harness = mountHost(props);

      registerBook(state, '1');
      state.registerDropTarget(dropTargetOfFavoriteCategory('热血'), rect(300, 400, 420, 450));

      state.enterSelection('1');
      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(PICK_UP_MS);
      });
      fire('pointermove', harness.host, 350, 430);
      fire('pointerup', harness.host, 350, 430);
      expect(props.onDropToFavoriteCategory).toHaveBeenCalledWith(['1'], '热血');
    } finally {
      vi.useRealTimers();
    }
  });

  it('拖到心形「我喜欢的」→ 飞回原位 + onDropToFavorite，且保持多选', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      const harness = mountHost(props);

      registerBook(state, '1');
      state.registerDropTarget(DROP_TARGET_FAVORITE, rect(300, 400, 420, 450));

      state.enterSelection('1');
      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(PICK_UP_MS);
      });
      fire('pointermove', harness.host, 350, 430);
      expect(state.hoverTarget).toBe(DROP_TARGET_FAVORITE);
      fire('pointerup', harness.host, 350, 430);
      expect(props.onDropToFavorite).toHaveBeenCalledWith(['1']);
      // Kotlin L747–755：落到心形是「飞回原位 + 心形迸发，保持选中」
      expect(state.phase).toBe(ShelfPhase.SELECTING);
      expect(state.flyingHome.has('1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('浏览态长按只进入多选，绝不直接拿起（Kotlin L616–620）', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const harness = mountHost(baseProps(state));
      registerBook(state, '1');

      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS);
      });
      expect(state.phase).toBe(ShelfPhase.SELECTING);
      expect(state.dragging).toEqual([]);
      expect([...state.selected]).toEqual(['1']);
      expect(state.scope).toBe('BOOK');
    } finally {
      vi.useRealTimers();
    }
  });

  it('另一板块的卡片：长按不改名单、不拿起（accepts 闸门）', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const harness = mountHost(baseProps(state));
      registerBook(state, 'fav::s::1');

      state.enterSelection('1');
      expect(state.scope).toBe('BOOK');

      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(PICK_UP_MS);
      });
      expect(state.phase).toBe(ShelfPhase.SELECTING);
      expect(state.dragging).toEqual([]);
      expect([...state.selected]).toEqual(['1']);
      expect(state.selected.has('fav::s::1')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('短按（未到长按阈值）走 onTapItem，不进入多选', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      const harness = mountHost(props);
      registerBook(state, '1');

      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(80);
      });
      fire('pointerup', harness.host, 50, 80);
      expect(props.onTapItem).toHaveBeenCalledWith('1');
      expect(state.phase).toBe(ShelfPhase.BROWSE);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gesturesEnabled = false 时整个宿主不接手势（Kotlin L651 / L879）', () => {
    vi.useFakeTimers();
    try {
      const state = createShelfSelectionState();
      const props = baseProps(state);
      props.gesturesEnabled = false;
      const harness = mountHost(props);
      registerBook(state, '1');

      fire('pointerdown', harness.host, 50, 80);
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS);
      });
      fire('pointerup', harness.host, 50, 80);
      expect(props.onTapItem).not.toHaveBeenCalled();
      expect(state.phase).toBe(ShelfPhase.BROWSE);
    } finally {
      vi.useRealTimers();
    }
  });
});
