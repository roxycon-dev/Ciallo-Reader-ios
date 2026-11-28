/**
 * `wenkuVolumeFlight.test.tsx` —— 整卷飞行覆盖层的**绘制**验收（真渲染 + 真时钟）。
 *
 * `tests/parity/volumeFlightWiring.test.ts` 只锁源码结构；`tests/unit/wenkuVolumeFlightBridge`
 * 只锁桥。这一份补上中间那层：组件在 jsdom 里真的挂起来、真的按帧推进，然后断言
 *
 *   1. 三个互操作可观察面：`data-volume-key` / `data-volume-direction` / `data-volume-cover`；
 *   2. `request.coverImage` 被**画出来**（`<image href>` + `preserveAspectRatio="none"`），
 *      且用的是 `planVolumeDraw` 给出的 `cover.bitmap.destination`（不是组件自己算的比例）；
 *   3. 书脊包裹用的是 `source` 竖带（嵌套 `<svg viewBox>`），不是把整幅封面压扁；
 *   4. `blob:` 来源被拒绝（书架持有的 blob 在让位时会被 revoke，归位再读就是空白）；
 *   5. 生命周期 effect **不会**因为每帧 `publish()` 重启 —— 重启的话 `arrived` 闭包会被
 *      重置，`onArrive` 就会触发两次，并且 `start` 每帧归零、动画永远走不到 `finished`。
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import { shelfPalette, wenkuColors } from '@core/wenku';
import { OPEN_MS, CLOSE_MS } from '@core/wenku/volumeRender';
import type { ShelfVolumeArt } from '@core/wenku/types';
import {
  coverImageSrc,
  VOLUME_ARRIVE_P,
  WenkuVolumeFlightOverlay,
} from '@ui/components/wenku/WenkuVolumeFlightOverlay';
import { wenkuVolumeFlightBridge } from '@ui/components/wenku/WenkuVolumeFlightBridge';
import { WenkuAccessibilityProvider } from '@ui/components/wenku/WenkuAccessibility';

/** 30×40 的假快照：只要 `src` 合法，SVG 里就是一条 `<image>`，解码与否由浏览器负责。 */
const SNAPSHOT = {
  src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAB4AAAAoCAYAAADl6P6RAAAAJ0lEQVR42u3NMQEAAAgDoC251a3gLwlg2bXNCQAAAAAAAAAAAAAA4G8GfAABx1kG9QAAAABJRU5ErkJggg==',
  width: 30,
  height: 40,
} as const;

const VIEW_W = 390;
const VIEW_H = 844;

/**
 * `ShelfVolumeRender.kt:325` `val t = (paint.thickness * pose.thicknessScale).coerceAtLeast(2f)`。
 * 交接点 `p = .78` 时 `thicknessScale = 0`，所以绘制用的书脊厚度正好是它的下限。
 */
const SPINE_THICKNESS_FLOOR_PX = 2;

function makeArt(overrides: Partial<ShelfVolumeArt> = {}): ShelfVolumeArt {
  return {
    id: 7,
    coverWidth: 128,
    body: 206,
    thickness: 12,
    topInset: 0,
    tint: 0xffd9c9ae,
    material: 1,
    cover: 7,
    number: '01',
    fileCode: 'WK-00007',
    runs: [],
    truncated: false,
    palette: shelfPalette(wenkuColors(false), 1),
    unit: 1,
    ...overrides,
  };
}

/* ── 可控时钟：`requestAnimationFrame` 由用例手动推进 ── */
let queue: FrameRequestCallback[] = [];
let now = 0;

/**
 * 推进一帧。
 *
 * 必须是 `await act(async …)`：`onArrive` 之后时钟在 `await` 上停一帧再续
 * （组件里 `void arrive().then(resume, resume)`），同步 `act` 不会 flush 微任务，
 * 续帧的 `requestAnimationFrame` 就永远排不进来 —— 那是测试写错，不是组件卡住。
 */
async function frame(): Promise<void> {
  const batch = queue;
  queue = [];
  now += 16;
  await act(async () => {
    for (const callback of batch) callback(now);
    await Promise.resolve();
  });
}

async function runFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    if (queue.length === 0) return;
    await frame();
  }
}

let roots: Array<{ root: Root; dom: HTMLElement }> = [];

