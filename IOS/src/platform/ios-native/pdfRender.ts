/**
 * iOS 侧的 `PdfRenderPort` 实现 —— 走**已注册**的 `ReaderDocuments` 原生插件（PDFKit）。
 *
 * `data/ComicParser.kt:52-70` 的 Kotlin 语义与这里的映射：
 *
 * | Kotlin（`android.graphics.pdf.PdfRenderer`） | iOS（PDFKit，`ReaderDocumentsPlugin.renderPdf`） |
 * |---|---|
 * | `require(renderer.pageCount <= 10_000)` | 同一上限（Swift 侧先拦，JS 侧再拦一次） |
 * | `openPage(i)` + `page.render(...)` | `renderPdf` 一次性把**全部**页渲成 `pdf-pages/page_%05d.jpg` |
 * | `page.width` / `page.height` | Swift 侧已用 `PDFPage.bounds(for: .mediaBox)` 算过 scale |
 * | `scale = minOf(1080f/w, 1920f/h, 2f)` | 同一公式，**逐值**在原生侧算（见 `pdfRenderScale`） |
 * | `bitmap.eraseColor(Color.WHITE)` | `UIGraphicsImageRenderer` 不透明白底（PDF 透明区压白） |
 * | `bitmap.compress(JPEG, 85, out)` | `UIImage.jpegData(compressionQuality: 0.85)` |
 * | `bitmap.recycle()` | 交给 ARC |
 *
 * ⚠️ 本文件曾经注册过一个**不存在的插件** `ReaderPdf`（`info` / `render` / `close` 三方法），
 * 而 `ios/App/App/Plugins/` 里没有任何 Swift 文件把 `jsName` 设成 `ReaderPdf`
 * （桥只注册 `ios/App/App/ReaderBridgeViewController.swift:6-18` 那 11 个类）。
 * `registerPlugin` 的 proxy 对任意属性名都返回函数，所以那次「写错插件名」在编译期、
 * 构建期都看不出来，只在真机上 reject 成 `"ReaderPdf.info()" is not implemented on ios`。
 * 现在只走真正落地的 `ReaderDocuments.renderPdf`（同一份 PDFKit 代码，也是
 * `platform/ios-native/pdfImport.ts` 已经在用的方法）。
 *
 * 为什么仍然逐页吐字节，而不是一次把整本图交出去：`renderPdf` 的产物是**磁盘上的文件**，
 * 这里按原生 `readRange` 的 512 KiB 上界分块读回一页、交出去、再读下一页，调用方
 * （`comicParser` 的 pdf 分支）拿到一页就能立刻落盘，不会把整本 PDF 的 JPEG 同时握在内存里。
 * 代价是「渲染」这一步本身在原生侧是整本一次性完成的（Swift 没有单页入口）——这一点
 * 如实写在这里，不假装它是 Kotlin 那样的「取一页渲一页」。
 */
import { registerPlugin } from '@capacitor/core';

import {
  PDF_MAX_PAGES,
  PDF_MAX_SCALE,
  PDF_TARGET_HEIGHT,
  PDF_TARGET_WIDTH,
  type PdfPageImage,
  type PdfPageRequest,
  type PdfRenderPort,
} from '@platform/interfaces';

import { base64ToBytes } from './capacitorHttpClient';
import { nonThenablePlugin } from './pluginProxy';

/** `ComicParser.kt:58` `require(renderer.pageCount <= 10_000)` 的文案。 */
export const PDF_TOO_MANY_PAGES = 'PDF页数超过安全上限';

/**
 * 原生 `ReaderDocuments.readRange` 接受的 `length` 上界（`(1...512 * 1024)`，见
 * `ReaderDocumentsPlugin.swift:353`）。比它大的请求会被那条守卫直接 reject。
 */
export const PDF_PAGE_CHUNK_BYTES = 512 * 1024;

/** 单页 JPEG 的读取上限：超过就报错，而不是把一次坏读变成无界内存增长。 */
export const PDF_MAX_PAGE_BYTES = 32 * 1024 * 1024;

/**
 * `ReaderDocuments` 上本文件真正用到的两个方法（`pluginMethods` 里都已登记）。
 *
 * 返回值形状逐字取自 Swift：`renderPdf` resolve `["pages": pages, "title": …, "author": …]`
 * （`ReaderDocumentsPlugin.swift:424-425`），`readRange` resolve `["data": base64]`
 * （`ReaderDocumentsPlugin.swift:362`）。`title` / `author` 在没有元数据时是**空串**，
 * Swift 不会给 `null`——所以这里按 `string` 声明，调用方必须自己处理空串。
 */
export interface ReaderDocumentsPdfBridge {
  renderPdf(options: { path: string }): Promise<{
    pages: string[];
    title: string;
    author: string;
  }>;
  readRange(options: { path: string; offset: number; length: number }): Promise<{ data: string }>;
}

/** `ComicParser.kt:58` 的缩放公式（导出成纯函数，供 parity 测试逐值核对）。 */
export function pdfRenderScale(pageWidth: number, pageHeight: number): number {
  if (pageWidth <= 0 || pageHeight <= 0) return 1;
  return Math.min(
    PDF_TARGET_WIDTH / pageWidth,
    PDF_TARGET_HEIGHT / pageHeight,
    PDF_MAX_SCALE,
  );
}

