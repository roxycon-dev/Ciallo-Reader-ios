/** 修正 diag 断言里最后一个暗色 surfaceContainerHighest 旧值。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'tests', 'unit', 'newSettingsScreens.test.tsx');
const WRITE = process.argv.includes('--write');

let text = fs.readFileSync(file, 'utf8');
const before = text;

text = text.replace(
  "    expect(palettePreviewSwatches(0, 0, true)[4]).toBe('#36343B');",
  [
    '    // Theme.kt:115 surfaceContainerHighest = Color(0xFF3A3A3A)（1.6.6）',
    "    expect(palettePreviewSwatches(0, 0, true)[4]).toBe('#3A3A3A');",
  ].join('\n'),
);

if (text === before) {
  console.error('MISS 未匹配');
  process.exit(1);
}
if (WRITE) {
  fs.writeFileSync(file, text, 'utf8');
  console.log('OK   已修正暗色 surfaceContainerHighest 断言');
} else {
  console.log('（未加 --write，未落盘）');
}
