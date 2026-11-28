// @vitest-environment jsdom
/**
 * dialogLiquidGlassPlanParity.test.ts —— `ui/components/LiquidGlassControls.kt`
 * L33-66 `DialogLiquidGlass(fillMaxSize = true, content)` 的三档分支。
 *
 * 批次 8 里这条声明是**唯一**在 iOS 侧既有同名组件（`LiquidGlassControls.tsx:71`）
 * 又有可单测纯逻辑（`@core/ui/liquidGlassControls.dialogLiquidGlassPlan`）的一条。
 *
 * Kotlin 的三个分支顺序**不能换**（换一档画质就会整屏采样或整屏丢失玻璃）：
 *   ① `!LocalRenderQuality.current.enhancedMotion` → 不建 Provider，`content()` 原样
 *      （L43-46，且**没有** Box 包裹）；
 *   ② `LocalGlassWindowOwner.current === view` → 同窗复用，只保留布局
 *      （L48-53，"share its one provider instead of recording it twice"）；
 *   ③ 其余 → 建 Provider + 兄弟层光学源
 *      （L54-65，`surface / primary@.08f / secondary@.06f` 三段渐变，`visible = false`）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  GLASS_SOURCE_PRIMARY_ALPHA,
  GLASS_SOURCE_SECONDARY_ALPHA,
  GLASS_SOURCE_VISIBLE,
  dialogLiquidGlassPlan,
  dialogLiquidGlassSize,
  glassSourceGradient,
} from '@core/ui/liquidGlassControls';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/LiquidGlassControls.kt'),
  'utf8',
);
const TSX = readFileSync('src/ui/components/LiquidGlassControls.tsx', 'utf8');

describe('LiquidGlassControls.kt L33-66：三档分支', () => {
  it('Kotlin 逐字：低画质不建 Provider，直接 content()', () => {
    expect(KT).toContain('fun DialogLiquidGlass(');
    expect(KT).toContain('    fillMaxSize: Boolean = true,');
    expect(KT).toContain('    content: @Composable () -> Unit');
    expect(KT).toContain('    if (!LocalRenderQuality.current.enhancedMotion) {');
    expect(KT).toContain('        CompositionLocalProvider(LocalLiquidGlassState provides null) { content() }');
    expect(KT).toContain('        return');
  });

  it('第 ① 档：plain → backend null、不撑尺寸', () => {
    const plan = dialogLiquidGlassPlan({ enhancedMotion: false, windowId: 'w1', ownerWindowId: null });
    expect(plan).toEqual({ mode: 'plain', backend: null, sizeToParent: false });
    // plain 分支没有 Box 包裹，尺寸交给调用方 —— fillMaxSize 也不生效
    expect(dialogLiquidGlassSize('plain', true)).toBe(false);
  });

  it('第 ② 档：同窗复用（ownerWindowId === windowId）保留布局、共用 Provider', () => {
    expect(KT).toContain('    if (LocalGlassWindowOwner.current === view) {');
    expect(KT).toContain('        Box(Modifier.then(if (fillMaxSize) Modifier.fillMaxSize() else Modifier)) { content() }');
    const plan = dialogLiquidGlassPlan({ enhancedMotion: true, windowId: 'w1', ownerWindowId: 'w1' });
    expect(plan.mode).toBe('reuse');
    expect(plan.backend).toBe('backdrop-filter');
    // reuse 分支同样按 fillMaxSize 决定撑不撑（与 plain 不同）
    expect(dialogLiquidGlassSize('reuse', true)).toBe(true);
    expect(dialogLiquidGlassSize('reuse', false)).toBe(false);
  });

  it('第 ③ 档：不同窗口 → 建 Provider（第三个分支兜底）', () => {
    expect(dialogLiquidGlassPlan({ enhancedMotion: true, windowId: 'w2', ownerWindowId: 'w1' }).mode).toBe(
      'provider',
    );
    // 祖先没有 Provider（null）也是 provider 档
    expect(dialogLiquidGlassPlan({ enhancedMotion: true, windowId: 'w1', ownerWindowId: null }).mode).toBe(
      'provider',
    );
    expect(dialogLiquidGlassSize('provider', true)).toBe(true);
  });

  it('光学源：三段渐变的 alpha 逐字（surface / primary .08 / secondary .06）', () => {
    expect(KT).toContain('            Box(Modifier.matchParentSize().liquidGlassProvider(glass, visible = false)');
    expect(KT).toContain('                .background(Brush.linearGradient(listOf(colors.surface,');
    expect(KT).toContain('                    colors.primary.copy(alpha = .08f), colors.secondary.copy(alpha = .06f)))))');
    expect(GLASS_SOURCE_VISIBLE).toBe(false);
    expect(GLASS_SOURCE_PRIMARY_ALPHA).toBe(0.08);
    expect(GLASS_SOURCE_SECONDARY_ALPHA).toBe(0.06);

    const gradient = glassSourceGradient({ surface: '#FDFCFA', primary: '#059669', secondary: '#10B981' });
    expect(gradient).toHaveLength(3);
    // 首段是 surface 原值，后两段是 `copy(alpha = …)`（rgba 展开）
    expect(gradient[0]).toBe('#FDFCFA');
    expect(gradient[1]).toBe('rgba(5, 150, 105, 0.08)');
    expect(gradient[2]).toBe('rgba(16, 185, 129, 0.06)');
  });

  it('iOS 组件按 plan.mode 分派三次（plain / reuse / provider 各一条 return）', () => {
    expect(TSX).toContain('export function DialogLiquidGlass(props: {');
    expect(TSX).toContain("  if (plan.mode === 'plain') {");
    expect(TSX).toContain("  if (plan.mode === 'reuse') {");
    // provider 分支落到组件末尾的 Provider 包裹（没有显式 `=== 'provider'` 判断）
    expect(TSX).toContain('data-liquid-glass-backend={plan.backend ?? \'none\'}');
    expect(TSX).toContain('data-liquid-glass-source-visible={String(GLASS_SOURCE_VISIBLE)}');
  });
});
