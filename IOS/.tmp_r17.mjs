import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/unit/platformWebMock.test.ts';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const before = "        'orientationLock'," + eol + "        'screenAwake',";
if (!s.includes(before)) throw new Error('anchor missing');
const after = [
  "        'orientationLock',",
  '        // E228：PDF 逐页栅格化。两套工厂各自实现（iOS 走 PDFKit 原生插件、',
  '        // Web 显式抛 PDF_RENDER_UNAVAILABLE），但端口名必须同时存在 —— 少了任何',
  '        // 一边，`comicParser` 的 pdf 分支就会静默走到「端口未注入」的错路。',
  "        'pdfRender',",
  "        'screenAwake',",
].join(eol);
writeFileSync(f, s.replace(before, after), 'utf8');
console.log('patched');
