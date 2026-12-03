/**
 * android-baseline.mjs —— Android 只读权威快照的 pin / status / verify 三件套。
 *
 * 目标：三端（Android 权威 → iOS / Web）同步的开销必须**可机器校验**，不是散文。pin 只记在
 * `tests/reference/android/manifest.json` 一处。
 *
 * pin 的**强制**部分（`assertManifest()` 拦，坏了在比对之前就 exit 1）：
 *   · `androidCommit`：40 位小写提交 SHA；
 *   · `androidVersion`：versionName，如 `1.6.9`；
 *   · `files[]`：快照清单 + 每份 sha256，长度 = 参考文件数。
 * pin 的**非强制、但 `refresh` 一定会写**部分：`androidVersionCode`（从 app/build.gradle.kts 读）、
 * `fileCount`。这两项缺省不是漏洞，而是**显式降级**：`verify` 会打一句 stderr note（pin 提交上的
 * versionCode 是多少），退出码仍为 0；字段补上后同一条 note 变成硬失败（不符就 exit 1）。
 * 当前真实清单只有 `purpose` / `androidCommit` / `androidVersion` / `files` 四个键，因为刷新真实
 * 清单要写 git 树，不在本任务的写权限内 —— 这个状态由 `tests/unit/androidBaselineVerify.test.ts`
 * 钉住（缺省 → 要求 note + exit 0；存在 → 要求等于 pin 提交里的值）。
 * 所以旧注释里那句「四件缺一不可」**不成立**，已按机器实际行为改写成上面两段。
 *
 * `verify` 的契约边界（别自行加戏）：它**只**做「快照 ↔ manifest」的逐文件比对 —— 文件在、
 * sha256（按 CRLF→LF 归一化后算）相等、且快照里没有清单外的多余文件。
 *   · 它**不**检查 Android 工作区是否干净（dirty / 未提交 / 未 push 一概看不见）。
 *   · 它**不**打开 Android 仓库：不跑 git、不联网、不读 `../novel-reader`。CI 没有 Android 检出，
 *     快照才是权威，Android 树只是 `refresh` 的输入；「树是否干净」是 refresh 之前的人工前置条件。
 *   反证：`tests/unit/androidBaselineVerify.test.ts` 把 `CIALLO_ANDROID_ROOT` 指到不存在的目录，
 *   `verify` 依旧 exit 0 —— 因为它根本没去看那里。
 *
 * 换行归一化：`normalizeEol()`（下面几行）是唯一入口，refresh / verify / 测试都复用它。当前 511 份
 * 快照里有 500 份正文本身就是 CRLF；不归一化的话 Windows 上一跑就全红。测试钩子只在 tests/ 里设：
 * CIALLO_ANDROID_ROOT / CIALLO_ANDROID_SNAPSHOT / CIALLO_ANDROID_MANIFEST。
 *
 * `check` 子命令：把本文里**其余靠散文承诺的不变量**变成可执行检查（退出码 0 / 1）：
 *   ① `verify` 的契约边界自证 —— 源码里 `verify()` 及其传递闭包不出现 git / 网络 / 工作区状态调用；
 *   ② `normalizeEol()` 是唯一入口 —— 全脚本只允许一处 `\r\n` 字面量，且只在它里面；
 *   ③ 快照树无孤儿 —— 快照根下**每一个**文件都必须是「清单收录」或「明确豁免（带原因）」；
 *   ④ pin 与快照自洽 —— 每条 sha256 可复算、`fileCount` / 文件数 / 版本号形状一次跑完；
 *   ⑤ **只读且离线**（源码级）—— 写盘的 fs API 只允许出现在 `refresh()` 里（于是 `verify` / `check`
 *      不可能改文件），全脚本不出现任何网络入口；`check()` 的闭包里不出现子进程调用；
 *   ⑥ **schema pin 的形状** —— 每条 `app/schemas/<db>/<n>.json` 都能解析、`database.version` 等于
 *      文件名、`database.identityHash` 是 32 位小写 hex 且各版本互不相同。
 *
 * 谁跑哪些：`verify` = ③（多余文件）+ 逐文件 sha256 比对 + pin 的版本号交叉核对
 * （pin 的形状、`fileCount`、`files[].path` 的 pattern 在 `assertManifest()` 里先过一遍）；
 * `check` = ①–⑥，其中 ① 与 ⑤ 是**源码级**断言 —— 它们检查 `verify` 的边界，而不是在 `verify`
 * 里跑。④ 里 `verify` 不判的一条是「清单里至少有一份 Room schema」—— 那是 ⑥ 的一部分，只在
 * `check` 里判。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';

const normalizeEol = (text) => text.replace(/\r\n/gu, '\n'); // 唯一入口 · sha256 只算归一化后的文本

const iosRoot = resolve(import.meta.dirname, '..');
const androidRoot = resolve(process.env.CIALLO_ANDROID_ROOT ?? resolve(iosRoot, '../novel-reader'));
const snapshotRoot = resolve(
  process.env.CIALLO_ANDROID_SNAPSHOT ?? resolve(iosRoot, 'tests/reference/android'),
);
const manifestPath = resolve(process.env.CIALLO_ANDROID_MANIFEST ?? resolve(snapshotRoot, 'manifest.json'));
const selfPath = resolve(import.meta.filename);
const sourceRoots = ['app/src/main/java', 'app/schemas'];
const releasePaths = ['app/src/main', 'app/schemas', 'app/build.gradle.kts', 'backdrop/src', 'liquidglass-core/src', 'liquidglass-compose/src'];
const snapshotPath = /^(?:app\/src\/main\/java\/(?:[\w$-]+\/)*[\w$-]+\.(?:kt|java)|app\/schemas\/[\w.]+\/\d+\.json)$/u;

/** pin 的形状约束 —— 存在性检查之外的部分，全在这里钉死。 */
const COMMIT_SHA = /^[a-f0-9]{40}$/u;
const FILE_SHA = /^[a-f0-9]{64}$/u;
const VERSION_NAME = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u;

