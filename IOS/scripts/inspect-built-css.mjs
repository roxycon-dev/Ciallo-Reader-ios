/** 检查构建产物里 CSS 的加载顺序与关键规则的最终生效值。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
const hrefs = [...indexHtml.matchAll(/href="([^"]+\.css)"/g)].map((m) => m[1]);
console.log('index.html CSS order:', hrefs);

let combined = '';
for (const href of hrefs) {
  const rel = href.replace(/^\//, '');
  const full = path.join(root, 'dist', rel);
  if (!fs.existsSync(full)) {
    console.log(`  MISSING ${rel}`);
    continue;
  }
  const text = fs.readFileSync(full, 'utf8');
  console.log(`  ${rel}: ${String(text.length)} bytes`);
  combined += text;
}

const rules = [
  ['glass-card 主规则', /\.glass-card\{[^}]*\}/g],
  ['glass-card__layer', /\.glass-card__layer\{[^}]*\}/g],
  ['app-tabbar-indicator', /\.app-tabbar-indicator\{[^}]*\}/g],
  ['glass-tabbar', /\.glass-tabbar\{[^}]*\}/g],
];
for (const [label, re] of rules) {
  const found = [...combined.matchAll(re)].map((m) => m[0]);
  console.log(`\n${label}（${String(found.length)} 条，按出现顺序）`);
  for (const f of found) console.log(`  ${f.slice(0, 260)}`);
}
