import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-all.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// (a) captureOne 接收 payloads，并在跳过 onboarding 后导入样书
const beforeSig = 'async function captureOne(browser, screen) {';
if (!s.includes(beforeSig)) throw new Error('sig anchor');
s = s.replace(beforeSig, 'async function captureOne(browser, screen, payloads) {');

const beforeHook = [
  '    const context = await browser.newContext({ ...devices[\'iPhone 14 Pro\'] });',
  '    const page = await context.newPage();',
].join(eol);
if (!s.includes(beforeHook)) throw new Error('context anchor');
s = s.replace(beforeHook, [
  "    const context = await browser.newContext({ ...devices['iPhone 14 Pro'] });",
  '    const page = await context.newPage();',
  '    await installFileInputHook(page);',
].join(eol));

// (b) 跳过 onboarding 之后、切 Tab 之前导入
const beforeSeed = [
  '      if (screen.nav.startsWith(\'tab:\')) {',
  '        const label = screen.nav.slice(4);',
].join(eol);
if (!s.includes(beforeSeed)) throw new Error('tab anchor');
s = s.replace(beforeSeed, [
  '      /*',
  '       * 与 Android 侧同一批样书（见 `SEED_BOOKS` 的注释）：`03-home` 的 Δ212 是内容差异，',
  '       * 「Android 有 10 本、iOS 空书架」，不是渲染差异。导入之后两侧才有可比性。',
  '       */',
  '      const seeded = await seedLibrary(page, payloads);',
  "      if (screen.nav.startsWith('tab:')) {",
  '        const label = screen.nav.slice(4);',
].join(eol));

// (c) 返回值里带 seeded
s = s.replace(
  '        attempt,' + eol + '      };',
  '        attempt,' + eol + '        seeded,' + eol + '      };',
);
writeFileSync(f, s, 'utf8');
console.log('captureOne wired');
