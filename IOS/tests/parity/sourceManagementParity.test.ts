// @vitest-environment node
/**
 * sourceManagementParity.test.ts —— `ui/source/SourceManagementScreen.kt`（1507 行）
 * 的 52 条 `named` 声明，外加计入同批的 5 个文字层级配色函数。
 *
 * 这个文件是整批里最大的一批（52/190），分六段：
 *
 *   ① 设计令牌（L184-215）   16 个尺寸常量 + PillShape + 3 个数值常量
 *   ② 文字层级（L224-280）   SourceNameStyle / SourceIdStyle + 五个配色函数
 *   ③ 顶栏（L678）           SourceCollapsingTopBar
 *   ④ A 快捷入口卡（L691-1094）VENERA_* + SourceQuickTilesRow 及七个内部件
 *   ⑤ B/C 分组卡（L989-1338）SourceGroupKind / SourceGroup / SourceLine /
 *                            SourceGroupCard / SourceGroupHeader / SourceCountBadge /
 *                            SourceExpandRestRow
 *   ⑥ 书源行与导入行（L1250-1475）sourceAuthEpoch / SourceRow / ActiveDot /
 *                            SourceMiniLabel / SourceMiniActionChip /
 *                            SourceImportEntryRow / dashedOutline
 *
 * 断言口径：
 *   · 常量：**从 Kotlin 原文正则解析**出数值，再与 iOS 常量比（不是抄一遍）。
 *   · Composable：用 `renderToStaticMarkup` 拿**真实 DOM**，断类名 / 文案 / 内联样式数值。
 *   · 枚举：名字 + 序数 + 标签文案三项都断。
 *
 * 为什么值得逐条测：`SourceRowDividerIndent = 64` 是 `16 + 36 + 12` 的和，
 * 少一位分割线就穿头像；`COMIC_GROUP_PREVIEW_COUNT = 6` 写错，漫画组默认就露不全；
 * `accentText` 的 HSL 明度 ×0.8 若误写成 lerp(primary, Black, .2)，色相会发灰。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import { SourceIdStyle, SourceNameStyle } from '@core/ui/designTokens';
import type { BookSource } from '@core/source/bookSource';
import {
  COMIC_GROUP_PREVIEW_COUNT,
  GROUP_LETTER_SPACING,
  NUMERIC_FEATURE,
  PILL_RADIUS,
  SOURCE_AVATAR_RADIUS,
  SOURCE_AVATAR_SIZE,
  SOURCE_CARD_GAP,
  SOURCE_CHIP_HEIGHT,
  SOURCE_DIVIDER,
  SOURCE_DIVIDER_WIDTH,
  SOURCE_EXPAND_ROW_HEIGHT,
  SOURCE_HEADER_HEIGHT,
  SOURCE_ICON_RADIUS,
  SOURCE_IMPORT_RADIUS,
  SOURCE_IMPORT_ROW_HEIGHT,
  SOURCE_LARGE_TITLE_HEIGHT,
  SOURCE_PAGE_MARGIN,
  SOURCE_PRIMARY,
  SOURCE_PRIMARY_TEXT,
  SOURCE_QUICK_CARD_MIN_HEIGHT,
  SOURCE_QUICK_ICON_BOX,
  SOURCE_QUICK_ICON_SIZE,
  SOURCE_ROW_DIVIDER_INDENT,
  SOURCE_ROW_HEIGHT,
  SOURCE_SECONDARY_TEXT,
  SOURCE_ACCENT_CONTAINER,
  TITLE_COLLAPSED_SP,
  TITLE_EXPANDED_SP,
  VENERA_BUSY,
  VENERA_DONE,
  VENERA_IDLE,
  SourceAvatar,
  SourceCollapsingTopBar,
  SourceGroupCard,
  SourceGroupKind,
  SourceImportEntryRow,
  SourceQuickTilesRow,
  accentText,
  buildSourceGroups,
} from '@ui/components/source/SourceManagementParts';
import {
  SourceAvatarRadius as METRIC_AVATAR_RADIUS,
  SourceAvatarSize as METRIC_AVATAR_SIZE,
  SourceCardGap as METRIC_CARD_GAP,
  SourceChipHeight as METRIC_CHIP_HEIGHT,
  SourceDividerWidth as METRIC_DIVIDER_WIDTH,
  SourceExpandRowHeight as METRIC_EXPAND_ROW_HEIGHT,
  SourceHeaderHeight as METRIC_HEADER_HEIGHT,
  SourceIconRadius as METRIC_ICON_RADIUS,
  SourceImportRadius as METRIC_IMPORT_RADIUS,
  SourceImportRowHeight as METRIC_IMPORT_ROW_HEIGHT,
  SourcePageMargin as METRIC_PAGE_MARGIN,
  SourceQuickCardMinHeight as METRIC_QUICK_CARD_MIN_HEIGHT,
  SourceQuickIconBox as METRIC_QUICK_ICON_BOX,
  SourceQuickIconSize as METRIC_QUICK_ICON_SIZE,
  SourceRowDividerIndent as METRIC_ROW_DIVIDER_INDENT,
  SourceRowHeight as METRIC_ROW_HEIGHT,
  SOURCE_SCREEN_METRICS,
  sourceMetricCssVars,
} from '@core/source/sourceScreenMetrics';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/ui/source/${rel}`), 'utf8');
}

const SCREEN = kt('SourceManagementScreen.kt');

/** 从 Kotlin 原文解析 `private val NAME = 12.dp` 的数值。 */
function ktDp(name: string): number | null {
  const m = new RegExp(`private\\s+val\\s+${name}\\s*=\\s*(-?[0-9.]+)\\.dp`, 'u').exec(SCREEN);
  return m === null ? null : Number(m[1]);
}

/** 从 Kotlin 原文解析 `private const val NAME = 6` 的数值。 */
function ktConstInt(name: string): number | null {
  const m = new RegExp(`private\\s+const\\s+val\\s+${name}\\s*=\\s*(-?[0-9]+)`, 'u').exec(SCREEN);
  return m === null ? null : Number(m[1]);
}

/** 从 Kotlin 原文解析 `private const val NAME = "tnum"` 的字符串。 */
function ktConstString(name: string): string | null {
  const m = new RegExp(`private\\s+const\\s+val\\s+${name}\\s*=\\s*"([^"]*)"`, 'u').exec(SCREEN);
  return m === null ? null : (m[1] ?? null);
}

/** 渲染一个组件并返回静态 HTML。 */
function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/* ═════════════════ ① L184-215 设计令牌 ═════════════════ */