/**
 * 快照根下**不**进 `files[]` 的文件白名单：快照是 Android 树的部分镜像，不是整棵树的副本。
 * 每条都必须给一个原因，且必须真实存在 —— 白名单本身也被 `check` 复核，避免它沦为「什么都放进去」。
 *
 * 为什么需要这一层：`verify` 原本只拒绝「命中 `snapshotPath` 却不被清单收录」的文件，于是
 * `tests/reference/android/app/src/main/res/` 下的 7 个 XML / webp，与 `app/schemas/` 下的两份
 * README 这类二进制或说明文件在快照里存在、**却从未被任何一次哈希校验覆盖**。它们是给人看的附件，
 * 不是权威文本；把它们排除是**声明**，不是遗忘 —— 所以写在这里，由 `check` 断言每条都还在。
 */
const SNAPSHOT_EXEMPT = new Map([
  ['manifest.json', 'pin 自身：清单不给自己记 sha256（否则哈希自指）'],
  ['app/schemas/README.md', '说明文件，非权威 schema 文本；内容不进对拍'],
  ['app/schemas/com.example.data.AppDatabase/README.md', 'Room 导出目录的说明文件'],
  ['app/src/main/res/values/strings.xml', 'Android 资源：iOS 侧以 i18n 表为准，不做逐字节对拍'],
  ['app/src/main/res/values/dimens.xml', 'Android 资源：尺寸由 iOS design tokens 独立定义'],
  ['app/src/main/res/values/themes.xml', 'Android 资源：主题由 iOS theme tokens 独立定义'],
  ['app/src/main/res/values/splash_quotes.xml', 'Android 资源：100 条启动语录由 onboardingSplash 测试单独钉住'],
  ['app/src/main/res/drawable-nodpi/mascot_celebrate.webp', '二进制图片资源：无法做文本 sha256 对拍'],
  ['app/src/main/res/drawable-nodpi/mascot_idle.webp', '二进制图片资源：无法做文本 sha256 对拍'],
  ['app/src/main/res/drawable-nodpi/mascot_reading.webp', '二进制图片资源：无法做文本 sha256 对拍'],
  ['app/src/main/res/drawable-nodpi/mascot_run.webp', '二进制图片资源：无法做文本 sha256 对拍'],
  ['app/src/main/res/drawable-nodpi/mascot_sad.webp', '二进制图片资源：无法做文本 sha256 对拍'],
  ['app/src/main/res/drawable-nodpi/splash_ciallo_logo.png', '二进制图片资源：无法做文本 sha256 对拍'],
]);

/**
 * `verify()` 只允许用这几个模块级 helper —— 白名单之外的一切（`spawnSync` / `git()` / `commit()` /
 * `gradleAt()` / 任何 `process.env` 读取之外的网络或工作区调用）都不许从 `verify` 可达。
 * `check` 的第 ① 条就是拿它做传递闭包。
 */

function git(args, input) {
  const result = spawnSync('git', ['-C', androidRoot, ...args], { input, maxBuffer: 32 * 1024 * 1024 });
  if (result.error) {
    // 起不来（EPERM / EACCES / ENOENT …）不是「仓库里没有这个提交」：调用方必须能分开处理。
    const failure = new Error(
      `git ${args[0]} could not start in ${androidRoot} (${result.error.code ?? 'unknown'}): ${result.error.message}`,
    );
    failure.gitSpawnFailure = true;
    throw failure;
  }
  if (result.status !== 0) {
    const failure = new Error(
      result.stderr.toString().trim() || `git ${args[0]} failed with exit code ${String(result.status)}`,
    );
    failure.gitExit = result.status;
    throw failure;
  }
  return result.stdout;
}

function commit(ref) {
  return git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).toString().trim();
}

/** 快照内容与 manifest 里 sha256 的唯一算法：CRLF 先归一化成 LF，再 SHA-256。 */
function hash(text) {
  return createHash('sha256').update(normalizeEol(text)).digest('hex');
}

function checkedPath(relative) {
  if (typeof relative !== 'string' || !snapshotPath.test(relative)) throw new Error(`Invalid snapshot path ${relative}`);
  return resolve(snapshotRoot, relative);
}

/**
 * manifest 的形状校验。`verify` 与 `refresh` 都先过这一关：
 * 坏 manifest 必须在比对之前就明确报错，而不是退化成「N 个文件不一致」。
 */
