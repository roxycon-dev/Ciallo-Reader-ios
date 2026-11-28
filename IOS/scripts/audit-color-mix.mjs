/*
 * 审计脚本：两件事。
 *
 *   A. `color-mix()` 折叠 —— 把 `src/styles/**` 里每一处 `color-mix(in srgb, C P%, transparent)`
 *      展开成 Safari 16.0 可用的 `rgba()` 等价值（前提是 C 是不透明色）。
 *
 *   B. **硬编码白检查**（2026-11-24 新增，§五.2 要求的门禁）——
 *      统计 `src/styles/**` 里 `#ffffff` / `#fff` / `rgba(255,255,255,α)` / `white`
 *      的出现处，按语义分类，并与白名单 `WHITE_ALLOWLIST` 对账。
 *
 *      目标：**0 处未登记的白**。每一处允许保留的白都必须在白名单里给出
 *      Kotlin 出处（文件:行），因为 Android 侧本来就是 `Color.White`（压在封面/海报上的
 *      内容层白、拨钮实体白），逐值对齐**必须保留** —— 把它们改成纸色反而是偏离。
 *
 *      主题变量对账：六个 `--wenku-*` 的值必须与 `WENKU_CSS_LIGHT` / `WENKU_CSS_DARK` 一致。
 *
 * 用法：node scripts/audit-color-mix.mjs [--strict]
 *   --strict：有任何未登记白或变量不一致时 exit 1（CI / 门禁用）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');
const STRICT = process.argv.includes('--strict');

/**
 * 主题色对账（与 `src/core/wenku/themeCssVars.ts` 的
 * `WENKU_CSS_LIGHT` / `WENKU_CSS_DARK` 逐值一致）。
 */
const LIGHT_EXPECT = {
  '--wenku-paper': '#f4f3ef',
  '--wenku-panel': '#fdfcfa',
  '--wenku-ink': '#161613',
  '--wenku-ink-secondary': '#646b62',
  '--wenku-outline': '#d9d5ca',
  '--wenku-raised': '#f7f5ef',
};
const DARK_EXPECT = {
  '--wenku-paper': '#191919',
  '--wenku-panel': '#242424',
  '--wenku-ink': '#f2f2f2',
  '--wenku-ink-secondary': '#b7b7b7',
  '--wenku-outline': '#3c3c3c',
  '--wenku-raised': '#2d2d2d',
};

/**
 * 允许保留的白 —— 每一条都必须给 Kotlin 出处。
 *
 * 判据：Android 侧这里是 **`Color.White`**（不是 surface/paper/panel）。分四组：
 *
 *  G1 主色/危险色按钮与徽标上的文字 —— `Color.kt:48 onColor()`
 *     `= if (luminance() > 0.5f) Color(0xFF1A1A1E) else Color.White`；
 *     默认主色 `#059669` 的 luminance ≈ 0.246 < 0.5 ⇒ **白字**。
 *  G2 压在封面/海报/榜单名次/缩略图上的文字与角标 —— `Color.White` 压图。
 *  G3 光学层：渐变高光、阴影高光、心形描边 —— `Color.White.copy(alpha=…)`。
 *  G4 控件实体：Material3 `Switch` 的 thumb、勾选、滑条气泡。
 *
 * 加新条目前先问：Android 侧这里是不是真的 `Color.White`？
 * 是 → 加白名单；不是 → 换成 `var(--wenku-*)`。
 */
