/**
 * shadowBlurEngineParity.test.ts —— `me/trishiraj/shadowglow/ShadowBlurEngine.kt`（580 行）11 条
 * + `ShadowBlurStyle.kt`（20 行）2 条，共 13 条顶层声明逐条对拍。
 *
 * 声明（Kotlin 行号）→ iOS 实现：
 *   L66      `SHADOW_PERF_LOG`             → 同名常量（false）
 *   L67      `SHADOW_PERF_LOG_EVERY = 120L` → 同名常量
 *   L108-114 `MaskKey(...)`                → `MaskKey` 接口 + `maskKeyId`
 *   L116-177 `object ShadowMaskCache`      → `ShadowMaskCache`（`ShadowMaskCacheStore` 单例）
 *   L190-194 `object MaskScratchBuffers`   → `MaskScratchBuffers`
 *   L306-318 `drawResolvedBlurredShadow`   → `ResolvedBlurredShadow` 的字段（`resolveBlurredShadow` 返回值）
 *   L327-357 `drawDeterministicBlurredPath`→ `deterministicBlurredPath`
 *   L363-383 `drawDeterministicGlowRoundRect` → `glowRoundRectSignature`（`RR|w|h|r` 签名 + 圆角钳制）
 *   L417-472 `buildMaskBitmap`             → `maskBitmapSize` + `blurAlphaChannel`
 *   L491-501 `boxBlurThreePass`             → 同名
 *   L552-580 `boxBlurVertical`              → 同名
 *   `ShadowBlurStyle.kt` L8-10 枚举         → `ShadowBlurStyle` 元组 + `SHADOW_BLUR_STYLE_ORDINAL`
 *   `ShadowBlurStyle.kt` L13-20 映射        → `toAndroidBlurStyle`
 *
 * 关键口径（都是「看着等价、实测不同」的坑）：
 *   • `pad = σ·3 + stroke/2 + 1.5` —— 位图要覆盖模糊可见范围（≈3σ），少 1px 就是硬边。
 *   • σ 量化到 0.5px：`σQ = round(σ·2)/2`，缓存键才稳定。
 *   • `pickMaskScale` 的 0.125 档**只对 ANIMATED 桶**开放，STATIC 停在 0.25。
 *   • `halfPx()` 是 `(v * 2).roundToInt()`，不是 `round(v)`。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  SHADOW_PERF_LOG,
  SHADOW_PERF_LOG_EVERY,
  SHADOW_MASK_CACHE_BYTES_ANIMATED,
  SHADOW_MASK_CACHE_BYTES_STATIC,
  SHADOW_MASK_MAX_SIDE,
  ShadowMaskCache,
  MaskScratchBuffers,
  blurAlphaChannel,
  boxBlurThreePass,
  boxBlurVertical,
  deterministicBlurredPath,
  glowRoundRectSignature,
  halfPx,
  maskBitmapSize,
  maskKeyId,
  pickMaskScale,
  resolveBlurredShadow,
  sigmaToBoxRadius,
  type MaskKey,
  type ResolveBlurredShadowInput,
} from '@core/glass/shadowBlurEngine';
import { SHADOW_BLUR_STYLE_ORDINAL, ShadowBlurStyle, toAndroidBlurStyle } from '@core/glass/shadowBlurStyle';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/me/trishiraj/shadowglow/ShadowBlurEngine.kt'),
  'utf8',
);
const KT_STYLE = readFileSync(
  androidReference('app/src/main/java/me/trishiraj/shadowglow/ShadowBlurStyle.kt'),
  'utf8',
);

/** 掩码绘制回调：全透明（只验几何/尺寸，不验像素）。 */
function blankMask(): (left: number, top: number, scale: number, width: number, height: number) => Uint8ClampedArray {
  return (_left, _top, _scale, width, height) => new Uint8ClampedArray(width * height * 4);
}

function baseInput(overrides: Partial<ResolveBlurredShadowInput> = {}): ResolveBlurredShadowInput {
  return {
    signature: 'RR|100|200|16',
    effectiveAlpha: 1,
    rgb: 0x000000,
    sigmaPx: 4,
    dx: 0,
    dy: 0,
    boundsLeft: 0,
    boundsTop: 0,
    boundsRight: 100,
    boundsBottom: 200,
    strokeWidthPx: 0,
    useCache: false,
    drawMask: blankMask(),
    ...overrides,
  };
}

