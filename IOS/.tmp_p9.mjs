import { readFileSync, writeFileSync } from 'node:fs';

let s = readFileSync('src/platform/index.ts', 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// (a) PlatformBundle 加字段
s = s.replace(
  '  appInfo: AppInfoPort;' + eol + '}',
  '  appInfo: AppInfoPort;' + eol +
  '  /**' + eol +
  '   * PDF 逐页栅格化（`data/ComicParser.kt:52-70` 的 `PdfRenderer` 分支）。' + eol +
  '   *' + eol +
  '   * iOS → `platform/ios-native/pdfRender.ts`（PDFKit）；' + eol +
  '   * Web → `platform/web/webPdfRender.ts`（显式抛 `PDF_RENDER_UNAVAILABLE`）。' + eol +
  '   */' + eol +
  '  pdfRender: PdfRenderPort;' + eol + '}',
);

// (b) type export
s = s.replace(
  '  PickedFile;' + eol + '  ScreenAwakePort;',
  '  PickedFile;' + eol + '  PdfRenderPort;' + eol + '  ScreenAwakePort;',
);
s = s.replace(
  '  PickedFile,' + eol + '  ScreenAwakePort,',
  '  PdfRenderPort,' + eol + '  PickedFile,' + eol + '  ScreenAwakePort,',
);
writeFileSync('src/platform/index.ts', s, 'utf8');
console.log('bundle patched');
