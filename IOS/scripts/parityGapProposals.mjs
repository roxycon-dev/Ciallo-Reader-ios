#!/usr/bin/env node
/**
 * parityGapProposals.mjs —— 把「gap 声明」变成「可审的候选映射清单」。
 *
 * 背景：`scripts/parityLedger.mjs` 修掉「落点命中注释」之后，gap 会从 0 涨到 400+。
 * 这些 gap 里绝大多数**不是没实现**，而是实现换了标识符（Kotlin `ChapterMerger`
 * → TS `mergeChapters`、`ComicParser` → `parseComicArchive`）。要人（或 agent）逐条
 * 提议、验证、登记，所以本脚本负责把「机械证据」先摆上桌：
 *
 *   (a) 字面量：该 Kotlin 声明体内 ≥3 字符的字符串字面量，出现在「该 Kotlin 文件的
 *       归属 TS 文件」里；
 *   (b) 数字常量：同理，但对象是「有区分度」的数字（小数非零位，或整数 ≥100）；
 *   (c) 标识符相似：归一化（大小写 / `_` / `-` 不敏感）后的编辑距离 + 共享前缀 / 后缀 +
 *       camel/snake 词元 Jaccard；
 *   (d) 共现：某个 TS 文件里出现了同 Kotlin 文件的 **2 个以上**其它声明（兄弟声明）的名字。
 *
 * 每条 gap 最多输出 3 个候选，带 `path:line`、命中的证据原文与各分项得分。
 *
 * 输出（**只写 `.tmp/`**，永不碰 `src/` 与 `tests/`）：
 *   .tmp/parity_gap_proposals.json   机器可读
 *   .tmp/parity_gap_proposals.md     按 Kotlin 文件分组、置信度从高到低的复核表
 *
 * 输入（只读）：
 *   tests/fixtures/parityLedger.json   ledger 的产出（声明全集 + 每文件的 owners）
 *   .tmp/parity_gaps.json              本次要处理的 gap 列表
 *   ../novel-reader/app/src/main/java  Kotlin 权威源（只读；缺失时退到 tests/reference/android）
 *   src/**\/*.ts(x)                    候选实现
 *
 * 三个约束：
 *   1. **确定性**：所有排序都有显式 tie-break，不读时间、不读随机、不用 localeCompare。
 *   2. **不伪造行**：每条证据都记 `text` + `line` + `snippet`，生成后立刻自证
 *      （`verifyProposals`）——文件存在、行号在范围内、`text` 真的出现在那一行。
 *   3. **不假设账目状态**：账目正在被另一个 agent 改。读到的 gap 可能是 0（修前）
 *      也可能 400+（修后）；如果读到 0，就自己把「落点指向注释」的声明找出来当 gap 用，
 *      并在输出里写明这是合成模式。
 *
 * 用法：
 *   node scripts/parityGapProposals.mjs
 *   node scripts/parityGapProposals.mjs --ledger=<p> --gaps=<p> --out-dir=<p>
 *   node scripts/parityGapProposals.mjs --check .tmp/parity_gap_proposals.json
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'src');
const TESTS = path.join(ROOT, 'tests');
const DEFAULT_LEDGER = path.join(TESTS, 'fixtures', 'parityLedger.json');
const DEFAULT_GAPS = path.join(ROOT, '.tmp', 'parity_gaps.json');
const DEFAULT_OUT_DIR = path.join(ROOT, '.tmp');
const OUT_JSON_NAME = 'parity_gap_proposals.json';
const OUT_MD_NAME = 'parity_gap_proposals.md';

/** Kotlin 权威源：优先活树（与 ledger 完全同一份），缺失时退到钉住的快照。 */
const KT_LIVE = path.resolve(ROOT, '..', 'novel-reader', 'app', 'src', 'main', 'java');
const KT_SNAPSHOT = path.join(TESTS, 'reference', 'android', 'app', 'src', 'main', 'java');

/** 打分权重。四项分项各自归一化到 [0,1]，见 `scoreCandidate`。 */
const WEIGHTS = { literal: 0.5, numeric: 0.15, identifier: 0.28, coOccur: 0.07 };
/** 置信度分档（对总分）。 */
const CONFIDENCE_HIGH = 0.5;
const CONFIDENCE_MEDIUM = 0.28;
/** 字面量「有区分度」的上线：出现在超过这么多 TS 文件里就不算特征。 */
const LITERAL_DF_MAX = 4;
/** 数字常量的同一个上限（数字本身就重复得多，放宽一点）。 */
const NUMERIC_DF_MAX = 6;
/** 相似度低于这个值不作为候选证据（避免把 `Activity` 这类短名当映射）。 */
const IDENT_MIN = 0.45;
/** 每条 gap 最多输出几个候选。 */
const MAX_CANDIDATES = 3;
/** 每个声明体最多取几行（防止超长函数把证据池淹掉）。 */
const MAX_BODY_LINES = 220;

const IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]{1,}/g;

/* ══════════════════════════════════════════════════════════════════════════════
   小工具
   ══════════════════════════════════════════════════════════════════════════════ */

