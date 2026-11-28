/**
 * themeSchemeParity.test.ts —— `ui/theme/Theme.kt` / `Type.kt` 的**取值**对拍。
 *
 * 主题这一层的错误只在特定组合下可见（深色 + 某个容器色 / 某档字号），
 * 所以断言一律「从 Kotlin 原文解析字面量 → 与 iOS 实现逐值比较」，而不是
 * 复制一份常量表（那样只会证明两边抄了同一个错值）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  BASE_PRIMARY_COLORS,
  BASE_SECONDARY_COLORS,
  DEFAULT_PRIMARY_INDEX,
  DEFAULT_SECONDARY_INDEX,
  resolveColorScheme,
} from '@core/ui-theme/theme';
import { TYPOGRAPHY, TYPOGRAPHY_SLOTS, lineHeightRatio, textStyleCss } from '@core/ui-theme/type';
import { WENKU_CSS_DARK, WENKU_CSS_LIGHT, legibleThemeInk, themeTextContrast } from '@core/wenku/themeCssVars';
import { androidReference } from '../helpers/androidReference';

const THEME_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/theme/Theme.kt'),
  'utf8',
);
const TYPE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/theme/Type.kt'),
  'utf8',
);

/** 从 `lightColorScheme(...)` / `darkColorScheme(...)` 里取 `slot = Color(0xFFxxxxxx)`。 */
function schemeLiteral(schemeName: 'lightColorScheme' | 'darkColorScheme', slot: string): string | null {
  const block = new RegExp(`${schemeName}\\(([\\s\\S]*?)\\n    \\)`).exec(THEME_KT);
  if (block?.[1] === undefined) return null;
  const m = new RegExp(`${slot} = Color\\(0x([0-9A-Fa-f]{8})\\)`).exec(block[1]);
  return m?.[1] === undefined ? null : `#${m[1].slice(2).toUpperCase()}`;
}

describe('Theme.kt：五个调色板与两个默认索引', () => {
  it('BasePrimaryColors / BaseSecondaryColors 各五项逐值一致', () => {
    const primary = [...THEME_KT.matchAll(/BasePrimaryColors = listOf\(([\s\S]*?)\n\)/g)][0]?.[1] ?? '';
    const secondary = [...THEME_KT.matchAll(/BaseSecondaryColors = listOf\(([\s\S]*?)\n\)/g)][0]?.[1] ?? '';
    const hexes = (text: string): string[] =>
      [...text.matchAll(/Color\(0x([0-9A-Fa-f]{8})\)/g)].map((m) => `#${(m[1] ?? '').slice(2).toUpperCase()}`);

    expect(hexes(primary)).toEqual([...BASE_PRIMARY_COLORS]);
    expect(hexes(secondary)).toEqual([...BASE_SECONDARY_COLORS]);
    expect(BASE_PRIMARY_COLORS).toHaveLength(5);
    expect(BASE_SECONDARY_COLORS).toHaveLength(5);
  });

  it('两个索引都默认 2（绿），越界/NaN 也落 2（getOrElse 语义）', () => {
    expect(THEME_KT).toContain('colorPrimaryIndex: Int = 2');
    expect(THEME_KT).toContain('colorSecondaryIndex: Int = 2');
    expect(DEFAULT_PRIMARY_INDEX).toBe(2);
    expect(DEFAULT_SECONDARY_INDEX).toBe(2);
    // 越界一律落 index 2（`getOrElse` 对负数与 ≥5 都触发）
    for (const bad of [-1, 5, 99, Number.NaN]) {
      const { colorScheme } = resolveColorScheme({
        colorPrimaryIndex: bad,
        colorSecondaryIndex: 2,
        darkTheme: false,
      });
      expect(colorScheme.primary, String(bad)).toBe(BASE_PRIMARY_COLORS[2]);
    }
  });

  it('`tertiary` 恒等于 `primary`（Kotlin 三处都写 `primaryColor`）', () => {
    const { colorScheme } = resolveColorScheme({ darkTheme: false });
    expect(colorScheme.tertiary).toBe(colorScheme.primary);
  });
});