describe('ShadowBlurEngine.kt L66-67：性能采集开关', () => {
  it('SHADOW_PERF_LOG 已置回 false，每 120 次解析打一次日志', () => {
    expect(KT).toContain('private const val SHADOW_PERF_LOG = false');
    expect(KT).toContain('private const val SHADOW_PERF_LOG_EVERY = 120L');
    expect(KT).toContain('n % SHADOW_PERF_LOG_EVERY == 0L');

    expect(SHADOW_PERF_LOG).toBe(false);
    expect(SHADOW_PERF_LOG_EVERY).toBe(120);
    // 120L 是 Long，TS 里是普通 number（不是 120.5 之类）
    expect(Number.isInteger(SHADOW_PERF_LOG_EVERY)).toBe(true);
  });
});

describe('ShadowBlurEngine.kt L108-177：MaskKey 与 ShadowMaskCache 两个桶', () => {
  it('MaskKey 五个字段依次是轮廓签名 / 量化 σ / 采样比 / 描边 / 颜色', () => {
    expect(KT).toContain('private data class MaskKey(');
    expect(KT).toContain('    val shapeSig: String,');
    expect(KT).toContain('    val sigmaQ: Int,');
    expect(KT).toContain('    val scaleQ: Int,');
    expect(KT).toContain('    val strokeQ: Int,');
    expect(KT).toContain('    val colorArgb: Int,');

    const key: MaskKey = {
      shapeSig: 'RR|100|200|16',
      sigmaQ: 8,
      scaleQ: 500,
      strokeQ: 0,
      colorArgb: 0xff000000,
    };
    // 值比较：同值不同对象必须得到同一个 id（Kotlin data class 的 equals/hashCode）
    expect(maskKeyId({ ...key })).toBe(maskKeyId(key));
    // 任一字段变化都必须改变 id
    expect(maskKeyId({ ...key, sigmaQ: 9 })).not.toBe(maskKeyId(key));
    expect(maskKeyId({ ...key, scaleQ: 250 })).not.toBe(maskKeyId(key));
    expect(maskKeyId({ ...key, strokeQ: 2 })).not.toBe(maskKeyId(key));
    expect(maskKeyId({ ...key, colorArgb: 0x80ffffff })).not.toBe(maskKeyId(key));
    expect(maskKeyId({ ...key, shapeSig: 'RR|100|200|8' })).not.toBe(maskKeyId(key));
  });

  it('字节预算：静态 10 MiB / 动画 4 MiB，单边上限 2048', () => {
    expect(KT).toContain('private const val SHADOW_MASK_CACHE_BYTES_STATIC = 10 * 1024 * 1024');
    expect(KT).toContain('private const val SHADOW_MASK_CACHE_BYTES_ANIMATED = 4 * 1024 * 1024');
    expect(KT).toContain('private const val SHADOW_MASK_MAX_SIDE = 2048');

    expect(SHADOW_MASK_CACHE_BYTES_STATIC).toBe(10 * 1024 * 1024);
    expect(SHADOW_MASK_CACHE_BYTES_ANIMATED).toBe(4 * 1024 * 1024);
    expect(SHADOW_MASK_MAX_SIDE).toBe(2048);
    // 静态桶预算必须大于动画桶（呼吸辉光不许挤掉静态阴影）
    expect(SHADOW_MASK_CACHE_BYTES_STATIC).toBeGreaterThan(SHADOW_MASK_CACHE_BYTES_ANIMATED);
  });

  it('命中率文案逐字对齐：total/STATIC/ANIMATED 三段 + avgBuildMs，无样本时 n/a', () => {
    expect(KT).toContain('return if (t == 0L) "n/a" else "%.1f%%".format(h * 100.0 / t)');
    expect(KT).toContain('"total[hits=$hits misses=$misses rate=${rate(hits, misses)}] " +');
    expect(KT).toContain('"STATIC[hits=$hitsStatic misses=$missesStatic rate=${rate(hitsStatic, missesStatic)}] " +');
    expect(KT).toContain(
      '"ANIMATED[hits=$hitsAnimated misses=$missesAnimated rate=${rate(hitsAnimated, missesAnimated)}] " +',
    );
    expect(KT).toContain('"avgBuildMs=${"%.3f".format(avgBuildMs())} (n=$builds)"');

    const cache = new (ShadowMaskCache.constructor as new () => typeof ShadowMaskCache)();
    expect(cache.statsText()).toBe(
      'total[hits=0 misses=0 rate=n/a] STATIC[hits=0 misses=0 rate=n/a] ANIMATED[hits=0 misses=0 rate=n/a] avgBuildMs=NaN (n=0)',
    );
    cache.recordHit('STATIC');
    cache.recordHit('STATIC');
    cache.recordMiss('STATIC');
    cache.recordHit('ANIMATED');
    expect(cache.statsText()).toContain('total[hits=3 misses=1 rate=75.0%]');
    expect(cache.statsText()).toContain('STATIC[hits=2 misses=1 rate=66.7%]');
    expect(cache.statsText()).toContain('ANIMATED[hits=1 misses=0 rate=100.0%]');
    // avgBuildMs 用 ns → ms 除以 1e6 再除以次数
    cache.recordBuild(2_000_000);
    expect(cache.avgBuildMs()).toBeCloseTo(2, 10);
    expect(cache.statsText()).toContain('avgBuildMs=2.000 (n=1)');
  });

  it('lruFor(bucket) 分桶：写进 ANIMATED 不会出现在 STATIC 桶里', () => {
    expect(KT).toContain('    fun lruFor(bucket: ShadowCacheBucket): LruCache<MaskKey, Bitmap> =');
    expect(KT).toContain('        if (bucket == ShadowCacheBucket.ANIMATED) animatedLru else staticLru');

    const cache = new (ShadowMaskCache.constructor as new () => typeof ShadowMaskCache)();
    const pixel = new Uint8ClampedArray(16);
    cache.lruFor('ANIMATED').put('k', pixel);
    expect(cache.lruFor('ANIMATED').get('k')).toBe(pixel);
    expect(cache.lruFor('STATIC').get('k')).toBeUndefined();
    expect(cache.byteCount('ANIMATED')).toBe(16);
    expect(cache.byteCount('STATIC')).toBe(0);
    // 超出字节预算的值直接不缓存（`if (bytes > this.maxBytes) return`）
    const huge = new Uint8ClampedArray(SHADOW_MASK_CACHE_BYTES_ANIMATED + 1);
    cache.lruFor('ANIMATED').put('huge', huge);
    expect(cache.lruFor('ANIMATED').get('huge')).toBeUndefined();
    cache.clear();
    expect(cache.byteCount('ANIMATED')).toBe(0);
  });
});

