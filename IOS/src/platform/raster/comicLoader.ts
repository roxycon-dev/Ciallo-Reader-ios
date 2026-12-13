import { ComicPageLoader } from '@core/comic/comicPageLoader';
import type { PageSource } from '@core/comic/comicPageLoader';
import { RectF, type ComicPageRef as CorePage } from '@core/comic/comicPortTypes';
import {
  effectiveRotation,
  effectiveSplitPosition,
  toneOf,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
  type ComicSizeInfo,
} from '@core/comic/comicReaderCore';
import type { PixImage } from '@core/comic/comicPixOps';
import {
  DEFAULT_GEOMETRY,
  DEFAULT_TONING,
  detectCenterGutterDetail,
  process,
  type Geometry,
  type Toning,
} from '@core/comic/comicImagePipeline';
import { probeImageSize } from '@core/parser/imageBytes';
import { encode } from 'fast-png';
import type { NetworkStatus } from '@platform/interfaces';
import type { PlatformBundle } from '@platform/index';
import {
  createMobileMangaJaNaiEnhancer,
  refreshMangaJaNaiFullAvailability,
  refreshMangaJaNaiMobileAvailability,
  type MobileMangaJaNaiEnhancer,
} from '@platform/ios-native/mangaJaNaiNative';
import { referencePixOps } from './pixCodec';
import { RasterProcessor } from './processor';
import { requestSourceMedia } from '@platform/sourceMediaHttp';

const refOf = (ref: ComicPageRef): CorePage => ref.kind === 'LOCAL'
  ? { ...ref, kind: 'Local' } : { ...ref, kind: 'Remote' };

export function rgbaOf(image: PixImage): Uint8Array {
  const rgba = new Uint8Array(image.width * image.height * 4);
  for (let i = 0; i < image.data.length; i++) {
    const pixel = image.data[i]!;
    rgba[i * 4] = pixel >>> 16 & 255; rgba[i * 4 + 1] = pixel >>> 8 & 255;
    rgba[i * 4 + 2] = pixel & 255; rgba[i * 4 + 3] = pixel >>> 24;
  }
  return rgba;
}
async function decode(bytes: Uint8Array, edge: number): Promise<PixImage> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  try {
    const image = new Image(); image.src = url; await image.decode();
    const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale)); const height = Math.max(1, Math.round(image.naturalHeight * scale));
    if (width * height * 4 > 64 * 1024 * 1024) throw new Error('页面尺寸超过内存预算');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('无法解码漫画页面');
    context.drawImage(image, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const data = new Uint32Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = (rgba[i * 4 + 3]! << 24 | rgba[i * 4]! << 16 | rgba[i * 4 + 1]! << 8 | rgba[i * 4 + 2]!) >>> 0;
    return { width, height, data };
  } finally { URL.revokeObjectURL(url); }
}
function png(image: PixImage): Uint8Array {
  return encode({ width: image.width, height: image.height, data: rgbaOf(image), channels: 4, depth: 8 });
}

/**
 * `createAppComicLoader` 的返回形状。
 *
 * `ComicPageLoaderPort`（core，本轮不改）只声明阅读页需要的成员；三个面板预览方法
 * 是 Kotlin `ComicPageLoader` 上的独立管线，UI 侧按**结构判定**优先使用
 * （`ComicReaderPage.makeSheetLoaders` 的 `NativeSheetLoader`）。这里显式声明它们，
 * 既让适配器自身可被断言，又保持与 `ComicPageLoaderPort` 的赋值兼容。
 */
export interface AppComicLoaderPort extends ComicPageLoaderPort {
  /** 设置面板小图预览（≤540px + `previewCache`）；返回 `<img src>` URL。 */
  loadPreview(ref: ComicPageRef, config: ComicReaderConfig): Promise<string | null>;
  /** 进度缩略图（≤220px + `thumbCache`）。 */
  loadThumb(ref: ComicPageRef): Promise<string | null>;
  /** 裁边面板预览（默认几何/色调 + 小图预览缓存）。 */
  loadCropPreview(ref: ComicPageRef): Promise<string | null>;
}

