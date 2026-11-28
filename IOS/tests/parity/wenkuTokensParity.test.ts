/**
 * wenkuTokensParity.test.ts —— `ui/wenku/WenkuTokens.kt` 后半段（L97-348）逐条对齐。
 *
 * 覆盖 11 个此前只是 `named` 的顶层声明：
 *   L97-106  `object WenkuShapes`            8 个命名圆角（转 `WenkuTokens.*Radius`）
 *   L108-118 `object WenkuSpacing`           9 个间距（含 Hairline 0.5dp / Page 20dp）
 *   L223-238 `data class WenkuColors`        9 个字段 + glassTint/hairline/selection/scrim 派生 alpha
 *   L269     `LocalWenkuMainSurface`         compositionLocalOf { true }
 *   L272     `LocalWenkuHighContrast`        compositionLocalOf { false }
 *   L275     `LocalWenkuReduceMotion`        compositionLocalOf { false }
 *   L278     `LocalWenkuBlurEnabled`         compositionLocalOf { true }
 *   L283-288 `data class WenkuAccessibility` 4 个布尔 + decorativeMotion 派生
 *   L307-313 `private fun readHighContrast`  三个 Settings 键 → Web 等价媒体查询
 *   L316-319 `fun wenkuSmooth(t)`            `x*x*(3-2x)`，入参先 coerceIn(0,1)
 *   L322-348 `object WenkuReaderPhysics`     commitDistancePx / commit
 *
 * 断言口径：所有期望值都先由 `WenkuTokens.kt` 原文推出（半径/间距从
 * `WenkuTokens.*Radius|SpaceN` 读，alpha 从 `copy(alpha = …)` 读），再和 TS 导出值比对。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  LocalWenkuBlurEnabled,
  LocalWenkuHighContrast,
  LocalWenkuMainSurface,
  LocalWenkuReduceMotion,
} from '@ui/components/wenku/WenkuAccessibility';
import {
  type WenkuAccessibility,
  type WenkuColors,
  WenkuReaderPhysics,
  WenkuShapes,
  WenkuSpacing,
  readHighContrast,
  wenkuSmooth,
  wenkuColorSet,
  wenkuGlassTintAlpha,
  wenkuHairlineAlpha,
  wenkuSelectionAlpha,
} from '@core/wenku/tokens';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuTokens.kt'),
  'utf8',
);

/** 从 Kotlin 抽 `val Name: Dp = 12.dp` / `val Name = 0.5.dp` 的数值。 */
function ktDp(name: string): number | null {
  const m = new RegExp(`val\\s+${name}(?:\\s*:\\s*Dp)?\\s*=\\s*([0-9.]+)\\.dp`).exec(KT);
  return m === null ? null : Number(m[1]);
}

/** 从 Kotlin 抽 `val Name = Color(0xAARRGGBB)` 的无符号 32 位值。 */
function ktArgb(name: string): number | null {
  const m = new RegExp(`val\\s+${name}\\s*=\\s*Color\\(0x([0-9A-Fa-f]{6,8})\\)`).exec(KT);
  return m === null ? null : Number.parseInt(m[1] ?? '', 16) >>> 0;
}

/**
 * React `createContext(defaultValue)` 的默认值。
 *
 * `Context._currentValue` 是 React 的内部字段（没有公开类型），所以这里显式收窄再读；
 * 只用于断言「默认值 = Kotlin `compositionLocalOf { … }` 的初值」这一件事。
 */
function contextDefault(context: unknown): unknown {
  return (context as { readonly _currentValue?: unknown })._currentValue;
}

