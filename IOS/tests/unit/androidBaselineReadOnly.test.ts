// @vitest-environment node
/**
 * androidBaselineReadOnly.test.ts —— `node scripts/android-baseline.mjs check` 里**新增**的两组
 * 不变量，以及「pin 真的钉在测试实际读的那棵树/那份 schema 上」。
 *
 * 背景：这四条此前只有散文守着，删掉实现、或把实现改坏，都不会红：
 *   ① 「`verify` / `check` 只读」—— 没有任何东西阻止在 `verify()` 里加一句写盘；
 *   ② 「不联网」—— 也没有任何东西阻止 import 一个 http 客户端；
 *   ③ 「`check` 是纯静态 + 纯磁盘检查，不跑 git」—— 只写在测试的注释里；
 *   ④ 「schema 也钉住了」—— 旧检查只要求「清单里至少有一份 schema」，于是把 `15.json` 的内容
 *      换成 `14.json`、或把 `database.version` 改成 99，都能一路全绿。
 * `scripts/android-baseline.mjs` 的 `check` 现在把它们变成 ⑤ / ⑥ 两组源码级 + 语义级断言；
 * 本文件从外部再钉一遍，**包括变异体**：把源码改坏，`check` 必须点名对应的那条规则。
 *
 * 另外两条「pin 是否真的生效」的证据：
 *   · 清单里 515 条 sha256 都能对 `tests/helpers/androidReference()` 读到的**同一份**文本复算出来 ——
 *     也就是测试读的权威就是 pin 的那一份（helper 没有偷偷回落到同级检出）；
 *   · `docs/**` 里**现行**的那一行 `Android <version> <sha10> · verified <n> reference files` 必须与
 *     `verify` 今天真的打印的一字不差 —— 文档引用不是散文，是可以对拍的字符串。历史轮次留下的旧行
 *     （旧 pin / 旧交接书）**不**改写，只对现行声明对拍，见 ③。
 *
 * 合成负例一律写 `IOS/.tmp/androidBaselineReadOnly/**`，**绝不**改 `tests/reference/android/**`。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'android-baseline.mjs');
const SNAPSHOT_DIR = path.join(ROOT, 'tests', 'reference', 'android');
const MANIFEST_PATH = path.join(SNAPSHOT_DIR, 'manifest.json');
const TMP_ROOT = path.join(ROOT, '.tmp', 'androidBaselineReadOnly');
const DOCS_DIR = path.join(ROOT, 'docs');

/** 快照里**参与哈希**的那类路径（与脚本的 `snapshotPath` 同义，这里独立重写一遍当交叉核对）。 */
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

const scriptSource = (): string => fs.readFileSync(SCRIPT, 'utf8');
const readManifest = (file: string = MANIFEST_PATH): Manifest =>
  JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;

/** CRLF → LF 之后才算 sha256：这是 `normalizeEol()` 的契约，这里独立实现一遍。 */
const hashNormalized = (text: string): string =>
  createHash('sha256').update(text.replace(/\r\n/gu, '\n')).digest('hex');

function run(args: string[], env: Record<string, string> = {}): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** 快照根下的**所有**文件（含不参与哈希的豁免项），供克隆用。 */
function allSnapshotFiles(directory: string = SNAPSHOT_DIR): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(path.relative(directory, full).split(path.sep).join('/'));
    }
  };
  walk(directory);
  return found.sort();
}

/**
 * 把真实快照**复制**到 `.tmp` 下再造违规（`check` 要求文件集合完全对得上，所以只能整棵克隆）。
 * 绝不原地改 `tests/reference/android`：那是只读权威。
 */
function cloneSnapshot(name: string): { snapshotDir: string; manifestPath: string } {
  const target = path.join(TMP_ROOT, name);
  fs.rmSync(target, { recursive: true, force: true });
  const snapshotDir = path.join(target, 'snapshot');
  fs.mkdirSync(snapshotDir, { recursive: true });
  for (const relative of allSnapshotFiles()) {
    const destination = path.join(snapshotDir, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(SNAPSHOT_DIR, relative), destination);
  }
  const manifestPath = path.join(target, 'manifest.json');
  fs.copyFileSync(MANIFEST_PATH, manifestPath);
  return { snapshotDir, manifestPath };
}

beforeAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ① 真树：新增的两组不变量在真实快照上成立
   ══════════════════════════════════════════════════════════════════════════════ */

