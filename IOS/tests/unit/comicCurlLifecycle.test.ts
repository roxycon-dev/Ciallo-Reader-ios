/**
 * comicCurlLifecycle.test.ts — `WebCurlGl` 的 **static ↔ GL 交接**最小 seam。
 *
 * 权威（Android 92b7f922 / 1.6.12 `ComicHarismCurl.kt` + `CurlView`/`CurlRenderer`）：
 *   · `CurlView.setRightToLeft` 在镜像前显式 `onCurlAborted()`；
 *   · 真实拖拽确认后 `setPageMeshesVisible(true)` → `beginCurlSession()`（onCurlBegin）；
 *   · `finishAnimation` / `finishCurlSession` 是唯一落定提交点（onCurlEnd）；
 *   · `onDrawFrameFinished` 每帧递增 `glFrameEpoch`，Compose 等它前进才撤静态层；
 *   · `CurlRenderer.setPageMeshesVisible(false)` 跳过页面网格，只画背景。
 *
 * 本文件钉住 Web 侧可诚实兑现的部分，并明确**不**钉像素/present：
 *   · 裸 DOWN / 未确认位移不触发 onCurlBegin，也不伪造 onCurlEnd；
 *   · CANCEL 走 onCurlAborted（不是落定），方向在卷页中切换同样中止；
 *   · `frameEpoch` 每次真实 `drawElements` 提交后 +1；
 *   · `texturedFrameEpoch` **只**在页面网格可见且绑定真实页纹理时前进 ——
 *     纯色纸面/背景-only 帧不推进（不伪造「有纹理的帧已就绪」）；
 *   · 隐藏页面网格后背景仍绘制，页纹理与索引保持不变（前后翻页/双槽不受影响）。
 *
 * jsdom 无 WebGL2：只桩上下文并记录 `drawElements` 次数/绑定纹理，不做像素比较。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ACTION_CANCEL,
  ACTION_DOWN,
  ACTION_MOVE,
  ACTION_UP,
  CURL_SIDE_FRONT,
  SHOW_TWO_PAGES,
  type CurlFrameInfo,
} from '@core/comic/comicHarismCurl';
import type { PixImage } from '@core/comic/comicPixOps';
import { RectF } from '@core/comic/comicPortTypes';
import { WebCurlGl } from '@platform/web/webCurlGl';

interface FakeTexture {
  readonly id: number;
}

function makeFakeGl(): {
  gl: WebGL2RenderingContext;
  draws: () => number;
  resetDraws: () => void;
} {
  let nextTextureId = 0;
  let bound: FakeTexture | null = null;
  let draws = 0;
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
      // 记录绑定：-1 表示没有纹理（纯色纸面）也照样算一次绘制提交。
      draws += 1;
      void bound;
    },
  } as unknown as WebGL2RenderingContext;
  return {
    gl,
    draws: () => draws,
    resetDraws: () => {
      draws = 0;
    },
  };
}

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

interface Recorded {
  begins: number[];
  ends: Array<[number, number]>;
  aborted: number[];
  frames: CurlFrameInfo[];
}

/** 挂一个双页 LTR 画布：页面矩形 + 单槽真实纹理 + 生命周期记录。 */
function mount(textured = true): { gl: WebCurlGl; seen: Recorded } {
  const canvas = document.createElement('canvas');
  const gl = new WebCurlGl({ canvas });
  gl.setRightToLeft(false);
  gl.setViewMode(SHOW_TWO_PAGES);
  gl.setSpreadStep(2);
  gl.setPageRect(new RectF(0, 0, 50, 100), new RectF(50, 0, 100, 100));
  gl.setPageProvider({
    getPageCount: () => 4,
    updatePage: (page) => {
      if (textured) page.setSlotTexture?.(0, pix(0xffff0000), CURL_SIDE_FRONT);
      else page.setColor(0xfffafaf7, 'BOTH');
    },
  });
  gl.setCurrentIndex(1);
  const seen: Recorded = { begins: [], ends: [], aborted: [], frames: [] };
  gl.setCurlLifecycleObserver({
    onCurlBegin: (session) => seen.begins.push(session),
    onCurlEnd: (session, index) => seen.ends.push([session, index]),
    onCurlAborted: (session) => seen.aborted.push(session),
    onFrame: (frame) => seen.frames.push(frame),
  });
  fake.resetDraws();
  return { gl, seen };
}

function touch(gl: WebCurlGl, action: number, x: number, y = 50): void {
  gl.onTouch({ action, x, y, pointerCount: 1, downTime: 1, eventTime: 2 });
}

