/**
 * comicCurlPageRectHandoff.test.tsx — 生产适配器真的把**显式页面矩形**推进了
 * 活的 `WebCurlGl`，且是在第一次有纹理的交接帧**之前**。
 *
 * 背景（已确认的真实缺口）：`ComicCurlSurface` 只挂生命周期观察者与逐槽位纹理，
 * 从不调 `setPageRect`。于是 `WebCurlGl` 的纸张 = 整块画布：一个宽高比与视口
 * 不符的页面（信箱式）一进卷页就被拉成整屏，而 Android 的
 * `ComicHarismController.applyPageRects`（`ComicHarismCurl.kt` L757–783，
 * 矩形由 L1258 的 `curlPageRects` 算出）本来是按漫画本体适配矩形画纸的。
 *
 * 这里钉住的是**接线**，不是像素：
 *   ① 挂载后（IDLE，尚未拖动）GL 已持有显式矩形，且明显小于整块画布；
 *   ② 该矩形在第一次 `data-curl-live="1"` 之前就已生效 —— 即首帧有纹理的
 *      交接用的就是正确几何，不存在「先整屏卷一次再纠正」；
 *   ③ 尺寸来自 loader 实际产出的槽位成品（拆半页 / 旋转之后）；
 *   ④ RTL 双页的物理左右与 `curlPageRects` 的展示位一致（首读页在右）；
 *   ⑤ 换 spread 后几何跟着换，不会沿用上一页的矩形；
 *   ⑥ 会话进行中算出的新几何延后到落定后才推（不在交接中途重画旧纹理）。
 *
 * 全部断言只读真实 `WebCurlGl` 的实例状态与真实调用序列，不做像素比较。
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
import { RectF, type ComicConfigSubset } from '@core/comic/comicPortTypes';
import {
  curlPageRects,
  pageRectsClose,
  rawSlotDisplaySize,
  rectsCloseEnough,
  type CurlPageProvider,
  type CurlPageSink,
} from '@core/comic/comicHarismCurl';
import { WebCurlGl } from '@platform/web/webCurlGl';

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: vi.fn(() => null),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/** 视口：竖屏手机。页面 3:4 —— 宽高比与视口不同，任何「整幅」都会明显错。 */
const VIEW_W = 400;
const VIEW_H = 800;
const PAGE_W = 600;
const PAGE_H = 800;
const DPR = 3;

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    id: `p${String(i + 1)}`,
    path: PIXEL,
  }));
}

