/**
 * godStyleCardParity.test.ts — 批次 7 · 文件 5（收尾）。
 *
 * `god/GodSettingsSection.kt` L173-179 的 `GodStyleCard(style, selected, gold, modifier, onClick)`
 * 是本批我名下**最后一条** `named` 声明。Kotlin 里它是 `private fun`，iOS 侧分两层落地：
 *
 *   | 层 | 位置 | 承载的东西 |
 *   |---|---|---|
 *   | 契约 | `@core/ui/designTokens` 的 `GodStyleCard` 接口 | 四字段（style / selected / gold / onClick） |
 *   | 数值 | `@core/god/godSettingsSection` 的 `GOD_STYLE_CARD` + 五个 `godStyleCard*` 函数 | 缩放 / 描边 / 底色 / 字重 |
 *   | 渲染 | `@ui/components/god/GodSettingsSection.tsx` 的内部 `GodStyleCard` | 按钮 + 迷你示意 + 标签 |
 *
 * 重点是「选中态」这一组数值：1.04 缩放 / 1.6dp 金渐变描边 / 0.55 底 / 700 字重。
 * 任何一格写错，设置页的三张风格卡就看不出哪张是选中的。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { GodStyleCard as GodStyleCardContract } from '@core/ui/designTokens';
import {
  GOD_STYLE_CARD,
  godStyleCardBorderAlpha,
  godStyleCardBorderWidth,
  godStyleCardLabelWeight,
  godStyleCardScale,
  godStyleCardSurfaceAlpha,
} from '@core/god/godSettingsSection';
import {
  GOD_RANKING_STYLES,
  godRankingStyleDef,
  godRankingStyleOf,
} from '@core/god/godRankingSettings';
import { GodSettingsSection } from '@ui/components/god/GodSettingsSection';

import { androidReference } from '../helpers/androidReference';

const SETTINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodSettingsSection.kt'),
  'utf8',
);
const MODELS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentModels.kt'),
  'utf8',
);

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/* ══════════════ 契约（L173-179 的五个参数） ══════════════ */

describe('GodSettingsSection.kt L173-179：GodStyleCard 的入参契约', () => {
  it('原文五参：style / selected / gold / modifier(默认 Modifier) / onClick', () => {
    expect(SETTINGS_KT).toContain('private fun GodStyleCard(');
    expect(SETTINGS_KT).toContain('style: GodRankingStyle,');
    expect(SETTINGS_KT).toContain('selected: Boolean,');
    expect(SETTINGS_KT).toContain('gold: List<Color>,');
    expect(SETTINGS_KT).toContain('modifier: Modifier = Modifier,');
    expect(SETTINGS_KT).toContain('onClick: () -> Unit,');
  });

  it('TS 契约四字段：style 是三个 code 之一、selected 布尔、gold 三段、onClick 回调', () => {
    const card: GodStyleCardContract = {
      style: 'podium',
      selected: true,
      gold: ['#FFE29A', '#F5B942', '#D98E1F'],
      onClick: () => undefined,
    };
    expect(Object.keys(card).sort()).toEqual(['gold', 'onClick', 'selected', 'style']);
    expect(card.gold).toHaveLength(3);
    // style 的取值域就是 Kotlin 的三档 code
    expect(MODELS_KT).toContain('PODIUM("podium", "领奖台", "前三名登台，其余卡牌流"),');
    expect(MODELS_KT).toContain('VINYL_SHELF("vinyl", "唱片架", "黑胶 Cover Flow 翻阅"),');
    expect(MODELS_KT).toContain('POLAROID_WALL("polaroid", "照片墙", "拍立得挂在麻绳上"),');
    for (const code of ['podium', 'vinyl', 'polaroid'] as const) {
      expect(GOD_RANKING_STYLES.map((s) => s.code)).toContain(code);
      expect(godRankingStyleOf(code)).toBe(code);
    }
  });

  it('三档的 label / desc 逐字对齐 Kotlin 枚举常量', () => {
    for (const def of GOD_RANKING_STYLES) {
      expect(MODELS_KT).toContain(`"${def.code}"`);
      expect(MODELS_KT).toContain(`"${def.label}"`);
      expect(MODELS_KT).toContain(`"${def.desc}"`);
    }
    expect(GOD_RANKING_STYLES).toHaveLength(3);
    // 未知 code 兜底 podium（Kotlin `of()` 的 companion 分支）
    expect(godRankingStyleOf('nope')).toBe('podium');
    expect(godRankingStyleDef('vinyl').label).toBe('唱片架');
  });
});

/* ══════════════ 数值（L180-257） ══════════════ */