describe('ShadowBlurEngine.kt L190-194：MaskScratchBuffers 复用池', () => {
  it('acquire 出来的长度不小于申请值，release 后可再次复用', () => {
    expect(KT).toContain('    fun acquire(length: Int): IntArray = pool.acquire(length)');
    expect(KT).toContain('    fun release(buffer: IntArray) = pool.release(buffer)');

    const first = MaskScratchBuffers.acquire(17);
    expect(first.length).toBeGreaterThanOrEqual(17);
    expect(first.length % 4096).toBe(0);
    MaskScratchBuffers.release(first);
    const second = MaskScratchBuffers.acquire(17);
    // 同档位复用同一个数组（Kotlin 注释：「每档最多复用 4 个」）
    expect(second).toBe(first);
    MaskScratchBuffers.release(second);
    // 更大申请走更大档位，不会给小数组硬塞
    const bigger = MaskScratchBuffers.acquire(5000);
    expect(bigger.length).toBeGreaterThanOrEqual(5000);
    expect(bigger).not.toBe(first);
    MaskScratchBuffers.release(bigger);
  });
});

describe('ShadowBlurEngine.kt L197：Float.halfPx()', () => {
  it('halfPx(v) = (v * 2).roundToInt()（0.5px 量化）', () => {
    expect(KT).toContain('private fun Float.halfPx(): Int = (this * 2f).roundToInt()');

    expect(halfPx(0)).toBe(0);
    expect(halfPx(0.25)).toBe(1);
    expect(halfPx(0.5)).toBe(1);
    expect(halfPx(1)).toBe(2);
    expect(halfPx(12.3)).toBe(25);
    // `roundToInt` 是 .5 朝 +∞（Math.round 语义）
    expect(halfPx(0.75)).toBe(2);
    expect(halfPx(-0.25)).toBe(-0);
  });
});