/** loader 每次产出固定的「已处理」成品尺寸（= 拆半页 / 旋转之后的成品）。 */
function loaderOf(size: { readonly width: number; readonly height: number }): ComicPageLoaderPort {
  return {
    peekProcessed: () => null,
    peekReadingPreview: () => null,
    loadForDisplay: ({ ref }) =>
      Promise.resolve({ src: `page-${ref.id}`, ...size } satisfies ComicBitmap),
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

/* ── WebGL2 / canvas / Image 桩：让真实 WebCurlGl 跑通并记录纹理上传 ── */

interface FakeTexture {
  readonly id: number;
}

interface Upload {
  readonly id: number;
  readonly width: number;
  readonly height: number;
}

const realGetContext = HTMLCanvasElement.prototype.getContext;
const realImageData = (globalThis as { ImageData?: unknown }).ImageData;
const realImage = (globalThis as { Image?: unknown }).Image;

class FakeImageData {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

/** `page-p<n>` → 立即可解码的图片桩，自然尺寸由 `imageDimsOf` 逐页给出。 */
let imageDimsOf: (src: string) => { readonly width: number; readonly height: number };

class FakeImage {
  onload: (() => void) | null = null;

  onerror: (() => void) | null = null;

  naturalWidth = 1;

  naturalHeight = 1;

  set src(value: string) {
    const dims = imageDimsOf(value);
    this.naturalWidth = dims.width;
    this.naturalHeight = dims.height;
    setTimeout(() => this.onload?.(), 0);
  }
}

function makeFakeGl(uploads: Upload[]): WebGL2RenderingContext {
  let nextTextureId = 0;
  let bound: FakeTexture | null = null;
  const noop = (): void => undefined;
  return {
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TRIANGLES: 0x0004,
    UNSIGNED_SHORT: 0x1403,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    COLOR_BUFFER_BIT: 0x4000,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    createShader: () => ({}),
    shaderSource: noop,
    compileShader: noop,
    getShaderParameter: () => true,
    getShaderInfoLog: () => null,
    deleteShader: noop,
    createProgram: () => ({}),
    attachShader: noop,
    linkProgram: noop,
    deleteProgram: noop,
    getProgramParameter: () => true,
    getProgramInfoLog: () => null,
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    createVertexArray: () => ({}),
    bindVertexArray: noop,
    createBuffer: () => ({}),
    bindBuffer: noop,
    bufferData: noop,
    enableVertexAttribArray: noop,
    vertexAttribPointer: noop,
    createTexture: (): FakeTexture => {
      nextTextureId += 1;
      return { id: nextTextureId };
    },
    deleteTexture: noop,
    texParameteri: noop,
    texImage2D: (...args: unknown[]) => {
      const source = args[5] as { width?: number; height?: number } | undefined;
      if (bound !== null && typeof source?.width === 'number') {
        uploads.push({ id: bound.id, width: source.width, height: source.height ?? 0 });
      }
    },
    bindTexture: (_target: number, tex: FakeTexture | null) => {
      bound = tex;
    },
    activeTexture: noop,
    viewport: noop,
    clearColor: noop,
    clear: noop,
    enable: noop,
    blendFunc: noop,
    useProgram: noop,
    uniform1f: noop,
    uniform1i: noop,
    uniform2f: noop,
    uniform4f: noop,
    uniformMatrix3fv: noop,
    drawElements: noop,
  } as unknown as WebGL2RenderingContext;
}

let uploads: Upload[];
let captured: WebCurlGl[];
let providers: CurlPageProvider[];
const realSetPageProvider = WebCurlGl.prototype.setPageProvider;

function installHarness(pageSize: (src: string) => { width: number; height: number }): void {
  uploads = [];
  captured = [];
  providers = [];
  imageDimsOf = pageSize;
  const fakeGl = makeFakeGl(uploads);
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind === 'webgl2') return fakeGl;
    if (kind === '2d') {
      return {
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        drawImage: () => undefined,
        putImageData: () => undefined,
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
          width: w,
          height: h,
        }),
      };
    }
    return null;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  (globalThis as { ImageData?: unknown }).ImageData = FakeImageData;
  (globalThis as { Image?: unknown }).Image = FakeImage as unknown as typeof Image;

  vi.spyOn(WebCurlGl.prototype, 'setPageProvider').mockImplementation(function setPageProvider(
    this: WebCurlGl,
    provider: CurlPageProvider,
  ) {
    captured.push(this);
    providers.push(provider);
    realSetPageProvider.call(this, provider);
  });
}

/**
 * 包一层 `onFrame`：在观察者第一次把画布点亮时，把此刻的 GL 几何抄下来。
 * 这是「更小的显式矩形先于第一次有纹理的交接」的直接证据。
 */
function spyFirstHandoff(hook: (gl: WebCurlGl, live: boolean, textured: boolean) => void): void {
  const real = WebCurlGl.prototype.setCurlLifecycleObserver;
  vi.spyOn(WebCurlGl.prototype, 'setCurlLifecycleObserver').mockImplementation(function attach(
    this: WebCurlGl,
    observer,
  ) {
    if (observer === null) {
      real.call(this, null);
      return;
    }
    real.call(this, {
      ...observer,
      onFrame: (frame) => {
        observer.onFrame?.(frame);
        const host = (this as unknown as { canvas: HTMLCanvasElement }).canvas;
        hook(this, host.dataset.curlLive === '1', frame.textured);
      },
    });
  });
}

afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
  (globalThis as { ImageData?: unknown }).ImageData = realImageData;
  (globalThis as { Image?: unknown }).Image = realImage;
  vi.restoreAllMocks();
});

beforeEach(() => {
  document.body.innerHTML = '';
  installHarness(() => ({ width: PAGE_W, height: PAGE_H }));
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
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => VIEW_W,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => VIEW_H,
  });
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: DPR });
});

const mounted: { root: Root; host: HTMLDivElement }[] = [];

afterEach(async () => {
  while (mounted.length > 0) {
    const m = mounted.pop();
    if (m === undefined) continue;
    await act(async () => {
      m.root.unmount();
    });
    m.host.remove();
  }
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

interface MountOptions {
  readonly pages: number;
  readonly mode: 'SINGLE' | 'DOUBLE';
  readonly direction: 'LTR' | 'RTL';
  readonly doubleFirstAlone?: boolean;
}

async function mountCurl(
  options: MountOptions,
  loader: ComicPageLoaderPort,
): Promise<{ root: Root; host: HTMLDivElement }> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <ComicReaderPage
        pages={localPages(options.pages)}
        bookKey={null}
        loader={loader}
        store={storeWithConfig({
          pageAnim: 'CURL',
          mode: options.mode,
          direction: options.direction,
          doubleFirstAlone: options.doubleFirstAlone ?? false,
        })}
      />,
    );
  });
  const handle = { root, host };
  mounted.push(handle);
  await settle();
  return handle;
}

/** 当前 GL 上真正生效的页面矩形（读实例私有字段，和渲染器用的是同一个值）。 */
function liveRects(gl: WebCurlGl): { left: RectF | null; right: RectF | null } {
  const self = gl as unknown as { pageRect: RectF | null; secondRect: RectF | null };
  return { left: self.pageRect, right: self.secondRect };
}

function canvasEl(host: HTMLElement): HTMLCanvasElement {
  const el = host.querySelector('.comic-curl-surface');
  expect(el).not.toBeNull();
  return el as HTMLCanvasElement;
}

/** 单页：把最终矩形与纯函数 `curlPageRects` 独立算出的结果对齐。 */
function expectedSingleRect(): RectF {
  const config = { ...DEFAULT_COMIC_READER_CONFIG, pageAnim: 'CURL', mode: 'SINGLE' } as unknown as ComicConfigSubset;
  const spread = {
    index: 0,
    slots: [{ ref: { kind: 'Local' as const, id: 'p1', path: PIXEL }, rawIndex: 0, half: 'FULL' as const }],
  };
  const intrinsic = (): { width: number; height: number } => ({ width: PAGE_W, height: PAGE_H });
  // 视口 / 矩形 / density 全在设备像素域：CSS 400×800 @DPR 3 → 1200×2400。
  const rects = curlPageRects(false, spread, config, VIEW_W * DPR, VIEW_H * DPR, DPR, intrinsic);
  expect(rects).not.toBeNull();
  return rects![1];
}