/** 稳定字符串比较：**不用** `localeCompare`（依赖 locale，会破坏确定性）。 */
function cmp(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function splitLines(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function round4(x) {
  return Math.round(x * 10000) / 10000;
}

function relPosix(abs) {
  return path.relative(ROOT, abs).split(path.sep).join('/');
}

function trimSnippet(line) {
  const t = (line ?? '').trim();
  return t.length > 150 ? `${t.slice(0, 150)}...` : t;
}

function parseArgs(argv) {
  const out = { ledger: DEFAULT_LEDGER, gaps: DEFAULT_GAPS, outDir: DEFAULT_OUT_DIR, check: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    // `--check X` 与 `--check=X` 两种写法都收（前者是文档里的写法，后者更好打）。
    if (arg === '--check') {
      const next = argv[i + 1];
      if (next === undefined) throw new Error('--check 需要一个参数（proposals JSON 路径）');
      out.check = path.resolve(ROOT, next);
      i += 1;
      continue;
    }
    const eq = arg.indexOf('=');
    if (!arg.startsWith('--') || eq < 0) throw new Error(`无法识别的参数：${arg}`);
    const key = arg.slice(2, eq);
    const value = arg.slice(eq + 1);
    if (key === 'check') out.check = path.resolve(ROOT, value);
    else if (key === 'ledger') out.ledger = path.resolve(ROOT, value);
    else if (key === 'gaps') out.gaps = path.resolve(ROOT, value);
    else if (key === 'out-dir') out.outDir = path.resolve(ROOT, value);
    else throw new Error(`无法识别的参数：${arg}`);
  }
  return out;
}

/**
 * 输出目录守卫：本脚本只拥有 `.tmp/`。任何落在 `src/` 或 `tests/` 里的写出都是 bug，
 * 直接抛错（宁可不产出，也不许污染源码 / 测试树）。
 */
function assertWritableOutDir(dir) {
  for (const guarded of [SRC, TESTS]) {
    const rel = path.relative(guarded, dir);
    const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    if (inside) throw new Error(`拒绝写入受保护目录：${relPosix(dir)}（本脚本只写 .tmp/）`);
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   源码视图：注释 / 字符串剥离（行号与列宽保持不变）
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Kotlin 视图，一次扫描出两份等长文本行：
 *   · `noComments`：**注释**替换成空白，字符串内容原样保留（用来挖字面量）；
 *   · `codeOnly`：注释 + 字符串字面量都替换成空白（用来挖数字 / 标识符）。
 * 两份都与原文逐行对齐，行号不会漂。
 */
function stripKotlin(source) {
  const noComments = [];
  const codeOnly = [];
  let nc = '';
  let co = '';
  let mode = 'code';
  let i = 0;
  const n = source.length;
  const flush = () => {
    noComments.push(nc);
    codeOnly.push(co);
    nc = '';
    co = '';
  };
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '\n') {
      flush();
      if (mode === 'line' || mode === 'char') mode = 'code';
      i += 1;
      continue;
    }
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        nc += '  ';
        co += '  ';
        i += 2;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        nc += '  ';
        co += '  ';
        i += 2;
      } else if (ch === '"' && next === '"' && source[i + 2] === '"') {
        mode = 'raw';
        nc += '"""';
        co += '   ';
        i += 3;
      } else if (ch === '"') {
        mode = 'dq';
        nc += '"';
        co += ' ';
        i += 1;
      } else if (ch === "'") {
        mode = 'char';
        nc += "'";
        co += ' ';
        i += 1;
      } else {
        nc += ch;
        co += ch;
        i += 1;
      }
      continue;
    }
    if (mode === 'line') {
      nc += ' ';
      co += ' ';
      i += 1;
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        nc += '  ';
        co += '  ';
        i += 2;
      } else {
        nc += ' ';
        co += ' ';
        i += 1;
      }
    } else if (mode === 'dq') {
      if (ch === '\\') {
        nc += source.slice(i, i + 2);
        co += '  ';
        i += 2;
      } else if (ch === '"') {
        mode = 'code';
        nc += '"';
        co += ' ';
        i += 1;
      } else {
        nc += ch;
        co += ' ';
        i += 1;
      }
    } else if (mode === 'raw') {
      if (ch === '"' && next === '"' && source[i + 2] === '"') {
        mode = 'code';
        nc += '"""';
        co += '   ';
        i += 3;
      } else {
        nc += ch;
        co += ' ';
        i += 1;
      }
    } else if (ch === '\\') {
      nc += source.slice(i, i + 2);
      co += '  ';
      i += 2;
    } else if (ch === "'") {
      mode = 'code';
      nc += "'";
      co += ' ';
      i += 1;
    } else {
      nc += ch;
      co += ' ';
      i += 1;
    }
  }
  flush();
  return { noComments, codeOnly };
}

/**
 * TS/TSX 视图：注释与字符串字面量替换成等长空白，行号列宽不变。
 * 与 ledger 的同名逻辑相互独立（这里不 import 那个脚本），只服务两件事：
 * 「这一行是不是纯注释」和「这一行的标识符有哪些」。
 */
function stripTs(source) {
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
    } else if (ch === '\\') {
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
  out.push(cur);
  return out;
}

/* ══════════════════════════════════════════════════════════════════════════════
   标识符相似度（c）
   ══════════════════════════════════════════════════════════════════════════════ */

function normalizeIdent(s) {
  let out = '';
  for (const ch of s.toLowerCase()) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
  }
  return out;
}

/** 词元：`ChapterMerger` → [chapter, merger]，`merge_chapters` → [merge, chapters]。 */
function identTokens(s) {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((t) => t !== '')
    .map((t) => t.toLowerCase());
}

/** 带早停的编辑距离：超过 `maxD` 立刻返回 `maxD + 1`。 */
function levBounded(a, b, maxD) {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxD) return maxD + 1;
  if (la === 0) return lb <= maxD ? lb : maxD + 1;
  if (lb === 0) return la <= maxD ? la : maxD + 1;
  let prev = new Array(lb + 1);
  let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j += 1) prev[j] = j;
  for (let i = 1; i <= la; i += 1) {
    cur[0] = i;
    let rowMin = cur[0];
    const ca = a[i - 1];
    for (let j = 1; j <= lb; j += 1) {
      const cost = ca === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxD) return maxD + 1;
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return prev[lb] <= maxD ? prev[lb] : maxD + 1;
}

function commonPrefixLen(a, b) {
  let i = 0;
  const n = Math.min(a.length, b.length);
  while (i < n && a[i] === b[i]) i += 1;
  return i;
}

function commonSuffixLen(a, b) {
  let i = 0;
  const n = Math.min(a.length, b.length);
  while (i < n && a[a.length - 1 - i] === b[b.length - 1 - i]) i += 1;
  return i;
}

/**
 * 标识符相似度：归一化编辑距离为主，共享前缀 / 后缀与 camel/snake 词元为辅。
 * 返回 `null` 表示不达 `IDENT_MIN`，不作为证据。
 */
function identSimilarity(a, b) {
  const na = normalizeIdent(a);
  const nb = normalizeIdent(b);
  if (na === '' || nb === '') return null;
  const maxLen = Math.max(na.length, nb.length);
  const minLen = Math.min(na.length, nb.length);
  let levSim;
  if (na === nb) {
    levSim = 1;
  } else {
    const d = levBounded(na, nb, Math.floor((1 - IDENT_MIN) * maxLen));
    if (d > Math.floor((1 - IDENT_MIN) * maxLen)) return null;
    levSim = 1 - d / maxLen;
  }
  if (!(levSim >= IDENT_MIN)) return null;
  const setA = new Set(identTokens(a));
  const setB = new Set(identTokens(b));
  let shared = 0;
  for (const t of setA) if (setB.has(t)) shared += 1;
  const union = setA.size + setB.size - shared;
  const tokenJaccard = union === 0 ? 0 : shared / union;
  const prefix = minLen === 0 ? 0 : commonPrefixLen(na, nb) / maxLen;
  const suffix = minLen === 0 ? 0 : commonSuffixLen(na, nb) / maxLen;
  const score = 0.62 * levSim + 0.14 * prefix + 0.1 * suffix + 0.14 * tokenJaccard;
  return {
    score: Math.max(0, Math.min(1, score)),
    levSim: round4(levSim),
    prefix: round4(prefix),
    suffix: round4(suffix),
    tokenJaccard: round4(tokenJaccard),
  };
}

/** 快速预筛：长度差太大、或者一个共享 bigram 都没有，就不值得跑编辑距离。 */
function worthComparing(na, nb) {
  if (Math.abs(na.length - nb.length) > 4) return false;
  const smaller = na.length <= nb.length ? na : nb;
  const bigger = smaller === na ? nb : na;
  if (smaller.length < 2) return false;
  for (let i = 0; i + 1 < smaller.length; i += 1) {
    if (bigger.includes(smaller.slice(i, i + 2))) return true;
  }
  return false;
}