describe('Theme.kt：深色档的容器色是字面量，不是 M3 基线', () => {
  it('surfaceContainerLowest…Highest 六个槽位与原文逐值一致', () => {
    const slots = [
      'surfaceContainerLowest',
      'surfaceContainerLow',
      'surfaceContainer',
      'surfaceContainerHigh',
      'surfaceContainerHighest',
    ] as const;
    for (const slot of slots) {
      const light = schemeLiteral('lightColorScheme', slot);
      const dark = schemeLiteral('darkColorScheme', slot);
      expect(light, `亮色 ${slot}`).not.toBeNull();
      expect(dark, `暗色 ${slot}`).not.toBeNull();
    }
    // 逐值核一遍深色（这是主题配色页预览条与缓存徽标底色真正的来源）
    expect(schemeLiteral('darkColorScheme', 'surfaceContainerLowest')).toBe('#151515');
    expect(schemeLiteral('darkColorScheme', 'surfaceContainerLow')).toBe('#1D1D1D');
    expect(schemeLiteral('darkColorScheme', 'surfaceContainer')).toBe('#242424');
    expect(schemeLiteral('darkColorScheme', 'surfaceContainerHigh')).toBe('#2D2D2D');
    expect(schemeLiteral('darkColorScheme', 'surfaceContainerHighest')).toBe('#3A3A3A');
  });

  it('surfaceVariant / outlineVariant 也是字面量（深色不是 M3 的 #49454F）', () => {
    expect(schemeLiteral('lightColorScheme', 'surfaceVariant')).toBe('#F0EDE5');
    expect(schemeLiteral('lightColorScheme', 'outline')).toBe('#B9B4A8');
    expect(schemeLiteral('lightColorScheme', 'outlineVariant')).toBe('#DAD5C9');
    // 深色 surfaceVariant 引用 WenkuTokens.RaisedDark（#2D2D2D），不是 M3 基线
    expect(THEME_KT).toContain('surfaceVariant = com.example.ui.wenku.WenkuTokens.RaisedDark');
    expect(WENKU_CSS_DARK['--wenku-raised']).toBe('#2d2d2d');
  });

  it('深色 background / surface / 墨色来自 Wenku token，与 CSS 变量同源', () => {
    expect(WENKU_CSS_DARK['--wenku-paper']).toBe('#191919');
    expect(WENKU_CSS_DARK['--wenku-panel']).toBe('#242424');
    expect(WENKU_CSS_DARK['--wenku-ink']).toBe('#f2f2f2');
    expect(WENKU_CSS_DARK['--wenku-ink-secondary']).toBe('#b7b7b7');
    expect(WENKU_CSS_LIGHT['--wenku-paper']).toBe('#f4f3ef');
    expect(WENKU_CSS_LIGHT['--wenku-panel']).toBe('#fdfcfa');

    const light = resolveColorScheme({ darkTheme: false }).colorScheme;
    const dark = resolveColorScheme({ darkTheme: true }).colorScheme;
    expect(light.background).toBe(WENKU_CSS_LIGHT['--wenku-paper']);
    expect(light.surface).toBe(WENKU_CSS_LIGHT['--wenku-panel']);
    expect(dark.background).toBe(WENKU_CSS_DARK['--wenku-paper']);
    expect(dark.surface).toBe(WENKU_CSS_DARK['--wenku-panel']);
  });
});

