#!/usr/bin/env node
/**
 * anchor-drift.mjs —— `DECL_ANCHORS` 漂移检查（只读）。
 *
 * 复用 `collect.mjs` 里的 `anchorSelfCheck()`：看板、CLI、本脚本共用**同一份**
 * 词法分析（注释/字符串/**正则字面量**全部剥掉）。早先本文件自带一份词法器，
 * 遇到 `/["']?/` 这种正则会误判成字符串开头，于是把整份文件后面的行都当成"注释行"，
 * 报出假的漂移 —— 排查半天才发现是工具自己的 bug。
 *
 * 用法：
 *   node scripts/panel/anchor-drift.mjs           # 只报告
 *   node scripts/panel/anchor-drift.mjs --json
 */
import { anchorSelfCheck } from './collect.mjs';

const result = anchorSelfCheck();
const asJson = process.argv.includes('--json');

if (asJson) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.bad.length === 0 ? 0 : 1);
}

console.log(`anchors=${result.anchors} ok=${result.ok} bad=${result.bad.length}`);
for (const row of result.bad) {
  const where = row.foundAt === undefined ? '' : ` foundAt=${row.foundAt}`;
  console.log(`${row.reason.padEnd(13)} ${row.key} -> ${row.target}:${row.line} symbol=${row.symbol}${where}`);
}
process.exit(result.bad.length === 0 ? 0 : 1);
