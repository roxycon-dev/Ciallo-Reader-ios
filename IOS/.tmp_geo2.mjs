import { readFileSync, writeFileSync } from 'node:fs';
const f = '.tmp_geo.mjs';
let s = readFileSync(f, 'utf8');
// 用 store 直接导入（幂等）：若库空则导入，否则跳过
s = s.replace(
  "await page.evaluate(() => { window.__lastFileInput = null; });\nconst chip = page.getByRole('button', { name: '导入新书' });\nif (await chip.count() > 0) await chip.first().click();",
  [
    "const hasBooks = await page.evaluate(async () => {",
    "  const mod = await import('/src/ui/state/appStore.ts');",
    "  const st = mod.useAppStore.getState();",
    "  if (!st.libraryReady) await st.loadLibrary();",
    "  return (mod.useAppStore.getState().books ?? []).length;",
    "});",
    "console.log('existing books:', hasBooks);",
    "await page.evaluate(() => { window.__lastFileInput = null; });",
    "if (hasBooks === 0) {",
    "  const chip = page.getByRole('button', { name: '导入新书' });",
    "  if (await chip.count() > 0) await chip.first().click();",
    "}",
  ].join('\n'),
);
s = s.replace(
  "  input.files = t.files; input.dispatchEvent(new Event('change', { bubbles: true }));\n}, payloads);",
  "  if (!input) return;\n  input.files = t.files; input.dispatchEvent(new Event('change', { bubbles: true }));\n}, payloads);",
);
writeFileSync(f, s, 'utf8');
console.log('patched');