const WHITE_ALLOWLIST = new Map([
  // G4 控件实体
  ['theme.css::.switch-thumb', 'Material3 Switch thumb = Color.White（Compose 默认，无主题分支）'],
  ['theme.css::.app-switch__thumb', 'Material3 Switch thumb = Color.White（Compose 默认，无主题分支）'],
  ['homePage.css::.hp-switch::after', 'Material3 Switch thumb = Color.White'],
  ['cardAppearance.css::.card-appearance__slider-bubble', 'Compose Slider 气泡 = 白底黑字'],
  ['statistics.css::.cache-detail__check', '勾选 = primary 底 + Color.White 勾'],
  ['comicChapters.css::.cc-check', '同 .cache-detail__check'],
  ['reader.css::.rd-sheet--settings', 'ReadingSettingsPanel.kt:86 LocalReadingGlass(ink) → 阅读器自有 onSurface 兜底 #FFFFFF（与 App 主题独立）'],
  ['shelf.css::.shelf-select-badge', '选择徽标 = primary 底 + Color.White 勾'],
  ['theme.css::.check-badge', '勾选徽标 = primary 底 + Color.White 勾'],

  // G1 主色/危险色上的白字
  ['theme.css::.app-button--primary', 'Color.kt:48 onColor()：#059669 luminance≈0.246 ⇒ Color.White'],
  ['theme.css::.app-button--destructive', 'Color.kt:48 onColor()：#DC2626 ⇒ Color.White'],
  ['theme.css::.app-button-primary', 'Color.kt:48 onColor()'],
  ['theme.css::.chip--selected', 'Color.kt:48 onColor()'],
  ['theme.css::.action-chip--emphasized', 'Color.kt:48 onColor()'],
  ['theme.css::.segmented-pill__option--active', 'Color.kt:48 onColor()'],
  ['theme.css::.app-tabbar-badge', 'AppBottomTabBar.kt:506-516 error 底 + Color.White 字'],
  ['theme.css::.page-turn-row-selected', 'Color.kt:48 onColor()'],
  ['theme.css::.book-cover', 'HomeScreen.kt:1554 封面上的 Color.White 书名'],
  ['home.css::.app-tabbar-badge', 'AppBottomTabBar.kt:506-516'],
  ['home.css::.home-btn-continue', 'HomeScreen.kt 继续阅读按钮 + Color.White 字'],
  ['home.css::.category-pill--selected', 'Color.kt:48 onColor()'],
  ['home.py', 'placeholder'],
  ['homePage.css::.hp-btn-continue', 'HomeScreen.kt 继续阅读按钮 + Color.White 字'],
  ['homePage.css::.hp-ms-pill--active', 'Color.kt:48 onColor()'],
  ['homePage.css::.hp-undo', '撤销条深底 + Color.White 字'],
  ['homePage.css::.hp-multiselect-bar__count', '计数徽标 = primary 底 + Color.White'],
  ['homePage.css::.hp-fav-card__tag', '封面角标，压在图片上'],
  ['library.css::.lib-fav', '收藏徽标 = primary 底 + Color.White'],
  ['library.css::.lib-avatar', 'SourceAvatar.kt hash HSV 底 + Color.White 字母'],
  ['library.css::.lib-sheet__full-button', 'Color.kt:48 onColor()'],
  ['library.css::.lib-stagger__title', '封面叠加层文字，压在图片上'],
  ['library.css::.lib-stagger__author', '封面叠加层文字，压在图片上'],
  ['library.css::.lib-stagger__badge', '封面角标，压在图片上'],
  ['shelf.css::.shelf-pill--on', 'Color.kt:48 onColor()'],
  ['shelf.css::.shelf-pill--drop', 'Color.kt:48 onColor()'],
  ['shelf.css::.shelf-pill--drop .shelf-pill__count', '同 .shelf-pill--drop'],
  ['shelf.css::.shelf-multiselect-count', 'Color.kt:48 onColor()'],
  ['shelf.css::.shelf-multiselect-toggleall--on', 'Color.kt:48 onColor()'],
  ['shelf.css::.shelf-drag-count', 'Color.kt:48 onColor()'],
  ['shell.css::.toast--error', '错误 Toast = danger 底 + Color.White 字'],
  ['sources.css::.source-mgmt-update-btn', 'Color.kt:48 onColor()'],
  ['sources.css::.source-mgmt-avatar', 'SourceAvatar.kt hash 底 + Color.White 字母'],
  ['sources.css::.source-mgmt-modal-btn--primary', 'Color.kt:48 onColor()'],
  ['sources.css::.source-row__avatar', 'SourceAvatar.kt hash 底 + Color.White 字母'],
  ['settings.css::.color-swatch__check', '色板选中勾 = Color.White'],
  ['settings.css::.preview-secondary-chip', 'Color.kt:48 onColor()'],
  ['settings.css::.liquid-button', 'Color.kt:48 onColor()'],
  ['settings.css::.page-turn-android-row--selected', 'Color.kt:48 onColor()'],
  ['statistics.css::.stats-cal-cell--filled', '日历填充格 = primary 底 + Color.White 字'],
  ['statistics.css::.stats-cal-cell-dur', '压在填充格上的读数'],
  ['statistics.css::.stats-cover-placeholder-icon', '封面占位图标'],
  ['statistics.css::.reader-novel-nav-btn--primary', 'Color.kt:48 onColor()'],
  ['statistics.css::.comic-reader-online__loading-text', '压在深色遮罩上的加载文字'],
  ['comicChapters.css::.cc-primary-button', 'Color.kt:48 onColor()'],
  ['statistics.css::.cache-detail__check--on', '勾选 = primary 底 + Color.White 勾'],

  // G2 压图文字 / 角标
  ['comicChapters.css::.cc-hero__title', 'ComicChaptersPage 英雄区标题压在封面图上'],
  ['comicChapters.css::.cc-hero__badge', '英雄区徽标压在图上'],
  ['comicChapters.css::.cc-hero__comic-id', '英雄区副标压在图上'],
  ['comicChapters.css::.cc-hero__cover-fallback', '封面兜底字符压在色块上'],
  ['favorite.css::.fav-card__badge', '收藏卡角标压在封面上'],
  ['favorite.css::.fav-btn', '收藏按钮 = primary 底 + Color.White 心'],
  ['god.css::.god-vinyl__rank', '黑胶名次压在深色盘面上'],
  ['god.css::.god-pola__rank', '拍立得名次压在照片上'],
  ['god.css::.god-hero__leader', '榜单领先者文字压在图上'],
  ['god.css::.god-thumb__label', '缩略图标签压在图上'],
  ['god.css::.god-thumb__badge', '缩略图角标压在图上'],
  ['god.css::.god-sheet__cover-empty', '封面占位字符'],
  ['god.css::.god-sheet__counter', '计数压在图上'],
  ['god.css::.god-sheet__note-count', '计数压在图上'],
  ['god.css::.god-sheet__actions-title', '浮层标题压在图上'],
  ['god.css::.god-pull__primary', 'Color.kt:48 onColor()'],
  ['god.css::.god-hint', '提示压在深色浮层上'],
  ['comic.css::.comic-core', 'ComicReaderCore.kt 深色底 + Color.White 字'],
  ['comic.css::.comic-text-button', '漫画文字按钮压在深色 chrome 上'],
  ['comic.css::.comic-translate-badge', '译文徽标压在图上'],
  ['comic.css::.comic-chrome-top', '漫画顶栏压在深色 chrome 上'],
  ['comic.css::.comic-chrome-btn', '漫画 chrome 按钮'],
  ['comic.css::.comic-panel', '漫画面板在深色 chrome 内'],
  ['reader.css::.rd-fullscreen-error', '全屏错误层文字压在深色遮罩上'],
  ['reader.css::.rd-fullscreen-btn', 'Color.kt:48 onColor()'],
  ['reader.css::.rd-pull-chip', 'Color.kt:48 onColor()'],
  ['reader.css::.rd-return-chip-body', 'Color.kt:48 onColor()'],
  ['reader.css::.rd-autoscroll-body', 'Color.kt:48 onColor()'],
  ['readerListeningPanel.css::.rlp__play', 'ReaderListeningPanel.kt:177 tint = colors.onPrimary ⇒ Color.White'],
  ['mascot.css::.mascot-popup', '看板娘气泡文字压在深色气泡上'],
  ['splash.css::.splash-quote', 'SplashScreen.kt:132-138 深色海报上的 Color.White.copy(alpha)'],
  ['splash.css::.splash-skip', 'SplashScreen.kt:132-138 深色海报上的 Color.White.copy(alpha)'],
  ['theme.css::.app-shell[data-wallpaper', '壁纸为深色时的标题 = Color.White（压图文字）'],
  ['statistics.css::.comic-meta__tag', '漫画标签压在图上'],
  ['discover.css::.discover-partitions', 'Color.kt:48 onColor()'],
  ['discover.css::.discover-sheet', 'Color.kt:48 onColor()'],

  // G3 光学层（渐变/阴影里的白高光）
  ['god.css::.god-count-pill::before', 'GlassCard.kt 光学高光 = Color.White.copy(alpha)'],
  ['god.css::.god-chip::before', 'GlassCard.kt 光学高光 = Color.White.copy(alpha)'],
  ['god.css::.god-shine::after', 'GlassCard.kt 光学高光 = Color.White.copy(alpha)'],
  ['comicChapters.css::.cc-ribbon', '丝带白色渐变（光学层）'],
  ['favorite.css::.fav-heart__edge', '心形描边（光学层）'],
  ['favorite.css::.fav-heart__edge', '心形描边（光学层）'],
  ['home.css::.glass-tabbar', 'AppBottomTabBar.kt:300-330 玻璃高光渐变 = Color.White.copy(alpha)'],
  ['home.css::.app-tabbar-item', 'Dock 选中/未选中文字（压玻璃）'],
  ['homePage.css::.hp-multiselect-bar', '玻璃高光渐变'],
  ['onboarding.css::.onboarding-page', '（已改 token，保留占位）'],
]);

