/**
 * comicHoldZoomTransition.test.tsx — 漫画长按放大过渡（Android 1.6.12 / 92b7f922）。
 *
 * 权威：兄弟提交 `92b7f922` 的 `ComicZoomGesture.kt`
 *   · `COMIC_ZOOM_ANIM_MS = 220`：双击档位 / 长按放大 / 松手还原共用一个时长；
 *   · `animateHoldZoomIn`：长按不再 `snapZoomTo` 瞬跳，220ms 内逐帧插值；
 *   · `holdPanBy`：动画期间手指位移并入动画帧，动画结束后回落为普通平移；
 *   · 中途松手：从**当前**倍率连续缩回，不先跳到目标倍率。
 *
 * 证明边界：本文件用受控 `requestAnimationFrame` + `performance.now` 驱动真实
 * 组件，能证明「逐帧而非瞬跳」「中途松手连续」「跟手并入帧」；不证明真机
 * WKWebView 的合成流畅度，也不涉及同名共享小说翻页引擎。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  COMIC_HOLD_ZOOM_MAX_SCALE,
  COMIC_ZOOM_ANIM_MS,
  comicHoldZoomTargetScale,
  comicZoomPanLimit,
  comicZoomTransitionFrame,
  comicZoomTransitionSettled,
  planComicZoomTransition,
  type ComicZoomViewport,
} from '@core/comic/comicHoldZoom';
import { ComicReaderPage } from '@ui/pages/ComicReaderPage';
import {
  DEFAULT_COMIC_READER_CONFIG,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/* ── 纯数学 ─────────────────────────────────────────────────────────────── */

const VIEWPORT: ComicZoomViewport = {
  containerWidth: 400,
  containerHeight: 800,
  contentWidth: 400,
  contentHeight: 800,
};

describe('planComicZoomTransition / comicZoomTransitionFrame', () => {
  it('220ms 是长按放大与松手还原共用的时长（Kotlin COMIC_ZOOM_ANIM_MS）', () => {
    expect(COMIC_ZOOM_ANIM_MS).toBe(220);
  });

  it('progress 0 就是起点、1 就是落点，中途严格夹在两者之间（不是瞬跳）', () => {
    const t = planComicZoomTransition(VIEWPORT, { scale: 1, offsetX: 0, offsetY: 0 }, 2.5, {
      x: 120,
      y: 240,
    });
    const first = comicZoomTransitionFrame(t, 0);
    expect(first).toMatchObject({ scale: 1, offsetX: 0, offsetY: 0 });
    const mid = comicZoomTransitionFrame(t, 0.5);
    expect(mid.scale).toBeCloseTo(1.75, 6);
    const last = comicZoomTransitionFrame(t, 1);
    expect(last.scale).toBeCloseTo(2.5, 6);
    expect(last.offsetX).toBeCloseTo(t.targetOffsetX, 6);
    expect(last.offsetY).toBeCloseTo(t.targetOffsetY, 6);
  });

  it('焦点下的内容点在过渡全程保持不动（pin focal）', () => {
    const focal = { x: 120, y: 240 };
    const t = planComicZoomTransition(VIEWPORT, { scale: 1, offsetX: 0, offsetY: 0 }, 2.5, focal);
    const cx = VIEWPORT.containerWidth / 2;
    const cy = VIEWPORT.containerHeight / 2;
    const before = {
      x: (focal.x - cx - 0) / 1,
      y: (focal.y - cy - 0) / 1,
    };
    for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
      const frame = comicZoomTransitionFrame(t, progress);
      expect((focal.x - cx - frame.offsetX) / frame.scale).toBeCloseTo(before.x, 6);
      expect((focal.y - cy - frame.offsetY) / frame.scale).toBeCloseTo(before.y, 6);
    }
  });

  it('落点按目标倍率的边界夹紧（不会把内容拖出平移范围）', () => {
    const focal = { x: 0, y: 0 };
    const t = planComicZoomTransition(VIEWPORT, { scale: 1, offsetX: 0, offsetY: 0 }, 4, focal);
    const limit = comicZoomPanLimit(VIEWPORT, 4);
    expect(Math.abs(t.targetOffsetX)).toBeLessThanOrEqual(limit.x + 1e-9);
    expect(Math.abs(t.targetOffsetY)).toBeLessThanOrEqual(limit.y + 1e-9);
    // 400x800 内容在 400x800 容器里 4x → x 余量 600、y 余量 1200
    expect(limit.x).toBe(600);
    expect(limit.y).toBe(1200);
  });

  it('动画期间的跟手位移并入帧；顶到边界时裁掉超出部分、不累积', () => {
    const t = planComicZoomTransition(VIEWPORT, { scale: 1, offsetX: 0, offsetY: 0 }, 2.5);
    const moved = comicZoomTransitionFrame(t, 1, { x: -40, y: 16 });
    expect(moved.offsetX).toBeCloseTo(t.targetOffsetX - 40, 6);
    expect(moved.offsetY).toBeCloseTo(t.targetOffsetY + 16, 6);
    const limit = comicZoomPanLimit(VIEWPORT, 2.5);
    const slammed = comicZoomTransitionSettled(t, { x: -99999, y: 99999 });
    expect(slammed.offsetX).toBe(-limit.x);
    expect(slammed.offsetY).toBe(limit.y);
  });

  it('目标倍率 = min(2.8, mediumScale)，mediumScale 非法时回退 2.5', () => {
    expect(comicHoldZoomTargetScale(2.0)).toBe(2);
    expect(comicHoldZoomTargetScale(2.5)).toBe(2.5);
    expect(comicHoldZoomTargetScale(4)).toBe(COMIC_HOLD_ZOOM_MAX_SCALE);
    expect(comicHoldZoomTargetScale(Number.NaN)).toBe(2.5);
  });
});

