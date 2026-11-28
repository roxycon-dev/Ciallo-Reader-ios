/**
 * parityScope.mjs —— 「这两个 Android 提交之间，iOS 要动哪些文件、跑哪些测试」。
 *
 * 它**不生成**账目，也不重复任何映射表，只做四件事：
 *   ① 用 `git diff --name-status` 取两个本地 Android 提交之间的改动（只读，不 fetch、不写 index）；
 *   ② 把每个改动的 Kotlin/Java 文件对到 `tests/fixtures/parityLedger.json` 的归属文件
 *      （该 JSON 由 `scripts/parityLedger.mjs` 从 `FILE_MAP` + 自动推断生成，这里是**复用**它）；
 *   ③ 从 `scripts/parityMatrix.mjs` 导入 `testCoveredFiles()`，取「读这份 Kotlin 原文的确定性测试」；
 *      未登记就在 `tests/**` 里按 `androidReference()` 的用法兜底找，再找不到就报 actionable；
 *   ④ 拿 ledger 里的 owner 对照 `src/**` 的字面量 import：某个 owner 没有任何生产文件 import，
 *      就提示「review production wiring」（只是提示，**永远不会**单独让 `--strict` 失败）。
 *
 * 未映射的 Android 生产文件不会静默略过，单独列在 ACTION REQUIRED 段。
 *
 * 用法（在 IOS/ 下）：
 *   node scripts/parityScope.mjs <from> <to> [--json] [--strict] [--android-root <dir>]
 *   node scripts/parityScope.mjs --self-check
 *
 * 退出码：0 = 正常（即使有未映射项）；1 = 用法/git 错误、或 `--self-check` 失败；
 * 2 = **只**给 `--strict` 且存在未映射或未验证项。
 *
 * ACTION REQUIRED 的判据**只有一个来源**：`actionableCriteria(file)`。它返回的 `criteria`
 * 数组同时出现在 `--json` 的 `areas[].files[].criteria` 与 `actionRequired[].criteria` 里，
 * 于是三处（文本段 / JSON / `--strict` 退出码）是同一个值的三个视图，而不是三份各自维护的逻辑：
 *   ① `unmapped`：Kotlin/Java 不在 `tests/fixtures/parityLedger.json`；
 *   ② `owner-missing`：ledger 里登的 iOS owner 磁盘上都不存在（等于没映射）；
 *   ③ `gap`：ledger 里该文件还有 `status: 'gap'` 的声明；
 *   ④ `no-test`：没有任何确定性测试读这份 Kotlin 原文；
 *   ⑤ `java`：`.java` 恒 actionable（`parityLedger.mjs` 只索引 `.kt`）。
 * 恒等式：`actionable === (criteria.length > 0)`，且 `criteria === []` 当且仅当 `status === 'D'`。
 * 另有两条**故意**不进 criteria（只提示，不会单独让 `--strict` 失败）：
 *   · `testSource === 'discovered-weak'`（只按文件名命中，可能就是误命中）；
 *   · `unwired`（owner 没有被 `src/**` 的字面量 import 到，动态 import 解不出来）。
 * 删除项（`status === 'D'`）：只提示不判失败。
 *
 * `--self-check`（不读 Android、不跑 git、不需要任何 ref）：把本文里**只靠散文**的几条不变量
 * 变成退出码 0 / 1，四条：
 *   · 判据真值表 —— `actionableCriteria()` 对一批合成 file 形状的输出逐条钉死，且每条判据都必须
 *     被至少一条用例命中（真实仓库里造不出「账本有、owner 全不在磁盘」这种状态，只有真值表能测）；
 *   · 判据词表与上面 ①–⑤ 的散文逐字一致（顺序也一致，顺序即优先级）；
 *   · `PRODUCTION_ROOTS` 是 `scripts/android-baseline.mjs` 里 `releasePaths` 的子集 ——「同源」
 *     不再靠人记，改一边不改另一边会红；
 *   · 只读且不用 shell —— 本文件不出现写盘 API、不出现 `shell: true`。
 *
 * 空区间：`<from>` 与 `<to>` 解析到同一个提交时输出 `Nothing to do.` 且退出码 0（`--strict` 下也是 0）。
 * `Nothing to do.` 的判据是「生产文件 0 条 **且** other changes 0 条」—— 只动 `build.gradle.kts`
 * 的区间不算「没事可做」，那时收尾行会说明还有几条 other change 要人工看。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeSync } from 'node:fs';
import path from 'node:path';

import { testCoveredFiles } from './parityMatrix.mjs';

const IOS_ROOT = path.resolve(import.meta.dirname, '..');
const SELF = path.resolve(import.meta.filename);
const LEDGER_JSON = path.join(IOS_ROOT, 'tests', 'fixtures', 'parityLedger.json');
const MANIFEST = path.join(IOS_ROOT, 'tests', 'reference', 'android', 'manifest.json');
const BASELINE_SCRIPT = path.join(IOS_ROOT, 'scripts', 'android-baseline.mjs');

/** Android 侧参与「生产范围」的路径（与 `scripts/android-baseline.mjs` 的 releasePaths 同源，去掉介绍性文件）。 */
const PRODUCTION_ROOTS = ['app/src/main', 'app/schemas', 'app/build.gradle.kts'];

