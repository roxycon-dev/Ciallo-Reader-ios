#!/usr/bin/env node
/**
 * sync-ios-version.mjs —— 用 Android 只读 pin 的版本号同步 / 核对 iOS 原生工程。
 *
 * 唯一权威来源是 `tests/reference/android/manifest.json` 的
 * `androidVersion` / `androidVersionCode`。iOS 工程里真正写版本号的只有
 * `ios/App/App.xcodeproj/project.pbxproj` 的两个 build setting：
 *
 *   MARKETING_VERSION        ← androidVersion
 *   CURRENT_PROJECT_VERSION  ← androidVersionCode
 *
 * `Info.plist` 用的是 `$(MARKETING_VERSION)` / `$(CURRENT_PROJECT_VERSION)`，
 * 因此不存在第二份常量。改 pin 之后跑一次本脚本即可，不要再手改 pbxproj。
 *
 * 用法：
 *   node scripts/sync-ios-version.mjs           # 同步（只改上面两个字段的值）
 *   node scripts/sync-ios-version.mjs --check   # 只核对，不写盘；不一致 exit 1
 *   node scripts/sync-ios-version.mjs --manifest <path> --pbxproj <path>
 *
 * 为什么按行替换而不是重写整个 pbxproj：
 *   pbxproj 是原生工程文件，里面混着 Xcode / 用户 / 其它工具留下的配置。
 *   这里只替换 `KEY = value;` 里的 value，保留缩进、引号风格、行尾（CRLF / LF）、
 *   行内注释以及所有其它 setting；值没变时一个字节都不写。
 *
 * 本脚本不跑 git、不联网，也不读 manifest / pbxproj 之外的文件。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_MANIFEST = path.join(ROOT, 'tests', 'reference', 'android', 'manifest.json');
const DEFAULT_PBXPROJ = path.join(ROOT, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');

const VERSION_NAME = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u;

/**
 * 一行一个 build setting。八个捕获组：
 *   1 缩进 / 2 key / 3 `=` 两侧空白 / 4 双引号内的值 / 5 未加引号的值 /
 *   6 `;` 前空白 + `;` / 7 `;` 后行内注释或空白 / 8 CR（保留 CRLF）
 * 只匹配行首的这两个 key，不会碰注释里出现的同名文字。
 */
const SETTING_LINE =
  /^([ \t]*)(MARKETING_VERSION|CURRENT_PROJECT_VERSION)([ \t]*=[ \t]*)(?:"([^"\r\n]*)"|([^;\r\n]*?))([ \t]*;)([^\r\n]*?)(\r?)$/gmu;

const SETTING_NAMES = ['MARKETING_VERSION', 'CURRENT_PROJECT_VERSION'];
/** Debug / Release 各一份；少一份就会写出「一个配置还是旧版本」的工程。 */
const REQUIRED_OCCURRENCES = 2;

const USAGE = `用法：
  node scripts/sync-ios-version.mjs                         同步 manifest → pbxproj
  node scripts/sync-ios-version.mjs --check                 只核对，不写盘
  node scripts/sync-ios-version.mjs --manifest <path> --pbxproj <path>`;

/** 相对路径展示（保持 Windows 上也可读）；不在 cwd 下就原样返回。 */
function displayPath(file) {
  const relative = path.relative(process.cwd(), file);
  return relative === '' ? file : relative.split(path.sep).join('/');
}

/** 读 manifest 并校验版本字段；坏数据必须在写 pbxproj 之前失败。 */
export function readExpectedVersion(manifestPath = DEFAULT_MANIFEST) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`无法读取 Android manifest ${displayPath(manifestPath)}：${error.message}`);
  }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`${displayPath(manifestPath)} 不是 JSON 对象。`);
  }
  if (typeof manifest.androidVersion !== 'string' || !VERSION_NAME.test(manifest.androidVersion)) {
    throw new Error(
      `${displayPath(manifestPath)} 的 androidVersion 必须是 1.6.11 这样的版本号，实际是 ${JSON.stringify(
        manifest.androidVersion,
      )}。`,
    );
  }
  if (!Number.isInteger(manifest.androidVersionCode) || manifest.androidVersionCode <= 0) {
    throw new Error(
      `${displayPath(manifestPath)} 的 androidVersionCode 必须是正整数，实际是 ${JSON.stringify(
        manifest.androidVersionCode,
      )}。`,
    );
  }
  return {
    version: manifest.androidVersion,
    code: manifest.androidVersionCode,
    commit: typeof manifest.androidCommit === 'string' ? manifest.androidCommit : 'unknown',
  };
}

/** 从 pbxproj 文本里收集这两个 setting 的所有出现。 */
function collectSettings(text) {
  const found = [];
  const pattern = new RegExp(SETTING_LINE.source, SETTING_LINE.flags);
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const [, , key = '', , quoted, bare] = match;
    found.push({
      key,
      value: (quoted ?? bare ?? '').trim(),
      line: text.slice(0, match.index).split('\n').length,
    });
  }
  return found;
}

