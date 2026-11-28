/**
 * pdfComicParity.test.ts —— PDF 漫画导入链（E109）的三方互锁。
 *
 * 闭环判据：
 *   · Kotlin `data/ComicParser.kt:52-70` 的 `PdfRenderer` 分支逐值；
 *   · iOS 原生 `ReaderDocumentsPlugin.swift` 的 `renderPdf` 逐值；
 *   · Web/iOS 两侧的 `PdfRenderPort` 契约 + `comicParser` 的分支。
 *
 * 为什么这条链需要单独锁：PDF 的渲染不在 TS 里（原生插件 / 端口），
 * 所以「TS 侧测试全绿」不能证明它没跑偏 —— 三处 Swift 偏差（缩放公式、
 * JPEG 质量、页数文案）就是本轮从零读原文才发现的。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  PDF_MAX_PAGES,
  PDF_MAX_SCALE,
  PDF_TARGET_HEIGHT,
  PDF_TARGET_WIDTH,
} from '@platform/interfaces';
import { PDF_RENDER_UNAVAILABLE, createWebPdfRenderPort } from '@platform/web/webPdfRender';
import { PDF_TOO_MANY_PAGES, pdfRenderScale, pdfTargetSize } from '@platform/ios-native/pdfRender';

const ROOT = path.resolve(import.meta.dirname, '../..');

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r/g, '');
}

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8').replace(/\r/g, '');
}

describe('ComicParser.kt:52-70 —— PDF 分支的权威值', () => {
  const KT = kt('data/ComicParser.kt');

  it('页数上限 10_000 与文案', () => {
    expect(KT).toContain('require(renderer.pageCount <= 10_000) { tr("PDF页数超过安全上限") }');
    expect(PDF_MAX_PAGES).toBe(10_000);
    expect(PDF_TOO_MANY_PAGES).toBe('PDF页数超过安全上限');
  });

  it('缩放公式 minOf(1080/w, 1920/h, 2f)', () => {
    expect(KT).toContain('val scale = minOf(1080f / page.width, 1920f / page.height, 2f)');
    expect(PDF_TARGET_WIDTH).toBe(1080);
    expect(PDF_TARGET_HEIGHT).toBe(1920);
    expect(PDF_MAX_SCALE).toBe(2);
  });

  it('JPEG 质量 85 + 白底 + 每页 16 MiB 余量', () => {
    expect(KT).toContain('bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)');
    expect(KT).toContain('bitmap.eraseColor(Color.WHITE)');
    expect(KT).toContain('require(comicDir.usableSpace >= 16L * 1024 * 1024)');
  });

  it('原始文件与解出的页同存（分享 PDF 要保住原始字节）', () => {
    expect(KT).toContain('val original = File(comicDir, "original/${File(fileName).name.replace(');
    expect(KT).toContain('"page_$i.jpg" to file');
  });

  it('Kotlin 把 PDF 一律当漫画（LibraryViewModel 的注释就是依据）', () => {
    const VM = kt('library/LibraryViewModel.kt');
    expect(VM).toContain('// PDF 不拦——下载后由 ComicParser 逐页位图渲染，以翻页模式打开；');
    // PDF 不在「无阅读管线」的黑名单里
    expect(VM).toContain('internal val READER_UNSUPPORTED_FORMATS = setOf("kfx", "djvu", "doc", "rtf", "chm")');
  });
});

describe('iOS 原生 renderPdf 与 Kotlin 逐值对齐（本轮修掉的三处偏差）', () => {
  const SWIFT = read('ios/App/App/Plugins/ReaderDocumentsPlugin.swift');

  it('缩放是 min(1080/w, 1920/h, 2)，不是 min(2, 2240/长边)', () => {
    expect(SWIFT).toContain('let scale = min(1080 / bounds.width, 1920 / bounds.height, 2)');
    // 旧公式必须已消失
    expect(SWIFT).not.toContain('min(2, 2240 / max(bounds.width, bounds.height))');
  });

  it('JPEG 质量 0.85（Kotlin 85）', () => {
    expect(SWIFT).toContain('image.jpegData(compressionQuality: 0.85)');
    expect(SWIFT).not.toContain('compressionQuality: 0.9');
  });

  it('页数上限文案与 Kotlin 的 tr() 同字', () => {
    expect(SWIFT).toContain('call.reject("PDF页数超过安全上限")');
    expect(SWIFT).not.toContain('PDF 页数不在支持范围内');
  });

  it('白底 + 不可解锁时拒绝 + 页数 0 拒绝', () => {
    expect(SWIFT).toContain('UIColor.white.setFill()');
    expect(SWIFT).toContain('guard !document.isLocked || document.unlock(withPassword: "")');
    expect(SWIFT).toContain('guard document.pageCount > 0 else');
    expect(SWIFT).toContain('guard document.pageCount <= 10000 else');
  });

  it('逐页落盘成 page_%05d.jpg（Kotlin `page_$i.jpg` 的零填充形态）', () => {
    expect(SWIFT).toContain('String(format: "page_%05d.jpg", index + 1)');
  });
});

describe('PdfRenderPort 契约的三层接线', () => {
  it('常量从 interfaces 单点导出，两端共用', () => {
    expect(PDF_MAX_PAGES).toBe(10_000);
    expect(PDF_TARGET_WIDTH).toBe(1080);
    expect(PDF_TARGET_HEIGHT).toBe(1920);
    expect(PDF_MAX_SCALE).toBe(2);
  });

  it('Web 侧显式不可用（不静默返回空页）', async () => {
    const port = createWebPdfRenderPort();
    let caught: unknown = null;
    try {
      for await (const _page of port.renderPages({ path: 'x.pdf' })) {
        // 不应有页
      }
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe(PDF_RENDER_UNAVAILABLE);
  });

  it('pdfRenderScale 逐值等于 Kotlin minOf(1080/w, 1920/h, 2f)', () => {
    // 小图：受 2× 上限约束
    expect(pdfRenderScale(100, 100)).toBe(2);
    // 宽图：受 1080/w 约束
    expect(pdfRenderScale(2160, 100)).toBe(0.5);
    // 高图：受 1920/h 约束
    expect(pdfRenderScale(100, 3840)).toBe(0.5);
    // 典型 A4（595×842 pt）：1080/595 ≈ 1.815
    expect(pdfRenderScale(595, 842)).toBeCloseTo(1080 / 595, 10);
    // 退化输入不崩
    expect(pdfRenderScale(0, 0)).toBe(1);
  });

  it('pdfTargetSize 用 toInt 截断（不是四舍五入）', () => {
    // 595 × 1.8151... = 1080.0 → 1080；842 × 1.8151 = 1528.3 → 1528
    const a4 = pdfTargetSize(595, 842);
    expect(a4.width).toBe(1080);
    expect(a4.height).toBe(1528);
    // 100×100 @2× = 200
    expect(pdfTargetSize(100, 100)).toEqual({ width: 200, height: 200 });
    // 极小页至少 1px
    expect(pdfTargetSize(1, 1)).toEqual({ width: 2, height: 2 });
  });

  it('comicParser 的 pdf 分支存在，且缺端口时抛 PDF_RENDER_UNAVAILABLE', () => {
    const PARSER = read('src/core/parser/comicParser.ts');
    expect(PARSER).toContain("if (extension === 'pdf') {");
    expect(PARSER).toContain('pdf?: PdfRenderPort | undefined;');
    expect(PARSER).toContain('if (port === undefined) {');
    expect(PARSER).toContain('throw new Error(PDF_RENDER_UNAVAILABLE);');
    // 原始文件与页同存
    expect(PARSER).toContain("const originalDir = joinPath(comicDir, 'original');");
    expect(PARSER).toContain('for await (const page of port.renderPages({ path: originalPath })) {');
  });

  it('两个平台工厂都提供了 pdfRender', () => {
    expect(read('src/platform/web-mock/index.ts')).toContain('pdfRender: createWebPdfRenderPort()');
    expect(read('src/platform/ios-native/index.ts')).toContain('pdfRender: new NativePdfRender()');
  });
});