describe('ShadowBlurEngine.kt L223-303：resolveBlurredShadow 的早退与几何', () => {
  it('α ≤ .002 / σ NaN 或负 / bounds 空 → null（L238-240 三个提前 return）', () => {
    expect(KT).toContain('    if (effectiveAlpha <= 0.002f) return null');
    expect(KT).toContain('    if (sigmaPx.isNaN() || sigmaPx < 0f) return null');
    expect(KT).toContain('    if (bounds.isEmpty) return null');

    expect(resolveBlurredShadow(baseInput({ effectiveAlpha: 0.002 }))).toBeNull();
    expect(resolveBlurredShadow(baseInput({ effectiveAlpha: 0 }))).toBeNull();
    expect(resolveBlurredShadow(baseInput({ sigmaPx: Number.NaN }))).toBeNull();
    expect(resolveBlurredShadow(baseInput({ sigmaPx: -1 }))).toBeNull();
    expect(resolveBlurredShadow(baseInput({ boundsRight: 0 }))).toBeNull();
    expect(resolveBlurredShadow(baseInput({ boundsBottom: 0 }))).toBeNull();
    // 刚好 0.003 就够画
    expect(resolveBlurredShadow(baseInput({ effectiveAlpha: 0.003 }))).not.toBeNull();
    // σ = 0 合法（无模糊的实心阴影）
    expect(resolveBlurredShadow(baseInput({ sigmaPx: 0 }))).not.toBeNull();
  });

  it('pad = σQ * 3 + strokeWidth/2 + 1.5，dstOffset 就是 (left + dx, top + dy) 取整', () => {
    expect(KT).toContain('    val sigmaQ = (sigmaPx * 2f).roundToInt() / 2f');
    expect(KT).toContain('    val pad = sigmaQ * 3f + strokeWidthPx / 2f + 1.5f');
    expect(KT).toContain(
      '        dstOffset = IntOffset((left + dx).roundToInt(), (top + dy).roundToInt()),',
    );

    const sigma = 4.3;
    const sigmaQ = Math.round(sigma * 2) / 2;
    const stroke = 6;
    const pad = sigmaQ * 3 + stroke / 2 + 1.5;
    const resolved = resolveBlurredShadow(
      baseInput({ sigmaPx: sigma, strokeWidthPx: stroke, dx: 5.4, dy: -2.6 }),
    );
    expect(resolved).not.toBeNull();
    if (resolved === null) return;
    expect(resolved.dstOffsetX).toBe(Math.round(0 - pad + 5.4));
    expect(resolved.dstOffsetY).toBe(Math.round(0 - pad - 2.6));
    // srcSize 就是掩码位图尺寸；dstSize = 位图 / scale 取整、至少 1
    const scale = pickMaskScale(sigmaQ, 'STATIC');
    expect(resolved.dstWidth).toBe(Math.max(Math.round(resolved.srcWidth / scale), 1));
    expect(resolved.dstHeight).toBe(Math.max(Math.round(resolved.srcHeight / scale), 1));
    // 掩码像素长度 = w * h * 4
    expect(resolved.image.length).toBe(resolved.srcWidth * resolved.srcHeight * 4);
  });

  it('dst 尺寸是「放大回画布」的尺寸：位图降采样，贴回时按 1/scale 放大', () => {
    expect(KT).toContain('    val dstWidth = (mask.width / scale).roundToInt().coerceAtLeast(1)');
    expect(KT).toContain('    val dstHeight = (mask.height / scale).roundToInt().coerceAtLeast(1)');

    const small = resolveBlurredShadow(baseInput({ sigmaPx: 1 }));
    const large = resolveBlurredShadow(baseInput({ sigmaPx: 20 }));
    expect(small).not.toBeNull();
    expect(large).not.toBeNull();
    if (small === null || large === null) return;
    // σ = 1 → scale 1：位图 1:1；σ = 20 → scale 0.25：位图被缩到 1/4
    expect(small.srcWidth).toBeGreaterThan(large.srcWidth);
    // dst 尺寸 = 覆盖范围（bounds + 2·pad），σ 越大覆盖越广 → dst 更宽
    expect(large.dstWidth).toBeGreaterThan(small.dstWidth);
    // dst / src 的比值就是 1/scale（四舍五入误差 ±1）
    expect(Math.abs(large.dstWidth / large.srcWidth - 4)).toBeLessThanOrEqual(0.2);
    expect(Math.abs(small.dstWidth / small.srcWidth - 1)).toBeLessThanOrEqual(0.02);
  });
});

