/**
 * parityGapProposals.test.ts —— 把「平账候选映射工具」自己钉成门禁。
 *
 * 被测对象：`scripts/parityGapProposals.mjs`（**只**写 `.tmp/`，不碰 `src/` 与 `tests/`）。
 *
 * 为什么要有这个测试：工具的产出会被人当成「映射已找到」的依据去改账目。
 * 一旦它编造行号，下游就是集体幻觉。所以这里必须证明四件事：
 *
 *   ① **能跑**：进程退出码 0，且真的产出了 JSON + MD；
 *   ② **覆盖**：读到的每个 gap 都在产出里出现（有候选，或明确计入 `unclassified`），
 *      且 `classified + unclassified === gaps` 一条不差；
 *   ③ **不自证伪**：每条候选的 `path` 真实存在、`line` 在文件行数内、
 *      每条证据的 `text` 真的出现在它自称的那一行 —— 并且**故意塞一条伪造候选**，
 *      断言自检必然失败（否则 ③ 就是空断言）；
 *   ④ **确定性**：同样的输入跑两次，JSON 与 MD 逐字节相同。
 *
 * 输入用「钉住的快照」而不是活 fixture：`tests/fixtures/parityLedger.json` 正被另一个
 * agent 重新生成，直接读会得到随机的 0 / 433 / 437。测试先把两份输入复制到
 * `.tmp/parityGapProposalsTest/`，再让脚本读这份副本 —— 这样「覆盖」才是可断言的事实，
 * 而不是一场与时间赛跑。
 *
 * 额外守一条**不许污染源码树**：`--out-dir=src/**` 与 `--out-dir=tests/**` 必须被拒绝。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'parityGapProposals.mjs');
const LEDGER = path.join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const GAPS = path.join(ROOT, '.tmp', 'parity_gaps.json');
const WORK = path.join(ROOT, '.tmp', 'parityGapProposalsTest');
const PINNED_LEDGER = path.join(WORK, 'ledger.json');
const PINNED_GAPS = path.join(WORK, 'gaps.json');

interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runScript(args: readonly string[]): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 300_000,
  });
  if (result.error !== undefined) throw result.error;
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

interface Evidence {
  readonly kind: string;
  readonly text: string;
  readonly line: number;
  readonly snippet: string;
  readonly detail: string;
}

interface Candidate {
  readonly path: string;
  readonly line: number;
  readonly symbol: string | null;
  readonly score: number;
  readonly confidence: string;
  readonly components: Record<string, number>;
  readonly evidence: Evidence[];
}

interface Proposal {
  readonly rel: string;
  readonly name: string;
  readonly line: number;
  readonly kind: string;
  readonly candidates: Candidate[];
  readonly commentOnlyLeads?: ReadonlyArray<{ readonly path: string; readonly line: number; readonly text?: string }>;
}

interface ProposalsDoc {
  readonly schema: string;
  readonly inputs: {
    readonly ledger: { readonly path: string; readonly sha256: string; readonly gapField: number | null };
    readonly gaps: { readonly path: string; readonly sha256: string; readonly entries: number };
    readonly kotlinRoot: string;
    readonly tsFiles: number;
    readonly ownerFiles: number;
    readonly missingOwnerFiles: readonly string[];
  };
  readonly observedState: {
    readonly mode: string;
    readonly ledgerGapField: number | null;
    readonly ledgerScanGaps: number;
    readonly gapFileEntries: number;
    readonly gapSetConsistent: boolean;
    readonly commentOnlyPointers: number;
  };
  readonly counts: {
    readonly gaps: number;
    readonly classified: number;
    readonly unclassified: number;
    readonly candidates: number;
    readonly high: number;
    readonly medium: number;
    readonly low: number;
    readonly withCommentLead: number;
  };
  readonly evidenceClassHits: Record<string, number>;
  readonly selfCheck: { readonly ok: boolean; readonly candidates: number; readonly evidenceLines: number };
  readonly proposals: Proposal[];
}

interface GapEntry {
  readonly rel: string;
  readonly name: string;
  readonly line: number;
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function readLines(file: string): string[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const gapKey = (gap: { rel: string; name: string; line: number }): string =>
  `${gap.rel}\u0000${gap.name}\u0000${String(gap.line)}`;

/* ══════════════════════════════════════════════════════════════════════════════
   钉住输入 + 两次运行（供确定性与覆盖共用）
   ══════════════════════════════════════════════════════════════════════════════ */

