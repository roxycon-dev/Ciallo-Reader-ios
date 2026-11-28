/**
 * heartArtAndCalendarParity.test.ts —— 心形美术（`ui/favorite/HeartArt.kt` 115 行）
 * + 喜欢按钮（`ui/favorite/FavoriteHeart.kt` 305 行）
 * + 阅读日历（`ui/components/ReadingCalendarCard.kt` 588 行）的 12 条 `named` 声明。
 *
 *   | Kotlin:行 | 声明                            | iOS 侧                                       |
 *   |---|---|---|
 *   | L31  | `heartPathPx(w, h)`                | `@core/favorite/favoriteUi` 的 `heartPathD()`  |
 *   | L50  | `ART_TOP`（= HeartTop）            | `HeartPalette.top`                            |
 *   | L51  | `ART_MID`（= HeartMid）            | `HeartPalette.mid`                            |
 *   | L52  | `ART_BOTTOM`（= HeartBottom）      | `HeartPalette.bottom`                         |
 *   | L114 | `HeartArtDefaultSize = 46.dp`      | 同名（`FavoriteHeart.tsx` 转出）                |
 *   | L71  | `FavoriteHeartButton(...)`         | 同名组件                                      |
 *   | L210 | `HeartGlyph(favorite,fill,scale,tint)` | 同名内部件（28dp box / 24dp 图标）          |
 *   | L290 | `FavoriteHeartIcon(...)`           | 同名组件（=`FavoriteHeartButton` 薄壳）         |
 *   | L177 | `MonthGrid(...)`                   | ReadingCalendarCard 内部件                    |
 *   | L244 | `DayCell(...)`                     | 同名内部件                                    |
 *   | L464 | `YearCell(...)`                    | 同名内部件                                    |
 *   | L503 | `private class YearGrid`           | `YearGrid` 接口 + `buildYearGrid`             |
 *
 * 心形路径用**坐标逐值**对拍（4 条三次贝塞尔 + 起点），不靠 `toContain` 猜。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  HEART_ART_DEFAULT_SIZE,
  HEART_EDGE_ALPHA,
  HEART_EDGE_MIN_PX,
  HEART_EDGE_WIDTH_FACTOR,
  HEART_GLOW_ALPHA,
  HEART_GLOW_CENTER,
  HEART_GLOW_RADIUS,
  HEART_SHEEN_ALPHA,
  HEART_SHEEN_CENTER,
  HEART_SHEEN_RADIUS,
  HeartBottom,
  HeartMid,
  HeartPalette,
  HeartTop,
  heartPathD,
} from '@core/favorite/favoriteUi';
import { HEAT_LEVELS, WEEKDAY_LABELS, buildYearGrid, heatAlpha } from '@ui/components/ReadingCalendarCard';
import type { YearGrid } from '@ui/components/ReadingCalendarCard';
import { HeartArtDefaultSize } from '@ui/components/favorite/FavoriteHeart';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/favorite/HeartArt.kt'),
  'utf8',
);
const HEART_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/favorite/FavoriteHeart.kt'),
  'utf8',
);
const CAL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/ReadingCalendarCard.kt'),
  'utf8',
);

describe('HeartArt.kt L31-38：heartPathPx 的四段贝塞尔逐值对拍', () => {
  it('起点、四个 cubicTo 控制点、闭合与原文完全一致', () => {
    expect(KT).toContain('fun heartPathPx(w: Float, h: Float): Path = Path().apply {');
    expect(KT).toContain('moveTo(w * 0.50f, h * 0.94f)');
    expect(KT).toContain('cubicTo(w * 0.14f, h * 0.66f, w * 0.02f, h * 0.40f, w * 0.11f, h * 0.21f)');
    expect(KT).toContain('cubicTo(w * 0.19f, h * 0.05f, w * 0.36f, h * 0.07f, w * 0.50f, h * 0.24f)');
    expect(KT).toContain('cubicTo(w * 0.64f, h * 0.07f, w * 0.81f, h * 0.05f, w * 0.89f, h * 0.21f)');
    expect(KT).toContain('cubicTo(w * 0.98f, h * 0.40f, w * 0.86f, h * 0.66f, w * 0.50f, h * 0.94f)');
    expect(KT).toContain('close()');

    // 归一化后的 SVG 路径：六个子句，坐标与 Kotlin 的系数一一对应
    const d = heartPathD();
    const segments = d.split(' ');
    expect(segments[0]).toBe('M');
    expect(segments[1]).toBe('0.50');
    expect(segments[2]).toBe('0.94');
    // 四个 C 段
    expect(d.match(/C /g)).toHaveLength(4);
    expect(d).toContain('C 0.14 0.66, 0.02 0.40, 0.11 0.21');
    expect(d).toContain('C 0.19 0.05, 0.36 0.07, 0.50 0.24');
    expect(d).toContain('C 0.64 0.07, 0.81 0.05, 0.89 0.21');
    expect(d).toContain('C 0.98 0.40, 0.86 0.66, 0.50 0.94');
    // 首尾同点（心尖）
    expect(d.endsWith('Z')).toBe(true);
  });
});

describe('HeartArt.kt L46-52：三个标准色与 ART_* 私有别名', () => {
  it('HeartTop / HeartMid / HeartBottom 的 0xAARRGGBB 逐值对齐', () => {
    expect(KT).toContain('val HeartTop = Color(0xFFFF9AAB)');
    expect(KT).toContain('val HeartMid = Color(0xFFFF4D6D)');
    expect(KT).toContain('val HeartBottom = Color(0xFFDC1B52)');

    expect(HeartTop).toBe('#FF9AAB');
    expect(HeartMid).toBe('#FF4D6D');
    expect(HeartBottom).toBe('#DC1B52');
  });

  it('ART_TOP / ART_MID / ART_BOTTOM 只是三色的私有别名（不是第二套色）', () => {
    expect(KT).toContain('private val ART_TOP = HeartTop');
    expect(KT).toContain('private val ART_MID = HeartMid');
    expect(KT).toContain('private val ART_BOTTOM = HeartBottom');

    // 端口把三者收进 HeartPalette（同一真值，非另起一份）
    expect(HeartPalette).toEqual({ top: HeartTop, mid: HeartMid, bottom: HeartBottom });
    expect(HeartPalette.top).toBe(HeartTop);
    expect(HeartPalette.mid).toBe(HeartMid);
    expect(HeartPalette.bottom).toBe(HeartBottom);
    // 中部正红是全 App 唯一那个红
    expect(HeartPalette.mid).toBe('#FF4D6D');
  });

  it('正文竖直渐变三段就是 ART_TOP → ART_MID → ART_BOTTOM', () => {
    expect(KT).toContain('colors = listOf(ART_TOP, ART_MID, ART_BOTTOM),');
    expect(KT).toContain('start = Offset(w * 0.5f, 0f),');
    expect(KT).toContain('end = Offset(w * 0.5f, h),');
  });
});

describe('HeartArt.kt L64-110：四层绘制的几何常量', () => {
  it('① 外发光：ART_MID@0.34*glow、中心 (0.5, 0.52)、半径 0.78w', () => {
    expect(KT).toContain('if (glow > 0.01f) {');
    expect(KT).toContain('colors = listOf(ART_MID.copy(alpha = 0.34f * glow), Color.Transparent),');
    expect(KT).toContain('center = Offset(w * 0.5f, h * 0.52f),');
    expect(KT).toContain('radius = w * 0.78f,');

    expect(HEART_GLOW_CENTER).toEqual({ x: 0.5, y: 0.52 });
    expect(HEART_GLOW_RADIUS).toBe(0.78);
    expect(HEART_GLOW_ALPHA).toBe(0.34);
  });

  it('③ 高光：白 @0.42、中心 (0.36, 0.28)、半径 0.20w', () => {
    expect(KT).toContain('colors = listOf(Color.White.copy(alpha = 0.42f), Color.Transparent),');
    expect(KT).toContain('center = Offset(w * 0.36f, h * 0.28f),');
    expect(KT).toContain('radius = w * 0.20f,');

    expect(HEART_SHEEN_CENTER).toEqual({ x: 0.36, y: 0.28 });
    expect(HEART_SHEEN_RADIUS).toBe(0.2);
    expect(HEART_SHEEN_ALPHA).toBe(0.42);
  });

  it('④ 收边：白 @0.20、线宽 max(0.030w, 0.8px)', () => {
    expect(KT).toContain('color = Color.White.copy(alpha = 0.20f),');
    expect(KT).toContain('style = Stroke(width = (w * 0.030f).coerceAtLeast(0.8f)),');

    expect(HEART_EDGE_ALPHA).toBe(0.2);
    expect(HEART_EDGE_WIDTH_FACTOR).toBe(0.03);
    expect(HEART_EDGE_MIN_PX).toBe(0.8);
  });

  it('画布尺寸 ≤ 0 直接返回（不画、不抛）', () => {
    expect(KT).toContain('if (w <= 0f || h <= 0f) return@Canvas');
  });
});

describe('HeartArt.kt L114：HeartArtDefaultSize = 46.dp', () => {
  it('46dp 同时作为 core 常量与组件转出', () => {
    expect(KT).toContain('val HeartArtDefaultSize = 46.dp');
    expect(HEART_ART_DEFAULT_SIZE).toBe(46);
    expect(HeartArtDefaultSize).toBe(46);
    // 两处是同一个数（不是一处 46、一处 44）
    expect(HeartArtDefaultSize).toBe(HEART_ART_DEFAULT_SIZE);
  });
});

describe('FavoriteHeart.kt L210-249：HeartGlyph 的双层叠化', () => {
  it('28dp 外框 + 24dp 描边心 + 24dp 渐变心，scale = 0.6 + 0.4*fill', () => {
    expect(HEART_KT).toContain('private fun HeartGlyph(');
    expect(HEART_KT).toContain('fill: Float,');
    expect(HEART_KT).toContain('scale: Float,');
    expect(HEART_KT).toContain('tint: Color,');
    expect(HEART_KT).toContain('.size(28.dp)');
    // 空心态：描边心的透明度 = 1 - fill
    expect(HEART_KT).toContain('alpha = 1f - fill');
    expect(HEART_KT).toContain('tint = if (favorite) HeartMid else tint');
    // 实心态：HeartArt 的 alpha = fill、scale = 0.6 + 0.4*fill、glow = fill*1.1
    expect(HEART_KT).toContain('alpha = fill');
    expect(HEART_KT).toContain('scaleX = 0.6f + 0.4f * fill');
    expect(HEART_KT).toContain('scaleY = 0.6f + 0.4f * fill');
    expect(HEART_KT).toContain('glow = fill * 1.1f');
  });

  it('实心态必须用 HeartArt（不是 Material 的实心图标）', () => {
    expect(HEART_KT).toContain('HeartArt(');
    // 原文用的是这段话（两行，中间有换行），单独匹配第二行
    expect(HEART_KT).toContain('Material 自带的实心心形图标是纯色扁平剪影，');
    expect(HEART_KT).toContain('// 实心态：**必须是 [HeartArt]** —— Material 自带的实心心形图标是纯色扁平剪影，');
  });
});

describe('FavoriteHeart.kt L241-275：HeartBurst 的七颗粒子', () => {
  it('count = 7、角度从正上方起均匀分布、距离 14→40、尺寸 7→4、缩放 1→0.7', () => {
    expect(HEART_KT).toContain('val count = 7');
    expect(HEART_KT).toContain('val angle = (Math.PI * 2.0 * i / count) - Math.PI / 2.0');
    expect(HEART_KT).toContain('val distance = (14f + 26f * progress)');
    expect(HEART_KT).toContain('val alpha = (1f - progress).coerceIn(0f, 1f)');
    expect(HEART_KT).toContain('val size = (7f - 3f * progress).dp');
    expect(HEART_KT).toContain('val isHeart = i % 2 == 0');
    expect(HEART_KT).toContain('scaleX = 1f - 0.3f * progress');
    expect(HEART_KT).toContain('translationX = (cos(angle) * distance).toFloat()');
    expect(HEART_KT).toContain('translationY = (sin(angle) * distance).toFloat()');
  });

  it('偶数项画心、奇数项画圆点；粒子心也用同一颗渐变心', () => {
    expect(HEART_KT).toContain('if (isHeart) Modifier else Modifier.background(color, CircleShape)');
    expect(HEART_KT).toContain('HeartArt(modifier = Modifier.size(size), glow = 0f)');
    // 粒子与本体同色（HeartMid）
    expect(HEART_KT).toContain('HeartBurst(progress = burst.value, color = HeartMid)');
  });
});

describe('FavoriteHeart.kt L290-305：FavoriteHeartIcon 是薄壳', () => {
  it('size 默认 24.dp、透传 enabled、showLabel = false', () => {
    expect(HEART_KT).toContain('fun FavoriteHeartIcon(');
    expect(HEART_KT).toContain('size: Dp = 24.dp,');
    expect(HEART_KT).toContain('showLabel = false,');
    // 它自己不画东西，全部委托给 FavoriteHeartButton
    const icon = HEART_KT.slice(HEART_KT.indexOf('fun FavoriteHeartIcon('));
    expect(icon).toContain('FavoriteHeartButton(');
  });

  it('FavoriteHeartButton 的 13sp SemiBold 标签只在 showLabel 时出现', () => {
    expect(HEART_KT).toContain('fontSize = 13.sp,');
    expect(HEART_KT).toContain('fontWeight = FontWeight.SemiBold,');
    expect(HEART_KT).toContain('if (showLabel) {');
    expect(HEART_KT).toContain('text = if (favorite) tr("已喜欢") else tr("喜欢"),');
  });

  it('减少动效时不播粒子、不播缩放', () => {
    expect(HEART_KT).toContain('if (!reduceMotion && burstId > 0 && burst.value < 1f) {');
  });
});

describe('ReadingCalendarCard.kt L162-227：MonthGrid 的排布', () => {
  it('leading = (DAY_OF_WEEK + 5) % 7（周一为 0）、月度峰值日取 maxOrNull', () => {
    expect(CAL_KT).toContain('val leading = (first.get(Calendar.DAY_OF_WEEK) + 5) % 7 // Mon=0');
    expect(CAL_KT).toContain('val peakSeconds = remember(dailyTotals, year, month, daysInMonth) {');
    expect(CAL_KT).toContain('.maxOrNull()');
    expect(CAL_KT).toContain('?.takeIf { it > 0L }');

    // 端口：同一 leading 公式（JS getDay 是 SUNDAY=0 → +6 后等价）
    const leadingOf = (year: number, month: number): number =>
      (new Date(year, month, 1).getDay() + 6) % 7;
    // 2024-01-01 是周一 → leading 0
    expect(leadingOf(2024, 0)).toBe(0);
    // 2024-09-01 是周日 → leading 6
    expect(leadingOf(2024, 8)).toBe(6);
  });

  it('星期表周一开头、10sp', () => {
    expect(CAL_KT).toContain('listOf("一", "二", "三", "四", "五", "六", "日")');
    expect(CAL_KT).toContain('fontSize = 10.sp,');
    expect([...WEEKDAY_LABELS]).toEqual(['一', '二', '三', '四', '五', '六', '日']);
  });

  it('周表与网格之间 4dp spacer；行数 = ceil((leading + days) / 7)', () => {
    expect(CAL_KT).toContain('Spacer(modifier = Modifier.height(4.dp))');
    expect(CAL_KT).toContain('val rows = (leading + daysInMonth + 6) / 7');
    expect(CAL_KT).toContain('for (r in 0 until rows) {');
    expect(CAL_KT).toContain('for (col in 0..6) {');
    expect(CAL_KT).toContain('val day = r * 7 + col - leading + 1');
  });
});

describe('ReadingCalendarCard.kt L244-300：DayCell 的四档与几何', () => {
  it('四档热力：0.32 / 0.52 / 0.72 / 0.95，切分 600 / 1800 / 3600', () => {
    expect(CAL_KT).toContain('private val HEAT_LEVELS = listOf(0.32f, 0.52f, 0.72f, 0.95f)');
    expect(CAL_KT).toContain('seconds <= 0 -> 0f');
    expect(CAL_KT).toContain('seconds < 600 -> HEAT_LEVELS[0]');
    expect(CAL_KT).toContain('seconds < 1800 -> HEAT_LEVELS[1]');
    expect(CAL_KT).toContain('seconds < 3600 -> HEAT_LEVELS[2]');
    expect(CAL_KT).toContain('else -> HEAT_LEVELS[3]');

    expect([...HEAT_LEVELS]).toEqual([0.32, 0.52, 0.72, 0.95]);
    expect(heatAlpha(0)).toBe(0);
    expect(heatAlpha(599)).toBe(0.32);
    expect(heatAlpha(600)).toBe(0.52);
    expect(heatAlpha(1800)).toBe(0.72);
    expect(heatAlpha(3600)).toBe(0.95);
  });

  it('r8 圆角 / 2dp 间距 / 正方形；今日 1.5dp 主题描边', () => {
    expect(CAL_KT).toContain('val shape = RoundedCornerShape(8.dp)');
    expect(CAL_KT).toContain('.padding(2.dp)');
    expect(CAL_KT).toContain('.aspectRatio(1f)');
    expect(CAL_KT).toContain('Modifier.border(1.5.dp, MintPrimary, shape)');
  });

  it('空格底 = surfaceVariant@0.45（随主题翻转，非写死浅灰）', () => {
    expect(CAL_KT).toContain('MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)');
  });

  it('峰值日金色圆点：右上 3dp 内缩、5dp 直径', () => {
    expect(CAL_KT).toContain('if (isPeak) {');
    expect(CAL_KT).toContain('.align(Alignment.TopEnd)');
    expect(CAL_KT).toContain('.padding(3.dp)');
    expect(CAL_KT).toContain('.size(5.dp)');
    expect(CAL_KT).toContain('.background(MintGold)');
  });

  it('读过 → 白字 Bold + 时长 8sp@0.9；没读 → onSurfaceVariant Normal', () => {
    expect(CAL_KT).toContain('fontWeight = if (seconds > 0) FontWeight.Bold else FontWeight.Normal,');
    expect(CAL_KT).toContain('color = if (seconds > 0) Color.White else MaterialTheme.colorScheme.onSurfaceVariant');
    expect(CAL_KT).toContain('color = Color.White.copy(alpha = 0.9f),');
  });
});

describe('ReadingCalendarCard.kt L451-520：YearCell 与 YearGrid', () => {
  it('YearCell：r3 圆角、空位用 Spacer、空格底 onSurface@0.10（不是 surfaceVariant）', () => {
    expect(CAL_KT).toContain('private fun YearCell(');
    expect(CAL_KT).toContain('val shape = RoundedCornerShape(3.dp)');
    expect(CAL_KT).toContain('Spacer(modifier = Modifier.requiredSize(cell))');
    expect(CAL_KT).toContain('MaterialTheme.colorScheme.onSurface.copy(alpha = 0.10f)');

    // 原文注释记了这次修复：原来写的是 surfaceVariant@0.35f（浅色下几乎与卡片同色）
    expect(CAL_KT).toContain('// 2026-09-21 修复：原来是 surfaceVariant.copy(alpha = 0.35f)，');

    // 只截**YearCell 函数体**（到 YearGrid 之前），确认真实代码里没有旧的 surfaceVariant 分支
    const from = CAL_KT.indexOf('private fun YearCell(');
    const to = CAL_KT.indexOf('private class YearGrid(', from);
    expect(to).toBeGreaterThan(from);
    const yearCellCode = CAL_KT.slice(from, to)
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(yearCellCode).not.toContain('surfaceVariant');
    expect(yearCellCode).toContain('onSurface.copy(alpha = 0.10f)');
  });

  it('YearCell 今日用 MintGold 1.5dp 描边、testTag year_heat_cell', () => {
    expect(CAL_KT).toContain('if (isToday) Modifier.border(1.5.dp, MintGold, shape) else Modifier');
    expect(CAL_KT).toContain('.testTag("year_heat_cell")');
  });

  it('YearGrid 四字段 + cells[col*7 + row]，越界返回 null', () => {
    expect(CAL_KT).toContain('private class YearGrid(');
    expect(CAL_KT).toContain('val columns: Int,');
    expect(CAL_KT).toContain('val daysInYear: Int,');
    expect(CAL_KT).toContain('val todayColumn: Int,');
    expect(CAL_KT).toContain('val monthStartColumn: IntArray');
    expect(CAL_KT).toContain('private val cells: Array<String?> = arrayOfNulls(columns * 7)');
    expect(CAL_KT).toContain('val i = col * 7 + row');
    expect(CAL_KT).toContain('return if (i in cells.indices) cells[i] else null');

    const grid: YearGrid = buildYearGrid(2024, new Date(2024, 5, 15));
    // 2024 是闰年 → 366 天
    expect(grid.daysInYear).toBe(366);
    expect(grid.cells).toHaveLength(grid.columns * 7);
    // 列 = 周（周一起始）
    expect(grid.columns).toBe(Math.floor(((new Date(2024, 0, 1).getDay() + 6) % 7 + 366 + 6) / 7));
  });

  it('闰年判定用 UTC 毫秒差（跨夏令时不掉一天）', () => {
    // 2023 平年 365、2024 闰年 366、2100 平年 365（百年非闰）
    expect(buildYearGrid(2023, new Date(2023, 0, 1)).daysInYear).toBe(365);
    expect(buildYearGrid(2024, new Date(2024, 0, 1)).daysInYear).toBe(366);
    expect(buildYearGrid(2100, new Date(2100, 0, 1)).daysInYear).toBe(365);
  });
});