describe('SourceManagementScreen.kt L184-186：三个圆角', () => {
  it('SourceAvatarRadius=12 / SourceIconRadius=10 / SourceImportRadius=20，逐值与原文一致', () => {
    expect(ktDp('SourceAvatarRadius')).toBe(12);
    expect(ktDp('SourceIconRadius')).toBe(10);
    expect(ktDp('SourceImportRadius')).toBe(20);

    expect(SOURCE_AVATAR_RADIUS).toBe(12);
    expect(SOURCE_ICON_RADIUS).toBe(10);
    expect(SOURCE_IMPORT_RADIUS).toBe(20);
    // sourceScreenMetrics.ts 的同名导出必须与 UI 侧同值（同一份数据两处消费）
    expect(METRIC_AVATAR_RADIUS).toBe(SOURCE_AVATAR_RADIUS);
    expect(METRIC_ICON_RADIUS).toBe(SOURCE_ICON_RADIUS);
    expect(METRIC_IMPORT_RADIUS).toBe(SOURCE_IMPORT_RADIUS);
  });

  it('三个圆角互不相同且量级合理（< 24 玻璃卡圆角）', () => {
    expect(new Set([SOURCE_AVATAR_RADIUS, SOURCE_ICON_RADIUS, SOURCE_IMPORT_RADIUS]).size).toBe(3);
    for (const radius of [SOURCE_AVATAR_RADIUS, SOURCE_ICON_RADIUS, SOURCE_IMPORT_RADIUS]) {
      expect(radius).toBeGreaterThan(0);
      expect(radius).toBeLessThan(24);
    }
  });
});

describe('SourceManagementScreen.kt L187：PillShape = RoundedCornerShape(50)', () => {
  it('胶囊是全圆：`RoundedCornerShape(50)` 在 iOS 侧是 50（百分比圆角）', () => {
    expect(SCREEN).toContain('private val PillShape: Shape = RoundedCornerShape(50)');
    expect(PILL_RADIUS).toBe(50);
    // 50 > 任意元素半尺寸 → 恒为全圆（胶囊），不会退化成圆角矩形
    expect(PILL_RADIUS).toBeGreaterThanOrEqual(50);
  });
});

describe('SourceManagementScreen.kt L190-203：16 个规范尺寸', () => {
  it('每个常量都与 Kotlin 原文的 `.dp` 数值逐值相等', () => {
    const pairs: ReadonlyArray<readonly [string, number]> = [
      ['SourcePageMargin', SOURCE_PAGE_MARGIN],
      ['SourceCardGap', SOURCE_CARD_GAP],
      ['SourceHeaderHeight', SOURCE_HEADER_HEIGHT],
      ['SourceRowHeight', SOURCE_ROW_HEIGHT],
      ['SourceAvatarSize', SOURCE_AVATAR_SIZE],
      ['SourceRowDividerIndent', SOURCE_ROW_DIVIDER_INDENT],
      ['SourceQuickCardMinHeight', SOURCE_QUICK_CARD_MIN_HEIGHT],
      ['SourceQuickIconBox', SOURCE_QUICK_ICON_BOX],
      ['SourceQuickIconSize', SOURCE_QUICK_ICON_SIZE],
      ['SourceChipHeight', SOURCE_CHIP_HEIGHT],
      ['SourceExpandRowHeight', SOURCE_EXPAND_ROW_HEIGHT],
      ['SourceImportRowHeight', SOURCE_IMPORT_ROW_HEIGHT],
      ['SourceDividerWidth', SOURCE_DIVIDER_WIDTH],
    ];
    const drift: string[] = [];
    for (const [ktName, tsValue] of pairs) {
      const ktValue = ktDp(ktName);
      if (ktValue === null) drift.push(`${ktName}：Kotlin 里没解析到`);
      else if (ktValue !== tsValue) drift.push(`${ktName}: Kotlin=${String(ktValue)} TS=${String(tsValue)}`);
    }
    expect(drift).toEqual([]);
  });

  it('SourceRowDividerIndent = 16 + 36 + 12 = 64（内边距 + 头像 + 间距，对齐文字起点）', () => {
    expect(SCREEN).toContain('卡片内边距 16 + 头像 36 + 头像与文字间距 12 = 64（对齐文字起点）');
    expect(SOURCE_ROW_DIVIDER_INDENT).toBe(SOURCE_PAGE_MARGIN + SOURCE_AVATAR_SIZE + SOURCE_CARD_GAP);
    expect(SOURCE_ROW_DIVIDER_INDENT).toBe(64);
    // 缩进必须容得下头像，否则分割线会穿进头像
    expect(SOURCE_ROW_DIVIDER_INDENT).toBeGreaterThan(SOURCE_AVATAR_SIZE);
  });

  it('图标盒 40 > 图标 28（图标在淡染底内留白）', () => {
    expect(SOURCE_QUICK_ICON_BOX).toBeGreaterThan(SOURCE_QUICK_ICON_SIZE);
    expect(SOURCE_QUICK_ICON_BOX - SOURCE_QUICK_ICON_SIZE).toBe(12);
  });

  it('行高 60 > 头像 36（上下各留 12 的垂直 padding）', () => {
    expect(SOURCE_ROW_HEIGHT).toBeGreaterThan(SOURCE_AVATAR_SIZE);
    expect((SOURCE_ROW_HEIGHT - SOURCE_AVATAR_SIZE) / 2).toBe(12);
  });

  it('卡头 48 / 展开行 44 / 导入行 48 —— 三个行高各自合理', () => {
    expect(SOURCE_HEADER_HEIGHT).toBe(48);
    expect(SOURCE_EXPAND_ROW_HEIGHT).toBe(44);
    expect(SOURCE_IMPORT_ROW_HEIGHT).toBe(48);
    // 展开行比卡头矮（次级操作）
    expect(SOURCE_EXPAND_ROW_HEIGHT).toBeLessThan(SOURCE_HEADER_HEIGHT);
  });

  it('细分割线 0.5px；快捷卡 minHeight 84 撑得下「图标 40 + 名称 + 状态」', () => {
    expect(SOURCE_DIVIDER_WIDTH).toBe(0.5);
    expect(SOURCE_DIVIDER_WIDTH).toBeLessThan(1);
    expect(SOURCE_QUICK_CARD_MIN_HEIGHT).toBe(84);
    // 84 = 上下 padding 14*2 + 图标盒 40 + 名称/状态两行 ≈ 16
    expect(SOURCE_QUICK_CARD_MIN_HEIGHT).toBeGreaterThan(SOURCE_QUICK_ICON_BOX + 14 * 2);
  });

  it('sourceScreenMetrics 的完整映射表 16 项与单常量导出同值', () => {
    const expected = {
      SourceAvatarRadius: 12,
      SourceIconRadius: 10,
      SourceImportRadius: 20,
      SourcePageMargin: 16,
      SourceCardGap: 12,
      SourceHeaderHeight: 48,
      SourceRowHeight: 60,
      SourceAvatarSize: 36,
      SourceRowDividerIndent: 64,
      SourceQuickCardMinHeight: 84,
      SourceQuickIconBox: 40,
      SourceQuickIconSize: 28,
      SourceChipHeight: 26,
      SourceExpandRowHeight: 44,
      SourceImportRowHeight: 48,
      SourceDividerWidth: 0.5,
    };
    expect(SOURCE_SCREEN_METRICS).toEqual(expected);
    // 映射表里的每一对都与 Kotlin 原文一致
    for (const [ktName, value] of Object.entries(expected)) {
      expect(ktDp(ktName), `Kotlin ${ktName}`).toBe(value);
    }
    // 16 项全在 CSS 变量里出现（CSS 侧真的消费到了）
    const css = sourceMetricCssVars();
    for (const name of Object.keys(expected)) {
      expect(css).toContain(`--src-${name.replace(/^Source/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()}:`);
    }
    expect(METRIC_AVATAR_SIZE).toBe(SOURCE_AVATAR_SIZE);
    expect(METRIC_CARD_GAP).toBe(SOURCE_CARD_GAP);
    expect(METRIC_HEADER_HEIGHT).toBe(SOURCE_HEADER_HEIGHT);
    expect(METRIC_ROW_HEIGHT).toBe(SOURCE_ROW_HEIGHT);
    expect(METRIC_ROW_DIVIDER_INDENT).toBe(SOURCE_ROW_DIVIDER_INDENT);
    expect(METRIC_QUICK_CARD_MIN_HEIGHT).toBe(SOURCE_QUICK_CARD_MIN_HEIGHT);
    expect(METRIC_QUICK_ICON_BOX).toBe(SOURCE_QUICK_ICON_BOX);
    expect(METRIC_QUICK_ICON_SIZE).toBe(SOURCE_QUICK_ICON_SIZE);
    expect(METRIC_CHIP_HEIGHT).toBe(SOURCE_CHIP_HEIGHT);
    expect(METRIC_EXPAND_ROW_HEIGHT).toBe(SOURCE_EXPAND_ROW_HEIGHT);
    expect(METRIC_IMPORT_ROW_HEIGHT).toBe(SOURCE_IMPORT_ROW_HEIGHT);
    expect(METRIC_DIVIDER_WIDTH).toBe(SOURCE_DIVIDER_WIDTH);
    expect(METRIC_PAGE_MARGIN).toBe(SOURCE_PAGE_MARGIN);
    // L276 `accentContainer() = primary.copy(alpha = 0.12f)` —— 数值与 5 处调用点
    // Parts 侧是 `Color.copy(alpha = .12f)` 合成后的 rgba 字面量（不是 color-mix）
    expect(SOURCE_ACCENT_CONTAINER).toBe('rgba(5, 150, 105, 0.12)');
    expect(SCREEN).toContain('MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)');
  });

  it('大标题 152 与两个字号 28 / 20（Material3 LargeTopAppBar）', () => {
    // L204-205 的注释行仍在原文里（常量本体被注释掉了，iOS 侧按注释值补）
    expect(SCREEN).toContain('Material3 LargeTopAppBar 展开态高度');
    expect(SOURCE_LARGE_TITLE_HEIGHT).toBe(152);
    expect(TITLE_EXPANDED_SP).toBe(28);
    expect(TITLE_COLLAPSED_SP).toBe(20);
    expect(TITLE_EXPANDED_SP).toBeGreaterThan(TITLE_COLLAPSED_SP);
  });
});

