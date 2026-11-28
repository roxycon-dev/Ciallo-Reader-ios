/**
 * ciWorkflowGateIntegrity.test.ts —— CI 门禁的**数据驱动**自检（表驱动，不写死期望）。
 *
 * 为什么另起一个文件（而不是扩展 tests/parity/ciGateInvariants.test.ts）：
 *   那个文件已经把同样的不变量钉住了一遍。这里的价值不在「第二遍」，而在**证明方式**：
 *   ① 期望值全部来自 `INVARIANTS` 表 —— 新增一条门禁是加一行数据，不是加一段断言；
 *   ② 解析器是**严格的**：只接受 GitHub Actions 用到的 YAML 子集，遇到自己不认识的
 *      构造就抛错（不是静默跳过）。静默跳过会让「找不到 = 不变量成立」，这正是门禁
 *      腐坏的典型形态；
 *   ③ 每条不变量都有一个**变异负例**：把真实文本改成「被悄悄降级」的版本，断言审计
 *      确实报错。没有这一层，任何文本断言都可以在自己退化成恒真时仍然全绿。
 *
 * 本文件证明的是**文本事实**：命令在不在、作用域对不对、有没有被 continue-on-error /
 * 固定 sleep 掩盖、顺序对不对、复验路径是不是真实 bundle 路径。命令在 runner 上真的
 * 能 exit 0 属于 runner 级事实，只能在 ubuntu-latest / macos-26 上跑出来，这里不假装。
 *
 * 只读：不写文件、不联网、不跑构建、不执行 bash 或 python。
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/* ══════════════════════════════════════════════════════════════════════════════
   0. 被测文件
   ══════════════════════════════════════════════════════════════════════════════ */

const IOS_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(IOS_ROOT, '..');

const FILES = {
  ci: path.join(REPO_ROOT, '.github/workflows/ci.yml'),
  nativeIos: path.join(REPO_ROOT, '.github/workflows/native-ios.yml'),
  buildIpa: path.join(IOS_ROOT, 'scripts/build-ipa.sh'),
  stager: path.join(IOS_ROOT, 'scripts/stage-mangajanai-model.sh'),
  waiter: path.join(IOS_ROOT, 'scripts/wait-ios-capabilities.py'),
} as const;

type FileKey = keyof typeof FILES;

const read = (key: FileKey): string => fs.readFileSync(FILES[key], 'utf8');

/* ══════════════════════════════════════════════════════════════════════════════
   1. 严格的 YAML 子集解析器（纯文本，无第三方依赖）
   ══════════════════════════════════════════════════════════════════════════════

   只还原断言需要的那几层：`jobs.<id>` 的标量键、`steps[]` 的键与块标量正文。
   和「宽容的」解析器相反，这里**不认识就抛错**：
     · 非空行缩进不是 2 的倍数 / 跳级缩进  → 抛
     · `jobs:` 下出现解析不了的行          → 抛
     · 步骤里出现重复键（YAML 里后值覆盖前值，等于其中一个被静默丢掉）→ 抛
   理由：这套断言的全部意义是「找不到就必须红」。解析器静默吞行，等于把
   「我没解析到」变成「不变量成立」。
   ---------------------------------------------------------------------------- */

export interface Step {
  readonly name: string;
  readonly uses: string | null;
  readonly run: string;
  readonly ifCondition: string | null;
  readonly id: string | null;
  readonly continueOnError: string | null;
  /** 步骤级 `env:` 的键值（只取标量值）。 */
  readonly env: Readonly<Record<string, string>>;
  readonly line: number;
}

export interface Job {
  readonly id: string;
  readonly name: string | null;
  readonly runsOn: string | null;
  readonly needs: readonly string[];
  readonly continueOnError: string | null;
  readonly steps: readonly Step[];
}

export class WorkflowParseError extends Error {}

const indent = (line: string): number => /^ */u.exec(line)?.[0].length ?? 0;

/** `|` / `>` / `|-` 之类块标量头。 */
const BLOCK_HEAD = /^[|>][+-]?\d*$/u;

/** 把块标量正文还原成去缩进的文本。正文边界由调用方给定的行区间决定。 */
function blockBody(lines: readonly string[], from: number, to: number): string {
  const raw: string[] = [];
  let least = Number.POSITIVE_INFINITY;
  for (let i = from; i < to; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() !== '') least = Math.min(least, indent(line));
    raw.push(line);
  }
  while (raw.length > 0 && (raw[raw.length - 1] ?? '').trim() === '') raw.pop();
  const strip = Number.isFinite(least) ? least : 0;
  return raw.map((line) => (line.trim() === '' ? '' : line.slice(strip))).join('\n');
}

/** 去掉行尾注释（只处理 ` #` 之前有内容的情形，块标量正文不用这个函数）。 */
const stripComment = (value: string): string => value.replace(/\s+#.*$/u, '').trim();

/** 解析 `key: value`；不是键的行返回 null。 */
function keyValue(line: string): { key: string; value: string } | null {
  const match = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/u.exec(line.trim());
  if (match === null) return null;
  return { key: match[1] ?? '', value: (match[2] ?? '').trim() };
}

export function parseWorkflow(text: string, label = 'workflow'): Job[] {
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);

  // ── 前置：整体形状必须是我们认识的（不许有 tab 缩进、不许缩进跳级）──
  lines.forEach((line, index) => {
    if (line.includes('\t')) throw new WorkflowParseError(`${label}:${index + 1} 含制表符，拒绝猜测缩进`);
    if (line.trim() === '' || line.trimStart().startsWith('#')) return;
    const current = indent(line);
    if (current % 2 !== 0) {
      throw new WorkflowParseError(`${label}:${index + 1} 缩进 ${String(current)} 不是 2 的倍数`);
    }
  });
  // 缩进只允许逐级 +2（块标量正文也遵守，因为它在 YAML 里就是按结构缩进写的）。
  // 跳级意味着「这行属于哪个键」无法从文本确定，宁可直接报错也不要猜错。
  let depth = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const current = indent(line);
    if (current > depth + 2) throw new WorkflowParseError(`${label}:${i + 1} 缩进跳级`);
    depth = current;
  }

  // ── jobs: 段 ──
  const jobsLine = lines.findIndex((line) => /^jobs:\s*$/u.test(line));
  if (jobsLine < 0) throw new WorkflowParseError(`${label}: 找不到顶层 jobs:`);

  const jobHeads: { id: string; line: number }[] = [];
  let jobsEnd = lines.length;
  for (let i = jobsLine + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indent(line) === 0) {
      jobsEnd = i;
      break;
    }
    if (indent(line) === 2) {
      const head = /^ {2}([A-Za-z0-9_-]+):\s*$/u.exec(line);
      if (head === null) throw new WorkflowParseError(`${label}:${i + 1} jobs 下的行无法解析：${line.trim()}`);
      jobHeads.push({ id: head[1] ?? '', line: i });
    } else if (indent(line) < 2) {
      throw new WorkflowParseError(`${label}:${i + 1} jobs 段里出现缩进 ${String(indent(line))} 的行`);
    }
  }
  if (jobHeads.length === 0) throw new WorkflowParseError(`${label}: jobs: 下没有任何 job`);

  const jobs: Job[] = [];
  for (let j = 0; j < jobHeads.length; j += 1) {
    const head = jobHeads[j];
    if (head === undefined) continue;
    const end = jobHeads[j + 1]?.line ?? jobsEnd;

    let name: string | null = null;
    let runsOn: string | null = null;
    let jobContinueOnError: string | null = null;
    let needs: string[] = [];
    let stepsAt = -1;

    for (let i = head.line + 1; i < end; i += 1) {
      const line = lines[i] ?? '';
      if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
      if (indent(line) !== 4) {
        if (indent(line) > 4) continue; // 属于上一把键的正文，由各自的解析器处理
        throw new WorkflowParseError(`${label}:${i + 1} job ${head.id} 里出现缩进 ${String(indent(line))} 的行`);
      }
      const entry = keyValue(stripComment(line));
      if (entry === null) throw new WorkflowParseError(`${label}:${i + 1} job ${head.id} 的键无法解析：${line.trim()}`);
      if (entry.key === 'steps') {
        if (entry.value !== '') throw new WorkflowParseError(`${label}:${i + 1} steps 不是块形式`);
        stepsAt = i;
        continue;
      }
      const isBlock = BLOCK_HEAD.test(entry.value);
      const value = isBlock ? blockBody(lines, i + 1, end) : stripComment(entry.value);
      if (entry.key === 'name') name = value;
      else if (entry.key === 'runs-on') runsOn = value;
      else if (entry.key === 'continue-on-error') jobContinueOnError = value;
      else if (entry.key === 'needs') {
        needs = value
          .replace(/[[\]]/gu, '')
          .split(',')
          .map((token) => stripComment(token))
          .filter((token) => token !== '');
      }
    }

    // ── steps ──
    const stepHeads: number[] = [];
    if (stepsAt >= 0) {
      for (let i = stepsAt + 1; i < end; i += 1) {
        const line = lines[i] ?? '';
        if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
        if (indent(line) === 6 && /^ {6}-\s/u.test(line)) stepHeads.push(i);
        else if (indent(line) === 6) throw new WorkflowParseError(`${label}:${i + 1} 步骤不是列表项：${line.trim()}`);
      }
    }
    const steps: Step[] = stepHeads.map((start, position) => parseStep(lines, start, stepHeads[position + 1] ?? end, label));
    jobs.push({ id: head.id, name, runsOn, needs, continueOnError: jobContinueOnError, steps });
  }
  return jobs;
}

