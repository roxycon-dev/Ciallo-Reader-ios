/**
 * genParityGapReport.mjs —— 生成 `.tmp/parity_gaps_report.json`（缺口 backlog）。
 *
 * 输入：`tests/fixtures/parityLedger.json`（由 `node scripts/parityLedger.mjs` 产出）。
 * 输出：按 Kotlin 文件分组的全部 `gap` 声明，每条带：
 *   · `name` / `line` / `kind` —— Kotlin 侧声明与行号；
 *   · `owners` —— 该 Kotlin 文件的 iOS 归属文件；
 *   · `candidate` —— **尽力而为**的真实实现落点（`path:line` + 证据），找不到就是 null。
 *
 * `candidate` 的查找口径（刻意保守，宁缺毋滥）：
 *   1. 该声明名在归属文件的**代码行**上直接出现 → 直接给第一处（同名但 S2 没选中，
 *      通常是因为归属推断的门槛，或该名字只在一处出现）；
 *   2. 否则找**文档桥**：归属文件的**注释**里出现 `Kotlin名` 且同一行有 `→` / `->`
 *      箭头指向另一个标识符，那个标识符在代码行上存在 → 用它（这是「改名实现」的写法）；
 *   3. 都找不到 → `null`，并给出 `reason`。
 *
 * 证据一律来自**注释**（第 2 步）时，落点仍是代码行 —— 注释只用来指路，不用来当落点。
 *
 * 用法：node scripts/genParityGapReport.mjs
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LEDGER = path.join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const OUT = path.join(ROOT, '.tmp', 'parity_gaps_report.json');

/** 注释与字符串字面量替换成等长空白（与 parityLedger.mjs 的 codeOnlyLinesTs 同语义）。 */
function codeOnlyLines(source) {
  const out = [];
  let cur = '';
  let i = 0;
  const n = source.length;
  let mode = 'code';
  const interp = [];
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\n') {
      out.push(cur);
      cur = '';
      if (mode === 'line' || mode === 'sq' || mode === 'dq') mode = 'code';
      i += 1;
      continue;
    }
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        cur += '  ';
        i += 2;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        cur += '  ';
        i += 2;
      } else if (ch === '`') {
        mode = 'tmpl';
        cur += ' ';
        i += 1;
      } else if (ch === '"') {
        mode = 'dq';
        cur += ' ';
        i += 1;
      } else if (ch === "'") {
        mode = 'sq';
        cur += ' ';
        i += 1;
      } else if (interp.length > 0 && ch === '{') {
        interp[interp.length - 1] += 1;
        cur += ch;
        i += 1;
      } else if (interp.length > 0 && ch === '}') {
        if (interp[interp.length - 1] === 0) {
          interp.pop();
          mode = 'tmpl';
        } else {
          interp[interp.length - 1] -= 1;
        }
        cur += ch;
        i += 1;
      } else {
        cur += ch;
        i += 1;
      }
      continue;
    }
    if (mode === 'line') {
      cur += ' ';
      i += 1;
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        cur += '  ';
        i += 2;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'sq' || mode === 'dq') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) {
        mode = 'code';
        cur += ' ';
        i += 1;
      } else {
        cur += ' ';
        i += 1;
      }
    } else if (mode === 'tmpl') {
      if (ch === '\\') {
        cur += '  ';
        i += 2;
      } else if (ch === '`') {
        mode = 'code';
        cur += ' ';
        i += 1;
      } else if (ch === '$' && next === '{') {
        interp.push(0);
        mode = 'code';
        cur += '  ';
        i += 2;
      } else {
        cur += ' ';
        i += 1;
      }
    }
  }
  out.push(cur);
  return out;
}

const fileCache = new Map();
function load(rel) {
  const abs = path.join(ROOT, rel);
  if (!existsSync(abs)) return null;
  const hit = fileCache.get(rel);
  if (hit !== undefined) return hit;
  const text = readFileSync(abs, 'utf8');
  const loaded = { code: codeOnlyLines(text), raw: text.split(/\r?\n/) };
  fileCache.set(rel, loaded);
  return loaded;
}