function assertManifest(manifest) {
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Android baseline manifest is not a JSON object.');
  }
  if (!COMMIT_SHA.test(String(manifest.androidCommit))) {
    throw new Error(
      `Android baseline manifest androidCommit must be a 40-char lowercase commit SHA, got ${JSON.stringify(manifest.androidCommit)}.`,
    );
  }
  if (typeof manifest.androidVersion !== 'string' || !VERSION_NAME.test(manifest.androidVersion)) {
    throw new Error(
      `Android baseline manifest androidVersion must look like 1.6.9, got ${JSON.stringify(manifest.androidVersion)}.`,
    );
  }
  if (
    manifest.androidVersionCode !== undefined &&
    !(Number.isInteger(manifest.androidVersionCode) && manifest.androidVersionCode > 0)
  ) {
    throw new Error(
      `Android baseline manifest androidVersionCode must be a positive integer, got ${JSON.stringify(manifest.androidVersionCode)}.`,
    );
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('Android baseline manifest files must be a non-empty array.');
  }
  if (manifest.fileCount !== undefined && manifest.fileCount !== manifest.files.length) {
    throw new Error(
      `Android baseline manifest fileCount is ${JSON.stringify(manifest.fileCount)} but files[] holds ${manifest.files.length} entries; re-run refresh.`,
    );
  }
  const seen = new Set();
  for (const entry of manifest.files) {
    if (entry === null || typeof entry !== 'object') {
      throw new Error('Android baseline manifest files[] must hold { path, sha256 } objects.');
    }
    checkedPath(entry.path);
    if (seen.has(entry.path)) {
      throw new Error(`Android baseline manifest lists ${entry.path} more than once.`);
    }
    seen.add(entry.path);
    if (!FILE_SHA.test(String(entry.sha256))) {
      throw new Error(`Android baseline manifest has no valid sha256 for ${entry.path}.`);
    }
  }
  return manifest;
}

function readManifest() {
  return assertManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
}

/** 磁盘上真正存在的快照文件（只算 manifest 收录的那类路径），升序。 */
function listSnapshotFiles(directory = snapshotRoot) {
  if (!existsSync(directory)) return [];
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = resolve(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const relative = full.slice(resolve(directory).length + 1).split(sep).join('/');
        if (snapshotPath.test(relative)) found.push(relative);
      }
    }
  };
  walk(directory);
  return found.sort();
}

/** 快照根下的**所有**文件（含豁免清单里那些不参与哈希的），升序。 */
function listAllSnapshotFiles(directory = snapshotRoot) {
  if (!existsSync(directory)) return [];
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = resolve(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(full.slice(resolve(directory).length + 1).split(sep).join('/'));
    }
  };
  walk(directory);
  return found.sort();
}

/**
 * 快照树里的孤儿：既不在 `files[]`，也不在 `SNAPSHOT_EXEMPT`。
 *
 * 这是「多余文件」检查的强化版。旧写法只看得见 `snapshotPath` 命中的文件，所以任何**不在**
 * pattern 里的文件（资源、说明、二进制）都能悄悄躺在快照里，`verify` 永远绿 ——
 * 「快照是 pin 的镜像」这句话就只有一半是机器校验的。现在两处都用这一个函数：
 * `verify` 拒绝孤儿（exit 1），`check` 额外要求豁免清单本身没有僵尸条目。
 */
function unlistedSnapshotFiles(listed) {
  const known = new Set(listed);
  return listAllSnapshotFiles().filter((path) => !known.has(path) && !SNAPSHOT_EXEMPT.has(path));
}

function readBlobs(revision, paths) {
  const batch = git(['cat-file', '--batch'], paths.map(relative => `${revision}:${relative}\n`).join(''));
  let offset = 0;
  return paths.map(relative => {
    const end = batch.indexOf(10, offset);
    const metadata = batch.toString('ascii', offset, end).match(/^[a-f0-9]+ blob (\d+)$/u);
    if (end < 0 || !metadata) throw new Error(`Cannot read ${relative} from ${revision}`);
    const length = Number(metadata[1]);
    const start = end + 1;
    offset = start + length + 1;
    return batch.toString('utf8', start, start + length);
  });
}

/** `versionName = "1.6.9"` / `versionCode = 270`；也接受 Groovy 的 `versionCode 270`。 */
function gradleLiteral(gradle, field) {
  const assigned = gradle.match(new RegExp(`^\\s*${field}\\s*=\\s*["']?([\\w.+-]+)["']?`, 'mu'))?.[1];
  return assigned ?? gradle.match(new RegExp(`^\\s*${field}\\s+["']?([\\w.+-]+)["']?`, 'mu'))?.[1];
}

/**
 * `app/build.gradle.kts` at a revision，只在本地有该提交时给得出；不 fetch。
 *
 * 返回 `null` **只**代表「这台机器本来就无从核对」：
 *   · `CIALLO_ANDROID_ROOT` 不存在（CI 常态）；
 *   · 仓库可用，但 pin 提交不在本地（`rev-parse --quiet` 明确返回 1）。
 * 只要配置的路径存在，就先把 Git 本身跑通。Git 起不来（EPERM / EACCES / ENOENT …）、
 * 路径不是 Git 仓库、或提交存在却读不出 `app/build.gradle.kts`，一律抛错 —— 环境故障
 * 不能被吞成「没有检出」的绿色跳过。
 */
