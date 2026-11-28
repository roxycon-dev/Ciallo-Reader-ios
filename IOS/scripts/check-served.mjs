/** 对比「服务端返回的 index.html」与「dist/index.html」是否指向同一份 JS 产物。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distIndex = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');

const grab = (html) => {
  const out = [];
  for (const m of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)) out.push(m[1]);
  return out;
};

const distAssets = grab(distIndex);
console.log('dist/index.html 引用的产物：');
for (const a of distAssets) console.log(`  ${a}`);

const res = await fetch('http://127.0.0.1:4180/');
const servedHtml = await res.text();
const servedAssets = grab(servedHtml);
console.log('\n服务端返回的产物：');
for (const a of servedAssets) console.log(`  ${a}`);

const same = distAssets.length === servedAssets.length && distAssets.every((a, i) => a === servedAssets[i]);
console.log(`\n一致？ ${same ? 'YES' : 'NO —— 服务端可能在缓存或指向旧 dist'}`);
