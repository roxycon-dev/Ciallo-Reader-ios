/**
 * parityLedgerFileMap.test.ts —— 给 `scripts/parityLedger.mjs` 的 `FILE_MAP` 加「键唯一」门禁。
 *
 * 背景（实测，不是假设）：`FILE_MAP` 是对象字面量，同一个 Kotlin 文件登记两次时，
 * **后一条会静默覆盖前一条**，先前的 iOS 归属文件连同它的 `port` 判定一起无声消失。
 * 修复前实测：230 条条目 / 184 个唯一键 → 39 个重复键、46 次覆盖，
 * 其中最危险的是 `TransferTls.kt` / `PortableArchive.kt` 这类「先登记的落点被后来的单文件条目吃掉」。
 * 合并（并集 + 首次出现保序 + 去重）之后，条目数 230 → 184，与唯一键数相等。
 *
 * 本文件只读脚本**文本**，不 import 它（import 会执行扫描并改写 docs/ 与 fixtures/）。
 *
 * 门禁：
 *   ① 严格逐行正则抽顶层键 → 断言零重复（这条就是当初该拦住 bug 的闸）；
 *   ② 键数 ≥ 170 → 防止「正则什么都没抽到」的空断言；
 *   ③ 每个值都是非空字符串数组，且每项以 `.ts` / `.tsx` 结尾；
 *   ④ 负例：喂一段**故意带重复键**的合成片段，断言解析器能报出重复；
 *      再喂一段数组里混入非 TS 路径 / 空数组的片段，断言值校验也会红 ——
 *      保证 ①③ 不是「恒绿」的空壳。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'parityLedger.mjs');

/**
 * `FILE_MAP` 至少有这么多键；修复后实测 184（条目数 === 唯一键数），留出余量但
 * 不允许「抽到 0 条」蒙混过关。
 *
 * 刻意**不**把它抬到实测值：本文件没有任何一处断言「精确键数」——①断言的是
 * `keys.length === valuesByKey.size`（唯一性），③④只查形状与负例。也就是说精确计数
 * 由 `scripts/parityLedger.mjs` 自己产出的 `tests/fixtures/parityLedger.json` 承担
 * （`files 503 / decls 2127`，由 `parityLedgerSelfCheck.test.ts` 逐项对账）。这里若钉死
 * 184，每次正常新增 FILE_MAP 归属都要改测试，门禁就从「防退化」变成「防进度」。
 * 地板的作用是拦住「正则失配 → 抽到 0 条 → ①③④ 全部恒绿」，所以留余量才是对的。
 */
const MIN_KEYS = 170;

interface FileMapParse {
  /** 顶层键，按出现顺序。 */
  readonly keys: readonly string[];
  /** 键 → 值数组（同一键出现多次时逐次记录，便于报重复）。 */
  readonly valuesByKey: ReadonlyMap<string, readonly (readonly string[])[]>;
  /** 出现次数 > 1 的键。 */
  readonly duplicates: readonly string[];
  /** 无法用严格正则解析的「以键开头」的行，用于在失败信息里定位。 */
  readonly unparsed: readonly string[];
}

/** 从脚本全文里切出 `const FILE_MAP = { ... }` 的对象体（到第一个行首 `};`）。 */
function extractFileMapBlock(source: string): string {
  const head = 'const FILE_MAP = {';
  const start = source.indexOf(head);
  expect(start, 'parityLedger.mjs 里找不到 `const FILE_MAP = {`').toBeGreaterThanOrEqual(0);
  const open = start + head.length;
  const close = source.indexOf('\n};', open);
  expect(close, '`FILE_MAP` 没有以行首 `};` 收尾').toBeGreaterThan(open);
  return source.slice(open, close);
}

/**
 * 严格单行条目正则：两空格缩进 + 单引号键 + 冒号 + `[...]` + 行尾逗号。
 * 故意不写宽松版 —— 宽松版会把多行数组的续行也当成键，反而掩盖问题。
 */
const ENTRY_RE = /^ {2}'([^']+)':\s*\[(.*)\],$/;
const VALUE_RE = /'([^']*)'/g;

function parseFileMap(source: string): FileMapParse {
  const block = extractFileMapBlock(source);
  const keys: string[] = [];
  const valuesByKey = new Map<string, string[][]>();
  const unparsed: string[] = [];

  for (const line of block.split('\n')) {
    if (!line.trimStart().startsWith("'")) continue;
    const m = ENTRY_RE.exec(line);
    if (!m) {
      unparsed.push(line);
      continue;
    }
    // 严格正则命中后第 1/2 组必然存在（组内可以是空串，但不会是 undefined）。
    // 用显式检查而不是 `!`：万一正则被改坏，报错信息能直接指出是哪一行。
    const key = m[1];
    const arrText = m[2];
    if (key === undefined || arrText === undefined) {
      throw new Error(`FILE_MAP 条目缺捕获组: ${line}`);
    }
    const values: string[] = [];
    for (const match of arrText.matchAll(VALUE_RE)) {
      const literal = match[1];
      if (literal === undefined) {
        throw new Error(`FILE_MAP 值缺捕获组: ${line}`);
      }
      values.push(literal);
    }
    keys.push(key);
    const bucket = valuesByKey.get(key);
    if (bucket) bucket.push(values);
    else valuesByKey.set(key, [values]);
  }

  const duplicates = [...valuesByKey.entries()]
    .filter(([, occurrences]) => occurrences.length > 1)
    .map(([key]) => key);

  return { keys, valuesByKey, duplicates, unparsed };
}

