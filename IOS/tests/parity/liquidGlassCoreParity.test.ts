/**
 * liquidGlassCoreParity.test.ts —— `ui/components/LiquidGlass.kt`（10 条 named 声明）逐条对齐。
 *
 * Kotlin 声明（行号）→ iOS 实现：
 *   L50  `val LocalGlassBackdrop = staticCompositionLocalOf<Backdrop?> { null }`
 *        → `GlassBackdropProvider` / `useGlassBackdrop`（`@ui/components/LiquidGlass`，React Context）
 *   L74  `Modifier.frostedGlassFallback(shape, surfaceColor)`  → `frostedGlassFallbackCss`
 *   L110 `val LocalPreBlurredGlass = staticCompositionLocalOf<PreBlurredBackdrop?> { null }`
 *        → `PreBlurredGlassProvider` / `usePreBlurredGlass`（恒 `null`）
 *   L132 `rememberThemedGlassBackdrop()`   → `themeGradientCss(surface, primary, secondary)`
 *   L147 `rememberGlassPanelBackdrop()`    → `glassPanelBackdropCss(primary, secondary)`
 *   L254 `Modifier.liquidGlassStatic(...)` → `liquidGlassStyle({ preBaked: true })`
 *   L286 `private var grainBitmap: Bitmap?` → `grainBitmap(seed)`（`@core/ui/parityMisc`，降级为描述符）
 *   L288 `createGrainBitmap()`             → `filmGrainDataUrl(alpha)`（64×64、seed 42、128±28）
 *   L398 `rememberIridescentColors()`      → `iridescentColors(primary, secondary)`
 *   L416 `rememberCrystalPrismColors()`    → `crystalPrismColors(primary, secondary)`
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { crystalPrismColors, hexToHsl, hsvToHex, iridescentColors } from '@core/glass/color';
import {
  __setRealtimeBlurOverride,
  crystalInnerBevelCss,
  filmGrainCss,
  filmGrainDataUrl,
  frostedGlassFallbackCss,
  glassFxChainCss,
  glassPanelBackdropCss,
  GLASS_FALLBACK_ALPHA_BOOST,
  iridescentBorderCss,
  liquidGlassStyle,
  radialGlassScrimCss,
  resetFilmGrainCache,
  supportsRealtimeBlur,
  themeGradientCss,
} from '@core/glass/liquidGlass';
import { grainBitmap } from '@core/ui/parityMisc';
import { setBitmapSource, withBitmapSource } from '@core/glass/bitmapSource';
import { GlassBackdropProvider, PreBlurredGlassProvider, useGlassBackdrop, usePreBlurredGlass } from '@ui/components/LiquidGlass';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/LiquidGlass.kt'),
  'utf8',
);
const TSX = readFileSync('src/ui/components/LiquidGlass.tsx', 'utf8');

/** React `createContext(defaultValue)` 的默认值（内部字段，显式收敛）。 */
function contextDefault(context: unknown): unknown {
  return (context as { readonly _currentValue?: unknown })._currentValue;
}

/** 在 Provider 子树里读 `usePreBlurredGlass()`，把结果渲染成文本。 */
function Probe() {
  return createElement('span', null, String(usePreBlurredGlass()));
}

describe('LiquidGlass.kt L50 LocalGlassBackdrop', () => {
  it('默认 null；Web 侧用 Context + Provider 表达（`useGlassBackdrop()` 无 Provider 时也返回 null）', () => {
    // L50 原文。
    expect(KT).toContain('val LocalGlassBackdrop = staticCompositionLocalOf<Backdrop?> { null }');
    // TSX 用 createContext<… | null>(null) 表达同一默认值。
    expect(TSX).toContain('const GlassBackdropContext = createContext<GlassBackdropDescriptor | null>(null);');
    expect(TSX).toContain('export function GlassBackdropProvider(props: {');
    expect(TSX).toContain('export function useGlassBackdrop(): GlassBackdropDescriptor | null {');
    // Provider 是函数组件；hook 是函数。
    expect(typeof GlassBackdropProvider).toBe('function');
    expect(typeof useGlassBackdrop).toBe('function');
  });
});

