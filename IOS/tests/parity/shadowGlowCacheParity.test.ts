/**
 * shadowGlowCacheParity.test.ts —— `me/trishiraj/shadowglow/ShadowGlow.kt` L151-185
 * 的 `cachedShadowGlow(...)`（批次 8 该文件唯一的 named 声明）。
 *
 * Kotlin 形参表里有 **16 个**参数，真正影响出图的是这五个量：
 *   · `empty || alpha == 0f` → 不画（`onDrawBehind { }`）；
 *   · `totalBlurRadius = (baseBlurRadius + breathing.value).coerceAtLeast(0f)`；
 *   · `parallax` 的 x/y 叠加到 `offsetX/offsetY`；
 *   · 模糊**不是**直接用半径，而是先 `blurRadiusToSigma(r)` 换成 σ（Kotlin 的
 *     `ShadowBlurEngine.blurRadiusToSigma`），Web 侧取 `2σ` 当 CSS blur 长度；
 *   · 光尾（trail）的模糊是 `trailBlurRadius × .577f`（**不是** 0.5，也不是 1）。
 *
 * 前三个决定「有没有阴影」，后两个决定「阴影长什么样」——任一处抄错都会让某张卡在
 * 某一档画质下的阴影变成 `none` 或糊成一片，所以逐条钉住。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { BLUR_RADIUS_TO_SIGMA, blurRadiusToSigma, cachedShadowGlow, shadowGlow } from '@core/glass/shadowGlow';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/me/trishiraj/shadowglow/ShadowGlow.kt'),
  'utf8',
);

describe('ShadowGlow.kt L151-185：cachedShadowGlow 的早退与参数叠加', () => {
  it('Kotlin 逐字：empty || alpha == 0f 时不画任何东西', () => {
    expect(KT).toContain('private fun Modifier.cachedShadowGlow(');
    expect(KT).toContain('    if (empty || alpha == 0f) return@drawWithCache onDrawBehind { }');
    // Kotlin 的 `alpha` 是形参（`ShadowGlow.kt` L41 的 `Color.Black.copy(alpha = 0.4f)` 是调用方默认值）
    expect(KT).toContain('    alpha: Float,');
    expect(KT).toContain('    empty: Boolean,');
    expect(cachedShadowGlow({ alpha: 0 })).toBe('none');
  });

  it('Kotlin 逐字：总模糊半径 = (base + breathing).coerceAtLeast(0f)', () => {
    expect(KT).toContain('        val totalBlurRadius = (baseBlurRadius + breathing.value).coerceAtLeast(0f)');
    expect(KT).toContain('            blurRadiusToSigma(totalBlurRadius))');
  });

  it('呼吸量是**加在半径上再夹 0**：负呼吸把模糊压到 0，而不是回落到基准值', () => {
    const plain = cachedShadowGlow({ blurRadiusPx: 8 });
    const mild = cachedShadowGlow({ blurRadiusPx: 8, breathingPx: -4 });
    const bottomed = cachedShadowGlow({ blurRadiusPx: 8, breathingPx: -100 });
    // 8 - 4 = 4 → 9.232 变成一半
    expect(mild).toContain('4.62px');
    expect(mild).not.toBe(plain);
    // 8 - 100 = -92 → coerceAtLeast(0) → blur 0（不是回落到 9.23）
    expect(bottomed).toContain('0px');
    expect(bottomed).not.toBe(plain);
    expect(blurRadiusToSigma(0)).toBe(0);
  });

  it('CSS blur 长度 = 2σ = 2 × 0.577 × r', () => {
    expect(BLUR_RADIUS_TO_SIGMA).toBe(0.577);
    expect(blurRadiusToSigma(10)).toBeCloseTo(5.77, 10);
    // r = 8 默认：σ = 4.616 → CSS blur 9.23px
    expect(blurRadiusToSigma(8) * 2).toBeCloseTo(9.232, 6);
    expect(cachedShadowGlow({ blurRadiusPx: 8 })).toContain('9.23px');
  });

  it('偏移默认 (0, 4)，parallax 直接相加', () => {
    expect(KT).toContain('    offsetX: Dp,');
    expect(KT).toContain('    offsetY: Dp,');
    expect(KT).toContain('    parallax: androidx.compose.runtime.State<Pair<Float, Float>>?,');
    expect(KT).toContain('        glow.draw(this, parallax?.value?.first ?: 0f, parallax?.value?.second ?: 0f,');

    // `Number(x.toFixed(2))` 之后 0 会变成 `0`，整数不补零
    expect(cachedShadowGlow({})).toContain('0px 4px');
    expect(cachedShadowGlow({ offsetXPx: 3, offsetYPx: 6, parallaxXPx: 2, parallaxYPx: -1 })).toContain(
      '5px 5px',
    );
  });

  it('光尾模糊是 trailBlurRadius × .577，不是 × 1', () => {
    expect(KT).toContain('        trailShape.createOutline(size, layoutDirection, this), strokeWidth, trailBlurRadius.toPx() * .577f,');
    // 同一系数：BLUR_RADIUS_TO_SIGMA
    expect(BLUR_RADIUS_TO_SIGMA).toBeCloseTo(0.577, 10);
  });

  it('光尾只在 trailEnabled && strokeWidth > 0 && trailAlpha > 0 时才建', () => {
    expect(KT).toContain('    val trail = if (trailEnabled && strokeWidth > 0f && trailAlpha > 0f) GlowTrailDrawCache(');
    expect(KT).toContain('        trailAlpha, trailLengthDegrees / 360f,');
  });

  it('alpha 进 color 而不是叠加到 blur：同半径不同 alpha 的模糊长度相同', () => {
    const a = cachedShadowGlow({ blurRadiusPx: 12, alpha: 0.2 });
    const b = cachedShadowGlow({ blurRadiusPx: 12, alpha: 0.8 });
    const blurOf = (css: string): string => css.split(' ')[2] ?? '';
    expect(blurOf(a)).toBe(blurOf(b));
    expect(a).not.toBe(b);
  });

  it('shadowGlow() 是 cachedShadowGlow 的薄封装（同一 CSS）', () => {
    expect(KT).toContain('/* ═══');
    const options = { blurRadiusPx: 10, offsetYPx: 2, alpha: 0.3 };
    expect(shadowGlow(options)).toBe(cachedShadowGlow(options));
  });
});
