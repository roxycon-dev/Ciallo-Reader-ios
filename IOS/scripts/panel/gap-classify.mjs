// 把 gap 按「能否在 TS 侧真实对位」分类，输出可执行的批次（只读）。
//
// 分类依据（对着 Kotlin 原文的形态判断，不是猜）：
//   A. 纯数据/纯算法：const、纯函数、曲线/阈值/几何 —— 可以逐字移植，优先做。
//   B. Compose 专有：@Composable、remember*、Local*、Modifier 扩展 —— Web 没有组合树，
//      只能写等价的数据/样式函数或登记 ADAPTATIONS，不能假装实现。
//   C. 类型/接口：type/class/interface —— 可以导出同名 TS 类型。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const ktRoot = path.resolve(root, '..', 'novel-reader', 'app', 'src', 'main', 'java');
const ledger = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/parityLedger.json'), 'utf8'));

const cache = new Map();
function ktLines(rel) {
  if (cache.has(rel)) return cache.get(rel);
  const abs = path.join(ktRoot, rel);
  let lines = [];
  try {
    lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
  } catch {
    lines = [];
  }
  cache.set(rel, lines);
  return lines;
}

const buckets = { pure: [], compose: [], type: [] };
let total = 0;
for (const file of ledger.scan ?? []) {
  for (const d of file.decls ?? []) {
    if (d.status !== 'gap') continue;
    total += 1;
    const lines = ktLines(file.rel);
    // 取声明行与它上面 3 行，看有没有 @Composable / @ReadOnlyComposable
    const from = Math.max(0, d.line - 4);
    const ctx = lines.slice(from, d.line).join('\n');
    const isComposable = /@Composable|@ReadOnlyComposable/.test(ctx);
    const nameCompose = /^remember[A-Z]|^Local[A-Z]|^Provide[A-Z]/.test(d.name);
    const entry = { owner: (file.owners ?? [])[0] ?? '', rel: file.rel, name: d.name, line: d.line, kind: d.kind };
    if (d.kind === 'type' || d.kind === 'class' || d.kind === 'interface') buckets.type.push(entry);
    else if (isComposable || nameCompose) buckets.compose.push(entry);
    else buckets.pure.push(entry);
  }
}

console.log(`gap total ${total}`);
console.log(`  A pure/algorithm : ${buckets.pure.length}`);
console.log(`  B compose-only   : ${buckets.compose.length}`);
console.log(`  C type/interface : ${buckets.type.length}`);

const out = path.join(root, '.tmp', 'gap-classes.json');
fs.writeFileSync(out, JSON.stringify(buckets, null, 1), 'utf8');
console.log(`wrote ${out}`);

console.log('\n=== A: pure (可逐字移植) ===');
for (const x of buckets.pure) console.log(`  ${x.owner} | ${x.name} (${x.rel} L${x.line})`);