/** 只改值的替换；返回替换后的文本与每个 key 的出现次数。 */
function rewriteSettings(text, expected) {
  const counts = { MARKETING_VERSION: 0, CURRENT_PROJECT_VERSION: 0 };
  const rewritten = text.replace(
    SETTING_LINE,
    (match, indent, key, equals, quoted, bare, semicolon, tail, cr) => {
      if (!(key in counts)) return match;
      counts[key] += 1;
      const value = key === 'MARKETING_VERSION' ? expected.version : String(expected.code);
      // 原本加引号就继续加引号，原本不加就不加；不引入新的格式变化。
      const rendered = quoted === undefined ? value : `"${value}"`;
      return `${indent}${key}${equals}${rendered}${semicolon}${tail}${cr}`;
    },
  );
  return { text: rewritten, counts };
}

/** 构造一致的 drift 报错；check 与 sync 的写前/写后复核共用。 */
function versionProblems(settings, expected, pbxprojPath) {
  const problems = [];
  for (const key of SETTING_NAMES) {
    const want = key === 'MARKETING_VERSION' ? expected.version : String(expected.code);
    const entries = settings.filter((entry) => entry.key === key);
    if (entries.length === 0) {
      problems.push(`${displayPath(pbxprojPath)} 里找不到 ${key}（应为 ${want}）`);
      continue;
    }
    if (entries.length !== REQUIRED_OCCURRENCES) {
      problems.push(
        `${displayPath(pbxprojPath)} 找不到 ${key} 的完整成对定义（出现 ${String(
          entries.length,
        )} 次，应为 ${String(REQUIRED_OCCURRENCES)} 次：Debug / Release 各一份，均为 ${want}）`,
      );
    }
    for (const entry of entries) {
      if (entry.value !== want) {
        problems.push(
          `${displayPath(pbxprojPath)}:${String(entry.line)} ${key} = ${JSON.stringify(
            entry.value,
          )}，应为 ${JSON.stringify(want)}`,
        );
      }
    }
  }
  if (problems.length === 0) return [];
  return [
    `iOS 原生版本号与 Android pin 不一致（Android ${expected.version} (${String(expected.code)})，` +
      `commit ${expected.commit.slice(0, 10)}）：`,
    ...problems.map((problem) => `  - ${problem}`),
    `运行 node scripts/sync-ios-version.mjs 同步，或检查 manifest 是否刚刷新过。`,
  ];
}

/** 只核对，不写盘。 */
export function checkVersion(pbxprojPath = DEFAULT_PBXPROJ, expected = readExpectedVersion()) {
  const source = readFileSync(pbxprojPath, 'utf8');
  const problems = versionProblems(collectSettings(source), expected, pbxprojPath);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return expected;
}

/** 同步：先确认两个 key 都存在，再替换；写盘前复核替换结果，出错不落盘。 */
export function syncVersion(pbxprojPath = DEFAULT_PBXPROJ, expected = readExpectedVersion()) {
  const source = readFileSync(pbxprojPath, 'utf8');
  const { text, counts } = rewriteSettings(source, expected);
  const missing = SETTING_NAMES.filter((key) => counts[key] === 0);
  if (missing.length > 0) {
    throw new Error(
      `${displayPath(pbxprojPath)} 里找不到 ${missing.join(' / ')} —— 拒绝猜测原生工程结构，未写盘。`,
    );
  }
  // 两个 key 必须成对出现（Debug / Release 各一份）。只缺其中一处时 counts 仍非 0，
  // 若放行就会写出「一个配置还是旧版本」的工程，所以这里按出现次数对齐来拒绝。
  const incomplete = SETTING_NAMES.filter((key) => counts[key] !== REQUIRED_OCCURRENCES);
  if (incomplete.length > 0) {
    throw new Error(
      `${displayPath(pbxprojPath)} 找不到 ${incomplete
        .map((key) => `${key}（出现 ${String(counts[key])} 次，应为 ${String(REQUIRED_OCCURRENCES)} 次）`)
        .join(' / ')} —— 两个字段必须成对（Debug / Release 各一份），未写盘。`,
    );
  }

  const problems = versionProblems(collectSettings(text), expected, pbxprojPath);
  if (problems.length > 0) {
    throw new Error(`同步后的复核失败，未写盘：\n${problems.join('\n')}`);
  }

  const changed = text !== source;
  if (changed) writeFileSync(pbxprojPath, text, 'utf8');
  return { expected, changed, counts };
}

function parseArgs(argv) {
  const options = {
    check: false,
    help: false,
    manifestPath: DEFAULT_MANIFEST,
    pbxprojPath: DEFAULT_PBXPROJ,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check') options.check = true;
    else if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--manifest') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error('--manifest 需要一个路径');
      options.manifestPath = path.resolve(value);
      index += 1;
    } else if (arg === '--pbxproj') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error('--pbxproj 需要一个路径');
      options.pbxprojPath = path.resolve(value);
      index += 1;
    } else throw new Error(`未知参数：${arg}\n${USAGE}`);
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const expected = readExpectedVersion(options.manifestPath);
  const pin = `Android ${expected.version} (${String(expected.code)}) · ${expected.commit.slice(0, 10)}`;
  if (options.check) {
    checkVersion(options.pbxprojPath, expected);
    console.log(`iOS pbxproj ${expected.version} (${String(expected.code)}) · ${pin} · in sync`);
    return;
  }

  const result = syncVersion(options.pbxprojPath, expected);
  console.log(
    `iOS pbxproj ${expected.version} (${String(expected.code)}) · ${pin} · ` +
      (result.changed ? 'updated' : 'already in sync'),
  );
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