function mount(node: ReactNode): HTMLElement {
  const dom = document.createElement('div');
  document.body.append(dom);
  const root = createRoot(dom);
  act(() => {
    root.render(<WenkuAccessibilityProvider>{node}</WenkuAccessibilityProvider>);
  });
  roots.push({ root, dom });
  return dom;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  roots = [];
  queue = [];
  now = 0;
  wenkuVolumeFlightBridge.cancel();
  /*
   * jsdom 没有排版引擎：覆盖层的 `onGloballyPositioned` 等价物（`getBoundingClientRect`）
   * 恒为 0×0，视口拿不到就永远不进绘制分支。这里钉成一个手机视口。
   */
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: VIEW_W,
    height: VIEW_H,
    right: VIEW_W,
    bottom: VIEW_H,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    queue.push(callback);
    return queue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', (): void => {
    queue = [];
  });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
  for (const { root, dom } of roots) {
    act(() => root.unmount());
    dom.remove();
  }
  roots = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  wenkuVolumeFlightBridge.cancel();
});

function beginFlight(onArrive?: () => void | Promise<void>): void {
  act(() => {
    const started = wenkuVolumeFlightBridge.begin({
      bookKey: '7',
      bookId: 7,
      art: makeArt(),
      restOx: 40,
      restOy: 300,
      coverImage: SNAPSHOT,
      ...(onArrive === undefined ? {} : { onArrive }),
    });
    expect(started).toBe(true);
  });
}

function svgOf(dom: HTMLElement): SVGSVGElement {
  const svg = dom.querySelector<SVGSVGElement>('svg[data-volume-key]');
  if (svg === null) throw new Error('volume flight svg not rendered');
  return svg;
}

describe('可观察面：方向与封面', () => {
  it('去程标 open，归位标 return，两者同一份快照', async () => {
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight();
    await frame();

    const svg = svgOf(dom);
    expect(svg.getAttribute('data-volume-key')).toBe('7');
    expect(svg.getAttribute('data-volume-direction')).toBe('open');
    expect(svg.getAttribute('data-volume-cover')).toBe(SNAPSHOT.src);
    expect(svg.dataset.volumeDirection).toBe('open');

    // 走完整趟（`OPEN_MS = 880`，每帧 16ms → 55 帧足够），收尾后归位。
    await runFrames(80);
    expect(wenkuVolumeFlightBridge.request).toBeNull();
    act(() => {
      expect(wenkuVolumeFlightBridge.reverse('7')).toBe(true);
    });
    await frame();

    const back = svgOf(dom);
    expect(back.getAttribute('data-volume-direction')).toBe('return');
    expect(back.getAttribute('data-volume-cover')).toBe(SNAPSHOT.src);
  });

  it('`blob:` 来源被拒绝：既不进 `data-volume-cover`，也不画 `<image>`', async () => {
    expect(coverImageSrc({ coverImage: { src: 'blob:https://x/1', width: 4, height: 4 } })).toBeNull();
    expect(coverImageSrc({ coverImage: { src: '  ', width: 4, height: 4 } })).toBeNull();
    expect(coverImageSrc({ coverImage: { src: SNAPSHOT.src, width: 4, height: 4 } })).toBe(SNAPSHOT.src);

    const dom = mount(<WenkuVolumeFlightOverlay />);
    act(() => {
      wenkuVolumeFlightBridge.begin({
        bookKey: '8',
        bookId: 8,
        art: makeArt(),
        restOx: 0,
        restOy: 0,
        coverImage: { src: 'blob:https://x/1', width: 30, height: 40 },
      });
    });
    await frame();

    const svg = svgOf(dom);
    expect(svg.hasAttribute('data-volume-cover')).toBe(false);
    // 没贴图 → 退回纸色封面（Kotlin `art.cover == null` 的兜底），仍然要画出这一卷。
    expect(svg.querySelectorAll('image').length).toBe(0);
  });

  it('没有 coverImage 时不合成属性（不伪造空快照）', async () => {
    const dom = mount(<WenkuVolumeFlightOverlay />);
    act(() => {
      wenkuVolumeFlightBridge.begin({
        bookKey: '9',
        bookId: 9,
        art: makeArt(),
        restOx: 0,
        restOy: 0,
      });
    });
    await frame();
    const svg = svgOf(dom);
    expect(svg.hasAttribute('data-volume-cover')).toBe(false);
    expect(svg.getAttribute('data-volume-direction')).toBe('open');
  });
});

/* ── 读回渲染出来的矩阵，自己合成，不借 core 再算一遍（否则是自证） ── */