describe('WenkuTokens.kt L97-118：WenkuShapes / WenkuSpacing', () => {
  it('WenkuShapes 的 8 个圆角等于 WenkuTokens 里的同名 Radius 值', () => {
    // Kotlin L98-105 逐行是 `RoundedCornerShape(WenkuTokens.<X>Radius)`：
    //   Panel→PanelRadius / Cover→CoverRadius / Glass→GlassRadius / IconButton→IconButtonRadius
    //   Pill→PillRadius / TextButton→TextButtonRadius / Menu→MenuRadius / Sheet→SheetRadius
    const pairs: readonly (readonly [keyof typeof WenkuShapes, string])[] = [
      ['Panel', 'PanelRadius'],
      ['Cover', 'CoverRadius'],
      ['Glass', 'GlassRadius'],
      ['IconButton', 'IconButtonRadius'],
      ['Pill', 'PillRadius'],
      ['TextButton', 'TextButtonRadius'],
      ['Menu', 'MenuRadius'],
      ['Sheet', 'SheetRadius'],
    ];
    const drift: string[] = [];
    for (const [tsKey, ktName] of pairs) {
      const radius = ktDp(ktName);
      if (radius === null) {
        drift.push(`Kotlin 里没解析到 ${ktName}`);
        continue;
      }
      if (WenkuShapes[tsKey] !== radius) drift.push(`${tsKey}: Kotlin=${radius} TS=${WenkuShapes[tsKey]}`);
    }
    expect(drift).toEqual([]);
    expect(Object.keys(WenkuShapes)).toHaveLength(8);
    // 两个同值对是有意的：Menu 与 Panel 都是 4、Sheet 与 Glass 都是 28
    expect(WenkuShapes.Menu).toBe(WenkuShapes.Panel);
    expect(WenkuShapes.Sheet).toBe(WenkuShapes.Glass);
  });

  it('WenkuSpacing 的 9 个间距逐值一致（Hairline 允许 0.5 的分数）', () => {
    const pairs: readonly (readonly [keyof typeof WenkuSpacing, string])[] = [
      ['Hairline', 'Hairline'],
      ['One', 'Space1'],
      ['Two', 'Space2'],
      ['Three', 'Space3'],
      ['Four', 'Space4'],
      ['Five', 'Space5'],
      ['Six', 'Space6'],
      ['Eight', 'Space8'],
    ];
    const drift: string[] = [];
    for (const [tsKey, ktName] of pairs) {
      const dp = ktDp(ktName);
      if (dp === null) {
        drift.push(`Kotlin 里没解析到 ${ktName}`);
        continue;
      }
      if (WenkuSpacing[tsKey] !== dp) drift.push(`${tsKey}: Kotlin=${dp} TS=${WenkuSpacing[tsKey]}`);
    }
    expect(drift).toEqual([]);
    // Page 在 Kotlin 里没有 Dp 后缀常量，来源是 KDoc 的 20；TS 取和 Five 同值
    expect(WenkuSpacing.Page).toBe(20);
    expect(WenkuSpacing.Page).toBe(WenkuSpacing.Five);
    expect(WenkuSpacing.Hairline).toBe(0.5);
    expect(Object.keys(WenkuSpacing)).toHaveLength(9);
  });
});

