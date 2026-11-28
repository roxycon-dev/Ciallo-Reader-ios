import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-all.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const before = [
  "const SEED_BOOKS = [",
  "  ['alice.epub', 'application/epub+zip'],",
  "  ['Ciallo Listening Demo.txt', 'text/plain'],",
  "  ['Ciallo Comic Demo.cbz', 'application/zip'],",
  '];',
].join(eol);
if (!s.includes(before)) throw new Error('SEED_BOOKS anchor missing');
const after = [
  'const SEED_BOOKS = [',
  "  ['alice.epub', 'application/epub+zip'],",
  "  ['Ciallo Listening Demo.txt', 'text/plain'],",
  "  ['Ciallo Comic Demo.cbz', 'application/zip'],",
  '  /*',
  '   * Android 模拟器上那本漫画的原文件（`adb pull /sdcard/Download/…`）。',
  '   * 加进来是为了让 `12-comic` 的**页面区**也可对拍 —— 上一轮两侧是不同漫画，',
  '   * 页面区 Δ 无论多少都无意义（读的是两张不同的画）。',
  '   */',
  "  ['Pepper and Carrot - Potion of Flight.cbz', 'application/zip'],",
  '];',
].join(eol);
writeFileSync(f, s.replace(before, after), 'utf8');
console.log('comic seed added');