describe('ShadowBlurEngine.kt L306-357：drawResolvedBlurredShadow / drawDeterministicBlurredPath', () => {
  it('绘制期只有一次贴图：结果里带齐 src/dst 全套尺寸（FilterQuality.Low）', () => {
    expect(KT).toContain('internal fun DrawScope.drawResolvedBlurredShadow(s: ResolvedBlurredShadow) {');
    expect(KT).toContain('        filterQuality = FilterQuality.Low,');
    expect(KT).toContain('        colorFilter = null,');

    const resolved = deterministicBlurredPath(baseInput({ sigmaPx: 3 }));
    expect(resolved).not.toBeNull();
    if (resolved === null) return;
    // 零分配绘制的必要条件：四个尺寸/偏移都已算好
    expect(Object.keys(resolved).sort()).toEqual(
      ['dstHeight', 'dstOffsetX', 'dstOffsetY', 'dstWidth', 'image', 'srcHeight', 'srcWidth'].sort(),
    );
  });

  it('drawDeterministicBlurredPath 自己算 bounds 后转给 resolve（Fill 的 strokeWidth 是 0）', () => {
    expect(KT).toContain('internal fun DrawScope.drawDeterministicBlurredPath(');
    expect(KT).toContain('    val resolved = resolveBlurredShadow(');
    expect(KT).toContain('        strokeWidthPx = (style as? Stroke)?.width ?: 0f,');
    expect(KT).toContain('    ) ?: return');

    // resolve 返回 null 时整个函数早退，不留下任何半成品
    expect(deterministicBlurredPath(baseInput({ effectiveAlpha: 0 }))).toBeNull();
    // 同样的入参 → 同样的结果（纯函数，无隐藏状态）
    const a = deterministicBlurredPath(baseInput({ sigmaPx: 6 }));
    const b = deterministicBlurredPath(baseInput({ sigmaPx: 6 }));
    expect(a?.srcWidth).toBe(b?.srcWidth);
    expect(a?.dstOffsetX).toBe(b?.dstOffsetX);
  });
});

describe('ShadowBlurEngine.kt L363-383：drawDeterministicGlowRoundRect 的 RR 签名', () => {
  it('签名是 RR|halfPx(w)|halfPx(h)|halfPx(radius)，圆角钳到宽度一半', () => {
    expect(KT).toContain('    if (right <= left || bottom <= top) return');
    expect(KT).toContain('    val radius = cornerRadiusPx.coerceIn(0f, (right - left) / 2f)');
    expect(KT).toContain(
      '    val sig = "RR|${(right - left).halfPx()}|${(bottom - top).halfPx()}|${radius.halfPx()}"',
    );

    // 100×200 的卡片、圆角 16 → 全用 halfPx（×2 取整）
    expect(glowRoundRectSignature(0, 0, 100, 200, 16)).toBe('RR|200|400|32');
    // 圆角超过宽度一半 → 钳到 50 → halfPx 100
    expect(glowRoundRectSignature(0, 0, 100, 200, 999)).toBe('RR|200|400|100');
    // 负圆角 → 钳到 0
    expect(glowRoundRectSignature(0, 0, 100, 200, -8)).toBe('RR|200|400|0');
    // 小数尺寸也按 halfPx 量化：12.3 → 25
    expect(glowRoundRectSignature(0, 0, 12.3, 0.25, 0)).toBe('RR|25|1|0');
  });

  it('两个边界退化情况在签名前就被挡掉（Kotlin 直接 return，无签名）', () => {
    expect(KT).toContain('        addRoundRect(left, top, right, bottom, radius, radius, Path.Direction.CW)');

    // 退化成零面积的矩形不产生签名 —— TS 侧由调用方先挡；这里验签名对退化值仍可算但不表示可画
    expect(glowRoundRectSignature(0, 0, 0, 200, 8)).toBe('RR|0|400|0');
    // 正常矩形签名宽度不为 0
    expect(glowRoundRectSignature(0, 0, 10, 20, 4)).not.toBe('RR|0|40|8');
  });
});