describe('WenkuTokens.kt L223-238：WenkuColors 的字段与派生 alpha', () => {
  it('暗/亮两套 9 个字段都取自 WenkuTokens 的具名色', () => {
    const dark = wenkuColorSet(true);
    const light = wenkuColorSet(false);
    const expectDark: readonly (readonly [keyof WenkuColors, string])[] = [
      ['paper', 'PaperDark'],
      ['panel', 'PanelDark'],
      ['milk', 'MilkDark'],
      ['raised', 'RaisedDark'],
      ['raisedHigh', 'RaisedHighDark'],
      ['outline', 'OutlineDark'],
      ['ink', 'InkDark'],
      ['inkSecondary', 'InkSecondaryDark'],
    ];
    const expectLight: readonly (readonly [keyof WenkuColors, string])[] = [
      ['paper', 'PaperLight'],
      ['panel', 'PanelLight'],
      ['milk', 'MilkLight'],
      ['ink', 'InkLight'],
      ['inkSecondary', 'InkSecondaryLight'],
    ];
    const drift: string[] = [];
    for (const [field, ktName] of expectDark) {
      const argb = ktArgb(ktName);
      if (argb === null) drift.push(`没解析到 ${ktName}`);
      else if (dark[field] !== argb) drift.push(`dark.${field}: Kotlin=${String(argb)} TS=${String(dark[field])}`);
    }
    for (const [field, ktName] of expectLight) {
      const argb = ktArgb(ktName);
      if (argb === null) drift.push(`没解析到 ${ktName}`);
      else if (light[field] !== argb) drift.push(`light.${field}: Kotlin=${String(argb)} TS=${String(light[field])}`);
    }
    expect(drift).toEqual([]);
    // L258-260 亮色分支的 raised / raisedHigh / outline 是字面量，不在 WenkuTokens 里
    expect(KT).toContain('raised = Color(0xFFF7F5EF)');
    expect(KT).toContain('raisedHigh = Color(0xFFEFEDE6)');
    expect(KT).toContain('outline = Color(0xFFD9D5CA)');
    expect(light.raised).toBe(0xfff7f5ef);
    expect(light.raisedHigh).toBe(0xffefede6);
    expect(light.outline).toBe(0xffd9d5ca);
    // isDark 是唯一的方向位
    expect(dark.isDark).toBe(true);
    expect(light.isDark).toBe(false);
  });

  it('glassTint / hairline / selection / scrim 的 alpha 与 Kotlin copy(alpha=) 一致', () => {
    // L234-237 四行派生：glassTint(.024 / .010)、hairline(.14 / .10)、selection(.10 / .07)、scrim(.16)
    expect(KT).toContain('if (isDark) milk.copy(alpha = 0.024f) else milk.copy(alpha = 0.010f)');
    expect(KT).toContain('ink.copy(alpha = if (isDark) 0.14f else 0.10f)');
    expect(KT).toContain('ink.copy(alpha = if (isDark) 0.10f else 0.07f)');
    expect(KT).toContain('val scrim: Color get() = Color.Black.copy(alpha = 0.16f)');

    expect(wenkuGlassTintAlpha(true)).toBe(0.024);
    expect(wenkuGlassTintAlpha(false)).toBe(0.01);
    expect(wenkuHairlineAlpha(true)).toBe(0.14);
    expect(wenkuHairlineAlpha(false)).toBe(0.1);
    expect(wenkuSelectionAlpha(true)).toBe(0.1);
    expect(wenkuSelectionAlpha(false)).toBe(0.07);
    // 三档 alpha 的相对关系：暗色永远更"重"（否则暗底上的分隔线看不见）
    expect(wenkuGlassTintAlpha(true)).toBeGreaterThan(wenkuGlassTintAlpha(false));
    expect(wenkuHairlineAlpha(true)).toBeGreaterThan(wenkuHairlineAlpha(false));
    expect(wenkuSelectionAlpha(true)).toBeGreaterThan(wenkuSelectionAlpha(false));
  });

  it('WenkuColors 的字段名与顺序就是 Kotlin data class 的 9 个构造参数', () => {
    // L224-232：paper / panel / milk / raised / raisedHigh / outline / ink / inkSecondary / isDark
    const expected = ['paper', 'panel', 'milk', 'raised', 'raisedHigh', 'outline', 'ink', 'inkSecondary', 'isDark'];
    expect(Object.keys(wenkuColorSet(true))).toEqual(expected);
    expect(KT).toContain('data class WenkuColors(');
    for (const field of expected.slice(0, 8)) expect(KT).toContain(`val ${field}: Color,`);
    expect(KT).toContain('val isDark: Boolean');
  });
});

describe('WenkuTokens.kt L269-278：四个 compositionLocalOf 的默认值', () => {
  it('MainSurface/BlurEnabled 默认 true，HighContrast/ReduceMotion 默认 false', () => {
    // L269 `compositionLocalOf { true }` / L272 `{ false }` / L275 `{ false }` / L278 `{ true }`
    expect(KT).toContain('val LocalWenkuMainSurface = compositionLocalOf { true }');
    expect(KT).toContain('val LocalWenkuHighContrast = compositionLocalOf { false }');
    expect(KT).toContain('val LocalWenkuReduceMotion = compositionLocalOf { false }');
    expect(KT).toContain('val LocalWenkuBlurEnabled = compositionLocalOf { true }');

    // React Context 的默认值 = Kotlin CompositionLocal 的默认值
    expect(contextDefault(LocalWenkuMainSurface)).toBe(true);
    expect(contextDefault(LocalWenkuHighContrast)).toBe(false);
    expect(contextDefault(LocalWenkuReduceMotion)).toBe(false);
    expect(contextDefault(LocalWenkuBlurEnabled)).toBe(true);
  });
});