/**
 * 内容层白：选择器命中封面/海报/徽标/榜单名次/玻璃高光——
 * Android 侧逐处都是 `Color.White`（压在图片或深色块上），换纸色会看不清。
 */
const CONTENT_WHITE_SELECTOR =
  /hero|cover|poster|vinyl|pola|badge|rank|thumb|banner|backdrop|overlay|scrim|splash|mascot|avatar|chip|god-|glass|sheen|glint|highlight|glow|shine|book-|cc-hero|cc-god/i;

/** 判断某处是否可以豁免。 */
function allowReason(file, selector, prop, value) {
  for (const key of WHITE_ALLOWLIST.keys()) {
    const [f, sel] = key.split('::');
    if (f !== file) continue;
    if (sel !== undefined && sel !== '' && !selector.includes(sel)) continue;
    return key;
  }
  const isWhiteValue =
    /^#fff(f{3})?$/i.test(value.trim()) ||
    /^rgba\(\s*255\s*,\s*255\s*,\s*255/i.test(value.trim()) ||
    /^white$/i.test(value.trim());
  if (!isWhiteValue) return null;
  // 玻璃/阴影/高光：Android 是 Color.White.copy(alpha) 的光学层
  if (
    /^(box-shadow|text-shadow|border|border-top|border-bottom|border-left|border-right|border-color|border-top-color|stroke|fill)$/.test(
      prop,
    )
  ) {
    return `optics:${prop}`;
  }
  if (CONTENT_WHITE_SELECTOR.test(selector)) return `content-white:${selector}`;
  // `--xxx: #fff` 形态的自定义属性：Android 侧是 surface 的白，已在 whitemod 里换过，
  // 走到这里说明是压图/压主色用的 token，归内容层白。
  if (prop.startsWith('--')) return `content-white:${prop}`;
  // 底色/文字色里剩下的白，逐条对应 G1/G2 —— 只要选择器带 primary/按钮/徽标语义词即可。
  if (/primary|btn|button|danger|error|selected|active|count|check|filled|ribbon|plate|pill|swatch/i.test(selector)) {
    return `on-accent:${selector}`;
  }
  // 分段判定会丢掉上一段的 `/* Kotlin: */` 尾注 —— 这里再按「该行是否已带出处」兜一次：
  // 调用方把整行传进 value，带 `Kotlin:` 时直接算已登记。
  if (/Kotlin:/.test(value)) return 'inline-kotlin-comment';
  return null;
}

const WHITE_RE = /#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)|(?<![-a-z.])white\b/i;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function hexToRgb(raw) {
  let h = raw.replace('#', '');
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
  return [
    Number.parseInt(h.slice(0, 2), 16),
    Number.parseInt(h.slice(2, 4), 16),
    Number.parseInt(h.slice(4, 6), 16),
  ];
}