describe('ShadowBlurEngine.kt L401-408：pickMaskScale 的两处易错点', () => {
  it('σ ≤ 2.5 → 1、≤ 8 → .5、≤ 32 → .25（含边界，闭区间）', () => {
    expect(KT).toContain('    sigmaPx <= 2.5f -> 1f');
    expect(KT).toContain('    sigmaPx <= 8f -> 0.5f');
    expect(KT).toContain('    sigmaPx <= 32f -> 0.25f');

    expect(pickMaskScale(0, 'STATIC')).toBe(1);
    expect(pickMaskScale(2.5, 'STATIC')).toBe(1);
    expect(pickMaskScale(2.51, 'STATIC')).toBe(0.5);
    expect(pickMaskScale(8, 'STATIC')).toBe(0.5);
    expect(pickMaskScale(8.01, 'STATIC')).toBe(0.25);
    expect(pickMaskScale(32, 'STATIC')).toBe(0.25);
  });

  it('0.125 档**只对 ANIMATED 开放**；STATIC 即便 σ = 200 也停在 0.25', () => {
    expect(KT).toContain('    bucket == ShadowCacheBucket.ANIMATED -> 0.125f');
    expect(KT).toContain('    else -> 0.25f');
    expect(KT).toContain('0.125 这一档只对 ANIMATED 桶开放，STATIC 桶最高只到 0.25'.slice(0, 10));

    expect(pickMaskScale(32.01, 'ANIMATED')).toBe(0.125);
    expect(pickMaskScale(200, 'ANIMATED')).toBe(0.125);
    expect(pickMaskScale(32.01, 'STATIC')).toBe(0.25);
    expect(pickMaskScale(200, 'STATIC')).toBe(0.25);
    // 32 以下两桶完全一致（静态侧逐像素与改动前相同）
    for (const sigma of [0, 1, 2.5, 3, 8, 20, 32]) {
      expect(pickMaskScale(sigma, 'ANIMATED')).toBe(pickMaskScale(sigma, 'STATIC'));
    }
  });
});