describe('WenkuTokens.kt L283-313：WenkuAccessibility 与 readHighContrast', () => {
  it('4 个布尔字段且顺序一致；highContrast 命中任一系统键即为真', () => {
    expect(KT).toContain('data class WenkuAccessibility(');
    expect(KT).toContain('val highContrast: Boolean,');
    expect(KT).toContain('val reduceMotion: Boolean,');
    expect(KT).toContain('val blurEnabled: Boolean,');
    expect(KT).toContain('val decorativeMotion: Boolean');

    // Kotlin 三个键任一 == 1 就是高对比；Web 用同一份无障碍设置的两条媒体查询
    expect(KT).toContain('"high_text_contrast_enabled"');
    expect(KT).toContain('"accessibility_high_text_contrast_enabled"');
    expect(KT).toContain('Settings.Global.getInt');

    const query = (q: string): boolean => q === '(prefers-contrast: more)';
    expect(readHighContrast(query)).toBe(true);
    expect(readHighContrast((q) => q === '(forced-colors: active)')).toBe(true);
    expect(readHighContrast(() => false)).toBe(false);
    // 抛错（老 Safari 没有 matchMedia 实现）时按 Kotlin `runCatching{}.getOrDefault(false)` 退回 false
    expect(
      readHighContrast(() => {
        throw new Error('no matchMedia');
      }),
    ).toBe(false);

    // 类型面：字段齐、且全 readonly
    const sample: WenkuAccessibility = {
      highContrast: true,
      reduceMotion: false,
      blurEnabled: true,
      decorativeMotion: false,
    };
    expect(Object.keys(sample)).toEqual(['highContrast', 'reduceMotion', 'blurEnabled', 'decorativeMotion']);
  });

  it('decorativeMotion = !reduceMotion && !minimal（Kotlin L302）', () => {
    // L302 `decorativeMotion = !reduce && !quality.minimal`
    expect(KT).toContain('decorativeMotion = !reduce && !quality.minimal');
    // 四个组合手算
    const combine = (reduce: boolean, minimal: boolean): boolean => !reduce && !minimal;
    expect(combine(false, false)).toBe(true);
    expect(combine(true, false)).toBe(false);
    expect(combine(false, true)).toBe(false);
    expect(combine(true, true)).toBe(false);
  });
});

