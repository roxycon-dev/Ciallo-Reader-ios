/**
 * comicCurlChapterEdge.test.tsx — **CURL 档实路**上的首末页跨章外翻回归。
 *
 * 为什么单独一个文件：分页 / 磁吸 / 条漫的跨章外翻已在
 * `comicPagedReaderChapterSwipe.test.tsx` 覆盖，但那份用例**全部**跑在非 CURL 档
 * （`SINGLE` / `DOUBLE` / `MAGNETIC` / `WEBTOON`）。CURL 是唯一会把引擎层换成
 * `data-engine-gl="1"`（`WebCurlGl` canvas）的分支，因此必须单独证明：卷页档下挂在
 * **同一批**真宿主上的外翻判定没有被 canvas / GL 输入通道掉包或漏挂。
 *
 * 权威（Android `a9c3baa4`）：
 *   · `ComicReaderCore.kt:1173-1184` —— `curlEngineActive(...)` 为真时**整个 pager 分支
 *     被 `return` 掉**，改渲染 `ComicHarismCurlReader`。也就是说 CURL 档的跨章外翻**不**
 *     来自 pager 的 `chapterEdgeModifier`，而是来自 GL View 自己的 `onChapterEdge`
 *     （`ComicHarismCurl.kt:1710-1713` 赋值，L331-332 起手快照，L413-419 接管，
 *     L465-473 抬手派发）。
 *   · `ComicReaderCore.kt:1279-1289` —— 非 CURL 的分页分支才把
 *     `Modifier.comicChapterEdgeSwipe(enabled = config.gestureSwipe,
 *     zones = config.touchZones, nativeOnlyWithoutDistance = true, bounce = isSlide, …)`
 *     挂在 `HorizontalPager` / `VerticalPager` 上。
 *
 * Web 侧的对应关系（这正是本文件钉住的东西）：
 *   `ComicReaderPage` 的 CURL 档并**没有**移植 GL View 的
 *   `ComicCurlViewArbiter`（`core/comic/comicHarismCurl.ts` 已具备 `onChapterEdge` 钩子，
 *   但 `ComicCurlSurface` 仍把指针直接喂给 `WebCurlGl.onTouch`）。因此实路上真正接住
 *   首末页外翻的是**分页宿主 `.comic-pager-host` 上的 `useComicChapterEdgeSwipe`**
 *   （`ComicReaderPage.tsx` 的 `ComicPagedReader.chapterEdge` + `onPointerDownCapture`），
 *   而 CURL 只是在该宿主之上叠了一张 `pointer-events: none` 的 GL canvas。
 *
 * 本文件因此断言的是「CURL 实路可用」，而**不是**「GL 卷页动画由手势驱动」：
 *   · 已验证：CURL 档确实走 GL 分支、外翻宿主导仍生效、方向 / 阈值 / 首末页 /
 *     单 spread 书 / RTL / DOUBLE / 缩放让位 / 取消 / 关闭设置 / 分区闸门全部正确，
 *     且一次手势只派发一次（无双重派发）。
 *   · **未覆盖（真实残留，不是测试遗漏）**：`WebCurlGl` 的卷曲**动画**并未接入手势。
 *     `ComicCurlSurface.emit` 只从 canvas 收事件，而 `.comic-curl-surface` 是
 *     `pointer-events: none`（`comic.css`）⇒ `gl.onTouch` 在真机上永远收不到
 *     DOWN/MOVE/UP，页内容靠 `setCurrentIndex` 直接换页，没有跟手的卷曲过程。
 *     详见文末「残留差距」。
 *
 * 证明边界（必须与结论一起读）：
 *   · jsdom 无 WebGL2 ⇒ `supportsWebGL2()` 为假 ⇒ `ComicCurlSurface` 返回 `null`，
 *     canvas 不在 DOM。因此本文件证明的是「CURL 档下跨章宿主导仍然存在且行为正确」，
 *     而**不是**「canvas 不拦截事件」（那是 CSS，jsdom 不加载样式表，无法在此断言）。
 *   · jsdom 无排版与原生 scroll-snap：末页判定读的 `scrollLeft` 要显式赋值
 *     （`scrollToSlot`），而不是模拟原生吸附。**不要**给 `Element.prototype.scrollTo`
 *     打桩 —— 生产侧 `scrollElementTo` 靠「缺 scrollTo 就退化写 scrollLeft」来定位
 *     RTL 初始槽位，打桩成空操作会让 RTL 的 `scrollLeft` 永远停在 0。
 *   · 指针 move/up 派发在 `.comic-pager-host` 上（冒泡到 window）。这既能让跨章 hook
 *     的 window 监听收到，也让分区层（挂在祖先 `.comic-engine-layer`）看到同一条流 ——
 *     与真实浏览器的事件路径一致。
 *
 * 连续手势：本文件**不做**任何全局监听清理。`comicChapterEdgeGesture.tsx` 的
 * `cleanup()` 注销的就是 `addEventListener` 挂上的 `onMove` / `onUp` / `onCancel`，
 * 一次外翻结束后 window 是干净的；同一次挂载内的第二次手势走的是真实产品路径。
 * 曾被移除的 `quarantineWindowListeners()` 属于泄漏期隔离，已随生产侧引用对齐删除。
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

/** 与 `comicPagedReaderChapterSwipe.test.tsx` 同一套注入端口。 */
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