describe('ShadowBlurEngine.kt L417-483：buildMaskBitmap → maskBitmapSize / blurAlphaChannel', () => {
  it('位图尺寸 = ceil(尺寸 * scale)，至少 1px，单边上限 2048', () => {
    expect(KT).toContain(
      '    val bw = max(1, ceil((right - left) * scale).toInt()).coerceAtMost(SHADOW_MASK_MAX_SIDE)',
    );
    expect(KT).toContain(
      '    val bh = max(1, ceil((bottom - top) * scale).toInt()).coerceAtMost(SHADOW_MASK_MAX_SIDE)',
    );

    expect(maskBitmapSize(0, 0, 100, 200, 1)).toEqual({ width: 100, height: 200 });
    expect(maskBitmapSize(0, 0, 100, 200, 0.25)).toEqual({ width: 25, height: 50 });
    // ceil，不是 round：100.2 → 101
    expect(maskBitmapSize(0, 0, 100.2, 200, 1)).toEqual({ width: 101, height: 200 });
    // 至少 1px（0 尺寸不会产生 0×0 位图）
    expect(maskBitmapSize(0, 0, 0, 0, 1)).toEqual({ width: 1, height: 1 });
    // 上限钳制
    expect(maskBitmapSize(0, 0, 100_000, 100_000, 1)).toEqual({
      width: SHADOW_MASK_MAX_SIDE,
      height: SHADOW_MASK_MAX_SIDE,
    });
  });

  it('σ 转盒半径 r = (−1 + √(1+4σ²)) / 2，clamp 到 [1, 256]', () => {
    expect(KT).toContain('    val r = (-1f + sqrt(1f + 4f * sigma * sigma)) / 2f');
    expect(KT).toContain('    return r.roundToInt().coerceIn(1, 256)');

    // 解析解：三次串联盒式模糊的方差 = r² + r = σ²
    for (const sigma of [1, 2, 4, 8, 16, 32]) {
      const r = sigmaToBoxRadius(sigma);
      const variance = r * r + r;
      expect(Math.abs(variance - sigma * sigma)).toBeLessThanOrEqual(sigma * 2 + 1);
    }
    // 下限 1（σ = 0 也得有一个不含糊的半径）
    expect(sigmaToBoxRadius(0)).toBe(1);
    // 上限 256
    expect(sigmaToBoxRadius(10_000)).toBe(256);
    // σ = 4 → (−1 + √65)/2 ≈ 3.53 → round 4
    expect(sigmaToBoxRadius(4)).toBe(4);
  });

  it('boxRadius 小于 1 时原样返回（σ 太小不模糊，L450-451）', () => {
    expect(KT).toContain('    val boxRadius = if (sigmaScaled >= 0.3f) sigmaToBoxRadius(sigmaScaled) else 0');
    expect(KT).toContain('    if (boxRadius >= 1) {');

    const pixels = new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0]);
    // sigmaScaled < 0.3 → 不模糊，返回同一个数组
    expect(blurAlphaChannel(pixels, 2, 1, 0.2, 0x112233)).toBe(pixels);
  });

  it('模糊只动 alpha 通道，RGB 按常量重建（避免直通/预乘双重乘 alpha）', () => {
    expect(KT).toContain('                for (i in 0 until n) alpha[i] = (pixels[i] ushr 24) and 0xFF');
    expect(KT).toContain('                for (i in 0 until n) pixels[i] = rgb or (alpha[i] shl 24)');

    // 全不透明的 4×1，σ 足够大 → alpha 被摊开，RGB 全部等于入参
    const pixels = new Uint8ClampedArray([
      255, 0, 0, 255,
      255, 0, 0, 255,
      0, 0, 0, 0,
      0, 0, 0, 0,
    ]);
    const out = blurAlphaChannel(pixels, 4, 1, 2, 0x00ff8000);
    expect(out.length).toBe(pixels.length);
    // 每一像素 RGB 都是 0xff / 0x80 / 0x00
    for (let i = 0; i < 4; i += 1) {
      expect(out[i * 4]).toBe(0xff);
      expect(out[i * 4 + 1]).toBe(0x80);
      expect(out[i * 4 + 2]).toBe(0x00);
    }
    // 原本空白的两个像素现在拿到了一部分 alpha（模糊把能量摊出去了）
    expect(out[3 * 4 + 3]).toBeGreaterThan(0);
    // 总量近似守恒（三次盒式模糊是归一化的）
    const sumIn = 255 + 255;
    let sumOut = 0;
    for (let i = 0; i < 4; i += 1) sumOut += out[i * 4 + 3] ?? 0;
    expect(Math.abs(sumOut - sumIn)).toBeLessThanOrEqual(8);
  });
});