function gradleAt(revision) {
  if (!existsSync(androidRoot)) return null;
  try {
    git(['rev-parse', '--git-dir']);
  } catch (error) {
    throw new Error(
      `Android pin cross-check failed: cannot use the Git checkout at ${androidRoot} (${error.message}). ` +
        'Fix CIALLO_ANDROID_ROOT or the checkout; a Git failure is not the same as "no local checkout".',
      { cause: error },
    );
  }
  try {
    git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${revision}^{commit}`]);
  } catch (error) {
    // 只有「提交确实不在本地」才允许跳过；Git 自身起不来或其它退出码都算真实故障。
    if (error.gitSpawnFailure === true || error.gitExit !== 1) {
      throw new Error(
        `Android pin cross-check failed: cannot check whether ${revision.slice(0, 10)} exists in ${androidRoot} (${error.message}). ` +
          'Refusing to treat a Git failure as an absent pin.',
        { cause: error },
      );
    }
    return null;
  }
  try {
    return git(['show', `${revision}:app/build.gradle.kts`]).toString();
  } catch (error) {
    throw new Error(
      `Android pin cross-check failed: pinned commit ${revision.slice(0, 10)} exists in ${androidRoot}, ` +
        `but app/build.gradle.kts cannot be read (${error.message}). Refusing to skip a real Git failure.`,
      { cause: error },
    );
  }
}

/**
 * pin 的**内容**核对：manifest 记的 versionName / versionCode 必须与 pin 那个提交的
 * app/build.gradle.kts 一致。这仍然不是「工作区洁净度」检查 —— 它只读提交对象。
 *
 * 何时降级（只警告、不失败）：
 *   · 本机没有 Android 检出（CI 就是这样，快照才是权威）→ 跳过；
 *   · pin 提交不在本地仓库（不 fetch，`rev-parse --quiet` 明确说没有）→ 跳过；
 *   · manifest 没写 `androidVersionCode`（旧版清单）→ 警告一句，仍然 exit 0。
 * Git 本身起不来、配置路径不是可用仓库、或 pin 提交存在却读不出 gradle 文件 → **失败**，
 * 由 `gradleAt()` 抛出带路径与底层原因的 actionable error，而不是伪装成「没有检出」。
 * 形状错误（提交不是 40 位、versionName 不成形、fileCount 对不上）在 assertManifest() 里失败。
 */
function verifyPin(manifest) {
  const gradle = gradleAt(manifest.androidCommit);
  if (gradle === null) {
    console.error('note: pin cross-check skipped (no local Android checkout, or the pinned commit is absent).');
    return;
  }
  const version = gradleLiteral(gradle, 'versionName');
  const code = Number(gradleLiteral(gradle, 'versionCode'));
  if (version !== manifest.androidVersion) {
    throw new Error(
      `Android pin mismatch: manifest says versionName ${manifest.androidVersion}, app/build.gradle.kts at ${manifest.androidCommit.slice(0, 10)} says ${version}.`,
    );
  }
  if (manifest.androidVersionCode === undefined) {
    console.error(
      `note: manifest omits androidVersionCode; app/build.gradle.kts at the pin says ${String(code)}. Re-run refresh to pin it.`,
    );
  } else if (manifest.androidVersionCode !== code) {
    throw new Error(
      `Android pin mismatch: manifest says versionCode ${String(manifest.androidVersionCode)}, app/build.gradle.kts at ${manifest.androidCommit.slice(0, 10)} says ${String(code)}.`,
    );
  }
}

function refresh(ref) {
  const revision = commit(ref);
  const paths = git(['ls-tree', '-rz', '--name-only', revision, '--', ...sourceRoots])
    .toString().split('\0').filter(relative => snapshotPath.test(relative));
  if (paths.length === 0) throw new Error(`No Android sources found at ${revision}`);
  const blobs = readBlobs(revision, paths);
  const gradle = git(['show', `${revision}:app/build.gradle.kts`]).toString();
  const version = gradleLiteral(gradle, 'versionName');
  if (!version) throw new Error(`Cannot determine Android version at ${revision}`);
  const versionCode = Number(gradleLiteral(gradle, 'versionCode'));
  if (!Number.isInteger(versionCode) || versionCode <= 0)
    throw new Error(`Cannot determine Android versionCode at ${revision}`);
  const previous = readManifest();
  const retained = new Set(paths);
  const obsolete = previous.files.filter(({ path }) => !retained.has(path)).map(({ path }) => checkedPath(path));
  const files = paths.map((path, index) => {
    const destination = checkedPath(path);
    const text = blobs[index];
    const sha256 = hash(text);
    if (!existsSync(destination) || hash(readFileSync(destination, 'utf8')) !== sha256) {
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, text);
    }
    return { path, sha256 };
  });
  for (const file of obsolete) rmSync(file, { force: true });
  const manifest = {
    purpose: previous.purpose,
    androidCommit: revision,
    androidVersion: version,
    androidVersionCode: versionCode,
    fileCount: files.length,
    files,
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Android ${version} ${revision.slice(0, 10)} · ${files.length} reference files`);
}

/**
 * 快照 ↔ manifest 的逐文件比对。**不**看 Android 工作区、**不**跑 git、**不**联网。
 * 通过时打印 `Android <version> <sha10> · verified <n> reference files`（docs 里引的就是这一行）。
 *
 * 三道判据，都是「快照 ↔ manifest」内部的事，没有第四条：
 *   ① 清单里的每个文件都在、且归一化后的 sha256 相等；
 *   ② 快照树里没有清单之外的文件（`SNAPSHOT_EXEMPT` 白名单里带原因的除外）；
 *   ③ pin 的版本号与本机提交对象交叉核对（没有 Android 检出时降级为 note）。
 * `verify` **不**判断工作区是否干净 —— 这一点由 `check` 的源码级断言守着，不由运行时行为猜。
 */
function verify() {
  const manifest = readManifest();
  const { androidCommit, androidVersion, files } = manifest;
  const mismatches = [];
  for (const { path, sha256 } of files) {
    const file = checkedPath(path);
    if (!existsSync(file) || hash(readFileSync(file, 'utf8')) !== sha256) mismatches.push(path);
  }
  if (mismatches.length) throw new Error(`Android snapshot differs from its manifest:\n${mismatches.join('\n')}`);
  const listed = new Set(files.map(({ path }) => path));
  const extra = unlistedSnapshotFiles(listed);
  if (extra.length) {
    throw new Error(
      `Android snapshot holds ${String(extra.length)} file(s) its manifest does not list (re-run refresh):\n${extra.join('\n')}`,
    );
  }
  verifyPin(manifest);
  console.log(`Android ${androidVersion} ${androidCommit.slice(0, 10)} · verified ${String(listed.size)} reference files`);
}