/** Production adapter for the complete geometry/filter/cache pipeline. */
export function createAppComicLoader(platform: PlatformBundle, options: {
  fetchRemote?: (url: string, headers: Record<string, string>, signal?: AbortSignal) => Promise<Uint8Array>;
  /** 覆盖原生增强缝（测试/宿主装配）；默认用 `platform.fs` + `ReaderMangaModels`。 */
  enhanceFor?: () => MobileMangaJaNaiEnhancer | null;
} = {}): AppComicLoaderPort {
  const ops = referencePixOps();
  const fs = platform.fs;
  /**
   * `MANGAJANAI` / `MANGAJANAI_FULL` 两档的增强缝。
   *
   * 只有主线程能调 Capacitor 桥，所以真正的桥调用发生在 `RasterProcessor` 里
   * （worker 把已准备好的位图转回主线程，见 `raster/processor.ts`），而档位由 worker
   * 消息里的 `mode` 决定 —— 这里是**同一条**闭包，完整档不需要第二个处理器。
   * `platform.fs` 必须是 iOS 的 `Directory.Data`（== `Documents`），否则原生侧找不到
   * 作业目录。
   */
  const defaultEnhancer = (): MobileMangaJaNaiEnhancer =>
    createMobileMangaJaNaiEnhancer({ fs });
  const processor = new RasterProcessor(options.enhanceFor ?? defaultEnhancer);
  const localPath = (path: string): string => path.replace(/^file:\/\//, '');
  const read = (path: string): Promise<Uint8Array> => fs.readFile(localPath(path));
  const fetchRemote = options.fetchRemote ?? (async (url, headers, signal) => {
    const response = await requestSourceMedia(platform.http, { url, headers, method: 'GET', timeoutMs: 30_000, ...(signal ? { signal } : {}) });
    if (response.status < 200 || response.status >= 300) throw new Error(`图片加载失败：HTTP ${response.status}`);
    return response.body;
  });
  // Until the preference resolves only user-visible and local pages may start.
  // A network event must outrank a stale initial status read. Never infer Wi-Fi
  // from bandwidth (e.g. effectiveType=4g) or a failed reachability probe.
  let wifiOnly = true, ready = false, wifi = false, stopped = false, revision = 0;
  let unsubscribeNetwork: (() => void) | undefined;
  let replayWindow: (() => void) | undefined;
  const active = new Map<AbortController, string>();
  const promote = (id: string) => {
    for (const [controller, page] of active) if (page === id) active.delete(controller);
  };
  const stopPreloads = () => {
    for (const controller of active.keys()) controller.abort();
    active.clear();
  };
  const changed = (status: NetworkStatus | null) => {
    if (stopped) return;
    revision++;
    const next = status?.connected === true && status.connectionType === 'wifi';
    if (wifi === next) return;
    wifi = next;
    if (!wifi) stopPreloads();
    replayWindow?.();
  };
  const refresh = async () => {
    const before = ++revision;
    let status: NetworkStatus | null = null;
    try { status = await platform.network.getStatus?.() ?? null; } catch { /* unknown */ }
    if (before === revision) changed(status);
    return status?.connected === true && status.connectionType === 'wifi';
  };
  void import('@core/settings/settingsRepository').then(async ({ PreferencesManager, SettingsRepository }) => {
    const only = await new PreferencesManager(new SettingsRepository(platform.db)).preloadWifiOnly();
    if (stopped) return;
    wifiOnly = only;
    if (!only) { replayWindow?.(); return; }
    try { unsubscribeNetwork = await platform.network.subscribeStatus?.(changed); } catch { /* read per window */ }
    if (stopped) { unsubscribeNetwork?.(); return; }
    await refresh();
    ready = true;
  }).catch(() => { /* leave background reads disabled */ });

  const loadRemote = async (ref: Extract<CorePage, { kind: 'Remote' }>, background: boolean) => {
    const headers = { ...ref.headers, ...(ref.referer ? { Referer: ref.referer } : {}) };
    if (!background) return fetchRemote(ref.url, headers);
    // Re-check after the prefetch/decode queues and disk lookup, just before I/O.
    const controller = new AbortController();
    active.set(controller, ref.id);
    try {
      if (wifiOnly && !unsubscribeNetwork && !await refresh()) controller.abort();
      if (stopped || controller.signal.aborted || (wifiOnly && !wifi)) throw new DOMException('Preload deferred', 'AbortError');
      return await fetchRemote(ref.url, headers, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) throw new DOMException('Preload deferred', 'AbortError');
      throw error;
    } finally { active.delete(controller); }
  };
  const source: PageSource = {
    normalizedLocalCoordinates: true,
    decodeLocal: async (path, edge) => decode(await read(path), edge),
    decodeRemote: async (ref, edge, _onPreview, background = false) => ref.kind === 'Remote'
      ? decode(await loadRemote(ref, background), edge) : null,
    async probeBoundsLocal(path) {
      const bytes = await read(path);
      const bounds = probeImageSize(bytes);
      if (!bounds) return null;
      // Browser image decoders already apply EXIF. Probe through the same decoder
      // for oriented JPEGs, otherwise the header avoids allocating a full raster.
      if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        const { parseJpegExifOrientation, exifSwappedSize } = await import('@core/comic/comicPageLoader');
        const size = exifSwappedSize(bounds.width, bounds.height, parseJpegExifOrientation(bytes, Math.min(bytes.length, 1 << 20)));
        return { left: 0, top: 0, right: size.width, bottom: size.height };
      }
      return { left: 0, top: 0, right: bounds.width, bottom: bounds.height };
    },
    readFileHead: async (path, count) => (await read(path)).subarray(0, count),
    async openRegion(path) {
      const image = await decode(await read(path), 8192);
      return { width: image.width, height: image.height,
        async decodeRegion(rect, sample) {
          const crop = ops.codec.createBitmapRegion(image, rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
          return sample <= 1 ? crop : ops.codec.createScaledBitmap(crop, Math.max(1, Math.floor(crop.width / sample)), Math.max(1, Math.floor(crop.height / sample)));
        }, recycle() {} };
    },
    transformExif: async (image) => image,
    scaleTo: (image, width, height) => ops.codec.createScaledBitmap(image, width, height),
    wifiConnectedOrUnmetered: () => wifi, clearRemoteMemoryCache() {},
  };
  const directory = 'comic_processed_v1';
  const cachePath = (name: string): string => `${directory}/${name}`;
  const loader = new ComicPageLoader({ source, maxHeapBytes: 192 * 1024 * 1024,
    policy: { preloadWifiOnly: () => wifiOnly }, tasks: { run: (task) => { void task().catch(() => {}); } }, io: { run: (task) => task() },
    diskStore: {
      losslessExt: '.png', ensureDir: async () => true, nowMs: Date.now,
      async list() { const files = await fs.list(directory); const result = []; for (const name of files) result.push({ name, bytes: (await fs.readFile(cachePath(name))).length, lastModified: Number(platform.keyValue.get(`comicCache.${name}`) ?? 0) }); return result; },
      isFile: (name) => fs.exists(cachePath(name)), read: async (name) => await fs.exists(cachePath(name)) ? decode(await fs.readFile(cachePath(name)), 3200) : null,
      async encodeTmp(name, image) { await fs.writeFile(cachePath(name), png(image)); return true; },
      async publish(from, to) { await fs.writeFile(cachePath(to), await fs.readFile(cachePath(from))); await fs.delete(cachePath(from)); return true; },
      async remove(name) { await fs.delete(cachePath(name)); return true; },
      async touch(name, time) { platform.keyValue.set(`comicCache.${name}`, String(time)); },
    },
  });
  loader.processor = (image, geometry, tone) => processor.process(image, geometry, tone);
  /**
   * 设置面板的小图预览（Kotlin `loader.loadPreview`，同步 `ComicImagePipeline.process`）。
   *
   * 刻意**不**接原生增强：预览是 540px 小图、每次拖动滑杆都会重算，走一次
   * 文件往返 + 推理既慢又会让"预览有 AI 效果"这句话在没有会话的设备上失真。
   * Kotlin 的 `MANGAJANAI` 预览同样走 `MangaJaNai.enhance` 的降级路径，而本端在
   * 该档上显式抛错 —— `ComicPageLoader.loadPreview` 已捕获并回落小图原样，
   * 于是预览仍是真实的几何/滤镜效果，不会假装增强过。
   */
  loader.previewProcessor = (image, geometry, tone) => process(image, geometry, tone, ops);
  loader.probeGutter = (image) => detectCenterGutterDetail(image, ops);
  /**
   * 首次进入阅读器时顺带核对一次两档原生会话
   * （`ReaderMangaModels.mangaJaNaiMobileStatus` / `.mangaJaNaiFullStatus`），
   * 让设置面板与加载占位在用户点选前就拿到真实能力。失败静默 —— 可用性会停在
   * `false`，UI 走"增强不可用 · 已保留原图"，与探测失败语义一致。
   *
   * 完整档这一次探测只是**只读 pin 校验**：不下载、不建目录、不碰会话。真正的安装
   * 是 UI 的显式动作 `prepareMangaJaNaiFull()`。
   */
  void refreshMangaJaNaiMobileAvailability().catch(() => false);
  void refreshMangaJaNaiFullAvailability().catch(() => false);
  const bitmaps = new Map<PixImage, ComicBitmap>();
  let urlBytes = 0;
  const rendered = (image: PixImage | null): ComicBitmap | null => image ? bitmaps.get(image) ?? null : null;
  const render = (image: PixImage): ComicBitmap => {
    const cached = rendered(image); if (cached) return cached;
    const bytes = png(image);
    const bitmap = { src: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })), width: image.width, height: image.height };
    bitmaps.set(image, bitmap); urlBytes += image.data.byteLength;
    while (urlBytes > 48 * 1024 * 1024 && bitmaps.size > 1) {
      const oldest = bitmaps.keys().next().value!;
      URL.revokeObjectURL(bitmaps.get(oldest)!.src); bitmaps.delete(oldest); urlBytes -= oldest.data.byteLength;
    }
    return bitmap;
  };
  const renderOrNull = (image: PixImage | null): ComicBitmap | null => image === null ? null : render(image);
  const clear = (): void => { for (const bitmap of bitmaps.values()) URL.revokeObjectURL(bitmap.src); bitmaps.clear(); urlBytes = 0; };
  let sizes: Readonly<Record<string, ComicSizeInfo>> = {};
  const listeners = new Set<(value: Readonly<Record<string, ComicSizeInfo>>) => void>();
  const unsubscribe = loader.onSizesChanged((values) => {
    sizes = Object.fromEntries([...values].map(([id, size]) => [id, { ...size, gutter: size.gutter ?? null, gutterPos: size.gutterPos ?? null }]));
    for (const listener of listeners) listener(sizes);
  });
  /**
   * 面板预览的色调：原生两档在预览里降级为 `OFF`。
   *
   * `ComicPageLoader.loadPreview` 走的是 `loader.processor`（这里 = `RasterProcessor`），
   * 而后者对 `MANGAJANAI` / `MANGAJANAI_FULL` 会真的去调原生桥 —— 540px 的实时滑杆
   * 预览不该为一次拖动写作业目录、跑推理。预览只保留**其余允许档位**（锐化/线条/
   * 超分等）与全部滤镜；两档原生增强在预览里等价于未增强，正式阅读仍走原生的
   * `loadForDisplay`，不受影响。
   */
  const previewToning = (tone: Toning): Toning =>
    tone.enhanceMode === 'MANGAJANAI' || tone.enhanceMode === 'MANGAJANAI_FULL'
      ? { ...tone, enhanceMode: 'OFF' }
      : tone;
  /**
   * 设置面板小图预览（Kotlin `loader.loadPreview`，小图 ≤540px + 独立 `previewCache`）。
   *
   * 几何/色调从 `config` 逐字段派生，与 `ComicReaderPage.makeSheetLoaders` 的退化
   * 分支保持同一公式（`effectiveSplitPosition` / `effectiveRotation` / `toneOf`），
   * 但走 core 的专用预览管线：不重处理全尺寸页、不挤占主缓存、不做原生增强。
   */
  const loadPreview = async (ref: ComicPageRef, config: ComicReaderConfig): Promise<string | null> => {
    const geometry: Geometry = {
      half: 'FULL',
      splitPosition: effectiveSplitPosition(config, sizes[ref.id]?.gutterPos ?? null),
      rotationDeg: effectiveRotation(config.bookRotation, 0),
      cropMode: config.cropMode,
      manualCrop: config.manualCrop,
    };
    return renderOrNull(await loader.loadPreview(refOf(ref), geometry, previewToning(toneOf(config))))?.src ?? null;
  };
  /** 进度缩略图（Kotlin `loader.loadThumb(ref)`，`edge = 220` + 独立 `thumbCache`）。 */
  const loadThumb = async (ref: ComicPageRef): Promise<string | null> =>
    renderOrNull(await loader.loadThumb(refOf(ref)))?.src ?? null;
  /**
   * 裁边面板预览（Kotlin `loader.loadPreview(page, Geometry(), Toning())`）：
   * **默认**几何/色调，与设置面板的实时预览不同，且同样走小图预览缓存。
   */
  const loadCropPreview = async (ref: ComicPageRef): Promise<string | null> =>
    renderOrNull(await loader.loadPreview(refOf(ref), DEFAULT_GEOMETRY, DEFAULT_TONING))?.src ?? null;
  return {
    loadPreview,
    loadThumb,
    loadCropPreview,
    peekProcessed: (key) => rendered(loader.peekProcessed(key)), peekReadingPreview: (key) => rendered(loader.peekReadingPreview(key)),
    async loadForDisplay(request) {
      if (request.visible) promote(request.ref.id);
      const result = await loader.loadForDisplay(refOf(request.ref), request.cacheKey, request.geometry, request.tone, request.visible);
      return render(result.bitmap);
    },
    async decodeRegion(ref, rect, tag) { const result = await loader.decodeRegion(refOf(ref), new RectF(rect.left, rect.top, rect.right, rect.bottom), 2800, tag); return result ? render(result) : null; },
    preloadWindow(entries, tone) {
      for (const entry of entries) if (entry.visible) promote(entry.ref.id);
      replayWindow = () => loader.preloadWindow(entries.map((entry) => ({ ...entry, ref: refOf(entry.ref), geo: entry.geometry })), tone);
      replayWindow();
      if (ready && wifiOnly && !wifi && !unsubscribeNetwork) void refresh();
    },
    replaceProcessed() { throw new Error('译文位图必须通过翻译协调器提交'); },
    evictProcessed: (key) => { loader.evictProcessed(key); },
    async probeSizes(pages) { loader.probeSizes(pages.map(refOf)); },
    clearProcessedCache: () => { loader.clearProcessedCache(); clear(); },
    shutdown() {
      stopped = true; replayWindow = undefined; unsubscribeNetwork?.(); stopPreloads();
      loader.shutdown(); processor.close(); unsubscribe(); clear(); listeners.clear();
    },
    sizes: () => sizes, subscribeSizes(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