/* ══════════════════════════════════════════════════════════════════════════════
   Kotlin 侧：声明体 + 字面量 + 数字
   ══════════════════════════════════════════════════════════════════════════════ */

const ktCache = new Map();

function loadKotlin(root, rel) {
  const key = `${root}\u0000${rel}`;
  const hit = ktCache.get(key);
  if (hit !== undefined) return hit;
  const abs = path.join(root, rel);
  let value = null;
  if (existsSync(abs)) {
    const text = readFileSync(abs, 'utf8');
    const views = stripKotlin(text);
    value = { abs, raw: splitLines(text), noComments: views.noComments, codeOnly: views.codeOnly };
  }
  ktCache.set(key, value);
  return value;
}

/**
 * 声明体 = 从声明行到「同文件下一条声明」的前一行（最后一条到文件尾）。
 * 证据只在这个窗口里挖：跨声明串味会把整个文件的字面量都算到每条声明头上。
 */
function declWindow(kt, declsSorted, index) {
  const decl = declsSorted[index];
  const nextLine = index + 1 < declsSorted.length ? declsSorted[index + 1].line : Number.POSITIVE_INFINITY;
  const from = Math.max(0, decl.line - 1);
  const limit = Number.isFinite(nextLine) ? nextLine - 1 : kt.raw.length;
  const to = Math.min(kt.raw.length, limit, from + MAX_BODY_LINES);
  return { from, to };
}

/** 字面量：`"..."`、长度 ≥3、不含模板插值 / 转义（那些在原样文本里对不上 TS）。 */
function extractLiterals(kt, from, to) {
  const out = [];
  const seen = new Set();
  for (let i = from; i < to; i += 1) {
    const line = kt.noComments[i] ?? '';
    const re = /"([^"\n]{3,120})"/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const lit = m[1];
      if (lit.includes('${') || lit.includes('\\')) continue;
      if (/^[\s\d\p{P}\p{S}]+$/u.test(lit)) continue;
      if (seen.has(lit)) continue;
      seen.add(lit);
      out.push({ text: lit, line: i + 1 });
    }
  }
  return out;
}

/** 数字常量：只保留「有区分度」的（小数非零位 / 整数 ≥100 / 长度 ≥3）。 */
function extractNumbers(kt, from, to) {
  const out = [];
  const seen = new Set();
  for (let i = from; i < to; i += 1) {
    const line = kt.codeOnly[i] ?? '';
    const re = /(?<![\w.])\d[\d_]*(?:\.\d+)?[fFdDlLuU]?(?![\w.])/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const canonical = canonicalNumber(m[0]);
      if (canonical === null || seen.has(canonical)) continue;
      seen.add(canonical);
      out.push({ text: canonical, line: i + 1 });
    }
  }
  return out;
}

function canonicalNumber(token) {
  const cleaned = token.replace(/_/g, '').replace(/[fFdDlLuU]$/, '');
  if (cleaned === '') return null;
  const dot = cleaned.indexOf('.');
  if (dot >= 0) {
    const frac = cleaned.slice(dot + 1);
    if (frac === '' || /^0+$/.test(frac)) return null;
    return cleaned.length >= 3 ? cleaned : null;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  if (Math.abs(num) < 100) return null;
  return cleaned.length >= 3 ? cleaned : null;
}

/* ══════════════════════════════════════════════════════════════════════════════
   TS 侧索引：一次扫描
   ══════════════════════════════════════════════════════════════════════════════ */

function walkTs(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const name of readdirSync(cur).sort(cmp)) {
      const abs = path.join(cur, name);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        stack.push(abs);
        continue;
      }
      if (name.endsWith('.ts') || name.endsWith('.tsx')) out.push(abs);
    }
  }
  return out.sort(cmp);
}

/** 从 TS 原样文本里抓引号字面量（用于「这个字面量有多常见」的文档频率）。 */
function extractTsLiterals(rawLines) {
  const out = [];
  for (const line of rawLines) {
    const re = /"([^"\\\n]{1,160})"|'([^'\\\n]{1,160})'/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const lit = m[1] ?? m[2];
      if (lit !== undefined && lit !== '') out.push(lit);
    }
  }
  return out;
}

/**
 * 扫全部 src TS 文件，建立：
 *   · `literalDf`   字面量 → 出现的文件数（判「有区分度」）
 *   · `numericDf`   数字 → 出现的文件数
 *   · `owners`      归属文件 → { raw, code, identifiers, exports }
 *   · `symbolHits`  文件 → Map<声明名, 首行>（只收 NEEDED 里的名字，供 (d) 共现）
 */
function buildTsIndex(files, ownerSet, neededNames) {
  const literalDf = new Map();
  const numericDf = new Map();
  const owners = new Map();
  const symbolHits = new Map();
  for (const abs of files) {
    const rel = relPosix(abs);
    const text = readFileSync(abs, 'utf8');
    const raw = splitLines(text);
    const code = stripTs(text);
    for (const lit of extractTsLiterals(raw)) literalDf.set(lit, (literalDf.get(lit) ?? 0) + 1);
    const hits = new Map();
    for (let i = 0; i < code.length; i += 1) {
      const line = code[i];
      if (line === '') continue;
      for (const m of line.matchAll(IDENT_RE)) {
        const name = m[0];
        if (neededNames.has(name) && !hits.has(name)) hits.set(name, i + 1);
      }
      for (const t of line.match(/(?<![\w.])\d[\d_]*(?:\.\d+)?[fFdDlLuU]?(?![\w.])/g) ?? []) {
        const canonical = canonicalNumber(t);
        if (canonical !== null) numericDf.set(canonical, (numericDf.get(canonical) ?? 0) + 1);
      }
    }
    if (hits.size > 0) symbolHits.set(rel, hits);
    if (ownerSet.has(rel)) owners.set(rel, buildOwnerFile(rel, raw, code));
  }
  return { literalDf, numericDf, owners, symbolHits };
}

function buildOwnerFile(rel, raw, code) {
  const identifiers = [];
  const seen = new Set();
  const exportsSet = new Set();
  for (let i = 0; i < code.length; i += 1) {
    const line = code[i];
    if (line === '') continue;
    for (const m of line.matchAll(IDENT_RE)) {
      const name = m[0];
      if (name.length < 3) continue;
      const norm = normalizeIdent(name);
      if (norm.length < 3 || seen.has(norm)) continue;
      seen.add(norm);
      identifiers.push({ name, norm, line: i + 1 });
    }
    const re = /\bexport\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum|abstract\s+class)\s+([A-Za-z0-9_$]+)/g;
    for (const m of line.matchAll(re)) exportsSet.add(m[1]);
    for (const m of line.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}/g)) {
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop();
        if (name !== undefined && name !== '') exportsSet.add(name);
      }
    }
  }
  return { rel, raw, code, identifiers, exports: exportsSet };
}

