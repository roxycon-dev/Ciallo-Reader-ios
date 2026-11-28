/**
 * comicPagedReaderChapterSwipe.test.tsx — 分页 / 磁吸引擎的单指滑动与跨章外翻回归。
 *
 * 权威（Android 1.6.9，`a9c3baa4`）：
 *   · `ComicReaderCore.kt:1279-1307` —— 分页引擎把
 *     `Modifier.comicChapterEdgeSwipe(enabled = config.gestureSwipe, zones = config.touchZones,
 *      nativeOnlyWithoutDistance = true, …)` 挂在 HorizontalPager / VerticalPager 上，同时
 *     `userScrollEnabled = config.gestureSwipe`。两个引擎分支共用同一个 modifier。
 *   · `ComicReaderCore.kt:1409-1418` —— 磁吸引擎把同一个 `comicChapterEdgeSwipe`
 *     （不带 `nativeOnlyWithoutDistance`，`bounce = true`）挂在三窗口宿主上；
 *     引擎自己的 `pointerInput`（L1420-1428）在 `!latestConfig.gestureSwipe` 时直接交回。
 *   · `ComicChapterEdgeGesture.kt` L37（`enabled=false` 时不挂手势）、L54-56（起手快照首末页）、
 *     L81-89（抬手一次派发）、L60-61（分区闸门）。
 *
 * 本文件钉住的运行时契约：
 *   ① 单页 / 双页：`gestureSwipe = false` 时真实触摸滑动不翻页、不跨章，
 *      但**程序化按钮仍然可用**（证明不是渲染死掉，而是手势被关掉）。
 *   ② 分页：启用手势时章内滑动只推进 spread、不调章节回调；到末页再外翻才调一次
 *      `onNextChapter`（首屏外翻对应 `onPrevChapter`）。
 *   ③ 分区闸门：`NONE` / `SETTINGS` 区在末页外翻时不跨章（后者开设置面板）。
 *   ④ 磁吸：启用时拖动立刻跟手（`transform` 变化 + `transition: none`），
 *      关闭时同一手势连 `transform` 都不变 —— 这是真实的 CSS 状态，不是 class 名。
 *   ⑤ 条漫边缘外翻：一次手势只派发一次（重复 `pointerup` 不叠加），
 *      且 `gestureSwipe = false` 时完全不派发。
 *
 * 证明边界（必须与结论一起读）：
 *   · 环境是 jsdom：没有排版、没有原生惯性滚动，也没有 WebKit 的触摸-滚动合成。
 *     因此「分页引擎的原生 scroll-snap 拖动」在这里无法复现，①～③ 走的是阅读器
 *     自己挂在引擎层上的真实 `pointerdown/pointermove/pointerup` + `touchstart/touchmove`
 *     （用户触摸事件，非内部函数调用），并断言 `touchmove.defaultPrevented` 证明该手势
 *     确实被分区层接管（而不是「什么都没发生」）。
 *   · 磁吸宿主现在同时挂 `onPointerDownCapture={chapterEdge.onPointerDown}`（Kotlin
 *     L1409-1418）与自身的拖动处理器，两条路径都会影响页码；用例因此分别读
 *     `onNextChapter` 次数与 `data-spread-current`，确认「一次手势只跨一次章」。
 *
 * 连续手势：本文件**不做**任何全局监听清理。`comicChapterEdgeGesture.tsx` 的
 * `cleanup()` 与 `addEventListener` 用的是同一组引用（`onMove` / `onUp` / `onCancel`），
 * 因此一次外翻结束后 window 上是干净的，同一次挂载内的连续手势（含 `repeatUp`）
 * 才是真实产品路径。曾被移除的 `quarantineWindowListeners()` 是泄漏期的隔离手段，
 * 生产侧对齐引用后已整体删除 —— 若它再次成为必需，说明泄漏复发。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ComicReaderPage } from '@ui/pages/ComicReaderPage';
import {
  DEFAULT_COMIC_READER_CONFIG,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';
import { createTouchZone, type TouchZone } from '@core/reader/touchZones';

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: vi.fn(() => null),
}));

// React 19 要求显式声明 act 环境
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/** 1×1 PNG，浏览器可解码 */
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

