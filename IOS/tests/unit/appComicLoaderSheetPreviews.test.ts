// @vitest-environment jsdom
/**
 * appComicLoaderSheetPreviews.test.ts —— 生产适配器 `createAppComicLoader` 的三个面板端口。
 *
 * 现场：`ComicReaderPage.makeSheetLoaders` 用**结构判定**优先调用宿主 loader 的
 * `loadPreview` / `loadThumb` / `loadCropPreview`；适配器此前没有这三个方法，于是真实
 * 阅读器里设置面板的实时预览、目录缩略图、裁边预览全部退化成 `loadForDisplay`
 * （整页解码 + 全尺寸处理 + 主缓存），预览在 `MANGAJANAI*` 档还会触发一次原生推理。
 *
 * 本文件钉住适配器的**接线**：
 *   ① 三个方法都存在，且分别走 core 的专用 `loadPreview` / `loadThumb` / `loadPreview`
 *      管线（不是 `loadForDisplay`）；
 *   ② 预览几何/色调按 `config` 逐字段派生，与旧退化分支同一公式；裁边预览用默认几何；
 *   ③ 预览里 `MANGAJANAI` / `MANGAJANAI_FULL` 降级为 `OFF`（不碰原生），其余允许档位
 *      与滤镜原样透传；
 *   ④ 返回形状仍是 `Promise<string | null>`（`<img src>` URL），bitmap/缓存语义不变：
 *      同一 PixImage 复用同一 URL，解码失败返回 `null`。
 *
 * core 的 `ComicPageLoader` 被打桩（只断言适配器传给它的参数与它的返回值如何变成 URL），
 * `RasterProcessor` 与原生桥同样打桩 —— 本文件不跑像素内核、不碰 Capacitor。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformBundle } from '@platform/index';
import type { ComicPageRef, ComicReaderConfig } from '@core/comic/comicReaderCore';
import type { PixImage } from '@core/comic/comicPixOps';

/* ── core 加载器打桩：记录适配器调用的方法/参数，返回用例给定的位图 ─────────────── */

const core = vi.hoisted(() => {
  const state = {
    loadPreview: vi.fn<(ref: unknown, geo: unknown, tone: unknown) => Promise<unknown>>(),
    loadThumb: vi.fn<(ref: unknown, edge?: number) => Promise<unknown>>(),
    loadForDisplay: vi.fn(),
    onSizesChanged: null as null | ((sizes: unknown) => void),
    instances: [] as Array<Record<string, unknown>>,
  };
  return state;
});

vi.mock('@core/comic/comicPageLoader', () => ({
  ComicPageLoader: class {
    processor: unknown = null;
    previewProcessor: unknown = null;
    probeGutter: unknown = null;
    loadForDisplay = core.loadForDisplay;
    loadPreview = core.loadPreview;
    loadThumb = core.loadThumb;
    constructor(public readonly deps: unknown) {
      core.instances.push(this as unknown as Record<string, unknown>);
    }
    onSizesChanged(listener: (sizes: unknown) => void): () => void {
      core.onSizesChanged = listener;
      listener(new Map());
      return () => {};
    }
    peekProcessed(): null { return null; }
    peekReadingPreview(): null { return null; }
    decodeRegion(): Promise<null> { return Promise.resolve(null); }
    preloadWindow(): void {}
    evictProcessed(): void {}
    probeSizes(): void {}
    clearProcessedCache(): void {}
    shutdown(): void {}
  },
}));

/* ── worker 前端与原生桥都不参与：只关心接线 ──────────────────────────────────── */

vi.mock('@platform/raster/processor', () => ({
  RasterProcessor: class {
    process = vi.fn();
    close = vi.fn();
  },
}));

vi.mock('@platform/ios-native/mangaJaNaiNative', () => ({
  createMobileMangaJaNaiEnhancer: vi.fn(),
  refreshMangaJaNaiMobileAvailability: vi.fn(() => Promise.resolve(false)),
  refreshMangaJaNaiFullAvailability: vi.fn(() => Promise.resolve(false)),
}));

import { createAppComicLoader } from '@platform/raster/comicLoader';

/* ── 平台替身：只实现适配器构造期真正会碰的端口 ───────────────────────────────── */

