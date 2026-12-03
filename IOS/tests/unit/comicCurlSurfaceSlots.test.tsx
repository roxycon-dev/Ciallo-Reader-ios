/**
 * comicCurlSurfaceSlots.test.tsx — `ComicCurlSurface` 的**逐槽位纹理**生产接线。
 *
 * 背景：`WebCurlGl.setSlotTexture` 是低层 seam（由 `comicCurlSlotTexture.test.ts`
 * 单独钉住）。本文件只钉上层适配器与真实 GL 的组合：真实挂载 `ComicReaderPage`
 * （CURL 档）、真实 `WebCurlGl`（WebGL2 / 2D canvas 用桩上下文），验证
 *   ① `getPageCount()` = **逻辑 spread 数**（不是原始页数）；
 *   ② 双槽 spread 按阅读顺序交 slot0 / slot1 两张真实位图，RTL 不自行反序；
 *   ③ DOUBLE 下单槽（封面）spread 仍走逐槽位：只写 slot0，邻槽留空；
 *   ④ 原始页前进 2 只推进 1 个逻辑 spread，没有跳过的 logical spread；
 *   ⑤ 真实 `redraw` 的纹理绑定：LTR 左=槽 0 / 右=槽 1，RTL 反之；封面单独
 *      时另一半绑 null（纸面），config SINGLE 才回落到旧的单纹理路径。
 *
 * 全部断言只读实际调用序列与真实 GL 的纹理绑定，不做像素比较。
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
import { CURL_SIDE_FRONT } from '@core/comic/comicHarismCurl';
import type { CurlPageProvider, CurlPageSink } from '@core/comic/comicHarismCurl';
import { RectF } from '@core/comic/comicPortTypes';
import { WebCurlGl } from '@platform/web/webCurlGl';

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: vi.fn(() => null),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

const VIEW_W = 400;
const VIEW_H = 800;

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    id: `p${String(i + 1)}`,
    path: PIXEL,
  }));
}

/** 位图宽度 = 页号（`page-p<n>`），这样 GL 纹理尺寸可反查画的是哪一槽。 */
function recordingLoader(): { loader: ComicPageLoaderPort; requested: string[] } {
  const requested: string[] = [];
  const loader: ComicPageLoaderPort = {
    peekProcessed: () => null,
    peekReadingPreview: () => null,
    loadForDisplay: ({ ref }) => {
      requested.push(ref.id);
      const page = Number(ref.id.slice(1));
      return Promise.resolve({ src: `page-${ref.id}`, width: page, height: page } satisfies ComicBitmap);
    },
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
  return { loader, requested };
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

/* ── WebGL2 / canvas / Image 桩：只让真实 WebCurlGl 跑通并记录纹理绑定 ── */

interface FakeTexture {
  readonly id: number;
}

interface FakeGl {
  readonly gl: WebGL2RenderingContext;
  /** 每次 `drawElements` 时绑定的纹理 id。 */
  readonly drawn: number[];
  /** 纹理 id → 上传时的源宽（= 页号）。 */
  readonly widths: Map<number, number>;
  reset(): void;
}

function makeFakeGl(): FakeGl {
  let nextTextureId = 0;
  let bound: FakeTexture | null = null;
  const drawn: number[] = [];
  const widths = new Map<number, number>();
  const noop = (): void => undefined;
  const gl = {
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
      const source = args[5] as { width?: number } | undefined;
      if (bound !== null && typeof source?.width === 'number') {
        widths.set(bound.id, source.width);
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
    drawElements: () => {
      drawn.push(bound === null ? -1 : bound.id);
    },
  } as unknown as WebGL2RenderingContext;
  return {
    gl,
    drawn,
    widths,
    reset: () => {
      drawn.length = 0;
    },
  };
}

const realGetContext = HTMLCanvasElement.prototype.getContext;
const realImageData = (globalThis as { ImageData?: unknown }).ImageData;
const realImage = (globalThis as { Image?: unknown }).Image;
const realSetPageProvider = WebCurlGl.prototype.setPageProvider;

class FakeImageData {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

/** `page-p<n>` → 立即可解码的图片桩，naturalWidth = n（即页号）。 */
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 1;
  naturalHeight = 1;

  set src(value: string) {
    const match = /page-p(\d+)/.exec(value);
    const page = match === null ? 1 : Number(match[1]);
    this.naturalWidth = page;
    this.naturalHeight = page;
    setTimeout(() => {
      this.onload?.();
    }, 0);
  }
}

let fake: FakeGl;
let captured: WebCurlGl[];
let providers: CurlPageProvider[];

/** 每次用例重装：真实 WebCurlGl + 桩上下文，并捕获 provider / 实例。 */
function installHarness(): void {
  fake = makeFakeGl();
  captured = [];
  providers = [];
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind === 'webgl2') return fake.gl;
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
  (globalThis as { Image?: unknown }).Image = FakeImage;

  vi.spyOn(WebCurlGl.prototype, 'setPageProvider').mockImplementation(function setPageProvider(
    this: WebCurlGl,
    provider: CurlPageProvider,
  ) {
    captured.push(this);
    providers.push(provider);
    // 生产适配器目前不推 pageRect；这里补一次只为让 `redraw` 真的画左右两半，
    // 属测试观察装置，不改生产行为。
    this.setPageRect(new RectF(0, 0, 50, 100), new RectF(50, 0, 100, 100));
    realSetPageProvider.call(this, provider);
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
  installHarness();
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
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

interface MountOptions {
  readonly pages: number;
  readonly mode: 'SINGLE' | 'DOUBLE';
  readonly direction: 'LTR' | 'RTL';
  readonly doubleFirstAlone?: boolean;
  readonly onPageChanged?: (rawPage: number, isFinished: boolean) => void;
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
        {...(options.onPageChanged === undefined ? {} : { onPageChanged: options.onPageChanged })}
      />,
    );
  });
  const handle = { root, host };
  mounted.push(handle);
  await settle();
  return handle;
}

async function scrollToSpread(host: HTMLElement, visual: number): Promise<void> {
  const el = host.querySelector('.comic-pager-scroll') as HTMLElement;
  await act(async () => {
    el.scrollLeft = visual * VIEW_W;
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  await settle();
}

interface SinkCall {
  readonly kind: 'slot' | 'single';
  readonly slot: 0 | 1 | null;
  readonly side: string;
  readonly width: number;
}

/** 记录 provider 交给 sink 的纹理写入；转发给真实 sink 不必要，故只记录。 */
function recordingSink(): { sink: CurlPageSink; calls: SinkCall[] } {
  const calls: SinkCall[] = [];
  const sink: CurlPageSink = {
    setTexture: (bitmap, side) => {
      calls.push({ kind: 'single', slot: null, side, width: bitmap.width });
    },
    setColor: () => undefined,
    setSlotTexture: (slot, bitmap, side) => {
      calls.push({ kind: 'slot', slot, side, width: bitmap.width });
    },
  };
  return { sink, calls };
}

describe('ComicCurlSurface 逐槽位 provider（CURL 实路）', () => {
  it('LTR 双页：逻辑 spread 数，且按阅读顺序交 slot0=p1 / slot1=p2', async () => {
    const { loader, requested } = recordingLoader();
    await mountCurl({ pages: 4, mode: 'DOUBLE', direction: 'LTR' }, loader);

    expect(providers).toHaveLength(1);
    const provider = providers[0]!;
    // ① 页数 = 逻辑 spread 数（4 原始页 → 2 个双页 spread），不是原始页数。
    expect(provider.getPageCount()).toBe(2);

    const { sink, calls } = recordingSink();
    provider.updatePage(sink, VIEW_W, VIEW_H, 0);
    await settle();
    // ② 槽号是阅读顺序，适配层不得 reverse；槽位模式只写正面的两张。
    expect(calls).toEqual([
      { kind: 'slot', slot: 0, side: CURL_SIDE_FRONT, width: 1 },
      { kind: 'slot', slot: 1, side: CURL_SIDE_FRONT, width: 2 },
    ]);
    expect(requested).toContain('p1');
    expect(requested).toContain('p2');
  });

  it('RTL 双页：槽位仍按阅读顺序交出（物理映射交给渲染器）', async () => {
    const { loader } = recordingLoader();
    await mountCurl({ pages: 4, mode: 'DOUBLE', direction: 'RTL' }, loader);

    const provider = providers[0]!;
    expect(provider.getPageCount()).toBe(2);
    const { sink, calls } = recordingSink();
    provider.updatePage(sink, VIEW_W, VIEW_H, 0);
    await settle();
    expect(calls).toEqual([
      { kind: 'slot', slot: 0, side: CURL_SIDE_FRONT, width: 1 },
      { kind: 'slot', slot: 1, side: CURL_SIDE_FRONT, width: 2 },
    ]);
  });

  it('DOUBLE 封面单独（LTR）：只写 slot0，真实 GL 左半一张照片、右半 null', async () => {
    const { loader } = recordingLoader();
    const m = await mountCurl(
      { pages: 3, mode: 'DOUBLE', direction: 'LTR', doubleFirstAlone: true },
      loader,
    );

    const provider = providers[0]!;
    const { sink, calls } = recordingSink();
    provider.updatePage(sink, VIEW_W, VIEW_H, 0);
    await settle();
    // spread0 = [p1]（封面单独）：DOUBLE 下仍走逐槽位，只写 slot0；邻槽留空。
    expect(calls).toEqual([{ kind: 'slot', slot: 0, side: CURL_SIDE_FRONT, width: 1 }]);

    const gl = captured[captured.length - 1]!;
    await settle();
    gl.setPageMeshesVisible(true);
    fake.reset();
    gl.setCurrentIndex(0);
    await settle();
    // 最后一次 redraw：左半正/背 = p1 纹理，右半正/背 = null（纸面）。
    const last = fake.drawn.slice(-4);
    expect(last).toHaveLength(4);
    expect(last[0]).toBe(last[1]);
    expect(last[2]).toBe(-1);
    expect(last[3]).toBe(-1);
    expect(fake.widths.get(last[0]!)).toBe(1);
    void m;
  });

  it('DOUBLE 封面单独（RTL）：只写 slot0，真实 GL 右半一张照片、左半 null', async () => {
    const { loader } = recordingLoader();
    const m = await mountCurl(
      { pages: 3, mode: 'DOUBLE', direction: 'RTL', doubleFirstAlone: true },
      loader,
    );

    const provider = providers[0]!;
    const { sink, calls } = recordingSink();
    provider.updatePage(sink, VIEW_W, VIEW_H, 0);
    await settle();
    expect(calls).toEqual([{ kind: 'slot', slot: 0, side: CURL_SIDE_FRONT, width: 1 }]);

    const gl = captured[captured.length - 1]!;
    await settle();
    gl.setPageMeshesVisible(true);
    fake.reset();
    gl.setCurrentIndex(0);
    await settle();
    // RTL：物理左 = 阅读槽 1（缺失 → null），物理右 = 阅读槽 0（p1）。
    const last = fake.drawn.slice(-4);
    expect(last).toHaveLength(4);
    expect(last[0]).toBe(-1);
    expect(last[1]).toBe(-1);
    expect(last[2]).toBe(last[3]);
    expect(fake.widths.get(last[2]!)).toBe(1);
    void m;
  });

  it('config SINGLE：仍走旧的 setTexture 单纹理路径', async () => {
    const { loader } = recordingLoader();
    const m = await mountCurl({ pages: 2, mode: 'SINGLE', direction: 'LTR' }, loader);

    const provider = providers[0]!;
    const { sink, calls } = recordingSink();
    provider.updatePage(sink, VIEW_W, VIEW_H, 0);
    await settle();
    // SINGLE：单张 p1 走旧路径，合成器只画一个 rect。
    expect(calls).toEqual([{ kind: 'single', slot: null, side: CURL_SIDE_FRONT, width: 1 }]);

    const gl = captured[captured.length - 1]!;
    await settle();
    gl.setPageMeshesVisible(true);
    fake.reset();
    gl.setCurrentIndex(0);
    await settle();
    const last = fake.drawn.slice(-2);
    expect(last).toHaveLength(2);
    expect(last[0]).toBe(last[1]);
    expect(fake.widths.get(last[0]!)).toBe(1);
    void m;
  });

  it('原始页前进 2 只推进 1 个逻辑 spread；真实 GL 画出两张不同纹理', async () => {
    const { loader } = recordingLoader();
    const onPageChanged = vi.fn();
    const m = await mountCurl(
      { pages: 4, mode: 'DOUBLE', direction: 'LTR', onPageChanged },
      loader,
    );

    expect(providers[0]!.getPageCount()).toBe(2);
    expect(captureLastRaw(onPageChanged)).toBe(0);

    // 滚过一个视觉槽 = 前进一个逻辑 spread = 原始页 +2（spread1 首页 rawIndex 2）。
    await scrollToSpread(m.host, 1);
    expect(captureLastRaw(onPageChanged)).toBe(2);

    // 真实 GL：新实例在 currentSpread=1 上，用真实 setCurrentIndex 重取纹理。
    const gl = captured[captured.length - 1]!;
    expect(gl.currentIndex()).toBe(1);
    await settle();
    gl.setPageMeshesVisible(true);
    fake.reset();
    gl.setCurrentIndex(1);
    await settle();

    // 最后一次 redraw：左右两半各画正/背两遍，LTR 左=槽0(p3) 右=槽1(p4)。
    const last = fake.drawn.slice(-4);
    expect(last).toHaveLength(4);
    const widths = last.map((id) => fake.widths.get(id));
    expect(widths).toEqual([3, 3, 4, 4]);
    expect(last[0]).toBe(last[1]);
    expect(last[2]).toBe(last[3]);
    expect(last[0]).not.toBe(last[2]);
  });

  it('RTL 真实 GL：物理左半画槽 1、右半画槽 0（沿用 curlPageRects 展示位）', async () => {
    const { loader } = recordingLoader();
    const m = await mountCurl({ pages: 4, mode: 'DOUBLE', direction: 'RTL' }, loader);

    // RTL 下 currentSpread 0 仍映射视觉槽 1；直接让真实 GL 重新取当前 spread 纹理。
    const gl = captured[captured.length - 1]!;
    await settle();
    gl.setPageMeshesVisible(true);
    fake.reset();
    gl.setCurrentIndex(0);
    await settle();

    const last = fake.drawn.slice(-4);
    expect(last).toHaveLength(4);
    const widths = last.map((id) => fake.widths.get(id));
    // RTL：物理左 = 阅读槽 1（p2），物理右 = 阅读槽 0（p1）。
    expect(widths).toEqual([2, 2, 1, 1]);
    void m;
  });
});

function captureLastRaw(spy: ReturnType<typeof vi.fn>): number | null {
  const call = spy.mock.calls.at(-1) as [number, boolean] | undefined;
  return call === undefined ? null : call[0];
}