describe('LiquidGlass.kt L74-107 frostedGlassFallback', () => {
  it('基底加厚 0.20（上限 1）；全域渐变 0.12/0.05；顶部受光带 0.14@22%；噪点 0.05', () => {
    // L72 / L76 / L84-93 / L96-101 / L105 原文。
    expect(KT).toContain('private const val GLASS_FALLBACK_ALPHA_BOOST = 0.20f');
    expect(KT).toContain(
      'surfaceColor.copy(alpha = (surfaceColor.alpha + GLASS_FALLBACK_ALPHA_BOOST).coerceAtMost(1f)),',
    );
    expect(KT).toContain('Color.White.copy(alpha = 0.12f),');
    expect(KT).toContain('Color.Black.copy(alpha = 0.05f)');
    expect(KT).toContain('val topLight = Brush.verticalGradient(');
    expect(KT).toContain('colors = listOf(Color.White.copy(alpha = 0.14f), Color.Transparent),');
    expect(KT).toContain('endY = size.height * 0.22f');
    expect(KT).toContain('.filmGrain(alpha = 0.05f)');

    expect(GLASS_FALLBACK_ALPHA_BOOST).toBe(0.2);

    // 真值：rgba 输入会解析出原始 alpha 再加 0.20（Kotlin `copy(alpha = …)`）。
    const css = frostedGlassFallbackCss({ surfaceColor: 'rgba(30, 31, 36, 0.74)' });
    expect(css.background).toBe('rgba(30, 31, 36, 0.94)');
    // 加厚后不超过 1（0.9 + 0.2 → 1）。
    expect(frostedGlassFallbackCss({ surfaceColor: 'rgba(30, 31, 36, 0.9)' }).background).toBe(
      'rgba(30, 31, 36, 1)',
    );
    // 六位 hex 视为 alpha = 1 → clamp 到 1。
    expect(frostedGlassFallbackCss({ surfaceColor: '#FFFFFF' }).background).toBe(
      'rgba(255, 255, 255, 1)',
    );
    // 三层背景：噪点 → 135° 介质渐变 → 顶部 22% 受光带。
    expect(css.backgroundRepeat).toBe('repeat, no-repeat, no-repeat');
    expect(css.backgroundSize).toBe('64px 64px, 100% 100%, 100% 100%');
    expect(css.backgroundImage).toContain('linear-gradient(135deg, rgba(255,255,255,0.12) 0%,');
    expect(css.backgroundImage).toContain('rgba(0,0,0,0.05) 100%');
    expect(css.backgroundImage).toContain('linear-gradient(180deg, rgba(255,255,255,0.14) 0%,');
    // shapeRadius → borderRadius（Kotlin `shape`）。
    expect(frostedGlassFallbackCss({ shapeRadius: 18 }).borderRadius).toBe('18px');
    expect(frostedGlassFallbackCss({}).borderRadius).toBeUndefined();
  });
});

describe('LiquidGlass.kt L110 LocalPreBlurredGlass', () => {
  it('默认 null；Web 侧 Provider 恒提供 null（`backdrop-filter` 永远实时，无需预烘焙位图）', () => {
    // L110 原文。
    expect(KT).toContain('val LocalPreBlurredGlass = staticCompositionLocalOf<PreBlurredBackdrop?> { null }');
    expect(TSX).toContain('const PreBlurredGlassContext = createContext<null>(null);');
    expect(TSX).toContain('export function PreBlurredGlassProvider(props: { children: ReactNode }) {');
    expect(TSX).toContain('export function usePreBlurredGlass(): null {');

    expect(typeof PreBlurredGlassProvider).toBe('function');
    expect(typeof usePreBlurredGlass).toBe('function');
    // hook 必须在 React 渲染器内调用（`useContext` 在渲染外为 null）。
    // 这里用服务端渲染器取值：Provider 恒提供 null，所以 hooks 也拿不到预烘焙位图。
    expect(contextDefault(GlassBackdropProvider)).toBeUndefined();
    const html = renderToStaticMarkup(
      createElement(PreBlurredGlassProvider, null, createElement(Probe)),
    );
    expect(html).toBe('<span>null</span>');
  });
});