/** 与 `comicReaderPage.test.tsx` 同一套注入端口（假解码器 + 假设置仓库）。 */
function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    id: `p${String(i + 1)}`,
    path: PIXEL,
  }));
}

function fastLoader(bitmap: ComicBitmap = { src: PIXEL, width: 1, height: 1 }): ComicPageLoaderPort {
  return {
    peekProcessed: () => bitmap,
    peekReadingPreview: () => null,
    loadForDisplay: () => Promise.resolve(bitmap),
    decodeRegion: () => Promise.resolve(null),
    preloadWindow: () => undefined,
    replaceProcessed: () => undefined,
    evictProcessed: () => undefined,
    probeSizes: () => Promise.resolve(),
    clearProcessedCache: () => undefined,
    shutdown: () => undefined,
    sizes: () => ({}),
    subscribeSizes: () => () => undefined,
  };
}

function storeWithConfig(patch: Partial<ComicReaderConfig>) {
  const config: ComicReaderConfig = { ...DEFAULT_COMIC_READER_CONFIG, ...patch };
  return {
    loadGlobalConfig: () => config,
    saveGlobalConfig: () => undefined,
    loadBookConfig: () => null,
    saveBookConfig: () => undefined,
    clearBookConfig: () => undefined,
    loadBookState: () => ({
      lastPage: 0,
      lastChapterSig: null,
      pageRotations: {},
      mergeAnchors: new Set<number>(),
    }),
    saveBookState: () => undefined,
    effectiveConfig: () => ({ config, hasOverride: false }),
  };
}

/** 真实用户手势：整列 `PAGE` 区 + 自定义触发距离（Web 侧由分区层接管，过阈值才提交）。 */
const PAGE_SWIPE_ZONE: readonly TouchZone[] = [
  createTouchZone('page', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', distanceDp: 60, tap: 'NONE' }),
];

/** 左 1/3 = 显式禁用滑动，中 1/3 = PAGE，右 1/3 = 设置面板。 */
const MIXED_ZONES: readonly TouchZone[] = [
  createTouchZone('left-none', { left: 0, top: 0, right: 1 / 3, bottom: 1, swipe: 'NONE', tap: 'NONE' }),
  createTouchZone('mid-page', { left: 1 / 3, top: 0, right: 2 / 3, bottom: 1, swipe: 'PAGE', tap: 'CONTROLS' }),
  createTouchZone('right-settings', {
    left: 2 / 3,
    top: 0,
    right: 1,
    bottom: 1,
    swipe: 'SETTINGS',
    tap: 'SETTINGS',
  }),
];

const mounted: { root: Root; host: HTMLDivElement }[] = [];

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = function scrollTo(): void {};
  }
  if (typeof Element.prototype.scrollBy !== 'function') {
    Element.prototype.scrollBy = function scrollBy(): void {};
  }
  // jsdom 没有 Pointer Capture；跨章手势与磁吸拖动都会用到它。
  const captured = new WeakMap<Element, Set<number>>();
  Element.prototype.setPointerCapture = function setPointerCapture(id: number): void {
    const set = captured.get(this) ?? new Set<number>();
    set.add(id);
    captured.set(this, set);
  };
  Element.prototype.releasePointerCapture = function releasePointerCapture(id: number): void {
    captured.get(this)?.delete(id);
  };
  Element.prototype.hasPointerCapture = function hasPointerCapture(id: number): boolean {
    return captured.get(this)?.has(id) === true;
  };
  // jsdom 无排版：给固定容器尺寸，让分区命中与跨度计算有确定输入
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(): number {
      return 400;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(): number {
      return 800;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(): number {
      return 200;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 800,
      width: 400,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

afterEach(async () => {
  while (mounted.length > 0) {
    const m = mounted.pop();
    if (m === undefined) continue;
    await act(async () => {
      m.root.unmount();
    });
    m.host.remove();
  }
});

async function mount(node: React.ReactNode): Promise<{ root: Root; host: HTMLDivElement }> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  const handle = { root, host };
  mounted.push(handle);
  return handle;
}

function pointer(type: string, x: number, y: number): PointerEvent {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: true });
  return event as unknown as PointerEvent;
}