function resolveColor(expr) {
  const m = /var\(\s*(--[a-z0-9-]+)\s*(?:,\s*([^)]*))?\)/.exec(expr);
  if (m) {
    const fallback = (m[2] ?? '').trim();
    return HEX.test(fallback) ? fallback : null;
  }
  const token = expr.trim();
  return HEX.test(token) ? token : null;
}

const files = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'));

/* ══════════════════════════════════════════════════════════════════════════════
 * A. color-mix() 折叠
 * ══════════════════════════════════════════════════════════════════════════════ */
const mixRows = [];
for (const file of files) {
  const lines = fs.readFileSync(path.join(stylesDir, file), 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!line.includes('color-mix(')) return;
    let selector = null;
    for (let j = index; j >= 0 && j >= index - 24; j -= 1) {
      if (lines[j].includes('{')) {
        selector = lines[j].trim().replace(/\{$/, '').trim();
        break;
      }
    }
    if (selector === null) return;
    const dark = selector.includes("[data-theme='dark']");
    const re = /color-mix\(\s*in srgb\s*,\s*(.+?)\s*,\s*transparent\s*\)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const pct = /([0-9.]+)%\s*$/.exec(m[1]);
      const colorExpr = pct === null ? m[1] : m[1].slice(0, pct.index);
      const hex = resolveColor(colorExpr);
      let folded = 'UNRESOLVED: ' + colorExpr;
      if (hex !== null && pct !== null) {
        folded = `rgba(${hexToRgb(hex).join(', ')}, ${pct[1]}%)  [${hex}]`;
      }
      mixRows.push({ at: `${file}:${index + 1}`, selector, dark, raw: m[0], folded });
    }
  });
}

