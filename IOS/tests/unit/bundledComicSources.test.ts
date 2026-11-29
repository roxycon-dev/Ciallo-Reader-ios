import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { BUNDLED_REPO_ASSET_FILES } from '@platform/jsSourceAssembly';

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