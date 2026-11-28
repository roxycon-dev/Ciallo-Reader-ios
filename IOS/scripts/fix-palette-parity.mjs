/**
 * 修正 `themePaletteScreenParity.test.ts` 里 surfaceContainerHighest 的旧值。
 *
 * `Theme.kt:95`  `surfaceContainerHighest = Color(0xFFE5E1D7)`
 * `Theme.kt:115` `surfaceContainerHighest = Color(0xFF3A3A3A)`
 *
 * 测试此前断言 `#E6E0E9` / `#36343B` —— 那是 M3 baseline 的默认值，
 * 1.6.6 的 `Theme.kt` 已显式覆写。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'tests', 'parity', 'themePaletteScreenParity.test.ts');
const WRITE = process.argv.includes('--write');

let text = fs.readFileSync(file, 'utf8');
const before = text;

text = text.replace(
  "    expect(SURFACE_CONTAINER_HIGHEST_LIGHT).toBe('#E6E0E9');",
  [
    '    // Theme.kt:95 surfaceContainerHighest = Color(0xFFE5E1D7)',
    "    expect(SURFACE_CONTAINER_HIGHEST_LIGHT).toBe('#E5E1D7');",
  ].join('\n'),
);
text = text.replace(
  "    expect(SURFACE_CONTAINER_HIGHEST_DARK).toBe('#36343B');",
  [
    '    // Theme.kt:115 surfaceContainerHighest = Color(0xFF3A3A3A)',
    "    expect(SURFACE_CONTAINER_HIGHEST_DARK).toBe('#3A3A3A');",
  ].join('\n'),
);

if (text === before) {
  console.error('MISS 未匹配');
  process.exit(1);
}
if (WRITE) {
  fs.writeFileSync(file, text, 'utf8');
  console.log('OK   已按 Theme.kt:95/:115 修正 parity 断言');
} else {
  console.log('（未加 --write，未落盘）');
}
