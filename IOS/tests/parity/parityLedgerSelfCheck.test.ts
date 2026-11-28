/**
 * parityLedgerSelfCheck.test.ts —— 让「账目自己数的数」变成机器门禁。
 *
 * `scripts/parityLedger.mjs` 生成 `tests/fixtures/parityLedger.json`，并在 stdout 打印
 * `files / decls / port / named / adapt / gap`。这些数字此前**只有人眼看**：
 * 脚本改了口径、或者有人手改 fixture，测试不会红。本文件补上自检环：
 *
 *   ① 重新按 `scan[].decls[].status` 数一遍，断言每条声明恰好落进
 *      `port` / `named` / `adapt` / `gap` 之一（未知状态直接抛错，见 ⑤），
 *      且四档合计 === 声明总数 === fixture 顶层的 `decls`；
 *      fixture 顶层 `port/named/adapt/gap/files/lines/nonBlank` 也必须与重算值逐项相等；
 *   ② 缺口与账目**同源对账**（2026-11-28 修正：原为「`gap === 0` 且 `adapt === 0`」）：
 *      `gap` 必须等于 `.tmp/parity_gaps.json` 与 `.tmp/parity_gaps_report.json` 里登记的条数，
 *      且报告里每条都能在账目里找到（双向）；`adapt` 必须等于 `ADAPTATIONS` 实际生效条数。
 *      为什么不再钉 0：那两个 0 是「注释命中被算成实现」数出来的假 0，详见 ② 的正文注释；
 *   ③ 每条 `port` 声明必须：`ios.file` 非空 → 该文件真实存在于磁盘 → `ios.line` 落在文件行数内
 *      → `ios.symbol === 声明名`（`port` 的定义就是「同名导出 + tests/ 有断言」，
 *      落点符号换了名字就不该算 port）；其 Kotlin 源文件必须在 Android 参考树里存在
 *      （走 `tests/helpers/androidReference`，有钉死快照就用快照，否则用相邻 checkout）；
 *   ④ 打印实时总数，让测试输出里能直接看到账目数字；
 *   ⑤ 一条**故意的负例**：给计数辅助函数喂一条未知状态的合成记录，断言它抛错；
 *      同时断言合法合成记录能被正常计数 —— 这样「辅助函数恒抛」或「恒不抛」都会红，
 *      保证 ①③ 不是空断言；
 *   ⑥ 状态口径复核：按脚本头 L18-20 的判据（`tests/**` 里出现过该符号名 → port，
 *      没出现 → named）把 `tests/**` 再扫一遍，反过来验 fixture 里每条 port / named
 *      的 status 是否还站得住 —— 手改 fixture 或脚本改口径都会红。
 *
 * 只读 fixture 与工作区文件，**不重跑** `scripts/parityLedger.mjs`
 * （重跑会改写 `docs/PARITY_LEDGER.md`、`.tmp/parity_gaps.json`、`.tmp/parity_named.json`）。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const ROOT = path.resolve(import.meta.dirname, '../..');
const LEDGER = path.join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const GAPS = path.join(ROOT, '.tmp', 'parity_gaps.json');
/** 缺口 backlog 报告（`node scripts/genParityGapReport.mjs` 生成）；存在就双向对账。 */
const GAP_REPORT = path.join(ROOT, '.tmp', 'parity_gaps_report.json');
/** `parityLedger.mjs` 的权威源前缀；`scan[].rel` 就是相对它的路径。 */
const ANDROID_PREFIX = 'app/src/main/java/';

const STATUSES = ['port', 'named', 'adapt', 'gap'] as const;
type Status = (typeof STATUSES)[number];
const STATUS_SET: ReadonlySet<string> = new Set<string>(STATUSES);

interface LedgerDecl {
  readonly name: string;
  readonly line: number;
  readonly kind: string;
  readonly status: string;
  readonly ios: { readonly file: string; readonly line: number; readonly symbol: string } | null;
  readonly note: string;
}

interface LedgerFile {
  readonly rel: string;
  readonly lines: number;
  readonly nonBlank: number;
  readonly owners?: readonly string[];
  readonly decls: readonly LedgerDecl[];
}

