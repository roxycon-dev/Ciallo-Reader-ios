import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-all.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  'const browser = await webkit.launch();',
  'const results = [];',
  '',
  'for (const screen of SCREENS) {',
  '  const result = await captureOne(browser, screen);',
  '  results.push(result);',
].join(eol);
if (!s.includes(before)) throw new Error('loop anchor missing');

const after = [
  'const browser = await webkit.launch();',
  'const results = [];',
  '',
  '/* 样书只读一次（3 本约 2.3 MB → base64 约 3.1 MB），逐屏复用。 */',
  'const payloads = seedPayloads();',
  'if (payloads.length === 0) {',
  "  console.warn('⚠️ .tmp/books 为空 —— 截图里的书架会是空态（与 Android 的 10 本不可比）');",
  '} else {',
  '  console.log(`样书 ${String(payloads.length)} 本：${payloads.map((p) => p.name).join(', ')}`);',
  '}',
  '',
  'for (const screen of SCREENS) {',
  '  const result = await captureOne(browser, screen, payloads);',
  '  results.push(result);',
].join(eol);
s = s.replace(before, after);
writeFileSync(f, s, 'utf8');
console.log('loop wired');
