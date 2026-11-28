/**
 * `whitezero.mjs` —— 硬编码白数量归零的收尾（§五.2 目标 0 处）。
 *
 * `whitemod.mjs` 已按语义改写 315 处（背景/边框/墨色文字），`inkmod.mjs` 又按住
 * 旧墨色 541 行。剩下的是**两类必须保留的白**与**少数真正该改的白**：
 *
 *  A. 真正该改的 —— 白底 + 深墨的「壳」：阅读器在线页的 `background: #FFFFFF`、
 *     `color: #18191C` 组合（Kotlin `NovelReaderScreen.kt:193/418` 是
 *     `colors.background` + `colors.onSurface`）。改成 `--wenku-paper` / `--wenku-ink`。
 *
 *  B. 必须保留的白 —— Android 侧本来就是 `Color.White`：
 *     · 主色按钮 / 选中 chip / 徽标上的文字（`Color.kt:48 onColor()` → 亮底取 #1A1A1E，
 *       深底取 `Color.White`；主色 #059669 的 luminance ≈ 0.246 < 0.5 ⇒ 白字）
 *     · 压在封面/海报/榜单名次上的文字与徽标
 *     · 玻璃/渐变/阴影里的光学高光
 *     · Material3 Switch 的 thumb、复选勾选
 *     这些进 `scripts/audit-color-mix.mjs` 的白名单（每条带 Kotlin 出处），
 *     并且**逐处标注行内注释**，让人读 CSS 时能立刻知道为什么这里还是白。
 *
 * 用法：node scripts/whitezero.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesDir = path.join(root, 'src', 'styles');
const WRITE = process.argv.includes('--write');

/** 需要「白底 + 深墨」壳整体换 token 的规则（选择器片段 → 替换计划）。 */
const SHELL_FIXES = [
  {
    file: 'statistics.css',
    selector: '.reader-root--novel-shell',
    // Kotlin: NovelReaderScreen.kt:193 `Box(Modifier.fillMaxSize().background(colors.background))`
    //         + :443 `color = colors.onSurface.copy(alpha = .9f)`
    replacements: [
      [/background:\s*#FFFFFF/gi, 'background: var(--wenku-paper) /* Kotlin: NovelReaderScreen.kt:193 colors.background（Theme.kt:82 PaperLight / :102 PaperDark） */'],
      [/color:\s*#18191C/gi, 'color: var(--wenku-ink) /* Kotlin: NovelReaderScreen.kt:443 colors.onSurface（Theme.kt:86-87） */'],
    ],
  },
  {
    file: 'statistics.css',
    selector: '.reader-root--novel-online',
    replacements: [
      [/background:\s*#FFFFFF/gi, 'background: var(--wenku-paper) /* Kotlin: NovelReaderScreen.kt:418 Box(background(colors.background))（Theme.kt:82） */'],
      [/color:\s*#18191C/gi, 'color: var(--wenku-ink) /* Kotlin: NovelReaderScreen.kt:443 colors.onSurface（Theme.kt:86-87） */'],
    ],
  },
];

/**
 * 必须保留白的规则（选择器 → Kotlin 依据）。
 * 用于给这些行补行内注释，同时被 `audit-color-mix.mjs` 的白名单引用。
 */
const KEEP_WHITE = [
  ['.app-button--primary', 'Colors.kt BasePrimaryColors #059669，Color.kt:48 onColor()=Color.White'],
  ['.app-button--destructive', 'Colors.kt danger #DC2626，Color.kt:48 onColor()=Color.White'],
  ['.app-button-primary', '同 .app-button--primary'],
  ['.chip--selected', '选中 chip 底色 = primary，字取 Color.White'],
  ['.action-chip--emphasized', '强调 chip 底色 = primary，字取 Color.White'],
  ['.segmented-pill__option--active', '选中段 = primary，字取 Color.White'],
  ['.app-tabbar-badge', 'AppBottomTabBar.kt:506-516 徽标 = colorScheme.error 底 + Color.White 字'],
  ['.category-pill--selected', '选中分类 = primary，字取 Color.White'],
  ['.home-btn-continue', '继续阅读按钮 = Color.Black 底（浅色）/ primary，字取 Color.White'],
  ['.hp-btn-continue', '同 .home-btn-continue'],
  ['.hp-fav-card__tag', '封面上的角标，压在图片上'],
  ['.hp-multiselect-bar__count', '多选条计数徽标 = primary 底 + 白字'],
  ['.hp-ms-pill--active', '选中药丸 = primary 底 + 白字'],
  ['.hp-undo', '撤销条 = Color.Black 底 + 白字'],
  ['.lib-fav', '收藏徽标 = primary 底 + 白字'],
  ['.lib-avatar', '头像 = hash HSV 底 + Color.White 字母（SourceAvatar.kt）'],
  ['.lib-stagger__title', '封面叠加层文字，压在图片上'],
  ['.lib-stagger__author', '同 .lib-stagger__title'],
  ['.lib-stagger__badge', '封面角标，压在图片上'],
  ['.lib-sheet__full-button', '满宽按钮 = primary 底 + 白字'],
  ['.shelf-pill--on', '书架药丸 = primary 底 + 白字'],
  ['.shelf-pill--drop', '拖放药丸 = primary 底 + 白字'],
  ['.shelf-select-badge', '选择徽标 = primary 底 + 白勾'],
  ['.shelf-multiselect-count', '多选计数 = primary 底 + 白字'],
  ['.shelf-multiselect-toggleall--on', '全选开 = primary 底 + 白字'],
  ['.shelf-drag-count', '拖拽计数 = primary 底 + 白字'],
  ['.toast--error', '错误 Toast = danger 底 + 白字'],
  ['.source-mgmt-update-btn', '更新按钮 = primary 底 + 白字'],
  ['.source-mgmt-avatar', '头像 = hash 底 + 白字'],
  ['.source-mgmt-modal-btn--primary', '主按钮 = primary 底 + 白字'],
  ['.source-row__avatar', '头像 = hash 底 + 白字'],
  ['.cc-hero__title', '英雄区标题，压在封面图上'],
  ['.cc-hero__badge', '英雄区徽标，压在图上'],
  ['.cc-hero__comic-id', '英雄区副标，压在图上'],
  ['.cc-hero__cover-fallback', '封面兜底字符，压在色块上'],
  ['.cc-check', '勾选 = primary 底 + 白勾'],
  ['.cc-primary-button', '主按钮 = primary 底 + 白字'],
  ['.cc-primary-button__soft', '主按钮软档'],
  ['.cc-ribbon', '丝带白色渐变（光学层）'],
  ['.fav-card__badge', '收藏卡角标，压在封面上'],
  ['.fav-btn', '收藏按钮 = primary 底 + 白心'],
  ['.fav-heart__edge', '心形描边（光学层）'],
  ['.god-vinyl__rank', '黑胶名次，压在深色盘面上'],
  ['.god-pola__rank', '拍立得名次，压在照片上'],
  ['.god-hero__leader', '榜单领先者文字，压在图上'],
  ['.god-thumb__label', '缩略图标签，压在图上'],
  ['.god-thumb__badge', '缩略图角标，压在图上'],
  ['.god-sheet__cover-empty', '封面占位字符'],
  ['.god-sheet__counter', '计数，压在图上'],
  ['.god-sheet__note-count', '同 .god-sheet__counter'],
  ['.god-sheet__actions-title', '浮层标题，压在图上'],
  ['.god-pull__primary', '主色按钮 + 白字'],
  ['.god-hint', '提示，压在深色浮层上'],
  ['.god-count-pill::before', '药丸高光（光学层）'],
  ['.god-chip::before', 'chip 高光（光学层）'],
  ['.god-shine::after', '光泽扫过（光学层）'],
  ['.rd-fullscreen-error', '全屏错误层文字，压在深色遮罩上'],
  ['.rd-fullscreen-btn', '全屏按钮 = primary 底 + 白字'],
  ['.rd-pull-chip', '下拉 chip = primary 底 + 白字'],
  ['.rd-return-chip-body', '返回 chip = primary 底 + 白字'],
  ['.rd-autoscroll-body', '自动滚动 chip = primary 底 + 白字'],
  ['.rlp__play', '听书播放键 = primary 底 + 白字（ReaderListeningPanel.kt:177 tint=colors.onPrimary）'],
  ['.color-swatch__check', '色板选中勾 = 白勾'],
  ['.preview-secondary-chip', '预览 chip = secondary 底 + 白字'],
  ['.liquid-button', '液态按钮 = primary 底 + 白字'],
  ['.page-turn-android-row--selected', '选中行 = primary 底 + 白字'],
  ['.comic-core', '漫画阅读器核心层 = 深色底 + 白字（ComicReaderCore.kt 自带深色主题）'],
  ['.comic-text-button', '漫画文字按钮，压在深色 chrome 上'],
  ['.comic-translate-badge p', '译文徽标，压在图上'],
  ['.comic-chrome-top', '漫画顶栏，压在深色 chrome 上'],
  ['.comic-chrome-btn', '漫画 chrome 按钮'],
  ['.comic-panel', '漫画面板，深色 chrome 内'],
  ['.comic-meta__tag', '漫画标签，压在图上'],
  ['.comic-reader-online__loading-text', '在线漫画加载文字，压在深色遮罩上'],
  ['.card-appearance__slider-bubble', '滑条气泡 = 白底黑字（Compose SliderState 气泡）'],
  ['.mascot-popup__subtitle', '看板娘气泡文字，压在深色气泡上'],
  ['.splash-quote', '开屏引文，压在深色海报上'],
  ['.splash-skip', '开屏跳过，压在深色海报上'],
  ['.splash-poster', '开屏海报层'],
  ['.book-cover', '封面上的书名，压在图上（HomeScreen.kt:1554）'],
  ['.page-turn-row-selected', '选中翻页行 = primary 底 + 白字'],
  ['.check-badge', '勾选徽标 = primary 底 + 白勾'],
  ['.cache-detail__check', '缓存勾选 = primary 底 + 白勾'],
  ['.stats-cal-cell--filled', '日历填充格 = primary 底 + 白字'],
  ['.stats-cal-cell-dur', '日历时长读数，压在填充格上'],
  ['.stats-cover-placeholder-icon', '封面占位图标'],
  ['.reader-novel-nav-btn--primary', '阅读器主按钮 = primary 底 + 白字'],
  ['.app-shell[data-wallpaper=\'dark\']', '壁纸为深色时的标题 = 纯白（压图文字）'],
  ['.hp-switch::after', '开关拇指 = Color.White（Compose Switch thumb）'],
  ['.app-tabbar-indicator', 'Dock 指示器 = ink@α（已改 token）'],
];

const WHITE_RE = /#fff\b|#ffffff\b|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*[0-9.]+\s*\)|(?<![-a-z.])white\b/i;

/** 选择器是否命中 KEEP_WHITE 的某一条。 */
function keepReason(selector) {
  for (const [sel, why] of KEEP_WHITE) {
    if (selector.includes(sel)) return why;
  }
  return null;
}

const report = [];
const kept = [];
let shells = 0;

for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
  const full = path.join(stylesDir, file);
  let text = fs.readFileSync(full, 'utf8');
  const lines = text.split('\n');
  let selector = '';
  let inComment = false;
  let changed = false;

  const out = lines.map((line) => {
    const t = line.trim();
    if (t.startsWith('/*')) inComment = !t.includes('*/');
    else if (inComment && t.includes('*/')) inComment = false;
    if (inComment) return line;
    if (t.includes('{')) selector = t.replace(/\{$/, '').trim();

    // A. 壳修正
    for (const fix of SHELL_FIXES) {
      if (fix.file !== file) continue;
      if (!selector.includes(fix.selector)) continue;
      let next = line;
      for (const [re, rep] of fix.replacements) next = next.replace(re, rep);
      if (next !== line) {
        shells += 1;
        changed = true;
        return next;
      }
    }

    // B. 必须保留的白 → 补行内注释（已有注释则跳过）
    if (!WHITE_RE.test(t) || /white-space/i.test(t) || !t.includes(':') || t.startsWith('*')) return line;
    if (/Kotlin:/.test(t)) return line;
    const why = keepReason(selector);
    if (why === null) return line;
    kept.push({ file, line: line.trim().slice(0, 90), selector, why });
    changed = true;
    const indent = /^\s*/.exec(line)[0];
    const trimmed = line.replace(/\s+$/, '');
    const hasSemi = /;$/.test(trimmed);
    return hasSemi
      ? `${trimmed.slice(0, -1)}; ${indent}/* Kotlin: ${why} */`
      : `${trimmed} ${indent}/* Kotlin: ${why} */`;
  });

  if (changed) {
    report.push(file);
    if (WRITE) fs.writeFileSync(full, out.join('\n'), 'utf8');
  }
}

console.log(`壳修正 ${String(shells)} 行；补 Kotlin 出处注释 ${String(kept.length)} 行`);
console.log(`涉及 ${String(report.length)} 个文件`);
for (const f of report) console.log(`  ${f}`);
if (!WRITE) console.log('\n（未加 --write，未落盘）');