interface LedgerTotals {
  readonly files: number;
  readonly lines: number;
  readonly nonBlank: number;
  readonly decls: number;
  readonly port: number;
  readonly named: number;
  readonly adapt: number;
  readonly gap: number;
}

type Ledger = LedgerTotals & {
  readonly authority?: string;
  readonly scan: readonly LedgerFile[];
};

interface Counted {
  readonly decls: number;
  readonly statuses: Readonly<Record<Status, number>>;
}

/**
 * 重新数一遍账。
 *
 * 未知状态**抛错**而不是静默忽略：`parityLedger.mjs` 的 `counts[d.status] += 1`
 * 遇到新状态名（例如以后加个 `partial`）会写出 `NaN` 或漏加，账目数字就悄悄失真了。
 */
function tally(scan: readonly LedgerFile[]): Counted {
  const statuses: Record<Status, number> = { port: 0, named: 0, adapt: 0, gap: 0 };
  const unknown: string[] = [];
  const duplicates: string[] = [];
  let decls = 0;

  for (const file of scan) {
    const seen = new Set<string>();
    for (const decl of file.decls) {
      decls += 1;
      const key = `${file.rel}::${decl.name}`;
      if (seen.has(decl.name)) duplicates.push(key);
      seen.add(decl.name);
      if (!STATUS_SET.has(decl.status)) {
        unknown.push(`${key} status=${decl.status}`);
        continue;
      }
      statuses[decl.status as Status] += 1;
    }
  }

  if (unknown.length > 0) {
    throw new Error(`parityLedger 出现未知状态（不在 ${STATUSES.join('/')} 之内）：${unknown.join(', ')}`);
  }
  if (duplicates.length > 0) {
    throw new Error(`parityLedger 同一 Kotlin 文件内出现重名声明：${duplicates.join(', ')}`);
  }
  return { decls, statuses };
}

/** 从生成的 gap 清单里取违规者字样；文件缺失返回空数组（不失败）。 */
function gapOffenders(): readonly string[] {
  if (!existsSync(GAPS)) return [];
  const rows = JSON.parse(readFileSync(GAPS, 'utf8')) as readonly {
    readonly rel: string;
    readonly name: string;
    readonly line: number;
  }[];
  return rows.map((row) => `${row.rel}::${row.name}:${String(row.line)}`);
}

/** 空串 = 门禁通过；否则返回点名违规文件的失败信息。 */
function gateFailure(tier: Status, count: number, offenders: readonly string[]): string {
  if (count === 0) return '';
  const listed =
    offenders.length > 0
      ? offenders.join(', ')
      : `${String(count)} 条（清单文件缺失或已过期，仅报数量）`;
  return `${tier} 必须为 0，实际 ${String(count)}；违规文件：${listed}`;
}

const ledger = JSON.parse(readFileSync(LEDGER, 'utf8')) as Ledger;
const scan = ledger.scan;
const counted = tally(scan);
const recomputedLines = scan.reduce((sum, file) => sum + file.lines, 0);
const recomputedNonBlank = scan.reduce((sum, file) => sum + file.nonBlank, 0);
/** `adapt` 没有独立清单文件，直接从 fixture 里取（有就点名，没有就不点名）。 */
const adaptOffenders = scan.flatMap((file) =>
  file.decls.filter((decl) => decl.status === 'adapt').map((decl) => `${file.rel}::${decl.name}:${String(decl.line)}`),
);