describe('GodSettingsSection.kt L180-257：选中态与常态的六组数值', () => {
  it('原文：1.04 / 1、0.95 / 0.12、0.55 / 0.32、1.6 / 1 dp、14dp 圆角、8dp 内边距', () => {
    expect(SETTINGS_KT).toContain('targetValue = if (selected) 1.04f else 1f,');
    expect(SETTINGS_KT).toContain('targetValue = if (selected) 0.95f else 0.12f,');
    expect(SETTINGS_KT).toContain(
      'val surface = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = if (selected) 0.55f else 0.32f)',
    );
    expect(SETTINGS_KT).toContain('width = if (selected) 1.6.dp else 1.dp,');
    expect(SETTINGS_KT).toContain('.clip(RoundedCornerShape(14.dp))');
    expect(SETTINGS_KT).toContain('.padding(8.dp),');
    expect(SETTINGS_KT).toContain('Canvas(modifier = Modifier.size(width = 62.dp, height = 46.dp)) {');
    expect(SETTINGS_KT).toContain('label = "styleScale",');
    expect(SETTINGS_KT).toContain('label = "styleBorder",');
  });

  it('五个 godStyleCard* 函数逐条复现 Kotlin 的 if/else', () => {
    expect(GOD_STYLE_CARD.selectedScale).toBe(1.04);
    expect(godStyleCardScale(true)).toBe(1.04);
    expect(godStyleCardScale(false)).toBe(1);

    expect(GOD_STYLE_CARD.borderWidthSelectedDp).toBe(1.6);
    expect(godStyleCardBorderWidth(true)).toBe(1.6);
    expect(godStyleCardBorderWidth(false)).toBe(1);

    expect(GOD_STYLE_CARD.surfaceAlphaSelected).toBe(0.55);
    expect(godStyleCardSurfaceAlpha(true)).toBe(0.55);
    expect(godStyleCardSurfaceAlpha(false)).toBe(0.32);

    expect(GOD_STYLE_CARD.borderAlphaSelected).toBe(0.95);
    expect(godStyleCardBorderAlpha(true)).toBe(0.95);
    expect(godStyleCardBorderAlpha(false)).toBe(0.12);

    expect(godStyleCardLabelWeight(true)).toBe(700);
    expect(godStyleCardLabelWeight(false)).toBe(500);
  });

  it('几何常量：14dp 圆角 / 8dp 内边距 / 62×46 示意 / 6dp 标签间距 / 11.5sp 字号', () => {
    expect(GOD_STYLE_CARD.radiusDp).toBe(14);
    expect(GOD_STYLE_CARD.paddingDp).toBe(8);
    expect(GOD_STYLE_CARD.artWidthDp).toBe(62);
    expect(GOD_STYLE_CARD.artHeightDp).toBe(46);
    expect(GOD_STYLE_CARD.labelGapDp).toBe(6);
    expect(GOD_STYLE_CARD.labelSizeSp).toBe(11.5);
    // Kotlin 原文里这些数字都在
    expect(SETTINGS_KT).toContain('Spacer(Modifier.height(6.dp))');
    expect(SETTINGS_KT).toContain('fontSize = 11.5.sp,');
  });
});

/* ══════════════ 渲染（整块设置分区） ══════════════ */

describe('GodSettingsSection 渲染：三张风格卡 + 选中态只有一张', () => {
  it('弹层里渲染出三张卡（Kotlin `GodRankingStyle.entries.forEach`）', () => {
    const markup = html(createElement(GodSettingsSection, {}));
    // 三档的描述文案全体出现（卡片的 shown 文案来自 GOD_RANKING_STYLES）
    const cards = markup.split('god-style-card').length - 1;
    expect(cards).toBeGreaterThanOrEqual(3);
    for (const def of GOD_RANKING_STYLES) {
      expect(markup).toContain(def.label);
    }
  });

  it('选中态只有一个 `aria-pressed="true"`（其余 false）', () => {
    const markup = html(createElement(GodSettingsSection, {}));
    const pressedTrue = markup.split('aria-pressed="true"').length - 1;
    const pressedFalse = markup.split('aria-pressed="false"').length - 1;
    expect(pressedTrue).toBe(1);
    expect(pressedFalse).toBe(GOD_RANKING_STYLES.length - 1);
  });

  it('选中卡带 `--selected` 类名与 1.04 缩放；未选中的不带缩放', () => {
    const markup = html(createElement(GodSettingsSection, {}));
    expect(markup).toContain('god-style-card--selected');
    expect(markup).toContain('scale(1.04)');
    // 未选中卡用 scale(1)
    expect(markup).toContain('scale(1)');
    // 选中卡的金渐变变量取三档
    expect(markup).toContain('--god-gold-gradient:linear-gradient(90deg,');
  });

  it('选中标签字重 700、未选中 500（Kotlin Bold / Medium）', () => {
    const markup = html(createElement(GodSettingsSection, {}));
    expect(markup).toContain('font-weight:700');
    expect(markup).toContain('font-weight:500');
  });
});
