/**
 * `themeCssVars.ts` —— 六个 `--wenku-*` CSS 变量的**单点导出**。
 *
 * ## 为什么需要这一层
 *
 * 上一轮的验收口径错在「`tokens.ts` 里的 ARGB 值是对的 ⇒ 主题色已移植」。
 * 值对、但 CSS 从没读过它们：`src/styles/theme.css` 里 `--color-light-bg: #ffffff`、
 * `--color-surface: #ffffff`、`--color-on-light: #18191c`、`--color-medium-gray: #61666d`
 * 是上一代（Android `ui/theme/Color.kt` 的 `LightBg/DarkCharcoal/MediumGray`）的遗留，
 * 于是 31 个 CSS 里的 `#ffffff` / `rgba(255,255,255,α)` 把页面刷成「白底 + 薄荷绿玻璃」。
 *
 * 本文件把 `tokens.ts` 的 `WENKU_TOKENS` / `wenkuColorSet()` 投影成六个 CSS 变量的
 * **唯一真相**：`--wenku-paper` / `--wenku-panel` / `--wenku-ink` /
 * `--wenku-ink-secondary` / `--wenku-outline` / `--wenku-raised`。
 * `scripts/audit-color-mix.mjs` 直接 import 本模块写出的 JSON 对账，
 * `theme.css` 的 `:root` 与 `[data-theme='dark']` 用同一批值。
 *
 * ## 权威出处（逐值）
 *
 * | CSS 变量 | 亮色 | Kotlin | 暗色 | Kotlin |
 * |---|---|---|---|---|
 * | `--wenku-paper`          | `#F4F3EF` | `WenkuTokens.kt:32` `PaperLight` | `#191919` | `WenkuTokens.kt:38` `PaperDark` |
 * | `--wenku-panel`          | `#FDFCFA` | `WenkuTokens.kt:33` `PanelLight` | `#242424` | `WenkuTokens.kt:39` `PanelDark` |
 * | `--wenku-ink`            | `#161613` | `WenkuTokens.kt:35` `InkLight`   | `#F2F2F2` | `WenkuTokens.kt:44` `InkDark` |
 * | `--wenku-ink-secondary`  | `#646B62` | `WenkuTokens.kt:36` `InkSecondaryLight` | `#B7B7B7` | `WenkuTokens.kt:45` `InkSecondaryDark` |
 * | `--wenku-outline`        | `#D9D5CA` | `WenkuTokens.kt:260` 亮色分支 `Color(0xFFD9D5CA)` | `#3C3C3C` | `WenkuTokens.kt:43` `OutlineDark` |
 * | `--wenku-raised`         | `#F7F5EF` | `WenkuTokens.kt:258` 亮色分支 `Color(0xFFF7F5EF)` | `#2D2D2D` | `WenkuTokens.kt:41` `RaisedDark` |
 *
 * `WenkuTokens.kt:240-266` 的 `wenkuColors()` 是这张表的唯一权威：
 * 亮色分支的 `raised` / `raisedHigh` / `outline` 是**内联字面量**（L258-260），
 * 不是 `WenkuTokens` 的具名成员 —— 所以 `tokens.ts` 的 `wenkuColorSet(false)`
 * 也照抄内联值（`raisedLight: 0xfff7f5ef` 等，见 `tokens.ts:62-65`）。
 *
 * ## 与 `ui/theme/Theme.kt:82-88` 的关系
 *
 * `Theme.kt` 的 `lightColorScheme` 把 Compose 的 `background`/`surface`/`onBackground`/
 * `onSurface`/`onSurfaceVariant`/`outline` 绑到同一批 Wenku token 上，
 * 再把整张 `colorScheme` 交给 `MaterialTheme` —— 组件省略颜色时自动继承。
 * Web 没有这个传播机制，所以本文件把同一批值落成 CSS 变量，
 * 由 `theme.css` 的 `:root` 挂到 `html`，等价于 `MaterialTheme.colorScheme` 的可见效果。
 *
 * @see src/core/wenku/tokens.ts — `WENKU_TOKENS` / `wenkuColorSet()`
 * @see src/styles/theme.css — `:root` 与 `[data-theme='dark']` 消费本文件写出的值
 * @see docs/UI_PARITY/01-theme/diff.md — 逐屏视觉对比
 */
import { wenkuColorSet, type WenkuColors } from './tokens';