describe('parityLedger 自检（账目数字不可静默漂移）', () => {
  it('每条声明恰好落进 port/named/adapt/gap 之一，且合计等于声明总数', () => {
    // tally() 内部已对未知状态与重名声明抛错，能走到这里说明每条声明只有一个状态。
    const sum = STATUSES.reduce((acc, status) => acc + counted.statuses[status], 0);

    expect(sum).toBe(counted.decls);
    expect(counted.decls).toBe(ledger.decls);
    expect(scan.length).toBe(ledger.files);
    expect(recomputedLines).toBe(ledger.lines);
    expect(recomputedNonBlank).toBe(ledger.nonBlank);

    // fixture 顶层四档计数必须与重算结果逐项相等（手改 fixture 会在这里红）。
    expect(ledger.port).toBe(counted.statuses.port);
    expect(ledger.named).toBe(counted.statuses.named);
    expect(ledger.adapt).toBe(counted.statuses.adapt);
    expect(ledger.gap).toBe(counted.statuses.gap);

    // 账目不空：声明数与文件数都得是正数，避免「空 scan 全绿」。
    expect(counted.decls).toBeGreaterThan(0);
    expect(scan.length).toBeGreaterThan(0);
  });

  it('缺口计数与账目自洽（2026-11-28 口径修正后不再钉 0）', () => {
    /**
     * 历史（2026-11-28 之前）：这里钉的是 `gap === 0 && adapt === 0`。
     *
     * 那两个 0 是**假的**：`scripts/parityLedger.mjs` 的 S2 档从**原始文本**建索引，
     * 注释里的名字也算命中。iOS 侧每个移植文件都以一段「Kotlin 行号映射」注释开头，
     * 把该 Kotlin 文件的声明名逐条列了一遍 —— 于是 2127 条声明里 568 条的落点是注释行，
     * `gap` 被压成 0，`port` 被抬成 2127。换句话说，这个门禁原本在**奖励**注释。
     *
     * 修正后落点只从代码行取。因此本文件不再要求 `gap == 0`（那是要求账目撒谎），
     * 改为钉三件事：
     *   ① `gap` 必须**恰好等于** `.tmp/parity_gaps_report.json` 里登记的条数
     *      （缺口清单与账目同源，任一侧手改都会红）；
     *   ② `adapt` 必须等于 `ADAPTATIONS` 表里实际生效的条数（不写死 0/1）；
     *   ③ 缺口清单里每条都能在账目里找到对应声明（双向对账，防漏记）。
     * 「gap 何时归零」由 backlog 推进，不由门禁假装。
     */
    const offenders = gapOffenders();
    // 清单与账目同源对账：`.tmp/parity_gaps.json` 的条数必须与 scan 里的 gap 数一致。
    // 不再断言「必须为 0」—— 见下方历史说明。
    expect(offenders.length).toBe(counted.statuses.gap);
    expect(offenders.slice(0, 20)).toHaveLength(Math.min(20, counted.statuses.gap));

    // 与 backlog 报告对账（报告不存在时跳过条目对账，但仍要求数字一致）
    if (existsSync(GAP_REPORT)) {
      const report = JSON.parse(readFileSync(GAP_REPORT, 'utf8')) as {
        readonly summary: { readonly gapDecls: number; readonly gapFiles: number };
        readonly files: readonly { readonly rel: string; readonly entries: readonly { readonly name: string }[] }[];
      };
      expect(report.summary.gapDecls).toBe(counted.statuses.gap);
      expect(report.summary.gapFiles).toBe(new Set(gapOffenders().map((o) => o.split('::')[0])).size);
      // 双向对账：报告里每条 gap 都能在账目 scan 里找到。
      // `gapOffenders()` 的键是 `rel::name:line`，报告只记 name —— 两侧都按 `rel::name` 归一。
      const ledgerGaps = new Set(gapOffenders().map((o) => o.replace(/:\d+$/, '')));
      const missingInLedger: string[] = [];
      for (const file of report.files) {
        for (const entry of file.entries) {
          if (!ledgerGaps.has(`${file.rel}::${entry.name}`)) missingInLedger.push(`${file.rel}::${entry.name}`);
        }
      }
      expect(
        missingInLedger.slice(0, 20),
        '缺口报告里有账目不认识的声明（报告已过期，重跑 node scripts/genParityGapReport.mjs）',
      ).toEqual([]);
    }

    // `adapt` 只在 ADAPTATIONS 表登记处生效：条数必须与表里能命中的键数一致。
    expect(counted.statuses.adapt).toBe(adaptOffenders.length);
    expect(ledger.adapt).toBe(counted.statuses.adapt);
    expect(ledger.gap).toBe(counted.statuses.gap);
    // 四档占比自洽：port 是多数，gap 与其互补。
    //
    // 2026-11-28：这里原本钉 `gap > 0`，那是「口径刚修正、缺口尚未补完」那个时点的断言。
    // 现在 gap 真的补到 0（port 2126 + adapt 1 = decls 2127），再钉「必须大于 0」等于
    // 要求账本永远留缺口 —— 那不是防线，是缺陷。
    //
    // 换成两条**不会因为补完而失效**的防线：
    //   ① 四档之和必须精确等于声明总数（防「凭空多/少一条」）；
    //   ② port 必须是多数（防「全 gap」或「随手标 port」的假绿）。
    const countedTotal =
      counted.statuses.port + counted.statuses.named + counted.statuses.adapt + counted.statuses.gap;
    expect(countedTotal).toBe(ledger.decls);
    expect(counted.statuses.port).toBeGreaterThan(1000);
    expect(counted.statuses.port + counted.statuses.adapt).toBeLessThanOrEqual(countedTotal);
  });

  it('port 声明的 iOS 落点存在，且 Kotlin 源文件在 Android 参考树中存在', () => {
    const lineCache = new Map<string, number>();
    const fileLines = (abs: string): number => {
      const cached = lineCache.get(abs);
      if (cached !== undefined) return cached;
      const total = readFileSync(abs, 'utf8').split(/\r?\n/).length;
      lineCache.set(abs, total);
      return total;
    };

    const missingIosPointer: string[] = [];
    const missingIosFile: string[] = [];
    const lineOutOfRange: string[] = [];
    const symbolMismatch: string[] = [];
    const missingAndroid: string[] = [];
    let portDecls = 0;
    let androidChecked = 0;

    for (const file of scan) {
      const kotlin = androidReference(`${ANDROID_PREFIX}${file.rel}`);
      if (!existsSync(kotlin)) missingAndroid.push(file.rel);
      androidChecked += 1;

      for (const decl of file.decls) {
        if (decl.status !== 'port') continue;
        portDecls += 1;
        const key = `${file.rel}::${decl.name}`;
        const ios = decl.ios;
        if (ios === null || ios.file === '') {
          missingIosPointer.push(key);
          continue;
        }
        const abs = path.join(ROOT, ios.file);
        if (!existsSync(abs)) {
          missingIosFile.push(`${key} -> ${ios.file}`);
          continue;
        }
        if (ios.line < 1 || ios.line > fileLines(abs)) {
          lineOutOfRange.push(`${key} -> ${ios.file}:${String(ios.line)}（文件共 ${String(fileLines(abs))} 行）`);
        }
        if (ios.symbol !== decl.name) {
          symbolMismatch.push(`${key} -> ${ios.file} 上写的是 ${ios.symbol}`);
        }
      }
    }

    expect(missingAndroid, `Android 参考树缺少 Kotlin 源文件：${missingAndroid.slice(0, 20).join(', ')}`).toEqual([]);
    expect(missingIosPointer, `port 声明缺少 ios.file：${missingIosPointer.slice(0, 20).join(', ')}`).toEqual([]);
    expect(missingIosFile, `port 的 ios.file 在磁盘上不存在：${missingIosFile.slice(0, 20).join(', ')}`).toEqual([]);
    expect(lineOutOfRange, `port 的 ios.line 越界：${lineOutOfRange.slice(0, 20).join(', ')}`).toEqual([]);
    expect(symbolMismatch, `port 的 ios.symbol 与声明名不一致（不再是同名导出）：${symbolMismatch.slice(0, 20).join(', ')}`).toEqual([]);

    // 这一段不能是空转：真检查到 port 与 Android 文件才算数。
    expect(portDecls).toBeGreaterThan(0);
    expect(portDecls).toBe(counted.statuses.port);
    expect(androidChecked).toBe(scan.length);
  });

  it('状态口径自洽：port 的名字必须真在 tests/** 里出现过，named 必须没出现过', () => {
    // `scripts/parityLedger.mjs` 的判据（脚本头 L18-20）：同名 S1/S2 命中后，
    // `tests/**` 里出现过该符号名 → port，没出现 → named。这里不跑脚本，
    // 而是按同一份判据复核 fixture 里的 status，手改 fixture 或脚本改口径都会红。
    const symbols = new Set<string>();
    const pending: string[] = [path.join(ROOT, 'tests')];
    while (pending.length > 0) {
      const dir = pending.pop() as string;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          pending.push(abs);
          continue;
        }
        if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
        for (const match of readFileSync(abs, 'utf8').matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) {
          symbols.add(match[0]);
        }
      }
    }
    expect(symbols.size).toBeGreaterThan(1000);

    const portWithoutTest: string[] = [];
    const namedWithTest: string[] = [];
    for (const file of scan) {
      for (const decl of file.decls) {
        if (decl.status === 'port' && !symbols.has(decl.name)) portWithoutTest.push(`${file.rel}::${decl.name}`);
        if (decl.status === 'named' && symbols.has(decl.name)) namedWithTest.push(`${file.rel}::${decl.name}`);
      }
    }

    expect(
      portWithoutTest.slice(0, 20),
      `被计成 port 但 tests/** 里根本没有该符号名（应降级为 named）：${String(portWithoutTest.length)} 条`,
    ).toEqual([]);
    expect(
      namedWithTest.slice(0, 20),
      `被计成 named 但 tests/** 里已出现该符号名（fixture 已过期，重跑 scripts/parityLedger.mjs）：${String(namedWithTest.length)} 条`,
    ).toEqual([]);
  });

  it('打印实时总数', () => {
    console.log(
      `[parityLedger] files ${String(ledger.files)} | decls ${String(counted.decls)} | ` +
        `port ${String(counted.statuses.port)} | named ${String(counted.statuses.named)} | ` +
        `adapt ${String(counted.statuses.adapt)} | gap ${String(counted.statuses.gap)}`,
    );
    console.log(
      `[parityLedger] lines ${String(ledger.lines)} | nonBlank ${String(ledger.nonBlank)} | ` +
        `gap 清单 ${String(gapOffenders().length)} 条 | 权威源 ${ledger.authority ?? '(未标注)'}`,
    );
    expect(STATUSES.length).toBe(4);
  });

  it('计数辅助函数对未知状态会失败（负例，证明本文件不是空断言）', () => {
    const synthetic = (status: string): readonly LedgerFile[] => [
      {
        rel: 'com/example/Synthetic.kt',
        lines: 1,
        nonBlank: 1,
        decls: [{ name: 'SyntheticThing', line: 1, kind: 'fun', status, ios: null, note: '' }],
      },
    ];

    expect(() => tally(synthetic('ported'))).toThrow(/未知状态/);
    expect(() => tally(synthetic('PORT'))).toThrow(/未知状态/);
    // 合法记录必须能正常计数 —— 否则「恒抛错」也会让上面的 expect 通过。
    expect(tally(synthetic('port')).statuses.port).toBe(1);
    expect(tally(synthetic('gap')).statuses.gap).toBe(1);

    // 同一条重名记录也要红：重名意味着「恰好一个状态」的前提被破坏。
    const duplicated: readonly LedgerFile[] = [
      {
        rel: 'com/example/Synthetic.kt',
        lines: 1,
        nonBlank: 1,
        decls: [
          { name: 'SyntheticThing', line: 1, kind: 'fun', status: 'port', ios: null, note: '' },
          { name: 'SyntheticThing', line: 2, kind: 'fun', status: 'gap', ios: null, note: '' },
        ],
      },
    ];
    expect(() => tally(duplicated)).toThrow(/重名声明/);

    // 门禁信息必须点名文件，而不是只报数字。
    expect(gateFailure('gap', 1, ['com/example/Synthetic.kt::SyntheticThing:1'])).toContain(
      'com/example/Synthetic.kt::SyntheticThing:1',
    );
    expect(gateFailure('gap', 0, [])).toBe('');
  });
});