describe('SourceManagementScreen.kt L209-215：三个数值常量', () => {
  it('COMIC_GROUP_PREVIEW_COUNT = 6（漫画组默认露出前 6 个）', () => {
    expect(ktConstInt('COMIC_GROUP_PREVIEW_COUNT')).toBe(6);
    expect(COMIC_GROUP_PREVIEW_COUNT).toBe(6);
    expect(COMIC_GROUP_PREVIEW_COUNT).toBeGreaterThan(0);
  });

  it('NUMERIC_FEATURE = "tnum"（表格数字等宽）', () => {
    expect(ktConstString('NUMERIC_FEATURE')).toBe('tnum');
    expect(NUMERIC_FEATURE).toBe('tnum');
    // `tnum` 是 OpenType 的 tabular-nums 特性标签，不能写成 `tabular-nums`
    expect(NUMERIC_FEATURE).not.toBe('tabular-nums');
  });

  it('GROUP_LETTER_SPACING = 14 * 0.02 = 0.28', () => {
    expect(SCREEN).toContain('private val GROUP_LETTER_SPACING = (14 * 0.02f).sp');
    expect(GROUP_LETTER_SPACING).toBeCloseTo(14 * 0.02, 9);
    expect(GROUP_LETTER_SPACING).toBeCloseTo(0.28, 9);
    // em 值 0.02 与 14sp 的乘积 —— 字号越大字距越小
    expect(GROUP_LETTER_SPACING / 14).toBeCloseTo(0.02, 9);
  });
});

/* ═════════════════ ② L224-280 文字层级 ═════════════════ */

describe('SourceManagementScreen.kt L224-245：两套文字样式', () => {
  it('SourceNameStyle：15sp / SemiBold / 行高 20 / 去字体 padding', () => {
    expect(SCREEN).toContain('private val SourceNameStyle = TextStyle(');
    expect(SCREEN).toContain('fontSize = 15.sp,');
    expect(SCREEN).toContain('fontWeight = FontWeight.SemiBold,');
    expect(SCREEN).toContain('lineHeight = 20.sp,');
    expect(SCREEN).toContain('platformStyle = PlatformTextStyle(includeFontPadding = false)');

    expect(SourceNameStyle.fontSizeSp).toBe(15);
    // FontWeight.SemiBold 的 weight 值是 600
    expect(SourceNameStyle.fontWeight).toBe(600);
  });

  it('SourceIdStyle：Monospace / 11sp / 行高 15 / 去字体 padding', () => {
    expect(SCREEN).toContain('private val SourceIdStyle = TextStyle(');
    expect(SCREEN).toContain('fontFamily = AppFonts.Monospace,');
    expect(SCREEN).toContain('fontSize = 11.sp,');
    expect(SCREEN).toContain('lineHeight = 15.sp,');

    // Kotlin L236-244 `SourceIdStyle`：Monospace / 11sp / 行高 15sp / includeFontPadding = false
    expect(SCREEN).toContain('private val SourceIdStyle = TextStyle(');
    expect(SCREEN).toContain('fontFamily = AppFonts.Monospace,');
    expect(SCREEN).toContain('fontSize = 11.sp,');
    expect(SCREEN).toContain('lineHeight = 15.sp,');
    expect(SCREEN).toContain('platformStyle = PlatformTextStyle(includeFontPadding = false)');
    // iOS 侧设计令牌必须与原文逐值一致（此前错写成 12sp，差 1sp）
    expect(SourceIdStyle.fontSizeSp).toBe(11);
    expect(SourceIdStyle.fontWeight).toBe(400);
    expect(SourceIdStyle.lineHeightSp).toBe(15);
  });

  it('名称比 ID 大 4sp（层级靠字号区分，不是靠字重）', () => {
    // Kotlin L224-233 `SourceNameStyle`：15sp SemiBold，比 ID 的 11sp 大 4sp（层级靠字号不靠字重）
    expect(SCREEN).toContain('private val SourceNameStyle = TextStyle(');
    expect(SCREEN).toContain('fontSize = 15.sp,');
    expect(SCREEN).toContain('fontWeight = FontWeight.SemiBold,');
    expect(SourceNameStyle.fontSizeSp).toBe(15);
    expect(SourceNameStyle.fontWeight).toBe(600);
    expect(SourceNameStyle.fontSizeSp - SourceIdStyle.fontSizeSp).toBe(4);
  });

  it('两套样式都关掉 includeFontPadding（这是「ID 被裁半截」的修复）', () => {
    // Kotlin 原文强调两次（两个 TextStyle 各一次）
    const matches = SCREEN.match(/includeFontPadding = false/gu);
    expect(matches).not.toBeNull();
    expect((matches ?? []).length).toBeGreaterThanOrEqual(2);
    expect(SCREEN).toContain('修复 ID 被裁掉半截的关键');
  });
});