/** 固定 400×800 视口（jsdom 无排版，`clientWidth/Height` 与 `getBoundingClientRect` 都要钉）。 */
const VIEW_W = 400;
const VIEW_H = 800;

/** 整列 `PAGE` 区 + 自定义触发距离：该区归分区层所有，跨章外翻必须让位。 */
const PAGE_SWIPE_ZONE: readonly TouchZone[] = [
  createTouchZone('page', {
    left: 0,
    top: 0,
    right: 1,
    bottom: 1,
    swipe: 'PAGE',
    distanceDp: 60,
    tap: 'NONE',
  }),
];

/** 整列 `NONE` 区：压制原生滚动且永不产生动作 —— 也不能跨章。 */
const NONE_ZONE: readonly TouchZone[] = [
  createTouchZone('none', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'NONE', tap: 'NONE' }),
];

/** 整列 `PAGE` 区**不带**自定义距离：交回引擎，跨章 hook 照常生效。 */
const PAGE_NO_DISTANCE_ZONE: readonly TouchZone[] = [
  createTouchZone('page', { left: 0, top: 0, right: 1, bottom: 1, swipe: 'PAGE', tap: 'NONE' }),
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
  // jsdom 没有 Pointer Capture；跨章 hook 在 down 时无条件抓指针。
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
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(): number {
      return VIEW_W;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(): number {
      return VIEW_H;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: VIEW_W,
      bottom: VIEW_H,
      width: VIEW_W,
      height: VIEW_H,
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

function pointer(type: string, x: number, y: number, id = 1): PointerEvent {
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

/** 当前显示中的 spread（`data-spread-current="1"` 的槽位序号）。 */
function currentSpread(host: HTMLElement): string | null {
  return (
    host
      .querySelector('.comic-spread-cell[data-spread-current="1"]')
      ?.getAttribute('data-spread-index') ?? null
  );
}

function pagerHost(host: HTMLElement): HTMLElement {
  const el = host.querySelector('.comic-pager-host');
  expect(el).not.toBeNull();
  return el as HTMLElement;
}

function scroller(host: HTMLElement): HTMLElement {
  const el = host.querySelector('.comic-pager-scroll');
  expect(el).not.toBeNull();
  return el as HTMLElement;
}

/**
 * 把 pager 滚到第 `visual` 个**视觉**槽位。
 *
 * 跨章 hook 的 `atStart/atEnd` 读的是 `scrollLeft/scrollTop` 换算后的**已落定**槽位
 * （`ComicReaderPage.tsx` 的 `settledSpread`），等价 Kotlin 的 `pagerState.settledPage`
 * + `!isScrollInProgress`。jsdom 没有原生 scroll-snap，故这里直接写 `scrollLeft`；
 * 若传 `settleOffsetPx` 则额外叠加残余偏移，用来模拟「吸附途中」。
 */
async function scrollToSlot(
  m: { host: HTMLDivElement },
  visual: number,
  settleOffsetPx = 0,
): Promise<void> {
  const el = scroller(m.host);
  await act(async () => {
    el.scrollLeft = visual * VIEW_W + settleOffsetPx;
  });
}

/**
 * 在 `.comic-pager-host` 上做一次真实单指拖动（跨章 hook 的挂点）。
 *
 * 与生产一致：hook 走 `onPointerDownCapture`（≈ Compose `PointerEventPass.Initial`），
 * move/up 监听在 `window`。事件都派发在宿主元素上并冒泡，因此分区层（祖先
 * `.comic-engine-layer`）与 hook 的 window 监听都能看到同一条流。
 */
async function edgeDrag(
  m: { host: HTMLDivElement },
  options: {
    readonly fromX: number;
    readonly dx: number;
    /** 纵向位移（用于「纵向占优」让位用例）。 */
    readonly dy?: number;
    /** 派发 `pointercancel` 而不是 `pointerup`。 */
    readonly cancel?: boolean;
    /** 额外重复的 `pointerup`（验证「一次手势一次派发」）。 */
    readonly repeatUp?: number;
  },
): Promise<void> {
  const hostEl = pagerHost(m.host);
  const { fromX, dx, dy = 0, cancel = false, repeatUp = 0 } = options;
  const midY = VIEW_H / 2;
  await act(async () => {
    hostEl.dispatchEvent(pointer('pointerdown', fromX, midY));
    hostEl.dispatchEvent(pointer('pointermove', fromX + dx / 2, midY + dy / 2));
    hostEl.dispatchEvent(pointer('pointermove', fromX + dx, midY + dy));
    if (cancel) {
      hostEl.dispatchEvent(pointer('pointercancel', fromX + dx, midY + dy));
      return;
    }
    hostEl.dispatchEvent(pointer('pointerup', fromX + dx, midY + dy));
    for (let i = 0; i < repeatUp; i += 1) {
      hostEl.dispatchEvent(pointer('pointerup', fromX + dx, midY + dy));
    }
  });
}

interface CurlPageProps {
  readonly pages: number;
  readonly initialPage?: number;
  readonly mode?: ComicReaderConfig['mode'];
  readonly direction?: ComicReaderConfig['direction'];
  readonly gestureSwipe?: boolean;
  readonly touchZones?: readonly TouchZone[];
}

/** 统一的 CURL 档挂载入口（`pageAnim` 恒为 CURL —— 本文件的被测前提）。 */
async function mountCurl(
  props: CurlPageProps,
  callbacks: { onPrevChapter?: () => void; onNextChapter?: () => void } = {},
): Promise<{ root: Root; host: HTMLDivElement }> {
  return mount(
    <ComicReaderPage
      pages={localPages(props.pages)}
      initialPage={props.initialPage ?? 0}
      bookKey={null}
      loader={fastLoader()}
      store={storeWithConfig({
        pageAnim: 'CURL',
        mode: props.mode ?? 'SINGLE',
        direction: props.direction ?? 'LTR',
        gestureSwipe: props.gestureSwipe ?? true,
        ...(props.touchZones === undefined ? {} : { touchZones: props.touchZones }),
      })}
      {...(callbacks.onPrevChapter === undefined
        ? {}
        : { onPrevChapter: callbacks.onPrevChapter })}
      {...(callbacks.onNextChapter === undefined
        ? {}
        : { onNextChapter: callbacks.onNextChapter })}
    />,
  );
}

describe('CURL 实路：引擎分支与外翻宿主导（ComicReaderCore.kt L1173-1184 → L1279-1289）', () => {
  it('CURL + SINGLE 走 GL 分支，且跨章外翻挂在分页 pager 宿主上', async () => {
    const m = await mountCurl({ pages: 3 });
    // ① 确实是 GL 档（不是 CSS 3D 回退）—— CURL 档的唯一判据
    expect(m.host.querySelector('.comic-engine-layer')?.getAttribute('data-engine-gl')).toBe('1');
    // ② 该档下 pager 宿主与滚动容器都在（外翻判定依赖的 `settledSpread` 读它）
    expect(m.host.querySelector('.comic-pager-host')).not.toBeNull();
    expect(m.host.querySelector('.comic-pager-scroll')).not.toBeNull();
    // ③ 三个 spread 槽位（CURL + SINGLE 不合并双页）
    expect(m.host.querySelectorAll('.comic-pager-slot')).toHaveLength(3);
    // ④ jsdom 无 WebGL2 ⇒ ComicCurlSurface 返回 null（证明下面的外翻不依赖 canvas）
    expect(m.host.querySelector('.comic-curl-surface')).toBeNull();
  });

  it('CURL + WEBTOON 不走 GL 分支（mode 排除项，与上一条互为正对照）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ pageAnim: 'CURL', mode: 'WEBTOON', direction: 'TTB' })}
      />,
    );
    expect(m.host.querySelector('.comic-engine-layer')?.getAttribute('data-engine-gl')).toBe('0');
  });
});

describe('CURL 实路：首末页外翻（ComicHarismCurl.kt L331-332 / L465-473 的等价判定）', () => {
  it('首页向外（右）翻 → onPrevChapter 一次；重复 pointerup 不叠加，spread 不动', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mountCurl({ pages: 4 }, { onPrevChapter, onNextChapter });
    expect(currentSpread(m.host)).toBe('0');

    await edgeDrag(m, { fromX: 100, dx: 160, repeatUp: 2 });

    expect(onPrevChapter).toHaveBeenCalledTimes(1);
    expect(onNextChapter).not.toHaveBeenCalled();
    // 外翻不改本页索引（跨章由路由层接管，本地 spread 保持）
    expect(currentSpread(m.host)).toBe('0');
  });

  it('末页向外（左）翻 → onNextChapter 一次（`atEnd` 需已落定）', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mountCurl({ pages: 6, initialPage: 5 }, { onPrevChapter, onNextChapter });
    await scrollToSlot(m, 5);
    expect(currentSpread(m.host)).toBe('5');

    await edgeDrag(m, { fromX: 300, dx: -160 });

    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onPrevChapter).not.toHaveBeenCalled();
    expect(currentSpread(m.host)).toBe('5');
  });

  it('末页但吸附残余 >2% → 不跨章（不把「滑到末页的同一段拖动」当外翻）', async () => {
    const onNextChapter = vi.fn();
    const m = await mountCurl({ pages: 6, initialPage: 5 }, { onNextChapter });
    // 5 个槽位宽 = 2000px；1990px ⇒ raw 4.975，残余 2.5% > 2% ⇒ 视为滚动中
    await scrollToSlot(m, 5, -10);

    await edgeDrag(m, { fromX: 300, dx: -160 });

    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('首页向内（左）翻 → 不跨章（方向不符）', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mountCurl({ pages: 4 }, { onPrevChapter, onNextChapter });

    await edgeDrag(m, { fromX: 300, dx: -160 });

    expect(onPrevChapter).not.toHaveBeenCalled();
    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('末页向内（右）翻 → 不跨章（方向不符）', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mountCurl({ pages: 6, initialPage: 5 }, { onPrevChapter, onNextChapter });
    await scrollToSlot(m, 5);

    await edgeDrag(m, { fromX: 100, dx: 160 });

    expect(onPrevChapter).not.toHaveBeenCalled();
    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('拖动 40px < 48dp 阈值 → 不跨章（不足阈值即不派发）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mountCurl({ pages: 4 }, { onPrevChapter });

    await edgeDrag(m, { fromX: 100, dx: 40 });

    expect(onPrevChapter).not.toHaveBeenCalled();
  });

  it('纵向占优（dx 60 / dy 200）→ 让给引擎，不跨章', async () => {
    const onPrevChapter = vi.fn();
    const m = await mountCurl({ pages: 4 }, { onPrevChapter });

    await edgeDrag(m, { fromX: 100, dx: 60, dy: 200 });

    expect(onPrevChapter).not.toHaveBeenCalled();
  });

  it('pointercancel → 整段作废，不跨章（ComicChapterEdgeGesture.kt「取消事件让位」）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mountCurl({ pages: 4 }, { onPrevChapter });

    await edgeDrag(m, { fromX: 100, dx: 160, cancel: true });

    expect(onPrevChapter).not.toHaveBeenCalled();
  });

  it('单 spread 的整本书：两个方向各能跨一次（atStart 与 atEnd 同时为真）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mountCurl({ pages: 1 }, { onPrevChapter });
    expect(m.host.querySelectorAll('.comic-pager-slot')).toHaveLength(1);
    await edgeDrag(m, { fromX: 100, dx: 160 });
    expect(onPrevChapter).toHaveBeenCalledTimes(1);

    // 反方向：同一本书的另一端。`comicChapterEdgeTarget` 的 `when` 顺序在
    // start/end 同时为真时仍按拖动方向取反 —— 左拖 = 前进
    const onNextChapter = vi.fn();
    const m2 = await mountCurl({ pages: 1 }, { onNextChapter });
    await edgeDrag(m2, { fromX: 300, dx: -160 });
    expect(onNextChapter).toHaveBeenCalledTimes(1);
  });
});

