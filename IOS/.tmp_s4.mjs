import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-all.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  "  await page.evaluate(() => { window.__lastFileInput = null; });",
  "  const chipImport = page.getByRole('button', { name: '导入新书' });",
  "  const emptyImport = page.locator('.hp-empty__import');",
  '  try {',
  '    if ((await emptyImport.count()) > 0) await emptyImport.first().click();',
  "    else if ((await chipImport.count()) > 0) await chipImport.first().click();",
  "    else return { imported: 0, reason: '未找到导入入口' };",
  '  } catch {',
  "    return { imported: 0, reason: '导入入口不可点' };",
  '  }',
].join(eol);
if (!s.includes(before)) throw new Error('seedLibrary anchor missing');

/**
 * 空态入口 `.hp-empty__import` 是**等出来的**：`loadLibrary()` 异步完成后空态才挂载。
 * 上一版直接 `count()` 拿到 0，于是静默跳过导入 —— 表现是「截图里书架是空的」
 * 而脚本不报错（`home-seeded` 曾经一路显示「成功」）。
 *
 * 同时补上「书库真的落库」的核实：`DataTransfer.count` 只说明装了几个 File。
 */
const after = [
  "  await page.evaluate(() => { window.__lastFileInput = null; });",
  "  const emptyImport = page.locator('.hp-empty__import');",
  "  const chipImport = page.getByRole('button', { name: '导入新书' });",
  '  /*',
  '   * 空态入口是**等出来的**（`loadLibrary()` 完成后空态才挂载）。最多等 10 s。',
  '   * 上一版直接 `count()` 拿到 0 就 `return`，于是静默跳过导入，',
  '   * 截图里书架是空的而脚本一路显示「成功」。',
  '   */',
  '  let entry = null;',
  '  for (let i = 0; i < 100 && entry === null; i += 1) {',
  '    if ((await emptyImport.count()) > 0) entry = emptyImport.first();',
  '    else if ((await chipImport.count()) > 0) entry = chipImport.first();',
  '    else await page.waitForTimeout(100);',
  '  }',
  "  if (entry === null) return { imported: 0, reason: '10s 内未出现导入入口' };",
  '  try {',
  '    await entry.click();',
  '  } catch {',
  "    return { imported: 0, reason: '导入入口不可点' };",
  '  }',
].join(eol);
s = s.replace(before, after);

// 注入后加书库核实
const beforeVerify = [
  "  if (!injected.ok) return { imported: 0, reason: injected.error };",
  '  await page.waitForTimeout(5000);',
  '  return { imported: injected.count };',
].join(eol);
if (!s.includes(beforeVerify)) throw new Error('verify anchor missing');
const afterVerify = [
  "  if (!injected.ok) return { imported: 0, reason: injected.error };",
  '  await page.waitForTimeout(5000);',
  '  /* 核实真的落库（`count` 只说明装了几个 File）。 */',
  '  const books = await page.evaluate(async () => {',
  "    const mod = await import('/src/ui/state/appStore.ts');",
  '    const store = mod.useAppStore;',
  '    if (!store.getState().libraryReady) await store.getState().loadLibrary();',
  '    return (store.getState().books ?? []).map((b) => b.title);',
  '  });',
  '  return { imported: books.length, titles: books, reason: books.length === 0 ? \'导入后书库仍为空\' : undefined };',
].join(eol);
s = s.replace(beforeVerify, afterVerify);

writeFileSync(f, s, 'utf8');
console.log('capture-all seedLibrary fixed');
