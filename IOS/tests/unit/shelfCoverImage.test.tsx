/**
 * 3D 书架「起飞贴图」的验收：`shelfCoverImage.ts` + `ArchiveShelf` 的起飞接线。
 *
 * 钉住四件事（都是会静默退化成「封面飞一半没了」的地方）：
 *   ① 只抓**已解码**的图（`complete`/`naturalWidth`），未解码一律 `null`；
 *   ② 快照是**有界** `data:image/png`，长边不超过 `SHELF_COVER_SNAPSHOT_MAX_EDGE_PX`；
 *   ③ canvas 被污染时，只有 durable `http(s):`/`data:` 才能当兜底 ——
 *      `blob:` / `file:` / `capacitor:` 一律 `null`（这些地址的生命周期归书架，不能外泄）；
 *   ④ 书架真的把 `coverImage` + `ShelfVolumeArt.cover`（书号）交给 bridge；
 *      没有 `<img>` 的 TXT 书（生成封面）也必须**带着生成的有界 SVG 起飞**（与 Android
 *      交出已解码位图等价），只有漫画 / 减少动效才直接打开，且 `openingLocked` 顺序不变。
 *
 * jsdom 没有 canvas：本文件显式桩一个最小 2D 上下文，而不是让代码走「没有 canvas」的
 * 分支去蒙混过关 —— ④ 的用例要是被桩成 `null`，就变成在测回落路径了。
 */
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ShelfMetrics } from '@core/wenku';
import { ArchiveShelf, ArchiveShelfMemory, SHELF_REVEAL_MS } from '@ui/components/wenku/ArchiveShelf';
import type { ArchiveShelfBook } from '@ui/components/wenku/ArchiveShelf';
import {
  SHELF_COVER_SNAPSHOT_MAX_EDGE_PX,
  captureShelfCoverImage,
  isDurableCoverUrl,
  shelfCoverRasterSize,
  shelfCoverTextureId,
} from '@ui/components/wenku/shelfCoverImage';
import { wenkuVolumeFlightBridge } from '@ui/components/wenku/WenkuVolumeFlightBridge';

/* ───────────────────────────── jsdom 缺件 ───────────────────────────── */

const METRICS = ShelfMetrics.of(411, 1);
const VIEWPORT = 411;
const REAL_DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

/** 被 `captureShelfCoverImage` 读到的 canvas 桩：记录 `drawImage` 的目标尺寸。 */
const drawCalls: { width: number; height: number }[] = [];
let taint = false;

interface CanvasStub {
  readonly imageSmoothingEnabled: boolean;
  imageSmoothingQuality: string;
  drawImage: (source: unknown, dx: number, dy: number, width: number, height: number) => void;
}

const realGetContext = HTMLCanvasElement.prototype.getContext;
const realToDataUrl = HTMLCanvasElement.prototype.toDataURL;

function installCanvas(): void {
  drawCalls.length = 0;
  taint = false;
  HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement) {
    const stub: CanvasStub = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      drawImage: (_source, _dx, _dy, width, height) => {
        drawCalls.push({ width, height });
      },
    };
    return stub as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.toDataURL = function toDataURL() {
    // 跨域污染的 canvas：`toDataURL` 抛 `SecurityError`
    if (taint) throw new Error('SecurityError: tainted canvas');
    return REAL_DATA_URL;
  };
}

function uninstallCanvas(): void {
  HTMLCanvasElement.prototype.getContext = realGetContext;
  HTMLCanvasElement.prototype.toDataURL = realToDataUrl;
}

