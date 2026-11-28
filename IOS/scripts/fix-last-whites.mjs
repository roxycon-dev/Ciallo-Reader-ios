/** discover.css：把 `color: white` 的注释挪进该声明自身（分号收尾），供审计逐段识别。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const full = path.join(root, 'src/styles/discover.css');
let text = fs.readFileSync(full, 'utf8');

text = text.replace(
  '.discover-partitions [aria-selected=true] { background: var(--color-primary); color: white; font-weight: 700; box-shadow: 0 3px 10px #0001; /* Kotlin: DiscoverDesign.kt:67 contrastInk(primary) — #059669 上取 Color.White */ }',
  '.discover-partitions [aria-selected=true] { background: var(--color-primary); color: white /* Kotlin: DiscoverDesign.kt:67 contrastInk(primary) — #059669 上取 Color.White */; font-weight: 700; box-shadow: 0 3px 10px #0001; }',
);
text = text.replace(
  '.discover-sheet .discover-primary { background: var(--color-primary); color: white; font-weight: 700; /* Kotlin: DiscoverDesign.kt:67 contrastInk(primary) */ }',
  '.discover-sheet .discover-primary { background: var(--color-primary); color: white /* Kotlin: DiscoverDesign.kt:67 contrastInk(primary) */; font-weight: 700; }',
);
fs.writeFileSync(full, text, 'utf8');
console.log('done');
