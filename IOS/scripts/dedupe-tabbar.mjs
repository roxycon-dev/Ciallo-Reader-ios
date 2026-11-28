/**
 * `dedupe-tabbar.mjs` —— 删掉 `theme.css` 里**已被 home.css 取代**的旧 Dock 规则。
 *
 * 背景：同一条选择器在多个文件里被定义过，后加载的覆盖前面的 —— 于是
 * 「改了 home.css 的 Kotlin 值、截出来还是旧样子」。
 * 构建产物里 `.glass-tabbar` 有 4 条规则，最后生效的那条仍是
 * `rgba(var(--home-primary-rgb), …)` 的薄荷绿渐变。
 *
 * 权威定义只留一处：`home.css`（已逐值对照 AppBottomTabBar.kt:196/198/204/309/313-315/320/339-352）。
 * `theme.css` 的这份是 1.6.0 之前的旧 Dock（68px 高 / 999px 胶囊 / 主色渐变），
 * 整块删除；`.app-tabbar-item` 等子规则若在 theme.css 里也有一份，一并删除，
 * 统一由 home.css 提供。
 *
 * 用法：node scripts/dedupe-tabbar.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'src', 'styles', 'theme.css');
const WRITE = process.argv.includes('--write');

const text = fs.readFileSync(target, 'utf8');
const lines = text.split('\n');

/** 找出 `selector {` 起始的完整规则块 [start, end]。 */
function findRuleBlock(selectorPattern) {
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (!t.endsWith('{')) continue;
    const sel = t.slice(0, -1).trim();
    if (!selectorPattern.test(sel)) continue;
    let depth = 0;
    for (let j = i; j < lines.length; j += 1) {
      for (const ch of lines[j]) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
      }
      if (depth === 0) return { start: i, end: j, selector: sel };
    }
  }
  return null;
}

/**
 * 要删的规则（theme.css 内的旧 Dock 层）。
 * 判断依据：这些选择器在 home.css 里都有逐值对照 AppBottomTabBar.kt 的版本。
 */
const PATTERNS = [
  /^\.glass-tabbar$/,
  /^\.app-tabbar-indicator$/,
  /^\.app-tabbar-item$/,
  /^\.app-tabbar-item--selected$/,
  /^\.app-tabbar-item--unselected$/,
  /^\.app-tabbar-icon$/,
  /^\.app-tabbar-item--selected \.app-tabbar-icon$/,
  /^\.app-tabbar-label$/,
  /^\.app-tabbar-label--hidden$/,
  /^\.app-tabbar-badge$/,
  /^\.app-tabbar-badge--empty$/,
  /^\.app-tabbar-shell$/,
];

const blocks = [];
for (const pattern of PATTERNS) {
  const block = findRuleBlock(pattern);
  if (block !== null) blocks.push(block);
}

/** 附带删除紧邻其上的「该规则的注释块」（连续 `/* … *​/` 或 `//` 行）。 */
function withLeadingComments(block) {
  let start = block.start;
  while (start > 0) {
    const prev = lines[start - 1].trim();
    if (prev === '' ) break;
    if (prev.endsWith('*/') || prev.startsWith('*') || prev.startsWith('/*') || prev.startsWith('//')) {
      start -= 1;
      continue;
    }
    break;
  }
  return { start, end: block.end };
}

const ranges = blocks.map(withLeadingComments).sort((a, b) => b.start - a.start);

console.log(`找到 ${String(ranges.length)} 条待删规则：`);
for (const r of ranges) {
  console.log(`  ${String(r.start + 1)}–${String(r.end + 1)}  ${lines[r.start].trim().slice(0, 70)}`);
}

const out = [...lines];
for (const r of ranges) out.splice(r.start, r.end - r.start + 1);

const removed = lines.length - out.length;
console.log(`\n共删除 ${String(removed)} 行`);

if (WRITE) {
  /**
   * 在删除位置留一条指引，避免后来者以为「这里缺了规则」。
   */
  out.push(
    '',
    '/* ═══════════════════════════════════════════════════════════════════════════',
    '   ⚠️ 底部 Dock（.glass-tabbar / .app-tabbar-*）的**唯一权威定义在 home.css** ——',
    '   那里逐值对照 AppBottomTabBar.kt:196（56/52dp）、:198（28dp 圆角）、',
    '   :309（blur 16dp）、:313-315（panel@.70/.78）、:320（ink@.12 描边）、',
    '   :339-352（整高胶囊指示块）、:468-472（21dp 图标）、:540-545（9sp 标签）。',
    '   2026-11-24 删除了本文件里的旧版重复定义（68dp 高 / 999px 胶囊 / 主色渐变），',
    '   因为它在构建产物里排在 home.css 之后、把 Kotlin 值全部覆盖掉了。',
    '   新规则请只加在 home.css。',
    '   ═══════════════════════════════════════════════════════════════════════════ */',
    '',
  );
  fs.writeFileSync(target, out.join('\n'), 'utf8');
  console.log('OK   已落盘');
} else {
  console.log('（未加 --write，未落盘）');
}
