// @vitest-environment node
/**
 * androidBaselineParityScope.test.ts —— `scripts/parityScope.mjs` 的退出码与 `--json` 形状契约。
 *
 * 「三端更新便宜」在今天等于三句话，这个文件把每一句都变成断言：
 *   ① `parityScope <prevTag> <pin> --json` 的形状是文档写的那一份：顶层
 *      `android` / `summary` / `areas` / `actionRequired` / `otherChanges`；
 *      `areas` 与 `actionRequired` **恒为数组**（空区间就是 `[]`，不是缺字段）；
 *   ② ACTION REQUIRED 的三条判据就是文档写的那三条 —— 未映射（`mapped === false`）、
 *      声明仍为 `gap`（`gaps.length > 0`）、没有测试读这份 Kotlin（`tests.length === 0`），
 *      且与 `file.actionable` 严格等价（删除项除外）；
 *   ③ `--strict` 的退出码与 `actionRequired` 空不空完全同源：有 → 2，空 → 0；
 *      空区间的文本输出必须含 `Nothing to do.`。
 *
 * 都是只读子进程：脚本不 fetch、不改 index、不写任何文件（`parityMatrix.mjs` 的文档生成
 * 在 main-guard 里，被 import 时不跑）。
 *
 * 需要同级 Android 检出（`../novel-reader`）与 `v1.6.8` 标签才有真实区间可跑；
 * 没有检出时（CI 默认）区间类断言自动跳过，形状类断言仍然跑 `pin..pin` 这个空区间。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'parityScope.mjs');
const MANIFEST_PATH = path.join(ROOT, 'tests', 'reference', 'android', 'manifest.json');
const ANDROID_ROOT = path.resolve(ROOT, '..', 'novel-reader');

/** 上一个 Android 发布标签：`v1.6.9` 就是 pin 自己，往回收一格才是一段真实区间。 */
const PREV_TAG = 'v1.6.8';

interface AreaFile {
  status: string;
  path: string;
  kotlinRel: string;
  mapped: boolean;
  iosOwners: string[];
  iosOwnersWithoutImporter: string[];
  tests: string[];
  testSource: string;
  gaps: string[];
  actionable: boolean;
  reasons: string[];
}

interface Area {
  area: string;
  files: AreaFile[];
}

interface ActionRequired {
  status: string;
  path: string;
  kotlinRel: string;
  area: string;
  kind: string;
  mapped: boolean;
  iosOwners: string[];
  tests: string[];
  gaps: string[];
  next: string[];
}