function fakePlatform(): PlatformBundle {
  const db = {
    open: () => Promise.resolve(),
    execute: () => Promise.resolve({ rowsAffected: 1 }),
    query: () => Promise.resolve([]),
    close: () => Promise.resolve(),
  };
  return {
    fs: {
      readFile: () => Promise.resolve(new Uint8Array()),
      writeFile: () => Promise.resolve(),
      delete: () => Promise.resolve(),
      list: () => Promise.resolve([]),
      exists: () => Promise.resolve(false),
    },
    db,
    keyValue: { get: () => null, set: () => {}, remove: () => {}, keys: () => [] },
    network: { wifiConnectedOrUnmetered: () => Promise.resolve(true) },
    http: { request: () => Promise.reject(new Error('no network in test')) },
  } as unknown as PlatformBundle;
}

/* ── 位图与 URL ──────────────────────────────────────────────────────────────── */

function pix(width = 4, height = 2): PixImage {
  return { width, height, data: new Uint32Array(width * height) };
}

const realCreateObjectURL = globalThis.URL.createObjectURL;
const realRevokeObjectURL = globalThis.URL.revokeObjectURL;
let urlCounter = 0;

beforeEach(() => {
  core.loadPreview.mockReset();
  core.loadThumb.mockReset();
  core.loadForDisplay.mockReset();
  core.instances.length = 0;
  core.onSizesChanged = null;
  urlCounter = 0;
  globalThis.URL.createObjectURL = (() => `blob:sheet-${++urlCounter}`) as typeof URL.createObjectURL;
  globalThis.URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
});

afterEach(() => {
  globalThis.URL.createObjectURL = realCreateObjectURL;
  globalThis.URL.revokeObjectURL = realRevokeObjectURL;
});

const LOCAL_REF: ComicPageRef = { kind: 'LOCAL', id: 'p1', path: '/books/p1.jpg' };

function config(overrides: Partial<ComicReaderConfig> = {}): ComicReaderConfig {
  return {
    bookRotation: 90,
    cropMode: 'AUTO',
    manualCrop: [0.1, 0.2, 0.9, 0.8],
    splitPosition: 0.5,
    filterBrightness: 12,
    filterContrast: -4,
    filterSaturation: 8,
    filterHue: 3,
    filterGamma: 1.2,
    filterSharpen: 20,
    filterShadow: 5,
    filterBW: false,
    enhanceMode: 'CAS',
    enhanceStrength: 60,
    ...overrides,
  } as ComicReaderConfig;
}

/** 让适配器的尺寸订阅拿到一条带装订缝的结论。 */
function emitGutter(gutterPos = 0.42): void {
  core.onSizesChanged?.(new Map([['p1', { width: 1000, height: 1500, gutter: true, gutterPos }]]));
}