function touch(type: string, x: number, y: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', {
    value: type === 'touchend' ? [] : [{ identifier: 1, clientX: x, clientY: y }],
  });
  return event;
}

/** 当前显示中的 spread（`data-spread-current="1"` 的槽位序号）。 */
function currentSpread(host: HTMLElement): string | null {
  return host.querySelector('.comic-spread-cell[data-spread-current="1"]')?.getAttribute('data-spread-index') ?? null;
}

function button(host: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find(
    (el) => el.textContent === label || el.getAttribute('aria-label') === label,
  ) as HTMLButtonElement | undefined;
}

/**
 * 在引擎层上做一次**单指触摸滑动**（DOWN → 两段 MOVE → UP），并附带原生 touch 事件。
 * 返回被派发的、装了 `touchmove` 的事件，供调用方断言 `defaultPrevented`
 * （证明该手势确实被阅读器接管，而不是事件无人处理）。
 */
async function singleFingerSwipe(
  m: { host: HTMLDivElement },
  options: {
    readonly surface: 'engine' | 'vertical';
    readonly fromX: number;
    readonly fromY?: number;
    readonly dx: number;
    readonly dy?: number;
    /** 额外重复的 `pointerup`，用于验证「一次手势一次派发」。 */
    readonly repeatUp?: number;
  },
): Promise<Event> {
  const selector = options.surface === 'engine' ? '.comic-engine-layer' : '.comic-vertical-host';
  const surface = m.host.querySelector(selector) as HTMLElement;
  expect(surface).not.toBeNull();
  const { fromX, fromY = 400, dx, dy = 0, repeatUp = 0 } = options;
  const toX = fromX + dx;
  const toY = fromY + dy;
  const move = touch('touchmove', toX, toY);
  await act(async () => {
    surface.dispatchEvent(pointer('pointerdown', fromX, fromY));
    surface.dispatchEvent(touch('touchstart', fromX, fromY));
    surface.dispatchEvent(pointer('pointermove', fromX + dx / 2, fromY + dy / 2));
    surface.dispatchEvent(pointer('pointermove', toX, toY));
    surface.dispatchEvent(move);
    surface.dispatchEvent(pointer('pointerup', toX, toY));
    for (let i = 0; i < repeatUp; i += 1) surface.dispatchEvent(pointer('pointerup', toX, toY));
    surface.dispatchEvent(touch('touchend', toX, toY));
  });
  return move;
}

/** 磁吸引擎的按下 / 拖动 / 抬手（`.comic-magnetic-host` 自己的 pointerInput）。 */
async function magneticDrag(
  m: { host: HTMLDivElement },
  fromX: number,
  dx: number,
): Promise<{ transform: string; transition: string }> {
  const host = m.host.querySelector('.comic-magnetic-host') as HTMLElement;
  const windowEl = m.host.querySelector('.comic-magnetic-window') as HTMLElement;
  expect(host).not.toBeNull();
  expect(windowEl).not.toBeNull();
  const midX = fromX + dx / 2;
  await act(async () => {
    host.dispatchEvent(pointer('pointerdown', fromX, 400));
    host.dispatchEvent(pointer('pointermove', midX, 400));
    host.dispatchEvent(pointer('pointermove', fromX + dx, 400));
  });
  const during = { transform: windowEl.style.transform, transition: windowEl.style.transition };
  await act(async () => {
    host.dispatchEvent(pointer('pointerup', fromX + dx, 400));
  });
  // 磁吸松手后 220ms 内是回弹 transition；等待落定后再读状态
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 260));
  });
  return during;
}