const ESC = (s) => s.replace(/\$/g, '\\$');
/** 标识符边界正则；`name` 里的 `.` 当字面点（Kotlin 扩展函数 `A.B` 已在上游 split 掉，这里兜底）。 */
const wordRe = (name) => new RegExp(`(?<![A-Za-z0-9_$])${ESC(name)}(?![A-Za-z0-9_$])`);

/**
 * 在归属文件里找该 gap 声明的真实实现。
 *
 * @returns `{{file,line,symbol,evidence,via}} | null`
 */
function findCandidate(name, owners) {
  for (const rel of owners) {
    const loaded = load(rel);
    if (loaded === null) continue;
    // ① 代码行上直接同名
    const re = wordRe(name);
    for (let i = 0; i < loaded.code.length; i += 1) {
      if (!re.test(loaded.code[i] ?? '')) continue;
      return {
        file: rel,
        line: i + 1,
        symbol: name,
        via: 'code-same-name',
        evidence: (loaded.raw[i] ?? '').trim().slice(0, 160),
      };
    }
  }
  // ② 文档桥：注释行里 `Kotlin名 ... → \`TsSymbol\`` / `-> \`TsSymbol\``
  const bridgeRe = new RegExp(
    `(?<![A-Za-z0-9_$])${ESC(name)}(?![A-Za-z0-9_$])[^\\n]*(?:→|->)[^\\n]{0,80}?\`([A-Za-z_$][A-Za-z0-9_$]*)\``,
  );
  for (const rel of owners) {
    const loaded = load(rel);
    if (loaded === null) continue;
    for (let i = 0; i < loaded.raw.length; i += 1) {
      const m = bridgeRe.exec(loaded.raw[i] ?? '');
      if (m === null) continue;
      const symbol = m[1];
      if (symbol === name) continue;
      const sre = wordRe(symbol);
      for (let j = 0; j < loaded.code.length; j += 1) {
        if (!sre.test(loaded.code[j] ?? '')) continue;
        return {
          file: rel,
          line: j + 1,
          symbol,
          via: 'doc-bridge',
          evidence: (loaded.raw[i] ?? '').trim().slice(0, 160),
        };
      }
    }
  }
  return null;
}

const ledger = JSON.parse(readFileSync(LEDGER, 'utf8'));
const groups = [];
let total = 0;
let resolved = 0;
const byReason = { 'no-owner': 0, 'no-candidate-in-owners': 0 };

for (const file of ledger.scan) {
  const gaps = file.decls.filter((d) => d.status === 'gap');
  if (gaps.length === 0) continue;
  const owners = file.owners ?? [];
  const entries = [];
  for (const d of gaps) {
    total += 1;
    const candidate = findCandidate(d.name, owners);
    if (candidate !== null) resolved += 1;
    else if (owners.length === 0) byReason['no-owner'] += 1;
    else byReason['no-candidate-in-owners'] += 1;
    entries.push({
      name: d.name,
      line: d.line,
      kind: d.kind,
      owners,
      candidate,
      reason:
        candidate !== null
          ? undefined
          : owners.length === 0
            ? '归属为空：没有任何 TS 文件含该文件 ≥2 个有区分度声明名，需手工登记 FILE_MAP'
            : '归属文件里既无同名代码，也没有「→ 改名」文档桥；需逐条人工核对',
    });
  }
  groups.push({ rel: file.rel, gapCount: gaps.length, declCount: file.decls.length, entries });
}

const report = {
  generatedBy: 'node scripts/genParityGapReport.mjs',
  source: 'tests/fixtures/parityLedger.json',
  authority: ledger.authority,
  summary: {
    gapDecls: total,
    gapFiles: groups.length,
    preResolved: resolved,
    unresolved: total - resolved,
    byReason,
  },
  files: groups.sort((a, b) => b.gapCount - a.gapCount || a.rel.localeCompare(b.rel)),
};

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 1), 'utf8');

console.log(`gap decls        : ${String(total)}`);
console.log(`gap files        : ${String(groups.length)}`);
console.log(`pre-resolved     : ${String(resolved)}  （${((resolved / total) * 100).toFixed(1)}%）`);
console.log(`unresolved       : ${String(total - resolved)}`);
console.log(`  no-owner       : ${String(byReason['no-owner'])}`);
console.log(`  no-candidate   : ${String(byReason['no-candidate-in-owners'])}`);
console.log(`written          : .tmp/parity_gaps_report.json`);
