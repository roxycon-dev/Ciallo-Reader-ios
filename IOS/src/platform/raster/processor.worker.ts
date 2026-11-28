/**
 * processor.worker.ts — CPU 增强 worker。
 *
 * 管线本体是 core 的异步入口 `processWithMobileMangaJaNai(src, geo, tone, ops, enhance)`：
 * 几何 → LUT → 色矩阵 →（`MANGAJANAI` / `MANGAJANAI_FULL` 档）注入的增强 → 常规锐化。
 * 对其余档位它与同步 `process` 逐位相同，因此这里**只保留一个入口**，不按档位分叉
 * 两套内核；两档原生模式的区分只是消息里的一个 `mode` 字段。
 *
 * ── 为什么增强要绕回主线程 ────────────────────────────────────────────────────────
 * 增强只由原生会话执行（`ReaderMangaModels.enhanceMangaJaNaiMobile` /
 * `.enhanceMangaJaNaiFull`），而 Capacitor 桥只存在于 WKWebView 的主线程：worker 里
 * `registerPlugin` 的 proxy 没有 handler，调用会 reject 或永久挂起。所以这里的
 * `enhance` 是一次**消息往返**：
 *
 *   worker ─'enhance'（位图 + mode 转移给主线程）→ 主线程（写文件 + 调桥 + 读文件）
 *   worker ←'enhanced' / 'enhanceFailed'─ 主线程
 *
 * 重活（LUT / 色矩阵 / 锐化）仍在 worker，桥只在主线程被调用一次。
 * 「worker 里绝不调桥」由这个文件的结构成立：它没有、也不能 import 任何 ios-native 模块。
 */
import { processWithMobileMangaJaNai } from '@core/comic/comicImagePipeline';
import { readFlat } from '@core/comic/anime4KCnn';
import type { Geometry, NativeEnhanceMode, Toning } from '@core/comic/comicImagePipeline';
import type { PixImage } from '@core/comic/comicPixOps';
import { referencePixOps } from './pixCodec';
import restore from '../../../public/comic/anime4k_restore_s.json';
import upscale from '../../../public/comic/anime4k_upscale_s.json';

const ops = { ...referencePixOps(), cnn: { restore: readFlat(new Float32Array(restore)), upscale: readFlat(new Float32Array(upscale)) } };

/* ── 主线程 ⇄ worker 协议（`processor.ts` 只用 `import type` 引这些形状）────────── */

/** 主线程 → worker：一次完整的管线请求。 */
export interface RasterRequest {
  readonly kind: 'process';
  readonly id: number;
  readonly image: PixImage;
  readonly geometry: Geometry;
  readonly tone: Toning;
}

/**
 * worker → 主线程：请主线程执行一次原生增强（`image.data.buffer` 已转移）。
 *
 * `mode` 是**唯一**的档位判别：主线程据此选 `enhanceMangaJaNaiMobile` 或
 * `enhanceMangaJaNaiFull`。两档共用主线程侧的作业目录/文件契约，因此不需要第二套
 * 消息类型，也不需要第二个 `kind`。
 */
export interface RasterEnhanceRequest {
  readonly kind: 'enhance';
  /** 管线请求 id。 */
  readonly id: number;
  /** 增强子请求 id；响应必须回填同一个值。 */
  readonly request: number;
  readonly image: PixImage;
  /** 已归一化到 0..1 的强度。 */
  readonly strength: number;
  /** `'MANGAJANAI'` = 手机档，`'MANGAJANAI_FULL'` = 完整档。 */
  readonly mode: NativeEnhanceMode;
}

/** 主线程 → worker：增强成功（位图已转移回来）。 */
export interface RasterEnhanceResult {
  readonly kind: 'enhanced';
  readonly request: number;
  readonly image: PixImage;
}

/** 主线程 → worker：增强失败（不可用 / 原生报错都走这里）。 */
export interface RasterEnhanceFailure {
  readonly kind: 'enhanceFailed';
  readonly request: number;
  readonly message: string;
}

/** worker → 主线程：管线结果。 */
export interface RasterResponse {
  readonly kind: 'done';
  readonly id: number;
  readonly result?: PixImage;
  readonly error?: string;
}

/** 主线程发给 worker 的消息。 */
export type RasterInbound = RasterRequest | RasterEnhanceResult | RasterEnhanceFailure;
/** worker 发给主线程的消息。 */
export type RasterOutbound = RasterEnhanceRequest | RasterResponse;

/* ── 增强往返 ─────────────────────────────────────────────────────────────────── */

interface PendingEnhance {
  readonly resolve: (image: PixImage) => void;
  readonly reject: (error: Error) => void;
}

const pending = new Map<number, PendingEnhance>();
let enhanceSequence = 0;

function requestEnhance(
  id: number,
  image: PixImage,
  strength: number,
  mode: NativeEnhanceMode,
): Promise<PixImage> {
  const request = (enhanceSequence += 1);
  return new Promise<PixImage>((resolve, reject) => {
    pending.set(request, { resolve, reject });
    const message: RasterEnhanceRequest = { kind: 'enhance', id, request, image, strength, mode };
    // 转移所有权而不是复制：大页的 ARGB 是几十 MB。`image` 是主线程那份的克隆，
    // 由本 worker 独占，所以转移不会影响调用方的位图。
    self.postMessage(message, { transfer: [image.data.buffer] });
  });
}

/* ── 主入口 ───────────────────────────────────────────────────────────────────── */

function fail(id: number, error: unknown): void {
  const response: RasterResponse = {
    kind: 'done',
    id,
    error: error instanceof Error ? error.message : '图像处理失败',
  };
  self.postMessage(response);
}

async function run(request: RasterRequest): Promise<void> {
  const { id, image, geometry, tone } = request;
  try {
    const result = await processWithMobileMangaJaNai(
      image, geometry, tone, ops, (prepared, strength, mode) =>
        requestEnhance(id, prepared, strength, mode));
    const response: RasterResponse = { kind: 'done', id, result };
    self.postMessage(response, { transfer: [result.data.buffer] });
  } catch (error) {
    fail(id, error);
  }
}

self.onmessage = (event: MessageEvent<RasterInbound>): void => {
  const message = event.data;
  switch (message.kind) {
    case 'process':
      void run(message);
      return;
    case 'enhanced': {
      const awaiting = pending.get(message.request);
      pending.delete(message.request);
      // 没有在等的请求（主线程在超时之后才回复）就丢弃，不回灌任何像素。
      awaiting?.resolve(message.image);
      return;
    }
    case 'enhanceFailed': {
      const awaiting = pending.get(message.request);
      pending.delete(message.request);
      awaiting?.reject(new Error(message.message));
      return;
    }
  }
};