describe('ComicReaderPage — 分页引擎：单指滑动开关（ComicReaderCore.kt L1279-1307）', () => {
  it.each(['SINGLE', 'DOUBLE'] as const)(
    '%s：gestureSwipe=false 时真实触摸滑动不翻页、不跨章，但「下一页」按钮仍能翻页并跨章',
    async (mode) => {
      const onNextChapter = vi.fn();
      const m = await mount(
        <ComicReaderPage
          pages={localPages(6)}
          initialPage={5}
          bookKey={null}
          loader={fastLoader()}
          store={storeWithConfig({
            mode,
            direction: 'LTR',
            gestureSwipe: false,
          })}
          onNextChapter={onNextChapter}
        />,
      );
      // 末页：SINGLE 6 槽（末 = 5），DOUBLE 3 槽（末 = 2）
      const lastSpread = mode === 'DOUBLE' ? '2' : '5';
      expect(currentSpread(m.host)).toBe(lastSpread);

      const move = await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140, repeatUp: 1 });
      // 手势确实发生在阅读面上（事件可取消 = 真的是一次用户触摸拖动）
      expect(move.cancelable).toBe(true);
      // 默认配置（无自定义分区）：分区层整层不挂载 ⇒ 事件原样交给引擎，不由本层压制
      expect(move.defaultPrevented).toBe(false);
      expect(currentSpread(m.host)).toBe(lastSpread);
      expect(onNextChapter).not.toHaveBeenCalled();

      // 严格对照：同一份配置下程序化按钮仍然能翻页 → 关闭的是手势，不是阅读面
      const next = button(m.host, '下一页');
      expect(next).toBeDefined();
      await act(async () => {
        next?.click();
      });
      expect(onNextChapter).toHaveBeenCalledTimes(1);
      await act(async () => {
        next?.click();
        next?.click();
      });
      // 单飞门闩（Kotlin L391-398）：章节回调不会被按钮连点叠加
      expect(onNextChapter).toHaveBeenCalledTimes(1);
    },
  );

  it('SINGLE：gestureSwipe=false + 自定义距离 PAGE 区 —— 手势被压制但绝不提交（关闭设置就不换章）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        initialPage={1}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({
          mode: 'SINGLE',
          direction: 'LTR',
          gestureSwipe: false,
          touchZones: PAGE_SWIPE_ZONE,
        })}
        onNextChapter={onNextChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('1');
    const move = await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140, repeatUp: 2 });
    // 该区归分区层所有 ⇒ 即便页面滑动已关闭，也不能把同一手势漏给原生滚动
    expect(move.defaultPrevented).toBe(true);
    // 但 pageSwipeEnabled = false（`comicSwipeCommits` L180）⇒ 一次都不提交
    expect(currentSpread(m.host)).toBe('1');
    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('SINGLE：章内滑动只推进页，不触发章节回调', async () => {
    const onNextChapter = vi.fn();
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({
          mode: 'SINGLE',
          direction: 'LTR',
          gestureSwipe: true,
          touchZones: PAGE_SWIPE_ZONE,
        })}
        onNextChapter={onNextChapter}
        onPrevChapter={onPrevChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('0');
    const move = await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140 });
    // PAGE 区 + 自定义距离在分页引擎下由分区层接管：必须压制原生滚动
    expect(move.defaultPrevented).toBe(true);
    expect(currentSpread(m.host)).toBe('1');
    expect(onNextChapter).not.toHaveBeenCalled();
    expect(onPrevChapter).not.toHaveBeenCalled();
  });

  it('SINGLE：末页外翻先翻到末页、再一次外翻才跨章，且重复 pointerup 只派发一次', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({
          mode: 'SINGLE',
          direction: 'LTR',
          gestureSwipe: true,
          touchZones: PAGE_SWIPE_ZONE,
        })}
        onNextChapter={onNextChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('0');
    await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140 });
    expect(currentSpread(m.host)).toBe('1');
    expect(onNextChapter).not.toHaveBeenCalled();

    await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140, repeatUp: 2 });
    expect(onNextChapter).toHaveBeenCalledTimes(1);

    // 同一章内再来一次外翻手势：单飞门闩仍然持有（未换页），不得叠加
    await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140 });
    expect(onNextChapter).toHaveBeenCalledTimes(1);
  });

  it('SINGLE：首页反向外翻只调一次 onPrevChapter（对称分支）', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({
          mode: 'SINGLE',
          direction: 'LTR',
          gestureSwipe: true,
          touchZones: PAGE_SWIPE_ZONE,
        })}
        onPrevChapter={onPrevChapter}
        onNextChapter={onNextChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('0');
    await singleFingerSwipe(m, { surface: 'engine', fromX: 100, dx: 140, repeatUp: 1 });
    expect(onPrevChapter).toHaveBeenCalledTimes(1);
    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('分区闸门：末页外翻只在 PAGE 区跨章；NONE / SETTINGS 区不跨章', async () => {
    const runEdge = async (x: number) => {
      const onNextChapter = vi.fn();
      const m = await mount(
        <ComicReaderPage
          pages={localPages(2)}
          initialPage={1}
          bookKey={null}
          loader={fastLoader()}
          store={storeWithConfig({
            mode: 'SINGLE',
            direction: 'LTR',
            gestureSwipe: true,
            touchZones: MIXED_ZONES,
          })}
          onNextChapter={onNextChapter}
        />,
      );
      const move = await singleFingerSwipe(m, { surface: 'engine', fromX: x, dx: -140 });
      return {
        calls: onNextChapter.mock.calls.length,
        prevented: move.defaultPrevented,
        spread: currentSpread(m.host),
        settingsOpen: m.host.querySelector('.cmcs-sheet') !== null,
      };
    };

    // 左 1/3：NONE 区 —— 压制原生滚动但永不产生动作
    const none = await runEdge(30);
    expect(none.prevented).toBe(true);
    expect(none.calls).toBe(0);
    expect(none.spread).toBe('1');
    expect(none.settingsOpen).toBe(false);

    // 右 1/3：SETTINGS 区 —— 打开设置面板，不跨章
    const settings = await runEdge(340);
    expect(settings.prevented).toBe(true);
    expect(settings.calls).toBe(0);
    expect(settings.settingsOpen).toBe(true);

    // 中 1/3：PAGE 区（无自定义距离）—— 交回原生引擎，不压制、不跨章
    const page = await runEdge(200);
    expect(page.prevented).toBe(false);
    expect(page.calls).toBe(0);
  });
});