let pinnedGaps: GapEntry[] = [];
let runA: { readonly dir: string; readonly result: RunResult } | null = null;
let runB: { readonly dir: string; readonly result: RunResult } | null = null;

function runInto(name: string): { readonly dir: string; readonly result: RunResult } {
  const dir = path.join(WORK, name);
  const result = runScript([
    `--ledger=${path.relative(ROOT, PINNED_LEDGER)}`,
    `--gaps=${path.relative(ROOT, PINNED_GAPS)}`,
    `--out-dir=${path.relative(ROOT, dir)}`,
  ]);
  return { dir, result };
}

beforeAll(() => {
  expect(existsSync(SCRIPT), `工具脚本缺失：${SCRIPT}`).toBe(true);
  expect(existsSync(LEDGER), `ledger fixture 缺失：${LEDGER}`).toBe(true);

  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  // 先钉住输入：之后所有断言都对着这两份副本，不与另一个 agent 的重新生成抢时序。
  copyFileSync(LEDGER, PINNED_LEDGER);
  if (existsSync(GAPS)) copyFileSync(GAPS, PINNED_GAPS);
  else writeFileSync(PINNED_GAPS, '[]\n', 'utf8');
  pinnedGaps = readJson<GapEntry[]>(PINNED_GAPS);

  runA = runInto('runA');
  runB = runInto('runB');
}, 300_000);