describe('check ⑤⑥ 在真树上成立（只读/离线、schema pin 形状）', () => {
  it('exit 0，且报数仍然是「清单条数 + 12 条声明豁免」', () => {
    const manifest = readManifest();
    const result = run(['check']);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(
      `Android baseline invariants hold: ${String(manifest.files.length)} hashed files (+12 declared exemptions), ` +
        'verify boundary sealed, normalizeEol single-entry.',
    );
  });

  it('真树上不出现 ⑤⑥ 的任何一条告警（否则说明规则在乱叫）', () => {
    const { stderr } = run(['check']);
    expect(stderr).not.toMatch(/在 refresh\(\) 之外/u);
    expect(stderr).not.toMatch(/网络入口/u);
    expect(stderr).not.toMatch(/起了子进程/u);
    expect(stderr).not.toMatch(/identityHash/u);
  });

  it('`check` 不打开 Android 仓库：CIALLO_ANDROID_ROOT 指到不存在的目录也 exit 0（⑤ 的结构性后果）', () => {
    const result = run(['check'], {
      CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'definitely-not-a-checkout'),
    });
    expect(result.code, result.stderr).toBe(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② pin 真的钉在测试读的那份文本上（Kotlin 经 androidReference()）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('清单里的每一条 sha256 都能用 androidReference() 读到的文本复算出来', () => {
  const manifest = readManifest();

  it('515 条逐条复算：sha256(normalizeEol(read(androidReference(path)))) === 清单值', () => {
    const bad: string[] = [];
    for (const { path: relative, sha256 } of manifest.files) {
      const file = androidReference(relative);
      if (!fs.existsSync(file)) {
        bad.push(`${relative}: androidReference() 找不到文件（${file}）`);
        continue;
      }
      const actual = hashNormalized(fs.readFileSync(file, 'utf8'));
      if (actual !== sha256) bad.push(`${relative}: ${actual} ≠ ${sha256}`);
    }
    expect(bad, bad.slice(0, 5).join('\n')).toEqual([]);
    expect(manifest.files.length).toBe(515);
  });

  it('androidReference() 对清单里的路径必须落在快照里，而不是回落到同级 Android 检出', () => {
    // 这是「测试读的是权威」的关键：helper 的回落分支是给探索性文件用的，权威文本不许走那里。
    for (const relative of [
      'app/src/main/java/com/example/ui/ReaderScreen.kt',
      'app/schemas/com.example.data.AppDatabase/15.json',
    ]) {
      const resolved = androidReference(relative);
      expect(path.relative(SNAPSHOT_DIR, resolved).split(path.sep).join('/')).toBe(relative);
    }
  });

  it('每条 Room schema 的 database.version === 文件名、identityHash 是 32 位 hex 且互不相同', () => {
    const schemas = manifest.files.filter(({ path: relative }) => relative.startsWith('app/schemas/'));
    expect(schemas).toHaveLength(4);
    const hashes = new Map<string, string>();
    for (const { path: relative } of schemas) {
      const stem = relative.slice(relative.lastIndexOf('/') + 1).replace(/\.json$/u, '');
      const parsed = JSON.parse(fs.readFileSync(androidReference(relative), 'utf8')) as {
        database?: { version?: number; identityHash?: string };
      };
      expect(parsed.database?.version, `${relative} 的 database.version`).toBe(Number(stem));
      const identityHash = parsed.database?.identityHash ?? '';
      expect(identityHash, `${relative} 的 identityHash`).toMatch(/^[a-f0-9]{32}$/u);
      expect(hashes.has(identityHash), `${relative} 与 ${String(hashes.get(identityHash))} 撞 hash`).toBe(false);
      hashes.set(identityHash, relative);
    }
  });

  it('快照里的 .kt 数量与清单一致（pin 覆盖的是源码，不只是 schema）', () => {
    const listed = new Set(manifest.files.map(({ path: relative }) => relative));
    const onDisk: string[] = [];
    const walk = (current: string): void => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          const relative = path.relative(SNAPSHOT_DIR, full).split(path.sep).join('/');
          if (SNAPSHOT_PATH.test(relative) && relative.endsWith('.kt')) onDisk.push(relative);
        }
      }
    };
    walk(SNAPSHOT_DIR);
    expect(onDisk.length).toBeGreaterThan(400);
    expect(onDisk.filter((relative) => !listed.has(relative))).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 文档引用的那一行 = verify 今天真的打印的那一行
   ══════════════════════════════════════════════════════════════════════════════ */

describe('docs 里引用的 verify 输出行：现行声明必须与真跑一字不差', () => {
  /**
   * 只对「现行声明」要求等于今天的 `verify`。历史记录（旧轮次、旧交接书、旧 pin 的复跑值）**不改写**：
   * 那会把「当时真的跑出过什么」抹掉。所以这里按文件 / 章节把历史段划出来，现行段仍然逐字对拍。
   *
   *   · `HANDOFF_PROMPT.md` / `NEXT_SESSION_PROMPT.md` / `PARITY_EXCEPTIONS.md` / `PORT_STATUS.md`
   *     整份是某一轮的记录，里面出现的 verify 行是当时的实测值；
   *   · `ANDROID_IOS_UPDATES.md` 的 `## Android 1.6.9 交接记录` 起是历史交接段落，之前才是「当前状态」；
   *   · 其余文件里，同一行带着**非现行**版本号（如 `1.6.11`）的 verify 行算历史实测值。
   */
  const WHOLLY_HISTORICAL = new Set([
    'HANDOFF_PROMPT.md',
    'NEXT_SESSION_PROMPT.md',
    'PARITY_EXCEPTIONS.md',
    'PORT_STATUS.md',
  ]);

  function isHistorical(relative: string, text: string, offset: number, currentVersion: string): boolean {
    const name = path.basename(relative);
    if (WHOLLY_HISTORICAL.has(name)) return true;
    if (name === 'ANDROID_IOS_UPDATES.md') {
      const marker = text.indexOf('## Android 1.6.9 交接记录');
      if (marker >= 0 && offset > marker) return true;
    }
    // 同一行里带着旧 pin（`1.6.11` / `4df54b36`）的，是那一轮的实测记录，不是今天的声明。
    const start = text.lastIndexOf('\n', offset) + 1;
    const end = text.indexOf('\n', offset);
    const line = text.slice(start, end < 0 ? text.length : end);
    const versions = line.match(/\b\d+\.\d+\.\d+\b/gu) ?? [];
    return versions.some((version) => version !== currentVersion);
  }

  function documentedLines(): { file: string; line: string; historical: boolean }[] {
    const found: { file: string; line: string; historical: boolean }[] = [];
    const currentVersion = readManifest().androidVersion;
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!entry.name.endsWith('.md')) continue;
        const text = fs.readFileSync(full, 'utf8');
        const relative = path.relative(ROOT, full).split(path.sep).join('/');
        for (const match of text.matchAll(
          /Android \d+\.\d+\.\d+ [0-9a-f]{10} · verified \d+ reference files/gu,
        )) {
          found.push({
            file: relative,
            line: match[0],
            historical: isHistorical(relative, text, match.index ?? 0, currentVersion),
          });
        }
      }
    };
    walk(DOCS_DIR);
    return found;
  }

  it('现行声明（非历史段）每一处都等于 verify 的真实 stdout；历史上跑出的旧行保留', () => {
    const printed = run(['verify']).stdout.trim();
    expect(printed).toMatch(/^Android \d+\.\d+\.\d+ [0-9a-f]{10} · verified \d+ reference files$/u);

    const documented = documentedLines();
    expect(documented.length, 'docs 里至少要有一处引用（否则这条检查空转）').toBeGreaterThan(3);
    const current = documented.filter(({ historical }) => !historical);
    expect(current.length, '至少要有一处现行声明（全被划进历史段就等于没检查）').toBeGreaterThan(0);
    const stale = current.filter(({ line }) => line !== printed);
    expect(
      stale.map(({ file, line }) => `${file}: ${line}`),
      `这些文档的现行声明与 verify 的实际输出（${printed}）不一致`,
    ).toEqual([]);
  });

  it('真实清单的 pin 与文档里的数字同源：commit 前 10 位、versionName、文件数', () => {
    const manifest = readManifest();
    const printed = run(['verify']).stdout.trim();
    expect(printed).toContain(manifest.androidVersion);
    expect(printed).toContain(manifest.androidCommit.slice(0, 10));
    expect(printed).toContain(`verified ${String(manifest.files.length)} reference files`);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 变异体：把源码改坏，check 必须点名那一条规则
   ══════════════════════════════════════════════════════════════════════════════ */

describe('源码被改坏时 ⑤⑥ 必须报出对应规则（证明它们不是恒真）', () => {
  interface Mutant {
    readonly name: string;
    readonly why: string;
    readonly text: (source: string) => string;
    readonly expect: RegExp;
  }

  const MUTANTS: readonly Mutant[] = [
    {
      name: 'verify-writes',
      why: '在 verify() 里写盘',
      text: (source) =>
        source.replace(
          'function verify() {',
          "function verify() {\n  writeFileSync('touch.txt', 'x');",
        ),
      expect: /在 refresh\(\) 之外出现/u,
    },
    {
      name: 'offline-claim-broken',
      why: '在 commit() 里发一次网络请求',
      text: (source) =>
        source.replace(
          'function commit(ref) {',
          "function commit(ref) {\n  fetch('https://example.invalid/ping');",
        ),
      expect: /网络入口/u,
    },
    {
      name: 'check-shells-out',
      why: '在 check() 里起一个子进程',
      text: (source) =>
        source.replace(
          'function check() {',
          "function check() {\n  spawnSync('git', ['status']);",
        ),
      expect: /起了子进程/u,
    },
    {
      name: 'function-parser-regression',
      why: '把函数体解析改回「按大括号配平」（会被正则里的 { 骗到）',
      text: (source) => {
        const anchor = "  const signature = /^function\\s+([A-Za-z_$][\\w$]*)\\s*\\([^)]*\\)\\s*\\{\\s*$/u;";
        expect(source, 'functionBodies 的锚点变了，同步更新这条变异').toContain(anchor);
        // 一行就能把「行首 } 收尾」的解析废掉：把收尾条件改成永不成立。
        return source.replace(
          "    while (end < lines.length && lines[end] !== '}') end += 1;",
          '    while (end < lines.length) end += 1;',
        );
      },
      expect: /函数体解析失效/u,
    },
  ];

  for (const mutant of MUTANTS) {
    it(`${mutant.name}：${mutant.why} → exit 1 且点名那条规则`, () => {
      const original = scriptSource();
      const mutated = mutant.text(original);
      expect(mutated, `${mutant.name} 没有真正改到源码`).not.toBe(original);

      const dir = path.join(TMP_ROOT, 'mutants');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${mutant.name}.mjs`);
      fs.writeFileSync(file, mutated);

      const result = spawnSync(process.execPath, [file, 'check'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          // 副本的 import.meta.dirname 在 .tmp/ 下：指回真快照，否则失败只是 ENOENT。
          CIALLO_ANDROID_SNAPSHOT: SNAPSHOT_DIR,
          CIALLO_ANDROID_MANIFEST: MANIFEST_PATH,
          CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'no-checkout'),
        },
      });
      const stderr = result.stderr ?? '';
      expect(result.status, `变异体没有被 check 抓到：${stderr}`).toBe(1);
      expect(stderr).not.toMatch(/ENOENT|no such file/iu);
      expect(stderr).toMatch(mutant.expect);
    });
  }
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ ⑥ 的负例：语义级 schema 漂移必须被 check 抓住（克隆快照，不动权威）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('schema pin 的形状：内容漂移必须被 check 抓住', () => {
  it('把 15.json 的 database.version 改成 14 → exit 1 并点名那个文件', () => {
    const snapshot = cloneSnapshot('schema-version-drift');
    const target = path.join(snapshot.snapshotDir, 'app/schemas/com.example.data.AppDatabase/15.json');
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as { database: { version: number } };
    parsed.database.version = 14;
    fs.writeFileSync(target, `${JSON.stringify(parsed, null, 2)}\n`);

    const result = run(['check'], {
      CIALLO_ANDROID_SNAPSHOT: snapshot.snapshotDir,
      CIALLO_ANDROID_MANIFEST: snapshot.manifestPath,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('app/schemas/com.example.data.AppDatabase/15.json');
    expect(result.stderr).toMatch(/与文件名 15 不一致/u);
    // 只报「schema」这一条，说明前面的哈希比对没有被牵连（否则就是撞上了别的规则）
    expect(result.stderr).not.toContain('identityHash');
  });

  it('把两个版本的 identityHash 写成一样 → exit 1（Room 每个版本必须换 hash）', () => {
    const snapshot = cloneSnapshot('schema-hash-collision');
    const base = path.join(snapshot.snapshotDir, 'app/schemas/com.example.data.AppDatabase');
    const fourteen = JSON.parse(fs.readFileSync(path.join(base, '14.json'), 'utf8')) as {
      database: { identityHash: string };
    };
    const fifteen = JSON.parse(fs.readFileSync(path.join(base, '15.json'), 'utf8')) as {
      database: { identityHash: string };
    };
    fifteen.database.identityHash = fourteen.database.identityHash;
    fs.writeFileSync(path.join(base, '15.json'), `${JSON.stringify(fifteen, null, 2)}\n`);

    const result = run(['check'], {
      CIALLO_ANDROID_SNAPSHOT: snapshot.snapshotDir,
      CIALLO_ANDROID_MANIFEST: snapshot.manifestPath,
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('identityHash');
    expect(result.stderr).toContain('15.json');
  });
});