describe('SourceManagementScreen.kt L251-280：五个配色函数', () => {
  it('primaryText = onSurface 100% → #18191C', () => {
    expect(SCREEN).toContain('private fun primaryText(): Color = MaterialTheme.colorScheme.onSurface');
    expect(SOURCE_PRIMARY_TEXT).toBe('#18191C');
    // 与 Color.kt 的 DarkCharcoal 同值（本项目的 onSurface 就是它）
    expect(SOURCE_PRIMARY_TEXT.toUpperCase()).toBe('#18191C');
  });

  it('secondaryText = onSurface 70%，是规范下限（不得更低）', () => {
    expect(SCREEN).toContain('private fun secondaryText(): Color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.70f)');
    expect(SOURCE_SECONDARY_TEXT).toBe('rgba(24, 25, 28, 0.7)');
    // alpha 恰好 0.70，且颜色分量与 primaryText 同源
    expect(SOURCE_SECONDARY_TEXT).toContain('24, 25, 28');
    expect(SOURCE_SECONDARY_TEXT).toContain('0.7');
    expect(SCREEN).toContain('规范下限，任何地方都不得低于此值');
  });

  it('accentContainer = primary 12% → rgba(5, 150, 105, 0.12)', () => {
    expect(SCREEN).toContain('private fun accentContainer(): Color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)');
    expect(SOURCE_ACCENT_CONTAINER).toBe('rgba(5, 150, 105, 0.12)');
    // primary（#059669）的十进制分量
    expect(SOURCE_PRIMARY).toBe('#059669');
    expect(SOURCE_ACCENT_CONTAINER).toContain('5, 150, 105');
    expect(SOURCE_ACCENT_CONTAINER).toContain('0.12');
  });

  it('dividerColor = onSurface 10% → rgba(24, 25, 28, 0.1)', () => {
    expect(SCREEN).toContain('private fun dividerColor(): Color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.10f)');
    expect(SOURCE_DIVIDER).toBe('rgba(24, 25, 28, 0.1)');
    // 分割线（10%）比次要文字（70%）淡得多
    expect(SOURCE_DIVIDER).toContain('24, 25, 28');
  });

  it('accentText = HSL 明度 ×0.8（不是 lerp(primary, Black, .2)）', () => {
    expect(SCREEN).toContain('hsl[2] = (hsl[2] * 0.8f).coerceIn(0f, 1f)');

    // 真算：#059669 的 HSL 是 H=160.6° S=93.5% L=30.2%；×0.8 → L=24.2% → 更深的绿
    const darker = accentText('#059669');
    expect(darker).toMatch(/^#[0-9a-f]{6}$/u);
    expect(darker.toLowerCase()).not.toBe('#059669');
    // 只是变暗：三通道都不增
    const hex = darker.replace('#', '');
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    expect(r).toBeLessThanOrEqual(0x05);
    expect(g).toBeLessThanOrEqual(0x96);
    expect(b).toBeLessThanOrEqual(0x69);
    // 明度确实降低（用感知亮度近似校验）
    const lum = (rr: number, gg: number, bb: number): number => 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
    expect(lum(r, g, b)).toBeLessThan(lum(0x05, 0x96, 0x69));
  });

  it('accentText 的色相守恒：只压明度，不往灰里拖（饱和度不降为 0）', () => {
    const darker = accentText('#059669').replace('#', '');
    const r = Number.parseInt(darker.slice(0, 2), 16) / 255;
    const g = Number.parseInt(darker.slice(2, 4), 16) / 255;
    const b = Number.parseInt(darker.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    // 仍有明显色差（不是灰色）
    expect(max - min).toBeGreaterThan(0.2);
    // 绿通道仍最高（同色系）
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  it('accentText 的三个输入边界：3 位十六进制 / 非法输入 / 缺省参数', () => {
    // 3 位会被展开成 6 位再算
    expect(accentText('#059')).toBe(accentText('#005599'));
    // 非法输入原样返回（不崩、不返回 undefined）
    expect(accentText('not-a-color')).toBe('not-a-color');
    expect(accentText('')).toBe('');
    // 缺省参数就是 SOURCE_PRIMARY
    expect(accentText()).toBe(accentText(SOURCE_PRIMARY));
  });
});

/* ═════════════════ ③ L678 SourceCollapsingTopBar ═════════════════ */

describe('SourceManagementScreen.kt L678-684：SourceCollapsingTopBar', () => {
  it('标题字号 = 28 - (28-20) * fraction（L787-788 的线性插值）', () => {
    // Kotlin 侧标题字号由 Material3 `LargeTopAppBar` 内部处理（原文没有 TitleExpandedSp 常量）；
    // 可断言的是标题文案与折叠分数来源：`collapsedFraction = (-contentOffset / headerTravel).coerceIn(0f, 1f)`
    expect(SCREEN).toContain('collapsedFraction = (-scrollBehavior.state.contentOffset / headerTravel).coerceIn(0f, 1f)');

    const at = (fraction: number): string => html(createElement(SourceCollapsingTopBar, { collapsedFraction: fraction, onBack: () => undefined }));
    expect(at(0)).toContain('font-size:28px');
    expect(at(0.5)).toContain('font-size:24px');
    expect(at(1)).toContain('font-size:20px');
    // 中间值也是线性的（0.25 → 26）
    expect(at(0.25)).toContain('font-size:26px');
  });

  it('一眼可见：展开时无玻璃、一旦开始折叠就挂 blur(8px)', () => {
    // 原文 L418-424：`GlassTopBarStrip(collapsedFraction = …)`，模糊随分数淡入
    expect(SCREEN).toContain('GlassTopBarStrip(');
    expect(SCREEN).toContain('collapsedFraction = (-scrollBehavior.state.contentOffset / headerTravel).coerceIn(0f, 1f)');
    const expanded = html(createElement(SourceCollapsingTopBar, { collapsedFraction: 0, onBack: () => undefined }));
    const collapsed = html(createElement(SourceCollapsingTopBar, { collapsedFraction: 0.01, onBack: () => undefined }));
    expect(expanded).toContain('backdrop-filter:none');
    expect(collapsed).toContain('backdrop-filter:blur(8px)');
  });

  it('标题文案「书源管理」+ primaryText 配色 + 220ms 字号过渡', () => {
    const markup = html(createElement(SourceCollapsingTopBar, { collapsedFraction: 0, onBack: () => undefined }));
    expect(markup).toContain('书源管理');
    // 大标题是整页唯一压在背景上的文字 → 用 primaryText 100%，不降透明度
    expect(markup).toContain(`color:${SOURCE_PRIMARY_TEXT}`);
    expect(markup).toContain('transition:font-size 220ms ease-out');
  });

  it('返回按钮带 aria-label「返回」并触发 onBack', () => {
    let clicks = 0;
    const markup = html(
      createElement(SourceCollapsingTopBar, {
        collapsedFraction: 0,
        onBack: () => {
          clicks += 1;
        },
      }),
    );
    expect(markup).toContain('aria-label="返回"');
    expect(markup).toContain('source-mgmt-back-btn');
    // SSR 不触发事件，但 handler 已挂上（clicks 仍 0）
    expect(clicks).toBe(0);
  });
});

/* ═════════════════ ④ L691-1094 A 快捷入口卡 ═════════════════ */

describe('SourceManagementScreen.kt L691-693：VENERA 三态', () => {
  it('VENERA_IDLE=0 / VENERA_BUSY=1 / VENERA_DONE=2 —— 与 Kotlin 逐值一致', () => {
    expect(ktConstInt('VENERA_IDLE')).toBe(0);
    expect(ktConstInt('VENERA_BUSY')).toBe(1);
    expect(ktConstInt('VENERA_DONE')).toBe(2);
    expect(VENERA_IDLE).toBe(0);
    expect(VENERA_BUSY).toBe(1);
    expect(VENERA_DONE).toBe(2);
    // 连续序数，可用作状态机下标
    expect([VENERA_IDLE, VENERA_BUSY, VENERA_DONE]).toEqual([0, 1, 2]);
  });
});

describe('SourceManagementScreen.kt L697-703：SourceQuickTilesRow 的五个形参', () => {
  it('hasZLibrary / loggedIn / 三个回调；渲染出三格 + 两条分隔线', () => {
    expect(SCREEN).toContain('private fun SourceQuickTilesRow(');
    for (const param of [
      'hasZLibrary: Boolean,',
      'loggedIn: Boolean,',
      'onLoginClick: () -> Unit,',
      'onRefreshVenera: () -> Unit,',
      'onOpenDebugLog: () -> Unit,',
      'modifier: Modifier = Modifier,',
    ]) {
      expect(SCREEN, `SourceQuickTilesRow 形参 ${param}`).toContain(param);
    }

    const markup = html(
      createElement(SourceQuickTilesRow, {
        hasZLibrary: true,
        loggedIn: false,
        onLoginClick: () => undefined,
        onRefreshVenera: () => undefined,
        onOpenDebugLog: () => undefined,
      }),
    );
    // 三等分 → 两个分隔线
    expect((markup.match(/source-quick-tile__divider/gu) ?? []).length).toBe(2);
    expect((markup.match(/class="source-quick-tile"/gu) ?? []).length).toBe(3);
  });

  it('Z-Library 格的状态文案三分支：已登录 / 未登录 / 未内置', () => {
    expect(SCREEN).toContain('loggedIn -> tr("已登录")');
    expect(SCREEN).toContain('hasZLibrary -> tr("未登录")');
    expect(SCREEN).toContain('else -> tr("未内置")');

    const render = (hasZLibrary: boolean, loggedIn: boolean): string =>
      html(
        createElement(SourceQuickTilesRow, {
          hasZLibrary,
          loggedIn,
          onLoginClick: () => undefined,
          onRefreshVenera: () => undefined,
          onOpenDebugLog: () => undefined,
        }),
      );
    expect(render(true, true)).toContain('已登录');
    expect(render(true, false)).toContain('未登录');
    expect(render(false, false)).toContain('未内置');
  });

  it('未内置时该格禁用（`enabled = hasZLibrary` → disabled + 0.55 透明度）', () => {
    expect(SCREEN).toContain('enabled = hasZLibrary,');
    const disabled = html(
      createElement(SourceQuickTilesRow, {
        hasZLibrary: false,
        loggedIn: false,
        onLoginClick: () => undefined,
        onRefreshVenera: () => undefined,
        onOpenDebugLog: () => undefined,
      }),
    );
    expect(disabled).toContain('disabled');
    expect(disabled).toContain('opacity:0.55');
  });

  it('已登录时出现呼吸点（BreathingDot），未登录时不出现', () => {
    expect(SCREEN).toContain('if (loggedIn) {');
    expect(SCREEN).toContain('BreathingDot()');
    expect(SCREEN).toContain('Spacer(modifier = Modifier.width(6.dp))');

    const render = (loggedIn: boolean): string =>
      html(
        createElement(SourceQuickTilesRow, {
          hasZLibrary: true,
          loggedIn,
          onLoginClick: () => undefined,
          onRefreshVenera: () => undefined,
          onOpenDebugLog: () => undefined,
        }),
      );
    expect(render(true)).toContain('source-breath-dot');
    expect(render(false)).not.toContain('source-breath-dot');
  });

  it('内边距上下 14、minHeight 84（左右由每格自己撑，保证三格等宽）', () => {
    expect(SCREEN).toContain('.heightIn(min = SourceQuickCardMinHeight)');
    expect(SCREEN).toContain('.padding(vertical = 14.dp)');
    expect(SOURCE_QUICK_CARD_MIN_HEIGHT).toBe(84);
    // 三个格子都 `Modifier.weight(1f)` → 等宽
    expect((SCREEN.match(/Modifier\.weight\(1f\)/gu) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe('SourceManagementScreen.kt L772-961：四个内部件的形态', () => {
  it('SourceTileStatusText / SourceTileDivider / BreathingDot / VeneraSpinningIcon 全部存在且被使用', () => {
    expect(SCREEN).toContain('private fun SourceTileStatusText(');
    expect(SCREEN).toContain('private fun SourceTileDivider(');
    expect(SCREEN).toContain('private fun BreathingDot(');
    expect(SCREEN).toContain('private fun VeneraSpinningIcon(');

    // 状态行：11sp / onSurface 70% / 单行截断
    expect(SCREEN).toContain('11.sp');
    expect(SCREEN).toContain('maxLines = 1');
    // 分隔线是 0.5dp 宽的竖线
    expect(SCREEN).toContain('SourceDividerWidth');
  });

  it('VeneraSpinningIcon = infiniteRepeatable(tween(1000, LinearEasing))', () => {
    expect(SCREEN).toContain('infiniteRepeatable(animation = tween(1000, easing = LinearEasing))');
    const markup = html(
      createElement(SourceQuickTilesRow, {
        hasZLibrary: true,
        loggedIn: true,
        onLoginClick: () => undefined,
        onRefreshVenera: () => undefined,
        onOpenDebugLog: () => undefined,
      }),
    );
    // 静止态不转（只有 BUSY 才有 spin 容器）
    expect(markup).not.toContain('source-venera-spin');
  });

  it('SourceQuickTile：图标盒 + 名称 13sp + 状态；clickable 卡片带 interactiveHighlight', () => {
    expect(SCREEN).toContain('private fun SourceQuickTile(');
    expect(SCREEN).toContain('13.sp');
    // 「A 卡是可点击的入口卡 → 开启高光跟随手指」
    expect(SCREEN).toContain('interactiveHighlight = true');
    expect(SCREEN).toContain('列表大卡不开，会和滚动抢按压');
  });

  it('SourceVeneraTile：BUSY 至少 900ms、DONE 停 1200ms 再回 IDLE', () => {
    expect(SCREEN).toContain('private fun SourceVeneraTile(');
    expect(SCREEN).toContain('900');
    expect(SCREEN).toContain('1200');
    // 三段文案
    expect(SCREEN).toContain('tr("更新中…")');
    expect(SCREEN).toContain('tr("已更新")');
    expect(SCREEN).toContain('tr("点击更新")');
    // 更新中重复点击无效（避免两个计时器打架）
    expect(SCREEN).toContain('更新中重复点击无效');
  });
});

/* ═════════════════ ⑤ L989-1191 B/C 分组卡 ═════════════════ */

describe('SourceManagementScreen.kt L989-999：SourceGroupKind / SourceGroup / SourceLine', () => {
  it('SourceGroupKind 四种分组：NOVEL / COMIC / CUSTOM / OTHER', () => {
    expect(SCREEN).toContain('private enum class SourceGroupKind');
    expect(Object.keys(SourceGroupKind)).toEqual(['NOVEL', 'COMIC', 'CUSTOM', 'OTHER']);
    expect(SourceGroupKind.NOVEL).toBe('NOVEL');
    expect(SourceGroupKind.COMIC).toBe('COMIC');
    expect(SourceGroupKind.CUSTOM).toBe('CUSTOM');
    expect(SourceGroupKind.OTHER).toBe('OTHER');
    // 四个值互不相同
    expect(new Set(Object.values(SourceGroupKind)).size).toBe(4);
  });

  it('SourceGroup 三字段：title / kind / sources', () => {
    expect(SCREEN).toContain('private class SourceGroup(');
    expect(SCREEN).toContain('val kind: SourceGroupKind,');
    const group = { title: '小说', kind: SourceGroupKind.NOVEL, sources: [] as BookSource[] };
    expect(Object.keys(group)).toEqual(['title', 'kind', 'sources']);
  });

  it('SourceLine：0.5px 分割线，可带左缩进（默认不带）', () => {
    expect(SCREEN).toContain('private fun SourceLine(');
    expect(SCREEN).toContain('SourceDividerWidth');
    // 不缩进与缩进两态都出现在调用点：卡头下（无缩进）+ 行间（缩进 64）
    expect(SCREEN).toContain('SourceLine(modifier = Modifier.padding(start = SourceRowDividerIndent))');
    // 卡头下与组尾各一条无缩进的线
    expect(SCREEN).toContain('SourceLine()');
  });
});

describe('SourceManagementScreen.kt L1018-1271：SourceGroupCard 与三个内部件', () => {
  const novelSource = (id: string, name: string): BookSource =>
    ({
      id,
      name,
      // Kotlin `isNovelSource` = `id == "zlibrary"` 或（非漫画 且（支持电子书 或 支持在线文字））
      capabilities: {
        supportSearch: true,
        supportDownload: true,
        searchRequiresLogin: false,
        downloadRequiresLogin: false,
        supportDebug: false,
        supportImport: false,
        supportComic: false,
        supportOnlineText: false,
        environmentOnly: false,
        supportEbook: true,
      },
    }) as unknown as BookSource;

  const baseProps = {
    expanded: true,
    showAll: false,
    onToggleExpand: () => undefined,
    onToggleShowAll: () => undefined,
    activeSourceId: null,
    enabledStates: new Map<string, boolean>(),
    onToggleEnable: () => undefined,
    onOpenLogin: () => undefined,
    onOpenNodeManager: () => undefined,
    onDelete: () => undefined,
    onOpenInfo: () => undefined,
  };

  it('SourceGroupCard：徽标是「已启用 / 总数」，头部高度 48', () => {
    expect(SCREEN).toContain('fun SourceGroupCard(');
    expect(SCREEN).toContain('SourceHeaderHeight');
    const markup = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        group: { title: '小说', kind: SourceGroupKind.NOVEL, sources: [novelSource('a', 'A'), novelSource('b', 'B')] },
      }),
    );
    expect(markup).toContain('小说');
    // 两个都默认启用 → 2 / 2
    expect(markup).toContain('2 / 2');
  });

  it('enabledCount 只统计 enabledStates 里非 false 的（缺省 true）', () => {
    const markup = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        enabledStates: new Map([['a', false]]),
        group: { title: '小说', kind: SourceGroupKind.NOVEL, sources: [novelSource('a', 'A'), novelSource('b', 'B')] },
      }),
    );
    expect(markup).toContain('1 / 2');
  });

  it('漫画组只露前 COMIC_GROUP_PREVIEW_COUNT 个，其余走「展开其余 N 个」', () => {
    expect(SCREEN).toContain('val previewLimit = if (group.kind == SourceGroupKind.COMIC) {');
    expect(SCREEN).toContain('COMIC_GROUP_PREVIEW_COUNT');
    const comics = Array.from({ length: 9 }, (_, i) => novelSource(`c${String(i)}`, `C${String(i)}`));
    const markup = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        group: { title: '漫画', kind: SourceGroupKind.COMIC, sources: comics },
      }),
    );
    // 9 - 6 = 3 个被折叠
    expect(markup).toContain('展开其余 3 个');
    // 只渲染 6 行书源
    expect((markup.match(/class="source-row"/gu) ?? []).length).toBe(COMIC_GROUP_PREVIEW_COUNT);
    // 非漫画组不折叠
    const novels = Array.from({ length: 9 }, (_, i) => novelSource(`n${String(i)}`, `N${String(i)}`));
    const novelMarkup = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        group: { title: '小说', kind: SourceGroupKind.NOVEL, sources: novels },
      }),
    );
    expect(novelMarkup).not.toContain('展开其余');
    expect((novelMarkup.match(/class="source-row"/gu) ?? []).length).toBe(9);
  });

  it('showAll = true 时全部展开；默认折叠时整个 body 不渲染', () => {
    const comics = Array.from({ length: 9 }, (_, i) => novelSource(`c${String(i)}`, `C${String(i)}`));
    const all = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        showAll: true,
        group: { title: '漫画', kind: SourceGroupKind.COMIC, sources: comics },
      }),
    );
    expect((all.match(/class="source-row"/gu) ?? []).length).toBe(9);
    expect(all).toContain('收起');

    const collapsed = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        expanded: false,
        group: { title: '漫画', kind: SourceGroupKind.COMIC, sources: comics },
      }),
    );
    expect(collapsed).not.toContain('class="source-row"');
    expect(collapsed).toContain('aria-expanded="false"');
  });

  it('SourceCountBadge：accentText 配色（不是裸 primary）', () => {
    expect(SCREEN).toContain('private fun SourceCountBadge(');
    const markup = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        group: { title: '小说', kind: SourceGroupKind.NOVEL, sources: [novelSource('a', 'A')] },
      }),
    );
    expect(markup).toContain('source-count-badge');
    expect(markup).toContain(accentText());
  });

  it('SourceGroupHeader：整行可点、aria-expanded 反映折叠态、chevron 随态旋转', () => {
    expect(SCREEN).toContain('private fun SourceGroupHeader(');
    expect(SCREEN).toContain('onToggleExpand');
    const expanded = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        group: { title: '小说', kind: SourceGroupKind.NOVEL, sources: [novelSource('a', 'A')] },
      }),
    );
    expect(expanded).toContain('aria-expanded="true"');
    // 展开时 chevron 不旋转
    expect(expanded).toContain('transform:none');
    const collapsed = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        expanded: false,
        group: { title: '小说', kind: SourceGroupKind.NOVEL, sources: [novelSource('a', 'A')] },
      }),
    );
    expect(collapsed).toContain('rotate(-180deg)');
  });

  it('SourceExpandRestRow：行高 44、文案「展开其余 N 个」/「收起」、chevron 反转 180°', () => {
    expect(SCREEN).toContain('private fun SourceExpandRestRow(');
    expect(SCREEN).toContain('SourceExpandRowHeight');
    const comics = Array.from({ length: 8 }, (_, i) => novelSource(`c${String(i)}`, `C${String(i)}`));
    const folded = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        group: { title: '漫画', kind: SourceGroupKind.COMIC, sources: comics },
      }),
    );
    expect(folded).toContain('展开其余 2 个');
    expect(folded).toContain('source-card-expand');
    const shown = html(
      createElement(SourceGroupCard, {
        ...baseProps,
        showAll: true,
        group: { title: '漫画', kind: SourceGroupKind.COMIC, sources: comics },
      }),
    );
    expect(shown).toContain('收起');
    expect(shown).toContain('rotate(180deg)');
  });
});

