/**
 * wenkuGlassPrimitives.test.tsx —— `ui/wenku/WenkuGlass.kt` L85-712 三个原语的**参数表**门禁。
 *
 * 为什么要这张表：`WenkuTextButton` 有 119 处调用点，任何一个数字（按下缩放 / 按住 ↔ 松手
 * 的时长与曲线 / 内边距 / 字号 / 行高）漂一格，全站每个屏幕一起歪，而 TypeScript 完全不报错。
 * 所以这里不写「文档说应该是 22」这类自证式断言，而是：
 *
 *   1. 用 `androidReference()` 读出 **真实 Kotlin 原文**（CI 缺 live 树时回落到快照）；
 *   2. 用正则从原文里**解析**出字面量（含跨行声明）；
 *   3. 与 TS 侧导出常量 / 渲染出的 inline style 逐值比对。
 *
 * 覆盖：
 *   `WenkuGlassSurface`  L88-232   blur / surfaceTint 四分支 / 描边两档 / shadow 两档 / press .97
 *   `WenkuIconButton`    L236-312  46dp 盒 / 24dp 圆角 / 21dp glyph / .97 / 禁用 .35 / 底 ink@.06|.04
 *   `WenkuTextButton`    L319-412  22dp 圆角 / min 48 / 10|14 内边距 / 14sp / 18dp glyph / 8dp gap /
 *                                 选中 Bold / 禁用 .35 / 选中 lerp .17 / contact 120 + settle 420
 *   `WenkuPillButton`    L586-648  54 高 / 148|106 最小宽 / 22 圆角 / 22 内边距 / 15sp Bold / .975
 *   `WenkuTokens.kt`     尺寸词表 + `CONTACT_MS` / `ENTER_MS` / 两条曲线控制点
 *   `Type.kt`            `bodyLarge` / `titleLarge`（字号继承来源）
 */

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  WENKU_GLASS_BLUR_PX,
  WENKU_GLASS_PRESS_SCALE,
  WENKU_GLASS_RADIUS_PX,
  WENKU_ICON_BUTTON_DISABLED_ALPHA,
  WENKU_ICON_BUTTON_GLYPH_PX,
  WENKU_ICON_BUTTON_PRESS_SCALE,
  WENKU_ICON_BUTTON_RADIUS_PX,
  WENKU_ICON_BUTTON_REST_ALPHA_DARK,
  WENKU_ICON_BUTTON_REST_ALPHA_LIGHT,
  WENKU_ICON_BUTTON_SIZE_PX,
  WENKU_JELLY_TAP_PRESS_SCALE,
  WENKU_MENU_PANEL_BORDER_ALPHA,
  WENKU_MENU_PANEL_BORDER_PX,
  WENKU_MENU_PANEL_MAX_WIDTH_PX,
  WENKU_MENU_PANEL_PADDING_Y_PX,
  WENKU_MENU_PANEL_RADIUS_PX,
  WENKU_MENU_PANEL_WIDTH_PX,
  WENKU_PILL_BORDER_ALPHA_PRIMARY,
  WENKU_PILL_BORDER_ALPHA_SECONDARY,
  WENKU_PILL_BORDER_PX,
  WENKU_PILL_DISABLED_ALPHA,
  WENKU_PILL_GAP_PX,
  WENKU_PILL_GLYPH_PX,
  WENKU_PILL_HEIGHT_PX,
  WENKU_PILL_LABEL_SP,
  WENKU_PILL_MIN_WIDTH_PRIMARY_PX,
  WENKU_PILL_MIN_WIDTH_SECONDARY_PX,
  WENKU_PILL_PADDING_PX,
  WENKU_PILL_PRESS_SCALE,
  WENKU_PILL_RADIUS_PX,
  WENKU_PRESS_EASING,
  WENKU_PRESS_MS,
  WENKU_PRESS_TRANSITION,
  WENKU_SETTLE_EASING,
  WENKU_SETTLE_MS,
  WENKU_SETTLE_TRANSITION,
  WENKU_TEXT_BUTTON_BORDER_PX,
  WENKU_TEXT_BUTTON_DISABLED_ALPHA,
  WENKU_TEXT_BUTTON_GAP_PX,
  WENKU_TEXT_BUTTON_GLYPH_PX,
  WENKU_TEXT_BUTTON_LABEL_LETTER_SPACING_SP,
  WENKU_TEXT_BUTTON_LABEL_LINE_HEIGHT_SP,
  WENKU_TEXT_BUTTON_LABEL_SP,
  WENKU_TEXT_BUTTON_MIN_HEIGHT_PX,
  WENKU_TEXT_BUTTON_PADDING_COMPACT_PX,
  WENKU_TEXT_BUTTON_PADDING_PX,
  WENKU_TEXT_BUTTON_RADIUS_PX,
  WENKU_TEXT_BUTTON_SELECTED_FRACTION,
  WenkuGlass,
  WenkuIconButton,
  WenkuPillButton,
  WenkuTextButton,
  wenkuWithAlpha,
} from '@ui/components/wenku/WenkuGlass';