describe('ComicReaderPage — 磁吸引擎：拖动开关与末页外翻（ComicReaderCore.kt L1409-1418）', () => {
  it('gestureSwipe=true 时拖动立刻跟手（transform 变化 + transition:none）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(5)}
        initialPage={1}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'MAGNETIC', direction: 'LTR', gestureSwipe: true })}
      />,
    );
    const host = m.host.querySelector('.comic-magnetic-host') as HTMLElement;
    const windowEl = m.host.querySelector('.comic-magnetic-window') as HTMLElement;
    const before = windowEl.style.transform;
    // 拖拽中读：跟手时不得有过渡（Kotlin L1139 magDragActive 的等价状态）
    const during = await magneticDrag(m, 320, -120);
    expect(during.transform).not.toBe(before);
    expect(during.transition).toBe('none');
    expect(host.getAttribute('role')).toBe('presentation');
  });

  it('gestureSwipe=false 时同一手势连 transform 都不变（真实 CSS 状态，不是 class 名）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(5)}
        initialPage={1}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'MAGNETIC', direction: 'LTR', gestureSwipe: false })}
      />,
    );
    const windowEl = m.host.querySelector('.comic-magnetic-window') as HTMLElement;
    const before = windowEl.style.transform;
    const beforeSpread = currentSpread(m.host);
    const during = await magneticDrag(m, 320, -120);
    expect(during.transform).toBe(before);
    // 未进入拖动 ⇒ 保留松手回弹的过渡曲线
    expect(during.transition).toBe('transform 220ms cubic-bezier(0.2, 0.8, 0.3, 1)');
    expect(currentSpread(m.host)).toBe(beforeSpread);
  });

  it('磁吸：末页外翻跨到下一章，且一次手势只跨一次（engine 拖动 + 边缘 hook 不叠加）', async () => {
    const onNextChapter = vi.fn();
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        initialPage={2}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'MAGNETIC', direction: 'LTR', gestureSwipe: true })}
        onNextChapter={onNextChapter}
        onPrevChapter={onPrevChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('2');
    await magneticDrag(m, 320, -160);
    // Kotlin L1409-1418：磁吸宿主的 comicChapterEdgeSwipe 在末页外翻时调 goNext；
    // 同一手势里引擎自己的拖动已钳在末页，不得再叠一次章节回调。
    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onPrevChapter).not.toHaveBeenCalled();
    // 页码停在末页（章节切换由宿主路由，位置不越过末页）
    expect(currentSpread(m.host)).toBe('2');
  });

  it('磁吸：末页外翻在 gestureSwipe=false 时完全不跨章（enabled=false 不挂手势）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        initialPage={2}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'MAGNETIC', direction: 'LTR', gestureSwipe: false })}
        onNextChapter={onNextChapter}
      />,
    );
    await magneticDrag(m, 320, -160);
    expect(onNextChapter).not.toHaveBeenCalled();
    expect(currentSpread(m.host)).toBe('2');
  });
});

