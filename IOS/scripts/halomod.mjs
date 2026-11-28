/**
 * 补上 `StarryNightBackground` 的主色径向光晕，并把 GlassCard 的玻璃层按
 * `WenkuGlassSurface` 的混合顺序对齐。
 *
 * ## 为什么需要
 *
 * 像素取样（`scripts/pixel-diff.mjs`）证明 Android 1.6.6 的两层是不一样颜色的：
 *
 *   · 页面底（无卡区）= #F4F3EF  ← PaperLight，准确
 *   · 玻璃卡内部      = #EEF3EE  ← 偏绿，**不是** #FDFCFA
 *
 * 这个绿是两层叠加的结果：
 *
 *   1. `StarryNightBackground.kt:50-60` 在页面底之上画了一枚径向光晕：
 *        亮色 `currentPrimary.copy(alpha = 0.05f)`，圆心 (w*0.5, h*0.3)，半径 w
 *        （`currentPrimary = MintPrimary = #059669`）
 *      ⇒ 卡片区背景被主色按 ≤5% 染绿。
 *   2. `WenkuGlassSurface`（`WenkuGlass.kt:153-158`）在它上面叠 `panel@0.72`，
 *      再叠 `strokeTint = lerp(Color.White, primary, 0.38f)` 的 0.7dp 描边
 *      与 `prismColors` 扫掠（`GlassCard.kt:303-304, 897-940`）。
 *
 * iOS 之前只有第 2 步的底色、没有第 1 步的光晕，所以卡片区是纯 #FDFCFA，
 * 与 Android 的 #EEF3EE 差 8~15 —— 视觉上「iOS 一片白、安卓泛暖绿」。
 *
 * 用法：node scripts/halomod.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
const styles = path.join(root, 'src', 'styles');

/* ── 1. theme.css：光晕变量（亮/暗两套） ───────────────────────────────── */
const HALO_LIGHT = [
  '',
  '  /* ═══════════════════════════════════════════════════════════════════════════',
  '     StarryNightBackground.kt:50-60 的主色径向光晕',
  '     —— 亮色 currentPrimary.copy(alpha = 0.05f)、圆心 (w*0.5, h*0.3)、半径 w；',
  '        暗色 currentPrimary.copy(alpha = 0.12f) → Color.Transparent。',
  '     MintPrimary = Theme.kt:58 BasePrimaryColors[2] = #059669。',
  '',
  '     这层**必须存在**，否则玻璃卡区的底色算不对：Android 实测卡片内部是 #EEF3EE，',
  '     它是 PaperLight(#F4F3EF) 叠这层 5% 主色光晕之后再叠 panel@0.72 的结果。',
  '     ═══════════════════════════════════════════════════════════════════════════ */',
  '  --wenku-halo: radial-gradient(',
  '    circle at 50% 30%,',
  '    color-mix(in srgb, var(--color-primary) 5%, transparent) 0%,',
  '    transparent 100%',
  '  );',
  '',
].join('\n');

const HALO_DARK = [
  '',
  '  /* StarryNightBackground.kt:53-57 暗色分支：currentPrimary.copy(alpha = 0.12f) */',
  '  --wenku-halo: radial-gradient(',
  '    circle at 50% 30%,',
  '    color-mix(in srgb, var(--color-primary) 12%, transparent) 0%,',
  '    transparent 100%',
  '  );',
  '',
].join('\n');

const themeFile = path.join(styles, 'theme.css');
let theme = fs.readFileSync(themeFile, 'utf8');
if (!theme.includes('--wenku-halo')) {
  const marker = '--wenku-scrim: rgba(0, 0, 0, 0.16);';
  const first = theme.indexOf(marker);
  if (first >= 0) {
    theme = theme.slice(0, first + marker.length) + HALO_LIGHT + theme.slice(first + marker.length);
  }
  const second = theme.indexOf(marker, theme.indexOf(marker) + marker.length);
  if (second >= 0) {
    theme = theme.slice(0, second + marker.length) + HALO_DARK + theme.slice(second + marker.length);
  }
  if (WRITE) fs.writeFileSync(themeFile, theme, 'utf8');
  console.log('OK   theme.css: --wenku-halo（亮/暗两套）');
} else {
  console.log('SKIP theme.css: --wenku-halo 已存在');
}

/* ── 2. shell.css：.app-shell::before 光晕层 ──────────────────────────────── */
const HALO_LAYER = [
  '',
  '/* ═══════════════════════════════════════════════════════════════════════════',
  '   StarryNightBackground 光晕层（Kotlin: ui/components/StarryNightBackground.kt:50-60）',
  '',
  '   Compose 侧结构是 Box(background(bgColor)) { Canvas { drawCircle(radialGradient) }; content() }',
  '   —— 光晕画在**底色之上、内容之下**。Web 侧用根的 ::before 复现同一层级：',
  '   position fixed、inset 0、pointer-events none、z-index 0。',
  '',
  '   为什么不能省：Android 实测玻璃卡内部 #EEF3EE ≠ panel #FDFCFA，',
  '   差的那 8~15 正是这层 5% 主色光晕。省掉它页面就「太白」。',
  '   ═══════════════════════════════════════════════════════════════════════════ */',
  '.app-shell {',
  '  position: relative;',
  '  isolation: isolate;',
  '}',
  '',
  '.app-shell::before {',
  '  content: "";',
  '  position: fixed;',
  '  inset: 0;',
  '  background: var(--wenku-halo);',
  '  pointer-events: none;',
  '  z-index: 0;',
  '}',
  '',
  '.app-shell > .app-route {',
  '  position: relative;',
  '  z-index: 1;',
  '}',
  '',
].join('\n');

const shellFile = path.join(styles, 'shell.css');
let shell = fs.readFileSync(shellFile, 'utf8');
if (!shell.includes('--wenku-halo')) {
  shell += HALO_LAYER;
  if (WRITE) fs.writeFileSync(shellFile, shell, 'utf8');
  console.log('OK   shell.css: .app-shell::before 光晕层');
} else {
  console.log('SKIP shell.css: 光晕层已存在');
}

/* ── 3. components.css：玻璃卡 0.82 → 0.72 ───────────────────────────────── */
/**
 * `WenkuGlass.kt:157`：`a11y.blurEnabled -> colors.panel.copy(alpha = if (isDark) 0.86f else 0.72f)`
 * 亮色主界面卡片是 **0.72**。`GlassCard.kt:265` 的 0.82 是 tint 的输入，
 * Wenku 主界面走的是 `:283-289` 的 `LocalWenkuMainSurface` 分支 ⇒ 最终 0.72。
 */
const compFile = path.join(styles, 'components.css');
let comp = fs.readFileSync(compFile, 'utf8');
const OLD = 'background: color-mix(in srgb, var(--wenku-panel) 82%, transparent);   /* Kotlin: WenkuGlass.kt:157 panel@0.82 */';
const NEW =
  'background: color-mix(in srgb, var(--wenku-panel) 72%, transparent);   /* Kotlin: WenkuGlass.kt:157 colors.panel.copy(alpha = .72f)（亮色主界面玻璃卡） */';
if (comp.includes(OLD)) {
  comp = comp.replace(OLD, NEW);
  if (WRITE) fs.writeFileSync(compFile, comp, 'utf8');
  console.log('OK   components.css: .glass-card panel@0.72');
} else {
  console.log('SKIP components.css: 形态不同（可能已是 0.72）');
}

if (!WRITE) console.log('\n（未加 --write，未落盘）');
