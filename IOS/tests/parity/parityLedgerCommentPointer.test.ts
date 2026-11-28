/**
 * parityLedgerCommentPointer.test.ts —— 「落点不许指向注释」的常驻门禁。
 *
 * 背景（实测，不是假设）：`scripts/parityLedger.mjs` 的 S2 档原本从**原始文本**里建索引，
 * `occurrences.get(name).filter(ownerSet.has)[0]` 取扫描顺序第一个命中，注释也算。
 * 于是两条账目直接指到了注释上：
 *   · `GodCoverCropScreen`（`god/GodCoverCropScreen.kt`）→ `src/App.tsx:27`
 *     —— 一行「删除记录」注释，只是提了两次这个名字；那两次提及还顺手把 `App.tsx`
 *     推过了「≥2 个有区分度声明名」的归属门槛；
 *   · `CropOverlay`（同文件）→ `src/ui/pages/GodCoverCropPage.tsx:28`
 *     —— 该文件头「Kotlin 行号映射」表里的一行；真正的实现是 `drawCropOverlay`（L349）。
 * 全量实测：修前 2127 条声明里 **568 条**的落点是注释行（191 个文件），修后 0 条。
 *
 * 本文件做两件事，都是**独立复核**（故意不 import 脚本，import 会执行扫描并改写
 * `docs/` 与 `fixtures/`；也故意**不复用**脚本里的词法器，见下）：
 *
 *   ① 对着 `tests/fixtures/parityLedger.json`，把每条 `ios.file:ios.line` 解析回目标文件，
 *      断言该行是**代码行**：非空，且剥离注释/字符串后仍有内容。
 *   ② 对着 `scripts/parityLedger.mjs` 的文本，断言 `DECL_ANCHORS` 每条都成立：
 *      目标文件存在、声明行是代码行、`symbol` 出现在该行 ±3 行的代码行里。
 *
 * **为什么自己写一份词法器**：门禁的价值在于与生产代码**独立**。若这里 `import` 脚本的
 * 剥离函数，脚本的剥离逻辑一旦退化成「什么都不剥离」，测试会跟着一起变绿 —— 两边同错。
 * 这里的状态机只覆盖 TS/TSX 注释与字符串（行注释 / 块注释 / `'` / `"` / 模板串 / `${}`），
 * 语义与脚本一致但实现独立；两边对同一行的判断因此互为交叉验证。
 *
 * 负例（证明本文件不是空壳）：
 *   · 把一条合法记录改指向 `//` 行 → ①必须报出来；
 *   · 指向块注释中间行、空行 → 必须报出来；
 *   · 指向真代码行 → 必须干净（否则「恒报错」也会让上面的断言通过）。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const LEDGER = path.join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const SCRIPT = path.join(ROOT, 'scripts', 'parityLedger.mjs');

interface LedgerDecl {
  readonly name: string;
  readonly line: number;
  readonly status: string;
  readonly ios: { readonly file: string; readonly line: number; readonly symbol: string } | null;
}

interface LedgerFile {
  readonly rel: string;
  readonly decls: readonly LedgerDecl[];
}

/**
 * 把源码切成「代码行」：注释与字符串字面量替换成空格，**行号与列宽不变**。
 *
 * 与 `scripts/parityLedger.mjs` 的 `codeOnlyLinesTs` 语义对齐（独立实现）：
 *   · `${ ... }` 插值里的内容是代码，必须保留（`interp` 栈计数花括号）；
 *   · 引号在行尾仍未闭合时按「不是字符串」处理并回到代码模式 ——
 *     JSX 文本里的英文撇号（`It's`）不该把后面整片代码吞掉；
 *   · 不识别正则字面量（账目只关心标识符）。
 */
