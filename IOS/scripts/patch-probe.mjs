/** 把 probe-dom 的选择器清单改成 prism 专用。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'scripts', 'probe-dom.mjs');
let text = fs.readFileSync(file, 'utf8');
text = text.replace("'.glass-card__edge',", "'.glass-card__prism',\n    '.glass-card__bevel',");
text = text.replace(/\n    '\.glass-card__bevel',\n    '\.glass-card__bevel',/, "\n    '.glass-card__bevel',");
fs.writeFileSync(file, text, 'utf8');
console.log('patched selectors');