/** 六个变量的 CSS 名（顺序即文档顺序）。 */
export const WENKU_CSS_VAR_NAMES = [
  '--wenku-paper',
  '--wenku-panel',
  '--wenku-ink',
  '--wenku-ink-secondary',
  '--wenku-outline',
  '--wenku-raised',
] as const;

export type WenkuCssVarName = (typeof WENKU_CSS_VAR_NAMES)[number];

/** 一套主题（亮或暗）的六个 CSS 值。 */
export type WenkuCssVarSet = Readonly<Record<WenkuCssVarName, string>>;

/** ARGB（`0xAARRGGBB`，Kotlin `Int`）→ `#RRGGBB`。alpha 必须是不透明。 */
export function argbToCssHex(argb: number): string {
  const unsigned = argb >>> 0;
  const alpha = (unsigned >>> 24) & 0xff;
  if (alpha !== 0xff) {
    throw new Error(
      `argbToCssHex: expected opaque colour, got #${unsigned.toString(16).padStart(8, '0')} ` +
        '(WenkuTokens 的六个基色都是 Color(0xFF…) 常量)',
    );
  }
  return `#${(unsigned & 0xffffff).toString(16).padStart(6, '0')}`;
}

/**
 * `WenkuColors`（`WenkuTokens.kt:222-238` 的 data class）→ 六个 CSS 变量。
 *
 * 只投影六项：`milk` / `raisedHigh` 是 3D 书架与玻璃层的内部用料，
 * 由 `wenkuColors()` 的调用方（`flight.ts` / `volumeRender.ts`）直接读 TS 常量，
 * 不进 CSS 变量表 —— 加进去会有第二份真相。
 */
export function wenkuCssVarSet(isDark: boolean): WenkuCssVarSet {
  const colors: WenkuColors = wenkuColorSet(isDark);
  return {
    '--wenku-paper': argbToCssHex(colors.paper),
    '--wenku-panel': argbToCssHex(colors.panel),
    '--wenku-ink': argbToCssHex(colors.ink),
    '--wenku-ink-secondary': argbToCssHex(colors.inkSecondary),
    '--wenku-outline': argbToCssHex(colors.outline),
    '--wenku-raised': argbToCssHex(colors.raised),
  };
}

/** 亮色（`WenkuTokens.kt:255-263`）。 */
export const WENKU_CSS_LIGHT: WenkuCssVarSet = wenkuCssVarSet(false);

/** 暗色（`WenkuTokens.kt:244-253`）。 */
export const WENKU_CSS_DARK: WenkuCssVarSet = wenkuCssVarSet(true);