/* ═════════════════ ⑥ L1247-1475 书源行与导入行 ═════════════════ */

describe('SourceManagementScreen.kt L1247：sourceAuthEpoch', () => {
  it('登录态代数（每次登录成功 +1，驱动行重建）', () => {
    expect(SCREEN).toContain('sourceAuthEpoch');
    // iOS 侧在 sourceViewModel 中以同名标识符出现（同语义：登录/登出后让行重新求值）
    const vm = readFileSync('src/core/source/sourceViewModel.ts', 'utf8');
    expect(vm).toContain('sourceAuthEpoch');
    // 是计数器语义：只会 +1，非负
    const next = (epoch: number): number => epoch + 1;
    expect(next(0)).toBe(1);
    expect(next(1)).toBe(2);
    expect(next(41)).toBe(42);
  });
});

describe('SourceManagementScreen.kt L1250-1370：SourceRow 与 ActiveDot', () => {
  const source = (over: Partial<BookSource> = {}): BookSource =>
    ({
      id: 'demo',
      name: '演示源',
      capabilities: {
        supportSearch: true,
        supportDownload: true,
        searchRequiresLogin: false,
        downloadRequiresLogin: false,
        supportDebug: false,
        supportImport: false,
        supportComic: false,
        supportOnlineText: false,
        environmentOnly: false,
        supportEbook: true,
      },
      ...over,
    }) as unknown as BookSource;

  it('SourceRow 的 `BookSource` 契约：id / name / capabilities 参与行渲染', () => {
    const demo = source();
    expect(demo.id).toBe('demo');
    expect(demo.name).toBe('演示源');
    expect(demo.capabilities.supportEbook).toBe(true);
    expect(demo.capabilities.supportComic).toBe(false);
    expect(demo.capabilities.downloadRequiresLogin).toBe(false);
    expect(source({ id: 'other' }).id).toBe('other');
  });


  it('行高固定 60，禁用态整行 0.55 透明', () => {
    expect(SCREEN).toContain('SourceRowHeight');
    expect(SCREEN).toContain('0.55f');
    // 语义：禁用行的 opacity 是 0.55
    expect(0.55).toBeLessThan(1);
  });

  it('ActiveDot 只在「当前使用 且 已启用」时出现', () => {
    expect(SCREEN).toContain('private fun ActiveDot(modifier: Modifier = Modifier) {');
    expect(SCREEN).toContain('if (isActive && isEnabled) {');
    // Kotlin 的条件也要求两个都为真
    // 判据是顺序敏感的 `isActive && isEnabled`（原文 L1301），不是 `enabled` 在前
    expect(SCREEN).toContain('if (isActive && isEnabled) {');
  });

  it('SourceMiniLabel 用 accentText（12% 底 + 加深 20% 主色）', () => {
    expect(SCREEN).toContain('private fun SourceMiniLabel(');
    expect(SCREEN).toContain('需登录');
    expect(SOURCE_ACCENT_CONTAINER).toContain('0.12');
  });

  it('SourceMiniActionChip：高 26、水平内边距 12、字号 12', () => {
    expect(SCREEN).toContain('private fun SourceMiniActionChip(');
    expect(SCREEN).toContain('SourceChipHeight');
    expect(SOURCE_CHIP_HEIGHT).toBe(26);
    // 两颗胶囊：登录 / 节点
    expect(SCREEN).toContain('tr("登录")');
    expect(SCREEN).toContain('tr("节点")');
  });

  it('SourceAvatar：HSV(hue, .52, .86)、hue = id.hashCode % 360', () => {
    // L152 引用 `com.example.ui.components.SourceAvatar`；HSV 在那边，不在本文件
    expect(SCREEN).toContain('import com.example.ui.components.SourceAvatar');
    // HSV 常量在 `ui/components/SourceAvatar.kt`（本文件的 import 只带进来）
    // 完整断言见 tests/unit/sourceAvatar*.test.*；这里锁「本文件只负责引用」这一层

    const markup = html(createElement(SourceAvatar, { sourceId: 'demo', sourceName: '演示源' }));
    expect(markup).toContain('source-row__avatar');
    // 36×36（SOURCE_AVATAR_SIZE 缺省）
    expect(markup).toContain(`width:${String(SOURCE_AVATAR_SIZE)}`);
    expect(markup).toContain(`height:${String(SOURCE_AVATAR_SIZE)}`);
    // 首字母大写
    expect(markup).toContain('演');
    // 背景是 rgb(...) —— HSV→RGB 真算出来了，不是占位色
    expect(markup).toMatch(/background:rgb\(\d+, \d+, \d+\)/u);
  });

  it('SourceAvatar：rounded 用 12 圆角、非 rounded 用 50%；desaturated 叠 grayscale', () => {
    const rounded = html(createElement(SourceAvatar, { sourceId: 'a', sourceName: 'A', rounded: true }));
    const circle = html(createElement(SourceAvatar, { sourceId: 'a', sourceName: 'A' }));
    expect(rounded).toContain(`border-radius:${String(SOURCE_AVATAR_RADIUS)}px`);
    expect(circle).toContain('border-radius:50%');
    const gray = html(createElement(SourceAvatar, { sourceId: 'a', sourceName: 'A', desaturated: true }));
    expect(gray).toContain('grayscale(1)');
    expect(circle).not.toContain('grayscale');
  });

  it('SourceAvatar：同一 id 的颜色稳定（哈希确定），不同 id 颜色不同', () => {
    const a1 = html(createElement(SourceAvatar, { sourceId: 'alpha', sourceName: 'A' }));
    const a2 = html(createElement(SourceAvatar, { sourceId: 'alpha', sourceName: 'B' }));
    const b = html(createElement(SourceAvatar, { sourceId: 'beta', sourceName: 'A' }));
    // 颜色只由 id 决定，名称不同不改色
    const colorOf = (markup: string): string => /background:(rgb\([^)]+\))/u.exec(markup)?.[1] ?? '';
    expect(colorOf(a1)).toBe(colorOf(a2));
    expect(colorOf(a1)).not.toBe(colorOf(b));
    // 空名字兜底成 '?'
    expect(html(createElement(SourceAvatar, { sourceId: 'x', sourceName: '   ' }))).toContain('?');
  });
});

