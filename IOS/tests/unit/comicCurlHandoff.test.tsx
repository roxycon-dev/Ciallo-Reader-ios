/**
 * comicCurlHandoff.test.tsx — CURL 档的 static ↔ GL 交接与「父级 pager 指针流 → 引擎」实路。
 *
 * 被测行为（都在真实挂载的 `ComicReaderPage` + 真实 `WebCurlGl` 上，WebGL2 用桩上下文）：
 *   ① IDLE 时画布不显示（无 `data-curl-live`），静态页拥有像素；
 *   ② 真实单指横向拖动经 `.comic-pager-host` 的指针流到达引擎，当前会话提交了
 *      有真实纹理的帧后才显示画布；
 *   ③ 抬手落定 / 取消 / 双指都会交回静态页，且**不**提交页码（页码仍归原生 pager）；
 *   ④ 点按（无位移）与纵向拖动完全不进引擎；
 *   ⑤ 非 CURL 档不存在画布也没有转发。
 */
import { readFileSync } from 'node:fs';
import { URL as FileURL } from 'node:url';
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
import { RectF } from '@core/comic/comicPortTypes';
import type { CurlPageProvider } from '@core/comic/comicHarismCurl';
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

function loader(): ComicPageLoaderPort {
  const bitmap: ComicBitmap = { src: 'page-p1', width: 1, height: 1 };
  return {
    peekProcessed: () => null,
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

interface FakeTexture {
  readonly id: number;
}

function makeFakeGl(): { gl: WebGL2RenderingContext; drawn: number[] } {
  let nextTextureId = 0;
  let bound: FakeTexture | null = null;
  const drawn: number[] = [];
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
    texImage2D: noop,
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
  return { gl, drawn };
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

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 1;
  naturalHeight = 1;

  set src(_value: string) {
    setTimeout(() => {
      this.onload?.();
    }, 0);
  }
}

let fake: ReturnType<typeof makeFakeGl>;
let captured: WebCurlGl[];

function installHarness(): void {
  fake = makeFakeGl();
  captured = [];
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
    get: () => VIEW_W,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => VIEW_H,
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

async function mount(
  patch: Partial<ComicReaderConfig>,
  pages = 4,
): Promise<{ root: Root; host: HTMLDivElement }> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <ComicReaderPage
        pages={localPages(pages)}
        bookKey={null}
        loader={loader()}
        store={storeWithConfig(patch)}
      />,
    );
  });
  const handle = { root, host };
  mounted.push(handle);
  await settle();
  return handle;
}

function pagerHost(host: HTMLElement): HTMLElement {
  const el = host.querySelector('.comic-pager-host');
  expect(el).not.toBeNull();
  return el as HTMLElement;
}

function canvas(host: HTMLElement): HTMLElement {
  const el = host.querySelector('.comic-curl-surface');
  expect(el).not.toBeNull();
  return el as HTMLElement;
}

function pointer(
  type: string,
  x: number,
  y: number,
  options: { id?: number; primary?: boolean } = {},
): PointerEvent {
  const id = options.id ?? 1;
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: options.primary ?? id === 1 });
  return event as unknown as PointerEvent;
}

function lastGl(): WebCurlGl {
  expect(captured.length).toBeGreaterThan(0);
  return captured[captured.length - 1]!;
}