/** 值域校验：非空数组，且每项是以 `.ts` / `.tsx` 结尾的字符串。 */
function invalidValues(parsed: FileMapParse): string[] {
  const bad: string[] = [];
  for (const [key, occurrences] of parsed.valuesByKey) {
    for (const values of occurrences) {
      if (values.length === 0) {
        bad.push(`${key}: 空数组`);
        continue;
      }
      for (const value of values) {
        if (!/\.(ts|tsx)$/.test(value)) bad.push(`${key}: ${JSON.stringify(value)}`);
      }
    }
  }
  return bad;
}

const SOURCE = readFileSync(SCRIPT, 'utf8');
const PARSED = parseFileMap(SOURCE);

describe('parityLedger FILE_MAP 键唯一性', () => {
  it('没有重复键（对象字面量里后者会静默覆盖前者）', () => {
    expect(PARSED.duplicates).toEqual([]);
    expect(PARSED.keys.length).toBe(PARSED.valuesByKey.size);
  });

  it('抽到的键数 ≥ 170（防止正则抽空导致上一条恒绿）', () => {
    expect(PARSED.keys.length).toBeGreaterThanOrEqual(MIN_KEYS);
  });

  it('每个值都是非空字符串数组，且每项以 .ts / .tsx 结尾', () => {
    expect(invalidValues(PARSED)).toEqual([]);
    for (const [key, occurrences] of PARSED.valuesByKey) {
      expect(occurrences, key).toHaveLength(1);
      const values = occurrences[0];
      if (values === undefined) throw new Error(`${key}: 没有登记任何落点`);
      expect(values, key).not.toHaveLength(0);
      for (const value of values) {
        expect(typeof value, key).toBe('string');
        expect(value, key).toMatch(/\.(ts|tsx)$/);
      }
    }
  });

  it('所有条目都是严格单行形态（多行数组会绕开键唯一性检查）', () => {
    expect(PARSED.unparsed).toEqual([]);
  });

  it('抽查：曾因重复而丢失落点的键，合并后仍保留全部 iOS 归属文件', () => {
    // 修复前 `TransferTls.kt` 登记了 3 次，最后一条 `['src/core/transfer/transferWire.ts']`
    // 覆盖掉前两条，`parityNames2.ts` / `kotlinAuthorityConstants.ts` 的落点被吃掉。
    expect(PARSED.valuesByKey.get('com/example/transfer/TransferTls.kt')).toEqual([
      [
        'src/core/ui/parityNames2.ts',
        'src/core/ui/kotlinAuthorityConstants.ts',
        'src/core/transfer/transferWire.ts',
      ],
    ]);
    // `PortableArchive.kt` 同理：`parityMisc.ts` 与 `autoBackup.ts` 曾被 `portableFormat.ts` 覆盖。
    expect(PARSED.valuesByKey.get('com/example/transfer/PortableArchive.kt')).toEqual([
      [
        'src/core/ui/parityMisc.ts',
        'src/core/transfer/portableFormat.ts',
        'src/core/backup/autoBackup.ts',
      ],
    ]);
  });
});

describe('解析器不是空壳（负例证明它会红）', () => {
  it('合成片段里的重复键能被报出来', () => {
    const snippet = [
      'const FILE_MAP = {',
      "  'a/A.kt': ['src/core/a.ts'],",
      "  'b/B.kt': ['src/core/b.ts'],",
      "  'a/A.kt': ['src/core/a2.ts'],",
      '};',
      'const OTHER = 1;',
    ].join('\n');
    const parsed = parseFileMap(snippet);
    expect(parsed.keys).toEqual(['a/A.kt', 'b/B.kt', 'a/A.kt']);
    expect(parsed.duplicates).toEqual(['a/A.kt']);
    // 重复被看见，而不是被 Map 静默吞掉
    expect(parsed.valuesByKey.get('a/A.kt')).toEqual([['src/core/a.ts'], ['src/core/a2.ts']]);
  });

  it('合成片段里的非法值也能被报出来（非 TS 后缀 / 空数组）', () => {
    const snippet = [
      'const FILE_MAP = {',
      "  'a/A.kt': ['src/core/a.kt'],",
      "  'b/B.kt': [],",
      "  'c/C.kt': ['src/core/c.js'],",
      '};',
    ].join('\n');
    const bad = invalidValues(parseFileMap(snippet));
    expect(bad).toEqual(["a/A.kt: \"src/core/a.kt\"", 'b/B.kt: 空数组', 'c/C.kt: "src/core/c.js"']);
  });

  it('抽到 0 条时键数断言会红（模拟正则失配）', () => {
    const snippet = ['const FILE_MAP = {', "    'a/A.kt': ['src/core/a.ts'],", '};'].join('\n');
    const parsed = parseFileMap(snippet);
    expect(parsed.keys).toEqual([]); // 四空格缩进 + 无行尾逗号：严格正则不认
    expect(parsed.keys.length).toBeLessThan(MIN_KEYS);
  });
});