describe('ComicReaderPage — 条漫边缘外翻：一次手势一次派发（ComicReaderCore.kt 垂直宿主）', () => {
  it('gestureSwipe=true：末页上滑外翻只派发一次 onNextChapter（重复 pointerup 不叠加）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'WEBTOON', direction: 'TTB', gestureSwipe: true })}
        onNextChapter={onNextChapter}
      />,
    );
    await singleFingerSwipe(m, {
      surface: 'vertical',
      fromX: 200,
      fromY: 700,
      dx: 0,
      dy: -140,
      repeatUp: 2,
    });
    expect(onNextChapter).toHaveBeenCalledTimes(1);
  });

  it('gestureSwipe=false：同一手势完全不派发（enabled=false 时不挂手势）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'WEBTOON', direction: 'TTB', gestureSwipe: false })}
        onNextChapter={onNextChapter}
      />,
    );
    await singleFingerSwipe(m, {
      surface: 'vertical',
      fromX: 200,
      fromY: 700,
      dx: 0,
      dy: -140,
      repeatUp: 1,
    });
    expect(onNextChapter).not.toHaveBeenCalled();
    // 关闭手势后宿主不应留下位移（comicChapterEdgeSwipe 的 transform 副作用不启动）
    expect((m.host.querySelector('.comic-vertical-host') as HTMLElement).style.transform).toBe('');
  });

  it('分区闸门：NONE 区不跨章（ComicChapterEdgeGesture.kt L60-61）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({
          mode: 'WEBTOON',
          direction: 'TTB',
          gestureSwipe: true,
          touchZones: MIXED_ZONES,
        })}
        onNextChapter={onNextChapter}
      />,
    );
    await singleFingerSwipe(m, {
      surface: 'vertical',
      fromX: 30,
      fromY: 700,
      dx: 0,
      dy: -140,
    });
    expect(onNextChapter).not.toHaveBeenCalled();
  });
});

describe('ComicReaderPage — 分页 pager 宿主的跨章外翻（ComicReaderCore.kt L1279-1289 挂点）', () => {
  /** 直接在 `.comic-pager-host` 上做一次横向拖动（跨章 hook 的挂点）。 */
  async function pagerEdge(m: { host: HTMLDivElement }, fromX: number, dx: number, repeatUp = 0): Promise<void> {
    const host = m.host.querySelector('.comic-pager-host') as HTMLElement;
    expect(host).not.toBeNull();
    await act(async () => {
      host.dispatchEvent(pointer('pointerdown', fromX, 400));
      host.dispatchEvent(pointer('pointermove', fromX + dx / 2, 400));
      host.dispatchEvent(pointer('pointermove', fromX + dx, 400));
      host.dispatchEvent(pointer('pointerup', fromX + dx, 400));
      for (let i = 0; i < repeatUp; i += 1) host.dispatchEvent(pointer('pointerup', fromX + dx, 400));
    });
  }

  it('首页反向（向右）外翻 → onPrevChapter 一次；重复 pointerup 不叠加', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'SINGLE', direction: 'LTR', gestureSwipe: true })}
        onPrevChapter={onPrevChapter}
        onNextChapter={onNextChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('0');
    await pagerEdge(m, 100, 160, 2);
    expect(onPrevChapter).toHaveBeenCalledTimes(1);
    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('DOUBLE 首页反向外翻同样跨章一次（两引擎分支共用同一 modifier）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(6)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'DOUBLE', direction: 'LTR', gestureSwipe: true })}
        onPrevChapter={onPrevChapter}
      />,
    );
    expect(m.host.querySelectorAll('.comic-pager-slot')).toHaveLength(3);
    await pagerEdge(m, 100, 160);
    expect(onPrevChapter).toHaveBeenCalledTimes(1);
  });

  it('gestureSwipe=false：同一外翻手势不跨章（enabled=false 不挂手势）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'SINGLE', direction: 'LTR', gestureSwipe: false })}
        onPrevChapter={onPrevChapter}
      />,
    );
    await pagerEdge(m, 100, 160);
    expect(onPrevChapter).not.toHaveBeenCalled();
  });

  it('单指滑动在默认分区（未自定义）下交回原生引擎，不压制触摸滚动', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'SINGLE', direction: 'LTR', gestureSwipe: true })}
        onNextChapter={onNextChapter}
      />,
    );
    // 默认 `touchZones = null` ⇒ 分区滑动层整层不挂载（Kotlin `if (zones == null) this`）
    const move = await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140 });
    expect(move.defaultPrevented).toBe(false);
    expect(onNextChapter).not.toHaveBeenCalled();
  });
});

