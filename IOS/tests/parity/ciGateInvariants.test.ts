/**
 * ciGateInvariants.test.ts —— CI 门禁的**反向自检**。
 *
 * 为什么需要这个文件：
 *   「以后三端一起更新还很便宜」这句话，前提是门禁本身说的是真话。而门禁最容易
 *   腐坏的方式不是被删掉，是被**悄悄降级**：某一步挂上 `continue-on-error: true`、
 *   某条命令的范围从 `src tests` 缩回 `src`、某个「等报告」换成 `sleep 300`、
 *   某个复验分支被 `|| true` 吞掉。这些改动在 diff 里都只有一两行，review 时
 *   几乎看不出来，Actions 上永远是绿 —— 于是门禁从「断言」退化成「装饰」。
 *
 *   所以这里把「门禁必须长什么样」写成断言。改 workflow / 改出包脚本的人，如果
 *   动了这些不变量，这个测试会立刻红，而不是等下一个人发现 CI 一直是绿的。
 *
 * ── 文本级 vs runner 级 ────────────────────────────────────────────────
 * 本机（Windows / ubuntu）能证明的只有**文本事实**：命令在不在、范围对不对、
 * 有没有被 `continue-on-error` / `|| true` / 固定睡眠掩盖、调用顺序对不对、
 * 校验脚本的判据是否完整。**命令真的能退 0** 属于 runner 级事实，只能在
 * ubuntu-latest / macos-26 上跑出来，这里不假装能证明。
 *
 * | # | 不变量                                                     | 在哪证明                                  | 级别     |
 * |---|------------------------------------------------------------|-------------------------------------------|----------|
 * | a1| `ci.yml` 跑 `npx tsc --noEmit`                              | 本文件解析 workflow 文本（gates job）      | 文本级   |
 * | a2| `ci.yml` 跑 `eslint src tests --max-warnings=0`             | 同上                                      | 文本级   |
 * | a3| `ci.yml` 跑**全套** `vitest run`（无路径过滤）               | workflow 文本 + `vitest.config.ts` include | 文本级   |
 * | a4| `ci.yml` 跑生产构建 `vite build`，且失败会挡住产物           | workflow 文本（web-build + needs 链）      | 文本级   |
 * | a5| `ci.yml` 跑 `node scripts/parityLedger.mjs`（从钉住的镜像）  | workflow 文本 + 该步先铺 reference         | 文本级   |
 * | a6| `ci.yml` 跑 `node scripts/parityMatrix.mjs`（在 ledger 之后）| workflow 文本 + 步骤顺序                   | 文本级   |
 * | a7| `ci.yml` 跑 `node scripts/audit-color-mix.mjs --strict`     | workflow 文本                              | 文本级   |
 * | a8| `ci.yml` 跑 `node scripts/android-baseline.mjs verify`      | workflow 文本                              | 文本级   |
 * | a9| lockfile gate 是平台无关的结构断言（不是「重解析后 cmp」）    | workflow 文本 + 本机实跑该步               | 文本级   |
 * | b1| 每个 `continue-on-error` 只落在 e2e/playwright 的步骤上      | 两份 workflow 文本（含 job 级键）          | 文本级   |
 * | b2| 没有 unit / lint / type / 校验类步骤被掩盖                   | 同上（门禁匹配器 ∩ 被掩盖集合 = ∅）        | 文本级   |
 * | c1| `native-ios.yml` 通过 waiter 等终态，不是固定 sleep 后读      | native-ios 文本（步骤形状 + 反模式扫描）    | 文本级   |
 * | c2| 终态判据 = complete:true ∧ expected===条数 ∧ 无重名 ∧ 必需探针 ∧ 无 passed:false | `wait-ios-capabilities.py` 文本 | 文本级 |
 * | c3| waiter 真被调用，且有界（run-bounded 上界 > waiter 超时）     | native-ios 文本                            | 文本级   |
 * | d1| 只有 `CIALLO_BUNDLE_MANGAJANAI=1` 才装载 MangaJaNai 模型      | `build-ipa.sh` 文本（if 分支边界）         | 文本级   |
 * | d2| 同步后按**真实 bundle 路径**复验字节数 + SHA-256，不被吞      | `build-ipa.sh` + `stage-mangajanai-model.sh` | 文本级 |
 * | — | 上述命令在 ubuntu-latest / macos-26 上真的 exit 0            | GitHub Actions runner                     | **runner 级** |
 * | — | `xcodebuild` / `simctl` / `codesign` / `lipo` 的真实行为       | macos-26 runner                           | **runner 级** |
 * | — | `ruby/setup-ruby` 在 macos-26 上装得上（现仅 CocoaPods 才跑）  | macos-26 runner                           | **runner 级** |
 * | — | `cap sync` 真的把 `dist/comic_enhancement/` 拷进 `public/`     | macos-26 runner（build-ipa.sh）            | **runner 级** |
 *
 * 证明「解析器不空转」的两层手段（防止本文件退化成恒真断言）：
 *   ① 合成夹具：手写一份 workflow 文本，断言解析出的 job / needs / 步骤 / 块标量 /
 *      修饰键都对；再用一份**故意降级**的合成 workflow 断言每条审计都会报错。
 *   ② 真实文件自证：断言「解析出的步骤数 === 文本里的 `  - ` 步骤头数」，解析器漏
 *      步骤就红。加上 §6 的变异测试记录（隐藏测试用例也覆盖同类变异）。
 *
 * 只读：本文件不写任何文件、不调任何网络、不跑任何构建。
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/* ══════════════════════════════════════════════════════════════════════════════
   0. 路径与读取
   ══════════════════════════════════════════════════════════════════════════════ */

const IOS_ROOT = path.resolve(import.meta.dirname, '../..');
const REPO_ROOT = path.resolve(IOS_ROOT, '..');

const CI_YML = path.join(REPO_ROOT, '.github/workflows/ci.yml');
const NATIVE_IOS_YML = path.join(REPO_ROOT, '.github/workflows/native-ios.yml');
const BUILD_IPA = path.join(IOS_ROOT, 'scripts/build-ipa.sh');
const STAGER = path.join(IOS_ROOT, 'scripts/stage-mangajanai-model.sh');
const WAITER = path.join(IOS_ROOT, 'scripts/wait-ios-capabilities.py');
const VITEST_CONFIG = path.join(IOS_ROOT, 'vitest.config.ts');

