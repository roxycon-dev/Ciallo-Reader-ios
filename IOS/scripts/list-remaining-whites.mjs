/** 枚举仍未登记的白（含多声明行）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');
const WHITE_RE = /#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)|(?<![-a-z.])white\b/i;

for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
  const lines = fs.readFileSync(path.join(stylesDir, file), 'utf8').split('\n');
  let selector = '';
  let inComment = false;
  lines.forEach((line, index) => {
    const t = line.trim();
    if (t.startsWith('/*')) inComment = !t.includes('*/');
    else if (inComment && t.includes('*/')) inComment = false;
    if (inComment) return;
    if (t.includes('{')) selector = t.replace(/\{$/, '').trim();
    if (!WHITE_RE.test(line) || /white-space/i.test(line)) return;
    if (t.startsWith('*') || t.startsWith('//')) return;
    if (/Kotlin:/.test(t)) return;
    // 多点：逐段打印，方便看到多声明行里的那一处
    for (const piece of t.split(';')) {
      if (!WHITE_RE.test(piece)) continue;
      if (!piece.includes(':')) continue;
      console.log(`${file}:${String(index + 1)}  ${piece.trim()}`);
      console.log(`              选择器 ${selector}`);
    }
  });
}