describe('CURL 实路：方向极性（RTL 镜像，ComicChapterEdgeGesture.kt L52 sign）', () => {
  it('RTL 首页向左外翻 → onPrevChapter（sign = -1 后的外翻方向）', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    // RTL 下 spread 0 落在最后一个视觉槽位（6 页 ⇒ scrollLeft 2000），由生产侧
    // `scrollElementTo` 的退化分支完成定位 —— 也顺带证明程序化定位没被手势关闭影响。
    const m = await mountCurl({ pages: 6, direction: 'RTL' }, { onPrevChapter, onNextChapter });
    expect(scroller(m.host).scrollLeft).toBe(5 * VIEW_W);
    expect(currentSpread(m.host)).toBe('0');

    await edgeDrag(m, { fromX: 300, dx: -160 });

    expect(onPrevChapter).toHaveBeenCalledTimes(1);
    expect(onNextChapter).not.toHaveBeenCalled();
  });

  it('RTL 末页向右外翻 → onNextChapter', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mountCurl(
      { pages: 6, initialPage: 5, direction: 'RTL' },
      { onPrevChapter, onNextChapter },
    );
    // RTL 的 `row-reverse`：末页（spread 5）落在视觉槽位 0 ⇒ scrollLeft 0
    expect(scroller(m.host).scrollLeft).toBe(0);
    expect(currentSpread(m.host)).toBe('5');

    await edgeDrag(m, { fromX: 100, dx: 160 });

    expect(onNextChapter).toHaveBeenCalledTimes(1);
    expect(onPrevChapter).not.toHaveBeenCalled();
  });
});

