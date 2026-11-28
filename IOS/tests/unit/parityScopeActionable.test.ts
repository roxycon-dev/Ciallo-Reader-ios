// @vitest-environment node
/**
 * parityScopeActionable.test.ts —— `scripts/parityScope.mjs` 的 ACTION REQUIRED 判据与
 * `--strict` 退出码，全部钉在**合成 Android 仓库**上，不依赖本机有没有真实检出。
 *
 * 为什么另起一个文件而不是往 `androidBaselineParityScope.test.ts` 里加：那个文件多半
 * `skipIf(!HAS_RANGE)`，CI 上没有 `../novel-reader` 时整段跳过 —— 于是「退出码 2」这条
 * 最重要的契约在 CI 上**从来没有被执行过**。这里用 `git init` 现造两个提交当区间，
 * 每条断言在任何有 git 的机器上都真跑；只有最后一组「真实账本」的补充断言才需要真检出。
 *
 * 被钉的不变量：
 *   ① `actionable === (criteria.length > 0)` —— 判据只有一个来源 `actionableCriteria()`；
 *   ② `criteria` 的取值封闭在 `{unmapped, owner-missing, gap, no-test, java}` 里；
 *   ③ 有 actionable ↔ `--strict` 退出 2；没有 ↔ 退出 0；非 strict 恒 0；
 *   ④ `status === 'D'` 的条目 criteria 恒空（删除只提示、不判失败）；
 *   ⑤ `.java` 恒 `['java']`（账本只索引 `.kt`）；
 *   ⑥ `summary.actionable` / `actionRequired.length` / 文本 `ACTION REQUIRED (n)` 三处同值；
 *   ⑦ `discovered-weak` 与 `unwired` 不进 criteria；
 *   ⑧ 只动非生产文件的区间**不许**打印 `Nothing to do.`（旧实现会，实测踩到过）。
 *
 * 全部只读 + 只写 `IOS/.tmp/parityScopeActionable/**`（`.tmp/` 已在 .gitignore 内）。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'parityScope.mjs');
const TMP_ROOT = path.join(ROOT, '.tmp', 'parityScopeActionable');

/** 判据的封闭集合 —— 与脚本的 `ACTIONABLE_CRITERIA` 同义，这里独立重写一遍当交叉核对。 */
const CRITERIA = new Set(['unmapped', 'owner-missing', 'gap', 'no-test', 'java']);

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(args: string[], env: Record<string, string> = {}): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

interface ScopedFile {
  status: string;
  path: string;
  kotlinRel: string;
  mapped: boolean;
  iosOwners: string[];
  iosOwnersWithoutImporter: string[];
  tests: string[];
  testSource: string;
  gaps: string[];
  criteria: string[];
  actionable: boolean;
  reasons: string[];
}

interface ActionRequired {
  status: string;
  path: string;
  kotlinRel: string;
  kind: string;
  mapped: boolean;
  iosOwners: string[];
  tests: string[];
  gaps: string[];
  criteria: string[];
  next: string[];
}

interface Payload {
  android: { root: string; from: string; to: string; pinned: { commit: string; version?: string } | null };
  summary: { productionFiles: number; areas: string[]; actionable: number; otherChanges: number };
  areas: { area: string; files: ScopedFile[] }[];
  actionRequired: ActionRequired[];
  otherChanges: { status: string; path: string; kind: string }[];
}

const flatFiles = (payload: Payload): ScopedFile[] => payload.areas.flatMap((area) => area.files);

/* ══════════════════════════════════════════════════════════════════════════════
   合成 Android 仓库：两个提交就是一段真实区间
   ══════════════════════════════════════════════════════════════════════════════ */

function gitIn(repo: string, args: string[]): { code: number; stdout: string } {
  const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  return { code: result.status ?? -1, stdout: result.stdout ?? '' };
}

const HAS_GIT = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