/* ── 组件实路：受控 rAF + 时钟 ──────────────────────────────────────────── */

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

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

/** 受控 rAF：回调排队，测试用 `flushFrame(now)` 逐帧推进。 */
let rafQueue: FrameRequestCallback[] = [];
let rafId = 0;
let nowMs = 0;

function installFrameClock(): void {
  rafQueue = [];
  rafId = 0;
  nowMs = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    rafQueue.push(cb);
    rafId += 1;
    return rafId;
  });
  vi.stubGlobal('cancelAnimationFrame', (): void => {
    rafQueue = [];
  });
  vi.spyOn(window.performance, 'now').mockImplementation(() => nowMs);
}

async function flushFrame(advanceMs: number): Promise<void> {
  nowMs += advanceMs;
  const pending = rafQueue;
  rafQueue = [];
  await act(async () => {
    for (const cb of pending) cb(nowMs);
  });
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

async function mount(): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ longPressZoom: true, gestureLongPressPanel: false })}
      />,
    );
  });
  return { root, host };
}

function zoomLayer(host: HTMLElement): HTMLElement {
  const layer = host.querySelector('.comic-zoom-layer') as HTMLElement | null;
  if (layer === null) throw new Error('找不到 .comic-zoom-layer');
  return layer;
}

/** 从 transform 读 scale（只读本测试关心的那一段）。 */
function scaleOf(layer: HTMLElement): number {
  const m = /scale\(([-0-9.eE]+)\)/.exec(layer.style.transform);
  if (m === null) throw new Error(`transform 无 scale: ${layer.style.transform}`);
  return Number(m[1]);
}