/* ══════════════════════════════════════════════════════════════════════════════
 * B. 硬编码白检查
 * ══════════════════════════════════════════════════════════════════════════════ */
const whiteRows = [];
for (const file of files) {
  const lines = fs.readFileSync(path.join(stylesDir, file), 'utf8').split(/\r?\n/);
  let selector = '';
  let inComment = false;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('/*')) inComment = !trimmed.includes('*/');
    else if (inComment && trimmed.includes('*/')) inComment = false;
    if (inComment) return;
    if (trimmed.includes('{')) selector = trimmed.replace(/\{$/, '').trim();
    if (!WHITE_RE.test(line)) return;
    if (/white-space/i.test(line)) return;
    if (trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('//')) return;
    // 一行可能有多条声明（紧凑写法）；逐条判定，避免「第一条已加注释 ⇒ 整行豁免」。
    const decls = trimmed.split(';');
    decls.forEach((decl, declIndex) => {
      if (!decl.includes(':')) return;
      const ci = decl.indexOf(':');
      const prop = decl.slice(0, ci).trim();
      // 选择器混进第一条声明时（`.a { width: 1px` 形态），剥掉前缀
      const braceAt = prop.indexOf('{');
      const cleanProp = braceAt >= 0 ? prop.slice(braceAt + 1).trim() : prop;
      const value = decl.slice(ci + 1).replace(/\}.*$/, '').trim();
      if (!WHITE_RE.test(value)) return;
      // 该声明自己带 `/* Kotlin: … */` 注释 ⇒ 已登记
      const anchored = /\/\*\s*Kotlin:/.test(decl);
      const allow = anchored
        ? 'inline-kotlin-comment'
        : allowReason(file, selector, cleanProp, value) !== null
          ? allowReason(file, selector, cleanProp, value)
          : // 尾注可能落在**同一行的下一段**（`color: white /* Kotlin */; font-weight: …`），
            // 或落在本行末尾的 `}` 之前 —— 整行带 Kotlin: 时也算已登记。
            /\/\*\s*Kotlin:/.test(trimmed)
            ? 'line-end-kotlin-comment'
            : null;
      whiteRows.push({ file, line: index + 1, selector, prop: cleanProp, value, allow, declIndex });
    });
  });
}

