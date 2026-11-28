/**
 * `settingsorder.mjs` —— 把设置页的分节顺序改成 Android `SettingsTabScreen.kt` 的顺序。
 *
 * Android（`SettingsTabScreen.kt:309-430`）：
 *   01 / APPEARANCE「外观与主题」  ← L309-310 `WenkuSectionHeader("01","APPEARANCE",…)`
 *     · 主题配色方案（L313-318）
 *     · 自定义卡片参数（L321-326）
 *   书库与发现 → 发现设置（L330-338）
 *   开屏海报设置（L342-…）
 *   软件背景设置（L423-…）
 *
 * iOS 当前是：开屏海报 → 软件背景 → 外观与主题 → 书库与发现（完全错位）。
 *
 * 块边界按「注释行 + 紧随的完整 JSX 元素」硬编码，并在落盘前做**行数守恒**与
 * `GlassCard` 开闭配平自检 —— 上一版用粗略区间把 JSX 切断了。
 *
 * 用法：node scripts/settingsorder.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'src', 'ui', 'pages', 'SettingsPage.tsx');
const WRITE = process.argv.includes('--write');

const lines = fs.readFileSync(file, 'utf8').split('\n');

const find = (needle, from = 0) => {
  const index = lines.indexOf(lines.find((l, i) => i >= from && l.includes(needle)));
  return index;
};

const marker = (needle) => {
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes(needle)) return i;
  }
  return -1;
};

const splashMark = marker('Section 1: Splash Poster');
const softMark = marker('Section: 软件背景设置');
const appearMark = marker('Section: 外观与主题');
const orientMark = marker('Section: 屏幕方向');

if ([splashMark, softMark, appearMark, orientMark].some((i) => i < 0)) {
  console.error('区块标记未全部找到，中止', { splashMark, softMark, appearMark, orientMark });
  process.exit(1);
}

/**
 * 「外观与主题 + 书库与发现」= [appearMark, orientMark)
 * 「开屏海报 + 软件背景」      = [splashMark, appearMark)
 * 目标顺序：外观块在前，海报块在后。
 */
const blockA = lines.slice(appearMark, orientMark); // 外观 + 书库与发现
const blockB = lines.slice(splashMark, appearMark); // 开屏海报 + 软件背景
const head = lines.slice(0, splashMark);
const tail = lines.slice(orientMark);

const result = [...head, ...blockA, ...blockB, ...tail];

/* ── 自检 1：行数守恒 ── */
if (result.length !== lines.length) {
  console.error(`行数不守恒：${String(lines.length)} → ${String(result.length)}`);
  process.exit(1);
}

/* ── 自检 2：GlassCard 开闭配平 ── */
const balance = result.reduce((acc, l) => {
  const opens = (l.match(/<GlassCard(?![A-Za-z])/g) ?? []).length;
  const closes = (l.match(/<\/GlassCard>/g) ?? []).length;
  return acc + opens - closes;
}, 0);
if (balance !== 0) {
  console.error(`GlassCard 不配平：${String(balance)}`);
  process.exit(1);
}

/* ── 自检 3：顺序符合预期 ── */
const order = ['Section: 外观与主题', 'Section: 书库与发现', 'Section 1: Splash Poster', 'Section: 软件背景设置']
  .map((needle) => result.findIndex((l) => l.includes(needle)));
const ascending = order.every((value, index) => index === 0 || (value > order[index - 1] && value >= 0));
if (!ascending) {
  console.error('顺序自检失败：', order);
  process.exit(1);
}

const headerIndex = result.findIndex((l) => l.includes('SettingsTabScreen.kt visuals'));
if (headerIndex >= 0) {
  result[headerIndex] =
    `${result[headerIndex]}\n   分节顺序逐条照 Kotlin SettingsTabScreen.kt:309-430：APPEARANCE「外观与主题」→` +
    '「书库与发现」→「开屏海报设置」→「软件背景设置」（此前 iOS 把开屏海报排在最前，与 Android 错位）。';
}

if (WRITE) fs.writeFileSync(file, result.join('\n'), 'utf8');
console.log(`块 A（外观与主题 + 书库与发现）= ${String(blockA.length)} 行`);
console.log(`块 B（开屏海报 + 软件背景）   = ${String(blockB.length)} 行`);
console.log(WRITE ? 'OK   已落盘' : '（未加 --write，未落盘）');