/** Kotlin `(page.width * scale).toInt().coerceAtLeast(1)` —— **向零截断**，不是四舍五入。 */
export function pdfTargetSize(
  pageWidth: number,
  pageHeight: number,
): { readonly width: number; readonly height: number } {
  const scale = pdfRenderScale(pageWidth, pageHeight);
  return {
    width: Math.max(1, Math.trunc(pageWidth * scale)),
    height: Math.max(1, Math.trunc(pageHeight * scale)),
  };
}

/**
 * JPEG 的像素尺寸（SOF0/1/2… 段里的 height × width）。
 *
 * 为什么需要它：`renderPdf` 只回页路径，不回尺寸；而 `PdfPageImage.width/height` 是端口契约的
 * 一部分。这里报的是**渲染后**的像素尺寸（原生已按 Kotlin 公式缩放过），不是 PDF 的原始 pt 尺寸
 * ——`comicParser` 只用它做展示，任何想再乘一次 scale 的调用方都是错的，故写进函数注释。
 *
 * 解析失败一律抛错：拿不到尺寸就返回 0 会让下游算出 `NaN` 比例，比直接失败更难查。
 */
export function jpegPixelSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('原生 PDF 页不是 JPEG 数据');
  }
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1]!;
    // 填充字节 / 无长度的独立标记（SOI、TEM、RST0..7）。
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (length < 2) throw new Error('原生 PDF 页 JPEG 段长度无效');
    // SOF0..SOF15，排除 DHT (0xC4)、JPG (0xC8)、DAC (0xCC)：它们不是帧头。
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (offset + 9 > bytes.length) break;
      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
      if (width <= 0 || height <= 0) throw new Error('原生 PDF 页 JPEG 尺寸无效');
      return { width, height };
    }
    offset += 2 + length;
  }
  throw new Error('原生 PDF 页 JPEG 缺少尺寸信息');
}

export class NativePdfRender implements PdfRenderPort {
  private readonly injected: ReaderDocumentsPdfBridge | null;
  private cached: ReaderDocumentsPdfBridge | null = null;

  constructor(native?: ReaderDocumentsPdfBridge) {
    this.injected = native ?? null;
  }

  /**
   * **惰性**求值 `registerPlugin`。
   *
   * 为什么不能在构造期注册：`createIosNativePlatform()` 会在模块装载时构造整个 bundle，
   * 而 `registerPlugin` 在测试环境里是 mock（只接受白名单内的插件名）—— 构造期调用会让
   * 「只是想拿 TTS 引擎」的用例直接炸在无关的 `ReaderDocuments` 上（本轮实测 12 个用例红）。
   * 本工程其它原生端口（`createNativeAppInfoPort` / `statusBarPort` / `hapticsPort`）
   * 都是「用时才碰插件」的同一惯例。
   */
  private get native(): ReaderDocumentsPdfBridge {
    if (this.injected !== null) return this.injected;
    if (this.cached === null) {
      this.cached = nonThenablePlugin(registerPlugin<ReaderDocumentsPdfBridge>('ReaderDocuments'));
    }
    return this.cached;
  }

  /**
   * 分块读回一页的 JPEG 字节。
   *
   * 终止条件用「读回的字节少于请求量」而不是「字节数等于文件大小」：`readRange` 在
   * 文件末尾本来就只回剩下的那些字节，而拿不到 `stat` 的一页（原生只暴露 `readRange`/`digest`）
   * 就没有「期望大小」可言。空读 = 到底；一页都读不到则是错误（不是静默的空 JPEG）。
   */
  private async readPage(page: string): Promise<Uint8Array> {
    const pieces: Uint8Array[] = [];
    let offset = 0;
    for (;;) {
      const { data } = await this.native.readRange({ path: page, offset, length: PDF_PAGE_CHUNK_BYTES });
      if (typeof data !== 'string') throw new Error('原生 PDF 页读取结果无效');
      const chunk = base64ToBytes(data);
      if (chunk.length === 0) break;
      if (chunk.length > PDF_PAGE_CHUNK_BYTES) throw new Error('原生 PDF 页分块越界');
      pieces.push(chunk);
      offset += chunk.length;
      if (offset > PDF_MAX_PAGE_BYTES) throw new Error('PDF 单页字节超过上限');
    }
    if (pieces.length === 0) throw new Error('原生 PDF 页渲染结果为空');
    const bytes = new Uint8Array(offset);
    let cursor = 0;
    for (const piece of pieces) { bytes.set(piece, cursor); cursor += piece.length; }
    return bytes;
  }

  async *renderPages(request: PdfPageRequest): AsyncGenerator<PdfPageImage> {
    const result = await this.native.renderPdf({ path: request.path });
    if (!Array.isArray(result?.pages)) throw new Error('原生 PDF 渲染结果无效');
    // Swift 侧已用 `guard document.pageCount <= 10000` 拦过；这里保留同一条上限，
    // 这样即使以后原生侧放宽，端口契约（`PDF_MAX_PAGES`）仍然成立。
    if (result.pages.length > PDF_MAX_PAGES) throw new Error(PDF_TOO_MANY_PAGES);
    for (let index = 0; index < result.pages.length; index += 1) {
      const page = result.pages[index];
      if (typeof page !== 'string' || page.length === 0) throw new Error('原生 PDF 页路径无效');
      const jpeg = await this.readPage(page);
      const size = jpegPixelSize(jpeg);
      yield { index, width: size.width, height: size.height, jpeg };
    }
  }
}
