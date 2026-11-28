import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-screens-8-13.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';
const before = [
  '  if (!injected.ok) throw new Error(injected.error);',
  '  await page.waitForTimeout(4500);',
  '  return injected;',
].join(eol);
if (!s.includes(before)) throw new Error('inject tail anchor missing');
const after = [
  '  if (!injected.ok) throw new Error(injected.error);',
  '  await page.waitForTimeout(4500);',
  '  /*',
  '   * 导入后**核实书库真的落库**：`injected.count` 只说明 DataTransfer 里装了几个 File，',
  '   * 不代表解析成功（新增的第 4 本漫画曾经让整批导入静默失败，后续 5 屏全部报',
  '   * 「未进入阅读器 / 未找到听书入口 / 书库为空」，而 `count: 4` 一直显示「成功」）。',
  '   */',
  '  const library = await page.evaluate(async () => {',
  "    const mod = await import('/src/ui/state/appStore.ts');",
  '    const store = mod.useAppStore;',
  '    if (!store.getState().libraryReady) await store.getState().loadLibrary();',
  '    const books = store.getState().books ?? [];',
  '    return books.map((b) => ({ title: b.title, type: b.contentType, chapters: b.totalChapters }));',
  '  });',
  '  if (library.length === 0) {',
  "    throw new Error('导入后书库仍为空（解析失败，不是 DataTransfer 的问题）');",
  '  }',
  '  return { ...injected, library };',
].join(eol);
s = s.replace(before, after);
writeFileSync(f, s, 'utf8');
console.log('library check added');