/* ══════════════════════════════════════════════════════════════════════════════
   证据：字面量 / 数字 / 标识符 / 共现
   ══════════════════════════════════════════════════════════════════════════════ */

/** 在 owner 文件里找字面量：跳过空行与纯注释行（证据必须是真代码行）。 */
function findLiteral(owner, literal, literalDf) {
  if ((literalDf.get(literal.text) ?? 0) > LITERAL_DF_MAX) return null;
  for (let i = 0; i < owner.raw.length; i += 1) {
    const rawLine = owner.raw[i];
    if (!rawLine.includes(literal.text)) continue;
    if ((owner.code[i] ?? '').trim() === '') continue;
    return { line: i + 1, snippet: trimSnippet(rawLine) };
  }
  return null;
}

function findNumber(owner, numeric, numericDf) {
  if ((numericDf.get(numeric.text) ?? 0) > NUMERIC_DF_MAX) return null;
  const escaped = numeric.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\d.])${escaped}(?![\\d.])`);
  for (let i = 0; i < owner.raw.length; i += 1) {
    const rawLine = owner.raw[i];
    if (!re.test(rawLine)) continue;
    if ((owner.code[i] ?? '').trim() === '') continue;
    return { line: i + 1, snippet: trimSnippet(rawLine) };
  }
  return null;
}

/** 在 owner 文件里找「和声明名最像」的标识符。 */
function findIdent(owner, declName, declNorm) {
  let best = null;
  for (const ident of owner.identifiers) {
    const exact = ident.name === declName;
    if (!exact && !worthComparing(declNorm, ident.norm)) continue;
    const sim = exact
      ? { score: 1, levSim: 1, prefix: 1, suffix: 1, tokenJaccard: 1 }
      : identSimilarity(declName, ident.name);
    if (sim === null) continue;
    const exported = owner.exports.has(ident.name);
    // 同名且是导出：这是 ledger 漏记的最强信号，直接顶到满分。
    const score = Math.min(1, sim.score + (exported ? 0.05 : 0));
    if (best === null || score > best.score || (score === best.score && cmp(ident.name, best.name) < 0)) {
      best = { name: ident.name, line: ident.line, score, sim, exported, exact };
    }
  }
  return best;
}

/**
 * 注释线索：声明名只出现在 owner 文件的**注释**里（`code` 行是空白、原文有这个名字）。
 *
 * 这**不是**证据 —— 旧账目就是被这类「注释提到过」的命中污染成假 port 的。
 * 但它对复核者有用：注释里的迁移表往往写着「Kotlin X → TS Y」，能指明去哪找。
 * 所以单独收集、单独展示，既不进候选、也不进分数。
 */
function findCommentLeads(owner, declName) {
  const leads = [];
  for (let i = 0; i < owner.raw.length; i += 1) {
    const rawLine = owner.raw[i];
    if (!rawLine.includes(declName)) continue;
    if ((owner.code[i] ?? '').trim() !== '') continue; // 代码行 → 那该走 identifier 证据
    leads.push({ path: owner.rel, line: i + 1, snippet: trimSnippet(rawLine) });
    if (leads.length >= 2) break;
  }
  return leads;
}

/** 共现：同一 Kotlin 文件的兄弟声明，在某 TS 文件里出现 ≥2 个。 */
function findCoOccur(hitsForFile, siblingNormSet) {
  if (hitsForFile === undefined) return null;
  const matched = [];
  for (const [name, line] of hitsForFile) {
    if (siblingNormSet.has(normalizeIdent(name))) matched.push({ name, line });
  }
  if (matched.length < 2) return null;
  matched.sort((a, b) => a.line - b.line || cmp(a.name, b.name));
  const first = matched[0];
  return { count: matched.length, names: matched.map((m) => m.name), line: first.line, text: first.name };
}

/* ══════════════════════════════════════════════════════════════════════════════
   打分
   ══════════════════════════════════════════════════════════════════════════════ */

function literalWeight(len) {
  if (len >= 10) return 0.55;
  if (len >= 6) return 0.4;
  return 0.25;
}

function scoreCandidate(gap, ownerRel, owner, ctx) {
  const evidence = [];
  const components = { literal: 0, numeric: 0, identifier: 0, coOccur: 0 };

  // (a) 字面量
  let litSum = 0;
  const litHits = [];
  for (const literal of gap.literals) {
    const hit = findLiteral(owner, literal, ctx.literalDf);
    if (hit === null) continue;
    litHits.push({ text: literal.text, line: hit.line, snippet: hit.snippet });
    litSum += literalWeight(literal.text.length);
  }
  if (litHits.length > 0) {
    litHits.sort((a, b) => b.text.length - a.text.length || a.line - b.line || cmp(a.text, b.text));
    components.literal = Math.min(1, litSum);
    for (const hit of litHits.slice(0, 3)) {
      evidence.push({
        kind: 'literal',
        text: hit.text,
        line: hit.line,
        snippet: hit.snippet,
        detail: `Kotlin 字面量 ${JSON.stringify(hit.text)} 出现在该 TS 文件`,
      });
    }
  }

  // (b) 数字常量
  const numHits = [];
  for (const numeric of gap.numbers) {
    const hit = findNumber(owner, numeric, ctx.numericDf);
    if (hit === null) continue;
    numHits.push({ text: numeric.text, line: hit.line, snippet: hit.snippet });
  }
  if (numHits.length > 0) {
    numHits.sort((a, b) => b.text.length - a.text.length || a.line - b.line || cmp(a.text, b.text));
    components.numeric = Math.min(1, numHits.length * 0.5);
    for (const hit of numHits.slice(0, 2)) {
      evidence.push({
        kind: 'numeric',
        text: hit.text,
        line: hit.line,
        snippet: hit.snippet,
        detail: `Kotlin 数字常量 ${hit.text} 出现在该 TS 文件`,
      });
    }
  }

  // (c) 标识符相似
  const ident = findIdent(owner, gap.name, gap.norm);
  if (ident !== null) {
    components.identifier = ident.score;
    evidence.push({
      kind: 'identifier',
      text: ident.name,
      line: ident.line,
      snippet: trimSnippet(owner.raw[ident.line - 1] ?? ''),
      detail: ident.exact
        ? `${gap.name} 同名出现在代码行${ident.exported ? '（且为导出）' : ''} —— ledger 未记入`
        : `${gap.name} ≈ ${ident.name}` +
          `（ed=${ident.sim.levSim}, 前缀=${ident.sim.prefix}, 后缀=${ident.sim.suffix}, 词元=${ident.sim.tokenJaccard}` +
          `${ident.exported ? ', 该符号为导出' : ''}）`,
    });
  }

  // (d) 共现
  const co = findCoOccur(ctx.symbolHits.get(ownerRel), gap.siblingNorms);
  if (co !== null) {
    components.coOccur = Math.min(1, (co.count - 1) / 3);
    const lineText = owner.raw[co.line - 1] ?? '';
    evidence.push({
      kind: 'coOccurrence',
      text: co.text,
      line: co.line,
      snippet: trimSnippet(lineText),
      detail: `该 TS 文件提到 ${co.count} 个兄弟声明：${co.names.slice(0, 6).join(', ')}`,
    });
  }

  const total =
    WEIGHTS.literal * components.literal +
    WEIGHTS.numeric * components.numeric +
    WEIGHTS.identifier * components.identifier +
    WEIGHTS.coOccur * components.coOccur;
  if (!(total > 0) || evidence.length === 0) return null;

  const order = { literal: 0, numeric: 1, identifier: 2, coOccurrence: 3 };
  evidence.sort((a, b) => order[a.kind] - order[b.kind] || a.line - b.line || cmp(a.text, b.text));
  const primary = evidence[0];

  return {
    path: ownerRel,
    line: primary.line,
    symbol: ident === null ? null : ident.name,
    score: round4(total),
    confidence: total >= CONFIDENCE_HIGH ? 'high' : total >= CONFIDENCE_MEDIUM ? 'medium' : 'low',
    components: {
      literal: round4(components.literal),
      numeric: round4(components.numeric),
      identifier: round4(components.identifier),
      coOccurrence: round4(components.coOccur),
    },
    evidence,
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
   账目状态：读 fixture + gap 列表，并自己验证一致性
   ══════════════════════════════════════════════════════════════════════════════ */

function gapKey(rel, name, line) {
  return `${rel}\u0000${name}\u0000${String(line)}`;
}

/**
 * 读 ledger fixture 与 gap 列表，返回**要处理的 gap 声明**。
 *
 * 账目正被另一个 agent 改，所以这里不无条件相信任何一方：
 *   · fixture 里的 `gap` 字段、fixture 里 `status === 'gap'` 的条数、`.tmp/parity_gaps.json`
 *     的条数，三者可能不一致 —— 全部记进 `observedState`；
 *   · 真正的 gap 集合以 **fixture 的 scan** 为准（它带 `owners` / `kind`，是唯一自足的来源），
 *     gap 列表只用来交叉验证，并把漂移如实报出来；
 *   · 如果 fixture 说 gap 是 0，就转到「合成模式」：自己找落点指向注释的声明。
 */
function resolveGaps(ledgerDoc, gapsDoc, ktRoot) {
  const scan = Array.isArray(ledgerDoc.scan) ? ledgerDoc.scan : [];
  const ledgerGap = typeof ledgerDoc.gap === 'number' ? ledgerDoc.gap : null;
  const scanGaps = [];
  for (const file of scan) {
    for (const decl of file.decls ?? []) {
      if (decl.status === 'gap') {
        scanGaps.push({ rel: file.rel, name: decl.name, line: decl.line, kind: decl.kind, owners: file.owners ?? [] });
      }
    }
  }

  const gapList = Array.isArray(gapsDoc) ? gapsDoc : [];
  const scanKeys = new Set(scanGaps.map((g) => gapKey(g.rel, g.name, g.line)));
  const listKeys = new Set(gapList.map((g) => gapKey(g.rel, g.name, g.line)));
  const onlyInLedger = [...scanKeys].filter((k) => !listKeys.has(k)).length;
  const onlyInList = [...listKeys].filter((k) => !scanKeys.has(k)).length;

  let commentOnly = [];
  if (scanGaps.length === 0) {
    // 合成模式：账目还没修好（或 gap 确实是 0）。自己找「落点落到注释行」的声明。
    commentOnly = detectCommentOnlyPointers(scan);
  }

  const state = {
    ledgerGapField: ledgerGap,
    ledgerScanGaps: scanGaps.length,
    gapFileEntries: gapList.length,
    gapSetConsistent: scanGaps.length === gapList.length && onlyInLedger === 0 && onlyInList === 0,
    onlyInLedger,
    onlyInGapFile: onlyInList,
    commentOnlyPointers: commentOnly.length,
    mode: scanGaps.length > 0 ? 'post-fix' : commentOnly.length > 0 ? 'pre-fix-synthetic' : 'empty',
    ktRoot,
  };

  if (scanGaps.length > 0) return { gaps: scanGaps, state };
  // 合成模式：把「落点指向注释」的声明当成 gap（它们正是修好之后会变成 gap 的那批）。
  const synthetic = commentOnly.map((d) => ({
    rel: d.rel,
    name: d.name,
    line: d.line,
    kind: d.kind,
    owners: d.owners,
    synthetic: true,
  }));
  return { gaps: synthetic, state };
}

/**
 * 「落点指向注释」检测：`ios.line` 在目标文件里是空行 / 纯注释行。
 * 这是 ledger 修掉的那个 bug 的签名 —— 修前这些声明被算成 port，修后会变成 gap。
 */
function detectCommentOnlyPointers(scan) {
  const out = [];
  const cache = new Map();
  for (const file of scan) {
    for (const decl of file.decls ?? []) {
      const ios = decl.ios;
      if (ios === null || ios === undefined) continue;
      const rel = ios.file;
      let view = cache.get(rel);
      if (view === undefined) {
        const abs = path.join(ROOT, rel);
        if (!existsSync(abs)) {
          cache.set(rel, null);
          view = null;
        } else {
          const text = readFileSync(abs, 'utf8');
          view = { raw: splitLines(text), code: stripTs(text) };
          cache.set(rel, view);
        }
      }
      if (view === null) continue;
      const rawLine = view.raw[ios.line - 1] ?? '';
      const codeLine = view.code[ios.line - 1] ?? '';
      if (rawLine.trim() === '' || codeLine.trim() === '') {
        out.push({
          rel: file.rel,
          name: decl.name,
          line: decl.line,
          kind: decl.kind,
          owners: file.owners ?? [],
          pointer: { file: rel, line: ios.line, text: trimSnippet(rawLine) },
        });
      }
    }
  }
  out.sort((a, b) => cmp(a.rel, b.rel) || a.line - b.line);
  return out;
}

/* ══════════════════════════════════════════════════════════════════════════════
   自证：候选路径存在、证据文本真的出现在那一行
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * 逐条验证 proposals：这条路存在的唯一理由是「工具不许伪造行」。
 * 任何一条候选的文件不在、行号越界、或者 `text` 不在 `line` 上，都算失败。
 */
function verifyProposals(doc) {
  const failures = [];
  let candidates = 0;
  let evidenceLines = 0;
  const proposals = Array.isArray(doc?.proposals) ? doc.proposals : [];
  if (!Array.isArray(doc?.proposals)) failures.push({ where: 'doc', reason: 'proposals 不是数组' });
  const cache = new Map();
  for (const proposal of proposals) {
    const where = `${proposal?.rel ?? '?'}::${proposal?.name ?? '?'}`;
    for (const candidate of proposal?.candidates ?? []) {
      candidates += 1;
      const rel = candidate?.path;
      if (typeof rel !== 'string' || rel === '') {
        failures.push({ where, reason: '候选缺少 path' });
        continue;
      }
      const abs = path.join(ROOT, rel);
      if (!abs.startsWith(SRC + path.sep)) {
        failures.push({ where, path: rel, reason: '候选路径不在 src/ 下' });
        continue;
      }
      if (!existsSync(abs)) {
        failures.push({ where, path: rel, reason: '候选文件不存在' });
        continue;
      }
      let view = cache.get(rel);
      if (view === undefined) {
        const text = readFileSync(abs, 'utf8');
        view = { raw: splitLines(text), code: stripTs(text) };
        cache.set(rel, view);
      }
      const line = candidate.line;
      if (!Number.isInteger(line) || line < 1 || line > view.raw.length) {
        failures.push({ where, path: rel, line, reason: `行号越界（文件共 ${String(view.raw.length)} 行）` });
        continue;
      }
      const rawLine = view.raw[line - 1] ?? '';
      const codeLine = view.code[line - 1] ?? '';
      if (codeLine.trim() === '') {
        failures.push({ where, path: rel, line, reason: `落点是空行 / 纯注释：${JSON.stringify(trimSnippet(rawLine))}` });
        continue;
      }
      for (const ev of candidate.evidence ?? []) {
        evidenceLines += 1;
        if (typeof ev?.text !== 'string' || ev.text === '') {
          failures.push({ where, path: rel, line, reason: '证据缺少 text' });
          continue;
        }
        if (!Number.isInteger(ev.line) || ev.line < 1 || ev.line > view.raw.length) {
          failures.push({ where, path: rel, line: ev.line, reason: '证据行号越界' });
          continue;
        }
        const evRaw = view.raw[ev.line - 1] ?? '';
        if (!evRaw.includes(ev.text)) {
          failures.push({
            where,
            path: rel,
            line: ev.line,
            reason: `证据 ${JSON.stringify(ev.text)} 不在第 ${String(ev.line)} 行：${JSON.stringify(trimSnippet(evRaw))}`,
          });
          continue;
        }
        if ((view.code[ev.line - 1] ?? '').trim() === '') {
          failures.push({ where, path: rel, line: ev.line, reason: '证据落在空行 / 纯注释行' });
          continue;
        }
        if (typeof ev.snippet === 'string' && ev.snippet !== '' && !ev.snippet.endsWith('...')) {
          const trimmed = evRaw.trim();
          if (!trimmed.startsWith(ev.snippet)) {
            failures.push({ where, path: rel, line: ev.line, reason: '证据 snippet 与该行原文不一致' });
          }
        }
      }
    }
  }
  return { ok: failures.length === 0, candidates, evidenceLines, failures };
}

/* ══════════════════════════════════════════════════════════════════════════════
   输出
   ══════════════════════════════════════════════════════════════════════════════ */

function buildMarkdown(doc) {
  const md = [];
  md.push('# 平账候选映射（PARITY GAP PROPOSALS）');
  md.push('');
  md.push('> **机器生成**：`node scripts/parityGapProposals.mjs`。');
  md.push('> 输入：`tests/fixtures/parityLedger.json` + `.tmp/parity_gaps.json`（只读）。');
  md.push('> 输出：`.tmp/parity_gap_proposals.json` / `.tmp/parity_gap_proposals.md`。');
  md.push('> 每条候选都是**机械证据**，不是结论：`path:line` 已自证（文件存在 + 行号在范围内 + 证据原文真的在那一行）。');
  md.push('');
  md.push('## 观测到的账目状态');
  md.push('');
  md.push(`- 模式：\`${doc.observedState.mode}\``);
  md.push(`- fixture 顶层 \`gap\`：${String(doc.observedState.ledgerGapField)}`);
  md.push(`- fixture scan 里 \`status=gap\`：${String(doc.observedState.ledgerScanGaps)}`);
  md.push(`- \`.tmp/parity_gaps.json\` 条数：${String(doc.observedState.gapFileEntries)}`);
  md.push(`- 两处集合一致：${doc.observedState.gapSetConsistent ? '是' : '否'}`);
  md.push(`- 落点指向注释的声明（修前签名）：${String(doc.observedState.commentOnlyPointers)}`);
  md.push(`- Kotlin 权威源：\`${doc.inputs.kotlinRoot}\``);
  md.push('');
  md.push('## 汇总');
  md.push('');
  md.push(`- gap 声明：${String(doc.counts.gaps)}`);
  md.push(`- 至少一个候选：${String(doc.counts.classified)}`);
  md.push(`- 无法分类：${String(doc.counts.unclassified)}`);
  md.push(`- 候选总数：${String(doc.counts.candidates)}（high ${String(doc.counts.high)} / medium ${String(doc.counts.medium)} / low ${String(doc.counts.low)}）`);
  md.push(`- 附带「注释线索」的 gap：${String(doc.counts.withCommentLead)}（线索**不是证据**，见文末）`);
  md.push('');
  md.push('### 各证据类命中（有多少条 gap 因此拿到候选）');
  md.push('');
  md.push('| 证据类 | gap 条数 | 说明 |');
  md.push('| --- | --- | --- |');
  md.push(`| (a) 字面量 | ${String(doc.evidenceClassHits.literal)} | Kotlin 声明体内的 ≥3 字符字符串出现在归属 TS 文件 |`);
  md.push(`| (b) 数字常量 | ${String(doc.evidenceClassHits.numeric)} | 小数非零位 / 整数 ≥100 的常量出现在归属 TS 文件 |`);
  md.push(`| (c) 标识符相似 | ${String(doc.evidenceClassHits.identifier)} | 归一化编辑距离 + 前后缀 + 词元 Jaccard ≥ ${String(IDENT_MIN)} |`);
  md.push(`| (d) 共现 | ${String(doc.evidenceClassHits.coOccurrence)} | 同一 TS 文件出现 ≥2 个兄弟声明 |`);
  md.push('');
  md.push('分数权重：' + Object.entries(WEIGHTS).map(([k, v]) => `${k}=${String(v)}`).join('，'));
  md.push('');
  md.push('## 逐条候选（按 Kotlin 文件分组，置信度从高到低）');
  md.push('');

  let currentRel = null;
  for (const group of doc.markdownGroups) {
    if (group.rel !== currentRel) {
      currentRel = group.rel;
      md.push('');
      md.push(`### \`${group.rel}\``);
      md.push('');
      md.push(`top score: ${group.topScore.toFixed(3)}，gaps: ${String(group.gapCount)}，有候选: ${String(group.classifiedCount)}`);
      md.push('');
      md.push('| Kotlin 声明 | 行 | kind | 分数 | 置信度 | 候选 `path:line` | 符号 | 证据 | 注释线索 |');
      md.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    }
    for (const entry of group.rows) {
      const nameCell = `\`${entry.name}\``;
      const leadCell = formatLeadCell(entry.commentOnlyLeads ?? []);
      if (entry.candidates.length === 0) {
        md.push(
          `| ${nameCell} | ${String(entry.line)} | ${entry.kind} | — | 未分类 | — | — | 四类证据都没命中 | ${leadCell} |`,
        );
        continue;
      }
      for (let i = 0; i < entry.candidates.length; i += 1) {
        const c = entry.candidates[i];
        const ev = c.evidence
          .map((e) => `${e.kind}:${JSON.stringify(e.text)}@${String(e.line)}`)
          .join('; ');
        md.push(
          `| ${i === 0 ? nameCell : ''} | ${i === 0 ? String(entry.line) : ''} | ${i === 0 ? entry.kind : ''} | ` +
            `${c.score.toFixed(3)} | ${c.confidence} | \`${c.path}:${String(c.line)}\` | ` +
            `${c.symbol === null ? '—' : `\`${c.symbol}\``} | ${escapeCell(ev)} | ${i === 0 ? leadCell : ''} |`,
        );
      }
    }
  }
  md.push('');
  md.push('## 注释线索（**不是证据**，仅供人工追查）');
  md.push('');
  md.push('这些 gap 的声明名只在归属 TS 文件的**注释**里出现过 —— 通常是一张迁移对照表');
  md.push('（「Kotlin `X` → TS `Y`」）。旧账目正是被这类注释命中污染成假 `port` 的，');
  md.push(`所以本工具**不把**它们算进候选或分数，只按 \`path:line\` 列出来给复核者当路标。`);
  md.push('');
  const withLeads = doc.proposals.filter((p) => (p.commentOnlyLeads ?? []).length > 0);
  if (withLeads.length === 0) {
    md.push('（无）');
  } else {
    md.push('| Kotlin 文件 | 声明 | 注释位置 | 注释原文（截断） |');
    md.push('| --- | --- | --- | --- |');
    for (const p of withLeads) {
      for (let i = 0; i < p.commentOnlyLeads.length; i += 1) {
        const lead = p.commentOnlyLeads[i];
        md.push(
          `| ${i === 0 ? `\`${p.rel}\`` : ''} | ${i === 0 ? `\`${p.name}\`` : ''} | ` +
            `\`${lead.path}:${String(lead.line)}\` | ${escapeCell(lead.snippet)} |`,
        );
      }
    }
  }
  md.push('');
  return `${md.join('\n')}\n`;
}

