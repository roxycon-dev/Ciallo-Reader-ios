// 把剩余 gap 按「归属文件」聚合成可手工处理的清单（只读）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const ledger = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/parityLedger.json'), 'utf8'));

const byOwner = new Map();
let total = 0;
for (const file of ledger.scan ?? []) {
  const gaps = (file.decls ?? []).filter((d) => d.status === 'gap');
  if (gaps.length === 0) continue;
  const owner = (file.owners ?? [])[0] ?? '(no-owner)';
  if (!byOwner.has(owner)) byOwner.set(owner, []);
  for (const g of gaps) {
    byOwner.get(owner).push({ rel: file.rel, name: g.name, line: g.line, kind: g.kind });
    total += 1;
  }
}

const rows = [...byOwner.entries()].sort((a, b) => b[1].length - a[1].length);
console.log(`gap=${total} owners=${rows.length}`);
for (const [owner, list] of rows) {
  console.log(`\n### ${owner}  (${list.length})`);
  for (const x of list) console.log(`  ${x.name} (${x.rel} L${x.line}, ${x.kind})`);
}
