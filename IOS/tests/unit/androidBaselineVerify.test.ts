// @vitest-environment node
/**
 * androidBaselineVerify.test.ts —— `scripts/android-baseline.mjs verify` 的契约，机器可校验。
 *
 * 这里断言的四件事，就是「三端更新的成本可机器校验」的全部含义：
 *   ① pin 完整：`tests/reference/android/manifest.json` 里的 40 位提交、versionName、versionCode、
 *      参考文件数（`files[]` 长度 = `fileCount` = 磁盘上 pattern 命中数）；
 *   ② `verify` 对**真树** exit 0，且打印 `Android 1.6.13 48df76026a · verified 515 reference files`；
 *   ③ `verify` 先把 CRLF 归一化成 LF 再算 sha256 —— 用一对合成快照证明：磁盘上是 CRLF、清单按 LF
 *      记录 → 通过；清单按原始 CRLF 记录 → 失败。所以「通过」不是因为不比对哈希；
 *   ④ **`verify` 只比对「快照 ↔ manifest」，不检查 Android 工作区干净度** —— 这是显式契约，
 *      两条独立的机器证据：
 *        · `CIALLO_ANDROID_ROOT` 指到不存在的目录，`verify` 依旧 exit 0；
 *        · `CIALLO_ANDROID_ROOT` 指到一个**脏工作区**（有未提交改动）的假仓库，`verify` 依旧 exit 0。
 *      换句话说：Android 树 dirty / 未提交 / 未 push，`verify` 一律看不见 —— 快照才是权威。
 *      「树是否干净」是 `refresh` 之前的人工前置条件，不在本脚本的判据里。
 *
 * 合成负例一律写进 `IOS/.tmp/androidBaseline/**`（`.tmp/` 已在 .gitignore 里），
 * **绝不**写 `tests/reference/android/**`：那是只读权威快照。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'android-baseline.mjs');
const SNAPSHOT_DIR = path.join(ROOT, 'tests', 'reference', 'android');
const MANIFEST_PATH = path.join(SNAPSHOT_DIR, 'manifest.json');
const TMP_ROOT = path.join(ROOT, '.tmp', 'androidBaseline');
const ANDROID_ROOT = path.resolve(ROOT, '..', 'novel-reader');

/** pin 的期望值写死在测试里：改了参考版本就必须同步改这三个常量，改不动就是没换 pin。 */
const PIN_COMMIT = '48df76026a211507b390509cd16637daa89f7714';
const PIN_VERSION = '1.6.13';
const PIN_VERSION_CODE = 275;
const PIN_FILE_COUNT = 515;
const VERIFIED_LINE = `Android ${PIN_VERSION} ${PIN_COMMIT.slice(0, 10)} · verified ${String(PIN_FILE_COUNT)} reference files`;

/** 与 `scripts/android-baseline.mjs` 的 `snapshotPath` 同义，这里独立重写一遍当交叉核对。 */
const SNAPSHOT_PATH =
  /^(?:app\/src\/main\/java\/(?:[\w$-]+\/)*[\w$-]+\.(?:kt|java)|app\/schemas\/[\w.]+\/\d+\.json)$/u;

interface ManifestFile {
  path: string;
  sha256: string;
}

interface Manifest {
  purpose?: string;
  androidCommit: string;
  androidVersion: string;
  androidVersionCode?: number;
  fileCount?: number;
  files: ManifestFile[];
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
  });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

const hashNormalized = (text: string): string =>
  createHash('sha256').update(text.replace(/\r\n/gu, '\n')).digest('hex');
const hashRaw = (text: string): string => createHash('sha256').update(text).digest('hex');

function readManifest(file: string): Manifest {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;
}

/** 磁盘上 manifest 收录的那类快照文件（独立于脚本重新数一遍）。 */
function snapshotFilesOnDisk(directory: string = SNAPSHOT_DIR): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const relative = path.relative(SNAPSHOT_DIR, full).split(path.sep).join('/');
      if (SNAPSHOT_PATH.test(relative)) found.push(relative);
    }
  };
  walk(directory);
  return found.sort();
}

function gitAvailable(): boolean {
  return spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
}

/** 本机是否真有 Android 检出且 pin 提交在里面（CI 上没有：那时快照才是权威）。 */
function androidCheckoutHasPin(): boolean {
  if (!fs.existsSync(ANDROID_ROOT)) return false;
  const probe = spawnSync(
    'git',
    ['-C', ANDROID_ROOT, 'rev-parse', '--verify', '--end-of-options', `${PIN_COMMIT}^{commit}`],
    { encoding: 'utf8' },
  );
  return probe.status === 0;
}

