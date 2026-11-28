/**
 * buildIpaMangajanai.test.ts —— `CIALLO_BUNDLE_MANGAJANAI=1` 这条**开发者本机**装载
 * 路径的边界。
 *
 * 这条路径只在 macOS 上真正出包，但它的风险点全在「取哪个文件、校验什么、写到
 * 哪里、默认是什么」这几件事上，而它们在 Windows 上就能被钉住。本文件因此分两层：
 *
 *   ① 静态：脚本里的常量与调用顺序（字节数 / SHA-256 / pin、默认清空、只写
 *      dist、不碰被跟踪目录、不联网、不跑 git、不发布）。
 *   ② 行为：真的执行 `scripts/stage-mangajanai-model.sh`，用临时文件验证
 *      `--check` 会拒绝错字节、`--enable 0` 会清空、`--dest` 越界会拒绝。
 *      Git Bash / WSL / macOS 都能跑；没有 bash 的机器自动跳过（不让门禁变红）。
 *
 * 不动 `dist/` 之外的任何路径：行为测试一律 `--dest` 指向临时目录之外是**故意**
 * 要被拒绝的，正例则用一个位于 `<IOS>/dist` 的临时子目录。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (rel: string): string => fs.readFileSync(path.resolve(ROOT, rel), 'utf8');

const BUILD_IPA = read('scripts/build-ipa.sh');
const STAGER = read('scripts/stage-mangajanai-model.sh');
const PLUGIN = read('ios/App/App/Plugins/ReaderMangaModelsPlugin.swift');

const MODEL_BYTES = 1_673_288;
const MODEL_SHA256 = '718b8670ab396a5174e5b4b38f9d3947beaac3afbe9647d494d65925180a2a7b';

/** Git Bash / WSL 的 bash；找不到就跳过行为层。 */
function findBash(): string | null {
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    '/bin/bash',
    '/usr/bin/bash',
  ];
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && fs.existsSync(candidate)) return candidate;
  }
  try {
    execFileSync('bash', ['-c', 'true'], { stdio: 'ignore' });
    return 'bash';
  } catch {
    return null;
  }
}

const BASH = findBash();

/** 在 Windows 上 `cwd` 里的反斜杠路径进 bash 会丢反斜杠，统一转成 /c/... 形式。 */
function toPosix(abs: string): string {
  const normalized = abs.split(path.sep).join('/');
  return /^[A-Za-z]:\//.test(normalized)
    ? `/${normalized[0]?.toLowerCase()}${normalized.slice(2)}`
    : normalized;
}

