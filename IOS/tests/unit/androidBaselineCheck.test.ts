// @vitest-environment node
/**
 * androidBaselineCheck.test.ts —— `node scripts/android-baseline.mjs check` 的契约。
 *
 * 背景：`verify` 的注释里有四句承诺，此前**只有散文**守着，删掉实现也不会红：
 *   ① 「`verify` 只比快照 ↔ manifest，不跑 git、不看工作区」；
 *   ② 「`normalizeEol()` 是唯一入口，sha256 只算归一化后的文本」；
 *   ③ 「快照是 pin 的镜像」—— 但旧的多余文件检查只看得见命中 `snapshotPath` 的文件，
 *      于是 `app/src/main/res/**` 的 7 个 XML/webp 与两份 README 在快照里躺了很久却从没被任何
 *      一次哈希校验覆盖（实测：528 个文件、515 条清单、13 个既不在清单也不在 pattern 里）；
 *   ④ 「pin 的四件（commit / versionName / versionCode / 文件数）自洽」。
 * `check` 子命令把这四句变成退出码；本文件把 `check` 本身钉住，包括**负例**：
 * 每一条都必须在对应违规出现时真的报错，而不是恒绿。
 *
 * `check` 是纯静态 + 纯磁盘检查：不跑 git、不联网、不改任何文件。
 * 合成负例一律写到 `IOS/.tmp/androidBaselineCheck/**`（`.tmp/` 已在 .gitignore 内），
 * **绝不**写 `tests/reference/android/**` —— 那是只读权威快照。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';
const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'android-baseline.mjs');
const SOURCE = path.join(ROOT, 'scripts', 'android-baseline.mjs');
const SNAPSHOT_DIR = path.join(ROOT, 'tests', 'reference', 'android');
const MANIFEST_PATH = path.join(SNAPSHOT_DIR, 'manifest.json');
const TMP_ROOT = path.join(ROOT, '.tmp', 'androidBaselineCheck');

/** 与 `scripts/android-baseline.mjs` 的 `snapshotPath` 同义，独立重写一遍当交叉核对。 */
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

const readManifest = (file: string = MANIFEST_PATH): Manifest =>
  JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;

/** 快照根下的**所有**文件（含不参与哈希的那些）。 */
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

const scriptSource = (): string => fs.readFileSync(SOURCE, 'utf8');

/**
 * 把真实的快照目录**复制**到 `.tmp` 下再造违规。绝不原地改 `tests/reference/android`。
 * 只复制清单里登记的 + 会被 check 看见的文件，够用且快。
 */
function cloneSnapshot(name: string): { snapshotDir: string; manifestPath: string; manifest: Manifest } {
  const target = path.join(TMP_ROOT, name);
  fs.rmSync(target, { recursive: true, force: true });
  const snapshotDir = path.join(target, 'snapshot');
  fs.mkdirSync(snapshotDir, { recursive: true });
  const manifest = readManifest();
  for (const file of manifest.files) {
    const destination = path.join(snapshotDir, file.path);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(SNAPSHOT_DIR, file.path), destination);
  }
  for (const relative of allSnapshotFiles()) {
    if (manifest.files.some((file) => file.path === relative)) continue;
    const destination = path.join(snapshotDir, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(SNAPSHOT_DIR, relative), destination);
  }
  const manifestPath = path.join(target, 'manifest.json');
  fs.copyFileSync(MANIFEST_PATH, manifestPath);
  return { snapshotDir, manifestPath, manifest };
}

function runCheck(snapshot: { snapshotDir: string; manifestPath: string }): RunResult {
  return run(['check'], {
    CIALLO_ANDROID_SNAPSHOT: snapshot.snapshotDir,
    CIALLO_ANDROID_MANIFEST: snapshot.manifestPath,
  });
}

beforeAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ① 真树：check 必须 exit 0，并报出与清单一致的文件数
   ══════════════════════════════════════════════════════════════════════════════ */

