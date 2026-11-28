import { readFileSync, writeFileSync } from 'node:fs';
const f = 'src/core/parser/comicParser.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 1) deps 加 pdfPort
const before = [
  'export interface ComicImportDeps {',
  '  fs: FileSystemApi;',
  '  /** App files root (Android `context.filesDir`). */',
  '  filesDir: string;',
  '  bookDao: ComicBookDao;',
  '}',
].join(eol);
if (!s.includes(before)) throw new Error('deps interface anchor missing');
const after = [
  'export interface ComicImportDeps {',
  '  fs: FileSystemApi;',
  '  /** App files root (Android `context.filesDir`). */',
  '  filesDir: string;',
  '  bookDao: ComicBookDao;',
  '  /**',
  '   * PDF 逐页栅格化（Android `android.graphics.pdf.PdfRenderer`）。',
  '   *',
  '   * `ComicParser.kt:52-70` 的 pdf 分支依赖它；缺省时 `.pdf` 导入会抛',
  '   * `PDF_RENDER_UNAVAILABLE`（不是静默跳过，也不是伪造空页）。',
  '   * iOS 由 `platform/ios-native/pdfRender.ts` 的 `NativePdfRender`（PDFKit）提供，',
  '   * Web 由 `platform/web/webPdfRender.ts` 的显式不可用实现提供。',
  '   */',
  '  pdf?: PdfRenderPort | undefined;',
  '}',
].join(eol);
s = s.replace(before, after);

// 2) import type
s = s.replace(
  "import type { FileSystemApi } from '@platform/interfaces';",
  "import type { FileSystemApi, PdfRenderPort } from '@platform/interfaces';",
);

writeFileSync(f, s, 'utf8');
console.log('deps patched');