import { androidReference } from '../helpers/androidReference';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOTLIN_ROOT = 'app/src/main/java/com/example';
const GLASS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuGlass.kt`), 'utf8');
const TOKENS_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/wenku/WenkuTokens.kt`), 'utf8');
const TYPE_KT = readFileSync(androidReference(`${KOTLIN_ROOT}/ui/theme/Type.kt`), 'utf8');

/** 跨行声明压成单行空格，便于同一串做包含 / 正则断言。 */
function squeeze(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** 取顶层 `fun <sig>(…) { … }` 的函数体（Kotlin 顶层 `}` 在行首）。 */
function kotlinFun(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `Kotlin 里找不到 ${signature}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf('\n}');
  return squeeze(end === -1 ? rest : rest.slice(0, end + 2));
}

/** `val X: Dp = N.dp` / `val X: Dp = N.dp` 的取数（`WenkuTokens.kt`）。 */
function tokenDp(source: string, name: string): number {
  const match = new RegExp(`val ${name}: Dp = ([\\d.]+)\\.dp`).exec(source);
  expect(match, `WenkuTokens.kt 里找不到 ${name}`).not.toBeNull();
  return Number(match?.[1]);
}

/** `const val NAME = N`（时长 / 阈值）。 */
function constInt(source: string, name: string): number {
  const match = new RegExp(`const val ${name} = (\\d+)`).exec(source);
  expect(match, `WenkuTokens.kt 里找不到 ${name}`).not.toBeNull();
  return Number(match?.[1]);
}

/** `CubicBezierEasing(a, b, c, d)` 的字面量（`f` 后缀可有可无）。 */
function bezier(source: string, anchor: string): readonly [number, number, number, number] {
  const match = new RegExp(`${anchor}\\s*=\\s*CubicBezierEasing\\(([^)]+)\\)`).exec(source);
  expect(match, `找不到 ${anchor} 的 CubicBezierEasing`).not.toBeNull();
  const parts = (match?.[1] ?? '')
    .split(',')
    .map((part) => Number(part.trim().replace(/f$/, '')));
  expect(parts).toHaveLength(4);
  return [parts[0] ?? NaN, parts[1] ?? NaN, parts[2] ?? NaN, parts[3] ?? NaN];
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * ① 数据表：Kotlin 字面量 → TS 常量
 * ═══════════════════════════════════════════════════════════════════════════════ */

interface Row {
  /** 打印用：参数名 */
  readonly key: string;
  /** 出处（Kotlin 文件 + 行号），失败时一眼定位 */
  readonly origin: string;
  /** 从 Kotlin 原文里解析出的值 */
  readonly kt: number | string;
  /** TS 侧导出值 */
  readonly ts: number | string;
}

function push(rows: Row[], row: Row): void {
  rows.push(row);
}

describe('参数表：WenkuGlass.kt / WenkuTokens.kt / Type.kt → TS', () => {
  it('表里每一行都相等（Kotlin 字面量 vs TS 常量）', () => {
    const glass = squeeze(GLASS_KT);
    const menu = kotlinFun(GLASS_KT, 'fun WenkuMenu(');
    const rows: Row[] = [];

    /* ── WenkuGlassSurface（L88-232） ── */
    push(rows, {
      key: 'blur',
      origin: 'WenkuGlass.kt L93 `blur: Dp = 16.dp`',
      kt: Number(/fun WenkuGlassSurface\([^)]*blur: Dp = ([\d.]+)\.dp/.exec(glass)?.[1]),
      ts: WENKU_GLASS_BLUR_PX,
    });
    push(rows, {
      key: 'surface press scale',
      origin: 'WenkuGlass.kt L125 `scaleX = 1f - .03f * p * strength`',
      kt: Number(
        (1 - Number(`0.${/- \.(\d+)f \* p \* strength/.exec(glass)?.[1] ?? ''}`)).toFixed(4),
      ),
      ts: WENKU_GLASS_PRESS_SCALE,
    });
    push(rows, {
      key: 'glass radius',
      origin: 'WenkuTokens.kt L51 `GlassRadius: Dp = 28.dp`',
      kt: tokenDp(TOKENS_KT, 'GlassRadius'),
      ts: WENKU_GLASS_RADIUS_PX,
    });

    /* ── WenkuIconButton（L236-312） ── */
    push(rows, {
      key: 'icon button size',
      origin: 'WenkuTokens.kt L73 `IconButtonSize: Dp = 46.dp`',
      kt: tokenDp(TOKENS_KT, 'IconButtonSize'),
      ts: WENKU_ICON_BUTTON_SIZE_PX,
    });
    push(rows, {
      key: 'icon button radius',
      origin: 'WenkuTokens.kt L52 `IconButtonRadius: Dp = 24.dp`',
      kt: tokenDp(TOKENS_KT, 'IconButtonRadius'),
      ts: WENKU_ICON_BUTTON_RADIUS_PX,
    });
    push(rows, {
      key: 'icon glyph',
      origin: 'WenkuTokens.kt L75 `IconGlyph: Dp = 21.dp`',
      kt: tokenDp(TOKENS_KT, 'IconGlyph'),
      ts: WENKU_ICON_BUTTON_GLYPH_PX,
    });
    push(rows, {
      key: 'icon press scale',
      origin: 'WenkuGlass.kt L251 `0.97f`',
      kt: Number(/fun WenkuIconButton\([\s\S]*?targetValue = if \(pressed && enabled && !a11y\.reduceMotion\) ([\d.]+)f else 1f/.exec(glass)?.[1]),
      ts: WENKU_ICON_BUTTON_PRESS_SCALE,
    });
    push(rows, {
      key: 'icon disabled alpha',
      origin: 'WenkuGlass.kt L289 `.copy(alpha = if (enabled) 1f else .35f)`',
      kt: Number(/val glyphTint = [\s\S]*?\.copy\(alpha = if \(enabled\) 1f else \.(\d+)f\)/.exec(glass)?.[1] === undefined
        ? NaN
        : Number(`0.${/\.copy\(alpha = if \(enabled\) 1f else \.(\d+)f\)/.exec(glass)?.[1] ?? ''}`)),
      ts: WENKU_ICON_BUTTON_DISABLED_ALPHA,
    });
    push(rows, {
      key: 'icon rest alpha dark',
      origin: 'WenkuGlass.kt L272 `ink.copy(alpha = if (…isDark) 0.06f else 0.04f)`',
      kt: Number(/ink\.copy\(alpha = if \(wenkuColors\(\)\.isDark\) ([\d.]+)f else/.exec(glass)?.[1]),
      ts: WENKU_ICON_BUTTON_REST_ALPHA_DARK,
    });
    push(rows, {
      key: 'icon rest alpha light',
      origin: 'WenkuGlass.kt L272 `… else 0.04f)`',
      kt: Number(/\.isDark\) 0\.06f else ([\d.]+)f\)/.exec(glass)?.[1]),
      ts: WENKU_ICON_BUTTON_REST_ALPHA_LIGHT,
    });

    /* ── WenkuTextButton（L319-412，119 处调用） ── */
    push(rows, {
      key: 'text button radius',
      origin: 'WenkuGlass.kt L354 `shape = RoundedCornerShape(22.dp)`',
      kt: Number(/fun WenkuTextButton\([\s\S]*?shape = RoundedCornerShape\(([\d.]+)\.dp\)/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_RADIUS_PX,
    });
    push(rows, {
      key: 'text button min height',
      origin: 'WenkuGlass.kt L370 `heightIn(min = 48.dp)`',
      kt: Number(/\.heightIn\(min = ([\d.]+)\.dp\)/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_MIN_HEIGHT_PX,
    });
    push(rows, {
      key: 'text button padding compact',
      origin: 'WenkuGlass.kt L367 `if (compact) 10.dp`',
      kt: Number(/contentPadding = PaddingValues\(horizontal = if \(compact\) ([\d.]+)\.dp else/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_PADDING_COMPACT_PX,
    });
    push(rows, {
      key: 'text button padding',
      origin: 'WenkuGlass.kt L367 `else 14.dp`',
      kt: Number(/if \(compact\) 10\.dp else ([\d.]+)\.dp\)/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_PADDING_PX,
    });
    push(rows, {
      key: 'text label size',
      origin: 'WenkuGlass.kt L405 `fontSize = 14.sp`',
      kt: Number(/fontSize = ([\d.]+)\.sp, fontFamily = AppFonts\.Default, maxLines = 1/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_LABEL_SP,
    });
    push(rows, {
      key: 'text glyph size',
      origin: 'WenkuGlass.kt L378 `WenkuIcon(…, size = 18.dp, …)`',
      kt: Number(/symbol = symbol, size = ([\d.]+)\.dp, tint = resolvedColor/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_GLYPH_PX,
    });
    push(rows, {
      key: 'text glyph gap',
      origin: 'WenkuGlass.kt L384 / L399 `Spacer(Modifier.size(8.dp))`',
      kt: Number(/symbol = symbol, size = 18\.dp[\s\S]*?Spacer\(Modifier\.size\(([\d.]+)\.dp\)\)/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_GAP_PX,
    });
    push(rows, {
      key: 'text disabled alpha',
      origin: 'WenkuGlass.kt L379 / L389 / L403 `.copy(alpha = if (enabled) 1f else .35f)`',
      kt: Number(`0.${/resolvedColor\.copy\(alpha = if \(enabled\) 1f else \.(\d+)f\)/.exec(glass)?.[1] ?? ''}`),
      ts: WENKU_TEXT_BUTTON_DISABLED_ALPHA,
    });
    push(rows, {
      key: 'text selected fraction',
      origin: 'WenkuGlass.kt L355-357 `lerp(panel, primary, .17f)`',
      kt: Number(/lerp\( colors\.panel, androidx\.compose\.material3\.MaterialTheme\.colorScheme\.primary, \.(\d+)f \)/.exec(glass)?.[1] === undefined
        ? NaN
        : `0.${/lerp\( colors\.panel, androidx\.compose\.material3\.MaterialTheme\.colorScheme\.primary, \.(\d+)f \)/.exec(glass)?.[1] ?? ''}`),
      ts: WENKU_TEXT_BUTTON_SELECTED_FRACTION,
    });
    push(rows, {
      key: 'glass stroke width',
      origin: 'WenkuGlass.kt L195 / L209 `Stroke(0.7.dp.toPx())` / `border(0.7.dp, …)`',
      kt: Number(/drawPath\(outlinePath, colors\.outline\.copy[\s\S]*?Stroke\(([\d.]+)\.dp\.toPx\(\)\)/.exec(glass)?.[1]),
      ts: WENKU_TEXT_BUTTON_BORDER_PX,
    });
    /** `Type.kt` L101-108 `bodyLarge`（`Text` 只覆盖 fontSize，行高 / 字距从这里来）。 */
    push(rows, {
      key: 'label line height (bodyLarge)',
      origin: 'Type.kt L101-108 `bodyLarge = TextStyle(… lineHeight = 23.sp …)`',
      kt: Number(/bodyLarge = TextStyle\([\s\S]*?lineHeight = (-?[\d.]+)\.sp/.exec(TYPE_KT)?.[1]),
      ts: WENKU_TEXT_BUTTON_LABEL_LINE_HEIGHT_SP,
    });
    push(rows, {
      key: 'label letter spacing (bodyLarge)',
      origin: 'Type.kt L101-108 `bodyLarge = TextStyle(… letterSpacing = (-0.1).sp …)`',
      kt: Number(/bodyLarge = TextStyle\([\s\S]*?letterSpacing = \(?(-?[\d.]+)\)?\.sp/.exec(TYPE_KT)?.[1]),
      ts: WENKU_TEXT_BUTTON_LABEL_LETTER_SPACING_SP,
    });

    /* ── WenkuPillButton（L586-648） ── */
    push(rows, {
      key: 'pill height',
      origin: 'WenkuTokens.kt L76 `PillHeight: Dp = 54.dp`',
      kt: tokenDp(TOKENS_KT, 'PillHeight'),
      ts: WENKU_PILL_HEIGHT_PX,
    });
    push(rows, {
      key: 'pill radius',
      origin: 'WenkuTokens.kt L53 `PillRadius: Dp = 22.dp`',
      kt: tokenDp(TOKENS_KT, 'PillRadius'),
      ts: WENKU_PILL_RADIUS_PX,
    });
    push(rows, {
      key: 'pill min width primary',
      origin: 'WenkuGlass.kt L610 `if (primary) 148.dp`',
      kt: Number(/widthIn\(min = if \(primary\) ([\d.]+)\.dp else/.exec(glass)?.[1]),
      ts: WENKU_PILL_MIN_WIDTH_PRIMARY_PX,
    });
    push(rows, {
      key: 'pill min width secondary',
      origin: 'WenkuGlass.kt L610 `else 106.dp`',
      kt: Number(/if \(primary\) 148\.dp else ([\d.]+)\.dp\)/.exec(glass)?.[1]),
      ts: WENKU_PILL_MIN_WIDTH_SECONDARY_PX,
    });
    push(rows, {
      key: 'pill disabled alpha',
      origin: 'WenkuGlass.kt L613 `base.copy(alpha = if (enabled) 1f else 0.42f)`',
      kt: Number(/background\(base\.copy\(alpha = if \(enabled\) 1f else ([\d.]+)f\)\)/.exec(glass)?.[1]),
      ts: WENKU_PILL_DISABLED_ALPHA,
    });
    push(rows, {
      key: 'pill border width',
      origin: 'WenkuGlass.kt L614 `border(0.7.dp, …)`',
      kt: Number(/border\(([\d.]+)\.dp, colors\.ink\.copy\(alpha = if \(primary\)/.exec(glass)?.[1]),
      ts: WENKU_PILL_BORDER_PX,
    });
    push(rows, {
      key: 'pill border alpha primary',
      origin: 'WenkuGlass.kt L614 `alpha = if (primary) 0.08f`',
      kt: Number(/colors\.ink\.copy\(alpha = if \(primary\) ([\d.]+)f else/.exec(glass)?.[1]),
      ts: WENKU_PILL_BORDER_ALPHA_PRIMARY,
    });
    push(rows, {
      key: 'pill border alpha secondary',
      origin: 'WenkuGlass.kt L614 `else 0.12f`',
      kt: Number(/else ([\d.]+)f\), WenkuTokens\.pillShape\)/.exec(glass)?.[1]),
      ts: WENKU_PILL_BORDER_ALPHA_SECONDARY,
    });
    push(rows, {
      key: 'pill padding',
      origin: 'WenkuGlass.kt L628 `.padding(horizontal = 22.dp)`',
      kt: Number(/\.padding\(horizontal = ([\d.]+)\.dp\),/.exec(glass)?.[1]),
      ts: WENKU_PILL_PADDING_PX,
    });
    push(rows, {
      key: 'pill glyph',
      origin: 'WenkuGlass.kt L634 `WenkuButtonGlyph(icon, 18.dp, fg)`',
      kt: Number(/WenkuButtonGlyph\(icon, ([\d.]+)\.dp, fg\)/.exec(glass)?.[1]),
      ts: WENKU_PILL_GLYPH_PX,
    });
    push(rows, {
      key: 'pill gap',
      origin: 'WenkuGlass.kt L636 `Spacer(Modifier.size(8.dp))`',
      kt: Number(/WenkuButtonGlyph\(icon, 18\.dp, fg\)[\s\S]*?Spacer\(Modifier\.size\(([\d.]+)\.dp\)\)/.exec(glass)?.[1]),
      ts: WENKU_PILL_GAP_PX,
    });
    push(rows, {
      key: 'pill label size',
      origin: 'WenkuGlass.kt L641 `fontSize = 15.sp`',
      kt: Number(/color = fg, fontSize = ([\d.]+)\.sp, fontWeight = FontWeight\.Bold/.exec(glass)?.[1]),
      ts: WENKU_PILL_LABEL_SP,
    });
    push(rows, {
      key: 'pill press scale',
      origin: 'WenkuGlass.kt L600 `targetValue = … 0.975f else 1f`',
      kt: Number(/fun WenkuPillButton\([\s\S]*?targetValue = if \(pressed && enabled && !a11y\.reduceMotion\) ([\d.]+)f else 1f/.exec(glass)?.[1]),
      ts: WENKU_PILL_PRESS_SCALE,
    });

    /* ── WenkuJellyTapSurface（L651-677） ── */
    push(rows, {
      key: 'jelly press scale',
      origin: 'WenkuGlass.kt L662 `targetValue = … 0.985f else 1f`',
      kt: Number(/fun WenkuJellyTapSurface\([\s\S]*?targetValue = if \(pressed && enabled && !a11y\.reduceMotion\) ([\d.]+)f else 1f/.exec(glass)?.[1]),
      ts: WENKU_JELLY_TAP_PRESS_SCALE,
    });

    /* ── WenkuMenu（L716-731） ── */
    push(rows, {
      key: 'menu width',
      origin: 'WenkuTokens.kt L80 `MenuWidth: Dp = 248.dp`',
      kt: tokenDp(TOKENS_KT, 'MenuWidth'),
      ts: WENKU_MENU_PANEL_WIDTH_PX,
    });
    push(rows, {
      key: 'menu max width',
      origin: 'WenkuTokens.kt L81 `MenuMaxOverlayWidth: Dp = 440.dp`',
      kt: tokenDp(TOKENS_KT, 'MenuMaxOverlayWidth'),
      ts: WENKU_MENU_PANEL_MAX_WIDTH_PX,
    });
    push(rows, {
      key: 'menu radius',
      origin: 'WenkuTokens.kt L55 `MenuRadius: Dp = 4.dp`',
      kt: tokenDp(TOKENS_KT, 'MenuRadius'),
      ts: WENKU_MENU_PANEL_RADIUS_PX,
    });
    push(rows, {
      key: 'menu border width',
      origin: 'WenkuGlass.kt L727 `border(0.7.dp, …)`',
      kt: Number(/border\(([\d.]+)\.dp, colors\.outline/.exec(menu)?.[1]),
      ts: WENKU_MENU_PANEL_BORDER_PX,
    });
    push(rows, {
      key: 'menu border alpha',
      origin: 'WenkuGlass.kt L727 `outline.copy(alpha = 0.5f)`',
      kt: Number(/colors\.outline\.copy\(alpha = ([\d.]+)f\)/.exec(menu)?.[1]),
      ts: WENKU_MENU_PANEL_BORDER_ALPHA,
    });
    push(rows, {
      key: 'menu padding y',
      origin: 'WenkuGlass.kt L728 `.padding(vertical = 4.dp)`',
      kt: Number(/\.padding\(vertical = ([\d.]+)\.dp\)/.exec(menu)?.[1]),
      ts: WENKU_MENU_PANEL_PADDING_Y_PX,
    });

    /* ── 动效（WenkuMotion） ── */
    push(rows, {
      key: 'contact ms',
      origin: 'WenkuTokens.kt L122 `const val CONTACT_MS = 120`',
      kt: constInt(TOKENS_KT, 'CONTACT_MS'),
      ts: WENKU_PRESS_MS,
    });
    push(rows, {
      key: 'settle ms',
      origin: 'WenkuTokens.kt L123 `const val ENTER_MS = 420`（settleSpec 用它）',
      kt: constInt(TOKENS_KT, 'ENTER_MS'),
      ts: WENKU_SETTLE_MS,
    });
    push(rows, {
      key: 'press easing',
      origin: 'WenkuTokens.kt L159 `ease = CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f)`',
      kt: `cubic-bezier(${bezier(TOKENS_KT, 'val ease: Easing').join(', ')})`,
      ts: WENKU_PRESS_EASING,
    });
    push(rows, {
      key: 'settle easing',
      origin: 'WenkuTokens.kt L165 `settle = CubicBezierEasing(0.2f, 1.08f, 0.34f, 1f)`',
      kt: `cubic-bezier(${bezier(TOKENS_KT, 'val settle: Easing').join(', ')})`,
      ts: WENKU_SETTLE_EASING,
    });
    push(rows, {
      key: 'press transition',
      origin: 'contactSpec() = tween(CONTACT_MS, ease)',
      kt: `transform ${String(constInt(TOKENS_KT, 'CONTACT_MS'))}ms cubic-bezier(${bezier(TOKENS_KT, 'val ease: Easing').join(', ')})`,
      ts: WENKU_PRESS_TRANSITION,
    });
    push(rows, {
      key: 'settle transition',
      origin: 'settleSpec() = tween(ENTER_MS, settle)',
      kt: `transform ${String(constInt(TOKENS_KT, 'ENTER_MS'))}ms cubic-bezier(${bezier(TOKENS_KT, 'val settle: Easing').join(', ')})`,
      ts: WENKU_SETTLE_TRANSITION,
    });

    // 逐行比对；失败时打印整张表，一眼看出是哪一格漂了
    for (const row of rows) {
      if (Number.isNaN(row.kt as number)) {
        throw new Error(`解析失败：${row.origin}`);
      }
      expect(row.ts, `${row.key}（${row.origin}）`).toBe(row.kt);
    }
    // 表必须真的覆盖到这三个原语（防止有人删行把门禁「修绿」）
    expect(rows.length).toBeGreaterThanOrEqual(40);
    expect(rows.map((row) => row.key)).toEqual(
      expect.arrayContaining([
        'blur',
        'surface press scale',
        'icon button size',
        'text button radius',
        'text label size',
        'pill height',
        'contact ms',
        'settle ms',
      ]),
    );
  });

  it('Kotlin 侧的四个原语确实各自不同（不能都写成 .97）', () => {
    const glass = squeeze(GLASS_KT);
    expect(glass).toContain('targetValue = if (pressed && enabled && !a11y.reduceMotion) 0.97f else 1f');
    expect(glass).toContain('targetValue = if (pressed && enabled && !a11y.reduceMotion) 0.975f else 1f');
    expect(glass).toContain('targetValue = if (pressed && enabled && !a11y.reduceMotion) 0.985f else 1f');
    expect(WENKU_ICON_BUTTON_PRESS_SCALE).not.toBe(WENKU_PILL_PRESS_SCALE);
    expect(WENKU_PILL_PRESS_SCALE).not.toBe(WENKU_JELLY_TAP_PRESS_SCALE);
  });

  it('WenkuTextButton 的按下走 WenkuGlassSurface（L349-368），不是 pill 的 .975', () => {
    const body = kotlinFun(GLASS_KT, 'fun WenkuTextButton(');
    // 它把 interactionSource 交给表面，再由表面的 `.03f * strength` 决定缩放
    expect(body).toContain('interactionSource = interaction');
    expect(body).toContain('blur = 0.dp');
    expect(body).not.toContain('0.975f');
    expect(WENKU_TEXT_BUTTON_RADIUS_PX).toBe(tokenDp(TOKENS_KT, 'TextButtonRadius'));
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ② 渲染：Kotlin 值 → DOM inline style
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('渲染层：按下 / 释放的 transform 与时长真的落在 DOM 上', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('WenkuTextButton：pointerdown → scale(0.97) + 120ms ease；pointerup → none + 420ms settle', () => {
    act(() => {
      root.render(<WenkuTextButton text="导入" onClick={() => {}} />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    expect(button).not.toBeNull();

    // 静止：无缩放，但已挂 settle 过渡（Kotlin 松手回落用 settleSpec）
    expect(button.style.transform).toBe('none');
    expect(button.style.transition).toBe(WENKU_SETTLE_TRANSITION);
    expect(button.getAttribute('data-wenku-pressed')).toBe('false');

    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(button.style.transform).toBe(`scale(${String(WENKU_GLASS_PRESS_SCALE)})`);
    expect(button.style.transition).toBe(WENKU_PRESS_TRANSITION);
    expect(button.style.transition).toContain(`${String(WENKU_PRESS_MS)}ms`);
    expect(button.style.transition).toContain(WENKU_PRESS_EASING);
    expect(button.getAttribute('data-wenku-pressed')).toBe('true');

    act(() => {
      button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(button.style.transform).toBe('none');
    expect(button.style.transition).toBe(WENKU_SETTLE_TRANSITION);
    expect(button.style.transition).toContain(`${String(WENKU_SETTLE_MS)}ms`);
    expect(button.style.transition).toContain(WENKU_SETTLE_EASING);
    expect(button.getAttribute('data-wenku-pressed')).toBe('false');
  });

  it('WenkuTextButton：在元素外松手也回弹（window pointerup，Kotlin 的 press 收尾）', () => {
    act(() => {
      root.render(<WenkuTextButton text="返回" onClick={() => {}} />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(button.style.transform).toBe(`scale(${String(WENKU_GLASS_PRESS_SCALE)})`);
    act(() => {
      window.dispatchEvent(new Event('pointerup'));
    });
    expect(button.style.transform).toBe('none');
  });

  it('WenkuTextButton：pointercancel 回弹', () => {
    act(() => {
      root.render(<WenkuTextButton text="返回" onClick={() => {}} />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    act(() => {
      button.dispatchEvent(new Event('pointercancel', { bubbles: true }));
    });
    expect(button.style.transform).toBe('none');
    expect(button.style.transition).toBe(WENKU_SETTLE_TRANSITION);
  });

  it('WenkuTextButton 禁用：Kotlin 不挂 graphicsLayer ⇒ transform: none / transition: none', () => {
    act(() => {
      root.render(<WenkuTextButton text="禁用" onClick={() => {}} enabled={false} />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(button.style.transform).toBe('none');
    expect(button.style.transition).toBe('none');
    expect(button.disabled).toBe(true);
  });

  it('WenkuTextButton：14px 文案 + bodyLarge 的 23px 行高 / -0.1px 字距', () => {
    act(() => {
      root.render(<WenkuTextButton text="导入" onClick={() => {}} />);
    });
    const label = container.querySelector('.wenku-text-button__label') as HTMLElement;
    expect(label.style.fontSize).toBe(`${String(WENKU_TEXT_BUTTON_LABEL_SP)}px`);
    expect(label.style.lineHeight).toBe(`${String(WENKU_TEXT_BUTTON_LABEL_LINE_HEIGHT_SP)}px`);
    expect(label.style.letterSpacing).toBe(`${String(WENKU_TEXT_BUTTON_LABEL_LETTER_SPACING_SP)}px`);
  });

  it('WenkuTextButton：highContrast 压过 selected（L154-159 的 when 顺序）', () => {
    act(() => {
      root.render(<WenkuTextButton text="筛选" onClick={() => {}} selected highContrast />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    // 高对比分支是不透明 panel，不能再出现 lerp 的 color-mix
    expect(button.style.background).not.toContain('color-mix');
    expect(button.style.background).toContain('253');
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('WenkuTextButton：selected 走 lerp(panel, primary, .17)', () => {
    act(() => {
      root.render(<WenkuTextButton text="筛选" onClick={() => {}} selected />);
    });
    const button = container.querySelector('button.wenku-text-button') as HTMLButtonElement;
    expect(button.style.background).toContain('color-mix');
    expect(button.style.background).toContain(
      `${String(Number(((1 - WENKU_TEXT_BUTTON_SELECTED_FRACTION) * 100).toFixed(2)))}%`,
    );
    expect(button.style.background).toContain(
      `${String(Number((WENKU_TEXT_BUTTON_SELECTED_FRACTION * 100).toFixed(2)))}%`,
    );
  });

  it('WenkuIconButton：pointerdown → scale(0.97) / 松手 420ms', () => {
    act(() => {
      root.render(<WenkuIconButton symbol="Search" contentDescription="搜索" onClick={() => {}} />);
    });
    const button = container.querySelector('button.wenku-icon-button') as HTMLButtonElement;
    expect(button.style.transform).toBe('none');
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(button.style.transform).toBe(`scale(${String(WENKU_ICON_BUTTON_PRESS_SCALE)})`);
    expect(button.style.transition).toBe(WENKU_PRESS_TRANSITION);
    act(() => {
      button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(button.style.transform).toBe('none');
    expect(button.style.transition).toBe(WENKU_SETTLE_TRANSITION);
  });

  it('WenkuIconButton：显式 tint 在禁用时同样乘 .35（L288-289 先取色再 copy）', () => {
    act(() => {
      root.render(
        <WenkuIconButton symbol="Search" contentDescription="搜索" tint="#ff0000" enabled={false} onClick={() => {}} />,
      );
    });
    const glyph = container.querySelector('svg.wenku-icon') as SVGElement;
    expect(glyph.style.color).toBe(wenkuWithAlpha('#ff0000', WENKU_ICON_BUTTON_DISABLED_ALPHA));
    expect(glyph.style.color).toContain(String(WENKU_ICON_BUTTON_DISABLED_ALPHA));
  });

  it('WenkuPillButton：pointerdown → scale(0.975)', () => {
    act(() => {
      root.render(<WenkuPillButton text="开始" onClick={() => {}} />);
    });
    const button = container.querySelector('button.wenku-pill-button') as HTMLButtonElement;
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(button.style.transform).toBe(`scale(${String(WENKU_PILL_PRESS_SCALE)})`);
    expect(button.style.transition).toBe(WENKU_PRESS_TRANSITION);
  });

  it('WenkuGlass：blur=0 ⇒ 无 backdrop-filter + 0.38 描边（L157 / L209），底色仍走 blurEnabled 分支', () => {
    // `blur > 0.dp` 只出现在 L152 的 `realtime` 里；`surfaceTint` 的第三/四支判据是
    // `a11y.blurEnabled`（L157-158）。同一行 Kotlin 的 `WenkuTextButton`
    // （`WenkuGlassSurface(blur = 0.dp)`，L359）拿到的也是 `panel@(.86/.72)` —— 两个原语必须一致。
    const surface = kotlinFun(GLASS_KT, 'fun WenkuGlassSurface(');
    const blurEnabledAlpha = /a11y\.blurEnabled -> colors\.panel\.copy\(alpha = if \(colors\.isDark\) ([\d.]+)f else ([\d.]+)f\)/.exec(
      surface,
    );
    const disabledAlpha = /else -> colors\.panel\.copy\(alpha = ([\d.]+)f\)/.exec(surface);
    expect(blurEnabledAlpha, 'Kotlin 里没解析出 surfaceTint 的 blurEnabled 分支').not.toBeNull();
    expect(disabledAlpha, 'Kotlin 里没解析出 surfaceTint 的 .95 兜底').not.toBeNull();
    const lightAlpha = Number(blurEnabledAlpha?.at(2));
    const opaqueAlpha = Number(disabledAlpha?.at(1));
    expect(lightAlpha).toBe(0.72);
    expect(opaqueAlpha).toBe(0.95);

    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} />);
    });
    const node = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(node.style.backdropFilter).toBe('none');
    expect(node.style.background).toContain(String(lightAlpha));
    expect(node.style.borderColor).toContain('0.38');

    // `.95` 那一支要 `blurEnabled == false`（L158）
    act(() => {
      root.render(<WenkuGlass testId="glass" blur={0} blurEnabled={false} />);
    });
    const opaque = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(opaque.style.background).toContain(String(opaqueAlpha));
  });

  it('WenkuGlass：tint 压过 surfaceTint，并带上 0.97 的按下缩放', () => {
    act(() => {
      root.render(<WenkuGlass testId="glass" tint="rgba(9, 9, 9, 0.5)" onClick={() => {}} />);
    });
    const node = container.querySelector('[data-testid="glass"]') as HTMLElement;
    expect(node.style.background).toBe('rgba(9, 9, 9, 0.5)');
    expect(node.getAttribute('role')).toBe('button');
    act(() => {
      node.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(node.style.transform).toBe(`scale(${String(WENKU_GLASS_PRESS_SCALE)})`);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════════
 * ③ `copy(alpha = …)` 的等价物
 * ═══════════════════════════════════════════════════════════════════════════════ */

describe('wenkuWithAlpha：Kotlin 的 Color.copy(alpha) 语义', () => {
  it('#rrggbb / #rgb / rgba() 都重写 alpha，其余退回 color-mix', () => {
    expect(wenkuWithAlpha('#ff0000', 0.35)).toBe('rgba(255, 0, 0, 0.35)');
    expect(wenkuWithAlpha('#0f0', 1)).toBe('rgba(0, 255, 0, 1)');
    expect(wenkuWithAlpha('#11223380', 0.5)).toBe('rgba(17, 34, 51, 0.5)');
    expect(wenkuWithAlpha('rgba(1, 2, 3, 0.9)', 0.35)).toBe('rgba(1, 2, 3, 0.35)');
    expect(wenkuWithAlpha('var(--wenku-ink)', 0.35)).toBe(
      'color-mix(in srgb, var(--wenku-ink) 35%, transparent)',
    );
    // alpha = 1 的不可解析色原样返回（不引入无意义的 mix）
    expect(wenkuWithAlpha('var(--wenku-ink)', 1)).toBe('var(--wenku-ink)');
  });
});