function runStager(args: string[]): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(BASH as string, [toPosix(path.resolve(ROOT, 'scripts/stage-mangajanai-model.sh')), ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? -1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① 常量与契约
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CIALLO_BUNDLE_MANGAJANAI · 钉住的模型身份', () => {
  it('装载脚本钉住与 Swift 插件相同的字节数与 SHA-256', () => {
    expect(STAGER).toContain(`MODEL_BYTES=${MODEL_BYTES}`);
    expect(STAGER).toContain(`MODEL_SHA256="${MODEL_SHA256}"`);
    // 三方必须一致：脚本钉的值不能和运行期校验的常量漂移
    expect(PLUGIN).toContain('janaiModelBytes = 1_673_288');
    expect(PLUGIN).toContain(`janaiModelSHA256 = "${MODEL_SHA256}"`);
  });

  it('钉住 Android 参考提交 a9c3baa4，并写明来源资产路径', () => {
    expect(STAGER).toContain('a9c3baa4540457888824d46a67454c90a9be9e59');
    expect(STAGER).toContain('app/src/main/assets/comic_enhancement');
    expect(STAGER).toContain('janai-span-mobile.onnx');
  });

  it('bundle 路径与 Swift 插件的 janaiBundleFolder 一致', () => {
    expect(PLUGIN).toContain('janaiBundleFolder = "public/comic_enhancement"');
    // 落点：dist/comic_enhancement → cap sync → ios/App/App/public/comic_enhancement
    expect(BUILD_IPA).toContain('dist/comic_enhancement');
    expect(BUILD_IPA).toContain('ios/App/App/public/comic_enhancement/janai-span-mobile.onnx');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 默认与顺序
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CIALLO_BUNDLE_MANGAJANAI · 默认关、时机正确', () => {
  it('未设置时按 0 处理（默认包体不含模型）', () => {
    expect(BUILD_IPA).toContain('BUNDLE_MANGAJANAI="${CIALLO_BUNDLE_MANGAJANAI:-0}"');
    expect(BUILD_IPA).toMatch(/case "\$BUNDLE_MANGAJANAI" in\s*\n\s*0\|1\)/);
    // 非 0/1 的值必须报错，不能静默当成关
    expect(BUILD_IPA).toContain('CIALLO_BUNDLE_MANGAJANAI 只接受 0 或 1');
  });

  it('装载发生在 build:web 之后、cap sync 之前', () => {
    const build = BUILD_IPA.indexOf('npm run build:web');
    const stage = BUILD_IPA.indexOf('--enable 1 --dest');
    const sync = BUILD_IPA.indexOf('npx cap sync ios');
    expect(build).toBeGreaterThan(-1);
    expect(stage).toBeGreaterThan(build);
    expect(sync).toBeGreaterThan(stage);
  });

  it('关掉时也显式清空目标目录，不靠「上次没跑过」', () => {
    expect(BUILD_IPA).toContain('--enable 0 --dest');
    expect(STAGER).toMatch(/if \[ "\$ENABLE" = "0" \]; then\s*\n\s*rm -rf "\$ALLOWED_DEST"/);
  });

  it('同步后按真实 bundle 路径复验，且关掉时断言文件不在包里', () => {
    expect(BUILD_IPA).toContain('--check "$BUNDLED_MODEL"');
    expect(BUILD_IPA).toContain('未开启 CIALLO_BUNDLE_MANGAJANAI，但');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 写入范围：只在生成载荷，不进被跟踪目录
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CIALLO_BUNDLE_MANGAJANAI · 写入范围', () => {
  it('目标目录被硬限制在 <IOS>/dist/comic_enhancement', () => {
    expect(STAGER).toContain('ALLOWED_DEST="$DIST_DIR/comic_enhancement"');
    expect(STAGER).toContain('[ "$RESOLVED_DEST" = "$ALLOWED_DEST" ]');
  });

  it('脚本从不写 public/、src/、assets/ 这些被跟踪目录', () => {
    for (const script of [BUILD_IPA, STAGER]) {
      // 出现 public/ 只允许出现在读取校验或提示文字里，不允许作为写入目标
      for (const line of script.split('\n')) {
        const writes = /\b(cp|mv|rm -rf|mkdir -p|chmod|tee|>)\b.*\b(public|src|assets)\//.test(line);
        expect(writes, `可疑的写入被跟踪目录：${line.trim()}`).toBe(false);
      }
    }
  });

  it('dist 与 ios/App/App/public 都在 .gitignore 里（所以模型永远不是被跟踪资产）', () => {
    const ignore = read('.gitignore');
    expect(ignore).toMatch(/^dist\/$/m);
    expect(ignore).toMatch(/^ios\/App\/App\/public\/$/m);
    expect(fs.existsSync(path.resolve(ROOT, 'public/comic_enhancement'))).toBe(false);
  });

  it('模型不进 public/，也不进任何被跟踪的 assets 目录', () => {
    const tracked = execFileSync('git', ['ls-files', '--', 'public/comic_enhancement'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(tracked.trim()).toBe('');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 「不做」清单：不联网 / 不装包 / 不发布 / 不跑 git
   ══════════════════════════════════════════════════════════════════════════════ */

describe('CIALLO_BUNDLE_MANGAJANAI · 不做的事', () => {
  it('装载脚本没有任何联网或安装命令', () => {
    for (const forbidden of [
      'curl',
      'wget',
      'git clone',
      'npm install',
      'npm ci',
      'pip install',
      'brew ',
      'huggingface',
      'http://',
      'https://',
    ]) {
      expect(STAGER, `装载脚本不应出现 ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('装载脚本不执行任何 git 子命令', () => {
    const gitCalls = [...STAGER.matchAll(/\bgit\s+(stage|add|checkout|restore|reset|push|pull|fetch|submodule)\b/g)];
    expect(gitCalls.map((m) => m[0])).toEqual([]);
  });

  it('build-ipa.sh 里新增分支也不发布、不联网', () => {
    const section = BUILD_IPA.slice(
      BUILD_IPA.indexOf('1b. 可选的 MangaJaNai 手机模型'),
      BUILD_IPA.indexOf('2. 解析 SPM 依赖'),
    );
    expect(section.length).toBeGreaterThan(100);
    for (const forbidden of ['gh release', 'fastlane', 'publish', 'curl ', 'wget ']) {
      expect(section, `装载分支不应出现 ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('署名文本随模型一起进包（CC BY-NC 4.0 的署名要求）', () => {
    const list = /^ATTRIBUTION_FILES="([^"]*)"$/m.exec(STAGER)?.[1] ?? '';
    expect(list.split(/\s+/).filter(Boolean)).toEqual([
      'MangaJaNai-NOTICE.txt',
      'MangaJaNai-CC-BY-NC-4.0.txt',
    ]);
    // 与这份权重无关的许可（ncnn / Anime4K / 全量 ESRGAN）不跟着拷
    for (const unrelated of ['ncnn-LICENSE.txt', 'Anime4K-MIT.txt', 'MangaJaNai-Full-NOTICE.txt']) {
      expect(list, `${unrelated} 不应随手机模型进包`).not.toContain(unrelated);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ⑤ 行为：真的跑一遍
   ══════════════════════════════════════════════════════════════════════════════ */

describe.skipIf(BASH === null)('stage-mangajanai-model.sh · 行为', () => {
  let tempRoot = '';

  beforeAll(() => {
    // 放在 <IOS>/dist 下：装载脚本的合法目标只能是 dist/comic_enhancement，
    // 但这里只跑 --check 与越界拒绝，所以临时目录本身不参与写入。
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ciallo-janai-'));
  });

  it('--check 拒绝字节数不对的文件', () => {
    const short = path.join(tempRoot, 'short.onnx');
    fs.writeFileSync(short, Buffer.alloc(16, 7));
    const result = runStager(['--check', toPosix(short)]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('字节数不符');
  });

  it('--check 拒绝字节数对但内容不对的文件', () => {
    const forged = path.join(tempRoot, 'forged.onnx');
    const bytes = Buffer.alloc(MODEL_BYTES, 0);
    expect(createHash('sha256').update(bytes).digest('hex')).not.toBe(MODEL_SHA256);
    fs.writeFileSync(forged, bytes);
    const result = runStager(['--check', toPosix(forged)]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('SHA-256 不符');
  });

  it('--enable 0 清空目标目录', () => {
    const dest = path.resolve(ROOT, 'dist/comic_enhancement');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'stale.onnx'), 'stale');
    const result = runStager(['--enable', '0', '--dest', toPosix(dest)]);
    expect(result.code).toBe(0);
    expect(fs.existsSync(path.join(dest, 'stale.onnx'))).toBe(false);
    fs.rmSync(dest, { recursive: true, force: true });
  });

  it('拒绝 dist/comic_enhancement 以外的目标（public/ 在这条路上根本不可达）', () => {
    for (const dest of [
      path.resolve(ROOT, 'ios/App/App/public/comic_enhancement'),
      path.resolve(ROOT, 'public/comic_enhancement'),
      path.resolve(tempRoot, 'comic_enhancement'),
    ]) {
      const result = runStager(['--enable', '0', '--dest', toPosix(dest)]);
      expect(result.code, `应拒绝 ${dest}`).not.toBe(0);
      expect(result.stderr).toContain('目标目录必须是');
      expect(fs.existsSync(dest)).toBe(false);
    }
  });

  it('--enable 只接受 0 / 1', () => {
    const dest = path.resolve(ROOT, 'dist/comic_enhancement');
    for (const value of ['true', 'yes', '2', '']) {
      const result = runStager(['--enable', value, '--dest', toPosix(dest)]);
      expect(result.code, `应拒绝 --enable ${JSON.stringify(value)}`).not.toBe(0);
    }
  });

  it('拒绝把目标目录做成链接（否则 rm -rf 会顺着链接删到外面）', () => {
    const dest = path.resolve(ROOT, 'dist/comic_enhancement');
    const outside = path.join(tempRoot, 'linked-outside');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.rmSync(dest, { recursive: true, force: true });
    let linked = true;
    try {
      // Windows 上目录符号链接要开发者模式/管理员，junction 不要；两者 `test -L` 都认。
      try {
        fs.symlinkSync(outside, dest, 'dir');
      } catch {
        execFileSync('cmd', ['/c', 'mklink', '/J', dest, outside], { stdio: 'ignore' });
      }
      const result = runStager(['--enable', '0', '--dest', toPosix(dest)]);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain('符号链接');
      // 链接另一边的内容必须毫发无伤
      expect(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8')).toBe('keep');
    } catch (error) {
      // 连 junction 都建不了（受限账户 / 非 NTFS）：不是这条规则的问题，跳过而不是误报
      if ((error as { code?: string }).code === 'EPERM') linked = false;
      else throw error;
    } finally {
      if (linked) {
        // junction 用 rmdir 删链接本身，不跟进去
        try {
          execFileSync('cmd', ['/c', 'rmdir', dest], { stdio: 'ignore' });
        } catch {
          /* 已经是普通目录或已删除 */
        }
      }
      fs.rmSync(dest, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