/** 渲染成可直接贴进 CSS 的声明块（脚本 / 测试用；缩进两空格）。 */
export function wakuCssVarBlock(vars: WenkuCssVarSet): string {
  return WENKU_CSS_VAR_NAMES.map((name) => `  ${name}: ${vars[name]};`).join('\n');
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * 「半透明档」的推导：把硬编码白换成 ink/paper 的 alpha 变体
 * ═══════════════════════════════════════════════════════════════════════════════ */

/**
 * `rgba(255,255,255,α)` 在 Android 侧的真实语义有三类，不能一律替换：
 *
 *  1. **surface 自身的半透明白**（`Color.White.copy(alpha=α)` 压在封面/海报上）——
 *     `WenkuGlass.kt` / `ShelfCoverArt.kt` 里出现，属**内容层**的白色，不是主题色。
 *     这类必须保留（Android 也是纯白），只在注释里标出 Kotlin 出处。
 *  2. **paper/panel 的 alpha 档**（`surface.copy(alpha=α)`）—— 应换成
 *     `color-mix(in srgb, var(--wenku-panel) α%, transparent)`。
 *  3. **ink 的 alpha 档**（`ink.copy(alpha=α)`）—— 应换成
 *     `color-mix(in srgb, var(--wenku-ink) α%, transparent)`。
 *
 * 本文件的 `inkAlpha()` / `panelAlpha()` / `paperAlpha()` 提供第 2、3 类的**唯一写法**，
 * 避免每个 CSS 文件手写 `color-mix` 时把百分比和 Kotlin 的 alpha 对错。
 */
export function inkAlpha(alpha: number): string {
  return `color-mix(in srgb, var(--wenku-ink) ${formatAlphaPercent(alpha)}, transparent)`;
}

export function panelAlpha(alpha: number): string {
  return `color-mix(in srgb, var(--wenku-panel) ${formatAlphaPercent(alpha)}, transparent)`;
}

export function paperAlpha(alpha: number): string {
  return `color-mix(in srgb, var(--wenku-paper) ${formatAlphaPercent(alpha)}, transparent)`;
}

export function raisedAlpha(alpha: number): string {
  return `color-mix(in srgb, var(--wenku-raised) ${formatAlphaPercent(alpha)}, transparent)`;
}

function formatAlphaPercent(alpha: number): string {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
    throw new Error(`formatAlphaPercent: alpha must be within [0, 1], got ${String(alpha)}`);
  }
  // Kotlin 的 `.10f` / `.16f` 与 CSS 百分比一一对应；去掉尾随零保持可读。
  return `${String(Math.round(alpha * 1000) / 10)}%`;
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * `Theme.kt` L20-30 `legibleThemeInk()` 的移植
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** `Color.luminance()`（sRGB，WCAG 相对亮度）。Compose 用同一公式。 */
export function luminance(argb: number): number {
  const toLinear = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = toLinear((argb >>> 16) & 0xff);
  const g = toLinear((argb >>> 8) & 0xff);
  const b = toLinear(argb & 0xff);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** `Theme.kt:22-25 themeTextContrast(ink, paper)`：`(max+.05)/(min+.05)`。 */
export function themeTextContrast(ink: number, paper: number): number {
  const a = luminance(ink);
  const b = luminance(paper);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** `Color.lerp(light, dark, progress)`（`androidx.compose.ui.graphics.lerp`，含 alpha 插值）。 */
export function lerpArgb(light: number, dark: number, progress: number): number {
  const t = Math.min(Math.max(progress, 0), 1);
  const channel = (shift: number): number => {
    const lo = (light >>> shift) & 0xff;
    const hi = (dark >>> shift) & 0xff;
    return Math.round(lo + (hi - lo) * t) & 0xff;
  };
  return (
    (((channel(24) << 24) | (channel(16) << 16) | (channel(8) << 8) | channel(0)) >>> 0)
  );
}

const BLACK = 0xff000000;
const WHITE = 0xffffffff;

/**
 * `Theme.kt:28-34 legibleThemeInk(light, dark, paper, progress)` —— 逐句移植。
 *
 * 亮色与暗色的墨色不能穿过与 surface 相同的灰；插值结果对比度不足 4.5:1 时，
 * 退回对比度更高的那一端；两端都不够就用黑或白（取对比度更高的那个）。
 *
 * 这是「明暗两套」的真正含义：单纯 `data-theme` 切值不够，
 * 换主题色（`primary` 变）时 `onXxxContainer` 也要跟着重算。
 */
export function legibleThemeInk(light: number, dark: number, paper: number, progress: number): number {
  const candidate = lerpArgb(light, dark, progress);
  if (themeTextContrast(candidate, paper) >= 4.5) return candidate;
  const endpoint =
    themeTextContrast(light, paper) >= themeTextContrast(dark, paper) ? light : dark;
  if (themeTextContrast(endpoint, paper) >= 4.5) return endpoint;
  return themeTextContrast(BLACK, paper) >= themeTextContrast(WHITE, paper) ? BLACK : WHITE;
}

/**
 * 把 `legibleThemeInk` 的结果投影成 CSS：给定明暗两端墨色与纸色，
 * 返回 `progress` 处的 `#RRGGBB`。
 *
 * `theme.css` 的 `[data-theme='dark']` 是 progress=1，`:root` 是 progress=0，
 * 两者都恰好命中端点，所以静态 CSS 不需要真的插值 —— 但主题色可调时
 * （`ThemePalettePage`）`onPrimaryContainer` 等容器色需要运行期重算，
 * 运行期由 `writeWenkuThemeCssVars()` 写回。
 */
export function legibleInkCss(
  light: number,
  dark: number,
  paper: number,
  progress: number,
): string {
  return argbToCssHex(legibleThemeInk(light, dark, paper, progress));
}

/**
 * 把六个变量写到 `document.documentElement.style`（运行期换主题用）。
 *
 * 静态 CSS 已给出 `WENKU_CSS_LIGHT` / `WENKU_CSS_DARK` 两套；
 * 这个函数只在**用户改主题色**（`ThemePalettePage`）时用于覆盖
 * `--wenku-ink` 一类需要重算对比度的值 —— 见 `legibleThemeInk`。
 */
export function writeWenkuThemeCssVars(
  root: { style: { setProperty(name: string, value: string): void } },
  vars: WenkuCssVarSet,
): void {
  for (const name of WENKU_CSS_VAR_NAMES) {
    root.style.setProperty(name, vars[name]);
  }
}
