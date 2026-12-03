// @vitest-environment node
/**
 * iosVersionSync.test.ts —— iOS 原生版本号必须由 Android pin 的 manifest 单向驱动。
 *
 * 背景（审计发现）：`project.pbxproj` 里还钉着 1.6.9 / 270，而
 * `tests/reference/android/manifest.json` 已经是 1.6.13 / 275。版本号散落在两侧
 * 就会再次漂移，所以把「谁说了算」变成可机器校验的契约：
 *
 *   ① 真工程：pbxproj 的每个 MARKETING_VERSION / CURRENT_PROJECT_VERSION 都等于
 *      manifest 的 androidVersion / androidVersionCode；Debug / Release 各一份；
 *   ② 同步脚本只改这两个字段的值，保留 CRLF、引号风格、缩进、行内注释和用户自己的
 *      build setting —— 不重写整个原生工程；
 *   ③ 数值来自 manifest（合成 9.8.7 / 12345），不是脚本里的第二份硬编码；
 *   ④ `--check` 遇到旧值 / 缺字段时 exit 1 且**不写盘**。
 *
 * 合成工程只写 `.tmp/iosVersionSync/**`（`.tmp/` 已在 .gitignore 内），
 * 绝不改 `ios/App/App.xcodeproj/project.pbxproj` 或 `tests/reference/android/**`。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'sync-ios-version.mjs');
const MANIFEST_PATH = path.join(ROOT, 'tests', 'reference', 'android', 'manifest.json');
const PBXPROJ_PATH = path.join(ROOT, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
const TMP_ROOT = path.join(ROOT, '.tmp', 'iosVersionSync');

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

interface Manifest {
  androidCommit: string;
  androidVersion: string;
  androidVersionCode: number;
}

function run(args: string[]): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function readManifest(file: string = MANIFEST_PATH): Manifest {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;
}

/** 从 pbxproj 文本里独立提取版本字段（不 import 被测脚本，避免同义反复）。 */
function versionsIn(text: string): { marketing: string[]; build: string[] } {
  const marketing: string[] = [];
  const build: string[] = [];
  const pattern =
    /^[ \t]*(MARKETING_VERSION|CURRENT_PROJECT_VERSION)[ \t]*=[ \t]*(?:"([^"\r\n]*)"|([^;\r\n]*?))[ \t]*;/gmu;
  for (const match of text.matchAll(pattern)) {
    const key = match[1];
    const value = (match[2] ?? match[3] ?? '').trim();
    if (key === 'MARKETING_VERSION') marketing.push(value);
    else build.push(value);
  }
  return { marketing, build };
}

const FIXTURE = [
  '// !$*UTF8*$!',
  '{',
  '\tarchiveVersion = 1;',
  '\tobjects = {',
  '\t\tAAAA /* Debug */ = {',
  '\t\t\tisa = XCBuildConfiguration;',
  '\t\t\tbuildSettings = {',
  '\t\t\t\tCODE_SIGN_STYLE = Automatic;',
  '\t\t\t\tCURRENT_PROJECT_VERSION = 270;',
  '\t\t\t\tMARKETING_VERSION = 1.6.9; // 旧 pin，等脚本替换',
  '\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";',
  '\t\t\t};',
  '\t\t\tname = Debug;',
  '\t\t};',
  '\t\tBBBB /* Release */ = {',
  '\t\t\tisa = XCBuildConfiguration;',
  '\t\t\tbuildSettings = {',
  '\t\t\t\tCURRENT_PROJECT_VERSION = "270";',
  '\t\t\t\tMARKETING_VERSION = "1.6.9";',
  '\t\t\t\tUSER_EDIT = keep-me;',
  '\t\t\t};',
  '\t\t\tname = Release;',
  '\t\t};',
  '\t};',
  '}',
  '',
].join('\r\n');

/** 同步后应得到的文本：只有四个值变化，CRLF / 引号 / 注释 / USER_EDIT 全部原样。 */
const SYNCED_FIXTURE = FIXTURE.replace(
  '\t\t\t\tCURRENT_PROJECT_VERSION = 270;',
  '\t\t\t\tCURRENT_PROJECT_VERSION = 12345;',
)
  .replace(
    '\t\t\t\tMARKETING_VERSION = 1.6.9; // 旧 pin，等脚本替换',
    '\t\t\t\tMARKETING_VERSION = 9.8.7; // 旧 pin，等脚本替换',
  )
  .replace(
    '\t\t\t\tCURRENT_PROJECT_VERSION = "270";',
    '\t\t\t\tCURRENT_PROJECT_VERSION = "12345";',
  )
  .replace('\t\t\t\tMARKETING_VERSION = "1.6.9";', '\t\t\t\tMARKETING_VERSION = "9.8.7";');