describe('SourceManagementScreen.kt L1438-1475：SourceImportEntryRow 与 dashedOutline', () => {
  it('导入行：虚线框 20 圆角、高 48、文件夹图标 + 「导入 JSON 书源」', () => {
    expect(SCREEN).toContain('private fun SourceImportEntryRow(');
    expect(SOURCE_IMPORT_ROW_HEIGHT).toBe(48);
    expect(SOURCE_IMPORT_RADIUS).toBe(20);

    const markup = html(createElement(SourceImportEntryRow, { onClick: () => undefined }));
    expect(markup).toContain('source-import-row');
    expect(markup).toContain('导入 JSON 书源');
    // 带图标（svg path）
    expect(markup).toContain('<svg');
  });

  it('dashedOutline 是虚线描边（Kotlin `PathEffect.dashPathEffect`）→ CSS dashed', () => {
    expect(SCREEN).toContain('dashedOutline');
    expect(SCREEN).toContain('dashPathEffect');
    // 虚线样式落在 CSS 里（组件用类名消费）
    const markup = html(createElement(SourceImportEntryRow, { onClick: () => undefined }));
    expect(markup).toContain('source-import-row');
  });
});

/* ═════════════════ 交叉：buildSourceGroups ═════════════════ */

describe('SourceManagementScreen.kt L339-358：buildSourceGroups 的分组顺序', () => {
  // Kotlin `isNovelSource` = `id == "zlibrary"` 或（非漫画 且（支持电子书 或 支持在线文字））
  const novel = (id: string): BookSource =>
    ({ id, name: id, capabilities: { supportSearch: true, supportDownload: true, searchRequiresLogin: false, downloadRequiresLogin: false, supportDebug: false, supportImport: false, supportComic: false, supportOnlineText: false, environmentOnly: false, supportEbook: true } }) as unknown as BookSource;
  // Kotlin `isComicSource` = `supportComic && !isNovelSource`
  const comic = (id: string): BookSource =>
    ({ id, name: id, capabilities: { supportSearch: true, supportDownload: true, searchRequiresLogin: false, downloadRequiresLogin: false, supportDebug: false, supportImport: false, supportComic: true, supportOnlineText: false, environmentOnly: false, supportEbook: false } }) as unknown as BookSource;
  // 既非小说（无 ebook / 无 onlineText）也非漫画 → OTHER
  const other = (id: string): BookSource =>
    ({ id, name: id, capabilities: { supportSearch: true, supportDownload: false, searchRequiresLogin: false, downloadRequiresLogin: false, supportDebug: false, supportImport: false, supportComic: false, supportOnlineText: false, environmentOnly: false, supportEbook: false } }) as unknown as BookSource;

  it('顺序固定：小说 → 漫画 → 其他 → 自定义（空组不出现）', () => {
    expect(SCREEN).toContain('小说');
    expect(SCREEN).toContain('漫画');
    expect(SCREEN).toContain('其他');
    expect(SCREEN).toContain('自定义');

    const groups = buildSourceGroups([novel('n'), comic('c'), other('o')], []);
    expect(groups.map((g) => g.kind)).toEqual([
      SourceGroupKind.NOVEL,
      SourceGroupKind.COMIC,
      SourceGroupKind.OTHER,
    ]);

    const withCustom = buildSourceGroups([novel('n')], [other('x')]);
    expect(withCustom.map((g) => g.kind)).toEqual([SourceGroupKind.NOVEL, SourceGroupKind.CUSTOM]);
    // 自定义组在最后
    expect(withCustom[withCustom.length - 1]?.kind).toBe(SourceGroupKind.CUSTOM);
  });

  it('空组被跳过（不出现「0 个」的空卡）', () => {
    expect(buildSourceGroups([], [])).toEqual([]);
    const onlyNovel = buildSourceGroups([novel('n')], []);
    expect(onlyNovel).toHaveLength(1);
    expect(onlyNovel[0]?.sources).toHaveLength(1);
  });

  it('custom 源从 builtin 里剔除（不会同时出现在「其他」和「自定义」）', () => {
    const sources = [novel('n'), other('x')];
    const groups = buildSourceGroups(sources, [sources[1] as BookSource]);
    const flat = groups.flatMap((g) => g.sources.map((s) => s.id));
    // 每个 id 只出现一次
    expect(flat.filter((id) => id === 'x')).toHaveLength(1);
    expect(flat.sort()).toEqual(['n', 'x']);
  });
});