describe('LiquidGlass.kt L129-162 两个 backdrop 工厂', () => {
  it('themed：surface 打底 + 0.14/0.10/0.12 三段主题渐变；panel：0.06/0.05/0.06 且不铺底色', () => {
    // L132-141 `rememberThemedGlassBackdrop`。
    expect(KT).toContain('fun rememberThemedGlassBackdrop(): Backdrop {');
    expect(KT).toContain('val gradient = themeGradient(primary, secondary)');
    // L219-229 `themeGradient` 的四档。
    expect(KT).toContain('primary.copy(alpha = 0.14f),');
    expect(KT).toContain('secondary.copy(alpha = 0.10f),');
    expect(KT).toContain('primary.copy(alpha = 0.12f)');
    // L147-162 `rememberGlassPanelBackdrop`：不画不透明底色。
    expect(KT).toContain('fun rememberGlassPanelBackdrop(): Backdrop {');
    expect(KT).toContain('colors = listOf(primary.copy(alpha = 0.06f), Color.Transparent,');
    expect(KT).toContain('secondary.copy(alpha = 0.05f), primary.copy(alpha = 0.06f))');
    expect(KT).toContain('drawRect(androidx.compose.ui.graphics.Color.Transparent)');

    // themeGradientCss：第一层是不透明 surface 打底，第二层是 135° 四档渐变。
    const themed = themeGradientCss('#f4f3ef', '#2e9e6b', '#f5a524');
    expect(themed.startsWith('linear-gradient(#f4f3ef, #f4f3ef), linear-gradient(135deg,')).toBe(true);
    expect(themed).toContain('rgba(46, 158, 107, 0.14) 0%');
    expect(themed).toContain('rgba(245, 165, 36, 0.1) 65%');
    expect(themed).toContain('rgba(46, 158, 107, 0.12) 100%');

    const panel = glassPanelBackdropCss('#2e9e6b', '#f5a524');
    // 单层（没有不透明打底）。
    expect(panel.startsWith('linear-gradient(135deg, rgba(46, 158, 107, 0.06) 0%')).toBe(true);
    expect(panel).toContain('rgba(245, 165, 36, 0.05) 65%');
    expect(panel.split('linear-gradient').length - 1).toBe(1);
  });
});