function codeOnlyLines(source: string): string[] {
  const out: string[] = [];
  let cur = '';
  let mode: 'code' | 'line' | 'block' | 'sq' | 'dq' | 'tmpl' = 'code';
  const interp: number[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] as string;
    const next = source[i + 1];
    if (ch === '\n') {
      out.push(cur);
      cur = '';
      if (mode === 'line' || mode === 'sq' || mode === 'dq') mode = 'code';
      continue;
    }
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        cur += '  ';
        i += 1;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        cur += '  ';
        i += 1;
      } else if (ch === '`') {
        mode = 'tmpl';
        cur += ' ';
      } else if (ch === '"') {
        mode = 'dq';
        cur += ' ';
      } else if (ch === "'") {
        mode = 'sq';
        cur += ' ';
      } else if (interp.length > 0 && ch === '{') {
        interp[interp.length - 1] = (interp[interp.length - 1] as number) + 1;
        cur += ch;
      } else if (interp.length > 0 && ch === '}') {
        if (interp[interp.length - 1] === 0) {
          interp.pop();
          mode = 'tmpl';
        } else {
          interp[interp.length - 1] = (interp[interp.length - 1] as number) - 1;
        }
        cur += ch;
      } else {
        cur += ch;
      }
      continue;
    }
    if (mode === 'line') {
      cur += ' ';
    } else if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        cur += '  ';
        i += 1;
      } else {
        cur += ' ';
      }
    } else if (mode === 'sq' || mode === 'dq') {
      if (ch === '\\') {
        cur += '  ';
        i += 1;
      } else if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) {
        mode = 'code';
        cur += ' ';
      } else {
        cur += ' ';
      }
    } else {
      // tmpl
      if (ch === '\\') {
        cur += '  ';
        i += 1;
      } else if (ch === '`') {
        mode = 'code';
        cur += ' ';
      } else if (ch === '$' && next === '{') {
        interp.push(0);
        mode = 'code';
        cur += '  ';
        i += 1;
      } else {
        cur += ' ';
      }
    }
  }
  out.push(cur);
  return out;
}

interface PointerRow {
  readonly key: string;
  readonly file: string;
  readonly line: number;
}

/**
 * 判定一组落点里哪些不是代码行。
 *
 * 返回 `[]` 表示全干净。任何**空行**或**纯注释行**都会被点名，
 * 失败信息里带原文，便于直接定位是哪个文件头注释表又被当成了实现。
 */
function nonCodePointers(
  rows: readonly PointerRow[],
  readCode: (rel: string) => readonly string[],
  readRaw: (rel: string) => readonly string[],
): string[] {
  const bad: string[] = [];
  for (const row of rows) {
    const code = readCode(row.file);
    const raw = readRaw(row.file);
    if (row.line < 1 || row.line > code.length) {
      bad.push(`${row.key} -> ${row.file}:${String(row.line)} 越界（共 ${String(code.length)} 行）`);
      continue;
    }
    const codeLine = code[row.line - 1] ?? '';
    if (codeLine.trim() !== '') continue;
    const rawLine = (raw[row.line - 1] ?? '').trim();
    bad.push(
      `${row.key} -> ${row.file}:${String(row.line)} 不是代码行（原文：${JSON.stringify(rawLine.slice(0, 80))}）`,
    );
  }
  return bad;
}

const CODE_CACHE = new Map<string, readonly string[]>();
const RAW_CACHE = new Map<string, readonly string[]>();
const readCode = (rel: string): readonly string[] => {
  const hit = CODE_CACHE.get(rel);
  if (hit !== undefined) return hit;
  const lines = codeOnlyLines(readFileSync(path.join(ROOT, rel), 'utf8'));
  CODE_CACHE.set(rel, lines);
  return lines;
};
const readRaw = (rel: string): readonly string[] => {
  const hit = RAW_CACHE.get(rel);
  if (hit !== undefined) return hit;
  const lines = readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);
  RAW_CACHE.set(rel, lines);
  return lines;
};

const ledger = JSON.parse(readFileSync(LEDGER, 'utf8')) as { readonly scan: readonly LedgerFile[] };

