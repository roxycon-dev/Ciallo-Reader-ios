/**
 * Web 侧的 `PdfRenderPort` 实现 —— **显式不可用**。
 *
 * `data/ComicParser.kt:52-70` 的 PDF 分支依赖 `android.graphics.pdf.PdfRenderer`：
 * 逐页建 ARGB_8888 位图、擦白底、`render(bitmap, null, null, RENDER_MODE_FOR_DISPLAY)`、
 * 压 JPEG q85。Web 侧没有等价能力：
 *
 *   · `<embed type="application/pdf">` / `<iframe>` 能**显示** PDF，但拿不到像素，
 *     也无法把某一页转成 JPEG 字节 —— 跨源/跨插件边界，没有任何 API 可读；
 *   · 浏览器不暴露页面栅格化 API（`Canvas` 只能画已解码的 `ImageBitmap`，
 *     PDF 不在 `createImageBitmap` 支持的 MIME 里）；
 *   · 引入 pdf.js 属于**新增第三方依赖**（且要 vendor 数 MB 的 worker + 字体），
 *     本工程的既有惯例是「平台能力走端口，缺失则显式抛错」，见 `createStatusBarPort`。
 *
 * 因此这里**显式抛错**，不静默返回空页、也不伪造推理。iOS 侧由
 * `ReaderPdfPlugin.swift`（PDFKit `PDFPage.thumbnail(of:for:)`）真实实现。
 */
import { PDF_MAX_PAGES, type PdfPageImage, type PdfPageRequest, type PdfRenderPort } from '@platform/interfaces';

export const PDF_RENDER_UNAVAILABLE =
  'PDF 页面渲染不可用：本平台没有 PdfRenderer 的等价能力（浏览器不暴露 PDF 栅格化 API）。' +
  'iOS 侧由 ReaderPdfPlugin（PDFKit）实现；Web 预览下请改用 CBZ / ZIP 导入。';

/** 页面数超过 Kotlin `require(pageCount <= 10_000)` 时的文案（`ComicParser.kt:58`）。 */
export const PDF_TOO_MANY_PAGES = 'PDF页数超过安全上限';

export function createWebPdfRenderPort(): PdfRenderPort {
  return {
    renderPages(_request: PdfPageRequest): AsyncIterable<PdfPageImage> {
      // 生成器体在**首次迭代**时才执行 —— 与「调用即抛」等价，但保留了 AsyncIterable 的契约。
      return (async function* unavailable(): AsyncGenerator<PdfPageImage> {
        void PDF_MAX_PAGES;
        throw new Error(PDF_RENDER_UNAVAILABLE);
        // 让 TS 认出这是生成器（下面一行永不执行）
        yield* [] as PdfPageImage[];
      })();
    },
  };
}