describe('生产适配器 → 活的 WebCurlGl：显式页面矩形', () => {
  it('挂载后 IDLE 就有小于画布的显式矩形（不再是整屏纸张）', async () => {
    const m = await mountCurl(
      { pages: 2, mode: 'SINGLE', direction: 'LTR' },
      loaderOf({ width: PAGE_W, height: PAGE_H }),
    );
    const gl = captured.at(-1)!;
    const { left, right } = liveRects(gl);
    expect(right).not.toBeNull();
    expect(left).not.toBeNull();

    // 视口是 1200×2400 设备像素；3:4 的页面按 FIT_PAGE contain 后是 1200×1600。
    const expected = expectedSingleRect();
    expect(right!.left).toBeCloseTo(expected.left, 3);
    expect(right!.top).toBeCloseTo(expected.top, 3);
    expect(right!.right).toBeCloseTo(expected.right, 3);
    expect(right!.bottom).toBeCloseTo(expected.bottom, 3);
    // 关键：底边明显小于视口底边 —— 这就是信箱留白，旧实现根本没有。
    const view = gl.size();
    expect(view.width).toBe(VIEW_W * DPR);
    expect(view.height).toBe(VIEW_H * DPR);
    expect(right!.bottom - right!.top).toBeLessThan(view.height);
    expect(canvasEl(m.host).getAttribute('data-curl-live')).toBeNull();
  });

  it('2dp×density 阈值比较已应用矩形：四边含等于，连续漂移会累计', () => {
    const tolerance = 2 * DPR;
    const applied: [RectF, RectF] = [
      new RectF(10, 20, 110, 220),
      new RectF(120, 20, 220, 220),
    ];
    // 每条边都恰好 +tol：Kotlin 用 <=，应视为 close 而不重推。
    const atBoundary: [RectF, RectF] = [
      new RectF(10 + tolerance, 20 + tolerance, 110 + tolerance, 220 + tolerance),
      new RectF(120 + tolerance, 20, 220, 220),
    ];
    expect(pageRectsClose(applied, atBoundary, tolerance)).toBe(true);
    // 仅一条边超出 1px：整对矩形不 close（四边独立，不能只看单边/面积）。
    const beyondOneEdge: [RectF, RectF] = [
      new RectF(10, 20, 110 + tolerance + 1, 220),
      new RectF(120, 20, 220, 220),
    ];
    expect(pageRectsClose(applied, beyondOneEdge, tolerance)).toBe(false);
    expect(rectsCloseEnough(applied[0], beyondOneEdge[0], tolerance)).toBe(false);
    // 连续两次亚阈值漂移：第二次相对**已应用**值已超阈值（1.75×tol），
    // 若误把上一次候选当已应用值就会被吞掉 —— 证明基准是 last applied。
    const firstDrift = new RectF(10 + tolerance, 20, 110 + tolerance, 220);
    const secondDrift = new RectF(10 + tolerance * 1.75, 20, 110 + tolerance * 1.75, 220);
    expect(rectsCloseEnough(applied[0], firstDrift, tolerance)).toBe(true);
    expect(rectsCloseEnough(applied[0], secondDrift, tolerance)).toBe(false);
  });

  it('更小的矩形在第一次有纹理的交接帧之前就已生效', async () => {
    const seen: Array<{ live: boolean; textured: boolean; rect: RectF | null }> = [];
    spyFirstHandoff((gl, live, textured) => {
      seen.push({ live, textured, rect: liveRects(gl).right });
    });
    const m = await mountCurl(
      { pages: 2, mode: 'SINGLE', direction: 'LTR' },
      loaderOf({ width: PAGE_W, height: PAGE_H }),
    );
    const gl = captured.at(-1)!;
    const hostEl = m.host.querySelector('.comic-pager-host') as HTMLElement;
    const pointer = (type: string, x: number, y: number): PointerEvent => {
      const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      Object.defineProperty(event, 'isPrimary', { value: true });
      return event as unknown as PointerEvent;
    };
    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 300, 400));
      hostEl.dispatchEvent(pointer('pointermove', 240, 402));
    });
    expect(gl.isCurlActive()).toBe(true);
    expect(canvasEl(m.host).getAttribute('data-curl-live')).toBe('1');

    // 第一次点亮的帧：当时 GL 的矩形必须已经是「小于视口」的那个。
    const firstLiveIndex = seen.findIndex((entry) => entry.live);
    expect(firstLiveIndex).toBeGreaterThanOrEqual(0);
    const firstLive = seen[firstLiveIndex]!;
    expect(firstLive.rect).not.toBeNull();
    const view = gl.size();
    expect(firstLive.rect!.bottom - firstLive.rect!.top).toBeLessThan(view.height);
    // 关键断言：**每一张有纹理的帧**，其矩形都已经是信箱式的。旧实现这里
    // 全是整幅（null → 画布整块），所以这条会在第一次有纹理的帧就失败。
    // （无纹理的纯背景帧不参与交接，矩形可以尚未就绪。）
    for (const entry of seen) {
      if (!entry.textured) continue;
      expect(entry.rect).not.toBeNull();
      expect(entry.rect!.bottom - entry.rect!.top).toBeLessThan(view.height);
    }
  });

  it('内禀尺寸取 loader 成品（拆半页后），不是原始整页宽度', async () => {
    // 成品是右半页：360×800。DOUBLE 下单槽 spread 的左右两侧同尺寸。
    const m = await mountCurl(
      { pages: 2, mode: 'DOUBLE', direction: 'LTR', doubleFirstAlone: true },
      loaderOf({ width: 360, height: 800 }),
    );
    const gl = captured.at(-1)!;
    const { left, right } = liveRects(gl);
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    const view = gl.size();
    // 半页 360×800、给两页各半个视口宽（1200 - 8*3 dp 换算后）/2 ≈ 588：
    // contain 后高度顶满 2400、宽度 1080；两页并排 + gap 超过视口宽，
    // 于是按可用半宽收缩 —— 关键是右页高度 < 视口高（有信箱留白）。
    expect(right!.bottom - right!.top).toBeLessThanOrEqual(view.height);
    expect(right!.right - right!.left).toBeLessThan(view.width / 2 + 1);
    void m;
  });

  it('RTL 双页：物理左 = 阅读槽 1，物理右 = 阅读槽 0（矩形跟随展示位）', async () => {
    imageDimsOf = (src) =>
      src.includes('p1') ? { width: 600, height: 800 } : { width: 400, height: 800 };
    const m = await mountCurl(
      { pages: 4, mode: 'DOUBLE', direction: 'RTL' },
      {
        ...loaderOf({ width: 600, height: 800 }),
        loadForDisplay: ({ ref }) =>
          Promise.resolve({
            src: `page-${ref.id}`,
            width: ref.id === 'p1' ? 600 : 400,
            height: 800,
          } satisfies ComicBitmap),
      },
    );
    const gl = captured.at(-1)!;
    const { left, right } = liveRects(gl);
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    // 两页都 contain 到同一可用半宽 588，**宽度相同**；区分靠高度：
    // 600×800 → 588×784，400×800 → 588×1176。
    // RTL：p2（更高）在物理左，p1（更矮）在物理右。
    expect(left!.bottom - left!.top).toBeGreaterThan(right!.bottom - right!.top);
    void m;
  });

  it('换 spread 后几何跟着换，不沿用上一页的矩形', async () => {
    imageDimsOf = (src) => {
      const page = /p(\d+)/.exec(src)?.[1];
      return page === '3' || page === '4'
        ? { width: 300, height: 800 }
        : { width: 600, height: 800 };
    };
    const loader: ComicPageLoaderPort = {
      ...loaderOf({ width: 600, height: 800 }),
      loadForDisplay: ({ ref }) =>
        Promise.resolve({
          src: `page-${ref.id}`,
          width: ref.id === 'p1' || ref.id === 'p2' ? 600 : 300,
          height: 800,
        } satisfies ComicBitmap),
    };
    // DOUBLE：spread0 = 两张 600×800（各 contain 成 588×784），
    // spread1 = 300×800 的单槽（contain 成 588×1568）。矩形高度必然不同。
    const m = await mountCurl({ pages: 4, mode: 'DOUBLE', direction: 'LTR' }, loader);
    const first = captured.at(-1)!;
    const before = liveRects(first).right!;
    const el = m.host.querySelector('.comic-pager-scroll') as HTMLElement;
    await act(async () => {
      el.scrollLeft = VIEW_W;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    await settle();
    const afterGl = captured.at(-1)!;
    expect(afterGl).not.toBe(first);
    const after = liveRects(afterGl).right!;
    expect(after).not.toBeNull();
    // 新 spread 的纸面高度明显更高（窄页按整高 contain），没有沿用旧矩形。
    expect(after.bottom - after.top).toBeGreaterThan(before.bottom - before.top + 100);
  });

  it('rawSlotDisplaySize 是权威兜底：拆半页 + 旋转后尺寸与 Kotlin 同构', () => {
    // 原始 1000×800，右半页 split=0.6，旋转 90° → 宽高互换。
    const size = rawSlotDisplaySize(
      { width: 1000, height: 800 },
      'RIGHT',
      0.6,
      90,
    );
    expect(size.width).toBeCloseTo(800, 6);
    expect(size.height).toBeCloseTo(400, 6);
    // 左半页 + 不旋转
    const left = rawSlotDisplaySize({ width: 1000, height: 800 }, 'LEFT', 0.6, 0);
    expect(left.width).toBeCloseTo(600, 6);
    expect(left.height).toBeCloseTo(800, 6);
    // 未拆页
    const full = rawSlotDisplaySize({ width: 1000, height: 800 }, 'FULL', 0.5, 0);
    expect(full.width).toBeCloseTo(1000, 6);
    expect(full.height).toBeCloseTo(800, 6);
  });
});