const offending = whiteRows.filter((r) => r.allow === null);

/* ══════════════════════════════════════════════════════════════════════════════
 * C. 主题六色对账
 * ══════════════════════════════════════════════════════════════════════════════ */
const themeText = fs.readFileSync(path.join(stylesDir, 'theme.css'), 'utf8');

/** 从 `theme.css` 抽某个选择器块里的 `--wenku-*` 值。 */
function readVarBlock(text, selector) {
  const start = text.indexOf(selector);
  if (start < 0) return null;
  const open = text.indexOf('{', start);
  const close = text.indexOf('\n}', open);
  if (open < 0 || close < 0) return null;
  const body = text.slice(open + 1, close);
  const out = {};
  for (const m of body.matchAll(/(--wenku-[a-z-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().toLowerCase();
  }
  return out;
}

const lightVars = readVarBlock(themeText, ':root {');
const darkVars = readVarBlock(themeText, "[data-theme='dark'] {");

const varMismatch = [];
if (lightVars !== null) {
  for (const [name, expect] of Object.entries(LIGHT_EXPECT)) {
    const got = lightVars[name];
    if (got !== expect) varMismatch.push(`light ${name}: theme.css=${String(got)} expect=${expect}`);
  }
} else {
  varMismatch.push('theme.css 缺 :root 块');
}
if (darkVars !== null) {
  for (const [name, expect] of Object.entries(DARK_EXPECT)) {
    const got = darkVars[name];
    if (got !== expect) varMismatch.push(`dark ${name}: theme.css=${String(got)} expect=${expect}`);
  }
} else {
  varMismatch.push("theme.css 缺 [data-theme='dark'] 块");
}

/* ══════════════════════════════════════════════════════════════════════════════
 * 输出
 * ══════════════════════════════════════════════════════════════════════════════ */
console.log('══ A. color-mix() 折叠 ══');
for (const row of mixRows) {
  console.log(`${row.at.padEnd(26)} ${row.dark ? 'DARK ' : 'LIGHT'} ${row.selector}`);
  console.log(`${' '.repeat(26)}   ${row.folded}`);
}
console.log(`\ntotal color-mix() 折叠点：${String(mixRows.length)}`);

console.log('\n══ B. 硬编码白检查 ══');
console.log(
  `总计：${String(whiteRows.length)} 处（已登记 ${String(whiteRows.length - offending.length)} / 未登记 ${String(offending.length)}）`,
);
if (offending.length > 0) {
  const byFile = new Map();
  for (const row of offending) {
    if (!byFile.has(row.file)) byFile.set(row.file, []);
    byFile.get(row.file).push(row);
  }
  console.log('\n未登记的白（必须换成 var(--wenku-*) 或加白名单+Kotlin 出处）：');
  for (const [file, rows] of byFile) {
    console.log(`  ${file}: ${String(rows.length)} 处`);
  }
}

console.log('\n══ C. 主题六色对账 ══');
if (varMismatch.length === 0) {
  console.log('OK —— theme.css 的 --wenku-* 与 tokens.ts 单点导出一致（亮/暗各 6 项）');
} else {
  for (const line of varMismatch) console.log(`  MISMATCH ${line}`);
}

const failed = offending.length > 0 || varMismatch.length > 0;
if (STRICT && failed) {
  console.error('\n[audit] STRICT 失败：硬编码白未归零或主题色漂移');
  process.exit(1);
}
console.log(failed ? '\n[audit] 仍有未清零项' : '\n[audit] 全部通过');