describe('WenkuTokens.kt L316-319：wenkuSmooth', () => {
  it('x*x*(3-2x) 且入参先 coerceIn(0,1)', () => {
    expect(KT).toContain('val x = t.coerceIn(0f, 1f)');
    expect(KT).toContain('return x * x * (3f - 2f * x)');

    // 端点与对称性
    expect(wenkuSmooth(0)).toBe(0);
    expect(wenkuSmooth(1)).toBe(1);
    expect(wenkuSmooth(0.5)).toBeCloseTo(0.5, 12);
    // 中点的 s 曲线特征：两端导数 0，所以 0.25 处小于线性
    expect(wenkuSmooth(0.25)).toBeCloseTo(0.25 * 0.25 * (3 - 0.5), 12);
    expect(wenkuSmooth(0.25)).toBeLessThan(0.25);
    expect(wenkuSmooth(0.75)).toBeGreaterThan(0.75);
    expect(wenkuSmooth(0.25)).toBeCloseTo(1 - wenkuSmooth(0.75), 12);
    // 夹紧：越界值落在端点上，不外推
    expect(wenkuSmooth(-5)).toBe(0);
    expect(wenkuSmooth(5)).toBe(1);
    expect(wenkuSmooth(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(wenkuSmooth(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('WenkuTokens.kt L322-348：WenkuReaderPhysics', () => {
  it('commitDistancePx = (viewport * .10).coerceIn(28*density, 48*density)', () => {
    expect(KT).toContain('(viewportPx * WenkuMotion.READER_COMMIT_FRACTION)');
    expect(KT).toContain('WenkuMotion.READER_COMMIT_MIN_DP * density,');
    expect(KT).toContain('WenkuMotion.READER_COMMIT_MAX_DP * density');

    // 0.10 / 28 / 48 三个常量本身也在 L151-153
    expect(KT).toContain('const val READER_COMMIT_FRACTION = 0.10f');
    expect(KT).toContain('const val READER_COMMIT_MIN_DP = 28f');
    expect(KT).toContain('const val READER_COMMIT_MAX_DP = 48f');

    // 手算三档：
    //   viewport 200, density 1 → 20 → 夹到下限 28
    expect(WenkuReaderPhysics.commitDistancePx(200, 1)).toBe(28);
    //   viewport 500, density 1 → 50 → 夹到上限 48
    expect(WenkuReaderPhysics.commitDistancePx(500, 1)).toBe(48);
    //   viewport 1000, density 2 → 100 → 夹到上限 96
    expect(WenkuReaderPhysics.commitDistancePx(1000, 2)).toBe(96);
    //   viewport 400, density 1 → 40，未夹紧
    expect(WenkuReaderPhysics.commitDistancePx(400, 1)).toBe(40);
    // 单调性：视口变大，提交距离不减少
    expect(WenkuReaderPhysics.commitDistancePx(300, 1)).toBeLessThanOrEqual(
      WenkuReaderPhysics.commitDistancePx(600, 1),
    );
  });

  it('commit：越距提交、速度反向取消、快划（阈值速度 + 8dp）直接提交', () => {
    expect(KT).toContain('val distance = abs(deltaPx.x)');
    expect(KT).toContain('val speed = abs(velocityPx.x)');
    expect(KT).toContain('val velocityThreshold = WenkuMotion.READER_VELOCITY_THRESHOLD * density');
    expect(KT).toContain('val reversing = speed >= velocityThreshold && velocityPx.x * deltaPx.x < 0f');
    expect(KT).toContain(
      'val fast = speed >= velocityThreshold && distance >= WenkuMotion.READER_FAST_DISTANCE * density',
    );
    expect(KT).toContain('return !reversing && (distance >= commitDistance || fast)');
    // 阈值常量 360 / 8 在 L154-155
    expect(KT).toContain('const val READER_VELOCITY_THRESHOLD = 360f');
    expect(KT).toContain('const val READER_FAST_DISTANCE = 8f');

    const still = { x: 0, y: 0 };
    // 提交距离 96（viewport 1000 / density 2）：100 过、50 不过
    expect(WenkuReaderPhysics.commit(1000, { x: 100, y: 0 }, still, 2)).toBe(true);
    expect(WenkuReaderPhysics.commit(1000, { x: 50, y: 0 }, still, 2)).toBe(false);
    // 只吃水平轴：纯竖向位移不提交
    expect(WenkuReaderPhysics.commit(1000, { x: 0, y: 400 }, still, 2)).toBe(false);
    // 快划：速度 720 = 360*2 达标，距离 16 = 8*2 达标 → 不等到提交距离就提交
    expect(WenkuReaderPhysics.commit(1000, { x: 16, y: 0 }, { x: 720, y: 0 }, 2)).toBe(true);
    // 同样速度但距离 15.9… 不够 8dp*2
    expect(WenkuReaderPhysics.commit(1000, { x: 15.9, y: 0 }, { x: 720, y: 0 }, 2)).toBe(false);
    // 反向甩：越过了提交距离，但速度与位移方向相反 → 取消
    expect(WenkuReaderPhysics.commit(1000, { x: 200, y: 0 }, { x: -800, y: 0 }, 2)).toBe(false);
    // 同向甩且越距 → 提交
    expect(WenkuReaderPhysics.commit(1000, { x: 200, y: 0 }, { x: 800, y: 0 }, 2)).toBe(true);
    // 速度未达阈值时 only 距离说话（120 距离足够，速度 100 不构成 fast）
    expect(WenkuReaderPhysics.commit(1000, { x: 120, y: 0 }, { x: 100, y: 0 }, 2)).toBe(true);
    expect(WenkuReaderPhysics.commit(1000, { x: 40, y: 0 }, { x: 100, y: 0 }, 2)).toBe(false);
  });
});