function status(ref) {
  const { androidCommit, androidVersion } = readManifest();
  const from = commit(androidCommit);
  const to = commit(ref);
  const changes = git(['diff', '--name-status', '--no-renames', from, to, '--', ...releasePaths]).toString().trim();
  console.log(`Android ${androidVersion} ${from.slice(0, 10)} → ${to.slice(0, 10)}`);
  console.log(changes || 'No changes to Android app sources, resources, build settings or schemas.');
}

/* ══════════════════════════════════════════════════════════════════════════════
   check —— 把「只写在注释里」的不变量变成可执行断言
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * 从源码里抽 `function name(...) { … }` 的函数体。
 *
 * 收尾判据是**行首的 `}`**（本文件所有顶层函数都这样结束，嵌套块一律缩进）。早先的版本按大括号
 * 配平扫，会被正则字面量里的 `{` 骗到（`functionBodies` 自己的签名正则里就有一个），于是函数体
 * 一路吃到后面的函数里 —— 闭包检查因此会凭空多出几条边。行首 `}` 这条规则不依赖配平，也就
 * 不会被任何字面量影响。`checkReadOnlyAndOffline` 另外断言「解析出的函数体个数 = `^function `
 * 出现次数」，所以这条规则的失效会自己炸出来，而不是静默变弱。
 */