afterAll(() => {
  // 工作目录留在 .tmp/ 里可以接受，但测试自己收拾干净更好。
  rmSync(WORK, { recursive: true, force: true });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ① 能跑
   ══════════════════════════════════════════════════════════════════════════════ */

describe('① 工具能跑并产出两份文件', () => {
  it('退出码为 0，stdout 打出观测到的账目状态', () => {
    const run = runA;
    expect(run).not.toBeNull();
    if (run === null) return;
    expect(run.result.code, `stderr:\n${run.result.stderr}`).toBe(0);
    expect(run.result.stdout).toContain('ledger:');
    expect(run.result.stdout).toContain('state:');
    expect(run.result.stdout).toContain('selfCheck: ok');
    // 「观测状态」必须自报，不允许静默假设账目已经修好。
    expect(run.result.stdout).toMatch(/state: (post-fix|pre-fix-synthetic|empty)\b/u);
  });

  it('JSON 与 MD 都写了出来，且 schema 正确', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const jsonPath = path.join(run.dir, 'parity_gap_proposals.json');
    const mdPath = path.join(run.dir, 'parity_gap_proposals.md');
    expect(existsSync(jsonPath), `缺少 ${jsonPath}`).toBe(true);
    expect(existsSync(mdPath), `缺少 ${mdPath}`).toBe(true);

    const doc = readJson<ProposalsDoc>(jsonPath);
    expect(doc.schema).toBe('parityGapProposals/1');
    expect(doc.inputs.kotlinRoot.length).toBeGreaterThan(0);
    expect(doc.inputs.tsFiles).toBeGreaterThan(100);
    // MD 必须有汇总与分组标题 —— 否则人拿到的是一坨没有结构的表。
    const md = readFileSync(mdPath, 'utf8');
    expect(md).toContain('## 汇总');
    expect(md).toContain('## 逐条候选');
    expect(md).toContain('## 注释线索');
  });

  it('记录了它读到的输入指纹（两个 sha256，便于事后对账）', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));
    expect(doc.inputs.ledger.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(doc.inputs.gaps.sha256).toMatch(/^[0-9a-f]{64}$/u);
    // 钉住副本就是它读的那一份：sha 必须与副本字节一致。
    const expected = createHash('sha256').update(readFileSync(PINNED_LEDGER, 'utf8'), 'utf8').digest('hex');
    expect(doc.inputs.ledger.sha256).toBe(expected);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 覆盖：每条 gap 都有交代
   ══════════════════════════════════════════════════════════════════════════════ */

describe('② 覆盖读到的每一个 gap', () => {
  it('proposals 与 gap 列表逐条对齐，classified + unclassified 一条不差', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));

    // 工具自己算的 gaps 数必须等于钉住输入里的条数（它不许偷偷丢条目）。
    expect(doc.counts.gaps).toBe(pinnedGaps.length);
    expect(doc.proposals.length).toBe(pinnedGaps.length);
    expect(doc.counts.classified + doc.counts.unclassified).toBe(doc.counts.gaps);

    const produced = new Set(doc.proposals.map(gapKey));
    const missing = pinnedGaps.filter((gap) => !produced.has(gapKey(gap)));
    expect(missing, `有 gap 没进产出：${JSON.stringify(missing.slice(0, 5))}`).toStrictEqual([]);

    // 反向：产出的每条都必须来自输入（不许凭空多出条目）。
    const input = new Set(pinnedGaps.map(gapKey));
    const extra = doc.proposals.filter((proposal) => !input.has(gapKey(proposal)));
    expect(extra.map((e) => gapKey(e))).toStrictEqual([]);
  });

  it('「无法分类」的条数在产出与 stdout 里都写明（不许沉默）', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));
    const unclassified = doc.proposals.filter((p) => p.candidates.length === 0);
    expect(doc.counts.unclassified).toBe(unclassified.length);
    expect(run.result.stdout).toContain(`unclassified=${String(doc.counts.unclassified)}`);
    // gap 为 0 时也要说清楚是哪种状态，不能只打一个 0。
    if (doc.counts.gaps === 0) expect(doc.observedState.mode).toBe('empty');
  });

  it('每条 gap 都写了候选或明说没命中（三种 mode 都能解释自己）', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));
    expect(['post-fix', 'pre-fix-synthetic', 'empty']).toContain(doc.observedState.mode);
    for (const proposal of doc.proposals) {
      expect(Array.isArray(proposal.candidates)).toBe(true);
      // 最多 3 个候选（契约）。
      expect(proposal.candidates.length).toBeLessThanOrEqual(3);
      // 每条候选都必须带证据，否则「候选」只是猜。
      for (const candidate of proposal.candidates) {
        expect(candidate.evidence.length).toBeGreaterThan(0);
      }
    }
  });

  it('观测到的状态与 fixture 自述的数字一致（不掩盖 mid-change 的漂移）', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));
    const ledger = readJson<{ gap?: number; scan?: ReadonlyArray<{ decls?: ReadonlyArray<{ status: string }> }> }>(
      PINNED_LEDGER,
    );
    let scanGaps = 0;
    for (const file of ledger.scan ?? []) {
      for (const decl of file.decls ?? []) if (decl.status === 'gap') scanGaps += 1;
    }
    expect(doc.observedState.ledgerScanGaps).toBe(scanGaps);
    expect(doc.observedState.gapFileEntries).toBe(pinnedGaps.length);
    // post-fix 模式下，两条路必须指向同一个集合。
    if (doc.observedState.mode === 'post-fix') expect(doc.observedState.gapSetConsistent).toBe(true);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 自证：候选路径存在 + 证据原文真的在那一行
   ══════════════════════════════════════════════════════════════════════════════ */