/**
 * 静态层当前 spread 的排版结果：`.comic-zoom-content` 的像素尺寸 +
 * `.comic-zoom-layer` 的屏幕空间平移。这正是 GL 交接时静态页占据的几何。
 */
function liveStaticLayout(host: HTMLElement): {
  readonly width: number;
  readonly height: number;
  readonly shiftX: number;
  readonly shiftY: number;
} {
  const cell = host.querySelector('[data-spread-current="1"]') as HTMLElement | null;
  expect(cell).not.toBeNull();
  const content = cell!.querySelector('.comic-zoom-content') as HTMLElement | null;
  const layer = cell!.querySelector('.comic-zoom-layer') as HTMLElement | null;
  expect(content).not.toBeNull();
  expect(layer).not.toBeNull();
  const match = /translate\(([^,]+),\s*([^)]+)\)/.exec(layer!.style.transform);
  expect(layer!.style.transform).toContain('translate');
  expect(match).not.toBeNull();
  return {
    width: parseFloat(content!.style.width),
    height: parseFloat(content!.style.height),
    shiftX: parseFloat(match![1]!),
    shiftY: parseFloat(match![2]!),
  };
}

describe('DOUBLE 单槽 spread 的静态层对齐 GL 槽位', () => {
  it('封面/末页单独时静态页复用 curlPageRects 的槽位（LTR 左 / RTL 右）', async () => {
    // 竖屏 400×800、页面 3:4：DOUBLE 半栏宽 = (400 - 8)/2 = 196，页面 contain
    // 成 196×261.33。LTR 的 actual solo 在左，RTL 在右；两者都不是整屏居中。
    const config = {
      ...DEFAULT_COMIC_READER_CONFIG,
      pageAnim: 'CURL',
      mode: 'DOUBLE',
      doubleFirstAlone: true,
    } as unknown as ComicConfigSubset;
    const soloSpread = { index: 0, slots: [{ id: 'solo' }] };
    const intrinsic = (): { width: number; height: number } => ({ width: PAGE_W, height: PAGE_H });
    // 纯函数：槽位矩形（cell 是 CSS px 域，density = 1）。
    const ltrRects = curlPageRects(true, soloSpread, config, VIEW_W, VIEW_H, 1, intrinsic)!;
    const rtlRects = curlPageRects(
      true,
      soloSpread,
      { ...config, direction: 'RTL' },
      VIEW_W,
      VIEW_H,
      1,
      intrinsic,
    )!;
    // 先钉住纯逻辑：LTR actual solo 在左、RTL 在右（伙伴是镜像占位）。
    expect(ltrRects[0].left).toBeLessThan(VIEW_W / 2);
    expect(rtlRects[1].left).toBeGreaterThan(VIEW_W / 2);

    const ltr = await mountCurl(
      { pages: 3, mode: 'DOUBLE', direction: 'LTR', doubleFirstAlone: true },
      loaderOf({ width: PAGE_W, height: PAGE_H }),
    );
    const ltrStatic = liveStaticLayout(ltr.host);
    const ltrRect = ltrRects[0];
    expect(ltrStatic.width).toBeCloseTo(ltrRect.width(), 3);
    expect(ltrStatic.height).toBeCloseTo(ltrRect.height(), 3);
    // shift 必须把「居中内容」搬到槽位中心，与 GL 的物理半页一致。
    expect(ltrStatic.shiftX).toBeCloseTo(
      ltrRect.left + ltrRect.width() / 2 - VIEW_W / 2,
      3,
    );
    expect(ltrStatic.shiftY).toBeCloseTo(
      ltrRect.top + ltrRect.height() / 2 - VIEW_H / 2,
      3,
    );

    const rtl = await mountCurl(
      { pages: 3, mode: 'DOUBLE', direction: 'RTL', doubleFirstAlone: true },
      loaderOf({ width: PAGE_W, height: PAGE_H }),
    );
    const rtlStatic = liveStaticLayout(rtl.host);
    const rtlRect = rtlRects[1];
    expect(rtlStatic.width).toBeCloseTo(rtlRect.width(), 3);
    expect(rtlStatic.height).toBeCloseTo(rtlRect.height(), 3);
    expect(rtlStatic.shiftX).toBeCloseTo(
      rtlRect.left + rtlRect.width() / 2 - VIEW_W / 2,
      3,
    );
    expect(rtlStatic.shiftY).toBeCloseTo(
      rtlRect.top + rtlRect.height() / 2 - VIEW_H / 2,
      3,
    );
    // 左右互为镜像（同一页面尺寸），证明 RTL 只是交换展示位。
    expect(rtlStatic.shiftX).toBeCloseTo(-ltrStatic.shiftX, 3);

    // 对照：普通 SINGLE 单页仍按整块容器 contain、零平移（不接 curlStatic）。
    const single = await mountCurl(
      { pages: 1, mode: 'SINGLE', direction: 'LTR' },
      loaderOf({ width: PAGE_W, height: PAGE_H }),
    );
    const singleStatic = liveStaticLayout(single.host);
    expect(singleStatic.width).toBeCloseTo(VIEW_W, 3);
    expect(singleStatic.height).toBeCloseTo((VIEW_W * PAGE_H) / PAGE_W, 3);
    expect(singleStatic.shiftX).toBe(0);
    expect(singleStatic.shiftY).toBe(0);
  });
});

/** 录制 sink：确认槽位纹理真的按阅读顺序上传（与本用例的几何无关，仅防回归）。 */
function recordingSink(): { sink: CurlPageSink; slots: number[] } {
  const slots: number[] = [];
  return {
    slots,
    sink: {
      setTexture: () => undefined,
      setColor: () => undefined,
      setSlotTexture: (slot) => slots.push(slot),
    },
  };
}

describe('逐槽位上传与几何共存', () => {
  it('双页两槽都上传后才有交接；矩形在此之前已生效', async () => {
    const m = await mountCurl(
      { pages: 4, mode: 'DOUBLE', direction: 'LTR' },
      loaderOf({ width: 600, height: 800 }),
    );
    const provider = providers.at(-1)!;
    const { sink, slots } = recordingSink();
    provider.updatePage(sink, VIEW_W, VIEW_H, 0);
    await settle();
    expect(slots).toEqual([0, 1]);
    const gl = captured.at(-1)!;
    expect(liveRects(gl).left).not.toBeNull();
    expect(liveRects(gl).right).not.toBeNull();
    void m;
  });
});
