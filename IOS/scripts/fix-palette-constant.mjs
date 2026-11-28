/** 把 ThemePalettePage.tsx 的 surfaceContainerHighest 常量改成 1.6.6 的 Theme.kt 值。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'src', 'ui', 'pages', 'ThemePalettePage.tsx');
const WRITE = process.argv.includes('--write');

let text = fs.readFileSync(file, 'utf8');
const before = text;

text = text.replace(
  "export const SURFACE_CONTAINER_HIGHEST_LIGHT = '#E6E0E9';",
  [
    '// Theme.kt:95 surfaceContainerHighest = Color(0xFFE5E1D7)（1.6.6）',
    "export const SURFACE_CONTAINER_HIGHEST_LIGHT = '#E5E1D7';",
  ].join('\n'),
);
text = text.replace(
  "export const SURFACE_CONTAINER_HIGHEST_DARK = '#36343B';",
  [
    '// Theme.kt:115 surfaceContainerHighest = Color(0xFF3A3A3A)（1.6.6）',
    "export const SURFACE_CONTAINER_HIGHEST_DARK = '#3A3A3A';",
  ].join('\n'),
);
text = text.replace(
  ' *      `surfaceContainerHighest` = `#E6E0E9`（暗色 `#36343B`）',
  ' *      `surfaceContainerHighest` = `#E5E1D7`（暗色 `#3A3A3A`）—— Theme.kt:95 / :115',
);

if (text === before) {
  console.error('MISS 未匹配到目标常量');
  process.exit(1);
}
if (WRITE) {
  fs.writeFileSync(file, text, 'utf8');
  console.log('OK   已按 Theme.kt:95/:115 更新 surfaceContainerHighest');
} else {
  console.log('（未加 --write，未落盘）');
}