interface Payload {
  android: {
    root: string;
    from: string;
    to: string;
    pinned: { commit: string; version?: string } | null;
  };
  summary: {
    productionFiles: number;
    areas: string[];
    actionable: number;
    otherChanges: number;
  };
  areas: Area[];
  actionRequired: ActionRequired[];
  otherChanges: unknown[];
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(args: string[]): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

const PIN_COMMIT = (JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as { androidCommit: string })
  .androidCommit;

function resolves(ref: string): boolean {
  if (!fs.existsSync(ANDROID_ROOT)) return false;
  return (
    spawnSync('git', ['-C', ANDROID_ROOT, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
      encoding: 'utf8',
    }).status === 0
  );
}

const HAS_RANGE = resolves(PREV_TAG) && resolves(PIN_COMMIT);

/* ══════════════════════════════════════════════════════════════════════════════
   ① `--json` 的形状
   ══════════════════════════════════════════════════════════════════════════════ */

describe('--json 的形状是契约', () => {
  it('空区间（pin..pin）：四个顶层键都在，areas/actionRequired 是 [] 而不是缺字段', () => {
    const result = run([PIN_COMMIT, PIN_COMMIT, '--json']);
    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout) as Payload;
    expect(Object.keys(payload).sort()).toEqual(
      ['actionRequired', 'android', 'areas', 'otherChanges', 'summary'].sort(),
    );
    expect(payload.areas).toEqual([]);
    expect(payload.actionRequired).toEqual([]);
    expect(payload.otherChanges).toEqual([]);
    expect(payload.summary).toEqual({ productionFiles: 0, areas: [], actionable: 0, otherChanges: 0 });
    expect(payload.android.from).toBe(PIN_COMMIT);
    expect(payload.android.to).toBe(PIN_COMMIT);
  });

  it('空区间的文本输出含 `Nothing to do.`，exit 0（`--strict` 下也是 0）', () => {
    const plain = run([PIN_COMMIT, PIN_COMMIT]);
    expect(plain.code).toBe(0);
    expect(plain.stdout).toContain('Nothing to do.');
    const strict = run([PIN_COMMIT, PIN_COMMIT, '--strict']);
    expect(strict.code).toBe(0);
    expect(strict.stdout).toContain('Nothing to do.');
  });

  it.skipIf(!HAS_RANGE)(`${PREV_TAG}..pin：areas 是数组、每项 { area, files[] }，summary 与内容自洽`, () => {
    const result = run([PREV_TAG, PIN_COMMIT, '--json']);
    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout) as Payload;

    expect(Array.isArray(payload.areas)).toBe(true);
    expect(Array.isArray(payload.actionRequired)).toBe(true);
    expect(payload.android.to).toBe(PIN_COMMIT);
    expect(payload.android.from).not.toBe(payload.android.to);
    expect(payload.android.pinned).not.toBeNull();
    expect(payload.android.pinned?.commit).toBe(PIN_COMMIT);

    const listed = payload.areas.map((area) => area.area);
    expect(listed).toEqual(payload.summary.areas);
    expect(listed).toEqual([...listed].sort());

    const flat = payload.areas.flatMap((area) => area.files);
    expect(payload.summary.productionFiles).toBe(flat.length);
    expect(flat.length).toBeGreaterThan(0);
    for (const area of payload.areas) {
      expect(typeof area.area).toBe('string');
      expect(area.files.length).toBeGreaterThan(0);
      for (const file of area.files) {
        expect(file.path).toBe(`app/src/main/java/${file.kotlinRel}`);
        expect(typeof file.mapped).toBe('boolean');
        expect(typeof file.actionable).toBe('boolean');
        expect(Array.isArray(file.gaps)).toBe(true);
        expect(Array.isArray(file.tests)).toBe(true);
      }
    }
    expect(payload.summary.actionable).toBe(payload.actionRequired.length);
    expect(payload.summary.otherChanges).toBe(payload.otherChanges.length);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② ACTION REQUIRED 的三条判据
   ══════════════════════════════════════════════════════════════════════════════ */

describe('ACTION REQUIRED = 未映射 ∪ 仍有 gap ∪ 没有测试读这份 Kotlin', () => {
  it.skipIf(!HAS_RANGE)('actionRequired 与 file.actionable 是两个同源视图（集合相等）', () => {
    const payload = JSON.parse(run([PREV_TAG, PIN_COMMIT, '--json']).stdout) as Payload;
    const flat = payload.areas.flatMap((area) => area.files);
    const actionable = new Set(flat.filter((file) => file.actionable).map((file) => file.kotlinRel));
    const listed = new Set(payload.actionRequired.map((file) => file.kotlinRel));
    expect([...listed].sort()).toEqual([...actionable].sort());
  });

  it.skipIf(!HAS_RANGE)('每条 actionRequired 至少命中一条判据，且判据与 actionable 严格等价', () => {
    const payload = JSON.parse(run([PREV_TAG, PIN_COMMIT, '--json']).stdout) as Payload;
    const flat = payload.areas.flatMap((area) => area.files);

    for (const file of payload.actionRequired) {
      const criteria = {
        unmapped: file.mapped === false,
        hasGap: file.gaps.length > 0,
        noTest: file.tests.length === 0,
      };
      expect({
        rel: file.kotlinRel,
        hits: Object.values(criteria).some(Boolean),
      }).toEqual({ rel: file.kotlinRel, hits: true });
      expect(Array.isArray(file.next)).toBe(true);
      expect(file.next.length).toBeGreaterThan(0);
    }

    // 反向：判定函数必须恰好是那三条的析取，没有第四条隐藏判据。
    for (const file of flat) {
      if (file.status === 'D') continue; // 删除项只提示、不判失败
      const expected = file.mapped === false || file.gaps.length > 0 || file.tests.length === 0;
      expect({ rel: file.kotlinRel, actionable: file.actionable }).toEqual({
        rel: file.kotlinRel,
        actionable: expected,
      });
    }
  });

  it.skipIf(!HAS_RANGE)('「只按文件名命中」与「未被 import」只提示，不进 ACTION REQUIRED', () => {
    const payload = JSON.parse(run([PREV_TAG, PIN_COMMIT, '--json']).stdout) as Payload;
    const flat = payload.areas.flatMap((area) => area.files);
    const weak = flat.filter((file) => file.testSource === 'discovered-weak');
    for (const file of weak) expect(file.actionable).toBe(false);
    const unwiredOnly = flat.filter(
      (file) =>
        file.iosOwnersWithoutImporter.length > 0 &&
        file.mapped &&
        file.gaps.length === 0 &&
        file.tests.length > 0,
    );
    for (const file of unwiredOnly) expect(file.actionable).toBe(false);
  });

  it.skipIf(!HAS_RANGE)('文本段的 `ACTION REQUIRED (n)` 与 JSON 的 n、与逐条清单一致', () => {
    const text = run([PREV_TAG, PIN_COMMIT]).stdout;
    const payload = JSON.parse(run([PREV_TAG, PIN_COMMIT, '--json']).stdout) as Payload;
    const match = /ACTION REQUIRED \((\d+)\)/u.exec(text);
    if (payload.actionRequired.length === 0) {
      expect(match).toBeNull();
      return;
    }
    expect(match?.[1]).toBe(String(payload.actionRequired.length));
    for (const file of payload.actionRequired) {
      expect(text).toContain(`${file.status} ${file.kotlinRel}`);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ --strict 退出码与 actionRequired 空不空严格同源
   ══════════════════════════════════════════════════════════════════════════════ */

describe('--strict：有 actionable 就 2，没有就 0', () => {
  it.skipIf(!HAS_RANGE)('退出码 = actionRequired 非空 ? 2 : 0，且 --json 下 stdout 仍是纯 JSON', () => {
    const json = run([PREV_TAG, PIN_COMMIT, '--json']);
    const payload = JSON.parse(json.stdout) as Payload;
    const expected = payload.actionRequired.length > 0 ? 2 : 0;

    const strictJson = run([PREV_TAG, PIN_COMMIT, '--strict', '--json']);
    expect(strictJson.code).toBe(expected);
    // strict 不能污染 stdout：仍然能整体解析，且内容与不带 --strict 时一致。
    expect(JSON.parse(strictJson.stdout)).toEqual(payload);

    const strictText = run([PREV_TAG, PIN_COMMIT, '--strict']);
    expect(strictText.code).toBe(expected);
    expect(strictText.stdout).toContain(summaryLine(payload));
  });

  it.skipIf(!HAS_RANGE)('非 strict 时永远 0（未映射项不会让普通调用失败）', () => {
    const json = run([PREV_TAG, PIN_COMMIT, '--json']);
    expect(json.code).toBe(0);
    const payload = JSON.parse(json.stdout) as Payload;
    if (payload.actionRequired.length === 0) return;
    expect(run([PREV_TAG, PIN_COMMIT]).code).toBe(0);
  });

  it('参数错（缺一个 ref）→ exit 1 并打用法，不是 2', () => {
    const result = run([PREV_TAG]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Usage: node scripts/parityScope.mjs');
  });

  it('解析不了的 ref → exit 1', () => {
    const result = run(['no-such-tag-xyz', PIN_COMMIT]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Cannot resolve Android ref');
  });
});

/** 收尾行里与计数有关的那一段：`<ready>/<total> changed production file(s) need no new mapping`。 */
function summaryLine(payload: Payload): string {
  const ready = payload.summary.productionFiles - payload.actionRequired.length;
  return `${String(ready)}/${String(payload.summary.productionFiles)} changed production file(s) need no new mapping`;
}