function writeSynthetic(name: string, pbxproj = FIXTURE): { pbxproj: string; manifest: string } {
  const dir = path.join(TMP_ROOT, name);
  fs.mkdirSync(dir, { recursive: true });
  const pbxprojPath = path.join(dir, 'project.pbxproj');
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(pbxprojPath, pbxproj, 'utf8');
  fs.writeFileSync(
    manifestPath,
    `${JSON.stringify(
      {
        purpose: 'synthetic ios version sync fixture',
        androidCommit: '0123456789abcdef0123456789abcdef01234567',
        androidVersion: '9.8.7',
        androidVersionCode: 12345,
        fileCount: 0,
        files: [],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  return { pbxproj: pbxprojPath, manifest: manifestPath };
}

beforeAll(() => {
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  fs.mkdirSync(TMP_ROOT, { recursive: true });
});

describe('真工程 · pbxproj 与 Android pin 单向一致', () => {
  it('Debug / Release 的版本字段都等于 manifest，且没有第三份硬编码', () => {
    const manifest = readManifest();
    const { marketing, build } = versionsIn(fs.readFileSync(PBXPROJ_PATH, 'utf8'));

    expect(marketing).toHaveLength(2);
    expect(build).toHaveLength(2);
    expect(new Set(marketing)).toEqual(new Set([manifest.androidVersion]));
    expect(new Set(build)).toEqual(new Set([String(manifest.androidVersionCode)]));
    expect(`${marketing[0] ?? ''} (${build[0] ?? ''})`).toBe(
      `${manifest.androidVersion} (${String(manifest.androidVersionCode)})`,
    );
  });

  it('--check 对真工程 exit 0，并在 stdout 报出 manifest 的版本', () => {
    const manifest = readManifest();
    const result = run(['--check']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `${manifest.androidVersion} (${String(manifest.androidVersionCode)})`,
    );
    expect(result.stdout).toContain(manifest.androidCommit.slice(0, 10));
  });
});

describe('同步脚本 · 只改值，不重写原生工程', () => {
  it('按 manifest 同步（9.8.7 / 12345），保留 CRLF、引号、缩进、注释与用户 setting', () => {
    const paths = writeSynthetic('sync-preserves');
    const result = run(['--manifest', paths.manifest, '--pbxproj', paths.pbxproj]);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(fs.readFileSync(paths.pbxproj, 'utf8')).toBe(SYNCED_FIXTURE);
    expect(versionsIn(SYNCED_FIXTURE)).toEqual({
      marketing: ['9.8.7', '9.8.7'],
      build: ['12345', '12345'],
    });

    // 幂等：第二次同步不再改字节，只报告 already in sync。
    const again = run(['--manifest', paths.manifest, '--pbxproj', paths.pbxproj]);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('already in sync');
    expect(fs.readFileSync(paths.pbxproj, 'utf8')).toBe(SYNCED_FIXTURE);
  });

  it('--check 遇到旧值 exit 1、不写盘，并同时报出实际值与期望值', () => {
    const paths = writeSynthetic('check-stale');
    const result = run(['--check', '--manifest', paths.manifest, '--pbxproj', paths.pbxproj]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('1.6.9');
    expect(result.stderr).toContain('9.8.7');
    expect(result.stderr).toContain('270');
    expect(result.stderr).toContain('12345');
    expect(fs.readFileSync(paths.pbxproj, 'utf8')).toBe(FIXTURE);
  });

  it('缺字段时同步脚本拒绝猜测并保持文件原样', () => {
    const broken = FIXTURE.replace('\t\t\t\tMARKETING_VERSION = 1.6.9; // 旧 pin，等脚本替换\r\n', '');
    const paths = writeSynthetic('missing-key', broken);
    const result = run(['--manifest', paths.manifest, '--pbxproj', paths.pbxproj]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('找不到 MARKETING_VERSION');
    expect(fs.readFileSync(paths.pbxproj, 'utf8')).toBe(broken);
  });
});
