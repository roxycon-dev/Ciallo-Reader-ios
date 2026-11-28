import { readFileSync, writeFileSync } from 'node:fs';
const f = process.argv[2];
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// ① 缩放：Kotlin minOf(1080f/w, 1920f/h, 2f)
const oldScale = '                        let scale = min(2, 2240 / max(bounds.width, bounds.height))';
const newScale = [
  '                        // Kotlin ComicParser.kt:58 `val scale = minOf(1080f / page.width, 1920f / page.height, 2f)`',
  '                        // ——三档取最小，逐值对齐；不是 min(2, 长边归一)。',
  '                        let scale = min(1080 / bounds.width, 1920 / bounds.height, 2)',
].join(eol);
if (!s.includes(oldScale)) throw new Error('scale anchor missing');
s = s.replace(oldScale, newScale);

// ② JPEG 85
const oldQ = 'guard let data = image.jpegData(compressionQuality: 0.9) else';
const newQ = [
  '// Kotlin ComicParser.kt:66 `bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)`',
  '                        guard let data = image.jpegData(compressionQuality: 0.85) else',
].join(eol);
if (!s.includes(oldQ)) throw new Error('quality anchor missing');
s = s.replace(oldQ, newQ);

// ③ 页数文案
const oldMsg = 'guard document.pageCount > 0, document.pageCount <= 10000 else { call.reject("PDF 页数不在支持范围内"); return }';
const newMsg = [
  '// Kotlin ComicParser.kt:58 `require(renderer.pageCount <= 10_000) { tr("PDF页数超过安全上限") }`',
  '            guard document.pageCount > 0 else { call.reject("PDF 没有可阅读的页面"); return }',
  '            guard document.pageCount <= 10000 else { call.reject("PDF页数超过安全上限"); return }',
].join(eol);
if (!s.includes(oldMsg)) throw new Error('pages anchor missing');
s = s.replace(oldMsg, newMsg);

writeFileSync(f, s, 'utf8');
console.log('swift patched:', f);