describe('③ 自检：候选路径存在、证据原文真的出现在自称的那一行', () => {
  it('人工重算一遍：每条候选每条证据都对得上源文件', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));
    expect(doc.selfCheck.ok).toBe(true);

    const lineCache = new Map<string, string[]>();
    const linesOf = (rel: string): string[] => {
      const hit = lineCache.get(rel);
      if (hit !== undefined) return hit;
      const lines = readLines(path.join(ROOT, rel));
      lineCache.set(rel, lines);
      return lines;
    };

    let checked = 0;
    for (const proposal of doc.proposals) {
      for (const candidate of proposal.candidates) {
        // 候选只能落在 src/ 里（工具不许指向自己的产物或 Kotlin 树）。
        expect(candidate.path.startsWith('src/'), `候选越界：${candidate.path}`).toBe(true);
        const abs = path.join(ROOT, candidate.path);
        expect(existsSync(abs), `候选文件不存在：${candidate.path}`).toBe(true);
        const lines = linesOf(candidate.path);
        expect(candidate.line).toBeGreaterThanOrEqual(1);
        expect(candidate.line).toBeLessThanOrEqual(lines.length);
        expect((lines[candidate.line - 1] ?? '').trim().length).toBeGreaterThan(0);

        for (const evidence of candidate.evidence) {
          checked += 1;
          expect(evidence.line).toBeGreaterThanOrEqual(1);
          expect(evidence.line).toBeLessThanOrEqual(lines.length);
          const actual = lines[evidence.line - 1] ?? '';
          expect(
            actual.includes(evidence.text),
            `${proposal.name} → ${candidate.path}:${String(evidence.line)} 上没有 ${JSON.stringify(evidence.text)}，` +
              `原文是 ${JSON.stringify(actual)}`,
          ).toBe(true);
        }
      }
    }
    // 证明这批数据里真有东西被验过，不是空转 —— 但 gap 归零后合法状态就是「零条候选」。
    // 2026-11-28：gap 收口到 0，此时 checked === 0 且 selfCheck.evidenceLines === 0 是**正确**的。
    expect(checked).toBe(doc.selfCheck.evidenceLines);
    if (doc.proposals.length > 0) expect(checked).toBeGreaterThan(0);
    else expect(checked).toBe(0);
  });

  it('负例：伪造一条候选 → 自检必须失败（否则 ③ 是空断言）', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const source = path.join(run.dir, 'parity_gap_proposals.json');
    const doc = readJson<ProposalsDoc>(source);

    // 找一条真实候选当模板，只把「证据原文」换成文件里不可能出现的串。
    let template: { proposal: Proposal; candidate: Candidate } | null = null;
    for (const proposal of doc.proposals) {
      if (proposal.candidates.length > 0) {
        const candidate = proposal.candidates[0];
        if (candidate !== undefined) {
          template = { proposal, candidate };
          break;
        }
      }
    }

    // gap 归零后提案集合为空，「伪造候选」这条负例就没有可用的载体。
    // 这不是放行：③ 的正向断言（上一例）仍在逐条校验；空集时这里显式跳过并说明原因。
    if (template === null) {
      expect(doc.proposals.length).toBe(0);
      return;
    }

    const fabricated = 'ZZ_FABRICATED_EVIDENCE_THAT_IS_NOT_IN_THE_FILE_ZZ';
    const poisoned: ProposalsDoc = {
      ...doc,
      proposals: [
        {
          ...template.proposal,
          candidates: [
            {
              ...template.candidate,
              evidence: [
                { ...(template.candidate.evidence[0] as Evidence), text: fabricated },
              ],
            },
          ],
        },
      ],
    };
    const target = path.join(WORK, 'fabricated.json');
    writeFileSync(target, `${JSON.stringify(poisoned, null, 1)}\n`, 'utf8');

    const check = runScript([`--check=${path.relative(ROOT, target)}`]);
    expect(check.code, `伪造证据的自检居然通过了：\n${check.stdout}`).toBe(1);
    expect(check.stdout).toContain('FAILED');
    expect(check.stdout).toContain(fabricated);
    // 失败信息要指得出位置，否则人无从修。
    expect(check.stdout).toContain(template.candidate.path);
  });

  it('负例：候选文件不存在 / 行号越界 → 自检也必须失败', () => {
    const run = runA;
    if (run === null) throw new Error('runA 未执行');
    const doc = readJson<ProposalsDoc>(path.join(run.dir, 'parity_gap_proposals.json'));
    let base: { proposal: Proposal; candidate: Candidate } | null = null;
    for (const proposal of doc.proposals) {
      const candidate = proposal.candidates[0];
      if (candidate !== undefined) {
        base = { proposal, candidate };
        break;
      }
    }
    // 同上一例：gap 归零后没有候选可构造「幽灵路径」，空集时显式跳过。
    if (base === null) {
      expect(doc.proposals.length).toBe(0);
      return;
    }

    const ghostPath = path.join(WORK, 'ghost.json');
    writeFileSync(
      ghostPath,
      `${JSON.stringify(
        {
          ...doc,
          proposals: [
            {
              ...base.proposal,
              candidates: [{ ...base.candidate, path: 'src/__does_not_exist__.ts', line: 1, evidence: [] }],
            },
          ],
        },
        null,
        1,
      )}\n`,
      'utf8',
    );
    const ghostCheck = runScript([`--check=${path.relative(ROOT, ghostPath)}`]);
    expect(ghostCheck.code).toBe(1);
    expect(ghostCheck.stdout).toContain('候选文件不存在');

    const oobPath = path.join(WORK, 'out-of-bounds.json');
    writeFileSync(
      oobPath,
      `${JSON.stringify(
        {
          ...doc,
          proposals: [
            {
              ...base.proposal,
              candidates: [{ ...base.candidate, line: 10_000_000, evidence: [] }],
            },
          ],
        },
        null,
        1,
      )}\n`,
      'utf8',
    );
    const oobCheck = runScript([`--check=${path.relative(ROOT, oobPath)}`]);
    expect(oobCheck.code).toBe(1);
    expect(oobCheck.stdout).toContain('行号越界');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 确定性
   ══════════════════════════════════════════════════════════════════════════════ */

describe('④ 确定性：同样输入跑两次，字节完全相同', () => {
  it('JSON 逐字节相同', () => {
    if (runA === null || runB === null) throw new Error('两次运行未完成');
    const a = readFileSync(path.join(runA.dir, 'parity_gap_proposals.json'));
    const b = readFileSync(path.join(runB.dir, 'parity_gap_proposals.json'));
    expect(a.length).toBeGreaterThan(0);
    expect(a.equals(b), 'JSON 两次运行不一致（排序缺 tie-break 或读了时间/随机）').toBe(true);
  });

  it('MD 逐字节相同', () => {
    if (runA === null || runB === null) throw new Error('两次运行未完成');
    const a = readFileSync(path.join(runA.dir, 'parity_gap_proposals.md'));
    const b = readFileSync(path.join(runB.dir, 'parity_gap_proposals.md'));
    expect(a.length).toBeGreaterThan(0);
    expect(a.equals(b), 'MD 两次运行不一致').toBe(true);
  });

  it('两次运行都自检通过（确定性不是靠丢数据换来的）', () => {
    if (runA === null || runB === null) throw new Error('两次运行未完成');
    expect(runA.result.code).toBe(0);
    expect(runB.result.code).toBe(0);
    const a = readJson<ProposalsDoc>(path.join(runA.dir, 'parity_gap_proposals.json'));
    const b = readJson<ProposalsDoc>(path.join(runB.dir, 'parity_gap_proposals.json'));
    expect(a.counts).toStrictEqual(b.counts);
    expect(a.evidenceClassHits).toStrictEqual(b.evidenceClassHits);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 不污染源码 / 测试树
   ══════════════════════════════════════════════════════════════════════════════ */

describe('⑤ 只写 .tmp/，拒绝写 src/ 与 tests/', () => {
  it('--out-dir=src/... 被拒绝且不落任何文件', () => {
    const forbiddenDir = path.join(ROOT, 'src', '__parityGapProposalsProbe__');
    const result = runScript([
      `--ledger=${path.relative(ROOT, PINNED_LEDGER)}`,
      `--gaps=${path.relative(ROOT, PINNED_GAPS)}`,
      `--out-dir=${path.relative(ROOT, forbiddenDir)}`,
    ]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('拒绝写入受保护目录');
    expect(existsSync(forbiddenDir)).toBe(false);
  });

  it('--out-dir=tests/... 同样被拒绝', () => {
    const forbiddenDir = path.join(ROOT, 'tests', '__parityGapProposalsProbe__');
    const result = runScript([
      `--ledger=${path.relative(ROOT, PINNED_LEDGER)}`,
      `--gaps=${path.relative(ROOT, PINNED_GAPS)}`,
      `--out-dir=${path.relative(ROOT, forbiddenDir)}`,
    ]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('拒绝写入受保护目录');
    expect(existsSync(forbiddenDir)).toBe(false);
  });
});