describe('账目落点不许指向注释（全量）', () => {
  const rows: PointerRow[] = [];
  for (const file of ledger.scan) {
    for (const decl of file.decls) {
      if (decl.ios === null) continue;
      rows.push({ key: `${file.rel}::${decl.name}`, file: decl.ios.file, line: decl.ios.line });
    }
  }

  it('每条 ios.file:ios.line 都落在目标文件的代码行上', () => {
    const violations = nonCodePointers(
      rows.filter((r) => existsSync(path.join(ROOT, r.file))),
      readCode,
      readRaw,
    );
    expect(violations.slice(0, 20)).toEqual([]);
    expect(violations).toHaveLength(0);
    // 反空转：落点行数 + 无落点的声明（gap）= 全部声明，否则「没有行可查」也会让上面恒绿。
    // `gap` 按定义没有 iOS 落点（还没实现），所以这里钉的是两条互斥集合的并集。
    const noPointer = ledger.scan.reduce((n, f) => n + f.decls.filter((d) => d.ios === null).length, 0);
    const allDecls = ledger.scan.reduce((n, f) => n + f.decls.length, 0);
    expect(rows.length + noPointer).toBe(allDecls);
    expect(rows.length).toBeGreaterThan(1500);
    expect(allDecls).toBe(2127);
  });

  it('两条已知历史错案指向真代码（`App.tsx:27` / `GodCoverCropPage.tsx:28` 不再是落点）', () => {
    const crop = ledger.scan.find((f) => f.rel === 'com/example/god/GodCoverCropScreen.kt');
    if (crop === undefined) throw new Error('fixture 里没有 GodCoverCropScreen.kt');
    const byName = new Map(crop.decls.map((d) => [d.name, d]));

    const screen = byName.get('GodCoverCropScreen');
    expect(screen?.ios?.file).toBe('src/ui/pages/GodCoverCropPage.tsx');
    expect(screen?.ios?.line).toBe(414);
    // 那行原文必须是实现，不是删除记录注释
    expect(readRaw('src/ui/pages/GodCoverCropPage.tsx')[413]?.trim()).toBe(
      'export function GodCoverCropPage(props: GodCoverCropPageProps) {',
    );

    const overlay = byName.get('CropOverlay');
    expect(overlay?.ios?.file).toBe('src/ui/pages/GodCoverCropPage.tsx');
    expect(overlay?.ios?.line).toBe(349);
    expect(readRaw('src/ui/pages/GodCoverCropPage.tsx')[348]?.trim()).toBe('function drawCropOverlay(');
  });

  it('负例（真实数据）：把历史错案 `App.tsx:27` 塞回检查器，必须被抓住', () => {
    // 这不是合成文本，是修 bug 前 fixture 里真实存在的两条落点。
    const historical: PointerRow[] = [
      // `GodCoverCropScreen` 曾经的落点：`*      \`GodCoverCropScreen\`（\`god/GodCoverCropScreen.kt\` L69）没有 ...`
      { key: 'com/example/god/GodCoverCropScreen.kt::GodCoverCropScreen', file: 'src/App.tsx', line: 27 },
      // `CropOverlay` 曾经的落点：`*   - 187-197 \`CropOverlay(..., showGrid = dragging, ...)\``
      { key: 'com/example/god/GodCoverCropScreen.kt::CropOverlay', file: 'src/ui/pages/GodCoverCropPage.tsx', line: 28 },
    ];
    const caught = nonCodePointers(historical, readCode, readRaw);
    expect(caught).toHaveLength(2);
    expect(caught[0]).toContain('src/App.tsx:27');
    expect(caught[1]).toContain('GodCoverCropPage.tsx:28');
    // 两行的原文都确实是注释（这正是当初错在哪儿）
    expect(readRaw('src/App.tsx')[26]?.trim().startsWith('*')).toBe(true);
    expect(readRaw('src/ui/pages/GodCoverCropPage.tsx')[27]?.trim().startsWith('*')).toBe(true);
  });

  it('负例：指向 `//` 行 / 块注释行 / 空行的落点必须被抓住，指向代码行必须干净', () => {
    const synth = [
      '// 这一行是行注释，提到 SomeSymbol 也不算实现',
      '/**',
      ' * 块注释中间行，同样不算实现',
      ' */',
      '',
      'export function SomeSymbol() {',
      '  return 1;',
      '}',
    ].join('\n');
    const code = codeOnlyLines(synth);
    const raw = synth.split(/\r?\n/);
    const readC = (): readonly string[] => code;
    const readR = (): readonly string[] => raw;

    // 1 = `//` 行，2/3/4 = 块注释，5 = 空行 —— 四条都必须报出来
    const badRows: PointerRow[] = [
      { key: 'a', file: 'synthetic.ts', line: 1 },
      { key: 'b', file: 'synthetic.ts', line: 3 },
      { key: 'c', file: 'synthetic.ts', line: 4 },
      { key: 'd', file: 'synthetic.ts', line: 5 },
    ];
    const caught = nonCodePointers(badRows, readC, readR);
    expect(caught).toHaveLength(4);
    // 失败信息要点名行号与原文，而不是只报数字
    expect(caught[0]).toContain('synthetic.ts:1');
    expect(caught[0]).toContain('不是代码行');

    // 越界也要报
    expect(nonCodePointers([{ key: 'e', file: 'synthetic.ts', line: 99 }], readC, readR)).toHaveLength(1);

    // 6 = 真代码行 —— 必须干净，否则「恒报错」也会让上面的断言通过
    expect(nonCodePointers([{ key: 'f', file: 'synthetic.ts', line: 6 }], readC, readR)).toEqual([]);

    // 行内尾注释（代码 + `// 说明`）是代码行，不该被误杀
    const inline = ['const x = 1; // 尾注释', 'const y = 2;'].join('\n');
    const inlineCode = codeOnlyLines(inline);
    expect(nonCodePointers([{ key: 'g', file: 'i.ts', line: 1 }], () => inlineCode, () => inline.split(/\r?\n/))).toEqual(
      [],
    );
  });
});