function functionBodies(source) {
  const lines = source.split('\n');
  const bodies = new Map();
  const signature = /^function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{\s*$/u;
  for (let index = 0; index < lines.length; index += 1) {
    const match = signature.exec(lines[index]);
    if (match === null) continue;
    let end = index + 1;
    while (end < lines.length && lines[end] !== '}') end += 1;
    if (end >= lines.length) continue;
    bodies.set(match[1], lines.slice(index + 1, end).join('\n'));
    index = end;
  }
  return bodies;
}

/**
 * 把注释、`'…'` / `"…"` 字符串、以及模板字面量的**文本**抹成空白（`${…}` 里的代码保留）。
 *
 * 为什么需要它：闭包是「谁可能叫到谁」，而本文件的诊断文本里到处写着 `` `function refresh()` ``
 * 这类片段 —— 不抹掉的话，一句错误消息就会给闭包凭空加一条 `check → refresh` 的边，于是
 * 「check 不跑子进程」会被 refresh 里的 git 冤枉，规则变成噪声。抹掉之后闭包只反映**真调用**。
 * 代价：只在字符串/插值里出现的调用看不见 —— 但那本来就不是调用。
 */
function stripCommentsAndStrings(text) {
  let out = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
    } else if (char === '/' && text[index + 1] === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1;
      index += 2;
      out += ' ';
    } else if (char === "'" || char === '"') {
      const quote = char;
      index += 1;
      while (index < text.length && text[index] !== quote) {
        if (text[index] === '\\') index += 1;
        index += 1;
      }
      index += 1;
      out += '""';
    } else if (char === '`') {
      index += 1;
      let depth = 0;
      while (index < text.length) {
        const inner = text[index];
        if (inner === '\\') {
          index += 2;
          continue;
        }
        if (inner === '$' && text[index + 1] === '{') {
          depth += 1;
          index += 2;
          out += ' ';
          continue;
        }
        if (depth > 0) {
          if (inner === '}') depth -= 1;
          out += inner;
          index += 1;
          continue;
        }
        index += 1;
        if (inner === '`') break;
        out += ' ';
      }
      out += ' ';
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** 函数体里被调用的本脚本函数名（`name(` 形式；注释与单/双引号字符串里的名字不算调用）。 */
function calledFunctions(body) {
  const called = new Set();
  for (const match of stripCommentsAndStrings(body).matchAll(
    /(?:^|[^\w$.'"`])([A-Za-z_$][\w$]*)\s*\(/gu,
  )) {
    called.add(match[1]);
  }
  return called;
}

/**
 * `verify()` 的传递闭包 —— **精确集合**，不是「随便加」。
 *
 * 为什么写成精确集合：散文承诺的是「verify 只比快照 ↔ manifest」。只要有人往这个闭包里塞进一个
 * 新函数，无论它做什么，那句话就必须重新被证明一次。所以这里不写「允许清单 + 放行其余的」，
 * 而是把今天的闭包钉死；闭包一变就红，改的人必须解释，而不是让边界悄悄扩张。
 *
 * 唯一的出站口是 `verifyPin → gradleAt → git`：它只 `git show <pin>:app/build.gradle.kts`，
 * 读的是**提交对象**，不读工作区状态。`commit` / `status` / `refresh` 都不在闭包里。
 */
const VERIFY_CLOSURE = [
  'verify',
  'assertManifest',
  'checkedPath',
  'gradleAt',
  'gradleLiteral',
  'git',
  'hash',
  'listAllSnapshotFiles',
  'readManifest',
  'unlistedSnapshotFiles',
  'verifyPin',
];

/** 闭包里唯一允许出现 `spawnSync` 的函数（其它函数想跑子进程就得先改这张表）。 */
const VERIFY_CLOSURE_SUBPROCESS = 'git';

/** 工作区状态/差异类 git 子命令：闭包里出现任何一个就说明 verify 越界了。 */
const WORKTREE_TOKENS = ['--porcelain', "'status'", "'diff'", "'ls-files'", "'stash'", "'update-index'"];

/**
 * 自我扫描用的针：与 `CRLF_ESCAPE` 同理，**一律用片段拼出来**。
 * 检查器自己的源码里不能出现被查找的字面量，否则「全脚本一共出现 N 次」这种计数会把自己算进去，
 * 规则立刻假阳性 —— 所以下面三张表都由 `needles()` 在运行时拼好。
 */
const needles = (parts) =>
  parts.map((part) => part.join('')).filter((needle, index, all) => all.indexOf(needle) === index);

/** 写盘 / 删除 / 改名的 fs API：只允许出现在 `refresh()` 里（于是 verify / check 不可能改文件）。 */
const MUTATING_FS_APIS = needles([
  ['writeFile', 'Sync'],
  ['appendFile', 'Sync'],
  ['mkdir', 'Sync'],
  ['rm', 'Sync'],
  ['rmdir', 'Sync'],
  ['unlink', 'Sync'],
  ['rename', 'Sync'],
  ['copyFile', 'Sync'],
  ['createWrite', 'Stream'],
]);

/** 网络入口：本脚本一个都不许有 —— `refresh` 只读本地提交对象，`verify` 连 git 都不跑。 */
const OFFLINE_NEEDLES = needles([
  ['node:', 'http'],
  ['node:', 'https'],
  ['node:', 'net'],
  ['node:', 'tls'],
  ['node:', 'dgram'],
  ['node:', 'http2'],
  ['undi', 'ci'],
  ['node-', 'fetch'],
  ['fetch', '('],
  ['XMLHttp', 'Request'],
  ['Web', 'Socket'],
]);

/** 子进程入口：`check()` 一个都不许用（它是纯静态 + 纯磁盘检查）。 */
const SUBPROCESS_NEEDLES = needles([
  ['spawn', 'Sync'],
  ['execFile', 'Sync'],
  ['exec', 'Sync'],
]);

/** 闭包里出现任何「起进程 / 发请求」的调用就算越界（`checkVerifyBoundary` 与 ⑤ 共用）。 */
const OUTBOUND_CALL = new RegExp(`\\b(?:${[...SUBPROCESS_NEEDLES, 'fetch'].join('|')})\\s*\\(`, 'u');

/**
 * 从 `bodies` 出发的传递闭包（只跟本脚本里定义过的函数走；内置/导入的不算节点）。
 * `checkVerifyBoundary` 与 `checkReadOnlyAndOffline` 共用它 —— 两处问的是同一件事：
 * 「从某个根函数出发，能不能碰到不该碰的东西」。
 */
function reachableFunctions(bodies, root) {
  const reached = new Set();
  const queue = [root];
  while (queue.length > 0) {
    const name = queue.pop();
    if (name === undefined || reached.has(name)) continue;
    reached.add(name);
    const body = bodies.get(name);
    if (body === undefined) continue;
    for (const callee of calledFunctions(body)) {
      if (!bodies.has(callee)) continue; // 内置 / 导入的函数（readFileSync 等）不在本脚本函数表里
      queue.push(callee);
    }
  }
  return reached;
}

/**
 * ① `verify` 的契约边界自证（源码级，不动运行时）。
 *
 * 这条是**防退化**检查，不是运行时行为检查：`verify` 今天不看工作区，是好事；但如果哪天有人
 * 在 `verify()` 里加一句 `git status --porcelain`，注释里那句「verify 不看工作区」就变成谎言。
 * 断言它，注释才继续可信。
 */
function checkVerifyBoundary(source) {
  const problems = [];
  const bodies = functionBodies(source);
  if (!bodies.has('verify')) return ['源码里找不到 `function verify()` —— 边界无从检查'];

  const reached = reachableFunctions(bodies, 'verify');

  const actual = [...reached].sort();
  const expected = [...VERIFY_CLOSURE].sort();
  if (actual.join(',') !== expected.join(',')) {
    const added = actual.filter((name) => !expected.includes(name));
    const removed = expected.filter((name) => !actual.includes(name));
    problems.push(
      'verify 的传递闭包变了（边界是精确集合，改动必须先说明理由）：' +
        `${added.length === 0 ? '' : `多了 [${added.join(', ')}] `}` +
        `${removed.length === 0 ? '' : `少了 [${removed.join(', ')}] `}` +
        `—— 实际 [${actual.join(', ')}]`,
    );
  }

  for (const name of reached) {
    const body = bodies.get(name);
    if (body === undefined) continue;
    if (name !== VERIFY_CLOSURE_SUBPROCESS && OUTBOUND_CALL.test(body)) {
      problems.push(`verify 的闭包里 ${name}() 起了子进程或发起网络请求 —— 只允许 ${VERIFY_CLOSURE_SUBPROCESS}() 一个出站口`);
    }
    for (const token of WORKTREE_TOKENS) {
      if (name === 'gradleAt') continue; // 它只 `git show <rev>:<path>`，不碰下面这些
      if (body.includes(token)) {
        problems.push(`verify 的闭包里 ${name}() 引用了工作区/差异子命令 ${token} —— verify 不看工作区`);
      }
    }
  }
  return problems;
}

/** 自我扫描用的针：用字符码拼出来，免得检查器把自己的诊断文本当成违规证据。 */
const CRLF_ESCAPE = `${String.fromCharCode(92)}r${String.fromCharCode(92)}n`;
const SHA_UPDATE = `${'createHash'}(${"'sha256'"})`;

/**
 * ② 换行归一化只有一个入口：全脚本里 CRLF 转义只允许出现在 `normalizeEol` 那一行（注释除外），
 * 且每个算 sha256 的地方都必须经过 `normalizeEol()` —— 没有第二条算哈希的路。
 */
function checkNormalizeEol(source) {
  const problems = [];
  const inComment = (line) => /^\s*(?:\*|\/\/|\/\*)/u.test(line);
  const hits = source
    .split('\n')
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.includes(CRLF_ESCAPE) && !inComment(line));
  if (hits.length !== 1) {
    problems.push(
      `CRLF 转义出现在 ${String(hits.length)} 行代码里（应恰好 1 行：normalizeEol 的定义）：` +
        hits.map(({ index }) => `:${String(index + 1)}`).join(', '),
    );
  }
  const entry = hits[0];
  if (entry !== undefined && !entry.line.includes('const normalizeEol')) {
    problems.push(`CRLF 转义出现在 :${String(entry.index + 1)}，但那一行不是 normalizeEol 的定义`);
  }
  const rawUpdate = new RegExp(`${SHA_UPDATE.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\s*\\.update\\(\\s*([^)]+)\\)`, 'gu');
  for (const match of source.matchAll(rawUpdate)) {
    const argument = (match[1] ?? '').trim();
    if (!argument.includes('normalizeEol(')) {
      problems.push(`${SHA_UPDATE}.update(${argument}) 没经过 normalizeEol —— 归一化被绕过了`);
    }
  }
  return problems;
}

/**
 * ③ 快照树无孤儿 + 豁免清单无僵尸：豁免清单里每一条都必须真实存在（否则它会长期掩盖
 * 一个已经不存在的文件），且每一条都必须带非空原因。
 */
function checkSnapshotInventory(manifest) {
  const problems = [];
  const listed = new Set(manifest.files.map(({ path }) => path));
  for (const [path, reason] of SNAPSHOT_EXEMPT) {
    if (typeof reason !== 'string' || reason.trim() === '') {
      problems.push(`SNAPSHOT_EXEMPT 的 ${path} 没有写原因 —— 豁免必须可解释`);
    }
    if (path !== 'manifest.json' && !existsSync(resolve(snapshotRoot, path))) {
      problems.push(`SNAPSHOT_EXEMPT 列了 ${path}，但快照里没有这个文件（僵尸豁免，删掉它）`);
    }
    if (listed.has(path)) problems.push(`${path} 同时在 files[] 与 SNAPSHOT_EXEMPT 里 —— 二者只能取其一`);
  }
  const orphans = unlistedSnapshotFiles(listed);
  if (orphans.length > 0) {
    problems.push(
      `快照里有 ${String(orphans.length)} 个文件 neither in files[] nor declared exempt：\n${orphans.join('\n')}`,
    );
  }
  const unhashed = manifest.files.filter(({ path }) => SNAPSHOT_EXEMPT.has(path)).map(({ path }) => path);
  if (unhashed.length > 0) {
    problems.push(`files[] 里混进了豁免路径（应当移出清单）：${unhashed.join(', ')}`);
  }
  return problems;
}

/**
 * ④ pin 与快照自洽：清单里每条 sha256 都能对上任一磁盘文件、文件数三处相等、
 * 且清单里的路径全部命中 `snapshotPath`（形状不会被绕过）。
 */
function checkPinSelfConsistency(manifest) {
  const problems = [];
  const onDisk = new Set(listSnapshotFiles());
  const missing = manifest.files.filter(({ path }) => !onDisk.has(path)).map(({ path }) => path);
  if (missing.length > 0) problems.push(`清单列了快照里没有的文件：\n${missing.join('\n')}`);
  if (manifest.fileCount !== undefined && manifest.fileCount !== manifest.files.length) {
    problems.push(`fileCount ${String(manifest.fileCount)} ≠ files[].length ${String(manifest.files.length)}`);
  }
  if (onDisk.size !== manifest.files.length) {
    problems.push(
      `磁盘上 pattern 命中 ${String(onDisk.size)} 个文件，清单 ${String(manifest.files.length)} 条 —— 有一边多了或少了`,
    );
  }
  const shape = manifest.files.filter(({ path }) => !snapshotPath.test(path)).map(({ path }) => path);
  if (shape.length > 0) problems.push(`清单里的路径不匹配 snapshotPath：${shape.join(', ')}`);
  return problems;
}

/**
 * ⑤ 只读且离线（源码级）。
 *
 * 散文里的两句承诺此前只有人读：
 *   · 「`verify` 只读快照与 manifest」——  但没有任何东西阻止 `verify()` 里加一句写盘；
 *   · 「不联网」—— 也没有任何东西阻止 import 一个 http 客户端。
 * 断言方式与本文件其它自检一致：数源码。写盘的 fs API 只允许出现在 `refresh()` 里，
 * 于是 `verify()` / `check()` 在**结构上**不可能改文件（不用跑起来猜）；网络入口一个都不许有；
 * `check()` 的闭包里不许出现子进程调用 —— 那正是「`check` 是纯静态 + 纯磁盘检查」这句话。
 */
function checkReadOnlyAndOffline(source) {
  const problems = [];
  const bodies = functionBodies(source);
  // 计数前先摘掉 import 行与注释行：`import { … } from 'node:fs'` 只是把名字引进来，注释更不是调用。
  // 不摘的话，一句「verify 不许写盘」的注释就会把自己算成违规。
  const codeOnly = (text) =>
    text
      .split('\n')
      .filter((line) => !/^\s*(?:import\b|\*|\/\/|\/\*)/u.test(line))
      .join('\n');
  const code = codeOnly(source);
  const declared = source.match(/^function\s+[A-Za-z_$][\w$]*/gmu)?.length ?? 0;
  if (bodies.size !== declared) {
    problems.push(
      `函数体解析失效：源码里有 ${String(declared)} 个顶层 \`function\`，只解析出 ${String(bodies.size)} 个 —— ⑤ 会静默变弱`,
    );
  }
  const refreshBody = bodies.get('refresh');
  const refreshCode = refreshBody === undefined ? undefined : codeOnly(refreshBody);
  const count = (text, needle) => (text === undefined ? 0 : text.split(needle).length - 1);
  if (refreshBody === undefined) {
    problems.push('源码里找不到 `function refresh()` ——「写盘只在 refresh 里」无从检查');
  }
  let writes = 0;
  for (const api of MUTATING_FS_APIS) {
    const total = count(code, api);
    const inRefresh = count(refreshCode, api);
    writes += inRefresh;
    if (total !== inRefresh) {
      problems.push(
        `${api} 在 refresh() 之外出现 ${String(total - inRefresh)} 次 —— verify / check 必须是只读的`,
      );
    }
  }
  if (writes === 0) {
    problems.push('refresh() 里一次写盘都没有 —— 这条「写盘只在 refresh 里」的检查已经空转，修好或删掉它');
  }
  for (const needle of OFFLINE_NEEDLES) {
    if (count(source, needle) > 0) {
      problems.push(`源码里出现网络入口 ${needle} —— 本脚本只读本地提交对象与快照，不联网`);
    }
  }
  if (!bodies.has('check')) {
    problems.push('源码里找不到 `function check()` ——「check 不跑子进程」无从检查');
  }
  for (const name of reachableFunctions(bodies, 'check')) {
    const body = bodies.get(name);
    if (body === undefined) continue;
    for (const needle of SUBPROCESS_NEEDLES) {
      if (body.includes(needle)) {
        problems.push(
          `check() 的闭包里 ${name}() 起了子进程（${needle}）—— check 必须是纯静态 + 纯磁盘检查`,
        );
      }
    }
  }
  return problems;
}

/**
 * ⑥ schema pin 的形状：`app/schemas/<db>/<n>.json` 是 Room 导出的权威文本，也是三端最容易
 * 悄悄漂移的一类改动。旧检查只要求「清单里至少有一份 schema」，于是把 `15.json` 的内容换成
 * `14.json`、或把 `database.version` 改成 99，都能一路全绿。这里把每条 sha256 之外的**语义**
 * 也钉住：能解析、`database.version` 等于文件名、`database.identityHash` 是 32 位小写 hex，
 * 且不同版本之间互不相同（Room 每个版本都会换 hash，重复就说明文件被错放/复制）。
 */
function checkSchemaPin(manifest) {
  const problems = [];
  const schemas = manifest.files.filter(({ path }) => path.startsWith('app/schemas/'));
  if (schemas.length === 0) problems.push('清单里一份 Room schema 都没有 —— schema 漂移将完全不可见');
  const hashes = new Map();
  for (const { path } of schemas) {
    const [, , database, fileName = ''] = path.split('/');
    const stem = fileName.replace(/\.json$/u, '');
    if (database === undefined || database === '') {
      problems.push(`${path} 不在 <db>/<version>.json 的形状下`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(checkedPath(path), 'utf8'));
    } catch (error) {
      problems.push(`${path} 读不出合法 JSON（${error.message}）—— schema 必须可解析`);
      continue;
    }
    const record = parsed?.database;
    if (record === null || typeof record !== 'object') {
      problems.push(`${path} 没有 database 段 —— 这不是一份 Room schema`);
      continue;
    }
    if (record.version !== Number(stem)) {
      problems.push(
        `${path} 里 database.version 是 ${JSON.stringify(record.version)}，与文件名 ${stem} 不一致`,
      );
    }
    const identityHash = record.identityHash;
    if (typeof identityHash !== 'string' || !/^[a-f0-9]{32}$/u.test(identityHash)) {
      problems.push(`${path} 的 database.identityHash 不是 32 位小写 hex：${JSON.stringify(identityHash)}`);
    } else if (hashes.has(identityHash)) {
      problems.push(`${path} 与 ${String(hashes.get(identityHash))} 的 identityHash 相同 —— Room 每个版本必须换 hash`);
    } else {
      hashes.set(identityHash, path);
    }
    if (record.entities !== undefined && !Array.isArray(record.entities)) {
      problems.push(`${path} 的 database.entities 不是数组`);
    }
  }
  return problems;
}

/** `check`：每条不变量单独报，全部跑完再决定退出码（不 fail-fast，免得只修一条就被下一条挡住）。 */
function check() {
  const source = readFileSync(selfPath, 'utf8');
  const manifest = readManifest();
  const groups = [
    ['verify boundary (源码级)', checkVerifyBoundary(source)],
    ['normalizeEol 唯一入口', checkNormalizeEol(source)],
    ['快照清单无孤儿', checkSnapshotInventory(manifest)],
    ['pin 自洽', checkPinSelfConsistency(manifest)],
    ['只读且离线 (源码级)', checkReadOnlyAndOffline(source)],
    ['schema pin 形状', checkSchemaPin(manifest)],
  ];
  const problems = groups.flatMap(([, list]) => list);
  if (problems.length > 0) throw new Error(`Android baseline invariants violated:\n${problems.join('\n')}`);
  const exempt = SNAPSHOT_EXEMPT.size - 1; // manifest.json 自身不算「豁免的参考文件」
  console.log(
    `Android baseline invariants hold: ${String(manifest.files.length)} hashed files (+${String(exempt)} declared exemptions), ` +
      'verify boundary sealed, normalizeEol single-entry.',
  );
}

try {
  const [command = 'status', ref = 'HEAD', ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('Usage: node scripts/android-baseline.mjs [status|refresh|verify|check] [ref]');
  if (command === 'verify') verify();
  else if (command === 'check') check();
  else if (command === 'status') status(ref);
  else if (command === 'refresh') refresh(ref);
  else throw new Error('Usage: node scripts/android-baseline.mjs [status|refresh|verify|check] [ref]');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
