#!/usr/bin/env node
/**
 * make-round-tasks.mjs —— 按**真实缺口**生成一轮派发任务（tasks-gen.json）。
 *
 * 为什么不是手写：390 条 gap 分布在 153 个 Kotlin 文件里，手写任务单必然漏。
 * 这里从 `tests/fixtures/parityLedger.json` 读 gap，按「Android 文件 + 它的 iOS 归属文件」
 * 打包成互不重叠的任务；每个任务只碰自己那几个 iOS 文件，避免并发写同一个文件。
 *
 * 用法：
 *   node scripts/panel/make-round-tasks.mjs                 # 默认每包 ≤4 个文件
 *   node scripts/panel/make-round-tasks.mjs --per 3
 *   node scripts/panel/make-round-tasks.mjs --out <path>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const valueOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : null;
};
const per = Number(valueOf('--per') ?? '4');
const out = valueOf('--out') ?? path.join(process.env.TEMP ?? '.', 'ciallo-dsh-a2fb47806961458b98b867b975d0116e', 'tasks-gen.json');

const ledger = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/parityLedger.json'), 'utf8'));

/** [{ rel, owners, gapDecls: [{name, line, kind}] }] */
const files = [];
for (const file of ledger.scan ?? []) {
  const gaps = (file.decls ?? []).filter((d) => d.status === 'gap');
  if (gaps.length === 0) continue;
  files.push({ rel: file.rel, owners: file.owners ?? [], gaps });
}
files.sort((a, b) => b.gaps.length - a.gaps.length);

/**
 * 打包：**按归属文件分桶**。
 *
 * 先说为什么不用「按 Kotlin 文件归组」或「并查集连通分量」—— 两条都试过，都失败：
 *   · 顺序贪心：同一批数据上留下 154 处文件冲突（两个包改同一个 .ts）。
 *   · 并查集：`parityMisc.ts` / `designTokens.ts` / `kotlinAuthorityConstants.ts` 这类
 *     "公共归属文件"把 153 个 Kotlin 文件连成**一个** 135 文件的大团，等于没分。
 *
 * 真正的不变量是「**一个 iOS 文件只能被一个包写**」。所以这里先把每条 gap 声明
 * 指派给它的**第一归属文件**，再按归属文件分桶；一个归属文件只进一个桶 —— 冲突按构造为 0。
 * 同一 Kotlin 文件的多条声明可能落进不同桶，这没关系：声明之间彼此独立。
 */
const byOwner = new Map();
for (const file of files) {
  for (const gap of file.gaps) {
    const owner = file.owners[0] ?? `@@${file.rel}`;
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push({ rel: file.rel, gap });
  }
}

const bags = [];
let current = { owners: new Map(), decls: 0 };
for (const [owner, entries] of [...byOwner.entries()].sort((a, b) => b[1].length - a[1].length)) {
  // 一个归属文件本身就可能很大（parityMisc 有 66 条），它必须独占一个包。
  if (entries.length > per * 6) {
    if (current.owners.size > 0) {
      bags.push(current);
      current = { owners: new Map(), decls: 0 };
    }
    bags.push({ owners: new Map([[owner, entries]]), decls: entries.length });
    continue;
  }
  if (current.owners.size >= per || current.decls >= per * 8) {
    bags.push(current);
    current = { owners: new Map(), decls: 0 };
  }
  current.owners.set(owner, entries);
  current.decls += entries.length;
}
if (current.owners.size > 0) bags.push(current);

const tasks = bags.map((bag, index) => {
  const owners = [...bag.owners.keys()].filter((o) => !o.startsWith('@@'));
  const entries = [...bag.owners.values()].flat();
  const label = `g${String(index + 1).padStart(2, '0')}-${entries.length}d`;
  const declList = owners
    .map((owner) => {
      const list = bag.owners.get(owner);
      return `  → 落点 ${owner}\n${list.map(({ rel, gap }) => `      - ${gap.name} (${rel} L${gap.line}, ${gap.kind})`).join('\n')}`;
    })
    .join('\n');
  const prompt = `你在 Windows 工作区 C:\\Users\\GuanXingRen\\Downloads\\novel-reader (1)\\IOS 里工作。只读权威源是 ../novel-reader（Android 1.6.9 / a9c3baa4）。

【你的独占文件】只允许改这些 iOS 文件（其它文件由并行子代理拥有，改了会互相覆盖）：
${owners.map((o) => `  - ${o}`).join('\n')}

【要补齐的 Kotlin 声明】（parityLedger 的 gap：iOS 侧没有同名代码行实现）
${declList}

【任务】
1. 逐个读 ../novel-reader/app/src/main/java/<上面每个 .kt> 的原文（用 L 号定位），把每条声明在标注的落点文件里补成**同名导出**（export function/const/class/type，名字与 Kotlin 完全一致），行为与 Kotlin 一致。
2. 不要新建模块，也不要改清单之外的任何文件。落点文件里已有同名实现时，先读它再决定是补全还是纠正，并在报告里说明。
3. 平台无法直译的（Compose/Android API）写等价实现，并在该导出上方用一行注释标 Kotlin 文件:行号 与平台差异，不要留空壳。
4. 写**一个**聚焦测试（tests/ 下，命名清晰），用 tests/helpers/androidReference.ts 的 androidReference() 读 Kotlin 原文做强断言：你补的每个导出确实存在、且关键常量/字符串与 Kotlin 原文逐字一致。

【禁止】
- 不改 novel-reader/（一个字节都不改）。
- 不删测试、不放宽断言、不加 continue-on-error。
- 不动 git（不 add / 不 commit / 不 stash）。
- 不碰上面清单之外的文件。

【验收命令】（在 IOS/ 下，只跑这些）
  npx tsc --noEmit
  npx eslint <你改过的文件> <你新增的测试>
  npx vitest run <你新增的测试> <相关既有测试>

【最终报告】改动文件清单、补了哪些导出（Kotlin 文件:行号 → iOS 文件:行号）、三条命令的真实输出、以及你无法在 Windows 上验证的部分。`;

  return { label, profile: index % 2 === 0 ? 'mistral2' : 'mistral3', prompt };
});

fs.writeFileSync(out, JSON.stringify(tasks, null, 1), 'utf8');
const totalGaps = files.reduce((n, f) => n + f.gaps.length, 0);
console.log(`gap files=${files.length} gaps=${totalGaps} → tasks=${tasks.length} (per=${per})`);
console.log(`wrote ${out}`);
for (const task of tasks.slice(0, 12)) console.log(' ', task.label, task.profile);