/** 造一张「已解码」的 `<img>`（jsdom 不会真的解码）。 */
function decodedImage(
  width: number,
  height: number,
  extra: { readonly complete?: boolean; readonly currentSrc?: string; readonly src?: string } = {},
): HTMLImageElement {
  const element = document.createElement('img');
  Object.defineProperty(element, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(element, 'naturalHeight', { configurable: true, value: height });
  Object.defineProperty(element, 'complete', { configurable: true, value: extra.complete ?? true });
  if (extra.currentSrc !== undefined) {
    Object.defineProperty(element, 'currentSrc', { configurable: true, value: extra.currentSrc });
  }
  if (extra.src !== undefined) {
    Object.defineProperty(element, 'src', { configurable: true, value: extra.src });
  }
  return element;
}

/* ───────────────────────────── 纯函数 ───────────────────────────── */

describe('shelfCoverRasterSize：有界长边', () => {
  it('长边缩到上限以内，短边按比例（不放大）', () => {
    expect(shelfCoverRasterSize(1200, 1600)).toEqual({ width: 384, height: 512 });
    expect(shelfCoverRasterSize(300, 400)).toEqual({ width: 300, height: 400 });
    expect(SHELF_COVER_SNAPSHOT_MAX_EDGE_PX).toBe(512);
  });

  it('非法尺寸返回 null（0 / 负数 / NaN）', () => {
    expect(shelfCoverRasterSize(0, 400)).toBeNull();
    expect(shelfCoverRasterSize(400, -1)).toBeNull();
    expect(shelfCoverRasterSize(Number.NaN, 400)).toBeNull();
  });
});

describe('isDurableCoverUrl：只有持久地址能跨 owner 复用', () => {
  it('http(s) / data 放行', () => {
    expect(isDurableCoverUrl('https://example.test/a.jpg')).toBe(true);
    expect(isDurableCoverUrl('http://example.test/a.jpg')).toBe(true);
    expect(isDurableCoverUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(isDurableCoverUrl('  https://example.test/a.jpg  ')).toBe(true);
  });

  it('blob / file / capacitor / 相对路径一律拒绝', () => {
    for (const url of [
      'blob:capacitor://localhost/1234',
      'file:///var/mobile/cover.jpg',
      'capacitor://localhost/_capacitor_file_/cover.jpg',
      'covers/1.jpg',
      '',
    ]) {
      expect(isDurableCoverUrl(url), url).toBe(false);
    }
  });
});

describe('captureShelfCoverImage：同步、有界、不含私有生命周期', () => {
  beforeEach(installCanvas);
  afterEach(uninstallCanvas);

  it('已解码的图 → data:image/png 快照，尺寸有界', () => {
    const shot = captureShelfCoverImage(decodedImage(1200, 1600));
    expect(shot).toEqual({ src: REAL_DATA_URL, width: 384, height: 512 });
    // drawImage 的目标就是 canvas 尺寸（双线性缩放到上限，不是原图直贴）
    expect(drawCalls).toEqual([{ width: 384, height: 512 }]);
  });

  it('未解码（complete=false）或尺寸为 0 → null，绝不画空白画布', () => {
    expect(captureShelfCoverImage(decodedImage(600, 800, { complete: false }))).toBeNull();
    expect(captureShelfCoverImage(decodedImage(0, 0))).toBeNull();
    expect(captureShelfCoverImage(null)).toBeNull();
    expect(drawCalls).toEqual([]);
  });

  it('canvas 污染 + blob: URL → null（blob 归书架所有，不能外泄）', () => {
    taint = true;
    const element = decodedImage(600, 800, {
      currentSrc: 'blob:capacitor://localhost/abcd',
      src: 'blob:capacitor://localhost/abcd',
    });
    expect(captureShelfCoverImage(element)).toBeNull();
  });

  it('canvas 污染 + 已解码的 https URL → 退回该 URL（durable 兜底）', () => {
    taint = true;
    const element = decodedImage(600, 800, {
      currentSrc: 'https://cdn.example.test/cover.jpg',
      src: 'file:///private/cover.jpg',
    });
    // currentSrc 才是实际解码的地址（src 可能是被解析器改写前的私有路径）
    expect(captureShelfCoverImage(element)).toEqual({
      src: 'https://cdn.example.test/cover.jpg',
      width: 600,
      height: 800,
    });
  });
});

describe('shelfCoverTextureId：贴图身份稳定', () => {
  it('就是书号（跨挂载、跨 owner 同一个数）', () => {
    expect(shelfCoverTextureId(42)).toBe(42);
    expect(shelfCoverTextureId(42)).toBe(shelfCoverTextureId(42));
  });
});

/* ───────────────────────────── 书架接线 ───────────────────────────── */

type PointerInit = { readonly clientX?: number; readonly clientY?: number };

function firePointer(element: Element, type: 'pointerdown' | 'pointerup', init: PointerInit): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: 1, configurable: true });
  Object.defineProperty(event, 'pointerType', { value: 'touch', configurable: true });
  element.dispatchEvent(event);
}

const mounted: { root: Root; host: HTMLDivElement }[] = [];

function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => {
    root.render(node);
  });
  return host;
}

function centrePoint(): { x: number; y: number } {
  return {
    x: METRICS.startXPx + METRICS.originX(0) + METRICS.coverPx * 0.5,
    y: METRICS.railY(0) + METRICS.originY(0) + METRICS.bodyPx * 0.5,
  };
}

const MEDIA_QUERY_STUB = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

const books: ArchiveShelfBook[] = [
  { id: 7, title: '雪国', author: '川端康成', coverUrl: 'https://example.test/cover.jpg', totalChapters: 3 },
  { id: 8, title: '古都', author: '川端康成', totalChapters: 5 },
];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('matchMedia', MEDIA_QUERY_STUB);
  vi.useFakeTimers();
  ArchiveShelfMemory.forget('shelf');
  wenkuVolumeFlightBridge.cancel();
  installCanvas();
  // 书架上的 `<img>` 在 jsdom 里永远不会解码：统一按 1200×1600 的已解码图处理
  for (const [name, value] of [
    ['naturalWidth', 1200],
    ['naturalHeight', 1600],
    ['complete', true],
  ] as const) {
    Object.defineProperty(HTMLImageElement.prototype, name, { configurable: true, value });
  }
});

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).naturalWidth;
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).naturalHeight;
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).complete;
  uninstallCanvas();
  wenkuVolumeFlightBridge.cancel();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});