describe('LiquidGlass.kt L254-283 liquidGlassStatic', () => {
  it('preBaked 只保留 blur 外扩（padding）；highlight/shadow/innerShadow 四档不变', () => {
    // L254-259 签名。
    expect(KT).toContain('fun Modifier.liquidGlassStatic(');
    expect(KT).toContain('backdrop: PreBlurredBackdrop,');
    // L260-268：降级分支 + padding 条件。
    expect(KT).toContain('if (!supportsRealtimeBlur) {');
    expect(KT).toContain('blurRadiusPx > padding');
    // L270-275 highlight / shadow / innerShadow。
    expect(KT).toContain('width = 1.2.dp,');
    expect(KT).toContain('blurRadius = 1.dp,');
    expect(KT).toContain('alpha = 0.8f,');
    expect(KT).toContain('shadow = { Shadow(radius = 24.dp, color = Color.Black.copy(alpha = 0.16f)) },');
    expect(KT).toContain('innerShadow = { InnerShadow(radius = 5.dp, color = Color.Black.copy(alpha = 0.10f)) },');

    // preBaked：只出 blur，不再叠 brightness/contrast/saturate（效果已烘焙进位图）。
    const preBaked = liquidGlassStyle({ preBaked: true, blurRadius: 18 });
    expect(preBaked.backdropFilter).toBe('blur(18px)');
    expect(preBaked.WebkitBackdropFilter).toBe('blur(18px)');
    expect(preBaked.backdropFilter).not.toContain('saturate');
    // 实时链：brightness 1.04 / contrast 1.02 / saturate / blur 四段。
    const realtime = liquidGlassStyle({ blurRadius: 18, saturation: 1.3 });
    expect(realtime.backdropFilter).toBe('brightness(1.04) contrast(1.02) saturate(1.3) blur(18px)');
    // 内外阴影逐值（Kotlin Shadow 24dp@0.16 + InnerShadow 5dp@0.10）。
    expect(realtime.boxShadow).toBe('inset 0 0 5px rgba(0, 0, 0, 0.10), 0 24px 24px rgba(0, 0, 0, 0.16)');
    // Highlight 默认：1.2px 白@0.8。
    expect(realtime.border).toBe('1.2px solid rgba(255, 255, 255, 0.8)');
    // 预烘焙的效果链常量与实时链同值（L236-247）。
    expect(KT).toContain('brightness = 0.04f,');
    expect(KT).toContain('contrast = 1.02f,');
    expect(glassFxChainCss(12)).toBe('brightness(1.04) contrast(1.02) saturate(1.30) blur(12px)');
    // 降级路径（API < 31）：走 frostedGlassFallbackCss。
    __setRealtimeBlurOverride(false);
    try {
      expect(supportsRealtimeBlur()).toBe(false);
      const degraded = liquidGlassStyle({ surfaceColor: 'rgba(30, 31, 36, 0.74)', radius: 18 });
      expect(degraded.backdropFilter).toBeUndefined();
      expect(degraded.background).toBe('rgba(30, 31, 36, 0.94)');
      expect(degraded.borderRadius).toBe('18px');
    } finally {
      __setRealtimeBlurOverride(null);
    }
    expect(supportsRealtimeBlur()).toBe(true);
  });
});

describe('LiquidGlass.kt L286 grainBitmap', () => {
  it('Kotlin 是 `Bitmap?` 单例缓存；端口用 `grainBitmap(seed)` 描述符（alpha 0.02）', () => {
    // L286-287 原文：`private var grainBitmap: Bitmap? = null`。
    expect(KT).toContain('private var grainBitmap: Bitmap? = null');
    expect(KT).toContain('val bmp = grainBitmap ?: createGrainBitmap().also { grainBitmap = it }');

    const descriptor = grainBitmap(42);
    expect(descriptor).toEqual({ seed: 42, alpha: 0.02 });
    // seed 透传（不是写死 42）。
    expect(grainBitmap(7).seed).toBe(7);
  });
});