describe('CURL 实路：双页（DOUBLE）分支', () => {
  it('DOUBLE 首页向外（右）翻 → onPrevChapter 一次；6 页合并成 3 spread', async () => {
    const onPrevChapter = vi.fn();
    const m = await mountCurl({ pages: 6, mode: 'DOUBLE' }, { onPrevChapter });
    expect(m.host.querySelectorAll('.comic-pager-slot')).toHaveLength(3);
    expect(currentSpread(m.host)).toBe('0');

    await edgeDrag(m, { fromX: 100, dx: 160 });

    expect(onPrevChapter).toHaveBeenCalledTimes(1);
  });

  it('DOUBLE 末个 spread 向外（左）翻 → onNextChapter 一次', async () => {
    const onNextChapter = vi.fn();
    // initialPage 是**原始页号**：12 页双页 ⇒ 6 spread，末 spread 的首原始页是 10
    const m = await mountCurl({ pages: 12, initialPage: 10, mode: 'DOUBLE' }, { onNextChapter });
    expect(m.host.querySelectorAll('.comic-pager-slot')).toHaveLength(6);
    expect(currentSpread(m.host)).toBe('5');
    await scrollToSlot(m, 5);

    await edgeDrag(m, { fromX: 300, dx: -160 });

    expect(onNextChapter).toHaveBeenCalledTimes(1);
  });
});