/** 生产文件：`app/src/main/java/**` 下的 Kotlin / Java。其余改动只做分类提示。 */
const SOURCE_PATH = /^app\/src\/main\/java\/(?:[\w$.-]+\/)*[\w$.-]+\.(?:kt|java)$/u;

/**
 * 非 Kotlin/Java 改动的归属提示。**不是**映射表副本：`parityLedger.mjs` 只处理 `.kt`，
 * 这里补的是 schema / 构建 / 资源三类，每条都指向一个真实存在的 iOS 位置。
 */
const NON_SOURCE_HINTS = [
  {
    test: (p) => /^app\/schemas\/[\w.]+\/\d+\.json$/u.test(p),
    kind: 'schema',
    ios: ['src/core/db'],
    tests: [
      'tests/unit/roomMigrations.test.ts',
      'tests/parity/schemaV15Parity.test.ts',
      'tests/unit/roomV12SchemaParity.test.ts',
    ],
    note: 'Room 导出变了：先对比 schemaV*.ts，再跑这组测试',
  },
  {
    test: (p) =>
      p === 'app/build.gradle.kts' ||
      p === 'app/gradle.properties' ||
      p === 'app/src/main/AndroidManifest.xml',
    kind: 'build',
    ios: ['package.json', 'vite.config.ts'],
    tests: [],
    command: 'node scripts/android-baseline.mjs verify',
    note: '版本号/构建设置：先核对 tests/reference/android/manifest.json 的 androidVersion 与快照完整性',
  },
  {
    test: (p) => p.startsWith('app/src/main/res/'),
    kind: 'resource',
    ios: ['src/styles', 'public'],
    tests: [],
    note: '资源改动：无逐文件账目，按用户可见位置人工核对',
  },
];

/**
 * ACTION REQUIRED 的判据 —— **唯一**来源。`file.actionable` 不由散在循环里的
 * `actionable = true` 赋值决定，而是由这一个纯函数从事实上推导出来；`--json` 里逐条带上
 * `criteria: string[]`，于是「ACTION REQUIRED 列表对不对」变成可机器复核的等式：
 *
 *     actionable === (criteria.length > 0)
 *     criteria   ⊆ ACTIONABLE_CRITERIA
 *
 * 顺序即优先级。`unmapped` 与 `owner-missing` 的差别是**「账本里有没有这条」**（`inLedger`），
 * 不是「现在能不能解析出 owner」：
 *   · `unmapped`      —— `tests/fixtures/parityLedger.json` 里没有这个文件（要补账本）；
 *   · `owner-missing` —— 账本里有，但它登记的 iOS owner 磁盘上一个都不存在（账本过期/文件被删）。
 * 早先的实现拿 `mapped`（= 账本里有 **且** owner 存在）当判据，于是 `owner-missing` 永远不可能
 * 出现：这种文件会被错报成 `unmapped`，`next` 还会叫人「把它加进 FILE_MAP」—— 可它本来就在里面。
 * 这个 bug 现在由 `--self-check` 的真值表钉住（真实仓库里造不出这个状态，只有真值表能测）。
 *
 * `.java` 恒 actionable（账本只索引 `.kt`）；删除项（`D`）恒不 actionable —— 它只提示
 * 「确认 iOS 侧是否该跟着删」。两条**故意**不在判据里（只提示）：`discovered-weak` 与 `unwired`。
 */
const ACTIONABLE_CRITERIA = ['unmapped', 'owner-missing', 'gap', 'no-test', 'java'];

