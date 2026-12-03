/**
 * comicCurlSlotTexture.test.ts — `WebCurlGl` 的**逐槽位纹理** seam。
 *
 * 背景（Android 92b7f922 / 1.6.12）：Kotlin 双页路径的 provider 每个 harism 页
 * 合成**一张** `flatUnits` 漫画页（`composeUnit`），左右两半天然是两张不同纹理。
 * Web 适配层按 spread 索引调 `updatePage`，一次拿两槽位；修复前 `WebCurlGl.redraw`
 * 对两个 rect 都取 `pageTextures.get(this.idx).front` ⇒ 左右两半画同一张。
 *
 * 本文件钉的是 seam 本身，不是像素等价：
 *   · `CurlPageSink.setSlotTexture(slot, bitmap, FRONT)` 按**阅读顺序**收两张位图；
 *   · LTR 物理左/右 = 阅读槽 0/1，RTL 物理左/右 = 阅读槽 1/0（与 `curlPageRects`
 *     同一条映射，沿用既有几何）；
 *   · provider 不调 `setSlotTexture` 时逐字节保持旧行为：`setTexture(FRONT)` 的
 *     单张纹理仍同时画在两半。
 *
 * jsdom 无 WebGL2 / 2D canvas：这里只桩 `getContext`，记录每次 `drawElements`
 * 前绑定的纹理，断言**绑定序列**（谁的纹理画在哪个半屏），不做任何像素比较。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CURL_SIDE_FRONT,
  SHOW_ONE_PAGE,
  SHOW_TWO_PAGES,
} from '@core/comic/comicHarismCurl';
import type { PixImage } from '@core/comic/comicPixOps';
import { RectF } from '@core/comic/comicPortTypes';
import { WebCurlGl } from '@platform/web/webCurlGl';

interface FakeTexture {
  readonly id: number;
}

/** 最小 WebGL2 桩：只为让 `WebCurlGl` 的构造/绘制路径跑通并记录纹理绑定。 */
function makeFakeGl(): {
  gl: WebGL2RenderingContext;
  /** 每次 `drawElements` 时当前绑定的纹理 id。 */
  drawn: number[];
  reset(): void;
} {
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
  return {
    gl,
    drawn,
    reset: () => {
      drawn.length = 0;
    },
  };
}

/** 纯色 `PixImage`（内容无关，只用来区分两张纹理）。 */
function pix(color: number): PixImage {
  return { width: 2, height: 2, data: new Uint32Array(4).fill(color) };
}

const realGetContext = HTMLCanvasElement.prototype.getContext;
const realImageData = (globalThis as { ImageData?: unknown }).ImageData;

class FakeImageData {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

let fake: ReturnType<typeof makeFakeGl>;

beforeAll(() => {
  fake = makeFakeGl();
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind === 'webgl2') return fake.gl;
    if (kind === '2d') return { putImageData: () => undefined };
    return null;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  (globalThis as { ImageData?: unknown }).ImageData = FakeImageData;
});

afterAll(() => {
  HTMLCanvasElement.prototype.getContext = realGetContext;
  (globalThis as { ImageData?: unknown }).ImageData = realImageData;
});

function mountDouble(rtl: boolean): WebCurlGl {
  const canvas = document.createElement('canvas');
  const gl = new WebCurlGl({ canvas });
  gl.setRightToLeft(rtl);
  gl.setViewMode(SHOW_TWO_PAGES);
  gl.setSpreadStep(2);
  gl.setCurrentIndex(0);
  gl.setPageRect(new RectF(0, 0, 50, 100), new RectF(50, 0, 100, 100));
  return gl;
}

/** via provider → `setSlotTexture` 两张阅读顺序槽位位图。 */
function feedSlots(
  gl: WebCurlGl,
  slot0: PixImage,
  slot1: PixImage | null,
): void {
  gl.setPageProvider({
    getPageCount: () => 2,
    updatePage: (page) => {
      page.setSlotTexture?.(0, slot0, CURL_SIDE_FRONT);
      if (slot1 !== null) page.setSlotTexture?.(1, slot1, CURL_SIDE_FRONT);
    },
  });
}

describe('WebCurlGl 逐槽位纹理 seam', () => {
  it('LTR 双页：物理左半画阅读槽 0、右半画阅读槽 1（不再两半同纹理）', () => {
    const gl = mountDouble(false);
    feedSlots(gl, pix(0xffff0000), pix(0xff0000ff));
    fake.reset();
    gl.setCurrentIndex(0);
    // 每半屏两遍（正面 + 背面）：前两遍左半、后两遍右半。
    expect(fake.drawn).toHaveLength(4);
    expect(fake.drawn[0]).toBe(fake.drawn[1]);
    expect(fake.drawn[2]).toBe(fake.drawn[3]);
    expect(fake.drawn[0]).not.toBe(fake.drawn[2]);
    gl.dispose();
  });

  it('RTL 双页：物理左半画阅读槽 1、右半画阅读槽 0（沿用 curlPageRects 的展示位）', () => {
    const gl = mountDouble(true);
    gl.setPageProvider({
      getPageCount: () => 2,
      updatePage: (page) => {
        page.setSlotTexture?.(0, pix(0xffff0000), CURL_SIDE_FRONT);
        page.setSlotTexture?.(1, pix(0xff0000ff), CURL_SIDE_FRONT);
      },
    });
    fake.reset();
    gl.setCurrentIndex(0);
    expect(fake.drawn).toHaveLength(4);
    const leftId = fake.drawn[0]!;
    const rightId = fake.drawn[2]!;
    expect(leftId).not.toBe(rightId);
    // RTL：物理左 = 阅读槽 1（后上传），物理右 = 阅读槽 0（先上传）。
    expect(leftId).toBeGreaterThan(rightId);
    gl.dispose();
  });

  it('未调 setSlotTexture：单纹理仍同时画两半（旧行为不变）', () => {
    const canvas = document.createElement('canvas');
    const gl = new WebCurlGl({ canvas });
    gl.setViewMode(SHOW_TWO_PAGES);
    gl.setSpreadStep(2);
    gl.setCurrentIndex(0);
    gl.setPageRect(new RectF(0, 0, 50, 100), new RectF(50, 0, 100, 100));
    gl.setPageProvider({
      getPageCount: () => 2,
      updatePage: (page) => {
        page.setTexture(pix(0xffff0000), CURL_SIDE_FRONT);
      },
    });
    fake.reset();
    gl.setCurrentIndex(0);
    expect(fake.drawn).toHaveLength(4);
    expect(new Set(fake.drawn).size).toBe(1);
    gl.dispose();
  });

  it('单页模式：仍只画一个 rect，取阅读槽 0', () => {
    const canvas = document.createElement('canvas');
    const gl = new WebCurlGl({ canvas });
    gl.setViewMode(SHOW_ONE_PAGE);
    gl.setCurrentIndex(0);
    gl.setPageRect(new RectF(0, 0, 50, 100), new RectF(50, 0, 100, 100));
    feedSlots(gl, pix(0xffff0000), pix(0xff0000ff));
    fake.reset();
    gl.setCurrentIndex(0);
    expect(fake.drawn).toHaveLength(2);
    gl.dispose();
  });
});