interface FixtureFile {
  path: string;
  text: string;
  /** 磁盘上写成 CRLF（正文来自 Android 树时是常态：当前 515 份里 469 份含 CRLF，其中 458 份全篇、11 份混行）。 */
  crlf?: boolean;
  /** 清单里按哪种文本登记 sha256：`lf` = 归一化后（正确做法），`crlf` = 归一化前（应当失败）。 */
  hashOver?: 'lf' | 'crlf';
}

interface Fixture {
  snapshotDir: string;
  manifestPath: string;
}

/**
 * 造一份**合成**快照 + 清单，写进 `IOS/.tmp/androidBaseline/<name>/`。
 * 默认 `CIALLO_ANDROID_ROOT` 指到不存在的目录，让 pin 交叉核对跳过 —— 这样负例只关于
 * 「快照 ↔ manifest」，不受本机有没有 Android 检出影响。
 */
function makeFixture(
  name: string,
  files: FixtureFile[],
  mutate?: (manifest: Manifest) => Manifest,
): Fixture {
  const dir = path.join(TMP_ROOT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  const snapshotDir = path.join(dir, 'snapshot');
  fs.mkdirSync(snapshotDir, { recursive: true });
  const manifest: Manifest = {
    purpose: 'androidBaseline synthetic fixture (never tests/reference)',
    androidCommit: PIN_COMMIT,
    androidVersion: PIN_VERSION,
    androidVersionCode: PIN_VERSION_CODE,
    fileCount: files.length,
    files: [],
  };
  for (const file of files) {
    const target = path.join(snapshotDir, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const onDisk = file.crlf === true ? file.text.replace(/\n/gu, '\r\n') : file.text;
    fs.writeFileSync(target, onDisk);
    manifest.files.push({
      path: file.path,
      sha256: file.hashOver === 'crlf' ? hashRaw(onDisk) : hashNormalized(file.text),
    });
  }
  const final = mutate === undefined ? manifest : mutate(manifest);
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(final, null, 2)}\n`);
  return { snapshotDir, manifestPath };
}

function runFixture(fixture: Fixture, env: Record<string, string> = {}): RunResult {
  return run(['verify'], {
    CIALLO_ANDROID_SNAPSHOT: fixture.snapshotDir,
    CIALLO_ANDROID_MANIFEST: fixture.manifestPath,
    CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'no-android-checkout'),
    ...env,
  });
}

/** 造一个真实但**不含 pin 提交**的临时 Git 仓库；只改 `.tmp/`，不碰 Android 工作区。 */
function makeTempRepo(name: string): string {
  const repo = path.join(TMP_ROOT, name);
  fs.rmSync(repo, { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'README.md'), 'androidBaseline fixture\n');
  const git = (args: string[]): boolean =>
    spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).status === 0;
  expect(git(['init', '-q'])).toBe(true);
  git(['config', 'user.email', 'fixture@example.invalid']);
  git(['config', 'user.name', 'androidBaseline fixture']);
  expect(git(['add', '-A'])).toBe(true);
  expect(git(['commit', '-q', '-m', 'fixture'])).toBe(true);
  return repo;
}

const CLEAN_TEXT = 'package com.example.data\n\nclass Book(val id: Long)\n';
const SCHEMA_TEXT = '{\n  "version": 15\n}\n';

beforeAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ① pin 本身：提交 / versionName / versionCode / 参考文件数
   ══════════════════════════════════════════════════════════════════════════════ */

describe('pin: manifest 里记的东西与磁盘、与测试里的期望值一致', () => {
  const manifest = readManifest(MANIFEST_PATH);

  it('提交是全 40 位小写 SHA，且就是钉住的那一个', () => {
    expect(manifest.androidCommit).toMatch(/^[a-f0-9]{40}$/u);
    expect(manifest.androidCommit).toBe(PIN_COMMIT);
  });

  it('versionName 是 1.6.13', () => {
    expect(manifest.androidVersion).toBe(PIN_VERSION);
  });

  it('versionCode 已钉（forward-compatible：真实清单若还没写，这一步会把它顶出来）', () => {
    // 旧版清单只有 purpose/androidCommit/androidVersion/files；refresh 现在会写
    // androidVersionCode 和 fileCount，当前真实清单两者都已有（275 / 515），
    // 所以这里断言「要么等于 pin 的 275，要么明确缺省」——缺省时必须由 verify 打出 note。
    if (manifest.androidVersionCode === undefined) {
      const result = run(['verify']);
      expect(result.code).toBe(0);
      expect(result.stderr).toContain('androidVersionCode');
      return;
    }
    expect(manifest.androidVersionCode).toBe(PIN_VERSION_CODE);
  });

  it('参考文件数：files[] 长度 = 515 = 磁盘上 pattern 命中数', () => {
    expect(manifest.files.length).toBe(PIN_FILE_COUNT);
    expect(snapshotFilesOnDisk()).toHaveLength(PIN_FILE_COUNT);
    if (manifest.fileCount !== undefined) expect(manifest.fileCount).toBe(manifest.files.length);
  });

  it('每条都带 64 位 sha256，且没有重复路径', () => {
    for (const file of manifest.files) expect(file.sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(new Set(manifest.files.map((file) => file.path)).size).toBe(manifest.files.length);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 对真树跑 verify
   ══════════════════════════════════════════════════════════════════════════════ */

describe('verify 对真树：exit 0 + 报出钉住的提交', () => {
  it('stdout 恰好是 docs 里引用的那一行', () => {
    const result = run(['verify']);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(VERIFIED_LINE);
  });

  it('不存在的 --命令 仍然报用法并 exit 1（不是静默成功）', () => {
    const result = run(['verify', 'HEAD', 'extra']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Usage: node scripts/android-baseline.mjs');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ CRLF → LF 归一化：真在算，不是跳过
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CRLF 归一化：磁盘 CRLF + 清单按 LF 记 = 通过', () => {
  it('两个文件都是 CRLF 正文，仍然 exit 0', () => {
    const fixture = makeFixture('crlf-ok', [
      { path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT, crlf: true },
      { path: 'app/schemas/com.example.data.AppDatabase/15.json', text: SCHEMA_TEXT, crlf: true },
    ]);
    const result = runFixture(fixture);
    expect(result.stderr).not.toContain('differs');
    expect(result.code).toBe(0);
    // 合成快照只有 2 个文件，所以报数也跟着是 2 —— 说明它数的是清单里被验证过的条目。
    expect(result.stdout.trim()).toBe(
      `Android ${PIN_VERSION} ${PIN_COMMIT.slice(0, 10)} · verified 2 reference files`,
    );
  });

  it('对照：同一份 CRLF 正文若按原始字节记 sha256，就会失败 —— 证明上面不是「不比对」', () => {
    const fixture = makeFixture('crlf-raw-hash', [
      { path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT, crlf: true, hashOver: 'crlf' },
    ]);
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android snapshot differs from its manifest');
    expect(result.stderr).toContain('app/src/main/java/com/example/data/Book.kt');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ verify 的边界：只比快照 ↔ manifest，不看工作区干净度
   ══════════════════════════════════════════════════════════════════════════════ */

describe('verify 不检查 Android 工作区干净度（显式契约，两条独立证据）', () => {
  it('CIALLO_ANDROID_ROOT 指到不存在的目录：仍然 exit 0，并说明跳过了 pin 交叉核对', () => {
    const result = run(['verify'], {
      CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'definitely-not-a-checkout'),
    });
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(VERIFIED_LINE);
    expect(result.stderr).toContain('pin cross-check skipped');
  });

  it('CIALLO_ANDROID_ROOT 指到脏工作区（有未提交改动）：仍然 exit 0', () => {
    if (!gitAvailable()) return; // 没有 git 的机器不判红；下面的断言在 CI 镜像里也不成立
    const repo = path.join(TMP_ROOT, 'dirty-worktree');
    fs.rmSync(repo, { recursive: true, force: true });
    fs.mkdirSync(path.join(repo, 'app', 'src', 'main', 'java', 'com', 'example', 'data'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(repo, 'app', 'build.gradle.kts'), 'versionName = "0.0.1"\n');
    const tracked = path.join(repo, 'app', 'src', 'main', 'java', 'com', 'example', 'data', 'Book.kt');
    fs.writeFileSync(tracked, 'package com.example.data\n\n// 与快照完全不同的内容\n');

    const git = (args: string[]): boolean =>
      spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).status === 0;
    expect(git(['init', '-q'])).toBe(true);
    git(['config', 'user.email', 'fixture@example.invalid']);
    git(['config', 'user.name', 'androidBaseline fixture']);
    expect(git(['add', '-A'])).toBe(true);
    expect(git(['commit', '-q', '-m', 'fixture'])).toBe(true);

    // 故意弄脏：改一个已跟踪文件 + 留一个未跟踪文件。
    fs.writeFileSync(tracked, 'package com.example.data\n\n// dirty worktree\n');
    fs.writeFileSync(path.join(repo, 'untracked.txt'), 'dirty\n');
    const status = spawnSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' });
    expect(status.stdout.trim().length).toBeGreaterThan(0); // 确实是脏的

    const result = run(['verify'], { CIALLO_ANDROID_ROOT: repo });
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(VERIFIED_LINE);
  });

  it('有 Android 检出但 pin 提交不在本地：仍然 exit 0，并明确说明跳过了 pin 交叉核对', () => {
    if (!gitAvailable()) return; // 没有 git 的机器不判红；这条断言本来就依赖真实 Git 行为
    const repo = makeTempRepo('checkout-without-pin');
    const fixture = makeFixture('pin-absent', [
      { path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT },
    ]);
    const result = runFixture(fixture, { CIALLO_ANDROID_ROOT: repo });
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(
      `Android ${PIN_VERSION} ${PIN_COMMIT.slice(0, 10)} · verified 1 reference files`,
    );
    expect(result.stderr).toContain('pin cross-check skipped');
    expect(result.stderr).not.toContain('pin cross-check failed');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④b Git 故障 ≠ 没有检出：环境错误必须红，不能吞成 false green
   ══════════════════════════════════════════════════════════════════════════════ */

describe('Git 故障必须显式失败，而不是伪装成「没有 Android 检出」', () => {
  it('配置路径存在但 .git 不可用（不是可用仓库）→ exit 1，点名路径与底层原因', () => {
    const configured = path.join(TMP_ROOT, 'broken-git-checkout');
    fs.rmSync(configured, { recursive: true, force: true });
    fs.mkdirSync(configured, { recursive: true });
    // 不能只建空目录：`.tmp/` 位于 IOS 仓库内，Git 会向上发现父仓库。
    // 放一个指向不存在 gitdir 的 `.git`，让“配置的这个检出”本身不可用，而不是发现父仓库。
    fs.writeFileSync(path.join(configured, '.git'), `gitdir: ${path.join(TMP_ROOT, 'missing-git-dir')}\n`);
    const fixture = makeFixture('not-a-repo', [
      { path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT },
    ]);
    const result = runFixture(fixture, { CIALLO_ANDROID_ROOT: configured });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android pin cross-check failed');
    expect(result.stderr).toContain(configured);
    expect(result.stderr).not.toContain('pin cross-check skipped');
  });

  it('Git 起不来（spawn EPERM/EACCES）→ exit 1，点名路径与底层原因，不伪装成跳过', () => {
    const configured = path.join(TMP_ROOT, 'configured-checkout-with-broken-git');
    fs.rmSync(configured, { recursive: true, force: true });
    fs.mkdirSync(configured, { recursive: true });
    const bin = path.join(TMP_ROOT, 'broken-git-bin');
    fs.rmSync(bin, { recursive: true, force: true });
    fs.mkdirSync(bin, { recursive: true });
    if (process.platform === 'win32') {
      // .cmd 不能由 spawnSync(..., shell:false) 直接启动 → 正好复现 EPERM；不需要真实平台沙箱。
      fs.writeFileSync(path.join(bin, 'git.cmd'), '@echo off\r\nexit /b 128\r\n');
    } else {
      // 无执行位 → EACCES，与 EPERM 同属「Git 根本没起来」。
      const fake = path.join(bin, 'git');
      fs.writeFileSync(fake, '#!/bin/sh\nexit 128\n');
      fs.chmodSync(fake, 0o644);
    }
    const fixture = makeFixture('spawn-failure', [
      { path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT },
    ]);
    const result = runFixture(fixture, {
      CIALLO_ANDROID_ROOT: configured,
      // 只留假 git 目录：确保不会在 PATH 后面又找到真的 git。
      PATH: bin,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android pin cross-check failed');
    expect(result.stderr).toContain(configured);
    expect(result.stderr).toMatch(/EPERM|EACCES|EISDIR|could not start|failed with exit code/iu);
    expect(result.stderr).not.toContain('pin cross-check skipped');
    expect(result.stdout.trim()).toBe('');
  });

  it('pin 提交存在但 app/build.gradle.kts 读不出 → exit 1（不是「提交不在」的跳过）', () => {
    if (!gitAvailable()) return;
    const repo = makeTempRepo('checkout-without-gradle');
    const head = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    expect(head).toMatch(/^[a-f0-9]{40}$/u);
    const fixture = makeFixture(
      'pin-commit-without-gradle',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, androidCommit: head }),
    );
    const result = runFixture(fixture, { CIALLO_ANDROID_ROOT: repo });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android pin cross-check failed');
    expect(result.stderr).toContain(head.slice(0, 10));
    expect(result.stderr).not.toContain('pin cross-check skipped');
    expect(result.stdout.trim()).toBe('');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 合成负例：清单被改坏时 verify 必须失败（写 .tmp/，不碰 tests/reference）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('合成负例：坏清单必须被 verify 抓住', () => {
  it('sha256 改一位 → exit 1，并点名那个文件', () => {
    const fixture = makeFixture(
      'bad-sha',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => {
        const first = manifest.files[0];
        if (first === undefined) throw new Error('fixture invariant: one file');
        const flipped = `${first.sha256.slice(0, 63)}${first.sha256.endsWith('0') ? '1' : '0'}`;
        return { ...manifest, files: [{ ...first, sha256: flipped }] };
      },
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android snapshot differs from its manifest');
    expect(result.stderr).toContain('app/src/main/java/com/example/data/Book.kt');
  });

  it('快照里少一个文件 → exit 1', () => {
    const fixture = makeFixture(
      'missing-file',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({
        ...manifest,
        files: [
          ...manifest.files,
          { path: 'app/src/main/java/com/example/data/Gone.kt', sha256: hashNormalized(CLEAN_TEXT) },
        ],
        fileCount: 2,
      }),
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('app/src/main/java/com/example/data/Gone.kt');
  });

  it('快照里有清单没登记的多余文件 → exit 1（不做「静默跳过」）', () => {
    const fixture = makeFixture('unlisted-extra', [
      { path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT },
    ]);
    fs.writeFileSync(
      path.join(fixture.snapshotDir, 'app', 'src', 'main', 'java', 'com', 'example', 'data', 'Extra.kt'),
      'package com.example.data\n\nclass Extra\n',
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('does not list');
    expect(result.stderr).toContain('Extra.kt');
  });

  it('提交不是 40 位小写 SHA → exit 1（形状错在比对之前就报）', () => {
    const fixture = makeFixture(
      'bad-commit',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, androidCommit: 'A9C3BAA4' }),
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('40-char lowercase commit SHA');
  });

  it('fileCount 与 files[] 长度对不上 → exit 1', () => {
    const fixture = makeFixture(
      'bad-count',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, fileCount: 99 }),
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('fileCount is 99 but files[] holds 1 entries');
  });

  it('versionName 不成形 → exit 1', () => {
    const fixture = makeFixture(
      'bad-version',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, androidVersion: 'v1.6.9' }),
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('androidVersion must look like 1.6.9');
  });

  it('路径跳出快照目录 → exit 1（不读快照外的任何东西）', () => {
    const fixture = makeFixture(
      'path-escape',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, files: [{ path: '../../../package.json', sha256: hashNormalized('{}') }] }),
    );
    const result = runFixture(fixture);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Invalid snapshot path');
  });

  it('versionCode 与 pin 提交里的 build.gradle.kts 不一致 → exit 1（本机有 Android 检出时才判）', () => {
    if (!androidCheckoutHasPin()) return;
    const fixture = makeFixture(
      'bad-version-code',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, androidVersionCode: 999 }),
    );
    const result = runFixture(fixture, { CIALLO_ANDROID_ROOT: ANDROID_ROOT });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('versionCode 999');
    expect(result.stderr).toContain('says 275');
  });

  it('versionName 与 pin 提交里的 build.gradle.kts 不一致 → exit 1', () => {
    if (!androidCheckoutHasPin()) return;
    const fixture = makeFixture(
      'bad-version-name',
      [{ path: 'app/src/main/java/com/example/data/Book.kt', text: CLEAN_TEXT }],
      (manifest) => ({ ...manifest, androidVersion: '9.9.9' }),
    );
    const result = runFixture(fixture, { CIALLO_ANDROID_ROOT: ANDROID_ROOT });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Android pin mismatch');
    expect(result.stderr).toContain('9.9.9');
  });
});