/** 从脚本文本里切出 `const DECL_ANCHORS = { ... }` 的对象体（到第一个行首 `};`）。 */
function extractAnchors(source: string): string {
  const head = 'const DECL_ANCHORS = {';
  const start = source.indexOf(head);
  expect(start, '`parityLedger.mjs` 里找不到 `const DECL_ANCHORS = {`').toBeGreaterThanOrEqual(0);
  const open = start + head.length;
  const close = source.indexOf('\n};', open);
  expect(close, '`DECL_ANCHORS` 没有以行首 `};` 收尾').toBeGreaterThan(open);
  return source.slice(open, close);
}

interface Anchor {
  readonly key: string;
  readonly target: string;
  readonly line: number;
  readonly symbol: string;
}

/** 单条锚点的完整形态（跨行，用 `s` 语义）：键行 + target + line + symbol + `},`。 */
const ANCHOR_RE =
  /'([^']+)':\s*\{\s*target:\s*'([^']+)',\s*line:\s*(\d+),\s*symbol:\s*'([^']+)',\s*\},/g;

function parseAnchors(source: string): Anchor[] {
  const block = extractAnchors(source);
  const anchors: Anchor[] = [];
  for (const m of block.matchAll(ANCHOR_RE)) {
    const [, key, target, line, symbol] = m;
    if (key === undefined || target === undefined || line === undefined || symbol === undefined) continue;
    anchors.push({ key, target, line: Number(line), symbol });
  }
  return anchors;
}

describe('DECL_ANCHORS 自证（改名实现的落点表）', () => {
  const raw = readFileSync(SCRIPT, 'utf8');
  const anchors = parseAnchors(raw);

  it('至少登记了 GodCoverCropScreen.kt 的三条改名实现', () => {
    expect(anchors.length).toBeGreaterThanOrEqual(3);
    const keys = anchors.map((a) => a.key);
    expect(keys).toContain('com/example/god/GodCoverCropScreen.kt::GodCoverCropScreen');
    expect(keys).toContain('com/example/god/GodCoverCropScreen.kt::CropOverlay');
    expect(keys).toContain('com/example/god/GodCoverCropScreen.kt::MIN_CROP');
    // 键唯一：重复键在对象字面量里会静默覆盖，和 FILE_MAP 是同一类坑
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('每条锚点的目标文件存在、声明行是代码行、symbol 在 ±3 行内真的出现', () => {
    const missing: string[] = [];
    const notCode: string[] = [];
    const symbolAway: string[] = [];

    for (const anchor of anchors) {
      const abs = path.join(ROOT, anchor.target);
      if (!existsSync(abs)) {
        missing.push(`${anchor.key} -> ${anchor.target}`);
        continue;
      }
      const code = readCode(anchor.target);
      const atLine = code[anchor.line - 1] ?? '';
      if (atLine.trim() === '') notCode.push(`${anchor.key} -> ${anchor.target}:${String(anchor.line)}`);
      const re = new RegExp(`\\b${anchor.symbol.replace(/\$/g, '\\$')}\\b`);
      const lo = Math.max(1, anchor.line - 3);
      const hi = Math.min(code.length, anchor.line + 3);
      let seen = false;
      for (let i = lo; i <= hi; i += 1) {
        if (re.test(code[i - 1] ?? '')) {
          seen = true;
          break;
        }
      }
      if (!seen) symbolAway.push(`${anchor.key}: ${anchor.symbol} 不在 ${anchor.target}:${String(lo)}-${String(hi)}`);
    }

    expect(missing, `锚点目标文件不存在：${missing.join(', ')}`).toEqual([]);
    expect(notCode, `锚点声明行不是代码行：${notCode.join(', ')}`).toEqual([]);
    expect(symbolAway, `锚点 symbol 已漂移：${symbolAway.join(', ')}`).toEqual([]);
  });

  it('负例：篡改行号 / symbol 的锚点必须被抓住', () => {
    const target = 'src/ui/pages/GodCoverCropPage.tsx';
    const code = readCode(target);
    const check = (line: number, symbol: string): boolean => {
      const re = new RegExp(`\\b${symbol.replace(/\$/g, '\\$')}\\b`);
      const lo = Math.max(1, line - 3);
      const hi = Math.min(code.length, line + 3);
      for (let i = lo; i <= hi; i += 1) if (re.test(code[i - 1] ?? '')) return true;
      return false;
    };
    // 真锚点成立
    expect(check(414, 'GodCoverCropPage')).toBe(true);
    // 行号偏到文件头注释表（L28）时，symbol 不在 ±3 行内 → 必须红
    expect(check(28, 'GodCoverCropPage')).toBe(false);
    // 不存在的 symbol → 必须红
    expect(check(414, 'NoSuchSymbolAnywhere')).toBe(false);
    // 文件头注释行不是代码行
    expect((code[27] ?? '').trim()).toBe('');
    expect((code[413] ?? '').trim()).not.toBe('');
  });
});