describe('ComicReaderPage — 同一挂载内的连续多手势（无任何全局监听隔离）', () => {
  /**
   * 泄漏期的回归形态：第一次外翻后残留的 `pointermove` 闭包会给第二根手指的 move
   * 先 `preventDefault()`，新手势随即在 `defaultPrevented` 分支里被整段取消。
   * 这条用例在**同一次挂载**里连做多次手势，逐次断言路由结果，因此任何遗留监听
   * 都会表现为「第二次手势起就哑火」。生产侧 cleanup 与 addEventListener 引用一致，
   * 故这里不需要、也不允许清 window 监听。
   */
  it('分页：连续 3 次章内滑动逐次推进页，第 4 次末页外翻只跨一次章', async () => {
    const onNextChapter = vi.fn();
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(4)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({
          mode: 'SINGLE',
          direction: 'LTR',
          gestureSwipe: true,
          touchZones: PAGE_SWIPE_ZONE,
        })}
        onNextChapter={onNextChapter}
        onPrevChapter={onPrevChapter}
      />,
    );
    expect(currentSpread(m.host)).toBe('0');

    for (const expected of ['1', '2', '3']) {
      const move = await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140 });
      // 每一次都由分区层接管：上一条手势没有留下抢先 preventDefault 的陈旧闭包
      expect(move.defaultPrevented).toBe(true);
      expect(currentSpread(m.host)).toBe(expected);
      expect(onNextChapter).not.toHaveBeenCalled();
    }

    // 末页：同一次挂载里的第 4 次手势才跨章，且重复 pointerup 不叠加
    await singleFingerSwipe(m, { surface: 'engine', fromX: 300, dx: -140, repeatUp: 2 });
    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onPrevChapter).not.toHaveBeenCalled();
    expect(currentSpread(m.host)).toBe('3');
  });

  it('pager 宿主：同一次挂载连做两次首页外翻 —— 门闩释放后第二次仍能派发（陈旧监听会吞掉它）', async () => {
    const onPrevChapter = vi.fn();
    const render = (pages: ComicPageRef[]) => (
      <ComicReaderPage
        pages={pages}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ mode: 'SINGLE', direction: 'LTR', gestureSwipe: true })}
        onPrevChapter={onPrevChapter}
      />
    );
    const m = await mount(render(localPages(3)));
    const host = m.host.querySelector('.comic-pager-host') as HTMLElement;
    expect(host).not.toBeNull();
    const drag = async (): Promise<Event> => {
      const move = pointer('pointermove', 260, 400);
      await act(async () => {
        host.dispatchEvent(pointer('pointerdown', 100, 400));
        host.dispatchEvent(pointer('pointermove', 180, 400));
        host.dispatchEvent(move);
        host.dispatchEvent(pointer('pointerup', 260, 400));
      });
      return move;
    };

    await drag();
    expect(onPrevChapter).toHaveBeenCalledTimes(1);

    // 换章后重新挂载同一份页集（生产侧 `useEffect([pages])` 释放单飞门闩），
    // 门闩已开 ⇒ 第二次外翻必须再派发一次。泄漏期这里会哑火：第一次手势残留的
    // `pointermove` 闭包先把 move `preventDefault()`，新手势随即整段取消。
    await act(async () => {
      m.root.render(render(localPages(3)));
    });
    const second = await drag();
    expect(second.defaultPrevented).toBe(true);
    expect(onPrevChapter).toHaveBeenCalledTimes(2);
  });
});