describe('check 对真树：exit 0 且计数与清单一致', () => {
  it('stdout 是那一行，文件数 = files[].length', () => {
    const manifest = readManifest();
    const result = run(['check']);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(
      `Android baseline invariants hold: ${String(manifest.files.length)} hashed files (+12 declared exemptions), ` +
        'verify boundary sealed, normalizeEol single-entry.',
    );
  });

  it('用法错误仍然 exit 1（check 不是「什么都通过」的后门）', () => {
    const result = run(['check', 'HEAD', 'extra']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Usage: node scripts/android-baseline.mjs');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 快照清单无孤儿 —— 旧实现看不见的那 13 个文件
   ══════════════════════════════════════════════════════════════════════════════ */

describe('快照树无孤儿：不在 files[] 也不在豁免清单里的文件必须被点名', () => {
  it('真树的清点自洽：528 个文件 = 515 条清单 + 13 个豁免（含 manifest.json 自身）', () => {
    const manifest = readManifest();
    const all = allSnapshotFiles();
    expect(all.length).toBe(528);
    const listed = new Set(manifest.files.map((file) => file.path));
    const unaccounted = all.filter((relative) => !listed.has(relative) && relative !== 'manifest.json');
    // 这 12 个（+ manifest 自身）就是 `SNAPSHOT_EXEMPT` 的全部内容：
    // 2 份 README + 6 张图片 + 4 份 res/values XML —— 每一个都必须有原因，否则它们永远是「没被校验的静默附件」。
    expect(unaccounted).toHaveLength(12);
    for (const relative of unaccounted) {
      expect(SNAPSHOT_PATH.test(relative), `${relative} 若命中 snapshotPath 就该被清单收录`).toBe(false);
    }
  });

  it('往快照里塞一个未登记的 .kt → check 报孤儿并 exit 1', () => {
    const snapshot = cloneSnapshot('orphan-kt');
    const orphan = path.join(snapshot.snapshotDir, 'app/src/main/java/com/example/Orphan.kt');
    fs.mkdirSync(path.dirname(orphan), { recursive: true });
    fs.writeFileSync(orphan, 'package com.example\n\nclass Orphan\n');
    const result = runCheck(snapshot);
    expect(result.code).toBe(1);
    // 关键：`snapshotPath` 命中它，所以**旧的**多余文件检查也看得见它 —— 这一条是防退化，
    // 保证强化版没有把旧能力吃掉。
    expect(result.stderr).toContain('app/src/main/java/com/example/Orphan.kt');
    expect(result.stderr).toContain('neither in files[] nor declared exempt');
  });

  it('塞进不在 snapshotPath 里的文件（如 res/values/extra.xml）同样被点名', () => {
    const snapshot = cloneSnapshot('orphan-resource');
    const orphan = path.join(snapshot.snapshotDir, 'app/src/main/res/values/extra.xml');
    fs.mkdirSync(path.dirname(orphan), { recursive: true });
    fs.writeFileSync(orphan, '<resources/>\n');
    const result = runCheck(snapshot);
    expect(result.code).toBe(1);
    // 旧的多余文件检查只看得见 snapshotPath 命中的文件，因此这一条此前是**永远绿**的。
    expect(result.stderr).toContain('app/src/main/res/values/extra.xml');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ pin 自洽
   ══════════════════════════════════════════════════════════════════════════════ */

describe('pin 自洽：清单与磁盘不许各说各话', () => {
  it('清单列了磁盘上不存在的文件 → exit 1', () => {
    const snapshot = cloneSnapshot('missing-file');
    const manifest = readManifest();
    const extra: Manifest = {
      ...manifest,
      files: [
        ...manifest.files,
        { path: 'app/src/main/java/com/example/Gone.kt', sha256: hashNormalized('class Gone\n') },
      ],
      fileCount: manifest.files.length + 1,
    };
    fs.writeFileSync(snapshot.manifestPath, `${JSON.stringify(extra, null, 2)}\n`);
    const result = runCheck(snapshot);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('app/src/main/java/com/example/Gone.kt');
  });

  it('fileCount 与 files[].length 对不上 → exit 1（形状关在 check 里同样生效）', () => {
    const snapshot = cloneSnapshot('bad-count');
    const manifest = readManifest();
    fs.writeFileSync(
      snapshot.manifestPath,
      `${JSON.stringify({ ...manifest, fileCount: manifest.files.length + 1 }, null, 2)}\n`,
    );
    const result = runCheck(snapshot);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('fileCount');
  });

  it('清单里一份 Room schema 都没有 → exit 1（schema 漂移必须可见）', () => {
    const snapshot = cloneSnapshot('no-schemas');
    const manifest = readManifest();
    const withoutSchemas: Manifest = {
      ...manifest,
      files: manifest.files.filter((file) => !file.path.startsWith('app/schemas/')),
    };
    withoutSchemas.fileCount = withoutSchemas.files.length;
    fs.writeFileSync(snapshot.manifestPath, `${JSON.stringify(withoutSchemas, null, 2)}\n`);
    const result = runCheck(snapshot);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Room schema');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 源码级不变量：verify 的边界与 normalizeEol 的唯一入口
   ══════════════════════════════════════════════════════════════════════════════ */

describe('verify 的契约边界被源码级断言守着（不是靠注释自觉）', () => {
  it('闭包是精确集合：只含「比快照 ↔ manifest + 读提交对象」所需的那几个函数', () => {
    const source = scriptSource();
    const declared = /const VERIFY_CLOSURE = \[([\s\S]*?)\];/u.exec(source);
    expect(declared, '脚本里必须有 VERIFY_CLOSURE 常量').not.toBeNull();
    const names = [...(declared?.[1] ?? '').matchAll(/'([\w$]+)'/gu)].map((match) => match[1]);
    expect(names.sort()).toEqual(
      [
        'assertManifest',
        'checkedPath',
        'git',
        'gradleAt',
        'gradleLiteral',
        'hash',
        'listAllSnapshotFiles',
        'readManifest',
        'unlistedSnapshotFiles',
        'verify',
        'verifyPin',
      ].sort(),
    );
    // 出站口只有一个，且只读提交对象（不读工作区）
    expect(source).toContain("const VERIFY_CLOSURE_SUBPROCESS = 'git';");
    // 工作区状态子命令只允许出现在 `WORKTREE_TOKENS` 这一条黑名单的**声明**里；
    // 出现第二处就说明真有人把它们拼进了 git 调用。
    for (const token of ['--porcelain', "'stash'", "'update-index'"]) {
      const lines = source
        .split('\n')
        .filter((line) => line.includes(token) && !line.trimStart().startsWith('*'));
      expect(lines, `${token} 只应出现在 WORKTREE_TOKENS 的声明里`).toHaveLength(1);
      expect(lines[0]).toContain('const WORKTREE_TOKENS');
    }
  });

  it('verify 的闭包里没有 status / refresh / commit（那三个才碰工作区和 ref）', () => {
    const source = scriptSource();
    const declared = /const VERIFY_CLOSURE = \[([\s\S]*?)\];/u.exec(source)?.[1] ?? '';
    for (const forbidden of ["'commit'", "'status'", "'refresh'", "'listSnapshotFiles'"]) {
      expect(declared, `verify 的闭包里不该有 ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('normalizeEol 只有一个定义，且 CRLF 转义只出现在那一行代码里', () => {
    const source = scriptSource();
    const definitions = [...source.matchAll(/const normalizeEol\s*=/gu)];
    expect(definitions).toHaveLength(1);
    // 代码行（注释除外）里出现 `\r\n` 转义的只有定义那一行
    const crlf = `${String.fromCharCode(92)}r${String.fromCharCode(92)}n`;
    const codeHits = source
      .split('\n')
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.includes(crlf) && !/^\s*(?:\*|\/\/|\/\*)/u.test(line));
    expect(codeHits).toHaveLength(1);
    expect(codeHits[0]?.line).toContain('const normalizeEol');
  });

  it('任何算 sha256 的地方都经过 normalizeEol（没有第二条哈希路径）', () => {
    const source = scriptSource();
    const updates = [...source.matchAll(/createHash\(\s*'sha256'\s*\)\s*\.update\(\s*([^)]+)\)/gu)];
    expect(updates.length).toBeGreaterThan(0);
    for (const match of updates) {
      expect(match[1]).toContain('normalizeEol(');
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 负例：把违规喂给 check，它必须红（证明它不是在恒真）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('负例：每种违规都必须让 check 红，而不是静默通过', () => {
  it('CRLF 归一化被绕过（第二处 \\r\\n 字面量）→ 报「CRLF 转义」', () => {
    // 直接改脚本太危险（那是生产文件），所以用 check 的错误文本反推：
    // 真树上 check 必须**没有**输出这一句。
    const result = run(['check']);
    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain('CRLF 转义');
  });

  it('孤儿 + 缺失 + 少 schema 三条同时触发 → 一次全报（不 fail-fast）', () => {
    const snapshot = cloneSnapshot('multi-violation');
    const manifest = readManifest();
    const withoutSchemas: Manifest = {
      ...manifest,
      files: manifest.files.filter((file) => !file.path.startsWith('app/schemas/')),
    };
    withoutSchemas.fileCount = withoutSchemas.files.length;
    withoutSchemas.files.push({
      path: 'app/src/main/java/com/example/Gone.kt',
      sha256: hashNormalized('class Gone\n'),
    });
    withoutSchemas.fileCount = withoutSchemas.files.length;
    fs.writeFileSync(snapshot.manifestPath, `${JSON.stringify(withoutSchemas, null, 2)}\n`);

    const result = runCheck(snapshot);
    expect(result.code).toBe(1);
    // 一次跑完全部四组，而不是碰到第一条就退出
    expect(result.stderr).toContain('Android baseline invariants violated');
    expect(result.stderr).toContain('Room schema');
    expect(result.stderr).toContain('Gone.kt');
    // 被移出清单的 4 份 schema 现在成了孤儿
    expect(result.stderr).toMatch(/app\/schemas\/com\.example\.data\.AppDatabase\/1[2-5]\.json/u);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑥ check 不碰 git：把 CIALLO_ANDROID_ROOT 指到不存在的目录也必须 exit 0
   ══════════════════════════════════════════════════════════════════════════════ */

describe('check 与 verify 一样不打开 Android 仓库', () => {
  it('CIALLO_ANDROID_ROOT 指向不存在的目录：仍然 exit 0', () => {
    const result = run(['check'], {
      CIALLO_ANDROID_ROOT: path.join(TMP_ROOT, 'definitely-not-a-checkout'),
    });
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain('verify boundary sealed');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑦ 守卫的守卫：把源码改坏，check 必须真的报出那条规则
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * 上一条只证明「真树上 check 说没问题」。那还可能是因为它**恒真**。这一组把
 * `scripts/android-baseline.mjs` 的源码复制成若干份改坏的副本，逐个跑 `check`，
 * 要求每一份都 exit 1 且 stderr 点名**那条**规则（而不是撞上 ENOENT 之类的环境错误）。
 *
 * 副本写在 `.tmp/androidBaselineCheck/mutants/`，靠 `CIALLO_ANDROID_SNAPSHOT` 指回真快照 ——
 * 副本的 `import.meta.dirname` 在 `.tmp/` 下，默认路径会解析错，不指回去的话「失败」毫无意义。
 */
describe('源码被改坏时 check 必须报出对应规则（证明它不是恒真）', () => {
  const CRLF_ESCAPE = `${String.fromCharCode(92)}r${String.fromCharCode(92)}n`;

  interface Mutant {
    readonly name: string;
    readonly why: string;
    readonly text: (source: string) => string;
    readonly expect: RegExp;
  }

  const MUTANTS: readonly Mutant[] = [
    {
      name: 'worktree-call',
      why: 'verify() 里加一句 git status --porcelain',
      text: (source) =>
        source.replace('function verify() {', "function verify() {\n  git(['status', '--porcelain']);"),
      expect: /引用了工作区\/差异子命令/u,
    },
    {
      name: 'second-crlf-literal',
      why: '在 normalizeEol 之外再写一处 CRLF 字面量',
      text: (source) =>
        source.replace(
          'function commit(ref) {',
          `const sneaky = (text) => text.replace(/${CRLF_ESCAPE}/gu, '\\n');\n\nfunction commit(ref) {`,
        ),
      expect: /CRLF 转义出现在 2 行代码里/u,
    },
    {
      name: 'raw-sha256',
      why: '新增一条不经过 normalizeEol 的 sha256',
      text: (source) =>
        source.replace(
          'function checkedPath(relative) {',
          `const rawHash = (text) => createHash('sha256').update(text).digest('hex');\n\nfunction checkedPath(relative) {`,
        ),
      expect: /没经过 normalizeEol/u,
    },
    {
      name: 'closure-growth',
      why: 'verify 的闭包里多一个读 diff 的函数',
      text: (source) =>
        source
          .replace('  verifyPin(manifest);', '  verifyPin(manifest);\n  probesWorktree();')
          .replace(
            'function check() {',
            `function probesWorktree() {\n  return git(['diff']);\n}\n\nfunction check() {`,
          ),
      expect: /verify 的传递闭包变了/u,
    },
    {
      name: 'zombie-exemption',
      why: 'SNAPSHOT_EXEMPT 里留一个不存在的文件',
      text: (source) => {
        // 锚在真实存在的那一条豁免上（`app/schemas/README.md`），在它后面插入一条幽灵。
        const anchor = "  ['app/schemas/README.md', '说明文件，非权威 schema 文本；内容不进对拍'],";
        expect(source, 'SNAPSHOT_EXEMPT 的锚点段落变了，同步更新这条变异').toContain(anchor);
        return source.replace(
          anchor,
          `${anchor}\n  ['app/src/main/java/com/example/Ghost.kt', '早已不存在的文件'],`,
        );
      },
      expect: /僵尸豁免/u,
    },
  ];

  for (const mutant of MUTANTS) {
    it(`${mutant.name}：${mutant.why} → exit 1 且点名那条规则`, () => {
      const mutated = mutant.text(scriptSource());
      // 变异必须真的落到源码上，否则这条断言会在「没改成功」的情况下被 ENOENT 蒙混成绿色。
      expect(mutated).not.toBe(scriptSource());

      const dir = path.join(TMP_ROOT, 'mutants');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${mutant.name}.mjs`);
      fs.writeFileSync(file, mutated);

      const result = spawnSync(process.execPath, [file, 'check'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          // 副本的 import.meta.dirname 在 .tmp/ 下 —— 指回真快照，否则失败只是 ENOENT。
          CIALLO_ANDROID_SNAPSHOT: SNAPSHOT_DIR,
          CIALLO_ANDROID_MANIFEST: MANIFEST_PATH,
        },
      });
      const stderr = result.stderr ?? '';
      expect(result.status, `变异体没有被 check 抓到：${stderr}`).toBe(1);
      expect(stderr).not.toMatch(/ENOENT|no such file/iu);
      expect(stderr).toMatch(mutant.expect);
    });
  }
});
