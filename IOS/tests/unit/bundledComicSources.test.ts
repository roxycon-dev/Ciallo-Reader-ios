import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { BUNDLED_REPO_ASSET_FILES } from '@platform/jsSourceAssembly';
import { JsSourceRepo } from '@core/source/js/jsSourceRepo';

/**
 * 包内漫画源资产的**完整性门禁**。
 *
 * 为什么要门禁：`public/js_repo/` 是 `scripts/vendor-comic-sources.mjs` 生成的产物，
 * 而 `jsSourceAssembly.ts` 里的 `BUNDLED_REPO_FILES` 是**手写**的资产清单
 * （`ASSETS` 要预先读进内存，运行时才 `readAsset`，所以不能靠 index.json 动态决定）。
 * 两处一旦不同步，就会出现「脚本在磁盘上、但没被读进 assets」→ 源静默缺失，
 * 而报错只发生在运行时、且被 try/catch 吞成一条 warn。
 *
 * 本文件钉住三件事：
 *   ① index.json 里每一条都有对应脚本文件，且文件不是 HTML 错误页；
 *   ② 手写清单与 index.json 逐条相等（多一个、少一个都红）；
 *   ③ 每条脚本都能通过 `jsSourceRepo.validScript` 同口径的长度/形态检查。
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const REPO_DIR = path.join(ROOT, 'public', 'js_repo');

describe('包内漫画源资产完整性', () => {
  const indexPath = path.join(REPO_DIR, 'index.json');

  it('index.json 存在且是非空数组', () => {
    expect(existsSync(indexPath), 'public/js_repo/index.json 缺失（跑 node scripts/vendor-comic-sources.mjs）').toBe(true);
    const meta = JSON.parse(readFileSync(indexPath, 'utf8')) as unknown;
    expect(Array.isArray(meta)).toBe(true);
    expect((meta as unknown[]).length).toBeGreaterThan(0);
  });

  it('手写资产清单与 index.json 逐条相等（多/少都红）', () => {
    const meta = JSON.parse(readFileSync(indexPath, 'utf8')) as { fileName: string }[];
    const fromIndex = meta.map((item) => item.fileName).sort();
    const fromCode = [...BUNDLED_REPO_ASSET_FILES].sort();
    expect(fromCode).toEqual(fromIndex);
  });

  it('每个脚本都存在、不是 HTML 错误页、长度过 validScript 门槛', () => {
    const meta = JSON.parse(readFileSync(indexPath, 'utf8')) as { fileName: string; key: string }[];
    const broken: string[] = [];
    for (const item of meta) {
      const file = path.join(REPO_DIR, item.fileName);
      if (!existsSync(file)) { broken.push(`${item.fileName}: 文件不存在`); continue; }
      const body = readFileSync(file, 'utf8');
      // 与 jsSourceRepo.validScript 同口径：>=1024 字符且不以 '<' 开头。
      if (body.length < 1024) broken.push(`${item.fileName}: 只有 ${body.length} 字符`);
      else if (body.trimStart().startsWith('<')) broken.push(`${item.fileName}: 是 HTML 错误页`);
    }
    expect(broken).toEqual([]);
  });
});

const KOTLIN_JS_REPO = readFileSync(
  path.join(ROOT, 'tests/reference/android/app/src/main/java/com/example/source/js/JsSourceRepo.kt'),
  'utf8',
);
const KOTLIN_EXCLUDED_KEYS = new Set(
  [...(/private val EXCLUDED_KEYS = setOf\(([\s\S]*?)\n {4}\)/.exec(KOTLIN_JS_REPO)?.[1] ?? '')
    .replace(/\/\/.*$/gm, '').matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? ''),
);
const KOTLIN_LOCAL_EXTRAS = [...(
  /private val LOCAL_EXTRA_SOURCES = listOf\(([\s\S]*?)\n {4}\)/.exec(KOTLIN_JS_REPO)?.[1] ?? ''
).matchAll(/Triple\("([^"]+)",\s*"([^"]+)",\s*"([^"]+)"\)/g)]
  .map((match) => ({ key: match[1] ?? '', name: match[2] ?? '', fileName: match[3] ?? '' }));
const upstreamIndexPath = process.env.CIALLO_UPSTREAM_SOURCE_CATALOG_PATH;

function readBundleIndex(): { key: string; fileName: string; version: string }[] {
  return (JSON.parse(readFileSync(path.join(REPO_DIR, 'index.json'), 'utf8')) as Record<string, unknown>[])
    .map((row) => ({
      key: typeof row['key'] === 'string' ? row['key'] : '',
      fileName: typeof row['fileName'] === 'string' ? row['fileName'] : '',
      version: typeof row['version'] === 'string' ? row['version'] : '0',
    }));
}

function androidIndex(value: unknown): { key: string; fileName: string; version: string }[] {
  if (!Array.isArray(value)) throw new Error('上游 index.json 不是数组');
  const seen = new Set<string>();
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const row = entry as Record<string, unknown>;
    const key = typeof row['key'] === 'string' ? row['key'] : '';
    const fileName = typeof row['fileName'] === 'string' ? row['fileName'] : '';
    const version = typeof row['version'] === 'string' ? row['version'] : '0';
    if (key.trim() === '' || fileName.trim() === '' || KOTLIN_EXCLUDED_KEYS.has(key)) return [];
    if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..') || !fileName.endsWith('.js')) return [];
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key, fileName, version }];
  }).sort((a, b) => a.key.localeCompare(b.key));
}

describe('Android 源目录与本地 extras 对齐', () => {
  it('本地 extras 与 Kotlin 一致、文件存在，且与包内源 key 不重复', () => {
    expect(JsSourceRepo.LOCAL_EXTRA_SOURCES.map(([key, name, fileName]) => ({ key, name, fileName }))).toEqual(KOTLIN_LOCAL_EXTRAS);
    expect(KOTLIN_LOCAL_EXTRAS.map((extra) => extra.fileName).filter((fileName) => !existsSync(path.join(ROOT, 'public', 'js_extra', fileName)))).toEqual([]);
    const keys = [...readBundleIndex().map((record) => record.key), ...KOTLIN_LOCAL_EXTRAS.map((extra) => extra.key)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.skipIf(upstreamIndexPath === undefined)('上游 index 与包内/运行时目录一致', () => {
    const raw = readFileSync(upstreamIndexPath ?? '', 'utf8');
    const upstream = androidIndex(JSON.parse(raw) as unknown);
    const bundle = [...readBundleIndex()].sort((a, b) => a.key.localeCompare(b.key));
    const runtime = JsSourceRepo.parseIndex(raw)
      .map(({ key, fileName, version }) => ({ key, fileName, version }))
      .sort((a, b) => a.key.localeCompare(b.key));
    expect(bundle).toEqual(upstream);
    expect(runtime).toEqual(upstream);
  });
});