function actionableCriteria(file) {
  if (file.status === 'D') return [];
  if (file.kind === 'java') return ['java'];
  const criteria = [];
  if (file.inLedger !== true) criteria.push('unmapped');
  else if (file.owners.length === 0) criteria.push('owner-missing');
  if (file.gaps.length > 0) criteria.push('gap');
  if (file.testPaths.length === 0) criteria.push('no-test');
  // 自检：判据一旦超出上面那张表，立刻在开发期炸掉，而不是让 `--json` 里漂出一个
  // 消费方没见过的取值。`--self-check` 与 tests/unit/parityScopeActionable.test.ts 从外部再钉一遍。
  const unknown = criteria.filter((criterion) => !ACTIONABLE_CRITERIA.includes(criterion));
  if (unknown.length > 0) throw new Error(`Internal: unknown actionable criteria ${unknown.join(', ')}`);
  return criteria;
}

function usage(message) {
  if (message !== undefined) console.error(message);
  console.error(
    'Usage: node scripts/parityScope.mjs <from> <to> [--json] [--strict] [--android-root <dir>]\n' +
      '       node scripts/parityScope.mjs --self-check',
  );
  process.exit(1);
}

function parseArgs(argv) {
  const positional = [];
  const options = {
    json: false,
    strict: false,
    selfCheck: false,
    androidRoot: process.env.CIALLO_ANDROID_ROOT ?? null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--self-check') options.selfCheck = true;
    else if (arg === '--android-root') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) usage('--android-root needs a directory');
      options.androidRoot = value;
      i += 1;
    } else if (arg === '--help' || arg === '-h') usage();
    else if (arg.startsWith('--')) usage(`Unknown option ${arg}`);
    else positional.push(arg);
  }
  if (options.selfCheck) {
    if (positional.length > 0) usage('--self-check takes no Android refs');
    return { from: null, to: null, ...options };
  }
  if (positional.length !== 2) usage('Need exactly two Android refs (from and to).');
  return { from: positional[0], to: positional[1], ...options };
}

const options = parseArgs(process.argv.slice(2));
const androidRoot = path.resolve(options.androidRoot ?? path.join(IOS_ROOT, '..', 'novel-reader'));

/* ══════════════════════════════════════════════════════════════════════════════
   --self-check —— 散文 → 退出码（不需要 Android 检出，不跑 git，不写文件）
   ══════════════════════════════════════════════════════════════════════════════ */

/** 真值表的默认形状：一个「已经映射好、有测试、没有 gap」的改动文件。 */
const JUDGE_BASE = {
  status: 'M',
  kind: 'kt',
  inLedger: true,
  owners: ['src/ui/pages/HomePage.tsx'],
  gaps: [],
  testPaths: ['tests/parity/homeShelfParity.test.ts'],
};

/**
 * `actionableCriteria()` 的真值表。每条 = 一个合成 file 形状 + 期望判据（含顺序）。
 * 这里覆盖的是**真实仓库里造不出来**的状态（比如 `owner-missing`：账本里有这条，但登记的
 * owner 一个都不在磁盘上 —— 只有把 owner 文件删掉才会出现，而那是生产树）。
 */
const JUDGE_CASES = [
  { why: '删除项：只提示，不判失败', file: { status: 'D' }, expect: [] },
  { why: '删除的 .java：同样是删除项', file: { status: 'D', kind: 'java' }, expect: [] },
  { why: '.java 恒 actionable（账本只索引 .kt）', file: { kind: 'java', inLedger: false }, expect: ['java'] },
  { why: '账本里没有这条 .kt', file: { inLedger: false }, expect: ['unmapped'] },
  {
    why: '账本里没有这条 .kt，同时还有 gap、没有测试',
    file: { inLedger: false, gaps: ['Foo'], testPaths: [] },
    expect: ['unmapped', 'gap', 'no-test'],
  },
  {
    why: '账本里有，但登记的 owner 一个都不在磁盘上',
    file: { owners: [] },
    expect: ['owner-missing'],
  },
  {
    why: '账本里有、owner 全不在，且没有测试',
    file: { owners: [], testPaths: [] },
    expect: ['owner-missing', 'no-test'],
  },
  { why: '还有 gap 声明', file: { gaps: ['Foo', 'Bar'] }, expect: ['gap'] },
  { why: '没有测试读这份 Kotlin', file: { testPaths: [] }, expect: ['no-test'] },
  { why: '完全就绪：不在 ACTION REQUIRED 里', file: {}, expect: [] },
];

/** 自我扫描的针：与 android-baseline 的做法一致，用片段拼，免得检查器自己的源码命中自己。 */
const needles = (parts) =>
  parts.map((part) => part.join('')).filter((needle, index, all) => all.indexOf(needle) === index);