describe('CURL 交接：IDLE 静态页 / 会话内有纹理帧才显示画布', () => {
  it('挂载后画布存在但不显示，且 GL 页面网格默认隐藏', async () => {
    const m = await mount({ pageAnim: 'CURL', mode: 'SINGLE', direction: 'LTR' });
    expect(canvas(m.host).getAttribute('data-curl-live')).toBeNull();
    expect(canvas(m.host).getAttribute('aria-hidden')).not.toBeNull();
    expect(lastGl().isPageMeshesVisible?.()).toBe(false);
  });

  it('层序：活动画布显式高于 pager 静态页，但仍低于 chrome 层', async () => {
    const m = await mount({ pageAnim: 'CURL', mode: 'SINGLE', direction: 'LTR' });
    const canvasEl = canvas(m.host);
    const scrollEl = m.host.querySelector('.comic-pager-scroll') as HTMLElement;
    // 画布在 DOM 中先于滚动容器 —— 没有显式 z-index 时树序会让静态页盖住它。
    expect(canvasEl.compareDocumentPosition(scrollEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const css = readFileSync(new FileURL('../../src/styles/comic.css', import.meta.url), 'utf8');
    const rule = (selector: string): string =>
      new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    const canvasRule = rule('.comic-curl-surface');
    const zIndex = Number(/z-index:\s*(-?\d+)/.exec(canvasRule)?.[1]);
    expect(zIndex).toBe(1);
    // 空闲态仍隐藏、仍不接指针。
    expect(canvasRule).toMatch(/visibility:\s*hidden;/);
    expect(canvasRule).toMatch(/pointer-events:\s*none;/);
    // `.comic-pager-scroll` 的 isolation 只影响其子树，不改变兄弟画布与它的层序。
    expect(rule('.comic-pager-scroll')).toMatch(/isolation:\s*isolate;/);

    // chrome（含设置面板）是 fixed z-index 20 的独立层，画布必须留在它下面。
    const chromeCss = readFileSync(new FileURL('../../src/styles/comicChrome.css', import.meta.url), 'utf8');
    const chromeZ = Number(/\.comic-chrome\s*\{[^}]*z-index:\s*(-?\d+)/.exec(chromeCss)?.[1]);
    expect(chromeZ).toBeGreaterThan(zIndex);
  });

  it('单指横向拖动：引擎开会话并提交有纹理帧后显示；抬手落定即交回且不提交页码', async () => {
    const m = await mount({ pageAnim: 'CURL', mode: 'SINGLE', direction: 'LTR' });
    const hostEl = pagerHost(m.host);
    const gl = lastGl();
    expect(gl.isCurlActive()).toBe(false);

    const down = pointer('pointerdown', 300, 400);
    const move = pointer('pointermove', 240, 402);
    const up = pointer('pointerup', 240, 402);
    await act(async () => {
      hostEl.dispatchEvent(down);
      hostEl.dispatchEvent(move);
    });
    // 未拦截原生事件（滚动 / 缩放 / 点按的既有所有权不变）
    expect(down.defaultPrevented).toBe(false);
    expect(move.defaultPrevented).toBe(false);
    // 引擎确实开始了会话，并且有真实纹理的当前会话帧已把覆盖层显示出来。
    expect(gl.isCurlActive()).toBe(true);
    expect(canvas(m.host).getAttribute('data-curl-live')).toBe('1');

    await act(async () => {
      hostEl.dispatchEvent(up);
    });
    // 落定 = 交回静态页；页码仍由原生 pager 提交（此处 spread 未变）。
    expect(gl.isCurlActive()).toBe(false);
    expect(canvas(m.host).getAttribute('data-curl-live')).toBeNull();
    expect(
      m.host.querySelector('.comic-spread-cell[data-spread-current="1"]')?.getAttribute('data-spread-index'),
    ).toBe('0');
  });

  it('取消走 abort（不是落定）：覆盖层撤回，页码与纹理保留', async () => {
    const m = await mount({ pageAnim: 'CURL', mode: 'SINGLE', direction: 'LTR' });
    const hostEl = pagerHost(m.host);
    const gl = lastGl();

    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 300, 400));
      hostEl.dispatchEvent(pointer('pointermove', 240, 400));
    });
    expect(canvas(m.host).getAttribute('data-curl-live')).toBe('1');

    await act(async () => {
      hostEl.dispatchEvent(pointer('pointercancel', 240, 400));
    });
    expect(gl.isCurlActive()).toBe(false);
    expect(gl.currentIndex()).toBe(0);
    expect(gl.isPageTextured(0)).toBe(true);
    expect(canvas(m.host).getAttribute('data-curl-live')).toBeNull();
  });

  it('点按（无位移）与纵向拖动都不进引擎，覆盖层保持隐藏', async () => {
    const m = await mount({ pageAnim: 'CURL', mode: 'SINGLE', direction: 'LTR' });
    const hostEl = pagerHost(m.host);
    const gl = lastGl();

    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 200, 400));
      hostEl.dispatchEvent(pointer('pointerup', 200, 400));
    });
    expect(gl.isCurlActive()).toBe(false);

    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 200, 400, { id: 3 }));
      hostEl.dispatchEvent(pointer('pointermove', 202, 330, { id: 3 }));
      hostEl.dispatchEvent(pointer('pointerup', 202, 330, { id: 3 }));
    });
    expect(gl.isCurlActive()).toBe(false);
    expect(canvas(m.host).getAttribute('data-curl-live')).toBeNull();
  });

  it('双指：第二根指针把已开始的会话按 CANCEL 中止（不是落定）', async () => {
    const m = await mount({ pageAnim: 'CURL', mode: 'SINGLE', direction: 'LTR' });
    const hostEl = pagerHost(m.host);
    const gl = lastGl();

    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 300, 400, { id: 1 }));
      hostEl.dispatchEvent(pointer('pointermove', 240, 400, { id: 1 }));
    });
    expect(gl.isCurlActive()).toBe(true);

    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 150, 450, { id: 2, primary: false }));
    });
    expect(gl.isCurlActive()).toBe(false);
    expect(canvas(m.host).getAttribute('data-curl-live')).toBeNull();
  });

  it('非 CURL 档：没有画布，指针流也不进任何卷页引擎', async () => {
    const m = await mount({ pageAnim: 'SLIDE', mode: 'SINGLE', direction: 'LTR' });
    expect(m.host.querySelector('.comic-curl-surface')).toBeNull();
    expect(captured).toHaveLength(0);
    const hostEl = pagerHost(m.host);
    await act(async () => {
      hostEl.dispatchEvent(pointer('pointerdown', 300, 400));
      hostEl.dispatchEvent(pointer('pointermove', 200, 400));
      hostEl.dispatchEvent(pointer('pointerup', 200, 400));
    });
    expect(captured).toHaveLength(0);
  });
});