/** 初始化一个只含 `app/build.gradle.kts` + 一个占位 .kt 的最小 Android 仓库。 */
function initRepo(name: string): string {
  const dir = path.join(TMP_ROOT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'app', 'src', 'main', 'java', 'com', 'example'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app', 'build.gradle.kts'), 'versionName = "1.6.9"\nversionCode = 270\n');
  gitIn(dir, ['init', '-q']);
  gitIn(dir, ['config', 'user.email', 'fixture@example.invalid']);
  gitIn(dir, ['config', 'user.name', 'parityScope fixture']);
  gitIn(dir, ['config', 'core.autocrlf', 'false']);
  return dir;
}

function commitAll(dir: string, message: string): string {
  expect(gitIn(dir, ['add', '-A']).code).toBe(0);
  expect(gitIn(dir, ['commit', '-q', '-m', message]).code).toBe(0);
  return gitIn(dir, ['rev-parse', 'HEAD']).stdout.trim();
}

interface Range {
  dir: string;
  from: string;
  to: string;
}

/** 覆盖每种判据的区间：新增未登记 .kt、新增 .java、删除一个 .kt、动 build.gradle.kts。 */
function mixedRange(): Range {
  const dir = initRepo('mixed');
  const keep = path.join(dir, 'app', 'src', 'main', 'java', 'com', 'example', 'Keep.kt');
  fs.writeFileSync(keep, 'package com.example\n\nclass Keep\n');
  const from = commitAll(dir, 'base');

  const source = path.join(dir, 'app', 'src', 'main', 'java');
  // ① unmapped：账本里没有这条
  fs.writeFileSync(
    path.join(source, 'com', 'example', 'BrandNewThing.kt'),
    'package com.example\n\nclass BrandNewThing(val id: Long)\n',
  );
  // ② java：账本只索引 .kt
  fs.mkdirSync(path.join(source, 'fi', 'harism', 'curl'), { recursive: true });
  fs.writeFileSync(
    path.join(source, 'fi', 'harism', 'curl', 'ProbeCurlView.java'),
    'package fi.harism.curl;\n\npublic class ProbeCurlView {}\n',
  );
  // ③ 删除：基线里有、这个提交里没有
  fs.rmSync(keep);
  // ④ 非生产文件
  fs.writeFileSync(path.join(dir, 'app', 'build.gradle.kts'), 'versionName = "1.7.0"\nversionCode = 271\n');
  const to = commitAll(dir, 'change');
  return { dir, from, to };
}

/** 只动非生产文件的区间：`Nothing to do.` 的回归用例。 */
function buildOnlyRange(): Range {
  const dir = initRepo('build-only');
  fs.writeFileSync(path.join(dir, 'app', 'src', 'main', 'java', 'com', 'example', 'Hold.kt'), 'class Hold\n');
  const from = commitAll(dir, 'base');
  fs.writeFileSync(path.join(dir, 'app', 'build.gradle.kts'), 'versionName = "1.7.0"\nversionCode = 271\n');
  const to = commitAll(dir, 'bump');
  return { dir, from, to };
}

let mixedCache: Range | null = null;
let buildOnlyCache: Range | null = null;

/** 一次造好、多种断言复用（vitest 每个文件独立进程，所以这等于「每次门禁造一次」）。 */
const mixed = (): Range => (mixedCache ??= mixedRange());
const buildOnly = (): Range => (buildOnlyCache ??= buildOnlyRange());

/** 跑一段合成区间并解析 JSON。 */
function scopeJson(range: Range, ...extra: string[]): Payload {
  const result = run([range.from, range.to, '--json', '--android-root', range.dir, ...extra]);
  expect(result.stderr, `parityScope 失败：${result.stderr}`).toBe('');
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as Payload;
}

const suite = HAS_GIT ? describe : describe.skip;

/* ══════════════════════════════════════════════════════════════════════════════
   ① 判据与退出码的恒等式（合成区间，CI 上也真跑）
   ══════════════════════════════════════════════════════════════════════════════ */

suite('ACTION REQUIRED 判据：单一来源 + 封闭集合 + 与 --strict 同源', () => {
  it('actionable === (criteria.length > 0)，且 criteria 只在封闭集合里取值', () => {
    const files = flatFiles(scopeJson(mixed()));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect({ rel: file.kotlinRel, actionable: file.actionable }).toEqual({
        rel: file.kotlinRel,
        actionable: file.criteria.length > 0,
      });
      for (const criterion of file.criteria) {
        expect(CRITERIA.has(criterion), `未知判据 ${criterion}（${file.kotlinRel}）`).toBe(true);
      }
      // 判据不许重复：同一个事实只算一次
      expect(new Set(file.criteria).size).toBe(file.criteria.length);
    }
  });

  it('actionRequired 与 areas 的 actionable 集合相等，且每条的 criteria 非空', () => {
    const payload = scopeJson(mixed());
    const fromAreas = flatFiles(payload)
      .filter((file) => file.actionable)
      .map((file) => file.kotlinRel)
      .sort();
    expect(payload.actionRequired.map((file) => file.kotlinRel).sort()).toEqual(fromAreas);
    expect(payload.actionRequired.length).toBeGreaterThan(0);
    for (const entry of payload.actionRequired) {
      expect(entry.criteria.length, `${entry.kotlinRel} 在 ACTION REQUIRED 里却没有判据`).toBeGreaterThan(0);
      expect(entry.next.length).toBeGreaterThan(0);
      for (const criterion of entry.criteria) expect(CRITERIA.has(criterion)).toBe(true);
    }
  });

  it('summary.actionable === actionRequired.length === 文本段 `ACTION REQUIRED (n)`', () => {
    const range = mixed();
    const payload = scopeJson(range);
    expect(payload.summary.actionable).toBe(payload.actionRequired.length);

    const text = run([range.from, range.to, '--android-root', range.dir]).stdout;
    const header = /ACTION REQUIRED \((\d+)\)/u.exec(text);
    expect(header?.[1]).toBe(String(payload.actionRequired.length));
    // 段里逐条点名，且点名的是同一个集合
    for (const entry of payload.actionRequired) {
      expect(text).toContain(`${entry.status} ${entry.kotlinRel}`);
    }
  });

  it('`--strict` 退出码 = actionRequired 非空 ? 2 : 0；非 strict 恒 0', () => {
    const range = mixed();
    const payload = scopeJson(range);
    const expected = payload.actionRequired.length > 0 ? 2 : 0;
    expect(expected, '合成区间必须真的有 actionable 项，否则这条退化成恒 0').toBe(2);

    expect(run([range.from, range.to, '--strict', '--android-root', range.dir]).code).toBe(2);
    expect(run([range.from, range.to, '--android-root', range.dir]).code).toBe(0);

    // --strict 不许污染 stdout：仍然整份可解析，且与不带 --strict 时逐值相同。
    const strictJson = run([range.from, range.to, '--strict', '--json', '--android-root', range.dir]);
    expect(strictJson.code).toBe(2);
    expect(JSON.parse(strictJson.stdout)).toEqual(payload);
  });

  it('空区间（同一提交）：Nothing to do.、areas 与 actionRequired 都是 []、--strict 下也 exit 0', () => {
    const range = mixed();
    const result = run([range.to, range.to, '--strict', '--json', '--android-root', range.dir]);
    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout) as Payload;
    expect(payload.areas).toEqual([]);
    expect(payload.actionRequired).toEqual([]);
    expect(payload.summary).toEqual({ productionFiles: 0, areas: [], actionable: 0, otherChanges: 0 });

    const text = run([range.to, range.to, '--strict', '--android-root', range.dir]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('Nothing to do.');
  });

  it('参数错 → exit 1 并打用法（不是 2）', () => {
    const range = mixed();
    const missing = run([range.from, '--android-root', range.dir]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('Usage: node scripts/parityScope.mjs');

    const unknown = run([range.from, range.to, '--nope', '--android-root', range.dir]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('Unknown option --nope');

    const badRef = run(['no-such-ref-xyz', range.to, '--android-root', range.dir]);
    expect(badRef.code).toBe(1);
    expect(badRef.stderr).toContain('Cannot resolve Android ref');
  });

  it('Android 检出不存在 → exit 1（不是静默 0）', () => {
    const range = mixed();
    const result = run([range.from, range.to, '--android-root', path.join(TMP_ROOT, 'no-checkout')]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android checkout not found');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 逐条判据的边界（删除 / .java / 未映射）
   ══════════════════════════════════════════════════════════════════════════════ */

suite('判据边界：D 恒不 actionable、.java 恒 [java]、未映射恒含 unmapped', () => {
  it('删除项 criteria === [] 且 actionable === false（只提示、不判失败）', () => {
    const deleted = flatFiles(scopeJson(mixed())).filter((file) => file.status === 'D');
    expect(deleted.length, '合成区间里应当有一个删除项').toBe(1);
    for (const file of deleted) {
      expect({ rel: file.kotlinRel, criteria: file.criteria }).toEqual({
        rel: file.kotlinRel,
        criteria: [],
      });
      expect(file.actionable).toBe(false);
      // 但仍然要有提示（「确认 iOS owner 是否跟着删」），否则删除会被静默略过。
      expect(file.reasons.join('\n')).toContain('deleted in Android');
    }
    // 删除项不进 actionRequired
    expect(scopeJson(mixed()).actionRequired.some((entry) => entry.status === 'D')).toBe(false);
  });

  it('`.java` 恒为 [java]（账本只索引 .kt），next 说明要手工登记', () => {
    const java = flatFiles(scopeJson(mixed())).filter((file) => file.kotlinRel.endsWith('.java'));
    expect(java.length).toBe(1);
    for (const file of java) {
      expect(file.criteria).toEqual(['java']);
      expect(file.actionable).toBe(true);
      expect(file.mapped).toBe(false);
    }
    const entry = scopeJson(mixed()).actionRequired.find((file) => file.kotlinRel.endsWith('.java'));
    expect(entry?.next.join(' ')).toContain('Java is outside the ledger');
  });

  it('账本里没有的 .kt：criteria 含 unmapped，next 指向 FILE_MAP', () => {
    const payload = scopeJson(mixed());
    const unmapped = payload.actionRequired.filter((file) => file.criteria.includes('unmapped'));
    expect(unmapped.length, '合成区间里应当有未登记的 .kt').toBe(1);
    for (const file of unmapped) {
      expect(file.mapped).toBe(false);
      expect(file.next.join(' ')).toContain('FILE_MAP');
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ `Nothing to do.` 不许在「还有 other changes」时出现
   ══════════════════════════════════════════════════════════════════════════════ */

suite('收尾行：只动非生产文件的区间不是「没事可做」', () => {
  it('区间只改 app/build.gradle.kts：不打印 Nothing to do.，并点名那个文件', () => {
    const range = buildOnly();
    const result = run([range.from, range.to, '--android-root', range.dir]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('No Android production (Kotlin/Java under app/src/main/java) changes');
    // 这就是回归：旧实现在 files.length === 0 时无条件打印 `Nothing to do.`，
    // 而正上方还列着 1 条 OTHER CHANGES —— 版本号恰恰是最该跟进的改动。
    expect(result.stdout).not.toContain('Nothing to do.');
    expect(result.stdout).toContain('app/build.gradle.kts');
    expect(result.stdout).toContain('other change(s) need a manual look');
  });

  it('--json 里 productionFiles = 0 但 otherChanges > 0，且 kind 归到 build', () => {
    const payload = scopeJson(buildOnly());
    expect(payload.summary.productionFiles).toBe(0);
    expect(payload.summary.otherChanges).toBeGreaterThan(0);
    expect(payload.summary.actionable).toBe(0);
    expect(payload.otherChanges.some((change) => change.kind === 'build')).toBe(true);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 真实 Android 检出存在时的补充断言（CI 上没有就跳过）
   ══════════════════════════════════════════════════════════════════════════════ */

const ANDROID_ROOT = path.resolve(ROOT, '..', 'novel-reader');
const resolves = (ref: string): boolean =>
  fs.existsSync(ANDROID_ROOT) &&
  spawnSync('git', ['-C', ANDROID_ROOT, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
    encoding: 'utf8',
  }).status === 0;

const PIN_COMMIT = (
  JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'reference', 'android', 'manifest.json'), 'utf8')) as {
    androidCommit: string;
  }
).androidCommit;

const HAS_RANGE = resolves('v1.6.8') && resolves(PIN_COMMIT);

describe.skipIf(!HAS_RANGE)('真实区间 v1.6.8..pin：判据在真实账本上同样成立', () => {
  const realJson = (): Payload =>
    JSON.parse(run(['v1.6.8', PIN_COMMIT, '--json']).stdout) as Payload;

  it('每条的 criteria 非空、在封闭集合里，且与对应事实一致', () => {
    const payload = realJson();
    expect(payload.actionRequired.length).toBeGreaterThan(0);
    for (const file of payload.actionRequired) {
      expect(file.criteria.length).toBeGreaterThan(0);
      for (const criterion of file.criteria) expect(CRITERIA.has(criterion)).toBe(true);
      if (file.criteria.includes('gap')) expect(file.gaps.length).toBeGreaterThan(0);
      if (file.criteria.includes('no-test')) expect(file.tests.length).toBe(0);
      if (file.criteria.includes('unmapped')) expect(file.mapped).toBe(false);
      if (file.criteria.includes('java')) expect(file.kotlinRel.endsWith('.java')).toBe(true);
      if (file.criteria.includes('owner-missing')) expect(file.iosOwners.length).toBe(0);
    }
  });

  it('`discovered-weak` 与 `unwired` 只提示：判据为空时它们不许把文件顶进 ACTION REQUIRED', () => {
    for (const file of flatFiles(realJson())) {
      const hintsOnly =
        file.criteria.length === 0 &&
        (file.testSource === 'discovered-weak' || file.iosOwnersWithoutImporter.length > 0);
      if (hintsOnly) expect(file.actionable, `${file.kotlinRel} 只有提示却进了 ACTION REQUIRED`).toBe(false);
    }
  });

  it('--strict 退出 2，且与 actionRequired 非空严格同源', () => {
    const expected = realJson().actionRequired.length > 0 ? 2 : 0;
    expect(run(['v1.6.8', PIN_COMMIT, '--strict']).code).toBe(expected);
  });
});