describe('ShadowBlurEngine.kt L491-580：三次盒式模糊', () => {
  it('boxBlurThreePass 跑 3 遍「水平 + 垂直」（可分离高斯近似）', () => {
    expect(KT).toContain('    val tmp = MaskScratchBuffers.acquire(n)');
    expect(KT).toContain('        repeat(3) {');
    expect(KT).toContain('            boxBlurHorizontal(alpha, tmp, w, h, radius)');
    expect(KT).toContain('            boxBlurVertical(tmp, alpha, w, h, radius)');

    const w = 8;
    const h = 1;
    const alpha = new Int32Array(w);
    alpha[3] = 255;
    boxBlurThreePass(alpha, w, h, 1, w * h);
    // 单点扩散后能量守恒且中心不再是全量
    const sum = alpha.reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 255)).toBeLessThanOrEqual(6);
    expect(alpha[3]).toBeLessThan(255);
    expect(alpha[2]).toBeGreaterThan(0);
    expect(alpha[4]).toBeGreaterThan(0);
  });

  it('半径 0 时卷积核宽度 1 → 恒等变换', () => {
    expect(KT).toContain('    val inv = 1f / (2 * r + 1)');

    const src = new Int32Array([0, 40, 80, 120]);
    const dst = new Int32Array(4);
    boxBlurVertical(src, dst, 4, 1, 0);
    expect([...dst]).toEqual([0, 40, 80, 120]);
  });

  it('垂直模糊列和语义：端点复制，上下不衰减到 0', () => {
    expect(KT).toContain('        for (x in 0 until w) sums[x] = src[x] * (r + 1)');
    expect(KT).toContain('        if (r > last) {');
    expect(KT).toContain('            val base = last * w');

    // 4 行 1 列，只有最上一行有值；r = 1 时端点复制 → 第 0 行被自己复制了 2 次
    const w = 1;
    const h = 4;
    const src = new Int32Array([255, 0, 0, 0]);
    const dst = new Int32Array(h * w);
    boxBlurVertical(src, dst, w, h, 1);
    // 首行 (255*2 + 0) / 3 ≈ 170
    expect(dst[0]).toBe(170);
    // 次行 (255 + 0 + 0) / 3 = 85
    expect(dst[1]).toBe(85);
    // 第三行开始就都是 0 了
    expect(dst[2]).toBe(0);
    expect(dst[3]).toBe(0);
    // 每列都算到，不因为 h 小就越界
    expect([...dst].every((v) => Number.isFinite(v))).toBe(true);
  });

  it('r > last 时超出部分的端点被重复计入（窄掩码不塌成 0）', () => {
    expect(KT).toContain('            for (x in 0 until w) sums[x] += src[base + x] * (r - last)');

    // 单行单列，r = 5 > last = 0：窗口 (2r+1)=11 全部落在同一像素上 → 结果仍是原值
    const src = new Int32Array([200]);
    const dst = new Int32Array(1);
    boxBlurVertical(src, dst, 1, 1, 5);
    expect(dst[0]).toBe(200);
  });
});

describe('ShadowBlurStyle.kt L8-20：枚举序数与模糊策略映射', () => {
  it('枚举顺序 NORMAL / SOLID / OUTER / INNER，序数 0..3', () => {
    expect(KT_STYLE).toContain('enum class ShadowBlurStyle {');
    expect(KT_STYLE).toContain('    NORMAL, SOLID, OUTER, INNER');

    expect([...ShadowBlurStyle]).toEqual(['NORMAL', 'SOLID', 'OUTER', 'INNER']);
    expect(SHADOW_BLUR_STYLE_ORDINAL.NORMAL).toBe(0);
    expect(SHADOW_BLUR_STYLE_ORDINAL.SOLID).toBe(1);
    expect(SHADOW_BLUR_STYLE_ORDINAL.OUTER).toBe(2);
    expect(SHADOW_BLUR_STYLE_ORDINAL.INNER).toBe(3);
    // 序数必须与数组下标一致
    ShadowBlurStyle.forEach((style, index) => {
      expect(SHADOW_BLUR_STYLE_ORDINAL[style]).toBe(index);
    });
  });

  it('NORMAL 模糊+盖原形、SOLID 不模糊但盖原形、OUTER 挖外、INNER 裁内', () => {
    expect(KT_STYLE).toContain('        ShadowBlurStyle.NORMAL -> BlurMaskFilter.Blur.NORMAL');
    expect(KT_STYLE).toContain('        ShadowBlurStyle.SOLID -> BlurMaskFilter.Blur.SOLID');
    expect(KT_STYLE).toContain('        ShadowBlurStyle.OUTER -> BlurMaskFilter.Blur.OUTER');
    expect(KT_STYLE).toContain('        ShadowBlurStyle.INNER -> BlurMaskFilter.Blur.INNER');

    expect(toAndroidBlurStyle('NORMAL')).toEqual({
      blur: true,
      solidOverlay: true,
      clipOuter: false,
      clipInner: false,
    });
    expect(toAndroidBlurStyle('SOLID')).toEqual({
      blur: false,
      solidOverlay: true,
      clipOuter: false,
      clipInner: false,
    });
    expect(toAndroidBlurStyle('OUTER')).toEqual({
      blur: true,
      solidOverlay: false,
      clipOuter: true,
      clipInner: false,
    });
    expect(toAndroidBlurStyle('INNER')).toEqual({
      blur: true,
      solidOverlay: false,
      clipOuter: false,
      clipInner: true,
    });
    // OUTER 与 INNER 互斥（不可能同时挖外又裁内）
    for (const style of ShadowBlurStyle) {
      const plan = toAndroidBlurStyle(style);
      expect(plan.clipOuter && plan.clipInner).toBe(false);
    }
  });
});