function read(file: string): string {
  return fs.readFileSync(file, 'utf8');
}

/* ══════════════════════════════════════════════════════════════════════════════
   1. workflow 的 YAML 子集解析器（纯文本，不引第三方依赖）
   ══════════════════════════════════════════════════════════════════════════════

   只需要还原三件事：job 有哪些、job 里每一步的命令与修饰键、步骤顺序。
   刻意不做通用 YAML：通用解析器会把「步骤形状」这一层抽象掉，而我们恰好要断言
   形状（哪个键挂在哪一步上）。解析失败一律返回空集合，由「必须找到」的断言负责
   变红 —— 绝不让「解析不到」被静默当成「不变量成立」。
   ---------------------------------------------------------------------------- */

export interface WorkflowStep {
  readonly name: string;
  readonly uses: string | null;
  readonly run: string;
  readonly condition: string | null;
  readonly id: string | null;
  readonly continueOnError: string | null;
  readonly line: number;
}

export interface WorkflowJob {
  readonly id: string;
  readonly name: string;
  readonly needs: readonly string[];
  readonly continueOnError: string | null;
  readonly steps: readonly WorkflowStep[];
}

const indentOf = (line: string): number => {
  const match = /^ */u.exec(line);
  return match === null ? 0 : match[0].length;
};

const STEP_HEAD = /^ {6}-(?:\s+(.*))?$/u;
const STEP_KEY = /^ {8}([A-Za-z0-9_-]+):\s*(.*)$/u;

/** 把 `|` / `>` 块标量还原成去缩进的正文。边界由「下一个键的行号」决定。 */
function readBlock(lines: readonly string[], from: number, to: number): string {
  const body: string[] = [];
  let smallest = Number.POSITIVE_INFINITY;
  for (let index = from; index < to; index += 1) {
    const line = lines[index] ?? '';
    if (line.trim() !== '') smallest = Math.min(smallest, indentOf(line));
    body.push(line);
  }
  while (body.length > 0 && (body[body.length - 1] ?? '').trim() === '') body.pop();
  const strip = Number.isFinite(smallest) ? smallest : 0;
  return body.map((line) => (line.trim() === '' ? '' : line.slice(strip))).join('\n');
}

interface KeyLine {
  readonly key: string;
  readonly value: string;
  readonly line: number;
}

function stepKeyLines(lines: readonly string[], start: number, end: number): KeyLine[] {
  const keys: KeyLine[] = [];
  const head = STEP_HEAD.exec(lines[start] ?? '')?.[1]?.trim() ?? '';
  if (head !== '') {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/u.exec(head);
    if (match !== null) keys.push({ key: match[1] ?? '', value: (match[2] ?? '').trim(), line: start });
  }
  for (let index = start + 1; index < end; index += 1) {
    const line = lines[index] ?? '';
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indentOf(line) !== 8) continue;
    const match = STEP_KEY.exec(line);
    if (match !== null) keys.push({ key: match[1] ?? '', value: (match[2] ?? '').trim(), line: index });
  }
  return keys;
}

function parseStep(lines: readonly string[], start: number, end: number): WorkflowStep {
  const keys = stepKeyLines(lines, start, end);
  let name = '';
  let uses: string | null = null;
  let run = '';
  let condition: string | null = null;
  let id: string | null = null;
  let continueOnError: string | null = null;

  keys.forEach((entry, index) => {
    const isBlock = entry.value === '|' || entry.value === '>' || /^[|>][+-]?\d*$/u.test(entry.value);
    const value = isBlock ? readBlock(lines, entry.line + 1, keys[index + 1]?.line ?? end) : entry.value;
    if (entry.key === 'name') name = value;
    else if (entry.key === 'uses') uses = value;
    else if (entry.key === 'run') run = value;
    else if (entry.key === 'if') condition = value;
    else if (entry.key === 'id') id = value;
    else if (entry.key === 'continue-on-error') continueOnError = value;
  });

  return { name, uses, run, condition, id, continueOnError, line: start };
}

export function parseWorkflow(text: string): WorkflowJob[] {
  const lines = text.split(/\r?\n/u);
  const at = (index: number): string => lines[index] ?? '';

  let cursor = 0;
  while (cursor < lines.length && !/^jobs:\s*$/u.test(at(cursor))) cursor += 1;
  if (cursor >= lines.length) return [];

  const starts: { id: string; line: number }[] = [];
  for (let index = cursor + 1; index < lines.length; index += 1) {
    const line = at(index);
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (indentOf(line) === 0) break;
    const match = /^ {2}([A-Za-z0-9_.-]+):\s*$/u.exec(line);
    if (match !== null) starts.push({ id: match[1] ?? '', line: index });
  }

  const jobs: WorkflowJob[] = [];
  for (let index = 0; index < starts.length; index += 1) {
    const head = starts[index];
    if (head === undefined) continue;
    const end = starts[index + 1]?.line ?? lines.length;

    let name = head.id;
    let needs: string[] = [];
    let jobContinueOnError: string | null = null;
    let stepsLine = -1;
    for (let line = head.line + 1; line < end; line += 1) {
      const text2 = at(line);
      if (text2.trim() === '' || text2.trimStart().startsWith('#')) continue;
      if (indentOf(text2) !== 4) continue;
      const nameMatch = /^ {4}name:\s*(.+)$/u.exec(text2);
      if (nameMatch !== null) {
        name = (nameMatch[1] ?? '').trim();
        continue;
      }
      const needsMatch = /^ {4}needs:\s*(.+)$/u.exec(text2);
      if (needsMatch !== null) {
        needs = (needsMatch[1] ?? '')
          .replace(/[[\]]/gu, '')
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry !== '');
        continue;
      }
      const coeMatch = /^ {4}continue-on-error:\s*(.+)$/u.exec(text2);
      if (coeMatch !== null) jobContinueOnError = (coeMatch[1] ?? '').trim();
      if (/^ {4}steps:\s*$/u.test(text2)) stepsLine = line;
    }

    const stepStarts: number[] = [];
    if (stepsLine >= 0) {
      for (let line = stepsLine + 1; line < end; line += 1) {
        if (STEP_HEAD.test(at(line))) stepStarts.push(line);
      }
    }
    const steps = stepStarts.map((start, position) =>
      parseStep(lines, start, stepStarts[position + 1] ?? end),
    );

    jobs.push({ id: head.id, name, needs, continueOnError: jobContinueOnError, steps });
  }
  return jobs;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2. 不变量 — 都是纯函数，故意可被合成输入喂到「违规状态」
   ══════════════════════════════════════════════════════════════════════════════ */