function formatLeadCell(leads) {
  if (leads.length === 0) return '—';
  const first = leads[0];
  return `注释线索 \`${first.path}:${String(first.line)}\``;
}

function escapeCell(text) {
  return text.replace(/\|/g, '\\|');
}

/* ══════════════════════════════════════════════════════════════════════════════
   主流程
   ══════════════════════════════════════════════════════════════════════════════ */

function build() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.ledger)) throw new Error(`ledger fixture 不存在：${relPosix(args.ledger)}`);
  const ledgerText = readFileSync(args.ledger, 'utf8');
  const ledgerDoc = JSON.parse(ledgerText);
  const gapsText = existsSync(args.gaps) ? readFileSync(args.gaps, 'utf8') : '[]';
  const gapsDoc = JSON.parse(gapsText);

  const ktRoot = existsSync(KT_LIVE) ? KT_LIVE : KT_SNAPSHOT;
  const ktRootLabel = ktRoot === KT_LIVE ? 'novel-reader/app/src/main/java' : 'tests/reference/android/app/src/main/java';
  const { gaps, state } = resolveGaps(ledgerDoc, gapsDoc, ktRootLabel);

  // 归属文件集合 + 兄弟声明集合
  const ownerSet = new Set();
  const byRel = new Map();
  for (const file of ledgerDoc.scan ?? []) {
    byRel.set(file.rel, file);
    for (const owner of file.owners ?? []) ownerSet.add(owner);
  }
  const neededNames = new Set();
  for (const file of ledgerDoc.scan ?? []) {
    for (const decl of file.decls ?? []) neededNames.add(decl.name);
  }

  const tsFiles = walkTs(SRC);
  const { literalDf, numericDf, owners, symbolHits } = buildTsIndex(tsFiles, ownerSet, neededNames);

  const missingOwners = [...ownerSet].filter((o) => !owners.has(o)).sort(cmp);

  // 把每条 gap 的静态证据（字面量 / 数字 / 兄弟名）先算好
  const ctx = { literalDf, numericDf, symbolHits };
  const prepared = [];
  for (const gap of gaps) {
    const file = byRel.get(gap.rel);
    const declsSorted = [...(file?.decls ?? [])].sort((a, b) => a.line - b.line);
    const index = declsSorted.findIndex((d) => d.name === gap.name && d.line === gap.line);
    const kt = loadKotlin(ktRoot, gap.rel);
    let literals = [];
    let numbers = [];
    if (kt !== null && index >= 0) {
      const win = declWindow(kt, declsSorted, index);
      literals = extractLiterals(kt, win.from, win.to);
      numbers = extractNumbers(kt, win.from, win.to);
    }
    const siblingNorms = new Set();
    for (const decl of declsSorted) {
      if (decl.name === gap.name) continue;
      if (decl.line === gap.line) continue;
      siblingNorms.add(normalizeIdent(decl.name));
    }
    prepared.push({
      ...gap,
      norm: normalizeIdent(gap.name),
      literals,
      numbers,
      siblingNorms,
      kotlinMissing: kt === null,
      owners: [...new Set(gap.owners ?? [])].sort(cmp),
    });
  }

  // 逐条打分
  const evidenceClassHits = { literal: 0, numeric: 0, identifier: 0, coOccurrence: 0 };
  const counts = {
    gaps: prepared.length,
    classified: 0,
    unclassified: 0,
    withCommentLead: 0,
    candidates: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const proposals = [];
  for (const gap of prepared) {
    const candidates = [];
    const commentLeads = [];
    for (const ownerRel of gap.owners) {
      const owner = owners.get(ownerRel);
      if (owner === undefined) continue;
      const candidate = scoreCandidate(gap, ownerRel, owner, ctx);
      if (candidate !== null) candidates.push(candidate);
      for (const lead of findCommentLeads(owner, gap.name)) commentLeads.push(lead);
    }
    // 去重（同 path:line 保留分高者），再排序
    const bySite = new Map();
    for (const candidate of candidates) {
      const key = `${candidate.path}:${String(candidate.line)}`;
      const prev = bySite.get(key);
      if (prev === undefined || candidate.score > prev.score) bySite.set(key, candidate);
    }
    const ranked = [...bySite.values()].sort(
      (a, b) =>
        b.score - a.score ||
        cmp(a.path, b.path) ||
        a.line - b.line ||
        cmp(a.symbol ?? '', b.symbol ?? ''),
    );
    const top = ranked.slice(0, MAX_CANDIDATES);
    counts.candidates += top.length;
    if (top.length === 0) {
      counts.unclassified += 1;
    } else {
      counts.classified += 1;
      const kinds = new Set();
      for (const c of top) for (const ev of c.evidence) kinds.add(ev.kind);
      for (const kind of kinds) evidenceClassHits[kind] += 1;
      for (const c of top) counts[c.confidence] += 1;
    }
    commentLeads.sort((a, b) => cmp(a.path, b.path) || a.line - b.line);
    if (commentLeads.length > 0) counts.withCommentLead += 1;
    proposals.push({
      rel: gap.rel,
      name: gap.name,
      line: gap.line,
      kind: gap.kind,
      synthetic: gap.synthetic === true,
      kotlinMissing: gap.kotlinMissing,
      owners: gap.owners,
      candidates: top,
      /** 仅供人工追查：名字只出现在注释里的位置。**不是证据**，不进分数、不进候选。 */
      commentOnlyLeads: commentLeads.slice(0, 2),
    });
  }
  proposals.sort((a, b) => cmp(a.rel, b.rel) || a.line - b.line || cmp(a.name, b.name));

  const doc = {
    schema: 'parityGapProposals/1',
    inputs: {
      ledger: {
        path: relPosix(args.ledger),
        sha256: sha256(ledgerText),
        gapField: typeof ledgerDoc.gap === 'number' ? ledgerDoc.gap : null,
        decls: typeof ledgerDoc.decls === 'number' ? ledgerDoc.decls : null,
      },
      gaps: { path: relPosix(args.gaps), sha256: sha256(gapsText), entries: Array.isArray(gapsDoc) ? gapsDoc.length : 0 },
      kotlinRoot: ktRootLabel,
      tsFiles: tsFiles.length,
      ownerFiles: ownerSet.size,
      missingOwnerFiles: missingOwners,
    },
    observedState: state,
    counts,
    evidenceClassHits,
    proposals,
  };

  return { args, doc, ktRootLabel };
}