function parseStep(lines: readonly string[], start: number, end: number, label: string): Step {
  // 第一行是 `      - name: ...` / `      - uses: ...` / `      - run: ...`
  const headLine = (lines[start] ?? '').replace(/^ {6}-\s?/u, '');
  const fields: { key: string; value: string; line: number }[] = [];
  const headEntry = keyValue(stripComment(headLine));
  if (headEntry !== null) fields.push({ key: headEntry.key, value: headEntry.value, line: start });
  else if (headLine.trim() !== '') throw new WorkflowParseError(`${label}:${start + 1} 步骤头条目无法解析：${headLine.trim()}`);

  for (let i = start + 1; i < end; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indent(line) !== 8) continue;
    const entry = keyValue(stripComment(line));
    if (entry === null) throw new WorkflowParseError(`${label}:${i + 1} 步骤键无法解析：${line.trim()}`);
    fields.push({ key: entry.key, value: entry.value, line: i });
  }

  // 重复键：YAML 里静默取后者，等于前者被吞掉。这里直接报，避免「有一个 continue-on-error 被吃掉」。
  const seen = new Set<string>();
  for (const field of fields) {
    if (seen.has(field.key)) throw new WorkflowParseError(`${label}:${field.line + 1} 步骤内重复键 ${field.key}`);
    seen.add(field.key);
  }

  const pick = (key: string): { value: string; line: number } | null => {
    const index = fields.findIndex((field) => field.key === key);
    if (index < 0) return null;
    const field = fields[index];
    if (field === undefined) return null;
    if (!BLOCK_HEAD.test(field.value)) return { value: stripComment(field.value), line: field.line };
    const next = fields[index + 1]?.line ?? end;
    return { value: blockBody(lines, field.line + 1, next), line: field.line };
  };

  return {
    name: pick('name')?.value ?? '',
    uses: pick('uses')?.value ?? null,
    run: pick('run')?.value ?? '',
    ifCondition: pick('if')?.value ?? null,
    id: pick('id')?.value ?? null,
    continueOnError: pick('continue-on-error')?.value ?? null,
    env: parseStepEnv(lines, start, end, label),
    line: start,
  };
}

/** 解析步骤级 `env:`（`      - name: x` 之后、缩进 8 的 `env:` 及其缩进 10 的子键）。 */
function parseStepEnv(lines: readonly string[], start: number, end: number, label: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (let i = start + 1; i < end; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indent(line) !== 8) continue;
    const entry = keyValue(stripComment(line));
    if (entry === null || entry.key !== 'env') continue;
    if (entry.value !== '') throw new WorkflowParseError(`${label}:${i + 1} 步骤 env 不是块形式`);
    for (let j = i + 1; j < end; j += 1) {
      const child = lines[j] ?? '';
      if (child.trim() === '' || child.trimStart().startsWith('#')) continue;
      if (indent(child) <= 8) break;
      if (indent(child) !== 10) throw new WorkflowParseError(`${label}:${j + 1} env 子项缩进不是 10`);
      const pair = keyValue(stripComment(child));
      if (pair === null) throw new WorkflowParseError(`${label}:${j + 1} env 子项无法解析：${child.trim()}`);
      env[pair.key] = pair.value;
    }
    break;
  }
  return env;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2. 判定小工具
   ══════════════════════════════════════════════════════════════════════════════ */

/** `continue-on-error` 是否真的在掩盖失败（只有 true 系写法才算）。 */
const masks = (value: string | null): boolean =>
  value !== null && /^(?:true|\$\{\{\s*true\s*\}\})$/iu.test(value.trim());

/** 步骤是否无条件执行（`if:` 缺失或恒真）。 */
const unconditional = (condition: string | null): boolean =>
  condition === null || /^always\(\)$/u.test(condition.trim());

const jobOf = (jobs: readonly Job[], id: string): Job | undefined => jobs.find((job) => job.id === id);
const stepsOf = (jobs: readonly Job[], id: string): Step[] => [...(jobOf(jobs, id)?.steps ?? [])];

/** 该步骤是不是「跑命令」而不是「用 action」。 */
const isRunStep = (step: Step): boolean => step.uses === null && step.run.trim() !== '';

/** 一条 gate 的完整描述：命令必须在哪个 job、用怎样的正则匹配。 */
interface GateRow {
  readonly key: string;
  readonly job: string;
  readonly pattern: RegExp;
}

/**
 * (a) 文档（docs/THREE_END_UPDATE_CONTRACT.md §4）声称的八道门禁 + 生产构建。
 * 表驱动：加门禁 = 加一行。审计逐行核对「在指定 job 里、无条件、不可跳过」。
 */