const WRITE_API_NEEDLES = needles([
  ['writeFile', 'Sync'],
  ['appendFile', 'Sync'],
  ['mkdir', 'Sync'],
  ['rm', 'Sync'],
  ['unlink', 'Sync'],
  ['rename', 'Sync'],
  ['copyFile', 'Sync'],
  ['createWrite', 'Stream'],
]);

const SHELL_NEEDLES = needles([['shell', ': ', 'true'], ['shell', ':true']]);

function selfCheckProblems() {
  const problems = [];

  // ① 判据真值表
  for (const { why, file, expect } of JUDGE_CASES) {
    let actual;
    try {
      actual = actionableCriteria({ ...JUDGE_BASE, ...file });
    } catch (error) {
      problems.push(`判据真值表 / ${why}：actionableCriteria() 抛错（${error.message}）`);
      continue;
    }
    if (actual.join(',') !== expect.join(',')) {
      problems.push(`判据真值表 / ${why}：期望 [${expect.join(', ')}]，实际 [${actual.join(', ')}]`);
    }
  }
  const covered = new Set(JUDGE_CASES.flatMap(({ expect }) => expect));
  for (const criterion of ACTIONABLE_CRITERIA) {
    if (!covered.has(criterion)) problems.push(`判据 ${criterion} 没有任何真值表用例 —— 它的行为无人看守`);
  }

  // ② 词表与散文一致（顺序 = 优先级，也要一致）
  const source = readFileSync(SELF, 'utf8');
  const documented = [...source.matchAll(/[①②③④⑤]\s*`([a-z-]+)`：/gu)].map((match) => match[1]);
  if (documented.join(',') !== ACTIONABLE_CRITERIA.join(',')) {
    problems.push(
      `散文里的判据 [${documented.join(', ')}] 与 ACTIONABLE_CRITERIA [${ACTIONABLE_CRITERIA.join(', ')}] 不一致`,
    );
  }

  // ③ PRODUCTION_ROOTS ⊆ android-baseline.mjs 的 releasePaths
  const releaseDecl = /const releasePaths = \[([\s\S]*?)\];/u.exec(readFileSync(BASELINE_SCRIPT, 'utf8'))?.[1];
  if (releaseDecl === undefined) {
    problems.push('读不出 scripts/android-baseline.mjs 的 releasePaths —— 「同源」无从核对');
  } else {
    const release = new Set([...releaseDecl.matchAll(/'([^']+)'/gu)].map((match) => match[1]));
    for (const root of PRODUCTION_ROOTS) {
      if (!release.has(root)) {
        problems.push(`PRODUCTION_ROOTS 的 ${root} 不在 android-baseline.mjs 的 releasePaths 里 —— 两处「同源」已漂移`);
      }
    }
  }

  // ④ 只读 + 不用 shell（注释行不算，导入行不算）
  const code = source
    .split('\n')
    .filter((line) => !/^\s*(?:\*|\/\/|\/\*|import\b)/u.test(line))
    .join('\n');
  for (const needle of WRITE_API_NEEDLES) {
    if (code.includes(needle)) problems.push(`源码里出现写盘 API ${needle} —— parityScope 只读，不改任何文件`);
  }
  for (const needle of SHELL_NEEDLES) {
    if (code.includes(needle)) problems.push(`源码里出现 ${needle} —— 只用 execFile + 参数数组，不经 shell`);
  }
  return problems;
}

const SELF_CHECK_OK =
  `parityScope self-check: ${String(ACTIONABLE_CRITERIA.length)} criteria, ` +
  `${String(JUDGE_CASES.length)} judge cases, releasePaths aligned, read-only by construction.`;

if (options.selfCheck) {
  const problems = selfCheckProblems();
  if (problems.length > 0) {
    writeSync(2, `parityScope self-check failed:\n${problems.join('\n')}\n`);
    process.exit(1);
  }
  writeSync(1, `${SELF_CHECK_OK}\n`);
  process.exit(0);
}


/** 只用 execFile + 参数数组：不经 shell，不拼字符串，调用方无法注入额外参数。 */
function git(args) {
  try {
    return execFileSync('git', ['-C', androidRoot, ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = (error.stderr ?? '').toString().trim();
    throw new Error(detail === '' ? `git ${args[0]} failed` : detail);
  }
}

/** ref → 40 位提交 SHA。`--end-of-options` 保证以 `-` 开头的 ref 不会被当成选项。 */
function resolveCommit(ref) {
  let sha;
  try {
    sha = git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
  } catch {
    throw new Error(
      `Cannot resolve Android ref '${ref}' in ${androidRoot} (local commits only; no fetch is performed).`,
    );
  }
  if (!/^[0-9a-f]{40}$/u.test(sha)) throw new Error(`Not a commit: ${ref}`);
  return sha;
}

/** 两个已解析的 SHA 之间的改动；`--` 之后全是 pathspec。 */
function diffNameStatus(fromSha, toSha) {
  const out = git([
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    fromSha,
    toSha,
    '--',
    ...PRODUCTION_ROOTS,
  ]);
  const fields = out.split('\0');
  const entries = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const status = fields[i];
    const file = fields[i + 1];
    if (status === undefined || status === '' || file === undefined || file === '') continue;
    entries.push({ status: status.charAt(0), path: file.replace(/\\/gu, '/') });
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function readLedger() {
  if (!existsSync(LEDGER_JSON))
    throw new Error(
      `Missing ${path.relative(IOS_ROOT, LEDGER_JSON)}; run node scripts/parityLedger.mjs`,
    );
  const ledger = JSON.parse(readFileSync(LEDGER_JSON, 'utf8'));
  const byRel = new Map();
  for (const file of ledger.scan ?? []) byRel.set(file.rel, file);
  return byRel;
}

function readPinned() {
  if (!existsSync(MANIFEST)) return null;
  try {
    const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    return typeof manifest.androidCommit === 'string'
      ? { commit: manifest.androidCommit, version: manifest.androidVersion }
      : null;
  } catch {
    return null;
  }
}

/** 测试目录一次性读进内存，供「未登记 TEST_COVERED 时按 androidReference() 兜底」使用。 */
function collectTests() {
  const out = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/u.test(entry.name)) {
        out.push({
          rel: path.relative(IOS_ROOT, full).replace(/\\/gu, '/'),
          text: readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walk(path.join(IOS_ROOT, 'tests'));
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/** 「读这份 Kotlin 原文」的测试：先认显式引用整条相对路径，再退到「完整文件名 + androidReference」。 */
function discoverTests(tests, rel) {
  const base = rel.slice(rel.lastIndexOf('/') + 1).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  // 文件名前后不允许再粘字母数字，否则 `BottomTabBar.kt` 会命中 `Bar.kt`。
  const namePattern = new RegExp(`(?:^|[^A-Za-z0-9_$])${base}(?![A-Za-z0-9_$])`, 'u');
  const strong = [];
  const weak = [];
  for (const test of tests) {
    if (!test.text.includes('androidReference')) continue;
    if (test.text.includes(rel)) strong.push(test.rel);
    else if (namePattern.test(test.text)) weak.push(test.rel);
  }
  return strong.length > 0 ? { tests: strong, exact: true } : { tests: weak, exact: false };
}

/** 入口/桶文件/测试不做「接线」提示：index barrel、public 入口、App/main、tests。 */
const isWiringEntry = (owner) =>
  /(?:^|\/)index\.tsx?$/u.test(owner) ||
  /^(?:public|tests)\//u.test(owner) ||
  owner === 'src/App.tsx' ||
  owner === 'src/main.tsx';

/**
 * `src/**` 里被字面量 import（相对路径 + 四种 tsconfig 别名）解析到的文件集合。
 * 只解字面量：动态拼出来的 specifier 解不到，就按「未被引用」提示（提示语写明这一点）。
 */
function collectReferencedSources() {
  const ALIASES = [
    ['@core/', 'src/core/'],
    ['@ui/', 'src/ui/'],
    ['@platform/', 'src/platform/'],
    ['@/', 'src/'],
  ];
  const referenced = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.tsx?$/u.test(entry.name)) continue;
      const source = readFileSync(full, 'utf8');
      for (const match of source.matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(\s*'([^']+)'\s*\)/gu)) {
        const spec = match[1] ?? match[2];
        const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix));
        const base =
          alias === undefined
            ? spec.startsWith('.')
              ? path.resolve(dir, spec)
              : null
            : path.join(IOS_ROOT, alias[1], spec.slice(alias[0].length));
        if (base === null) continue;
        const target = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
          (file) => existsSync(file),
        );
        if (target !== undefined)
          referenced.add(path.relative(IOS_ROOT, target).replace(/\\/gu, '/'));
      }
    }
  };
  walk(path.join(IOS_ROOT, 'src'));
  return referenced;
}