describe('WebCurlGl static ↔ GL 交接 seam', () => {
  it('裸 DOWN / 原地 tap 不伪造卷页会话或落定', () => {
    const { gl, seen } = mount();
    touch(gl, ACTION_DOWN, 80);
    touch(gl, ACTION_UP, 80);
    expect(seen.begins).toEqual([]);
    expect(seen.ends).toEqual([]);
    expect(gl.isCurlActive()).toBe(false);
    gl.dispose();
  });

  it('首次确认位移才 onCurlBegin；UP 是唯一落定提交点且只触发一次', () => {
    const { gl, seen } = mount();
    touch(gl, ACTION_DOWN, 80);
    touch(gl, ACTION_MOVE, 60);
    expect(seen.begins).toEqual([1]);
    expect(gl.isCurlActive()).toBe(true);
    touch(gl, ACTION_MOVE, 40);
    expect(seen.begins).toEqual([1]);
    touch(gl, ACTION_UP, 40);
    expect(seen.ends).toEqual([[1, 1]]);
    expect(seen.aborted).toEqual([]);
    // 后续 UP 不再重复提交
    touch(gl, ACTION_UP, 40);
    expect(seen.ends).toHaveLength(1);
    gl.dispose();
  });

  it('CANCEL 走 onCurlAborted（不是落定），页码与纹理保留', () => {
    const { gl, seen } = mount();
    touch(gl, ACTION_DOWN, 80);
    touch(gl, ACTION_MOVE, 60);
    touch(gl, ACTION_CANCEL, 60);
    expect(seen.aborted).toEqual([1]);
    expect(seen.ends).toEqual([]);
    expect(gl.isCurlActive()).toBe(false);
    expect(gl.currentIndex()).toBe(1);
    expect(gl.isPageTextured(1)).toBe(true);
    // 取消后背景/页面仍可重新绘制（不会卡在卷曲态）
    fake.resetDraws();
    gl.setCurrentIndex(1);
    expect(fake.draws()).toBeGreaterThan(0);
    gl.dispose();
  });

  it('卷页中切换方向 = 中止（Android setRightToLeft → onCurlAborted）', () => {
    const { gl, seen } = mount();
    touch(gl, ACTION_DOWN, 80);
    touch(gl, ACTION_MOVE, 60);
    gl.setRightToLeft(true);
    expect(seen.aborted).toEqual([1]);
    expect(seen.ends).toEqual([]);
    expect(gl.isCurlActive()).toBe(false);
    gl.dispose();
  });

  it('frameEpoch 每次提交绘制后前进；隐藏页面网格时只画背景', () => {
    const { gl, seen } = mount();
    const before = gl.frameEpoch();
    expect(before).toBeGreaterThan(0);
    expect(seen.frames.length).toBe(0); // 观察者在 setCurrentIndex 之后才挂

    fake.resetDraws();
    gl.setPageMeshesVisible(false);
    expect(gl.isPageMeshesVisible()).toBe(false);
    // 无背景位图 + 网格隐藏 = 0 次 drawElements，但帧纪元仍前进（背景 pass 提交）
    expect(fake.draws()).toBe(0);
    expect(gl.frameEpoch()).toBe(before + 1);
    const hiddenFrame = seen.frames.at(-1)!;
    expect(hiddenFrame.textured).toBe(false);
    expect(hiddenFrame.session).toBe(0);

    fake.resetDraws();
    gl.setPageMeshesVisible(true);
    expect(fake.draws()).toBeGreaterThan(0);
    expect(seen.frames.at(-1)!.textured).toBe(true);
    gl.dispose();
  });

  it('纯色纸面帧不推进 texturedFrameEpoch（不伪造纹理就绪）', () => {
    const { gl, seen } = mount(false);
    expect(gl.isPageTextured(1)).toBe(false);
    gl.setPageMeshesVisible(true);
    // 页面网格画了，但只绑定 null 纹理 + 纯色
    expect(fake.draws()).toBeGreaterThan(0);
    expect(seen.frames.at(-1)!.textured).toBe(false);
    expect(gl.texturedFrameEpoch()).toBe(0);
    expect(gl.frameEpoch()).toBeGreaterThan(0);
    gl.dispose();
  });

  it('双槽模式单槽有纹理即算 textured；两槽都空则不算', () => {
    const canvas = document.createElement('canvas');
    const gl = new WebCurlGl({ canvas });
    gl.setViewMode(SHOW_TWO_PAGES);
    gl.setPageRect(new RectF(0, 0, 50, 100), new RectF(50, 0, 100, 100));
    // 先空：只有颜色，两槽 null
    gl.setPageProvider({
      getPageCount: () => 2,
      updatePage: (page) => page.setColor(0xfffafaf7, 'BOTH'),
    });
    gl.setCurrentIndex(0);
    expect(gl.isPageTextured(0)).toBe(false);
    expect(gl.texturedFrameEpoch()).toBe(0);
    // 换 provider 补 slot0 → 单槽 spread 也应被视为有真实纹理
    gl.setPageProvider({
      getPageCount: () => 2,
      updatePage: (page) => page.setSlotTexture?.(0, pix(0xffff0000), CURL_SIDE_FRONT),
    });
    gl.setCurrentIndex(1);
    expect(gl.isPageTextured(1)).toBe(true);
    expect(gl.texturedFrameEpoch()).toBeGreaterThan(0);
    gl.dispose();
  });
});