export const GATES: readonly GateRow[] = [
  { key: 'tsc --noEmit', job: 'gates', pattern: /\bnpx tsc --noEmit\b/u },
  { key: 'eslint src tests --max-warnings=0', job: 'gates', pattern: /\bnpx eslint src tests\b[^\n]*--max-warnings=0/u },
  { key: 'vitest run（全套，无路径过滤）', job: 'gates', pattern: /^npx vitest run(?:\s+-[^\n]*)?$/mu },
  { key: 'android-baseline verify', job: 'gates', pattern: /\bnode scripts\/android-baseline\.mjs verify\b/u },
  { key: 'parityLedger', job: 'gates', pattern: /\bnode scripts\/parityLedger\.mjs\b/u },
  { key: 'parityMatrix', job: 'gates', pattern: /\bnode scripts\/parityMatrix\.mjs\b/u },
  { key: 'audit-color-mix --strict', job: 'gates', pattern: /\bnode scripts\/audit-color-mix\.mjs --strict\b/u },
  { key: 'vite build（生产构建）', job: 'web-build', pattern: /\bvite build\b/u },
];

/**
 * (a) 审计：每道 gate 必须**恰好**在一个 run 步骤里出现，且该步骤无条件、不被掩盖。
 * 返回违规描述（空数组 = 通过）。找不到也报，避免「空集恒真」。
 */
export function auditGates(jobs: readonly Job[]): string[] {
  const violations: string[] = [];
  for (const row of GATES) {
    const job = jobOf(jobs, row.job);
    if (job === undefined) {
      violations.push(`缺少 job ${row.job}：gate「${row.key}」无处可跑`);
      continue;
    }
    const hits = job.steps.filter((step) => isRunStep(step) && row.pattern.test(step.run));
    if (hits.length === 0) {
      violations.push(`job ${row.job} 里找不到 gate「${row.key}」`);
      continue;
    }
    for (const step of hits) {
      if (masks(step.continueOnError)) violations.push(`gate「${row.key}」被 continue-on-error 掩盖（步骤「${step.name}」）`);
      if (!unconditional(step.ifCondition)) violations.push(`gate「${row.key}」挂了条件 if: ${String(step.ifCondition)}`);
    }
    if (masks(job.continueOnError)) violations.push(`job ${row.job} 整体挂了 continue-on-error，gate「${row.key}」等于没跑`);
  }
  return violations;
}

/** (b) 被掩盖的步骤只允许是 e2e，且必须紧跟一个**不挂 continue-on-error** 的判因步骤。 */
export function auditMasking(jobs: readonly Job[]): string[] {
  const violations: string[] = [];
  for (const job of jobs) {
    if (masks(job.continueOnError)) violations.push(`job ${job.id} 整体挂了 continue-on-error: ${String(job.continueOnError)}`);
    const steps = [...job.steps];
    steps.forEach((step, index) => {
      if (!masks(step.continueOnError)) return;
      const haystack = `${step.name}\n${step.run}`;
      if (!/\b(?:e2e|playwright)\b/iu.test(haystack)) {
        violations.push(`continue-on-error 落在非 e2e 步骤上：${job.id} /「${step.name}」`);
      }
      for (const row of GATES) {
        if (row.pattern.test(step.run)) {
          violations.push(`continue-on-error 掩盖了 gate「${row.key}」（${job.id} /「${step.name}」）`);
        }
      }
      // 关键：掩盖必须**有条件**。后面必须有一个引用本步 outcome、且自己不被掩盖、
      // 且真的会 exit 1 的步骤来判因；否则 continue-on-error 就是无条件绿灯。
      const guard = steps.slice(index + 1).find((candidate) => {
        const references = step.id !== null && new RegExp(`steps\\.${step.id}\\.outcome`, 'u').test(candidate.ifCondition ?? '');
        return references && !masks(candidate.continueOnError) && /process\.exit\(1\)/u.test(candidate.run);
      });
      if (guard === undefined) {
        violations.push(
          `步骤「${step.name}」的 continue-on-error 没有被限定：后面缺少「引用 steps.${String(step.id)}.outcome、自身不被掩盖、且会 exit 1」的判因步骤`,
        );
      }
    });
  }
  return violations;
}

/**
 * (b) 判因步骤必须**只**放过 renderer 崩溃。
 *
 * 这里刻意不做「文本里出现过 Target crashed 这个词」这种检查 —— 那种断言在有人把
 * 正则放宽成「匹配一切」时依然全绿（注释里就有这四个字）。做法是：
 *   1) 从 workflow 正文里**取出真实的 RegExp 字面量**，用它在真实消息样本上跑一遍，
 *      断言「崩溃消息命中、断言失败消息不命中」；
 *   2) 断言它是「逐条失败都必须是崩溃」的全称判断（`.every(`），而不是「有一条崩溃就放过」；
 *   3) 断言覆盖非崩溃的那些会 exit 1，且「退出码非零但报告里没有失败」也算失败。
 *
 * 样本取自本仓库实测日志原文（.tmp/takeover-all-e2e.log:56、
 * .tmp/search-responsiveness-browser.log:9/13/24）。
 */
export const CRASH_SAMPLES = ['locator.evaluateAll: Target crashed', 'page.screenshot: Target crashed'] as const;
export const NON_CRASH_SAMPLES = [
  'expect(locator).toContainText(expected) failed',
  'Error: expect(received).toBe(expected)',
  'TimeoutError: locator.click: Timeout 10000ms exceeded',
] as const;