let referencedSources = null;

/** pinned 提交是否落在 [from, to] 之间（只比祖先关系，不联网）。 */
function isAncestor(ancestor, descendant) {
  try {
    execFileSync('git', ['-C', androidRoot, 'merge-base', '--is-ancestor', ancestor, descendant], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * ACTION REQUIRED 段每条的 `next:` 步骤。文本输出与 `--json` 的 `actionRequired[].next`
 * **共用这一个函数**，所以两处永远不会讲不同的下一步。
 *
 * 分支顺序按 `criteria`（而不是 `mapped`）走：账本里有、只是 owner 全不在磁盘上时，叫人
 * 「加进 FILE_MAP」是错的 —— 它本来就在里面，要修的是那条记录。
 */
function actionableNextSteps(file) {
  const steps = [];
  if (file.status === 'D') steps.push('check whether the iOS owner should go away with it');
  else if (file.kind === 'java')
    steps.push('Java is outside the ledger; record the iOS owner + test by hand');
  else if (file.criteria.includes('unmapped'))
    steps.push(`add the iOS owner for '${file.rel}' to FILE_MAP in scripts/parityLedger.mjs`);
  else if (file.criteria.includes('owner-missing'))
    steps.push(
      `fix the iOS owner recorded for '${file.rel}' in FILE_MAP — none of them exist on disk any more`,
    );
  if (file.status !== 'D' && file.testPaths.length === 0)
    steps.push('register the deterministic test that reads it in TEST_COVERED (scripts/parityMatrix.mjs)');
  if (steps.length === 0) steps.push('confirm the test above really reads this file');
  return steps;
}

/** `com/example/ui/reader/Foo.kt` → `ui/reader`；第三方包保留完整包路径。 */
function areaOf(rel) {
  const dir = rel.slice(0, rel.lastIndexOf('/'));
  return dir.startsWith('com/example/') ? dir.slice('com/example/'.length) : dir;
}

const productionFiles = [];
const otherChanges = [];

let scope;
try {
  if (!existsSync(androidRoot)) throw new Error(`Android checkout not found: ${androidRoot}`);
  const fromSha = resolveCommit(options.from);
  const toSha = resolveCommit(options.to);
  const pinned = readPinned();
  const ledger = readLedger();
  const tests = collectTests();

  for (const change of diffNameStatus(fromSha, toSha)) {
    if (!SOURCE_PATH.test(change.path)) {
      const hint = NON_SOURCE_HINTS.find((h) => h.test(change.path));
      otherChanges.push({
        status: change.status,
        path: change.path,
        kind: hint?.kind ?? 'other',
        ios: (hint?.ios ?? []).filter((p) => existsSync(path.join(IOS_ROOT, p))),
        tests: (hint?.tests ?? []).filter((p) => existsSync(path.join(IOS_ROOT, p))),
        command: hint?.command ?? null,
        note: hint?.note ?? '无归属规则，人工确认',
      });
      continue;
    }

    const rel = change.path.slice('app/src/main/java/'.length);
    const kind = rel.endsWith('.java') ? 'java' : 'kt';
    const entry = ledger.get(rel);
    const owners = [...new Set(entry?.owners ?? [])].filter((p) =>
      existsSync(path.join(IOS_ROOT, p)),
    );
    const gaps = (entry?.decls ?? []).filter((d) => d.status === 'gap').map((d) => d.name);
    const registered = testCoveredFiles(rel);
    const registeredExisting = registered.filter((p) => existsSync(path.join(IOS_ROOT, p)));
    const discovered = registeredExisting.length > 0 ? null : discoverTests(tests, rel);
    const testPaths =
      registeredExisting.length > 0 ? registeredExisting : (discovered?.tests ?? []);
    const testSource =
      registeredExisting.length > 0
        ? 'registered'
        : testPaths.length > 0
          ? discovered?.exact === true
            ? 'discovered'
            : 'discovered-weak'
          : 'none';
    const reasons = [];
    // 纯提示：只读 src/ 的字面量 import，绝不进 actionable，因此不会单独让 --strict 失败。
    if (change.status !== 'D' && owners.length > 0)
      referencedSources ??= collectReferencedSources();
    const unwired =
      change.status === 'D'
        ? []
        : owners.filter(
            (owner) => !isWiringEntry(owner) && referencedSources?.has(owner) === false,
          );
    if (change.status === 'D') {
      reasons.push(
        `deleted in Android: confirm the iOS owner (${owners.length === 0 ? 'none mapped' : owners.join(', ')}) is removed or intentionally kept`,
      );
    } else if (kind === 'java') {
      reasons.push(
        'Java source: only .kt is indexed (scripts/parityLedger.mjs) — map its iOS owner by hand',
      );
    } else if (entry === undefined) {
      reasons.push(
        'not in tests/fixtures/parityLedger.json — run node scripts/parityLedger.mjs to refresh it',
      );
    } else if (owners.length === 0) {
      reasons.push('ledger lists no iOS owner that exists on disk');
    }
    if (change.status !== 'D' && kind !== 'java') {
      if (gaps.length > 0) {
        reasons.push(
          `${String(gaps.length)} declaration(s) still 'gap': ${gaps.slice(0, 5).join(', ')}${gaps.length > 5 ? ' …' : ''}`,
        );
      }
      if (testPaths.length === 0) {
        reasons.push('no deterministic test reads this source file');
      } else if (testSource === 'discovered-weak') {
        // 只按文件名命中：算「有线索」，不算缺口，避免把 37 个文件全标成待办而淹没真正的未映射项。
        reasons.push(
          `test match is by file name only (${testPaths.join(', ')}) — confirm it reads this file`,
        );
      }
      if (unwired.length > 0) {
        reasons.push(
          `review production wiring: ${unwired.join(', ')} — no literal import from src/** reaches it (index/public entry + tests excluded, dynamic imports unresolved)`,
        );
      }
    }
    const file = {
      status: change.status,
      path: change.path,
      area: areaOf(rel),
      rel,
      kind,
      owners,
      unwired,
      testPaths,
      testSource,
      gaps,
      reasons,
      // 两个不同的事实，别混用：`inLedger` = 账本里有没有这条（判据用）；
      // `mapped` = 账本里有**且**至少一个 owner 真的在磁盘上（给人看、给 next 用）。
      inLedger: entry !== undefined,
      mapped: entry !== undefined && owners.length > 0,
    };
    // 唯一来源：判据由 `actionableCriteria()` 从事实上推导，不再由上面那些分支逐个置位。
    const criteria = actionableCriteria(file);
    productionFiles.push({ ...file, criteria, actionable: criteria.length > 0 });
  }

  scope = {
    fromSha,
    toSha,
    pinned,
    files: productionFiles,
    other: otherChanges,
  };
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const actionable = scope.files.filter((f) => f.actionable);
const areas = new Map();
for (const file of scope.files) {
  if (!areas.has(file.area)) areas.set(file.area, []);
  areas.get(file.area).push(file);
}
const sortedAreas = [...areas.keys()].sort();

if (options.json) {
  // `--json` 的形状是**契约**（tests/unit/androidBaseline*.test.ts 断言它，脚本消费它）：
  // 永远有 android / summary / areas / actionRequired / otherChanges 五个顶层键；`areas` 与
  // `actionRequired` 恒为数组，空区间是 []，不是缺字段。
  // `actionRequired` 是 ACTION REQUIRED 段的机器可读副本，与 `--strict` 同源同长度：
  // 判据 `criteria` 逐条带出，于是「列表对不对」可以写成等式而不是散文。
  const actionRequired = actionable.map((f) => ({
    status: f.status,
    path: f.path,
    kotlinRel: f.rel,
    area: f.area,
    kind: f.kind,
    inLedger: f.inLedger,
    mapped: f.mapped,
    iosOwners: f.owners,
    tests: f.testPaths,
    gaps: f.gaps,
    criteria: f.criteria,
    next: actionableNextSteps(f),
  }));
  const payload = {
    android: { root: androidRoot, from: scope.fromSha, to: scope.toSha, pinned: scope.pinned },
    summary: {
      productionFiles: scope.files.length,
      areas: sortedAreas,
      actionable: actionRequired.length,
      otherChanges: scope.other.length,
    },
    areas: sortedAreas.map((area) => ({
      area,
      files: areas.get(area).map((f) => ({
        status: f.status,
        path: f.path,
        kotlinRel: f.rel,
        inLedger: f.inLedger,
        mapped: f.mapped,
        iosOwners: f.owners,
        iosOwnersWithoutImporter: f.unwired,
        tests: f.testPaths,
        testSource: f.testSource,
        gaps: f.gaps,
        criteria: f.criteria,
        actionable: f.actionable,
        reasons: f.reasons,
      })),
    })),
    actionRequired,
    otherChanges: scope.other,
  };
  console.log(JSON.stringify(payload, null, 2));
} else {
  const lines = [];
  const pinLabel =
    scope.pinned === null
      ? ''
      : ` (pinned reference ${scope.pinned.commit.slice(0, 10)}${scope.pinned.version === undefined ? '' : `, ${scope.pinned.version}`})`;
  lines.push(
    `Android scope: ${scope.fromSha.slice(0, 10)} → ${scope.toSha.slice(0, 10)}${pinLabel}`,
  );
  if (scope.pinned !== null && scope.pinned.commit !== scope.fromSha) {
    const inRange =
      isAncestor(scope.pinned.commit, scope.toSha) &&
      isAncestor(scope.fromSha, scope.pinned.commit);
    lines.push(
      inRange
        ? 'note: the range crosses the pinned reference — the ledger was built from the pinned tree, so owners/tests are accurate there but may lag on either side.'
        : 'note: the range does not contain the pinned reference — ledger owners/tests describe the pinned tree, not this range.',
    );
  }
  lines.push(
    `production files changed: ${String(scope.files.length)} · areas: ${String(sortedAreas.length)}${sortedAreas.length === 0 ? '' : ` (${sortedAreas.join(', ')})`}`,
  );
  lines.push('');

  if (scope.files.length === 0) {
    lines.push(
      'No Android production (Kotlin/Java under app/src/main/java) changes in this range — nothing to port.',
    );
  }

  for (const area of sortedAreas) {
    lines.push(`AREA ${area} (${String(areas.get(area).length)})`);
    for (const file of areas.get(area)) {
      lines.push(`  ${file.status} ${file.rel}`);
      lines.push(
        `    iOS:   ${file.owners.length === 0 ? '— none mapped' : file.owners.join('  ')}`,
      );
      lines.push(
        `    test:  ${file.testPaths.length === 0 ? '— none' : `${file.testPaths.join('  ')}${file.testSource === 'registered' ? '' : `  [${file.testSource}]`}`}`,
      );
      for (const reason of file.reasons) lines.push(`    ! ${reason}`);
    }
    lines.push('');
  }

  if (actionable.length > 0) {
    lines.push(`ACTION REQUIRED (${String(actionable.length)})`);
    for (const file of actionable) {
      lines.push(`  ${file.status} ${file.rel}`);
      const steps = actionableNextSteps(file);
      lines.push(`    next: ${steps.join('; ')}`);
      if (file.kind === 'kt')
        lines.push(`    then: node scripts/parityLedger.mjs && node scripts/parityMatrix.mjs`);
    }
    lines.push('');
  }

  if (scope.other.length > 0) {
    lines.push(`OTHER CHANGES (${String(scope.other.length)}, not per-file ledgered)`);
    for (const change of scope.other) {
      const hints = [];
      if (change.ios.length > 0) hints.push(`iOS: ${change.ios.join(' ')}`);
      if (change.tests.length > 0) hints.push(`test: ${change.tests.join(' ')}`);
      if (change.command !== null) hints.push(`run: ${change.command}`);
      lines.push(
        `  ${change.status} ${change.path} [${change.kind}]${hints.length === 0 ? '' : ` — ${hints.join(' · ')}`}`,
      );
      lines.push(`    ${change.note}`);
    }
    lines.push('');
  }

  const ready = scope.files.length - actionable.length;
  const deleted = scope.files.filter((f) => f.status === 'D').length;
  // `Nothing to do.` 只在**这个区间真的什么都没改**时打印。反例（实测踩到过）：区间只动了
  // `app/build.gradle.kts`，`files.length === 0` 于是命中旧条件，屏幕上是 `Nothing to do.`，
  // 而正上方还列着 1 条 OTHER CHANGES —— 两句话互相矛盾，而版本号正是最该跟进的改动。
  if (scope.files.length === 0 && scope.other.length === 0 && actionable.length === 0) {
    lines.push('Nothing to do.');
  } else {
    lines.push(
      `${String(ready)}/${String(scope.files.length)} changed production file(s) need no new mapping` +
        `${deleted === 0 ? '' : ` (${String(deleted)} deletion(s) included)`}.` +
        `${actionable.length === 0 ? ' Nothing actionable.' : ''}` +
        `${scope.other.length === 0 ? '' : ` ${String(scope.other.length)} other change(s) need a manual look (above).`}`,
    );
  }
  console.log(lines.join('\n'));
}

if (options.strict && actionable.length > 0) process.exitCode = 2;