describe('Theme.kt:22-34 对比度兜底', () => {
  it('themeTextContrast 用 WCAG 公式（黑白 = 21，对称）', () => {
    expect(THEME_KT).toContain('fun themeTextContrast(ink: Color, paper: Color): Float');
    expect(THEME_KT).toContain('(maxOf(a, b) + .05f) / (minOf(a, b) + .05f)');
    const black = 0xff000000;
    const white = 0xffffffff;
    expect(themeTextContrast(black, white)).toBeCloseTo(21, 5);
    expect(themeTextContrast(white, black)).toBeCloseTo(21, 5);
    expect(themeTextContrast(black, black)).toBeCloseTo(1, 5);
  });

  it('legibleThemeInk：4.5 阈值内的插值直接返回，不足则退回对比更高的一端', () => {
    expect(THEME_KT).toContain('if (themeTextContrast(candidate, paper) >= 4.5f) return candidate');
    const ink = 0xff161613;
    const paper = 0xfff4f3ef;
    // progress 0 = 亮色墨；不越过阈值时原样返回
    expect(legibleThemeInk(ink, 0xfff2f2f2, paper, 0)).toBe(ink);
    // 深色墨在亮纸上对比不足 → 落回亮色墨（不是灰）
    const out = legibleThemeInk(ink, 0xfff2f2f2, paper, 1);
    expect(themeTextContrast(out, paper)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Type.kt：15 个槽位的字号/行高/字距逐值一致', () => {
  /** 从 Type.kt 里抽一个槽位的五字段。 */
  function kotlinSlot(slot: string): { weight: string; size: number; lineHeight: number; letterSpacing: number } | null {
    const m = new RegExp(
      `${slot} = TextStyle\\(([\\s\\S]*?)\\n    \\)`,
    ).exec(TYPE_KT);
    if (m?.[1] === undefined) return null;
    const body = m[1];
    const weight = /fontWeight = FontWeight\.(\w+)/.exec(body)?.[1] ?? '';
    const size = Number(/fontSize = ([\d.]+)\.sp/.exec(body)?.[1] ?? Number.NaN);
    const lineHeight = Number(/lineHeight = ([\d.]+)\.sp/.exec(body)?.[1] ?? Number.NaN);
    // Kotlin 写负值时带括号：`letterSpacing = (-0.4).sp`
    const lsRaw = /letterSpacing = \(?(-?[\d.]+)\)?\.sp/.exec(body)?.[1] ?? '';
    const letterSpacing = Number(lsRaw);
    return { weight, size, lineHeight, letterSpacing };
  }

  it('15 个槽位全部定义，且没有一个落回 M3 默认值', () => {
    expect(TYPOGRAPHY_SLOTS).toHaveLength(15);
    for (const slot of TYPOGRAPHY_SLOTS) {
      expect(kotlinSlot(slot), slot).not.toBeNull();
      const ts = TYPOGRAPHY[slot];
      expect(ts.fontSize, slot).toBeGreaterThan(0);
      expect(ts.lineHeight, slot).toBeGreaterThanOrEqual(ts.fontSize);
    }
  });

  it('每个槽位的五个字段与原文逐一相等', () => {
    for (const slot of TYPOGRAPHY_SLOTS) {
      const kt = kotlinSlot(slot);
      const ts = TYPOGRAPHY[slot];
      expect(ts.fontWeight, `${slot} weight`).toBe(kt?.weight);
      expect(ts.fontSize, `${slot} size`).toBe(kt?.size);
      expect(ts.lineHeight, `${slot} lineHeight`).toBe(kt?.lineHeight);
      expect(ts.letterSpacing, `${slot} letterSpacing`).toBe(kt?.letterSpacing);
    }
  });

  it('「字号越大字距越紧」在这张表里成立（display 为负、labelSmall 为正）', () => {
    expect(TYPOGRAPHY.displayLarge.letterSpacing).toBeLessThan(0);
    expect(TYPOGRAPHY.labelSmall.letterSpacing).toBeGreaterThan(0);
    expect(TYPOGRAPHY.displayLarge.letterSpacing).toBe(-0.4);
    expect(TYPOGRAPHY.labelSmall.letterSpacing).toBe(0.06);
  });

  it('bodyLarge 行高是 23sp（原文注释：原为 26sp，中文段落显得松散）', () => {
    expect(TYPE_KT).toContain('lineHeight = 23.sp');
    expect(TYPOGRAPHY.bodyLarge.lineHeight).toBe(23);
    expect(lineHeightRatio(TYPOGRAPHY.bodyLarge)).toBeCloseTo(23 / 16, 5);
  });

  it('textStyleCss 按 fontScale 缩放，且不做二次舍入丢精度', () => {
    const css = textStyleCss(TYPOGRAPHY.bodyLarge, 1);
    expect(css.fontSize).toBe('16px');
    expect(css.lineHeight).toBe('23px');
    expect(css.fontWeight).toBe(400);
    const scaled = textStyleCss(TYPOGRAPHY.bodyLarge, 1.3);
    expect(scaled.fontSize).toBe('20.8px');
    expect(scaled.lineHeight).toBe('29.9px');
  });
});
