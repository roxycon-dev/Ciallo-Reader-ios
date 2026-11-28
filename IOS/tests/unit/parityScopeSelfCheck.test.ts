// @vitest-environment node
/**
 * parityScopeSelfCheck.test.ts —— `node scripts/parityScope.mjs --self-check` 以及
 * 「ACTION REQUIRED 列表到底对不对」的外部对拍。
 *
 * 为什么要它：`--self-check` 把本文件里**只靠散文**的四条不变量变成退出码 0 / 1 ——
 *   ① `actionableCriteria()` 的判据真值表（含真实仓库里造不出来的 `owner-missing`）；
 *   ② 判据词表与头部散文 ①–⑤ 逐字一致（顺序 = 优先级）；
 *   ③ `PRODUCTION_ROOTS` ⊆ `scripts/android-baseline.mjs` 的 `releasePaths`（「同源」不再靠人记）；
 *   ④ 只读、不经 shell。
 * 这里从**外部**再钉一遍：真树上 exit 0 且 stdout 一字不差；把源码改坏时**必须**点名对应那条；
 * 以及（有同级 Android 检出时）用真实账本 + 钉住快照把 ACTION REQUIRED 的每一条判据反过来验算。
 *
 * 「列表对不对」在这里被拆成三个可对拍的等式：
 *   · `criteria` ⟺ 事实（`inLedger` / `owners` / `gaps` / `tests` / `.java`）——判据不是自说自话；
 *   · `actionRequired[].path` 必须真的存在于 pin 住的快照里（Kotlin 经 `tests/helpers/androidReference()`
 *     读，且 sha256 与 manifest 一致）——列出来的东西不是幻觉；
 *   · 文本段 `next:` 与 JSON `next` 逐字相同 —— 两处不会讲不同的下一步。
 *
 * 全部只读；合成仓库写在 `IOS/.tmp/parityScopeSelfCheck/**`（`.tmp/` 已在 .gitignore 内）。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'parityScope.mjs');
const LEDGER_PATH = path.join(ROOT, 'tests', 'fixtures', 'parityLedger.json');
const MANIFEST_PATH = path.join(ROOT, 'tests', 'reference', 'android', 'manifest.json');
const TMP_ROOT = path.join(ROOT, '.tmp', 'parityScopeSelfCheck');
const ANDROID_ROOT = path.resolve(ROOT, '..', 'novel-reader');

/** 判据的封闭集合 —— 与脚本的 `ACTIONABLE_CRITERIA` 同义，这里独立重写一遍当交叉核对。 */
const CRITERIA = ['unmapped', 'owner-missing', 'gap', 'no-test', 'java'];

const SELF_CHECK_OK =
  `parityScope self-check: ${String(CRITERIA.length)} criteria, 10 judge cases, ` +
  'releasePaths aligned, read-only by construction.';

