/**
 * 白色使用点语义分类器（一次性分析工具，供 codemod 决策用）。
 *
 * 输出 `.tmp/white-classes.json`：每处白色声明 + 判定类别 + 该类别对应的 Kotlin 出处。
 * 类别定义见 `src/core/wenku/themeCssVars.ts` 顶部注释（第 1/2/3 类）。
 *
 * 用法：node scripts/classify-white.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');

/** 选择器/属性名里出现这些词 ⇒ 文字压在图片/海报/深色块上，白是「内容层白」。 */
const ON_MEDIA = [
  'hero',
  'cover',
  'poster',
  'vinyl',
  'pola',
  'badge',
  'rank',
  'thumb',
  'banner',
  'backdrop',
  'overlay',
  'scrim',
  'splash',
  'mascot',
  'avatar',
  'chip',
];

/** 选择器里出现这些词 ⇒ 该白是「拨钮/滑块拇指/勾选」等控件实体，两套主题都用白。 */
const CONTROL_SOLID = ['thumb', 'check', 'switch', 'slider', 'knob', 'handle', 'dot'];

/** 选择器里出现这些词 ⇒ 该白是「纸张/面板/卡片」的底色。 */
const SURFACE = [
  'page',
  'sheet',
  'card',
  'panel',
  'surface',
  'dialog',
  'popover',
  'menu',
  'list',
  'row',
  'input',
  'field',
  'bar',
  'header',
  'nav',
  'tab',
  'toast',
  'tooltip',
];

const WHITE = /#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)|(?<![-a-z.])white\b/i;

function alphaOf(value) {
  const rgba = /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)/i.exec(value);
  if (rgba !== null) return Number(rgba[1]);
  return 1;
}

function classify({ prop, selector, value, dark }) {
  const sel = selector.toLowerCase();
  const val = value.toLowerCase();
  const alpha = alphaOf(value);

  // 1) 「半透明白压在内容图上」——Android 用 Color.White.copy(alpha=…) 的那些点。
  if (ON_MEDIA.some((k) => sel.includes(k)) && alpha < 1) return 'content-white';
  if (ON_MEDIA.some((k) => sel.includes(k)) && /^(color|fill|stroke)$/.test(prop)) return 'content-white';

  // 2) 控件实体白（拨钮、勾选、滑块气泡）。
  if (CONTROL_SOLID.some((k) => sel.includes(k)) && /background|color|border/.test(prop)) {
    if (/thumb|knob|handle/.test(sel)) return 'control-white';
  }
  if (/check/.test(sel) && /color|background/.test(prop)) return 'control-white';

  // 3) 阴影/发光 —— ink 的 alpha 档。
  if (prop === 'box-shadow' || prop === 'text-shadow' || prop === 'stroke' || prop === 'fill') {
    return 'ink-alpha';
  }

  // 4) 底色。
  if (prop === 'background' || prop === 'background-color') {
    if (SURFACE.some((k) => sel.includes(k))) return alpha >= 0.99 ? 'panel-solid' : 'panel-alpha';
    return alpha >= 0.99 ? 'panel-solid' : 'panel-alpha';
  }

  // 5) 边框。
  if (prop.startsWith('border')) return 'outline';

  // 6) 文字。
  if (prop === 'color') {
    if (alpha >= 0.99) return 'ink-solid';
    return 'ink-alpha';
  }

  // 7) 其余（变量定义等）。
  if (prop.startsWith('--')) {
    if (/bg|surface|paper|panel|card/.test(prop)) return alpha >= 0.99 ? 'panel-solid' : 'panel-alpha';
    if (/ink|text|fg|on-/.test(prop)) return 'ink-solid';
    if (/border|outline|stroke|divider/.test(prop)) return 'outline';
    return 'panel-alpha';
  }
  return 'unknown';
}

/** 类别 → Kotlin 权威出处。 */
const KOTLIN_REF = {
  'panel-solid': 'WenkuTokens.kt:33 PanelLight / :39 PanelDark（Theme.kt:82 surface）',
  'panel-alpha': 'WenkuGlass.kt:157 colors.panel.copy(alpha)',
  'ink-solid': 'WenkuTokens.kt:35 InkLight / :44 InkDark（Theme.kt:84 onSurface）',
  'ink-alpha': 'WenkuGlass.kt:143 colors.ink.copy(alpha)',
  outline: 'WenkuTokens.kt:260 亮色 Color(0xFFD9D5CA) / :43 OutlineDark',
  'content-white': 'Color.White.copy(alpha) —— 压在封面/海报上的内容层白，两套主题一致',
  'control-white': 'WenkuGlass.kt:604-614 胶囊/控件实体色，两套主题一致',
};

const rows = [];
for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
  const lines = fs.readFileSync(path.join(stylesDir, file), 'utf8').split(/\r?\n/);
  let selector = '';
  let inDark = false;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.includes('{')) {
      selector = trimmed.replace(/\{$/, '').trim();
      if (selector.startsWith("[data-theme='dark']")) inDark = true;
      else if (selector.startsWith(':root') || /^[.:#a-z@]/.test(selector)) {
        if (!/^\s/.test(line) && !selector.includes('dark')) inDark = false;
      }
    }
    if (trimmed.startsWith('}')) inDark = false;
    if (!WHITE.test(line)) return;
    if (/white-space/i.test(line)) return;
    if (!trimmed.includes(':')) return;
    if (trimmed.startsWith('/*') || trimmed.startsWith('*')) return;
    const ci = trimmed.indexOf(':');
    const prop = trimmed.slice(0, ci).trim().toLowerCase();
    const value = trimmed.slice(ci + 1).replace(/;.*$/, '').trim();
    if (!WHITE.test(value)) return;
    const cls = classify({ prop, selector, value, dark: inDark });
    rows.push({ file, line: index + 1, selector, prop, value, dark: inDark, cls, kotlin: KOTLIN_REF[cls] ?? '未定' });
  });
}

fs.mkdirSync(path.join(root, '.tmp'), { recursive: true });
fs.writeFileSync(path.join(root, '.tmp', 'white-classes.json'), JSON.stringify(rows, null, 1), 'utf8');

const counts = {};
for (const r of rows) counts[r.cls] = (counts[r.cls] ?? 0) + 1;
console.log(JSON.stringify(counts, null, 1));
console.log('total', rows.length);