describe('CURL 实路：让位闸门（关闭设置 / 缩放 / 分区）', () => {
  it('gestureSwipe=false → 同一外翻手势完全不跨章（enabled=false 不挂手势）', async () => {
    const onPrevChapter = vi.fn();
    const onNextChapter = vi.fn();
    const m = await mountCurl({ pages: 4, gestureSwipe: false }, { onPrevChapter, onNextChapter });

    await edgeDrag(m, { fromX: 100, dx: 160 });

    expect(onPrevChapter).not.toHaveBeenCalled();
    expect(onNextChapter).not.toHaveBeenCalled();
    // 关闭手势后宿主不该留下位移副作用（bounce 只在 SLIDE 档开，CURL 更不该有）
    expect(pagerHost(m.host).style.transform).toBe('');
  });

  it('放大中 → 让位给缩放层，不跨章（Kotlin `zoomed = { childZoomed }`）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mountCurl({ pages: 4 }, { onPrevChapter });

    // 真实双指捏合把 cell 缩放推到 >1.02x；不抬手 ⇒ 缩放态保持
    const cell = m.host.querySelector('.comic-spread-cell-zoom') as HTMLElement;
    expect(cell).not.toBeNull();
    await act(async () => {
      cell.dispatchEvent(pointer('pointerdown', 100, 100, 1));
      cell.dispatchEvent(pointer('pointerdown', 200, 100, 2));
      cell.dispatchEvent(pointer('pointermove', 300, 100, 2));
    });
    // 前提断言：缩放态确实已上报（否则下面的「不跨章」就是空转）
    expect(m.host.querySelector('.comic-engine-layer')?.getAttribute('data-child-zoomed')).toBe('1');

    await edgeDrag(m, { fromX: 100, dx: 160 });

    expect(onPrevChapter).not.toHaveBeenCalled();
  });

  it('分区闸门：NONE 不跨章 / PAGE 无距离走跨章 hook / PAGE 带距离由分区层接管 —— 各自恰好一次', async () => {
    const run = async (zones: readonly TouchZone[]): Promise<number> => {
      const onPrevChapter = vi.fn();
      const m = await mountCurl({ pages: 4, touchZones: zones }, { onPrevChapter });
      await edgeDrag(m, { fromX: 100, dx: 160 });
      return onPrevChapter.mock.calls.length;
    };

    // NONE 区：压制原生滚动且永不产生动作（ComicChapterEdgeGesture.kt L60-61）
    expect(await run(NONE_ZONE)).toBe(0);
    // PAGE 无自定义距离：`comicZoneAllowsEngineSwipe` 放行 ⇒ 跨章 hook 派发
    expect(await run(PAGE_NO_DISTANCE_ZONE)).toBe(1);
    // PAGE 带自定义距离：`nativeOnlyWithoutDistance = true` 让跨章 hook 让位，改由
    // 分区层按距离提交（首页 goPrev → 上一章）。**关键是仍只有 1 次** ——
    // 两条路径没有为同一手势重复派发。
    expect(await run(PAGE_SWIPE_ZONE)).toBe(1);
  });
});