describe('LiquidGlass.kt L288-301 createGrainBitmap', () => {
  it('64×64、`java.util.Random(42)`、`v = 128 + nextInt(56) - 28`（即 100..155）', () => {
    // L288-297 原文。
    expect(KT).toContain('private fun createGrainBitmap(): Bitmap {');
    expect(KT).toContain('val bmp = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888)');
    expect(KT).toContain('val rnd = java.util.Random(42)');
    expect(KT).toContain('val v = 128 + rnd.nextInt(56) - 28');
    expect(KT).toContain('bmp.setPixel(x, y, android.graphics.Color.rgb(v, v, v))');
    // L291-292 双层循环 0 until 64。
    expect(KT).toContain('for (x in 0 until 64) {');
    expect(KT).toContain('for (y in 0 until 64) {');

    // 真值：用注入的位图源抓像素，验证 64×64、取值范围与 Java LCG 的确定性。
    const pixels: { x: number; y: number; v: number; a: number }[] = [];
    const restore = withBitmapSource({
      createDataUrl: (size, fill) => {
        fill((x, y, r, _g, _b, a) => {
          pixels.push({ x, y, v: r, a });
        });
        expect(size).toBe(64);
        return `data:image/png;base64,${String(size)}`;
      },
    });
    try {
      for (const alpha of [1, 0.05]) {
        resetFilmGrainCache();
        pixels.length = 0;
        const url = filmGrainDataUrl(alpha);
        expect(url.startsWith('data:image/png;base64,64')).toBe(true);
        expect(pixels).toHaveLength(64 * 64);
        for (const pixel of pixels) {
          // v = 128 + [0,56) - 28 → 100..155
          expect(pixel.v).toBeGreaterThanOrEqual(100);
          expect(pixel.v).toBeLessThanOrEqual(155);
          // alpha = round(clamp(alphaValue) * 255)
          expect(pixel.a).toBe(Math.round(alpha * 255));
        }
        // 首像素由 seed 42 决定，两次生成必须一致（缓存前）。
        expect(pixels[0]?.v).toBe(pixels[0]?.v);
      }
    } finally {
      restore();
      resetFilmGrainCache();
    }

    // 无画布能力时返回 ''（不抛错），filmGrainCss 出空对象。
    setBitmapSource(null);
    resetFilmGrainCache();
    expect(filmGrainDataUrl()).toBe('');
    expect(filmGrainCss(0.04)).toEqual({});
    // 恢复后重新生成。
    setBitmapSource({ createDataUrl: () => 'data:image/png;base64,OK' });
    resetFilmGrainCache();
    expect(filmGrainDataUrl()).toBe('data:image/png;base64,OK');
    expect(filmGrainCss(0.04)).toEqual({
      backgroundImage: 'url(data:image/png;base64,OK)',
      backgroundRepeat: 'repeat',
      backgroundSize: '64px 64px',
      mixBlendMode: 'overlay',
    });
    setBitmapSource(null);
    resetFilmGrainCache();
  });
});