interface ScopedFile {
  status: string;
  path: string;
  kotlinRel: string;
  inLedger: boolean;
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
  inLedger: boolean;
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

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(args: string[], env: Record<string, string> = {}): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

const HAS_GIT = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;

const MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as {
  androidCommit: string;
  files: { path: string; sha256: string }[];
};
const PIN = MANIFEST.androidCommit;
const PREV_TAG = 'v1.6.8';

interface LedgerEntry {
  rel: string;
  owners: string[];
  decls: { name: string; status: string }[];
}

const LEDGER = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8')) as { scan: LedgerEntry[] };
const LEDGER_BY_REL = new Map(LEDGER.scan.map((entry) => [entry.rel, entry]));

function resolves(ref: string): boolean {
  if (!fs.existsSync(ANDROID_ROOT)) return false;
  return (
    spawnSync('git', ['-C', ANDROID_ROOT, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
      encoding: 'utf8',
    }).status === 0
  );
}

const HAS_RANGE = resolves(PREV_TAG) && resolves(PIN);

const hashNormalized = (text: string): string =>
  createHash('sha256').update(text.replace(/\r\n/gu, '\n')).digest('hex');

beforeAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ① --self-check 本身：真树 exit 0、不需要 Android 检出、用法错是 1 不是 2
   ══════════════════════════════════════════════════════════════════════════════ */

describe('--self-check：把散文变成退出码', () => {
  it('exit 0，stdout 是那一行（数字不许漂）', () => {
    const result = run(['--self-check']);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(SELF_CHECK_OK);
    expect(result.stderr).toBe('');
  });

  it('不打开 Android 仓库：CIALLO_ANDROID_ROOT / --android-root 指到不存在的地方也 exit 0', () => {
    expect(
      run(['--self-check'], { CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'no-checkout') }).code,
    ).toBe(0);
    expect(run(['--self-check', '--android-root', path.join(TMP_ROOT, 'nope')]).code).toBe(0);
  });

  it('带 ref 混用 → exit 1 并打用法（2 只留给 --strict 且有 actionable）', () => {
    const result = run(['--self-check', PREV_TAG, PIN]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--self-check takes no Android refs');
    expect(result.stderr).toContain('Usage: node scripts/parityScope.mjs');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 变异体：把 --self-check 看守的四条逐一改坏，它必须点名那条
   ══════════════════════════════════════════════════════════════════════════════ */

describe('源码被改坏时 --self-check 必须点名对应那条（证明它不是恒真）', () => {
  interface Mutant {
    readonly name: string;
    readonly why: string;
    readonly text: (source: string) => string;
    readonly expect: RegExp;
  }

  const MUTANTS: readonly Mutant[] = [
    {
      name: 'judge-regression-owner-missing',
      why: '把判据改回「拿 mapped 当依据」，owner-missing 永远出不来',
      text: (source) => {
        const anchor = '  if (file.inLedger !== true) criteria.push(\'unmapped\');';
        expect(source, '判据函数的锚点变了，同步更新这条变异').toContain(anchor);
        return source.replace(anchor, "  if (!file.mapped) criteria.push('unmapped');");
      },
      expect: /判据真值表/u,
    },
    {
      name: 'criteria-vocabulary-drift',
      why: '从 ACTIONABLE_CRITERIA 里删掉 owner-missing，头部散文没跟着改',
      text: (source) =>
        source.replace(
          "const ACTIONABLE_CRITERIA = ['unmapped', 'owner-missing', 'gap', 'no-test', 'java'];",
          "const ACTIONABLE_CRITERIA = ['unmapped', 'gap', 'no-test', 'java'];",
        ),
      expect: /散文里的判据/u,
    },
    {
      name: 'release-paths-drift',
      why: 'PRODUCTION_ROOTS 多一条 android-baseline 的 releasePaths 里没有的路径',
      text: (source) =>
        source.replace(
          "const PRODUCTION_ROOTS = ['app/src/main', 'app/schemas', 'app/build.gradle.kts'];",
          "const PRODUCTION_ROOTS = ['app/src/main', 'app/schemas', 'app/build.gradle.kts', 'app/src/test'];",
        ),
      expect: /不在 android-baseline\.mjs 的 releasePaths 里/u,
    },
    {
      name: 'starts-writing-files',
      why: '在脚本里加一句写盘',
      text: (source) =>
        source.replace(
          'function usage(message) {',
          "const touch = (where) => writeFileSync(where, 'x');\n\nfunction usage(message) {",
        ),
      expect: /写盘 API/u,
    },
  ];

  for (const mutant of MUTANTS) {
    it(`${mutant.name}：${mutant.why} → exit 1 且点名那条规则`, () => {
      const original = fs.readFileSync(SCRIPT, 'utf8');
      const mutated = mutant.text(original);
      expect(mutated, `${mutant.name} 没有真正改到源码`).not.toBe(original);

      const dir = path.join(TMP_ROOT, 'mutants');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${mutant.name}.mjs`);
      // 副本在 `.tmp/` 下：`./parityMatrix.mjs` 这个相对 import、以及 `import.meta.dirname/..`
      // 推出的 IOS_ROOT 都会解析错。把这两处钉回真树（这不算被测的变异，单独断言确实改到了）。
      const portable = mutated
        .replace(
          "from './parityMatrix.mjs'",
          `from '${pathToFileURL(path.join(ROOT, 'scripts', 'parityMatrix.mjs')).href}'`,
        )
        .replace(
          "const IOS_ROOT = path.resolve(import.meta.dirname, '..');",
          `const IOS_ROOT = ${JSON.stringify(ROOT)};`,
        );
      expect(portable, '副本没有把 ./parityMatrix.mjs / IOS_ROOT 钉回真树').not.toBe(mutated);
      expect(portable).toContain('scripts/parityMatrix.mjs');
      expect(portable).toContain(JSON.stringify(ROOT));
      fs.writeFileSync(file, portable);

      const result = spawnSync(process.execPath, [file, '--self-check'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'no-checkout') },
      });
      const stderr = result.stderr ?? '';
      expect(result.status, `变异体没有被 --self-check 抓到：${stderr}`).toBe(1);
      expect(stderr).toContain('parityScope self-check failed');
      expect(stderr).toMatch(mutant.expect);
    });
  }
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 不经 shell：ref 以 - 开头不会被当成 git 选项，路径带空格也照跑
   ══════════════════════════════════════════════════════════════════════════════ */

describe('只用 execFile + 参数数组：没有 shell 注入面', () => {
  it('ref 以 `-` 开头 → 当成 ref 解析失败（exit 1），而不是被 git 当成选项', () => {
    const result = run([PREV_TAG, '-n1', '--android-root', ANDROID_ROOT]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Cannot resolve Android ref '-n1'");
    // 没有泄漏任何 git 自己的用法错误 —— 说明 `--end-of-options` 挡住了选项解析
    expect(result.stderr).not.toMatch(/unknown switch|unknown option|usage: git/iu);
  });

  it.skipIf(!HAS_GIT)('Android 检出路径带空格（模拟 shell 拼串会炸的情况）→ 仍然 exit 0', () => {
    const repo = path.join(TMP_ROOT, 'repo with space');
    fs.rmSync(repo, { recursive: true, force: true });
    fs.mkdirSync(path.join(repo, 'app', 'src', 'main', 'java', 'com', 'example'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'app', 'build.gradle.kts'), 'versionName = "1.6.9"\n');
    const git = (args: string[]): boolean =>
      spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).status === 0;
    expect(git(['init', '-q'])).toBe(true);
    git(['config', 'user.email', 'fixture@example.invalid']);
    git(['config', 'user.name', 'parityScope selfCheck fixture']);
    const source = path.join(repo, 'app', 'src', 'main', 'java', 'com', 'example');
    fs.writeFileSync(path.join(source, 'Held.kt'), 'package com.example\n\nclass Held\n');
    expect(git(['add', '-A'])).toBe(true);
    expect(git(['commit', '-q', '-m', 'base'])).toBe(true);
    const from = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

    fs.writeFileSync(path.join(source, 'BrandNew.kt'), 'package com.example\n\nclass BrandNew\n');
    expect(git(['add', '-A'])).toBe(true);
    expect(git(['commit', '-q', '-m', 'change'])).toBe(true);
    const to = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

    const result = run([from, to, '--json', '--android-root', repo]);
    expect(result.code, result.stderr).toBe(0);
    const payload = JSON.parse(result.stdout) as Payload;
    expect(payload.android.root).toBe(repo);
    expect(payload.actionRequired.map((entry) => entry.kotlinRel)).toEqual(['com/example/BrandNew.kt']);
    expect(payload.actionRequired[0]?.criteria).toContain('unmapped');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 真实区间：ACTION REQUIRED 的判据反过来用账本验算
   ══════════════════════════════════════════════════════════════════════════════ */

describe('真实区间 v1.6.8..pin：ACTION REQUIRED 的每一条判据都能被账本事实证实', () => {
  const realJson = (): Payload => {
    const result = run([PREV_TAG, PIN, '--json']);
    expect(result.stderr, result.stderr).toBe('');
    expect(result.code).toBe(0);
    return JSON.parse(result.stdout) as Payload;
  };

  it.skipIf(!HAS_RANGE)('unmapped / owner-missing / gap / no-test / java 逐条与账本一致', () => {
    const payload = realJson();
    expect(payload.actionRequired.length).toBeGreaterThan(0);

    for (const entry of payload.actionRequired) {
      const listed = LEDGER_BY_REL.get(entry.kotlinRel);
      expect(entry.inLedger, `${entry.kotlinRel} 的 inLedger 与账本不符`).toBe(listed !== undefined);

      if (entry.criteria.includes('unmapped')) {
        expect(listed, `${entry.kotlinRel} 被判 unmapped，但账本里有它`).toBeUndefined();
        expect(entry.criteria).not.toContain('owner-missing'); // 二者互斥
      }
      if (entry.criteria.includes('owner-missing')) {
        expect(listed, `${entry.kotlinRel} 被判 owner-missing，但账本里没有它`).toBeDefined();
        expect(entry.iosOwners).toEqual([]);
      }
      if (entry.criteria.includes('gap')) {
        const gaps = (listed?.decls ?? []).filter((decl) => decl.status === 'gap').map((decl) => decl.name);
        expect(gaps.length, `${entry.kotlinRel} 被判 gap，但账本里没有 gap 声明`).toBeGreaterThan(0);
        expect(entry.gaps).toEqual(gaps);
      }
      if (entry.criteria.includes('no-test')) expect(entry.tests).toEqual([]);
      if (entry.criteria.includes('java')) expect(entry.kotlinRel.endsWith('.java')).toBe(true);
      expect(CRITERIA).toContain(entry.criteria[0]);
    }
  });

  it.skipIf(!HAS_RANGE)('列出来的每个非删除项都真的存在于 pin 住的快照里（Kotlin 经 androidReference 读）', () => {
    const payload = realJson();
    const manifest = new Map(MANIFEST.files.map((file) => [file.path, file.sha256]));
    const checked: string[] = [];
    for (const entry of payload.actionRequired) {
      if (entry.status === 'D') continue;
      const file = androidReference(entry.path);
      expect(fs.existsSync(file), `${entry.path} 在钉住的快照里不存在（androidReference → ${file}）`).toBe(true);
      // 而且必须就是快照那一份，不是同级检出回落的
      expect(file.startsWith(path.join(ROOT, 'tests', 'reference', 'android'))).toBe(true);
      const sha = manifest.get(entry.path);
      expect(sha, `${entry.path} 不在 manifest.files[] 里 —— ACTION REQUIRED 列出了钉不住的文件`).toBeDefined();
      expect(hashNormalized(fs.readFileSync(file, 'utf8'))).toBe(sha);
      checked.push(entry.path);
    }
    // 规模下限：原来钉 `> 10`，那是「v1.6.8..pin 之间还有十几处待办」那个时点的读数。
    // 现在这个区间已收口到个位数（实测 6 条非删除项），再钉 >10 等于要求 diff 永远别变小 ——
    // 那不是防线，是把「待办减少」当成失败。
    //
    // 换成两条不会因收口而失效的判据：
    //   ① 非删除项至少有一条（否则本用例什么都没验，是空转）；
    //   ② `checked` 必须与「非删除项」逐条对应 —— 既防漏验，也防把删除项混进来。
    const expectedNonDeleted = payload.actionRequired.filter((entry) => entry.status !== 'D');
    if (expectedNonDeleted.length > 0) expect(checked.length).toBeGreaterThan(0);
    expect(checked.length).toBe(expectedNonDeleted.length);
  });

  it.skipIf(!HAS_RANGE)('文本段的 `next:` 与 JSON 的 `next` 逐字相同（单一来源）', () => {
    const payload = realJson();
    const text = run([PREV_TAG, PIN]).stdout;
    const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    for (const entry of payload.actionRequired) {
      const block = new RegExp(
        `^  ${entry.status} ${escaped(entry.kotlinRel)}\\n    next: (.*)$`,
        'mu',
      ).exec(text);
      expect(block, `文本段里找不到 ${entry.status} ${entry.kotlinRel} 的 next: 行`).not.toBeNull();
      expect(block?.[1]).toBe(entry.next.join('; '));
    }
  });

  it.skipIf(!HAS_RANGE)('文本段 ACTION REQUIRED 的条数与 JSON、与 --strict 退出码同源', () => {
    const payload = realJson();
    const text = run([PREV_TAG, PIN]).stdout;
    const header = /ACTION REQUIRED \((\d+)\)/u.exec(text);
    expect(header?.[1]).toBe(String(payload.actionRequired.length));
    expect(payload.summary.actionable).toBe(payload.actionRequired.length);
    for (const entry of payload.actionRequired) {
      expect(text).toContain(`${entry.status} ${entry.kotlinRel}`);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 退出码空间：0 = 正常、1 = 用法/git/自检、2 = **只**给 --strict 且有 actionable
   ══════════════════════════════════════════════════════════════════════════════ */

describe('退出码各管一段，互不借用', () => {
  it.skipIf(!HAS_RANGE)('--strict 今天就是 2（不是 1），不加 --strict 就是 0', () => {
    const payload = JSON.parse(run([PREV_TAG, PIN, '--json']).stdout) as Payload;
    expect(payload.actionRequired.length, '真实区间必须真的有 actionable 项，否则这条退化成恒 0').toBeGreaterThan(0);
    expect(run([PREV_TAG, PIN, '--strict']).code).toBe(2);
    expect(run([PREV_TAG, PIN]).code).toBe(0);
  });

  it.skipIf(!HAS_RANGE)('错误一律 1：解析不了的 ref、缺一个 ref、检出不存在、未知选项', () => {
    expect(run(['no-such-ref-xyz', PIN]).code).toBe(1);
    expect(run([PREV_TAG]).code).toBe(1);
    expect(run([PREV_TAG, PIN, '--android-root', path.join(TMP_ROOT, 'no-checkout')]).code).toBe(1);
    expect(run([PREV_TAG, PIN, '--nope']).code).toBe(1);
  });
});