describe('createAppComicLoader —— 面板端口接线', () => {
  it('暴露 loadPreview / loadThumb / loadCropPreview（不再只有阅读页端口）', () => {
    const loader = createAppComicLoader(fakePlatform());
    expect(typeof loader.loadPreview).toBe('function');
    expect(typeof loader.loadThumb).toBe('function');
    expect(typeof loader.loadCropPreview).toBe('function');
  });

  it('loadPreview 走 core 专用预览管线：LOCAL→Local、几何/色调按 config 派生、返回 URL', async () => {
    core.loadPreview.mockResolvedValue(pix());
    const loader = createAppComicLoader(fakePlatform());
    emitGutter(0.42);

    const url = await loader.loadPreview(LOCAL_REF, config());

    expect(url).toBe('blob:sheet-1');
    expect(core.loadPreview).toHaveBeenCalledTimes(1);
    const [ref, geo, tone] = core.loadPreview.mock.calls[0]!;
    expect(ref).toMatchObject({ kind: 'Local', id: 'p1', path: '/books/p1.jpg' });
    expect(geo).toEqual({
      half: 'FULL',
      // effectiveSplitPosition: 探测缝 0.42 + (config 0.5 - 0.5)，再夹到 0.3..0.7
      splitPosition: 0.42,
      // effectiveRotation(bookRotation 90, pageRot 0)
      rotationDeg: 90,
      cropMode: 'AUTO',
      manualCrop: [0.1, 0.2, 0.9, 0.8],
    });
    expect(tone).toMatchObject({
      brightness: 12,
      contrast: -4,
      saturation: 8,
      hue: 3,
      gamma: 1.2,
      sharpen: 20,
      shadow: 5,
      bw: false,
      enhanceMode: 'CAS',
      enhanceStrength: 60,
    });
    // 关键：不回落整页显示路径（否则真实阅读器又回到全尺寸 + 主缓存）
    expect(core.loadForDisplay).not.toHaveBeenCalled();
  });

  it('loadPreview 把 MANGAJANAI* 降级为 OFF（预览不启动原生推理），其他允许档位原样保留', async () => {
    core.loadPreview.mockResolvedValue(pix());
    const enhanceFor = vi.fn(() => null);
    const loader = createAppComicLoader(fakePlatform(), { enhanceFor });

    await loader.loadPreview(LOCAL_REF, config({ enhanceMode: 'MANGAJANAI' }));
    await loader.loadPreview(LOCAL_REF, config({ enhanceMode: 'MANGAJANAI_FULL', enhanceStrength: 80 }));
    await loader.loadPreview(LOCAL_REF, config({ enhanceMode: 'ANIME4K' }));

    const tones = core.loadPreview.mock.calls.map((call) => call[2] as { enhanceMode: string; enhanceStrength: number });
    expect(tones[0]).toMatchObject({ enhanceMode: 'OFF', enhanceStrength: 60 });
    expect(tones[1]).toMatchObject({ enhanceMode: 'OFF', enhanceStrength: 80 });
    expect(tones[2]).toMatchObject({ enhanceMode: 'ANIME4K', enhanceStrength: 60 });
    // 预览只降档、不装配/调用原生增强缝
    expect(enhanceFor).not.toHaveBeenCalled();
  });

  it('loadThumb 走 core 专用缩略图管线（默认 edge），不碰整页显示缓存', async () => {
    core.loadThumb.mockResolvedValue(pix(2, 1));
    const loader = createAppComicLoader(fakePlatform());

    const url = await loader.loadThumb(LOCAL_REF);

    expect(url).toBe('blob:sheet-1');
    expect(core.loadThumb).toHaveBeenCalledTimes(1);
    const [ref, edge] = core.loadThumb.mock.calls[0]!;
    expect(ref).toMatchObject({ kind: 'Local', id: 'p1' });
    // Kotlin 默认 edge = 220：由 core 缺省参数承担，适配器不另传
    expect(edge).toBeUndefined();
    expect(core.loadForDisplay).not.toHaveBeenCalled();
  });

  it('loadCropPreview 走同一个 previewCache，但用默认 Geometry()/Toning()', async () => {
    core.loadPreview.mockResolvedValue(pix());
    const loader = createAppComicLoader(fakePlatform());
    emitGutter(0.42);

    const url = await loader.loadCropPreview(LOCAL_REF);

    expect(url).toBe('blob:sheet-1');
    expect(core.loadPreview).toHaveBeenCalledTimes(1);
    const [ref, geo, tone] = core.loadPreview.mock.calls[0]!;
    expect(ref).toMatchObject({ kind: 'Local' });
    expect(geo).toEqual({
      half: 'FULL',
      splitPosition: 0.5,
      rotationDeg: 0,
      cropMode: 'OFF',
      manualCrop: null,
    });
    expect(tone).toMatchObject({
      brightness: 0,
      contrast: 0,
      saturation: 0,
      hue: 0,
      gamma: 1,
      sharpen: 0,
      shadow: 0,
      bw: false,
      enhanceMode: 'OFF',
      enhanceStrength: 60,
    });
    expect(core.loadForDisplay).not.toHaveBeenCalled();
  });

  it('返回形状：core 解码失败（null）时三个方法都返回 null，且不抛', async () => {
    core.loadPreview.mockResolvedValue(null);
    core.loadThumb.mockResolvedValue(null);
    const loader = createAppComicLoader(fakePlatform());

    await expect(loader.loadPreview(LOCAL_REF, config())).resolves.toBeNull();
    await expect(loader.loadThumb(LOCAL_REF)).resolves.toBeNull();
    await expect(loader.loadCropPreview(LOCAL_REF)).resolves.toBeNull();
  });

  it('bitmap/缓存语义：同一 PixImage 复用同一 URL，不同位图得到不同 URL', async () => {
    const shared = pix();
    const other = pix(3, 3);
    core.loadPreview.mockResolvedValue(shared);
    core.loadThumb.mockResolvedValue(other);
    const loader = createAppComicLoader(fakePlatform());

    const first = await loader.loadPreview(LOCAL_REF, config());
    const second = await loader.loadPreview(LOCAL_REF, config({ filterBrightness: 40 }));
    const thumb = await loader.loadThumb(LOCAL_REF);

    expect(first).toBe('blob:sheet-1');
    // 同一 PixImage（core 预览缓存命中返回同一实例）→ 复用现有 objectURL，不重复编码
    expect(second).toBe(first);
    // 缩略图是另一个位图 → 独立 URL（缓存分家，但都挂在适配器的 bitmap 映射上）
    expect(thumb).toBe('blob:sheet-2');
  });
});