function transformPair(layer: HTMLElement): { x: number; y: number } {
  const m = /translate\(([-0-9.eE]+)px, ([-0-9.eE]+)px\)/.exec(layer.style.transform);
  if (m === null) throw new Error(`transform 无 translate: ${layer.style.transform}`);
  return { x: Number(m[1]), y: Number(m[2]) };
}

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
  HTMLElement.prototype.setPointerCapture = function setPointerCapture(): void {};
  HTMLElement.prototype.releasePointerCapture = function releasePointerCapture(): void {};
  HTMLElement.prototype.hasPointerCapture = function hasPointerCapture(): boolean {
    return false;
  };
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
  installFrameClock();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pointerEvent(
  type: string,
  clientX: number,
  clientY: number,
  pointerId = 1,
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    pointerId,
    pointerType: 'touch',
    isPrimary: true,
    clientX,
    clientY,
  });
}

/** 按下并真实等过 380ms 长按阈值（Kotlin `longPressTimeout = 380L`）。 */
async function pressAndHold(cell: HTMLElement, x: number, y: number): Promise<void> {
  await act(async () => {
    cell.dispatchEvent(pointerEvent('pointerdown', x, y));
    await new Promise((resolve) => window.setTimeout(resolve, 420));
  });
}

describe('ComicSpreadCell 长按放大实路（受控帧时钟）', () => {
  it('长按后逐帧放大：首帧不是目标倍率，220ms 后才落定', async () => {
    const m = await mount();
    const cell = m.host.querySelector('.comic-spread-cell-zoom') as HTMLElement;
    const layer = zoomLayer(m.host);
    expect(scaleOf(layer)).toBe(1);

    await pressAndHold(cell, 120, 240);
    // 长按已触发，但动画还没跑任何一帧：不得瞬跳
    expect(scaleOf(layer)).toBe(1);

    await flushFrame(0);
    const first = scaleOf(layer);
    expect(first).toBeGreaterThanOrEqual(1);
    expect(first).toBeLessThan(2.5 - 0.05);

    await flushFrame(COMIC_ZOOM_ANIM_MS / 2);
    const mid = scaleOf(layer);
    expect(mid).toBeGreaterThan(first);
    expect(mid).toBeLessThan(2.5 - 0.01);

    await flushFrame(COMIC_ZOOM_ANIM_MS / 2 + 10);
    expect(scaleOf(layer)).toBeCloseTo(2.5, 5);

    await act(async () => {
      cell.dispatchEvent(pointerEvent('pointerup', 120, 240));
    });
    await act(async () => {
      m.root.unmount();
    });
    m.host.remove();
  });

  it('动画期间跟手位移并入帧；松手后从当前倍率连续缩回，不先跳回 1x', async () => {
    const m = await mount();
    const cell = m.host.querySelector('.comic-spread-cell-zoom') as HTMLElement;
    const layer = zoomLayer(m.host);

    await pressAndHold(cell, 200, 400);
    await flushFrame(0);
    await flushFrame(80);
    const beforePan = transformPair(layer);
    const midScale = scaleOf(layer);
    expect(midScale).toBeGreaterThan(1.02);
    expect(midScale).toBeLessThan(2.5);

    // 动画尚未结束：位移先累计，下一帧才合成到 transform
    await act(async () => {
      cell.dispatchEvent(pointerEvent('pointermove', 160, 380));
    });
    expect(transformPair(layer)).toEqual(beforePan);
    await flushFrame(16);
    const panned = transformPair(layer);
    expect(panned.x).toBeLessThan(beforePan.x - 20);

    // 中途松手：首帧必须仍 >1x 且小于松手前的倍率（连续缩回）
    const releaseFrom = scaleOf(layer);
    await act(async () => {
      cell.dispatchEvent(pointerEvent('pointerup', 160, 380));
    });
    await flushFrame(0);
    const firstRelease = scaleOf(layer);
    expect(firstRelease).toBeGreaterThan(1);
    expect(firstRelease).toBeLessThanOrEqual(releaseFrom + 1e-9);

    await flushFrame(COMIC_ZOOM_ANIM_MS + 10);
    expect(scaleOf(layer)).toBeCloseTo(1, 5);
    expect(transformPair(layer)).toEqual({ x: 0, y: 0 });

    await act(async () => {
      m.root.unmount();
    });
    m.host.remove();
  });
});