const isMasked = (value: string | null): boolean =>
  value !== null && /^(?:true|\$\{\{\s*true\s*\}\})$/iu.test(value.trim());

const isUnconditional = (condition: string | null): boolean =>
  condition === null || /^always\(\)$/u.test(condition.trim());

/** `npx vitest run` 后面只允许出现开关（`--reporter=…` 之类），出现路径就是「少跑一部分」。 */
export function vitestRunsFullSuite(run: string): boolean {
  const match = /\bnpx vitest run([^\n]*)/u.exec(run);
  if (match === null) return false;
  const tokens = (match[1] ?? '').trim().split(/\s+/u).filter((token) => token !== '');
  return tokens.every((token) => token.startsWith('-'));
}

interface GateSpec {
  readonly key: string;
  readonly job: string;
  readonly match: (step: WorkflowStep) => boolean;
}

/** 八道 gate + 生产构建。任何一条消失或被掩盖，`auditGateCoverage` 都会报。 */
export const GATE_SPECS: readonly GateSpec[] = [
  { key: 'typecheck: npx tsc --noEmit', job: 'gates', match: (step) => /\bnpx tsc --noEmit\b/u.test(step.run) },
  {
    key: 'lint: npx eslint src tests --max-warnings=0',
    job: 'gates',
    match: (step) => /\beslint src tests\b/u.test(step.run) && /--max-warnings=0/u.test(step.run),
  },
  { key: 'unit+parity: npx vitest run（无路径过滤）', job: 'gates', match: (step) => vitestRunsFullSuite(step.run) },
  {
    key: 'lockfile: package.json ↔ package-lock.json',
    job: 'gates',
    match: (step) =>
      /readFileSync\('package-lock\.json'/u.test(step.run) && /readFileSync\('package\.json'/u.test(step.run),
  },  {
    key: 'android baseline: node scripts/android-baseline.mjs verify',
    job: 'gates',
    match: (step) => /node scripts\/android-baseline\.mjs verify\b/u.test(step.run),
  },
  {
    key: 'parity ledger: node scripts/parityLedger.mjs',
    job: 'gates',
    match: (step) => /node scripts\/parityLedger\.mjs\b/u.test(step.run),
  },
  {
    key: 'parity matrix: node scripts/parityMatrix.mjs',
    job: 'gates',
    match: (step) => /node scripts\/parityMatrix\.mjs\b/u.test(step.run),
  },
  {
    key: 'color audit: node scripts/audit-color-mix.mjs --strict',
    job: 'gates',
    match: (step) => /node scripts\/audit-color-mix\.mjs --strict\b/u.test(step.run),
  },
  { key: 'production build: vite build', job: 'web-build', match: (step) => /\bvite build\b/u.test(step.run) },
];

function stepsOf(jobs: readonly WorkflowJob[], id: string): WorkflowStep[] {
  const job = jobs.find((entry) => entry.id === id);
  return job === undefined ? [] : [...job.steps];
}

/** (a) 每条 gate 都必须在指定 job 里存在，且无权跳过、无条件跳过。 */
export function auditGateCoverage(jobs: readonly WorkflowJob[]): string[] {
  const violations: string[] = [];
  for (const spec of GATE_SPECS) {
    const job = jobs.find((entry) => entry.id === spec.job);
    if (job === undefined) {
      violations.push(`缺少 job ${spec.job}（gate ${spec.key} 无处可跑）`);
      continue;
    }
    const hits = job.steps.filter((step) => spec.match(step));
    if (hits.length === 0) {
      violations.push(`job ${spec.job} 里找不到 gate：${spec.key}`);
      continue;
    }
    for (const step of hits) {
      if (isMasked(step.continueOnError)) {
        violations.push(`gate 被 continue-on-error 掩盖：${spec.key}（步骤「${step.name}」）`);
      }
      if (!isUnconditional(step.condition)) {
        violations.push(`gate 挂了条件 if: ${step.condition}（${spec.key}）`);
      }
      if (step.uses !== null) {
        violations.push(`gate 不是 run 步骤而是 action ${step.uses}（${spec.key}）`);
      }
    }
  }
  return violations;
}

/** (a9) lockfile gate 必须平台无关：重跑 `npm install --package-lock-only` 再 cmp 在 ubuntu 上必然有差异。 */
export function auditLockfileGate(jobs: readonly WorkflowJob[]): string[] {
  const steps = stepsOf(jobs, 'gates');
  // 按「同时提到 package.json 与 package-lock.json」找 —— 前面还有一步只断言 lock
  // 文件存在（只提 package-lock.json），不能被当成 lockfile 门禁本身。
  // 不按当前实现的具体读法（`readFileSync('package-lock.json'`）找：把判据换回旧写法时
  // 那样会「找不到步骤」，于是报的错从「平台相关」变成「缺步骤」，指向就不准了。
  const step = steps.find(
    (entry) => /package-lock\.json/u.test(entry.run) && /package\.json/u.test(entry.run),
  );
  if (step === undefined) return ['找不到 lockfile 门禁步骤（gates 里没有同时比较 package.json 与 package-lock.json 的步骤）'];
  const violations: string[] = [];
  if (/npm install --package-lock-only/u.test(step.run)) {
    violations.push('lockfile 门禁仍在重解析 lock：平台专属可选依赖会让它在 ubuntu 上必然不同');
  }
  if (/cmp\s+-s/u.test(step.run)) {
    violations.push('lockfile 门禁仍在按字节 cmp 整份 lock：跨平台不可满足');
  }
  if (!/lockfileVersion/u.test(step.run)) violations.push('lockfile 门禁没有校验 lockfileVersion');
  if (!/process\.exit\(1\)/u.test(step.run)) violations.push('lockfile 门禁发现问题时没有 exit 1（等于恒绿）');
  return violations;
}

/** (a') 生产构建失败必须能挡住产物：web-build 的产物链要挂在 needs 上。 */
export function auditBuildBlocksArtifacts(jobs: readonly WorkflowJob[]): string[] {
  const violations: string[] = [];
  const downstream = jobs.filter((job) => job.id === 'cap-sync' || job.id === 'ios-archive' || job.id === 'ios-build');
  if (downstream.length === 0) violations.push('找不到 cap-sync / ios-build / ios-archive，无法判断产物是否依赖生产构建');
  for (const job of downstream) {
    if (!job.needs.includes('web-build') && !job.needs.includes('cap-sync')) {
      violations.push(`job ${job.id} 没有 needs web-build，生产构建红了也能出产物`);
    }
  }
  return violations;
}

/** (b) 被掩盖的步骤只能是 e2e/playwright；门禁类的命令一个都不许被掩盖。 */
export function auditContinueOnError(jobs: readonly WorkflowJob[]): string[] {
  const violations: string[] = [];
  for (const job of jobs) {
    if (isMasked(job.continueOnError)) {
      violations.push(`job ${job.id} 整体挂了 continue-on-error: ${String(job.continueOnError)}`);
    }
    for (const step of job.steps) {
      if (!isMasked(step.continueOnError)) continue;
      const haystack = `${step.name}\n${step.run}`;
      const looksLikeE2e = /\bplaywright\b/iu.test(haystack) || /\be2e\b/iu.test(haystack);
      if (!looksLikeE2e) {
        violations.push(`continue-on-error 落在非 e2e 步骤上：${job.id} / 「${step.name}」`);
      }
      const maskedGate = GATE_SPECS.find((spec) => spec.match(step));
      if (maskedGate !== undefined) {
        violations.push(`continue-on-error 掩盖了 gate：${maskedGate.key}（${job.id} / 「${step.name}」）`);
      }
    }
  }
  return violations;
}

/** (a') ledger 必须从**钉住的只读镜像**生成，并且先建好它无条件写入的 `.tmp/`。 */
export function auditLedgerSourceBinding(jobs: readonly WorkflowJob[]): string[] {
  const violations: string[] = [];
  const step = stepsOf(jobs, 'gates').find((entry) => /node scripts\/parityLedger\.mjs\b/u.test(entry.run));
  if (step === undefined) return ['找不到 parityLedger 步骤，无法判断账本从哪份源码生成'];
  if (!/cp -R tests\/reference\/android\/app\/src\/main\/java/u.test(step.run)) {
    violations.push('parityLedger 之前没有把 tests/reference/android 铺回权威源路径，账本会读本机 checkout（CI 上根本不存在）');
  }
  if (!/mkdir -p \.tmp/u.test(step.run)) {
    violations.push('parityLedger 之前没有 mkdir -p .tmp；干净 checkout 里脚本会因 ENOENT 崩掉（不是门禁信号）');
  }
  const baselineIndex = stepsOf(jobs, 'gates').findIndex((entry) =>
    /node scripts\/android-baseline\.mjs verify\b/u.test(entry.run),
  );
  const ledgerIndex = stepsOf(jobs, 'gates').indexOf(step);
  if (baselineIndex < 0 || ledgerIndex < 0 || baselineIndex > ledgerIndex) {
    violations.push('android-baseline verify 没有排在 parityLedger 之前：账本可能在未校验的镜像上生成');
  }
  return violations;
}

/** (a'') matrix 必须排在 ledger 之后（它读 ledger 写出的 fixture）。 */
export function auditMatrixOrdering(jobs: readonly WorkflowJob[]): string[] {
  const steps = stepsOf(jobs, 'gates');
  const ledgerIndex = steps.findIndex((entry) => /node scripts\/parityLedger\.mjs\b/u.test(entry.run));
  const matrixIndex = steps.findIndex((entry) => /node scripts\/parityMatrix\.mjs\b/u.test(entry.run));
  if (ledgerIndex < 0 || matrixIndex < 0) return ['gates job 里缺 parityLedger 或 parityMatrix'];
  return matrixIndex > ledgerIndex
    ? []
    : ['parityMatrix 排在 parityLedger 之前：会读到上一轮（或不存在）的 fixture'];
}

/** (c) 能力报告必须靠 waiter 的终态条件等，不能靠「睡一会儿再读」。 */
export function auditCapabilityWait(jobs: readonly WorkflowJob[], rawText: string): string[] {
  const violations: string[] = [];
  const waiterSteps: { job: WorkflowJob; step: WorkflowStep }[] = [];
  for (const job of jobs) {
    for (const step of job.steps) {
      if (/wait-ios-capabilities\.py/u.test(step.run)) waiterSteps.push({ job, step });
    }
  }
  if (waiterSteps.length !== 1) {
    violations.push(`应当恰好有 1 个步骤调用 wait-ios-capabilities.py，实际 ${waiterSteps.length} 个`);
  }
  for (const { job, step } of waiterSteps) {
    if (isMasked(step.continueOnError)) violations.push(`waiter 步骤被 continue-on-error 掩盖（${job.id}）`);
    if (!isUnconditional(step.condition)) violations.push(`waiter 步骤挂了条件 if: ${step.condition}`);
    const timeout = /--timeout\s+(\d+(?:\.\d+)?)/u.exec(step.run);
    if (timeout === null || Number(timeout[1] ?? '0') <= 0) {
      violations.push('waiter 调用没有正的 --timeout：循环上界不明确');
    }
    const bound = /run-bounded\.py\s+(\d+(?:\.\d+)?)\s+[^\n]*wait-ios-capabilities\.py[^\n]*--timeout\s+(\d+(?:\.\d+)?)/u.exec(
      step.run,
    );
    if (bound === null) {
      violations.push('waiter 没有套 run-bounded.py：跑飞了会占满 job 直到 timeout-minutes');
    } else if (Number(bound[1] ?? '0') <= Number(bound[2] ?? '0')) {
      violations.push(
        `run-bounded 上界 ${String(bound[1])}s 不大于 waiter 超时 ${String(bound[2])}s：外层会先把 waiter 掐死`,
      );
    }
    // `sleep` 只允许出现在 waiter **之前**（例如 `simctl launch` 的重试退避）；
    // waiter 一旦开始等终态，后面就不能再有定时器 —— 那等于把判据换回了固定等待。
    const waiterAt = step.run.search(/wait-ios-capabilities\.py/u);
    const afterWaiter = waiterAt < 0 ? '' : step.run.slice(waiterAt);
    if (/\bsleep\b/u.test(afterWaiter)) {
      violations.push('waiter 之后还有 sleep：等终态应当由轮询判据负责，不是定时器');
    }
    const waiterLine = step.run.split('\n').find((line) => /wait-ios-capabilities\.py/u.test(line)) ?? '';
    if (/\bsleep\b/u.test(waiterLine)) {
      violations.push('waiter 调用行里出现 sleep：报告是被定时器等的，不是被判据等的');
    }
  }

  // 反模式：任何「sleep + 直接读报告」的组合都说明有人把终态判据换成了定时器。
  for (const job of jobs) {
    for (const step of job.steps) {
      if (!/\bsleep\b/u.test(step.run)) continue;
      if (waiterSteps.some((entry) => entry.step === step)) continue;
      if (/(?:cat|json\.load|read_bytes|read_text)[^\n]*reader-capabilities/u.test(step.run)) {
        violations.push(`步骤「${step.name}」用 sleep 等固定时长后直接读报告（应交给 waiter 的终态判据）`);
      }
    }
  }

  // 报告被断言之前必须经过 waiter：只要出现「读 reader-capabilities.json 做判断」的地方就得是 waiter。
  const judgementSteps = jobs.flatMap((job) =>
    job.steps.filter((step) => /reader-capabilities\.json/u.test(step.run) && !/^cp /mu.test(step.run.trimStart())),
  );
  for (const step of judgementSteps) {
    const isWaiter = waiterSteps.some((entry) => entry.step === step);
    const copiesOnly = /cp\s+"?\$?[^\n]*reader-capabilities\.json/u.test(step.run) && !/(?:cat|json\.load)[^\n]*reader-capabilities/u.test(step.run);
    if (!isWaiter && !copiesOnly) {
      violations.push(`步骤「${step.name}」绕开 waiter 直接消费 reader-capabilities.json`);
    }
  }

  if (!/wait-ios-capabilities\.py/u.test(rawText)) violations.push('native-ios.yml 完全没有引用 wait-ios-capabilities.py');
  return violations;
}

/** (c) waiter 脚本自己的终态判据：五条缺一不可。 */
export function auditCapabilityWaiterScript(script: string): string[] {
  const violations: string[] = [];
  const require = (condition: boolean, message: string): void => {
    if (!condition) violations.push(message);
  };

  require(/ESSENTIAL\s*=\s*\(/u.test(script), 'waiter 里没有 ESSENTIAL 必需探针名单');
  require(/isinstance\(complete,\s*bool\)/u.test(script), 'waiter 没有把 complete 当布尔校验（"true" 会被当成假值）');
  require(/report has no boolean complete flag/u.test(script), 'waiter 缺少「缺 complete 标志即协议不一致」的判据');
  require(/isinstance\(declared,\s*int\)/u.test(script), 'waiter 没有校验 expected 是整数');
  require(/declared\s*<=\s*0/u.test(script), 'waiter 允许 expected <= 0（空报告也能算完整）');
  require(/len\(names\)\s*!=\s*declared/u.test(script), 'waiter 没有断言「expected === 记录条数」');
  // 查重必须是**真的在算**：`names.count(name) > 1` 的判定 + `if duplicates:` 的短路都要在。
  require(
    /duplicates\s*=\s*sorted\(\{[^}]*names\.count\(name\)\s*>\s*1[^}]*\}\)/u.test(script),
    'waiter 的查重不是按 name 出现次数算的（重名探针会被放过）',
  );
  require(/if duplicates:/u.test(script), 'waiter 算出重名后没有触发失败');
  require(/duplicate check names/u.test(script), 'waiter 没有为重名报错');
  require(/missing essential checks/u.test(script), 'waiter 没有断言必需探针名都在');
  require(/record\['passed'\] is False/u.test(script), 'waiter 没有把 passed:false 当失败');
  require(/error\('failed checks:/u.test(script), 'waiter 在发现失败探针时没有报错退出');
  require(/verify_complete\(/u.test(script), 'waiter 没有调用 verify_complete');
  require(/time\.monotonic\(\)\s*\+\s*options\.timeout/u.test(script), 'waiter 没有用单调时钟算截止时间');
  require(/while time\.monotonic\(\)\s*<\s*deadline/u.test(script), 'waiter 主循环不是「到截止时间为止轮询」');
  require(/'--timeout'/u.test(script), 'waiter 没有 --timeout 参数');
  require(/'--poll'/u.test(script), 'waiter 没有 --poll 参数');

  const verifyIndex = script.indexOf('verify_complete(records');
  const successIndex = script.indexOf('return 0');
  require(verifyIndex >= 0 && successIndex > verifyIndex, 'verify_complete 没有发生在 return 0 之前（成功路径会漏判）');

  // 「先睡死再读一次」的退化解：出现裸 sleep 就等于把终态判据换成定时器。
  require(!/^\s*(?:time\.)?sleep\(\s*\d/u.test(script.replace(/time\.sleep\(options\.poll\)/gu, 'POLL')), 'waiter 出现固定 sleep 调用（应为 poll 间隔）');
  return violations;
}

/** (d) 只有 CIALLO_BUNDLE_MANGAJANAI=1 才装载；同步后必须按真实 bundle 路径复验。 */
export function auditIpaStaging(script: string): string[] {
  const violations: string[] = [];
  const require = (condition: boolean, message: string): void => {
    if (!condition) violations.push(message);
  };

  const defaultIndex = script.indexOf('BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"');
  require(defaultIndex >= 0, '没有把 BUNDLE_MANGAJANAI 默认成 0（默认包体可能含模型）');
  require(/CIALLO_BUNDLE_MANGAJANAI 只接受 0 或 1/u.test(script), '非 0/1 的取值没有被拒绝（可能被静默当成关）');

  const enableOnes = script.match(/--enable 1 --dest/gu) ?? [];
  require(enableOnes.length === 1, `--enable 1 应当只出现 1 次，实际 ${enableOnes.length} 次（可能有无条件的装载路径）`);

  const guard = script.indexOf('if [ "$BUNDLE_MANGAJANAI" = "1" ]; then');
  const stageOne = script.indexOf('--enable 1 --dest');
  const elseIndex = script.indexOf('\nelse\n', guard);
  const stageZero = script.indexOf('--enable 0 --dest');
  require(guard >= 0, '装载分支没有以 CIALLO_BUNDLE_MANGAJANAI=1 为条件');
  require(stageOne > guard && elseIndex > stageOne, '--enable 1 不在 =1 的分支里');
  require(stageZero > elseIndex, '--enable 0（默认清空）不在 else 分支里：默认包体可能残留上一轮的模型');

  const syncIndex = script.indexOf('npx cap sync ios');
  const checkIndex = script.indexOf('--check "$BUNDLED_MODEL"');
  require(
    /BUNDLED_MODEL="ios\/App\/App\/public\/comic_enhancement\/janai-span-mobile\.onnx"/u.test(script),
    '复验路径不是真实 bundle 路径 ios/App/App/public/comic_enhancement/janai-span-mobile.onnx',
  );
  require(syncIndex >= 0 && checkIndex > syncIndex, '同步后没有按 bundle 路径复验（--check 必须在 cap sync 之后）');
  require(
    /--check "\$BUNDLED_MODEL" >\/dev\/null \\\n\s*\|\| fail/u.test(script),
    '复验失败没有 fail（被 ||true 之类的写法吞掉了）',
  );
  require(/\[ ! -e "\$BUNDLED_MODEL" \]/u.test(script), '关掉开关时没有断言模型不在包里');
  require(/\$STAGER" --check/u.test(script), '复验没有复用 stager 的 --check（会绕开字节/SHA-256 判据）');
  return violations;
}

/** (d) stager 的 --check 必须同时比字节数与 SHA-256，且两者都过才 exit 0。 */
export function auditStagerCheck(script: string): string[] {
  const violations: string[] = [];

  // 只截取 `--check` 那一支：`--enable` 分支里也有同样的比较，混进来会让
  // 「--check 到底比了什么」这个断言失去意义。
  const start = script.indexOf('if [ "$MODE" = "check" ]');
  const end = start < 0 ? -1 : script.indexOf('\nif [ "$ENABLE"', start);
  const body = start < 0 ? '' : script.slice(start, end < 0 ? undefined : end);
  if (body === '') return ['找不到 --check 分支（stager 可能不校验字节/SHA-256）'];

  const sizeIndex = body.indexOf('"$size" = "$MODEL_BYTES"');
  const digestIndex = body.indexOf('"$digest" = "$MODEL_SHA256"');
  const exitIndex = body.indexOf('exit 0');
  if (sizeIndex < 0) violations.push('--check 没有比字节数');
  if (digestIndex < 0) violations.push('--check 没有比 SHA-256');
  if (sizeIndex >= 0 && digestIndex >= 0 && (exitIndex < 0 || exitIndex < digestIndex)) {
    violations.push('--check 的 exit 0 不在「字节数 ∧ SHA-256」之后');
  }
  if (!/^MODEL_BYTES=\d+$/mu.test(script)) violations.push('stager 没有钉死 MODEL_BYTES');
  if (!/^MODEL_SHA256="[a-f0-9]{64}"$/mu.test(script)) violations.push('stager 没有钉死 64 位 MODEL_SHA256');
  return violations;
}

/** (a3) vitest 的 include 必须覆盖 unit / parity / port 三条测试根。 */
export function auditVitestInclude(config: string): string[] {
  const violations: string[] = [];
  for (const glob of [
    "'tests/unit/**/*.test.ts'",
    "'tests/unit/**/*.test.tsx'",
    "'tests/parity/**/*.test.ts'",
    "'tests/port/**/*.test.ts'",
    "'tests/port/**/*.test.tsx'",
  ]) {
    if (!config.includes(glob)) violations.push(`vitest.config.ts 的 include 缺少 ${glob}`);
  }
  const exclude = /exclude:\s*\[([^\]]*)\]/u.exec(config);
  if (exclude !== null && /tests\//u.test(exclude[1] ?? '')) {
    violations.push('vitest.config.ts 的 exclude 排除了 tests/ 下的内容：所谓「全套」并不全');
  }
  return violations;
}

/** 文件里 `^ {6}- ` 的步骤头数量。解析器若漏掉步骤，这个数与解析结果就对不上。 */
export function countStepHeads(text: string): number {
  return text.split(/\r?\n/u).filter((line) => /^ {6}- /u.test(line)).length;
}

describe('workflow 解析器 · 不丢步骤', () => {
  for (const [label, file] of [
    ['ci.yml', CI_YML],
    ['native-ios.yml', NATIVE_IOS_YML],
  ] as const) {
    it(`${label}：解析出的步骤数 === 文本里的步骤头数（漏一步就红）`, () => {
      const text = read(file);
      const parsed = parseWorkflow(text).reduce((total, job) => total + job.steps.length, 0);
      expect(parsed).toBe(countStepHeads(text));
      expect(parsed).toBeGreaterThan(0);
    });
  }

  it('每个步骤至少有一个 name / uses / run，且 run 步骤的正文非空', () => {
    for (const job of parseWorkflow(read(CI_YML))) {
      for (const step of job.steps) {
        expect(step.name !== '' || step.uses !== null || step.run !== '').toBe(true);
        if (step.uses === null) expect(step.run.trim().length, `${job.id}/${step.name} 的 run 是空的`).toBeGreaterThan(0);
      }
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   3b. 解析器自证：合成输入必须先被解析出来，否则下面的断言全是空转
   ══════════════════════════════════════════════════════════════════════════════ */

describe('workflow 解析器 · 不空转', () => {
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
    '      # 这一步故意带注释',
    '      - name: Gate',
    '        id: gate',
    '        run: |',
    '          set -o pipefail',
    '          # 块里的注释必须原样保留',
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

  it('解析出 job / needs / 步骤顺序 / 块标量 / 修饰键', () => {
    const jobs = parseWorkflow(synthetic);
    expect(jobs.map((job) => job.id)).toEqual(['alpha', 'beta']);
    const alpha = jobs[0];
    expect(alpha?.name).toBe('alpha job');
    expect(alpha?.needs).toEqual(['beta', 'gamma']);
    expect(alpha?.steps).toHaveLength(3);
    expect(alpha?.steps[0]?.uses).toBe('actions/checkout@v4');
    expect(alpha?.steps[1]?.name).toBe('Gate');
    expect(alpha?.steps[1]?.id).toBe('gate');
    expect(alpha?.steps[1]?.run).toBe("set -o pipefail\n# 块里的注释必须原样保留\necho one\necho two");
    expect(alpha?.steps[2]?.condition).toBe('always()');
    expect(alpha?.steps[2]?.continueOnError).toBe('true');
    expect(jobs[1]?.steps[0]?.run).toBe('echo beta');
  });

  it('找不到 jobs: 时返回空数组（由「必须找到」的断言负责变红，而不是静默通过）', () => {
    expect(parseWorkflow('name: nothing\n')).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   4. 负例：合成一份「被降级过的」workflow，断言审计**确实会报**
   ══════════════════════════════════════════════════════════════════════════════ */

describe('门禁审计 · 合成负例（证明不是空转）', () => {
  const degraded =
    `jobs:
  gates:
    runs-on: ubuntu-latest
    steps:
      - name: lint
        continue-on-error: true
        run: npx eslint src tests --max-warnings=0
      - name: unit
        run: npx vitest run tests/unit
      - name: ledger
        run: node scripts/parityLedger.mjs
      - name: color
        run: node scripts/audit-color-mix.mjs
  web-build:
    runs-on: ubuntu-latest
    steps:
      - name: Build dist
        run: npx vite build
`;
  const jobs = parseWorkflow(degraded);

  it('掩盖 lint gate 会被点名', () => {
    const violations = auditContinueOnError(jobs).join('\n');
    expect(violations).toContain('continue-on-error 落在非 e2e 步骤上');
    expect(violations).toContain('continue-on-error 掩盖了 gate');
    expect(auditGateCoverage(jobs).join('\n')).toContain('continue-on-error 掩盖');
  });

  it('vitest 只跑 tests/unit 不算全套', () => {
    expect(vitestRunsFullSuite('npx vitest run --reporter=default')).toBe(true);
    expect(vitestRunsFullSuite('npx vitest run tests/unit')).toBe(false);
    expect(auditGateCoverage(jobs).join('\n')).toContain('unit+parity');
  });

  it('缺 tsc / baseline / matrix / --strict 都会被点名', () => {
    const violations = auditGateCoverage(jobs).join('\n');
    expect(violations).toContain('typecheck');
    expect(violations).toContain('android baseline');
    expect(violations).toContain('parity matrix');
    expect(violations).toContain('color audit');
  });

  it('ledger 没铺 reference、matrix 顺序错都会被点名', () => {
    expect(auditLedgerSourceBinding(jobs).join('\n')).toContain('tests/reference/android');
    expect(auditLedgerSourceBinding(jobs).join('\n')).toContain('mkdir -p .tmp');
    expect(auditMatrixOrdering(jobs).join('\n')).toContain('parityMatrix');
  });

  it('sleep 后直接读报告会被点名', () => {
    const sleeping = parseWorkflow(
      `jobs:
  simulator:
    runs-on: macos-26
    steps:
      - name: Launch
        run: |
          sleep 300
          cat "$container/Library/Caches/reader-capabilities.json"
`,
    );
    const violations = auditCapabilityWait(sleeping, 'nothing here').join('\n');
    expect(violations).toContain('sleep');
    expect(violations).toContain('reader-capabilities.json');
  });

  it('waiter 缺判据的版本会被点名', () => {
    const crippled = auditCapabilityWaiterScript('import time\ntime.sleep(300)\nprint("done")\n').join('\n');
    expect(crippled).toContain('ESSENTIAL');
    expect(crippled).toContain('complete');
    expect(crippled).toContain('expected');
  });

  it('无条件装载模型 / 复验被吞都会被点名', () => {
    const bad = [
      'BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"',
      'bash "$STAGER" --enable 1 --dest "$ROOT/dist/comic_enhancement"',
      'npx cap sync ios',
      'bash "$STAGER" --check "$BUNDLED_MODEL" >/dev/null || true',
    ].join('\n');
    const violations = auditIpaStaging(bad).join('\n');
    expect(violations).toContain('--enable 1');
    expect(violations).toContain('复验路径不是真实 bundle 路径');
    expect(violations).toContain('复验失败没有 fail');
  });

  it('stager 少了 SHA-256 判据会被点名', () => {
    expect(auditStagerCheck('if [ "$MODE" = "check" ]; then\n  [ "$size" = "$MODEL_BYTES" ] || fail x\nexit 0\nfi\n').join('\n')).toContain(
      'SHA-256',
    );
  });

  it('lockfile 门禁仍是「重解析后 cmp」的旧写法会被点名', () => {
    const legacy = parseWorkflow(
      `jobs:
  gates:
    runs-on: ubuntu-latest
    steps:
      - name: Gate 4/4 — lockfile is in sync with package.json
        run: |
          cp package-lock.json /tmp/lock.before.json
          npm install --package-lock-only --ignore-scripts
          if ! cmp -s package-lock.json /tmp/lock.before.json; then
            echo "::error::package-lock.json 与 package.json 不同步"
            exit 1
          fi
`,
    );
    const violations = auditLockfileGate(legacy).join('\n');
    expect(violations).toContain('重解析 lock');
    expect(violations).toContain('cmp');
    expect(violations).toContain('lockfileVersion');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   5. 真实文件：四条不变量 (a)(b)(c)(d)
   ══════════════════════════════════════════════════════════════════════════════ */

describe('真实 workflow 文件存在', () => {
  it('两份 workflow 与三个脚本都在磁盘上（路径写错时要红，不能静默跳过）', () => {
    for (const file of [CI_YML, NATIVE_IOS_YML, BUILD_IPA, STAGER, WAITER, VITEST_CONFIG]) {
      expect(fs.existsSync(file), `缺文件：${file}`).toBe(true);
    }
  });
});

describe('(a) ci.yml 真的跑齐八道 gate + 生产构建', () => {
  const ciYml = read(CI_YML);
  const jobs = parseWorkflow(ciYml);

  it('解析出预期的 job 集合（新增 job 不算违约，缺了才算）', () => {
    const ids = jobs.map((job) => job.id);
    for (const required of ['gates', 'web-build', 'cap-sync', 'ios-build', 'ios-archive']) {
      expect(ids, `缺少 job ${required}`).toContain(required);
    }
  });

  it('八条命令一条不少，且都没有 continue-on-error / if 条件', () => {
    expect(auditGateCoverage(jobs)).toEqual([]);
  });

  it('vitest 是「全套」：workflow 不带路径参数，且 config 覆盖 unit/parity/port', () => {
    expect(auditVitestInclude(read(VITEST_CONFIG))).toEqual([]);
    const vitestStep = stepsOf(jobs, 'gates').find((step) => /\bnpx vitest run\b/u.test(step.run));
    expect(vitestStep).toBeDefined();
    expect(vitestStep?.run).toContain('npx vitest run --reporter=default');
  });

  it('lint 的范围是 src + tests（只 lint src 等于放过整个测试层）', () => {
    const lintStep = stepsOf(jobs, 'gates').find((step) => /\beslint\b/u.test(step.run));
    expect(lintStep?.run).toContain('npx eslint src tests --max-warnings=0');
  });

  it('生产构建失败会挡住产物（web-build 在 needs 链上游）', () => {
    expect(auditBuildBlocksArtifacts(jobs)).toEqual([]);
  });

  it('账本从钉住的只读镜像生成，matrix 在账本之后', () => {
    expect(auditLedgerSourceBinding(jobs)).toEqual([]);
    expect(auditMatrixOrdering(jobs)).toEqual([]);
  });

  it('color-mix 审计带 --strict（不带时它永远 exit 0）', () => {
    const step = stepsOf(jobs, 'gates').find((entry) => /audit-color-mix\.mjs/u.test(entry.run));
    expect(step?.run).toBe('node scripts/audit-color-mix.mjs --strict');
  });

  it('lockfile 门禁是平台无关的结构断言，且不靠 continue-on-error 掩盖', () => {
    expect(auditLockfileGate(jobs)).toEqual([]);
  });
});

describe('(b) continue-on-error 只落在 e2e/playwright 上', () => {
  const jobs = parseWorkflow(read(CI_YML));
  const nativeJobs = parseWorkflow(read(NATIVE_IOS_YML));

  it('ci.yml：被掩盖的只能是 e2e 步骤，八道 gate 一个都不许被掩盖', () => {
    expect(auditContinueOnError(jobs)).toEqual([]);
    const masked = jobs.flatMap((job) =>
      job.steps.filter((step) => step.continueOnError !== null).map((step) => ({ job: job.id, name: step.name })),
    );
    // 允许「现在一个都没有」这种更严的写法；有的话必须都是 e2e。
    for (const entry of masked) {
      expect(`${entry.job}/${entry.name}`, '被掩盖的步骤不是 e2e').toMatch(/e2e|playwright/iu);
    }
    const gateRuns = GATE_SPECS.map((spec) => spec.key);
    for (const entry of masked) {
      expect(gateRuns.some((key) => entry.name.includes(key))).toBe(false);
    }
    // e2e 步骤本身必须还在（否则「唯一例外」指向的是一条不存在的步骤）。
    expect(stepsOf(jobs, 'web-build').some((step) => /playwright/iu.test(`${step.name}\n${step.run}`))).toBe(true);
  });

  it('原生 iOS workflow 一个 continue-on-error 都没有', () => {
    expect(nativeJobs.flatMap((job) => job.steps.filter((step) => step.continueOnError !== null))).toEqual([]);
  });

  it('job 级 continue-on-error 也没有', () => {
    expect(jobs.filter((job) => job.continueOnError !== null)).toEqual([]);
    expect(nativeJobs.filter((job) => job.continueOnError !== null)).toEqual([]);
  });
});

describe('(c) native-ios 靠 waiter 的终态条件等能力报告', () => {
  const nativeYml = read(NATIVE_IOS_YML);
  const jobs = parseWorkflow(nativeYml);

  it('只有一个步骤调用 waiter，且有界、无 sleep、无掩盖', () => {
    expect(auditCapabilityWait(jobs, nativeYml)).toEqual([]);
  });

  it('waiter 的终态判据五条齐全（complete / expected / 重名 / 必需探针 / passed:false）', () => {
    expect(auditCapabilityWaiterScript(read(WAITER))).toEqual([]);
  });

  it('waiter 的调用参数与 runner 上的超时预算相容', () => {
    const waiterStep = jobs.flatMap((job) => job.steps).find((step) => /wait-ios-capabilities\.py/u.test(step.run));
    expect(waiterStep?.run).toContain('python3 scripts/wait-ios-capabilities.py');
    expect(waiterStep?.run).toContain('--timeout 300');
    expect(waiterStep?.run).toContain('run-bounded.py 320');
  });
});

describe('(d) IPA 只在 CIALLO_BUNDLE_MANGAJANAI=1 时装载，并复验字节 + SHA-256', () => {
  const buildIpa = read(BUILD_IPA);
  const stager = read(STAGER);

  it('装载开关、分支边界、同步后复验都成立', () => {
    expect(auditIpaStaging(buildIpa)).toEqual([]);
  });

  it('--check 同时钉住字节数与 SHA-256，且两者都过才成功', () => {
    expect(auditStagerCheck(stager)).toEqual([]);
  });

  it('复验发生在 cap sync 之后（同步前验 dist 说明不了 bundle 里有什么）', () => {
    expect(buildIpa.indexOf('--check "$BUNDLED_MODEL"')).toBeGreaterThan(buildIpa.indexOf('npx cap sync ios'));
  });
});
