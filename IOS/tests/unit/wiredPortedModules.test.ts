import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * 「移植品存在但零生产调用方」的回归门禁。
 *
 * 这类缺口的特征是：**移植文件本身是好的、测试也是绿的**，但它没有任何生产代码在调用，
 * 于是行为完全没生效。PORT_STATUS 里 `genericCoverLoader.ts` 就挂在这条上：
 * `GenericCoverLoader.kt`（49 行）的移植完成、8 条 parity 测试全绿，
 * 可 `buildGenericCoverHeaders` 在 `src/` 内零调用 —— 封面请求不带 Android 那个
 * 验证过的 UA。
 *
 * 本文件钉住它：`src/` 里必须有非自身的文件 import 这两个符号。
 * 只查 import 语句（文本级），不判断调用点是否在热路径 —— 那需要 AST，
 * 收益不抵复杂度；「有没有接线」这个最粗的事实已经能挡住本次这类回归。
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SRC = path.join(ROOT, 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

/** 该符号是否被 `src/` 里**非定义文件**的模块 import 过。 */
function hasProductionImporter(symbol: string, definingFile: string): string[] {
  const importerPattern = new RegExp(String.raw`import[^;]*\b${symbol}\b[^;]*from`, 'm');
  const found = [];
  for (const file of walk(SRC)) {
    if (path.resolve(file) === path.resolve(definingFile)) continue;
    const text = readFileSync(file, 'utf8');
    if (importerPattern.test(text)) found.push(path.relative(ROOT, file));
  }
  return found;
}

describe('移植品必须有生产调用方', () => {
  const cases = [
    {
      symbol: 'buildGenericCoverHeaders',
      defining: path.join(SRC, 'core', 'library', 'genericCoverLoader.ts'),
      why: 'GenericCoverLoader.kt L29-43 的 OkHttp interceptor：补 Cookie、补 Android 验证过的 UA',
    },
    {
      // 只钉**对外入口**：`GenericCoverLoader.get()`（Kotlin L18-22 的单例）。
      // `buildGenericCoverLoader` 是它的内部实现，由单例调用 —— 要求生产代码直接
      // import 内部实现属于过度约束，会把「接线正确」也判红（本轮踩过一次）。
      symbol: 'GenericCoverLoader',
      defining: path.join(SRC, 'core', 'library', 'genericCoverLoader.ts'),
      why: 'Kotlin L18-22 `fun get(context)` 的单例入口',
    },
  ];

  for (const item of cases) {
    it(`${item.symbol} 在 src/ 内有生产调用方（${item.why}）`, () => {
      const importers = hasProductionImporter(item.symbol, item.defining);
      expect(
        importers,
        `${item.symbol} 只有测试在调用 —— 移植品存在但行为没生效。\n` +
          `需要在生产代码里接线（参考 src/ui/hooks/useSourceCover.ts 的 coverHeadersFor）。`,
      ).not.toEqual([]);
    });
  }

  it('负例：伪造一个没人 import 的符号必须被抓到（证明检查不是空转）', () => {
    const importers = hasProductionImporter('__noSuchSymbolAnywhere__', path.join(SRC, 'core', 'library', 'genericCoverLoader.ts'));
    expect(importers).toEqual([]);
  });
});