/** MD 的分组视图：文件按最高分降序，组内 gap 也按最高分降序。 */
function buildGroups(proposals) {
  const byRel = new Map();
  for (const proposal of proposals) {
    const top = proposal.candidates.length === 0 ? 0 : proposal.candidates[0].score;
    const entry = {
      name: proposal.name,
      line: proposal.line,
      kind: proposal.kind,
      top,
      candidates: proposal.candidates,
      commentOnlyLeads: proposal.commentOnlyLeads ?? [],
    };
    const list = byRel.get(proposal.rel);
    if (list === undefined) byRel.set(proposal.rel, [entry]);
    else list.push(entry);
  }
  const groups = [];
  for (const [rel, rows] of byRel) {
    rows.sort((a, b) => b.top - a.top || a.line - b.line || cmp(a.name, b.name));
    groups.push({
      rel,
      topScore: rows.reduce((acc, r) => Math.max(acc, r.top), 0),
      gapCount: rows.length,
      classifiedCount: rows.filter((r) => r.candidates.length > 0).length,
      rows,
    });
  }
  groups.sort((a, b) => b.topScore - a.topScore || cmp(a.rel, b.rel));
  return groups;
}

function printSummary(doc, outDir, selfCheck) {
  const s = doc.observedState;
  console.log(`ledger: ${doc.inputs.ledger.path} gapField=${String(s.ledgerGapField)} sha256=${doc.inputs.ledger.sha256.slice(0, 12)}`);
  console.log(`gaps: ${doc.inputs.gaps.path} entries=${String(s.gapFileEntries)} sha256=${doc.inputs.gaps.sha256.slice(0, 12)}`);
  console.log(
    `state: ${s.mode} consistent=${String(s.gapSetConsistent)} commentOnlyPointers=${String(s.commentOnlyPointers)}`,
  );
  console.log(`kotlinRoot: ${doc.inputs.kotlinRoot}  tsFiles: ${String(doc.inputs.tsFiles)}  owners: ${String(doc.inputs.ownerFiles)}`);
  console.log(
    `proposals: gaps=${String(doc.counts.gaps)} classified=${String(doc.counts.classified)} ` +
      `unclassified=${String(doc.counts.unclassified)} candidates=${String(doc.counts.candidates)}`,
  );
  console.log(
    `evidence: literal=${String(doc.evidenceClassHits.literal)} numeric=${String(doc.evidenceClassHits.numeric)} ` +
      `identifier=${String(doc.evidenceClassHits.identifier)} coOccurrence=${String(doc.evidenceClassHits.coOccurrence)}`,
  );
  console.log(`confidence: high=${String(doc.counts.high)} medium=${String(doc.counts.medium)} low=${String(doc.counts.low)}`);
  if (selfCheck !== null) {
    console.log(
      `selfCheck: ${selfCheck.ok ? 'ok' : 'FAILED'} (${String(selfCheck.candidates)} candidates, ` +
        `${String(selfCheck.evidenceLines)} evidence lines)`,
    );
    for (const failure of selfCheck.failures.slice(0, 20)) {
      console.log(`  ! ${failure.where} ${failure.path ?? ''}:${String(failure.line ?? '')} — ${failure.reason}`);
    }
  }
  if (outDir !== null) {
    console.log(`wrote: ${relPosix(path.join(outDir, OUT_JSON_NAME))} ${relPosix(path.join(outDir, OUT_MD_NAME))}`);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.check !== null) {
    // 只验证一份既有产物，不重新生成。
    if (!existsSync(args.check)) throw new Error(`--check 目标不存在：${relPosix(args.check)}`);
    const doc = JSON.parse(readFileSync(args.check, 'utf8'));
    const check = verifyProposals(doc);
    console.log(`file: ${relPosix(args.check)}`);
    console.log(
      `selfCheck: ${check.ok ? 'ok' : 'FAILED'} (${String(check.candidates)} candidates, ${String(check.evidenceLines)} evidence lines, ${String(check.failures.length)} failures)`,
    );
    for (const failure of check.failures.slice(0, 40)) {
      console.log(`  ! ${failure.where} ${failure.path ?? ''}:${String(failure.line ?? '')} — ${failure.reason}`);
    }
    return check.ok ? 0 : 1;
  }

  assertWritableOutDir(args.outDir);
  const { doc } = build();
  const check = verifyProposals(doc);
  doc.selfCheck = { ok: check.ok, candidates: check.candidates, evidenceLines: check.evidenceLines };

  // `markdownGroups` 只是 MD 的分组视图，不进机器可读文件。
  const machineText = `${JSON.stringify(doc, null, 1)}\n`;
  const mdText = buildMarkdown({ ...doc, markdownGroups: buildGroups(doc.proposals) });

  mkdirSync(args.outDir, { recursive: true });
  writeFileSync(path.join(args.outDir, OUT_JSON_NAME), machineText, 'utf8');
  writeFileSync(path.join(args.outDir, OUT_MD_NAME), mdText, 'utf8');

  printSummary(doc, args.outDir, check);
  return check.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exitCode = main();
}