describe('ArchiveShelf → WenkuVolumeFlightBridge 的起飞载荷', () => {
  function tapCentre(host: HTMLDivElement): void {
    const stage = host.querySelector('[data-testid="wenku-archive-shelf-stage"]');
    if (stage === null) throw new Error('missing stage');
    const point = centrePoint();
    act(() => {
      firePointer(stage, 'pointerdown', { clientX: point.x, clientY: point.y });
      firePointer(stage, 'pointerup', { clientX: point.x, clientY: point.y });
    });
  }

  it('带着 coverImage 与 ShelfVolumeArt.cover（书号）起飞，onArrive 只调 onBookClick', () => {
    const onOpen = vi.fn();
    const onBookClick = vi.fn();
    const host = mount(
      <ArchiveShelf
        books={books}
        reduceMotion={false}
        initialIndex={0}
        stageWidthVar={VIEWPORT}
        onOpen={onOpen}
        onBookClick={onBookClick}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(SHELF_REVEAL_MS + 80);
    });
    tapCentre(host);

    const request = wenkuVolumeFlightBridge.request;
    expect(request).not.toBeNull();
    expect(request?.bookKey).toBe('7');
    expect(request?.art.cover).toBe(7);
    expect(request?.coverImage).toEqual({ src: REAL_DATA_URL, width: 384, height: 512 });
    // 起飞只交出回调，导航仍然由覆盖层在到位那一帧触发
    expect(onBookClick).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    act(() => {
      request?.onArrive?.();
    });
    expect(onBookClick).toHaveBeenCalledExactlyOnceWith(books[0]);
  });

  it('漫画 / 减少动效 → 不起飞，仍直接打开（onOpen + onBookClick）', () => {
    const onBookClick = vi.fn();
    const onOpen = vi.fn();
    const comic: ArchiveShelfBook[] = [
      { id: 9, title: '漫画', author: 'YG', coverUrl: 'https://example.test/c.jpg', isComic: true },
    ];
    const host = mount(
      <ArchiveShelf
        books={comic}
        reduceMotion={false}
        initialIndex={0}
        stageWidthVar={VIEWPORT}
        onOpen={onOpen}
        onBookClick={onBookClick}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(SHELF_REVEAL_MS + 80);
    });
    tapCentre(host);
    expect(wenkuVolumeFlightBridge.request).toBeNull();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onBookClick).toHaveBeenCalledTimes(1);
  });

  it('没有封面的书（生成封面）带着有界自包含 SVG 起飞，直接回调推迟到 onArrive', () => {
    const onBookClick = vi.fn();
    const onOpen = vi.fn();
    const generated: ArchiveShelfBook[] = [{ id: 11, title: '雪国', author: '川端康成' }];
    const host = mount(
      <ArchiveShelf
        books={generated}
        reduceMotion={false}
        initialIndex={0}
        stageWidthVar={VIEWPORT}
        onOpen={onOpen}
        onBookClick={onBookClick}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(SHELF_REVEAL_MS + 80);
    });
    // 前提：这本书在书架上没有 <img>（走 `CoverArt` 印刷封面），抓图必然为 null
    expect(host.querySelector('[data-testid="wenku-archive-shelf-stage"] img')).toBeNull();
    tapCentre(host);

    const request = wenkuVolumeFlightBridge.request;
    expect(request).not.toBeNull();
    expect(request?.bookKey).toBe('11');
    expect(request?.art.cover).toBe(11);

    // 贴图 = 生成封面的有界自包含 SVG（Android 交的是同一份印刷封面的已解码位图）
    const coverImage = request?.coverImage;
    expect(coverImage).not.toBeUndefined();
    expect(coverImage?.src.startsWith('data:image/svg+xml,')).toBe(true);
    expect(coverImage?.width).toBeGreaterThan(0);
    expect(coverImage?.height).toBeGreaterThan(0);
    // 有界：生成封面的上限是 288×512（`coverBitmapSize`），且长边不超过快照上限
    expect(coverImage?.width).toBeLessThanOrEqual(288);
    expect(coverImage?.height).toBeLessThanOrEqual(512);

    // SVG 本身自包含：解码后是合法的 <svg>，尺寸与 coverImage 一致，且无外部引用
    const svg = decodeURIComponent((coverImage?.src ?? '').replace('data:image/svg+xml,', ''));
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain(`width="${String(coverImage?.width)}"`);
    expect(svg).toContain(`height="${String(coverImage?.height)}"`);
    expect(svg).not.toMatch(/(?:href|src)\s*=\s*"(?!#)/);
    expect(svg).not.toContain('<image');
    expect(svg.includes('雪国')).toBe(true);

    // 起飞只交出回调：直接打开的两个回调都要等 `onArrive`
    expect(onBookClick).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    act(() => {
      request?.onArrive?.();
    });
    expect(onBookClick).toHaveBeenCalledExactlyOnceWith(generated[0]);
  });
});