export function auditE2eTriage(jobs: readonly Job[]): string[] {
  const violations: string[] = [];
  const triage = jobs.flatMap((job) => job.steps.map((step) => ({ job, step })));
  const candidates = triage.filter(({ step }) => /e2e-report\.json/u.test(step.run) && /process\.exit\(1\)/u.test(step.run));
  if (candidates.length === 0) return ['找不到读取 e2e-report.json 并会 exit 1 的判因步骤：e2e 的 continue-on-error 无法被限定'];
  if (candidates.length > 1) violations.push(`判因步骤应当只有 1 个，实际 ${candidates.length} 个`);

  const { step } = candidates[0] ?? { step: undefined };
  if (step === undefined) return violations;
  const code = step.run;
  if (masks(step.continueOnError)) violations.push('判因步骤自己挂了 continue-on-error：它红也不会让 job 红');

  // ① 取出真实的 RegExp 字面量并在样本上执行（不是找关键词）。
  const literal = /const\s+CRASH\s*=\s*\/(.+)\/([a-z]*)\s*;/u.exec(code);
  if (literal === null) {
    violations.push('判因步骤里找不到 `const CRASH = /…/flags;`：无法确认它按什么判崩溃');
  } else {
    let crash: RegExp | null = null;
    try {
      crash = new RegExp(literal[1] ?? '', literal[2] ?? '');
    } catch {
      violations.push(`判因步骤的 CRASH 正则无法编译：/${String(literal[1])}/${String(literal[2])}`);
    }
    if (crash !== null) {
      for (const sample of CRASH_SAMPLES) {
        if (!crash.test(sample)) violations.push(`CRASH 正则认不出真实崩溃消息「${sample}」`);
      }
      // 关键：非崩溃消息必须**不命中**，否则「只放过崩溃」是假的。
      for (const sample of NON_CRASH_SAMPLES) {
        if (crash.test(sample)) violations.push(`CRASH 正则把非崩溃消息也当成崩溃：「${sample}」（等于放过真回归）`);
      }
    }
  }

  // ② 全称判断：每条失败尝试的**所有**消息都必须是崩溃。
  if (!/\.every\(/u.test(code)) violations.push('判因步骤不是「逐条失败都必须是崩溃」的全称判断（可能被一条崩溃稀释掉真回归）');
  if (!/crashOnly|isCrashOnly/u.test(code)) violations.push('判因步骤里没有一个「这一次失败是否纯崩溃」的判定函数');
  if (!/\.filter\(\(entry\)\s*=>\s*!\s*crashOnly|\.filter\(\(entry\)\s*=>\s*!isCrashOnly/u.test(code)) {
    violations.push('判因步骤没有把「非纯崩溃」的失败挑出来当回归（regressions 的取反缺失）');
  }

  // ③ 覆盖所有失败路径。
  if (!/\.results\b/u.test(code)) violations.push('判因步骤没有逐次失败尝试取消息（重试后的断言失败会被漏掉）');
  if (!/process\.exit\(1\)/u.test(code)) violations.push('判因步骤发现真回归时没有 exit 1');
  if (!/failed\.length === 0/u.test(code)) violations.push('判因步骤没有处理「退出码非零但没有失败用例」的情形（配置级错误会被吞）');
  if (!/runtimeErrors/u.test(code)) violations.push('判因步骤没有把运行级错误（data.errors）当失败');
  return violations;
}

/**
 * (c) 能力报告必须靠 waiter 的终态判据等，而不是固定 sleep 后读一次。
 * 断言：恰好一个 waiter 步骤、无掩盖、无条件、有正 --timeout、套了 run-bounded 且
 * 外层上界 > waiter 超时、waiter 之后不再出现定时器。
 */
export function auditCapabilityWait(jobs: readonly Job[]): string[] {
  const violations: string[] = [];
  const waiterSteps: { job: Job; step: Step }[] = [];
  for (const job of jobs) {
    for (const step of job.steps) {
      if (/wait-ios-capabilities\.py/u.test(step.run)) waiterSteps.push({ job, step });
    }
  }
  if (waiterSteps.length !== 1) {
    violations.push(`应当恰好有 1 个步骤调用 wait-ios-capabilities.py，实际 ${waiterSteps.length} 个`);
  }
  for (const { job, step } of waiterSteps) {
    if (masks(step.continueOnError)) violations.push(`waiter 步骤被 continue-on-error 掩盖（${job.id}）`);
    if (!unconditional(step.ifCondition)) violations.push(`waiter 步骤挂了条件 if: ${String(step.ifCondition)}`);

    const timeout = /--timeout\s+(\d+(?:\.\d+)?)/u.exec(step.run);
    if (timeout === null || Number(timeout[1] ?? '0') <= 0) violations.push('waiter 调用没有正的 --timeout：循环上界不明确');

    const bound = /run-bounded\.py\s+(\d+(?:\.\d+)?)\s+python3\s+scripts\/wait-ios-capabilities\.py[^\n]*--timeout\s+(\d+(?:\.\d+)?)/u.exec(
      step.run,
    );
    if (bound === null) {
      violations.push('waiter 没有套 run-bounded.py：真跑飞会一直占着 job 直到 timeout-minutes');
    } else if (Number(bound[1] ?? '0') <= Number(bound[2] ?? '0')) {
      violations.push(`run-bounded 上界 ${String(bound[1])}s 不大于 waiter 超时 ${String(bound[2])}s：外层会先掐死 waiter`);
    }

    // 终态之后不许再有定时器：那等于把判据换回固定等待。
    const at = step.run.search(/wait-ios-capabilities\.py/u);
    const after = at < 0 ? '' : step.run.slice(at);
    if (/\bsleep\b/u.test(after)) violations.push('waiter 之后还有 sleep：等终态应由轮询判据负责');
    const callLine = step.run.split('\n').find((line) => /wait-ios-capabilities\.py/u.test(line)) ?? '';
    if (/\bsleep\b/u.test(callLine)) violations.push('waiter 调用行里出现 sleep：报告是被定时器等的');

    // 新鲜度：必须拒绝旧报告，否则上一次运行的 complete:true 就能让本次等待「成功」。
    if (!/--not-before\s+"\$?\{?launch_epoch/u.test(step.run)) {
      violations.push('waiter 没有用 --not-before 绑住本次启动时刻：上一轮残留的 complete:true 会被当成本次终态');
    }
  }

  // 反模式：sleep 固定时长后直接读报告。
  for (const job of jobs) {
    for (const step of job.steps) {
      if (!/\bsleep\b/u.test(step.run)) continue;
      if (waiterSteps.some((entry) => entry.step === step)) continue;
      if (/(?:cat|json\.load|read_bytes|read_text)[^\n]*reader-capabilities/u.test(step.run)) {
        violations.push(`步骤「${step.name}」用 sleep 等固定时长后直接读报告（应交给 waiter 的终态判据）`);
      }
    }
  }
  return violations;
}

/**
 * (c) waiter 自己的终态判据：五条（complete:true、expected===条数、无重名、必需探针都在、
 * 无 passed:false）缺一不可，且不得退化成固定 sleep。
 */
export function auditWaiter(source: string): string[] {
  const violations: string[] = [];
  const require = (ok: boolean, message: string): void => {
    if (!ok) violations.push(message);
  };

  // ① complete:true —— 必须布尔校验，字符串 "true" 不算。
  require(/isinstance\(complete,\s*bool\)/u.test(source), 'waiter 没有把 complete 当布尔值校验');
  require(/report has no boolean complete flag/u.test(source), 'waiter 缺少「缺 complete 标志 = 协议不一致」的判据');
  require(/if complete:/u.test(source), 'waiter 没有在 complete 为真时才收尾');

  // ② expected === 记录条数。
  require(/isinstance\(declared,\s*int\)/u.test(source), 'waiter 没有校验 expected 是整数');
  require(/isinstance\(declared,\s*bool\)/u.test(source), 'waiter 没有排除 bool（Python 里 True 也是 int）');
  require(/declared\s*<=\s*0/u.test(source), 'waiter 允许 expected <= 0（空报告也能算完整）');
  require(/len\(names\)\s*!=\s*declared/u.test(source), 'waiter 没有断言「expected === 记录条数」');

  // ③ 无重名 —— 必须真的按出现次数算。
  require(
    /duplicates\s*=\s*sorted\(\{[^}]*names\.count\(name\)\s*>\s*1[^}]*\}\)/u.test(source),
    'waiter 的查重不是按 name 出现次数算的（重名探针会被放过）',
  );
  require(/if duplicates:/u.test(source), 'waiter 算出重名后没有触发失败');
  require(/duplicate check names/u.test(source), 'waiter 没有为重名报错');

  // ④ 必需探针名都在。
  require(/ESSENTIAL\s*=\s*\(/u.test(source), 'waiter 里没有 ESSENTIAL 必需探针名单');
  require(/name not in names/u.test(source), 'waiter 没有断言必需探针名都在');
  require(/missing essential checks/u.test(source), 'waiter 没有为缺失的必需探针报错');

  // ⑤ 无 passed:false。
  require(/passed'\]\s+is\s+False/u.test(source), 'waiter 没有把 passed:false 当失败（用的可能是假值判断）');
  require(/error\('failed checks:/u.test(source), 'waiter 发现失败探针时没有报错退出');

  // 收尾顺序：先校验再返回成功。
  const verifyAt = source.indexOf('verify_complete(records');
  const returnAt = source.indexOf('return 0');
  require(verifyAt >= 0 && returnAt > verifyAt, 'verify_complete 没有发生在 return 0 之前（成功路径会漏判）');

  // 有界轮询：单调时钟 + 正超时。
  require(/time\.monotonic\(\)\s*\+\s*options\.timeout/u.test(source), 'waiter 没有用单调时钟算截止时间');
  require(/while time\.monotonic\(\)\s*<\s*deadline/u.test(source), 'waiter 主循环不是「到截止时间为止轮询」');
  require(/'--timeout'/u.test(source), 'waiter 没有 --timeout 参数');
  require(/'--poll'/u.test(source), 'waiter 没有 --poll 参数');

  // 新鲜度：只接受本次启动之后的报告，且时间戳不可读时 fail closed。
  require(/'--not-before'/u.test(source), 'waiter 没有 --not-before：无法拒绝上一轮残留的终态报告');
  require(/numeric\s*=\s*isinstance\(timestamp,\s*\(int,\s*float\)\)/u.test(source), 'waiter 没有把 timestamp 当数值校验');
  require(/not numeric/u.test(source), 'waiter 对「没有可用 timestamp」的报告不是 fail closed');

  // 不许把终态判据换成固定定时器：只允许 poll 间隔的 sleep。
  const withoutPoll = source.replace(/time\.sleep\(options\.poll\)/gu, 'POLL');
  require(!/^\s*(?:time\.)?sleep\(\s*\d/mu.test(withoutPoll), 'waiter 里出现固定 sleep 调用（应为 poll 间隔）');
  return violations;
}

/**
 * (d) IPA 只在 CIALLO_BUNDLE_MANGAJANAI=1 时装载模型，并在 cap sync 之后按**真实 bundle
 * 路径**复验字节数 + SHA-256；关闭时必须证明目录里没有残留。
 *
 * 这里用「分支区间」而不是全文搜索：`--enable 1` 必须真的落在 `=1` 的分支里，
 * `--check` 必须真的落在 `cap sync` 之后的那段。
 */
export function auditIpaBundling(script: string): string[] {
  const violations: string[] = [];
  const require = (ok: boolean, message: string): void => {
    if (!ok) violations.push(message);
  };

  // 默认关 + 只接受 0/1。
  const defaultAt = script.indexOf('BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"');
  require(defaultAt >= 0, '没有把 CIALLO_BUNDLE_MANGAJANAI 默认成 0（默认包体可能含模型）');
  require(/CIALLO_BUNDLE_MANGAJANAI 只接受 0 或 1/u.test(script), '非 0/1 的取值没有被拒绝（可能被静默当成「关」）');

  // 唯一的装载点必须在 =1 分支里。
  const guardAt = script.indexOf('if [ "$BUNDLE_MANGAJANAI" = "1" ]; then');
  require(guardAt >= 0, '装载分支没有以 CIALLO_BUNDLE_MANGAJANAI=1 为条件');
  const elseAt = guardAt < 0 ? -1 : script.indexOf('\nelse\n', guardAt);
  require(guardAt >= 0 && elseAt > guardAt, '装载分支没有 else 分支（默认路径不受控）');

  const enableOnes = [...script.matchAll(/--enable 1 --dest/gu)].map((match) => match.index ?? -1);
  const enableZeros = [...script.matchAll(/--enable 0 --dest/gu)].map((match) => match.index ?? -1);
  require(enableOnes.length === 1, `--enable 1 应当只出现 1 次，实际 ${enableOnes.length} 次（可能有无条件的装载路径）`);
  require(enableZeros.length === 1, `--enable 0 应当只出现 1 次，实际 ${enableZeros.length} 次`);
  for (const at of enableOnes) require(at > guardAt && at < elseAt, '--enable 1 不在 CIALLO_BUNDLE_MANGAJANAI=1 的分支里');
  for (const at of enableZeros) require(at > elseAt, '--enable 0（默认清空）不在 else 分支里：默认包体可能残留上一轮的模型');

  // 复验：真实 bundle 路径 + 字节/SHA-256 + 不被吞。
  require(
    /BUNDLED_DIR="ios\/App\/App\/public\/comic_enhancement"/u.test(script),
    '复验目录不是真实 bundle 路径 ios/App/App/public/comic_enhancement',
  );
  require(
    /BUNDLED_MODEL="ios\/App\/App\/public\/comic_enhancement\/janai-span-mobile\.onnx"/u.test(script),
    '复验文件名不是真实 bundle 路径 ios/App/App/public/comic_enhancement/janai-span-mobile.onnx',
  );
  const syncAt = script.indexOf('npx cap sync ios');
  const checkAt = script.indexOf('--check "$BUNDLED_MODEL"');
  require(syncAt >= 0, '找不到 npx cap sync ios');
  require(checkAt > syncAt, '同步后没有按 bundle 路径复验（--check 必须在 cap sync 之后）');
  require(/\$STAGER"\s+--check\s+"\$BUNDLED_MODEL"/u.test(script), '复验没有复用 stager 的 --check（会绕开字节/SHA-256 判据）');
  require(
    /--check "\$BUNDLED_MODEL" >\/dev\/null\s*\\\n\s*\|\|\s*fail/u.test(script),
    '复验失败没有 fail（被 ||true 之类的写法吞掉了）',
  );

  // 关闭时必须证明「默认零模型」：单个文件不在 + 目录里没有别的残留。
  require(/\[ ! -e "\$BUNDLED_MODEL" \]/u.test(script), '关掉开关时没有断言模型不在包里');
  require(/ls -A "\$BUNDLED_DIR"/u.test(script), '关掉开关时只查了一个文件名，目录里其它残留（改名/旧 pin/Full 模型）会漏过');

  // 署名文件必须一起进包（CC BY-NC 4.0）。
  require(/MangaJaNai-NOTICE\.txt/u.test(script), '开启时没有断言署名文件 MangaJaNai-NOTICE.txt 在包里');
  require(/PROVENANCE\.txt/u.test(script), '开启时没有断言 PROVENANCE.txt 在包里');
  return violations;
}

/** stager 的 `--check` 必须同时比字节数与 SHA-256，且两者都过才 exit 0。 */
export function auditStagerCheck(script: string): string[] {
  const violations: string[] = [];
  const start = script.indexOf('if [ "$MODE" = "check" ]');
  const end = start < 0 ? -1 : script.indexOf('\nif [ "$ENABLE"', start);
  if (start < 0) return ['找不到 --check 分支（stager 可能不校验字节/SHA-256）'];
  const body = script.slice(start, end < 0 ? undefined : end);

  const sizeAt = body.indexOf('"$size" = "$MODEL_BYTES"');
  const digestAt = body.indexOf('"$digest" = "$MODEL_SHA256"');
  const exitAt = body.indexOf('exit 0');
  if (sizeAt < 0) violations.push('--check 没有比字节数');
  if (digestAt < 0) violations.push('--check 没有比 SHA-256');
  if (sizeAt >= 0 && digestAt >= 0 && (exitAt < 0 || exitAt < digestAt)) violations.push('--check 的 exit 0 不在「字节数 ∧ SHA-256」之后');
  if (!/^MODEL_BYTES=\d+$/mu.test(script)) violations.push('stager 没有钉死 MODEL_BYTES');
  if (!/^MODEL_SHA256="[a-f0-9]{64}"$/mu.test(script)) violations.push('stager 没有钉死 64 位 MODEL_SHA256');
  return violations;
}

/** 文件里 `^ {6}- ` 的步骤头条目数量：解析器漏步时用它自证。 */
export const countStepHeads = (text: string): number =>
  text.split(/\r?\n/u).filter((line) => /^ {6}-\s/u.test(line)).length;

/* ══════════════════════════════════════════════════════════════════════════════
   3. 解析器自证：合成输入必须先被解析出来，否则下面的断言全是空转
   ══════════════════════════════════════════════════════════════════════════════ */

describe('workflow 解析器 · 先证明它真的在解析', () => {
  const synthetic = [
    'name: demo',
    'on: [push]',
    'jobs:',
    '  alpha:',
    '    name: alpha job',
    '    runs-on: ubuntu-latest',
    '    needs: [beta, gamma]',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '',
    '      # 注释行不算步骤',
    '      - name: Gate',
    '        id: gate',
    '        run: |',
    '          set -o pipefail',
    '          # 块标量里的注释必须原样保留',
    '          echo one',
    '          echo two',
    '',
    '      - name: masked',
    '        if: always()',
    '        continue-on-error: true',
    '        run: npx playwright test',
    '  beta:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo beta',
  ].join('\n');

  it('解出 job / needs / 步骤顺序 / 块标量 / 修饰键', () => {
    const jobs = parseWorkflow(synthetic);
    expect(jobs.map((job) => job.id)).toEqual(['alpha', 'beta']);
    const alpha = jobs[0];
    expect(alpha?.name).toBe('alpha job');
    expect(alpha?.runsOn).toBe('ubuntu-latest');
    expect(alpha?.needs).toEqual(['beta', 'gamma']);
    expect(alpha?.steps).toHaveLength(3);
    expect(alpha?.steps[0]?.uses).toBe('actions/checkout@v4');
    expect(alpha?.steps[1]?.name).toBe('Gate');
    expect(alpha?.steps[1]?.id).toBe('gate');
    expect(alpha?.steps[1]?.run).toBe("set -o pipefail\n# 块标量里的注释必须原样保留\necho one\necho two");
    expect(alpha?.steps[2]?.ifCondition).toBe('always()');
    expect(alpha?.steps[2]?.continueOnError).toBe('true');
    expect(jobs[1]?.steps[0]?.run).toBe('echo beta');
  });

  it('没有 jobs: 时抛错，而不是返回空数组（空数组会让「必须找到」变成恒真）', () => {
    expect(() => parseWorkflow('name: nothing\n')).toThrow(WorkflowParseError);
  });

  it('解析不了的行抛错，而不是静默跳过', () => {
    const broken = ['jobs:', '  alpha:', '    steps:', '      - name: x', '        run: echo hi', '   bad: indentation'].join('\n');
    expect(() => parseWorkflow(broken)).toThrow(WorkflowParseError);
  });

  it('步骤里重复键抛错（YAML 会静默覆盖，等于其中一个 continue-on-error 被吞掉）', () => {
    const duplicate = [
      'jobs:',
      '  alpha:',
      '    steps:',
      '      - name: x',
      '        continue-on-error: false',
      '        continue-on-error: true',
      '        run: echo hi',
    ].join('\n');
    expect(() => parseWorkflow(duplicate)).toThrow(/重复键/u);
  });

  it('制表符缩进抛错（不许猜）', () => {
    expect(() => parseWorkflow('jobs:\n\talpha:\n')).toThrow(WorkflowParseError);
  });

  it('真实文件：解析出的步骤数 === 文本里的步骤头数', () => {
    for (const key of ['ci', 'nativeIos'] as const) {
      const text = read(key);
      const parsed = parseWorkflow(text, key).reduce((total, job) => total + job.steps.length, 0);
      expect(parsed, `${key} 解析步数与文本步骤头数不一致`).toBe(countStepHeads(text));
      expect(parsed).toBeGreaterThan(0);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   4. 负例：把真实文本改成「被悄悄降级」的样子，断言审计**确实会报**
   每条不变量至少一个负例。没有这一层，断言可以退化成恒真而没人发现。
   ══════════════════════════════════════════════════════════════════════════════ */

describe('审计 · 合成变异负例（证明断言不是恒真）', () => {
  it('(a) 缺一道 gate / 被 continue-on-error 掩盖 / 挂 if 条件都会报', () => {
    const degraded = parseWorkflow(
      [
        'jobs:',
        '  gates:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: typecheck',
        '        run: npx tsc --noEmit',
        '      - name: lint',
        '        continue-on-error: true',
        '        run: npx eslint src tests --max-warnings=0',
        '      - name: unit',
        '        run: npx vitest run tests/unit',
        '      - name: color',
        '        if: success()',
        '        run: node scripts/audit-color-mix.mjs --strict',
        '  web-build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Build dist',
        '        run: npx vite build',
      ].join('\n'),
    );
    const violations = auditGates(degraded).join('\n');
    expect(violations).toContain('被 continue-on-error 掩盖');
    expect(violations).toContain('找不到 gate「vitest run');
    expect(violations).toContain('android-baseline verify');
    expect(violations).toContain('parityLedger');
    expect(violations).toContain('parityMatrix');
    // `if: success()` 对 gate 来说等于「可能被跳过」，必须点名。
    expect(violations).toContain('挂了条件 if');
  });

  it('(a) vitest 带路径参数不算全套', () => {
    const jobs = parseWorkflow(
      ['jobs:', '  gates:', '    steps:', '      - name: unit only', '        run: npx vitest run tests/unit'].join('\n'),
    );
    expect(auditGates(jobs).join('\n')).toContain('找不到 gate「vitest run');
    const full = parseWorkflow(
      ['jobs:', '  gates:', '    steps:', '      - name: full', '        run: npx vitest run --reporter=default'].join('\n'),
    );
    expect(auditGates(full).join('\n')).not.toContain('找不到 gate「vitest run');
  });

  it('(b) 无条件掩盖 e2e（后面没有判因步骤）会报', () => {
    const masked = parseWorkflow(
      [
        'jobs:',
        '  web-build:',
        '    steps:',
        '      - name: Playwright e2e',
        '        id: e2e',
        '        continue-on-error: true',
        '        run: npx playwright test',
      ].join('\n'),
    );
    expect(auditMasking(masked).join('\n')).toContain('没有被限定');
  });

  it('(b) 掩盖落在非 e2e 步骤上会报', () => {
    const masked = parseWorkflow(
      [
        'jobs:',
        '  gates:',
        '    steps:',
        '      - name: lint',
        '        id: lint',
        '        continue-on-error: true',
        '        run: npx eslint src tests --max-warnings=0',
      ].join('\n'),
    );
    const violations = auditMasking(masked).join('\n');
    expect(violations).toContain('非 e2e');
    expect(violations).toContain('掩盖了 gate');
  });

  it('(b) job 级 continue-on-error 会报', () => {
    const masked = parseWorkflow(['jobs:', '  gates:', '    continue-on-error: true', '    steps:', '      - run: echo hi'].join('\n'));
    expect(auditMasking(masked).join('\n')).toContain('整体挂了 continue-on-error');
  });

  it('(b) 判因步骤「放过一切」会被点名（不是只看有没有这个词）', () => {
    const lenient = parseWorkflow(
      [
        'jobs:',
        '  web-build:',
        '    steps:',
        '      - name: Playwright e2e',
        '        id: e2e',
        '        continue-on-error: true',
        '        run: npx playwright test',
        '      - name: triage',
        '        if: steps.e2e.outcome == \'failure\'',
        '        run: |',
        '          node -e "const d=require(\'./e2e-report.json\'); if (d) console.log(\'Target crashed\'); process.exit(1)"',
      ].join('\n'),
    );
    // 有 exit 1、有 Target crashed，但不是「逐条都必须是崩溃」的全称判断 → 必须报。
    expect(auditE2eTriage(lenient).join('\n')).toContain('全称判断');
  });

  it('(b) 把「非纯崩溃」的取反去掉会被点名（否则所有失败都算回归，掩盖变成永不生效）', () => {
    const withoutNegation = read('ci').replace(
      'const regressions = failed.filter((entry) => !crashOnly(entry));',
      'const regressions = failed;',
    );
    expect(withoutNegation, '变异没有生效：目标字符串没匹配上').not.toBe(read('ci'));
    expect(auditE2eTriage(parseWorkflow(withoutNegation, 'mutated-ci')).join('\n')).toContain('取反缺失');
  });

  it('(b) 把崩溃正则放宽成 /.*/ 会被点名（注释里出现 Target crashed 不算数）', () => {
    const loosened = read('ci').replace('const CRASH = /Target crashed/i;', 'const CRASH = /.*/i;');
    expect(auditE2eTriage(parseWorkflow(loosened, 'loosened'))).not.toEqual([]);
    const violations = auditE2eTriage(parseWorkflow(loosened, 'loosened')).join('\n');
    expect(violations).toContain('把非崩溃消息也当成崩溃');
  });

  it('(b) 把崩溃正则改成只匹配某个具体用例会被点名（认不出真实崩溃消息）', () => {
    const narrowed = read('ci').replace('const CRASH = /Target crashed/i;', 'const CRASH = /only-this-test/u;');
    expect(auditE2eTriage(parseWorkflow(narrowed, 'narrowed')).join('\n')).toContain('认不出真实崩溃消息');
  });

  it('(b) 判因步骤自己挂 continue-on-error 会被点名', () => {
    const original = read('ci');
    // 文件在工作区里可能是 CRLF；变异必须与真实行尾一致，否则「变异没生效」会被误读成「审计没报」。
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    const header = '      - name: E2E triage — a failure may be masked only when it is a renderer crash';
    const masked = original.replace(header, `${header}${eol}        continue-on-error: true`);
    expect(masked, '变异没有生效：目标字符串没匹配上').not.toBe(original);
    expect(auditE2eTriage(parseWorkflow(masked, 'masked')).join('\n')).toContain('自己挂了 continue-on-error');
  });

  it('(c) 固定 sleep 后直接读报告会报', () => {
    const sleeping = parseWorkflow(
      [
        'jobs:',
        '  simulator:',
        '    steps:',
        '      - name: Launch',
        '        run: |',
        '          sleep 300',
        '          cat "$container/Library/Caches/reader-capabilities.json"',
      ].join('\n'),
    );
    const violations = auditCapabilityWait(sleeping).join('\n');
    expect(violations).toContain('sleep 等固定时长后直接读报告');
  });

  it('(c) 没有 --not-before 的 waiter 调用会报', () => {
    const stale = parseWorkflow(
      [
        'jobs:',
        '  simulator:',
        '    steps:',
        '      - name: wait',
        '        run: python3 scripts/run-bounded.py 320 python3 scripts/wait-ios-capabilities.py a b --timeout 300',
      ].join('\n'),
    );
    expect(auditCapabilityWait(stale).join('\n')).toContain('--not-before');
  });

  it('(c) waiter 缺判据的版本每条都会被点名', () => {
    const crippled = auditWaiter('import time\ntime.sleep(300)\nprint("done")\n').join('\n');
    for (const needle of ['complete', 'expected', '重名', 'ESSENTIAL', 'passed:false', '--not-before', '固定 sleep']) {
      expect(crippled).toContain(needle);
    }
  });

  it('(c) waiter 把 passed 用假值判断（而不是 is False）会被点名', () => {
    const loose = read('waiter').replace(/record\['passed'\] is False/u, 'not record[\'passed\']');
    expect(auditWaiter(loose).join('\n')).toContain('passed:false');
  });

  it('(c) waiter 把 timestamp 读不出来时放行，会被点名', () => {
    const permissive = read('waiter').replace('if not numeric:', 'if False:');
    expect(auditWaiter(permissive).join('\n')).toContain('fail closed');
  });

  it('(d) 无条件装载 / 复验被吞 / 关掉时只查一个文件名，都会报', () => {
    const bad = [
      'BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"',
      'if [ "$BUNDLE_MANGAJANAI" = "1" ]; then',
      '  bash "$STAGER" --enable 1 --dest "$ROOT/dist/comic_enhancement"',
      '\nelse\n',
      '  bash "$STAGER" --enable 0 --dest "$ROOT/dist/comic_enhancement"',
      'fi',
      'npx cap sync ios',
      'BUNDLED_DIR="ios/App/App/public/comic_enhancement"',
      'BUNDLED_MODEL="$BUNDLED_DIR/janai-span-mobile.onnx"',
      'bash "$STAGER" --check "$BUNDLED_MODEL" >/dev/null || true',
      '[ ! -e "$BUNDLED_MODEL" ] || fail x',
    ].join('\n');
    const violations = auditIpaBundling(bad).join('\n');
    expect(violations).toContain('复验失败没有 fail');
    expect(violations).toContain('只查了一个文件名');
    expect(violations).toContain('NOTICE');
    expect(violations).toContain('PROVENANCE');
  });

  it('(d) --enable 1 写在 guard 之外（无条件装载）会报', () => {
    const unguarded = [
      'BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"',
      'bash "$STAGER" --enable 1 --dest "$ROOT/dist/comic_enhancement"',
      'if [ "$BUNDLE_MANGAJANAI" = "1" ]; then',
      '  echo on',
      '\nelse\n',
      '  bash "$STAGER" --enable 0 --dest "$ROOT/dist/comic_enhancement"',
      'fi',
      'npx cap sync ios',
      'BUNDLED_DIR="ios/App/App/public/comic_enhancement"',
      'BUNDLED_MODEL="$BUNDLED_DIR/janai-span-mobile.onnx"',
      'bash "$STAGER" --check "$BUNDLED_MODEL" >/dev/null \\',
      '  || fail x',
      'ls -A "$BUNDLED_DIR"',
      'MangaJaNai-NOTICE.txt',
      'PROVENANCE.txt',
    ].join('\n');
    expect(auditIpaBundling(unguarded).join('\n')).toContain('不在 CIALLO_BUNDLE_MANGAJANAI=1 的分支里');
  });

  it('(d) stager 少了 SHA-256 判据会报', () => {
    const violations = auditStagerCheck('if [ "$MODE" = "check" ]\n  [ "$size" = "$MODEL_BYTES" ] || fail x\nexit 0\nfi\n');
    expect(violations.join('\n')).toContain('SHA-256');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   5. 真实文件：四条不变量 (a)(b)(c)(d)
   ══════════════════════════════════════════════════════════════════════════════ */

describe('真实文件都在磁盘上', () => {
  it('两份 workflow + 三个脚本都存在（路径写错要红，不能静默跳过）', () => {
    for (const key of Object.keys(FILES) as FileKey[]) {
      expect(fs.existsSync(FILES[key]), `缺文件：${FILES[key]}`).toBe(true);
    }
  });

  it('ci.yml 仍然解析出文档声称的 job 集合', () => {
    const ids = parseWorkflow(read('ci'), 'ci').map((job) => job.id);
    for (const required of ['gates', 'web-build', 'cap-sync', 'ios-build', 'ios-archive']) {
      expect(ids, `缺少 job ${required}`).toContain(required);
    }
  });
});

describe('(a) 文档声称的门禁真的在跑', () => {
  const jobs = parseWorkflow(read('ci'), 'ci');

  it('八道 gate + 生产构建逐条存在、无条件、不被掩盖', () => {
    expect(auditGates(jobs)).toEqual([]);
  });

  it('lint 的范围含 tests（只有 src 等于放过整个测试层）', () => {
    const lint = stepsOf(jobs, 'gates').find((step) => /\beslint\b/u.test(step.run));
    expect(lint?.run).toMatch(/npx eslint src tests --max-warnings=0/u);
  });

  it('vitest 不带路径过滤', () => {
    const unit = stepsOf(jobs, 'gates').find((step) => /\bnpx vitest run\b/u.test(step.run));
    expect(unit?.run.trim()).toBe('npx vitest run --reporter=default');
  });

  it('color-mix 审计带 --strict（不带时永远 exit 0）', () => {
    const color = stepsOf(jobs, 'gates').find((step) => /audit-color-mix\.mjs/u.test(step.run));
    expect(color?.run.trim()).toBe('node scripts/audit-color-mix.mjs --strict');
  });

  it('baseline verify 排在 parityLedger 之前（账本要建在被校验过的镜像上）', () => {
    const steps = stepsOf(jobs, 'gates');
    const baselineAt = steps.findIndex((step) => /android-baseline\.mjs verify/u.test(step.run));
    const ledgerAt = steps.findIndex((step) => /parityLedger\.mjs/u.test(step.run));
    const matrixAt = steps.findIndex((step) => /parityMatrix\.mjs/u.test(step.run));
    expect(baselineAt).toBeGreaterThanOrEqual(0);
    expect(ledgerAt).toBeGreaterThan(baselineAt);
    expect(matrixAt).toBeGreaterThan(ledgerAt);
  });

  it('账本从钉住的只读镜像生成（不是本机 checkout），并先建好 .tmp/', () => {
    const ledger = stepsOf(jobs, 'gates').find((step) => /parityLedger\.mjs/u.test(step.run));
    expect(ledger?.run).toContain('cp -R tests/reference/android/app/src/main/java');
    expect(ledger?.run).toContain('mkdir -p .tmp');
  });

  it('生产构建失败会挡住产物（下游 job 走 needs 链）', () => {
    for (const id of ['cap-sync', 'ios-build', 'ios-archive']) {
      const job = jobOf(jobs, id);
      expect(job, `缺少 job ${id}`).toBeDefined();
      expect(job?.needs, `${id} 没有 needs web-build/cap-sync`).toContain(id === 'cap-sync' ? 'web-build' : 'cap-sync');
    }
  });
});

describe('(b) continue-on-error 被限定为「只放过 renderer 崩溃」', () => {
  const ci = read('ci');
  const jobs = parseWorkflow(ci, 'ci');
  const nativeJobs = parseWorkflow(read('nativeIos'), 'native-ios');

  it('ci.yml 的掩盖都带判因步骤；gate 一条都不可掩盖', () => {
    expect(auditMasking(jobs)).toEqual([]);
  });

  it('判因步骤真的只放过 Target crashed，且失败时 exit 1', () => {
    expect(auditE2eTriage(jobs)).toEqual([]);
  });

  it('被掩盖的步骤有且只有 Playwright e2e 一步', () => {
    const masked = jobs.flatMap((job) => job.steps.filter((step) => masks(step.continueOnError)).map((step) => `${job.id}/${step.name}`));
    expect(masked).toHaveLength(1);
    expect(masked[0]).toMatch(/e2e/iu);
  });

  it('native-ios.yml 没有任何掩盖（含 job 级）', () => {
    expect(nativeJobs.flatMap((job) => job.steps.filter((step) => masks(step.continueOnError)))).toEqual([]);
    expect(nativeJobs.filter((job) => masks(job.continueOnError))).toEqual([]);
    expect(auditMasking(nativeJobs)).toEqual([]);
  });

  it('e2e 步骤确实产出 JSON 报告（判因步骤的输入不是空想）', () => {
    const e2e = jobs.flatMap((job) => job.steps).find((step) => /playwright test/u.test(step.run));
    expect(e2e?.run).toMatch(/--reporter=[^\s]*json/u);
    expect(e2e?.env.PLAYWRIGHT_JSON_OUTPUT_NAME).toBe('e2e-report.json');
    expect(e2e?.id).toBe('e2e');
  });
});

describe('(c) native-ios 等 waiter 的终态判据，而不是固定 sleep', () => {
  const nativeYml = read('nativeIos');
  const jobs = parseWorkflow(nativeYml, 'native-ios');

  it('waiter 调用有界、无掩盖、有新鲜度下界、终态后无定时器', () => {
    expect(auditCapabilityWait(jobs)).toEqual([]);
  });

  it('waiter 调用参数与 runner 预算相容（320 > 300）', () => {
    const step = jobs.flatMap((job) => job.steps).find((entry) => /wait-ios-capabilities\.py/u.test(entry.run));
    expect(step?.run).toContain('run-bounded.py 320');
    expect(step?.run).toContain('--timeout 300');
    expect(step?.run).toContain('--not-before "$launch_epoch"');
  });

  it('launch_epoch 在 launch 之前取，旧报告在 launch 之前删', () => {
    const step = jobs.flatMap((job) => job.steps).find((entry) => /wait-ios-capabilities\.py/u.test(entry.run));
    const code = step?.run ?? '';
    const epochAt = code.indexOf('launch_epoch=');
    const rmAt = code.indexOf('rm -f "$container/Library/Caches/reader-capabilities.json"');
    const launchAt = code.indexOf('simctl launch');
    const waitAt = code.indexOf('wait-ios-capabilities.py');
    expect(rmAt).toBeGreaterThanOrEqual(0);
    expect(epochAt).toBeGreaterThan(rmAt);
    expect(launchAt).toBeGreaterThan(epochAt);
    expect(waitAt).toBeGreaterThan(launchAt);
  });

  it('waiter 的终态判据五条齐全', () => {
    expect(auditWaiter(read('waiter'))).toEqual([]);
  });
});

describe('(d) IPA 只在 CIALLO_BUNDLE_MANGAJANAI=1 时带模型，并复验真实 bundle 路径', () => {
  const buildIpa = read('buildIpa');

  it('装载开关、分支边界、目录残留、署名文件都成立', () => {
    expect(auditIpaBundling(buildIpa)).toEqual([]);
  });

  it('复验发生在 cap sync 之后（同步之前验 dist 说明不了 bundle 里有什么）', () => {
    expect(buildIpa.indexOf('--check "$BUNDLED_MODEL"')).toBeGreaterThan(buildIpa.indexOf('npx cap sync ios'));
  });

  it('stager 的 --check 同时钉住字节数与 SHA-256', () => {
    expect(auditStagerCheck(read('stager'))).toEqual([]);
  });

  it('bundle 路径与 Swift 侧读的目录一致（public/comic_enhancement）', () => {
    const swift = fs.readFileSync(path.join(IOS_ROOT, 'ios/App/App/Plugins/ReaderMangaModelsPlugin.swift'), 'utf8');
    expect(swift).toContain('"public/comic_enhancement"');
    expect(buildIpa).toContain('public/comic_enhancement');
  });
});