type Mat = readonly [number, number, number, number, number, number];

/** 一个 `transform` 属性里的函数链 → 单个矩阵（SVG 语义：先写的在外层，左乘）。 */
function parseMatrix(value: string | null): Mat {
  if (value === null) throw new Error('missing transform');
  let matrix: Mat = [1, 0, 0, 1, 0, 0];
  const pattern = /(matrix|translate|scale|rotate)\(([^)]*)\)/g;
  let match = pattern.exec(value);
  while (match !== null) {
    const name = match[1];
    const args = (match[2] ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
    let step: Mat = [1, 0, 0, 1, 0, 0];
    if (name === 'matrix') {
      step = [args[0] ?? 1, args[1] ?? 0, args[2] ?? 0, args[3] ?? 1, args[4] ?? 0, args[5] ?? 0];
    } else if (name === 'translate') {
      step = [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0];
    } else if (name === 'scale') {
      step = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
    } else {
      const angle = ((args[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      step = [cos, sin, -sin, cos, 0, 0];
    }
    matrix = multiply(matrix, step);
    match = pattern.exec(value);
  }
  return matrix;
}

/** `a.multiply(b)`：先应用 b 再应用 a（SVG 的 `translate(…) scale(…)` 顺序）。 */
function multiply(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/** 顺着 `transform` 属性一路合成到最外层 `<svg>`。 */
function ctmOf(element: Element, stopAt: Element): Mat {
  let matrix: Mat = [1, 0, 0, 1, 0, 0];
  const chain: Element[] = [];
  for (let node: Element | null = element; node !== null && node !== stopAt; node = node.parentElement) {
    chain.push(node);
  }
  for (const node of chain.reverse()) {
    const transform = node.getAttribute('transform');
    if (transform !== null) matrix = multiply(matrix, parseMatrix(transform));
  }
  return matrix;
}

function applyPoint(matrix: Mat, x: number, y: number): { x: number; y: number } {
  return { x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] };
}

/** 封面面 4 个角在根坐标系里的包围盒（= 屏幕上那块矩形的四角）。 */
function coverFaceBounds(dom: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const svg = svgOf(dom);
  const image = svg.querySelector('image.wenku-volume-flight__cover-image');
  if (image === null) throw new Error('cover face not rendered');
  const ctm = ctmOf(image, svg);
  const x = Number(image.getAttribute('x'));
  const y = Number(image.getAttribute('y'));
  const width = Number(image.getAttribute('width'));
  const height = Number(image.getAttribute('height'));
  const corners = [
    applyPoint(ctm, x, y),
    applyPoint(ctm, x + width, y),
    applyPoint(ctm, x + width, y + height),
    applyPoint(ctm, x, y + height),
  ];
  return {
    left: Math.min(...corners.map((point) => point.x)),
    top: Math.min(...corners.map((point) => point.y)),
    right: Math.max(...corners.map((point) => point.x)),
    bottom: Math.max(...corners.map((point) => point.y)),
  };
}

/**
 * 渲染出来的那帧缩放：从外层 `<g>` 的 `translate(pivot) scale(s) translate(-pivot)`
 * 里读回 `s`（不借 core 再算一遍）。
 */
function coverScaleOf(dom: HTMLElement): number {
  const svg = svgOf(dom);
  const group = svg.querySelector('g[transform]');
  if (group === null) throw new Error('outer transform group missing');
  const matrix = parseMatrix(group.getAttribute('transform'));
  return matrix[0];
}

describe('真封面：封面面 + 书脊包裹', () => {
  it('真实封面居中裁剪并铺满 plan 的目标面', async () => {
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight();
    await frame();

    const cover = svgOf(dom).querySelector<SVGImageElement>(
      'image.wenku-volume-flight__cover-image',
    );
    expect(cover).not.toBeNull();
    expect(cover?.getAttribute('href')).toBe(SNAPSHOT.src);
    expect(cover?.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
    // `destination = (0, 0, round(coverWidth), round(body))`
    expect(Number(cover?.getAttribute('x'))).toBe(0);
    expect(Number(cover?.getAttribute('y'))).toBe(0);
    expect(Number(cover?.getAttribute('width'))).toBe(128);
    expect(Number(cover?.getAttribute('height'))).toBe(206);
    // 裁剪到封面矩形（`roundToInt` 可能多出 <1px，不能溢到倒角外）
    expect(cover?.getAttribute('clip-path')).toMatch(/^url\(#vol-cover-7\)$/);
  });

  it('书脊包裹取 source 竖带（viewBox），不是整幅压扁', async () => {
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight();
    await frame();

    const svg = svgOf(dom);
    const spine = svg.querySelector('g[clip-path="url(#vol-spine-clip-7)"] > svg');
    expect(spine).not.toBeNull();
    // 30 × 40 的位图：`trunc(30*.06)=1` → `max(trunc(30*.22)=6, 2)=6`
    expect(spine?.getAttribute('viewBox')).toBe('1 0 5 40');
    expect(Number(spine?.getAttribute('width'))).toBeGreaterThan(0);
    expect(Number(spine?.getAttribute('height'))).toBeGreaterThan(0);
    const wrapImage = spine?.querySelector('image');
    expect(wrapImage?.getAttribute('href')).toBe(SNAPSHOT.src);
    expect(wrapImage?.getAttribute('preserveAspectRatio')).toBe('none');
    expect(wrapImage?.getAttribute('width')).toBe('30');
    // 包裹在书脊圆角裁剪里（Kotlin `clipPath(spinePath)`）
    expect(spine?.parentElement?.getAttribute('clip-path')).toBe('url(#vol-spine-clip-7)');
  });

  it('交接点（ARRIVE_P = .78）：封面面盖满整个视口，横向偏移只来自书脊 2px 下限', async () => {
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight();
    // 走到 `VOLUME_ARRIVE_P`：覆盖层会在那里把进度钉住等 `onArrive`。
    while (wenkuVolumeFlightBridge.progress < VOLUME_ARRIVE_P - 1e-9) {
      expect(queue.length, 'clock stalled before the arrive point').toBeGreaterThan(0);
      await frame();
    }
    expect(wenkuVolumeFlightBridge.progress).toBe(VOLUME_ARRIVE_P);

    const bounds = coverFaceBounds(dom);
    // `fillScale` 用 max（裁切）：四条边都必须盖住视口，不能留底色。
    expect(bounds.left).toBeLessThanOrEqual(0.5);
    expect(bounds.top).toBeLessThanOrEqual(0.5);
    expect(bounds.right).toBeGreaterThanOrEqual(VIEW_W - 0.5);
    expect(bounds.bottom).toBeGreaterThanOrEqual(VIEW_H - 0.5);

    /*
     * 横向中心不是像素级正中，而是比视口中心右移 `2 × fillScale`。这不是渲染层算错，
     * 而是 Kotlin 原文的既有几何，两边逐值一致：
     *   · `poseAt` 用**未夹取**的厚度反解 `ox`（`ShelfVolumeRender.kt:156`
     *     `ox = pivotX - (thickness + dx * .5f)`）；
     *   · `drawVolume` 的封面矩阵却按**夹取后**的 `t`（`:325`
     *     `coerceAtLeast(2f)`）平移。`p = .78` 时 `thicknessScale = 0`，
     *     于是 `t = 2`、未夹取的厚度 = 0，差值 2px 再乘 `scale`。
     * 所以断言「偏移量恰好等于 2 × fillScale」，而不是「偏移为 0」——
     * 后者会把 Android 也判成错。
     */
    const scale = wenkuVolumeFlightBridge.progress === VOLUME_ARRIVE_P
      ? coverScaleOf(dom)
      : 1;
    const expectedOffset = SPINE_THICKNESS_FLOOR_PX * scale;
    expect((bounds.left + bounds.right) / 2 - VIEW_W / 2).toBeCloseTo(expectedOffset, 1);
    // 纵向居中是真的（`oy` 的反解与绘制用的是同一个 `topInset`）。
    expect((bounds.top + bounds.bottom) / 2).toBeCloseTo(VIEW_H / 2, 0);
    // 视口就是 SVG 的坐标系（`viewBox="0 0 390 844"`）。
    expect(svgOf(dom).getAttribute('viewBox')).toBe(`0 0 ${String(VIEW_W)} ${String(VIEW_H)}`);
  });

  it('生成封面（SVG data URL）与真实位图走同一条封面面 / 书脊包裹路径', async () => {
    const inner =
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="206" viewBox="0 0 128 206">' +
      '<rect width="128" height="206" fill="rgb(244, 243, 239)"/></svg>';
    const generated = `data:image/svg+xml,${encodeURIComponent(inner)}`;
    const dom = mount(<WenkuVolumeFlightOverlay />);
    act(() => {
      expect(
        wenkuVolumeFlightBridge.begin({
          bookKey: '12',
          bookId: 12,
          art: makeArt(),
          restOx: 0,
          restOy: 0,
          // 尺寸取自 `coverBitmapSize`（宽 = coverPx、高按 body 比例）：竖版、有界。
          coverImage: { src: generated, width: 128, height: 206 },
        }),
      ).toBe(true);
    });
    await frame();

    const svg = svgOf(dom);
    expect(svg.getAttribute('data-volume-cover')).toBe(generated);
    const face = svg.querySelector<SVGImageElement>('image.wenku-volume-flight__cover-image');
    expect(face?.getAttribute('href')).toBe(generated);
    expect(face?.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
    // 书脊包裹取的是同一条 URL（一份快照贯穿封面面 + 书脊 + 回程）。
    const spine = svg.querySelector('g[clip-path="url(#vol-spine-clip-12)"] > svg');
    expect(spine?.querySelector('image')?.getAttribute('href')).toBe(generated);
    // `isDurableCoverUrl` 的判据：`data:` 放行（blob / 私有路径不放行）。
    expect(coverImageSrc({ coverImage: { src: generated, width: 128, height: 206 } })).toBe(generated);
  });
});

describe('生命周期：publish 不重启时钟', () => {
  it('保留满屏封面直到阅读器准备就绪，再继续淡出', async () => {
    let ready: (() => void) | undefined;
    const load = new Promise<void>((resolve) => { ready = resolve; });
    const arrive = vi.fn(() => load);
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight(arrive);
    await runFrames(100);
    expect(arrive).toHaveBeenCalledTimes(1);
    expect(wenkuVolumeFlightBridge.progress).toBe(0.78);
    expect(svgOf(dom).querySelector('image.wenku-volume-flight__cover-image')?.getAttribute('opacity')).toBe('1');

    await act(async () => { ready?.(); });
    await runFrames(40);
    expect(wenkuVolumeFlightBridge.request).toBeNull();
    expect(dom.querySelector('svg[data-volume-key]')).toBeNull();
  });

  it('外部每帧 publish 也不会让 `onArrive` 触发第二次，且仍能走完并收尾', async () => {
    const arrive = vi.fn();
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight(arrive);

    // 逐帧推进；每帧之后组件自己会 publish 一次，这里再插一次外部 publish。
    // effect 若以 `progress` 为依赖重启，`arrived` 会被重置 → `onArrive` 第二次。
    for (let i = 0; i < 90 && queue.length > 0; i += 1) {
      await frame();
      act(() => {
        wenkuVolumeFlightBridge.publish(0.42);
      });
    }

    expect(arrive).toHaveBeenCalledTimes(1);
    // 时钟没有被重置：`start` 只在 effect 首次运行时取一次，所以必然走到 finished。
    expect(wenkuVolumeFlightBridge.request).toBeNull();
    expect(dom.querySelector('svg[data-volume-key]')).toBeNull();
  });

  it('归位方向走 `CLOSE_MS`，收尾后状态回到空', async () => {
    const dom = mount(<WenkuVolumeFlightOverlay />);
    beginFlight();
    await runFrames(80);
    expect(wenkuVolumeFlightBridge.request).toBeNull();

    act(() => {
      expect(wenkuVolumeFlightBridge.reverse('7')).toBe(true);
    });
    expect(wenkuVolumeFlightBridge.progress).toBe(1);
    // 归位第一帧：`direction` 立刻是 return，封面沿用去程那份快照
    await frame();
    expect(svgOf(dom).getAttribute('data-volume-direction')).toBe('return');

    await runFrames(Math.ceil(CLOSE_MS / 16) + 10);
    expect(wenkuVolumeFlightBridge.request).toBeNull();
    expect(wenkuVolumeFlightBridge.progress).toBe(0);
    expect(dom.querySelector('svg[data-volume-key]')).toBeNull();
  });

  it('去程时长就是 `OPEN_MS`（880ms）：不足时长时请求仍在飞', async () => {
    mount(<WenkuVolumeFlightOverlay />);
    beginFlight();
    await runFrames(Math.floor(OPEN_MS / 16) - 5);
    expect(wenkuVolumeFlightBridge.request).not.toBeNull();
    expect(wenkuVolumeFlightBridge.suppressRouteMotion).toBe(true);
  });
});

