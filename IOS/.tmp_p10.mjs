import { readFileSync, writeFileSync } from 'node:fs';

// web-mock
let w = readFileSync('src/platform/web-mock/index.ts', 'utf8');
let weol = w.includes('\r\n') ? '\r\n' : '\n';
if (!w.includes('appInfo:')) throw new Error('web-mock appInfo missing');
w = w.replace(
  /^([ \t]*)appInfo: ([^\n,]+),$/m,
  (m, indent, value) => [
    `${indent}appInfo: ${value},`,
    `${indent}/**`,
    `${indent} * PDF 逐页栅格化：Web 侧**显式不可用**（浏览器不暴露 PDF 栅格化 API）。`,
    `${indent} * 缺失时交给 \`platform/web/webPdfRender.ts\` 抛 \`PDF_RENDER_UNAVAILABLE\`，`,
    `${indent} * 不静默返回空页、也不伪造推理。`,
    `${indent} */`,
    `${indent}pdfRender: createWebPdfRenderPort(),`,
  ].join(weol),
);
// import
const wImp = w.indexOf("from '@platform/capabilities'");
if (wImp !== -1) {
  const start = w.lastIndexOf('\n', wImp) + 1;
  w = w.slice(0, start) + "import { createWebPdfRenderPort } from '@platform/web/webPdfRender';" + weol + w.slice(start);
} else {
  w = w.replace(
    "import type { PlatformBundle } from '@platform/index';",
    "import type { PlatformBundle } from '@platform/index';" + weol + "import { createWebPdfRenderPort } from '@platform/web/webPdfRender';",
  );
}
writeFileSync('src/platform/web-mock/index.ts', w, 'utf8');

// ios-native
let n = readFileSync('src/platform/ios-native/index.ts', 'utf8');
const neol = n.includes('\r\n') ? '\r\n' : '\n';
if (!n.includes('appInfo:')) throw new Error('ios-native appInfo missing');
n = n.replace(
  /^([ \t]*)appInfo: ([^\n,]+),$/m,
  (m, indent, value) => [
    `${indent}appInfo: ${value},`,
    `${indent}/**`,
    `${indent} * PDF 逐页栅格化：\`ReaderPdf\` 原生插件（PDFKit \`PDFPage.thumbnail(of:for:)\`）。`,
    `${indent} * 逐值对齐 \`ComicParser.kt:52-70\`（页数上限 10000 / scale 公式 / JPEG q85）。`,
    `${indent} */`,
    `${indent}pdfRender: new NativePdfRender(),`,
  ].join(neol),
);
n = n.replace(
  "import type { PlatformBundle } from '@platform/index';",
  "import type { PlatformBundle } from '@platform/index';" + neol + "import { NativePdfRender } from './pdfRender';",
);
writeFileSync('src/platform/ios-native/index.ts', n, 'utf8');
console.log('both factories patched');