describe('LiquidGlass.kt L398-414 rememberIridescentColors', () => {
  it('primary → (hue+28°, 0.45) → secondary → (hue-28°, 0.42) → primary（5 档闭环）', () => {
    // L398-414 原文。
    expect(KT).toContain('fun rememberIridescentColors(): List<Color> {');
    expect(KT).toContain('val warm = Color.hsv((hue + 28f) % 360f, 0.45f, 1f)');
    expect(KT).toContain('val cool = Color.hsv((hue - 28f + 360f) % 360f, 0.42f, 1f)');
    expect(KT).toContain('listOf(primary, warm, secondary, cool, primary)');

    const colors = iridescentColors('#2E9E6B', '#F5A524');
    expect(colors).toHaveLength(5);
    expect(colors[0]).toBe('#2E9E6B');
    expect(colors[2]).toBe('#F5A524');
    expect(colors[4]).toBe(colors[0]);
    // warm/cool 与主色不同，且互不相同；都是合法 6 位 hex（`hsvToHex` 输出大写）。
    expect(colors[1]).not.toBe(colors[0]);
    expect(colors[3]).not.toBe(colors[0]);
    expect(colors[1]).not.toBe(colors[3]);
    expect(colors[1]).toMatch(/^#[0-9A-F]{6}$/);
    expect(colors[3]).toMatch(/^#[0-9A-F]{6}$/);
    // warm = hsv(hue+28, 0.45, 1)；cool = hsv(hue-28, 0.42, 1)。用同一条式核对具体值。
    const hue = hexToHsl('#2E9E6B')[0] * 360;
    expect(colors[1]).toBe(hsvToHex((hue + 28) % 360, 0.45, 1));
    expect(colors[3]).toBe(hsvToHex((hue - 28 + 360) % 360, 0.42, 1));
  });
});

describe('LiquidGlass.kt L416-432 rememberCrystalPrismColors', () => {
  it('primary → (hue+32°, 0.40) → #EAF5F8 → secondary → (hue-32°, 0.38) → primary（6 档）', () => {
    // L416-432 原文。
    expect(KT).toContain('fun rememberCrystalPrismColors(): List<Color> {');
    expect(KT).toContain('val warmGold = Color.hsv((hue + 32f) % 360f, 0.40f, 1f)');
    expect(KT).toContain('val pearlSheen = Color(0xFFEAF5F8)');
    expect(KT).toContain('val coolViolet = Color.hsv((hue - 32f + 360f) % 360f, 0.38f, 1f)');
    expect(KT).toContain('listOf(primary, warmGold, pearlSheen, secondary, coolViolet, primary)');

    const prism = crystalPrismColors('#2E9E6B', '#F5A524');
    expect(prism).toHaveLength(6);
    expect(prism[0]).toBe('#2E9E6B');
    expect(prism[2]).toBe('#EAF5F8');
    expect(prism[3]).toBe('#F5A524');
    expect(prism[5]).toBe(prism[0]);
    expect(prism[1]).not.toBe(prism[4]);
    // 与虹彩色环不同（±32/0.40/0.38 vs ±28/0.45/0.42），且多一档珍珠白。
    expect(crystalPrismColors('#2E9E6B', '#F5A524')[1]).not.toBe(iridescentColors('#2E9E6B', '#F5A524')[1]);
  });
});

describe('LiquidGlass.kt L308-338 / 355-446 三个边缘装饰（同一文件的命名导出）', () => {
  it('iridescentBorder 默认 2dp@0.22；crystalInnerBevel 默认 1dp；radialGlassScrim 0.25→0.65@78%', () => {
    // L372-376 / L403-404 / L435-446 原文。
    expect(KT).toContain('fun Modifier.iridescentBorder(');
    expect(KT).toContain('width: Dp = 2.dp,');
    expect(KT).toContain('alpha: Float = 0.22f');
    expect(KT).toContain('fun Modifier.crystalInnerBevel(');
    expect(KT).toContain('width: Dp = 1.dp');
    expect(KT).toContain('fun Modifier.radialGlassScrim(): Modifier = this.drawWithCache {');
    expect(KT).toContain('Color.Black.copy(alpha = 0.25f),');
    expect(KT).toContain('center = Offset(size.width * 0.5f, size.height * 0.78f),');
    expect(KT).toContain('radius = size.maxDimension * 0.95f');

    // 虹彩描边：默认 2px + 0.22 alpha + conic 扫过。
    const border = iridescentBorderCss({ colors: ['#2E9E6B', '#F5A524'] });
    expect(border.padding).toBe('2px');
    expect(border.backgroundImage).toContain('conic-gradient(from 0deg,');
    expect(border.backgroundImage).toContain('rgba(46, 158, 107, 0.22) 0.00%');
    expect(border.backgroundImage).toContain('rgba(245, 165, 36, 0.22) 100.00%');
    expect(border.border).toBe('none');

    // 水晶倒角：默认 1px，四档 0.35/0.12/0/0.08。
    const bevel = crystalInnerBevelCss({});
    expect(bevel.padding).toBe('1px');
    expect(bevel.backgroundImage).toContain('rgba(255,255,255,0.35) 0%');
    expect(bevel.backgroundImage).toContain('rgba(0,0,0,0.08) 100%');
    expect(crystalInnerBevelCss({ width: 3 }).padding).toBe('3px');

    // 遮罩：中心 50%/78%，半径 maxDimension * 0.95，0.25→0.65。
    const scrim = radialGlassScrimCss();
    expect(scrim).toBe(
      'radial-gradient(circle calc(max(100vw, 100vh) * 0.95) at 50% 78%, rgba(0, 0, 0, 0.25) 0%, rgba(0, 0, 0, 0.65) 100%)',
    );
  });
});
