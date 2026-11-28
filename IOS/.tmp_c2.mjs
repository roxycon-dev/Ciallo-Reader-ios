import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-screens-8-13.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

// 1) seed 列表加 Android 那本漫画
const beforeSeed = "  path.resolve(root, '..', '.tmp', 'books', 'Ciallo Comic Demo.cbz'),";
if (!s.includes(beforeSeed)) throw new Error('seed anchor missing');
s = s.replace(beforeSeed, beforeSeed + eol +
  "  // Android 模拟器上那本漫画的原文件（`adb pull /sdcard/Download/…`）——" + eol +
  '  // 让 `12-comic` 的页面区也能对拍（上一轮两侧是不同漫画，Δ 无意义）。' + eol +
  "  path.resolve(root, '..', '.tmp', 'books', 'Pepper and Carrot - Potion of Flight.cbz'),");

// 2) 漫画默认选它（书名去掉扩展名）
const beforePref = [
  "    const preferred = wanted === 'comic'",
  "      ? 'Ciallo Comic Demo'",
  "      : (globalThis.process?.env?.CAPTURE_BOOK ?? 'Ciallo Listening Demo');",
].join(eol);
if (!s.includes(beforePref)) throw new Error('preferred anchor missing');
const afterPref = [
  '    /**',
  '     * 漫画侧默认取 **Android 模拟器上同一本**（`Pepper and Carrot - Potion of Flight`）。',
  '     *',
  '     * 上一轮两侧是不同漫画（Android 的 Pepper and Carrot vs iOS 的 `Ciallo Comic Demo.cbz`',
  '     * 三格测试图），页面区 Δ 读的是「两张不同的画」，无论多少都没意义。',
  '     * `CAPTURE_COMIC` 环境变量可覆盖。',
  '     */',
  "    const preferred = wanted === 'comic'",
  "      ? (globalThis.process?.env?.CAPTURE_COMIC ?? 'Pepper and Carrot - Potion of Flight')",
  "      : (globalThis.process?.env?.CAPTURE_BOOK ?? 'Ciallo Listening Demo');",
].join(eol);
s = s.replace(beforePref, afterPref);

// 3) enterReader 的漫画候选标题也改
s = s.replace(
  "        () => page.locator('.hp-book-card').filter({ hasText: 'Ciallo Comic Demo' }).first(),",
  "        () => page.locator('.hp-book-card').filter({ hasText: 'Pepper and Carrot' }).first(),",
);
writeFileSync(f, s, 'utf8');
console.log('capture-screens-8-13 patched');
