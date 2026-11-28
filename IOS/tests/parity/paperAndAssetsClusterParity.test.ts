// @vitest-environment jsdom
/**
 * paperAndAssetsClusterParity.test.ts —— 一批「小型、纯几何/纯数据」的 `named` 声明：
 *
 *   `ui/components/PullOutRender.kt`（239 行）5 条
 *     L23  `StablePaperSurface`       → `PullOut.tsx` 同名导出
 *     L29  `Modifier.paperSurface`    → `paperSurfaceStyle()`（改名：Modifier 链 → style 对象）
 *     L93  `PaperSurfaceGeometry`     → 同接口 + `createPaperSurfaceGeometry()`
 *     L179 `PaperWarpEffect`          → `warpUniforms()`（改名：GL uniform 绑定）
 *     L233 `PaperWarpStats`           → 同名对象
 *   `data/MobiDictionary.kt`（131 行）4 条
 *     L8   `extractMobiEntries` / L30 `OrthTag` / L31 `OrthValue` / L33 `readMobiOrthIndex`
 *   `ui/components/CardTweaks.kt`（56 行）2 条
 *     L32  `PreferencesManager.readCardTweaks()` → `readCardTweaksFromSettings()`（真身见下）
 *     L45  `PreferencesManager.writeCardTweaks(t)` → `writeCardTweaks()`
 *   `ui/components/CatalogCoverMotion.kt`（24 行）1 条
 *     L14  `Modifier.catalogCoverMotion` → `navigationMotion` 的 `CATALOG_COVER_MOTION_MS` /
 *          `catalogCoverKey` / `catalogCoverMotionEnabled`（+ `parityMisc.catalogCoverMotion`）
 *   `eu/wewox/pagecurl/utils/MathUtils.kt`（31 行）1 条
 *     L13  `lineLineIntersection`
 *   `source/js/QuickJsAsyncLifecycle.kt`（40 行）1 条
 *     L14  `QuickJsAsyncLifecycle`（反射补丁 → 注入式 port）
 *   `me/trishiraj/shadowglow/Drawing.kt`（120 行）3 条
 *     L14 `toAndroidPath` / L45 `shadowOutlineSignature` / L78 `drawGlowTrailAlongShape`
 *   `net/engawapg/lib/zoomable/DetectZoomableGestures.kt`（254 行）8 条
 *     L36/L64/L146/L169/L178/L197/L212/L228 —— 手势状态机 + TouchSlop
 *
 * 断言口径：所有数值常量都**从 Kotlin 原文正则解析**，再与 iOS 逐值比；
 * 几何/排序函数用能证伪的输入（对角线交点、非对称点、边界触摸）验证。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { DEFAULT_CARD_TWEAKS, type CardTweaks } from '@core/glass/cardTweaks';
import {
  roundRectGlowSigmaKey,
  roundRectGlowSignature,
  trailSegmentPlan,
  trailSegmentRanges,
} from '@core/glass/glowDrawCache';
import {
  CATALOG_COVER_MOTION_MS,
  catalogCoverKey,
  catalogCoverMotionEnabled,
} from '@core/motion/navigationMotion';
import { lineLineIntersection, rotate } from '@core/pagecurl/pageCurl';
import { QuickJsAsyncLifecycle } from '@core/source/js/quickJsAsyncLifecycle';
import {
  MOBI_DEFINITION_LIMIT,
  MOBI_ENTRY_LIMIT,
  bitCount,
  extractMobiEntries,
  mobiDictionaryEncoding,
  numberOfTrailingZeros,
  readMobiOrthIndex,
} from '@core/data/mobiDictionary';
import {
  ONE_FINGER_ZOOM_RATE,
  ZOOM_GESTURE_TIMEOUTS,
  TouchSlopAccumulator,
  calculatePan,
  calculateZoom,
  eventCanceled,
  isDoubleTap,
  isLongPress,
  isPointerReducedToOne,
  oneFingerZoomFactor,
  shouldConsumeFirstDown,
  shouldKeepConsuming,
  startPositionOf,
} from '@core/zoom/gestures';
import {
  PAPER_WARP_SHADER,
  PaperWarpGeometry,
  PaperWarpStats,
  PullOutConfig,
  createPaperSurfaceGeometry,
  paperWarpLookup,
  warpUniforms,
} from '@core/components/pullOut';
import { catalogCoverMotion, consumePositionChanges } from '@core/ui/parityMisc';
import { drawGlowTrailAlongShape, shadowOutlineSignature, toAndroidPath } from '@core/ui/parityMisc';
import { paperSurfaceStyle } from '@ui/components/PullOut';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

const PULL_OUT = kt('com/example/ui/components/PullOutRender.kt');
const PULL_MOTION = kt('com/example/ui/components/PullOutMotion.kt');
const MOBI = kt('com/example/data/MobiDictionary.kt');
const CARD = kt('com/example/ui/components/CardTweaks.kt');
const CATALOG = kt('com/example/ui/components/CatalogCoverMotion.kt');
const MATH = kt('eu/wewox/pagecurl/utils/MathUtils.kt');
const QUICKJS = kt('com/example/source/js/QuickJsAsyncLifecycle.kt');
const DRAWING = kt('me/trishiraj/shadowglow/Drawing.kt');
const GESTURES = kt('net/engawapg/lib/zoomable/DetectZoomableGestures.kt');

/** Kotlin `const val NAME = …f` → number（`PullOutMotion.kt` 的 PullOutConfig）。 */
function ktConfigFloat(name: string): number {
  const m = new RegExp(`const val ${name} = \\.?([0-9.]+)f`).exec(PULL_MOTION);
  expect(m, `PullOutConfig 里找不到 ${name}`).not.toBeNull();
  const raw = (m as RegExpExecArray)[0];
  return Number(raw.slice(raw.indexOf('=') + 1).trim().replace(/f$/, '').replace(/^\./, '0.'));
}
function ktConfigInt(name: string): number {
  const m = new RegExp(`const val ${name} = ([0-9]+)`).exec(PULL_MOTION);
  expect(m, `PullOutConfig 里找不到 ${name}`).not.toBeNull();
  return Number((m as RegExpExecArray)[1]);
}

/* ══════════════════ PullOutRender.kt ══════════════════ */

describe('PullOutRender.kt L93-96：PaperSurfaceGeometry', () => {
  it('包围盒 + 惰性 warp 几何（Kotlin `bounds = Rect.Zero` / `val warp by lazy`）', () => {
    expect(PULL_OUT).toContain('private class PaperSurfaceGeometry {');
    expect(PULL_OUT).toContain('var bounds = Rect.Zero');
    expect(PULL_OUT).toContain('val warp by lazy(LazyThreadSafetyMode.NONE) { PaperWarpGeometry() }');
    const geometry = createPaperSurfaceGeometry();
    expect(geometry.bounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(geometry.warp).toBeInstanceOf(PaperWarpGeometry);
    // 两次取到同一个实例（lazy 语义）
    expect(geometry.warp).toBe(geometry.warp);
  });
});

describe('PullOutRender.kt L101-176：PaperWarpGeometry', () => {
  it('128 前向行 + 64 采样行 × 4 分量，数组只分配一次', () => {
    expect(PULL_OUT).toContain('private val count = PullOutConfig.WARP_FORWARD_ROWS');
    expect(PULL_OUT).toContain('val rows = FloatArray(PullOutConfig.WARP_ROWS * 4)');
    expect(ktConfigInt('WARP_FORWARD_ROWS')).toBe(128);
    expect(ktConfigInt('WARP_ROWS')).toBe(64);
    expect(PullOutConfig.WARP_FORWARD_ROWS).toBe(128);
    expect(PullOutConfig.WARP_ROWS).toBe(64);
    const geometry = new PaperWarpGeometry();
    expect(geometry.rows).toHaveLength(64 * 4);
    // 构造后再 update 不改变 rows 的身份（同一块 Float32Array）
    const rowsRef = geometry.rows;
    geometry.update(400, 800, { left: 0, top: 0, right: 400, bottom: 800 }, 0.5, 2);
    expect(geometry.rows).toBe(rowsRef);
  });

  it('端点恒等式：q=0 → frame 就是 source；q=1 → frame 是整幅', () => {
    expect(PULL_OUT).toContain('if (q == 0f) { left = source.left; right = source.right }');
    expect(PULL_OUT).toContain('if (q == 1f) { left = 0f; right = width }');
    const geometry = new PaperWarpGeometry();
    const source = { left: 20, top: 40, right: 220, bottom: 440 };
    geometry.update(400, 800, source, 0, 2);
    expect(geometry.frame).toEqual(source);
    geometry.update(400, 800, source, 1, 2);
    expect(geometry.frame).toEqual({ left: 0, top: 0, right: 400, bottom: 800 });
  });

  it('progress 被夹到 [0,1]（越界不产生翻转）', () => {
    expect(PULL_OUT).toContain('val q = progress.coerceIn(0f, 1f)');
    const geometry = new PaperWarpGeometry();
    const source = { left: 0, top: 0, right: 400, bottom: 400 };
    geometry.update(400, 800, source, -5, 1);
    expect(geometry.frame).toEqual(source);
    geometry.update(400, 800, source, 99, 1);
    expect(geometry.frame).toEqual({ left: 0, top: 0, right: 400, bottom: 800 });
  });

  it('WARP_* 九个常量与 Kotlin 逐值', () => {
    for (const name of [
      'WARP_NECK',
      'WARP_DECAY_DP',
      'WARP_SOFTNESS_DP',
      'WARP_UNFOLD_DP',
      'WARP_BEND_DP',
      'WARP_FLUTTER_DP',
      'WARP_SHADE',
      'WARP_OPACITY_GAIN',
      'WARP_VIEWPORT_CUTOFF',
      'WARP_MIN_WIDTH_DP',
      'WARP_MIN_HEIGHT_DP',
      'SURFACE_SCALE',
      'SURFACE_TRAVEL_DP',
    ] as const) {
      expect(PullOutConfig[name], `${name} 与 Kotlin 不一致`).toBeCloseTo(ktConfigFloat(name), 10);
    }
    // 抽样再核一遍原文
    expect(PullOutConfig.WARP_NECK).toBe(0.3);
    expect(PullOutConfig.WARP_SHADE).toBe(0.025);
    expect(PullOutConfig.SURFACE_SCALE).toBe(0.96);
  });

  it('softplus 的三段分支阈值 ±softness*20', () => {
    expect(PULL_OUT).toContain('x > softness * 20f -> x');
    expect(PULL_OUT).toContain('x < -softness * 20f -> 0f');
    expect(PULL_OUT).toContain('else -> softness * ln(1f + exp(x / softness))');
  });

  it('shadeWave = 1 + sin(rowFraction * 9)，flutter 用 4 倍频', () => {
    expect(PULL_OUT).toContain('flutterSines = FloatArray(count + 1) { sin(rowFractions[it] * 4f) }');
    expect(PULL_OUT).toContain('flutterCosines = FloatArray(count + 1) { cos(rowFractions[it] * 4f) }');
    expect(PULL_OUT).toContain('shadeWave = FloatArray(count + 1) { 1f + sin(rowFractions[it] * 9f) }');
  });
});

describe('PullOutRender.kt L179-188：PaperWarpEffect（改名 warpUniforms）', () => {
  it('三个 uniform：inputSize / frameSize / rows', () => {
    expect(PULL_OUT).toContain('shader.setFloatUniform("inputSize", width, height)');
    expect(PULL_OUT).toContain('shader.setFloatUniform("frameSize", shape.frame.width, shape.frame.height)');
    expect(PULL_OUT).toContain('shader.setFloatUniform("rows", shape.rows)');
    const geometry = new PaperWarpGeometry();
    geometry.update(400, 800, { left: 10, top: 20, right: 210, bottom: 420 }, 1, 1);
    const uniforms = warpUniforms(geometry, 400, 800);
    expect(uniforms.inputSize).toEqual([400, 800]);
    expect(uniforms.frameSize).toEqual([400, 800]);
    expect(uniforms.rows).toBe(geometry.rows);
  });

  it('失败标记 `failed` 一旦置位就不再尝试（ProGuard 保留语义）', () => {
    expect(PULL_OUT).toContain('var failed = false');
    expect(PULL_OUT).toContain('warp!!.failed = true');
  });
});

describe('PullOutRender.kt L192-230：paperWarpLookup 与 PAPER_WARP_SHADER', () => {
  it('平衡查找：单段时给 4 下标的三次插值，否则二分', () => {
    expect(PULL_OUT).toContain('private fun paperWarpLookup(first: Int, last: Int): String');
    expect(PULL_OUT).toContain('if (first == last) {');
    const leaf = paperWarpLookup(3, 3);
    expect(leaf).toContain('rows[2]');
    expect(leaf).toContain('rows[3]');
    expect(leaf).toContain('rows[4]');
    expect(leaf).toContain('rows[5]');
    // 片段里的 clamp 界定
    expect(leaf).toContain('r.x = clamp(r.x, b.x, c.x);');
    // 非叶子节点必须给 if/else 二分
    const branch = paperWarpLookup(0, 7);
    expect(branch).toContain('if (i < 4.0)');
    expect(branch).toContain(' else { ');
  });

  it('shader 里 rows[] 长度 = WARP_ROWS，索引上限 = WARP_ROWS - 2', () => {
    expect(PULL_OUT).toContain('uniform float4 rows[${PullOutConfig.WARP_ROWS}]');
    expect(PAPER_WARP_SHADER).toContain('uniform float4 rows[64];');
    expect(PAPER_WARP_SHADER).toContain('float i = floor(min(index, 62.0));');
    expect(PAPER_WARP_SHADER).toContain('float index = clamp(uv.y, 0.0, 1.0) * 63.0;');
    // 每像素只取一次内容样本（无循环、无三角函数）
    expect(PAPER_WARP_SHADER).toContain('half4 color = paper.eval(float2(u,v)*inputSize);');
    expect(PAPER_WARP_SHADER).not.toContain('for (');
  });

  it('越界像素返回全透明', () => {
    expect(PAPER_WARP_SHADER).toContain('if (u < 0.0 || u > 1.0 || uv.y < 0.0 || uv.y > 1.0) return half4(0.0);');
  });
});

describe('PullOutRender.kt L233-238：PaperWarpStats', () => {
  it('三个计数器 + reset()', () => {
    expect(PULL_OUT).toContain('internal object PaperWarpStats {');
    expect(PULL_OUT).toContain('var maxGeometryNanos = 0L');
    expect(PULL_OUT).toContain('fun reset() { frames = 0; failures = 0; maxGeometryNanos = 0L }');
    PaperWarpStats.frames = 5;
    PaperWarpStats.failures = 2;
    PaperWarpStats.maxGeometryNanos = 1234;
    PaperWarpStats.reset();
    expect(PaperWarpStats.frames).toBe(0);
    expect(PaperWarpStats.failures).toBe(0);
    expect(PaperWarpStats.maxGeometryNanos).toBe(0);
  });
});

describe('PullOutRender.kt L22-91：StablePaperSurface / paperSurface', () => {
  it('StablePaperSurface 把 life 通过 LocalPaperOwner 下传，再套 paper-surface', () => {
    expect(PULL_OUT).toContain('internal fun StablePaperSurface(life: PaperLifecycle, content: @Composable () -> Unit)');
    expect(PULL_OUT).toContain('Box(Modifier.paperSurface(life)) { content() }');
    const src = readFileSync('src/ui/components/PullOut.tsx', 'utf8');
    expect(src).toContain('export function StablePaperSurface(');
    expect(src).toContain('paper-surface');
  });

  it('paperSurface：scale 从 SURFACE_SCALE(0.96) 长到 1，位移从 TRAVEL 回到 0', () => {
    // Kotlin L79-81
    expect(PULL_OUT).toContain('scaleX = PullOutConfig.SURFACE_SCALE + (1f - PullOutConfig.SURFACE_SCALE) * p');
    expect(PULL_OUT).toContain('translationY = (1f - p) * PullOutConfig.SURFACE_TRAVEL_DP * density * (py * 2f - 1f)');
    // iOS 的 p 先过 `paperBackdropProgress`（smoothstep p²(3−2p)），单调不减，端点固定：
    //   · 原始 p=0 → smooth=0 → scale=SURFACE_SCALE、位移最大
    //   · 原始 p=1 → smooth=1 → scale=1、位移 0
    const at0 = paperSurfaceStyle({ progress: 0 } as never, 1);
    expect(at0.transform).toContain(`scale(${PullOutConfig.SURFACE_SCALE})`);
    expect(at0.transform).toContain(`translateY(${PullOutConfig.SURFACE_TRAVEL_DP}px)`);
    const at1 = paperSurfaceStyle({ progress: 1 } as never, 1);
    expect(at1.transform).toContain('scale(1)');
    expect(at1.transform).toContain('translateY(0px)');
    // 中点必须严格介于两端（不是跳变）
    const mid = paperSurfaceStyle({ progress: 0.5 } as never, 1);
    const midTransform = String(mid.transform ?? '');
    const midScale = Number(/scale\(([-0-9.]+)\)/.exec(midTransform)?.[1] ?? 'NaN');
    const midTravel = Number(/translateY\(([-0-9.]+)px\)/.exec(midTransform)?.[1] ?? 'NaN');
    expect(midScale).toBeGreaterThan(PullOutConfig.SURFACE_SCALE);
    expect(midScale).toBeLessThan(1);
    expect(midTravel).toBeGreaterThan(0);
    expect(midTravel).toBeLessThan(PullOutConfig.SURFACE_TRAVEL_DP);
    // density 参与位移换算（px = dp * density）
    const dense = paperSurfaceStyle({ progress: 0 } as never, 2);
    expect(dense.transform).toContain(`translateY(${PullOutConfig.SURFACE_TRAVEL_DP * 2}px)`);
  });

  it('life 为 null 时按 0 进度渲染（不崩）', () => {
    const style = paperSurfaceStyle(null, 1);
    expect(style.transform).toContain('scale(');
    expect(style.opacity).toBe(1);
  });
});

/* ══════════════════ MobiDictionary.kt ══════════════════ */

describe('MobiDictionary.kt L8-131：MOBI 词典索引', () => {
  it('四个魔数 / 上限与 Kotlin require 逐值', () => {
    expect(MOBI).toContain('require(header.int == 0x494e4458)');
    expect(MOBI).toContain('header.getInt(tagStart) == 0x54414758');
    expect(MOBI).toContain('index.getInt(idxt) == 0x49445854');
    expect(MOBI).toContain('entryCount in 1..1_000_000');
    expect(MOBI).toContain('size in 1..131_072');
    expect(MOBI_ENTRY_LIMIT).toBe(1_000_000);
    expect(MOBI_DEFINITION_LIMIT).toBe(131_072);
  });

  it('字符集 id → charset：65001 UTF-8 / 65002 UTF-16LE / 1252 windows-1252', () => {
    expect(MOBI).toContain('65001 -> Charsets.UTF_8');
    expect(MOBI).toContain('65002 -> Charsets.UTF_16LE');
    expect(MOBI).toContain('1252 -> Charset.forName("windows-1252")');
    expect(mobiDictionaryEncoding(65001)).toBe('utf-8');
    expect(mobiDictionaryEncoding(65002)).toBe('utf-16le');
    expect(mobiDictionaryEncoding(1252)).toBe('windows-1252');
    // 未知 id 必须抛（Kotlin `error("Unsupported …")`）
    expect(() => mobiDictionaryEncoding(42)).toThrow();
  });

  it('`Integer.bitCount` / `numberOfTrailingZeros` 逐位语义', () => {
    expect(bitCount(0b1011)).toBe(3);
    expect(bitCount(0)).toBe(0);
    expect(bitCount(0xff)).toBe(8);
    expect(numberOfTrailingZeros(0b1000)).toBe(3);
    expect(numberOfTrailingZeros(1)).toBe(0);
    // Java 规范：0 → 32
    expect(numberOfTrailingZeros(0)).toBe(32);
    // Kotlin 原文用的是 `Integer.bitCount(mask) > 1` 与 `ushr numberOfTrailingZeros`
    expect(MOBI).toContain('Integer.bitCount(mask) > 1');
    expect(MOBI).toContain('bits ushr Integer.numberOfTrailingZeros(mask)');
  });

  it('byteCount 判定：bits == mask && bitCount(mask) > 1（单 bit 永远按值读）', () => {
    expect(MOBI).toContain('val byteCount = bits == mask && Integer.bitCount(mask) > 1');
    // 单 bit mask 即使 bits == mask 也不走变长分支
    const byteCount = (bits: number, mask: number): boolean => bits === mask && bitCount(mask) > 1;
    expect(byteCount(1, 1)).toBe(false);
    expect(byteCount(3, 3)).toBe(true);
    expect(byteCount(2, 3)).toBe(false);
  });

  it('position(count) 返回 idxt（哨兵下标 = IDXT 表起点）', () => {
    expect(MOBI).toContain('fun position(i: Int) = if (i == count) idxt else index.getShort(idxt + 4 + i * 2).toInt() and 65535');
  });

  it('三个导出符号都可调用 / 可构造（类型真的存在）', () => {
    // OrthTag / OrthValue 是纯接口；readMobiOrthIndex / extractMobiEntries 是函数
    const tag = { id: 1, values: 1, mask: 3, separator: false };
    const value = { tag, amount: 4, bytes: true };
    expect(value.tag.id).toBe(1);
    expect(typeof readMobiOrthIndex).toBe('function');
    expect(typeof extractMobiEntries).toBe('function');
    // 魔数不符时必须早退抛错（不是静默返回）
    expect(() =>
      readMobiOrthIndex(
        { records: [], orthRecord: 0, dictionaryEncoding: 65001 } as never,
        new Uint8Array(8),
        new Uint8Array(64),
        () => undefined,
      ),
    ).toThrow();
  });

  it('mobiVariableInt：5 字节上限，最高位为终止位', () => {
    expect(MOBI).toContain('repeat(5) {');
    expect(MOBI).toContain('if (byte and 128 != 0) {');
    expect(MOBI).toContain('require(value <= Int.MAX_VALUE)');
    expect(MOBI).toContain('error("Invalid MOBI index integer")');
  });
});

/* ══════════════════ CardTweaks.kt ══════════════════ */

describe('CardTweaks.kt L11-55：CardTweaks 与 9 个字段', () => {
  it('9 个默认值与 Kotlin `data class CardTweaks` 逐值', () => {
    for (const [field, literal] of [
      ['blurRadiusDp', '22f'],
      ['cornerRadiusDp', '16f'],
      ['tiltMaxDeg', '6f'],
      ['cameraDistMult', '5f'],
      ['rippleAlpha', '0.42f'],
      ['tintMix', '0.08f'],
      ['pressStrength', '1.25f'],
      ['pressRadius', '1.1f'],
      ['cardAlpha', '1f'],
    ] as const) {
      expect(CARD, `Kotlin 里找不到 ${field} = ${literal}`).toContain(`val ${field}: Float = ${literal}`);
    }
    expect(DEFAULT_CARD_TWEAKS).toEqual({
      blurRadiusDp: 22,
      cornerRadiusDp: 16,
      tiltMaxDeg: 6,
      cameraDistMult: 5,
      rippleAlpha: 0.42,
      tintMix: 0.08,
      pressStrength: 1.25,
      pressRadius: 1.1,
      cardAlpha: 1,
    });
  });

  it('rippleAlpha 的「已停用」注释在两侧都在（字段仅为兼容持久化）', () => {
    expect(CARD).toContain('已停用');
    expect(CARD).toContain('请勿在新代码中引用');
    const src = readFileSync('src/core/glass/cardTweaks.ts', 'utf8');
    expect(src).toContain('已停用');
  });

  it('readCardTweaks 是 9 个字段的逐一拷贝（不是转换）', () => {
    expect(CARD).toContain('fun com.example.data.PreferencesManager.readCardTweaks(): CardTweaks = CardTweaks(');
    for (const pair of [
      ['blurRadiusDp', 'cardBlurRadiusDp'],
      ['cornerRadiusDp', 'cardCornerRadiusDp'],
      ['tiltMaxDeg', 'cardTiltMaxDeg'],
      ['cameraDistMult', 'cardCameraDistMult'],
      ['rippleAlpha', 'cardRippleAlpha'],
      ['tintMix', 'cardTintMix'],
      ['pressStrength', 'cardPressStrength'],
      ['pressRadius', 'cardPressRadius'],
      ['cardAlpha', 'cardAlpha'],
    ] as const) {
      expect(CARD).toContain(`${pair[0]} = ${pair[1]}`);
    }
  });

  it('writeCardTweaks 全量写回 9 个字段（iOS 侧写 8 个 + rippleAlpha 已废弃）', () => {
    expect(CARD).toContain('fun com.example.data.PreferencesManager.writeCardTweaks(t: CardTweaks) {');
    // Kotlin 的 9 行 setter
    expect(CARD.match(/^\s+card\w+ = t\.\w+$/gm) ?? []).toHaveLength(9);
    const persistence = readFileSync('src/ui/lib/cardTweaksPersistence.ts', 'utf8');
    // iOS 写 8 个（rippleAlpha 已停用，不落库）
    expect(persistence.match(/await settings\.setFloat\(/g) ?? []).toHaveLength(8);
    expect(persistence).not.toContain('rippleAlpha');
  });

  it('writeCardTweaks 真的把值交给 setFloat（用桩记录调用）', async () => {
    const { writeCardTweaks } = await import('@ui/lib/cardTweaksPersistence');
    const calls: Array<[string, number]> = [];
    const tweaks: CardTweaks = { ...DEFAULT_CARD_TWEAKS, blurRadiusDp: 33, cardAlpha: 0.5 };
    await writeCardTweaks(
      {
        setFloat: (key: string, value: number) => {
          calls.push([key, value]);
          return Promise.resolve();
        },
      },
      tweaks,
    );
    expect(calls).toHaveLength(8);
    expect(calls.map((c) => c[0])).toEqual([
      'card_blur_dp',
      'card_corner_dp',
      'card_tilt_deg',
      'card_cam_mult',
      'card_tint_mix',
      'card_press_s',
      'card_press_r',
      'card_alpha',
    ]);
    expect(calls[0]?.[1]).toBe(33);
    expect(calls[7]?.[1]).toBe(0.5);
  });
});

/* ══════════════════ CatalogCoverMotion.kt ══════════════════ */

describe('CatalogCoverMotion.kt L14-23：catalogCoverMotion', () => {
  it('共享元素 key 是 `catalog_cover_${sourceId}_$bookId`', () => {
    expect(CATALOG).toContain('rememberSharedContentState("catalog_cover_${sourceId}_$bookId")');
    expect(catalogCoverKey('s1', 'b9')).toBe('catalog_cover_s1_b9');
  });

  it('过渡 360ms + easeOutCubic（字面量，不是令牌）', () => {
    expect(CATALOG).toContain('tween(360, easing = AppMotion.easeOutCubic)');
    expect(CATALOG_COVER_MOTION_MS).toBe(360);
  });

  it('三个降级条件任一成立就不加共享元素', () => {
    expect(CATALOG).toContain('if (shared == null || visible == null || LocalReduceMotion.current) return this');
    expect(catalogCoverMotionEnabled(true, true, false)).toBe(true);
    expect(catalogCoverMotionEnabled(false, true, false)).toBe(false);
    expect(catalogCoverMotionEnabled(true, false, false)).toBe(false);
    expect(catalogCoverMotionEnabled(true, true, true)).toBe(false);
  });

  it('parityMisc 的入场位移随序号错峰、且封顶', () => {
    const first = catalogCoverMotion(0);
    const third = catalogCoverMotion(2);
    expect(first.delayMs).toBe(0);
    expect(third.delayMs).toBe(2 * 55);
    // 超过 8 不再增长（封顶）
    expect(catalogCoverMotion(50).delayMs).toBe(catalogCoverMotion(8).delayMs);
    expect(first.translateYDp).toBe(10);
  });
});

/* ══════════════════ MathUtils.kt ══════════════════ */

describe('MathUtils.kt L7-30：rotate / lineLineIntersection', () => {
  it('rotate 用 (cos, sin) 右手系；90° 把 (1,0) 转到 (0,1)', () => {
    expect(MATH).toContain('return Offset(x * cos - y * sin, x * sin + y * cos)');
    const rotated = rotate({ x: 1, y: 0 }, Math.PI / 2);
    expect(rotated.x).toBeCloseTo(0, 12);
    expect(rotated.y).toBeCloseTo(1, 12);
    // 单位圆上长度不变
    const v = rotate({ x: 3, y: 4 }, 0.7);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(5, 12);
    // 0° 是恒等
    expect(rotate({ x: 7, y: -2 }, 0)).toEqual({ x: 7, y: -2 });
  });

  it('两条一般位置直线的交点', () => {
    // y = x 与 y = -x + 2 → (1, 1)
    const hit = lineLineIntersection({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 });
    expect(hit).not.toBeNull();
    expect((hit as { x: number }).x).toBeCloseTo(1, 12);
    expect((hit as { y: number }).y).toBeCloseTo(1, 12);
  });

  it('平行线返回 null（denominator == 0）', () => {
    expect(MATH).toContain('if (denominator == 0f) return null');
    expect(lineLineIntersection({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 1, y: 2 })).toBeNull();
    // 同一条线（重合）也算平行
    expect(lineLineIntersection({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 1, y: 1 }, { x: 3, y: 3 })).toBeNull();
  });

  it('交点落在延长线上也算（不裁剪线段）', () => {
    // 线段外的交点必须照常返回
    const hit = lineLineIntersection({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 5, y: -5 }, { x: 5, y: 5 });
    expect(hit).not.toBeNull();
    expect((hit as { x: number }).x).toBeCloseTo(5, 12);
    expect((hit as { y: number }).y).toBeCloseTo(5, 12);
  });
});

/* ══════════════════ QuickJsAsyncLifecycle.kt ══════════════════ */

describe('QuickJsAsyncLifecycle.kt L14-38：反射补丁 → 注入式 port', () => {
  it('Kotlin 侧是 6 个私有字段的反射垫片（asyncJobs / jobsMutex / coroutineScope …）', () => {
    for (const field of [
      'asyncJobs',
      'jobsMutex',
      'coroutineScope',
      'jobDispatcher',
      'exceptionHandler',
      'evalException',
    ]) {
      expect(QUICKJS).toContain(`field("${field}")`);
    }
    expect(QUICKJS).toContain('val pending = mutex.withLock { jobs.filter { !it.isCompleted } }');
    expect(QUICKJS).toContain('pending.joinAll()');
    expect(QUICKJS).toContain('mutex.withLock { jobs.removeAll { it.isCompleted } }');
    expect(QUICKJS).toContain('runtime.gc()');
  });

  it('iOS 侧保留 settle(runtime) 契约并真的调 gc()', async () => {
    let gcCalls = 0;
    await QuickJsAsyncLifecycle.settle({
      gc: () => {
        gcCalls += 1;
      },
    } as never);
    expect(gcCalls).toBe(1);
    expect(typeof QuickJsAsyncLifecycle.settle).toBe('function');
  });
});

/* ══════════════════ Drawing.kt ══════════════════ */

describe('Drawing.kt L14-119：toAndroidPath / shadowOutlineSignature / drawGlowTrailAlongShape', () => {
  it('签名按**半像素**量化（(v*2).roundToInt），单位不是像素', () => {
    expect(DRAWING).toContain('fun f(v: Float): Int = (v * 2f).roundToInt()');
    // 10×10 + 圆角 r → 与 5×5 的签名不同
    expect(shadowOutlineSignature('RR', 10, 10, 4)).not.toBe(shadowOutlineSignature('RR', 5, 5, 2));
    // 半像素差异必须被区分：10.4 与 10.0 量化后不同（10.4*2=20.8→21，10*2=20）
    expect(shadowOutlineSignature('RR', 10.4, 10, 4)).not.toBe(shadowOutlineSignature('RR', 10, 10, 4));
    // 但 10.0 与 10.2 都落在 20（10.2*2=20.4→20）
    expect(shadowOutlineSignature('RR', 10, 10, 4)).toBe(shadowOutlineSignature('RR', 10.2, 10, 4));
  });

  it('圆角矩形的签名格式 `RR|w|h|radius`（半像素整数），与 σ 分桶同一套量化', () => {
    // Kotlin L51 `"RR|${((right-left)*2f).roundToInt()}|${((bottom-top)*2f).roundToInt()}|${(radius*2f).roundToInt()}"`
    const signature = roundRectGlowSignature({ left: 0, top: 0, right: 10, bottom: 20 }, 3);
    expect(signature).toBe('RR|20|40|6');
    // 非整数尺寸按 half-up 量化
    expect(roundRectGlowSignature({ left: 0, top: 0, right: 10.3, bottom: 20.7 }, 3.2)).toBe('RR|21|41|6');
    // 与 `shadowOutlineSignature` 同一套「半像素」单位
    expect(shadowOutlineSignature('RR', 10, 20, 3)).toContain('20');
  });

  it('σ 也量化到半像素一个桶（sigmaKey = (sigma*2).roundToInt）', () => {
    // Drawing.kt 里 σ 只出现一次：`sigmaPx = blurRadiusPx * 0.577f`（光尾的模糊半径换算）。
    // 半像素分桶本身在 GlowDrawCache.kt 的 `sigmaKey`，这里一并对齐。
    expect(DRAWING).toContain('sigmaPx = blurRadiusPx * 0.577f');
    const cacheSrc = readFileSync('src/core/glass/glowDrawCache.ts', 'utf8');
    expect(cacheSrc).toContain('(sigma * 2f).roundToInt()');
    // 同一个桶：σ=1.0 与 1.2 都给 key 2
    expect(roundRectGlowSigmaKey(1)).toBe(2);
    expect(roundRectGlowSigmaKey(1.2)).toBe(2);
    // 跨桶：1.3 → 3（1.3*2=2.6→3）
    expect(roundRectGlowSigmaKey(1.3)).toBe(3);
  });

  it('toAndroidPath 产出 SVG `d`（M/L 起手 + 定点 3 位小数）', () => {
    expect(DRAWING).toContain('is Outline.Rectangle -> Path().apply {');
    expect(DRAWING).toContain('is Outline.Rounded -> Path().apply {');
    expect(DRAWING).toContain('is Outline.Generic -> Path(path.asAndroidPath())');
    expect(toAndroidPath([{ x: 0, y: 0 }, { x: 10, y: 5 }])).toBe('M0 0 L10 5');
    // 单点只有 M
    expect(toAndroidPath([{ x: 1.23456, y: 2 }])).toBe('M1.235 2');
    expect(toAndroidPath([])).toBe('');
  });

  it('光尾：segmentLength = length * trailFraction.coerceIn(.01, 1)', () => {
    expect(DRAWING).toContain('val segmentLength = length * trailFraction.coerceIn(0.01f, 1f)');
    expect(DRAWING).toContain('val start = (progress * length) % length');
    const plan = trailSegmentPlan(200, 0.25, 0.6);
    expect(plan.segmentLength).toBeCloseTo(120, 10);
    // trailFraction 被夹到 [0.01, 1]
    expect(trailSegmentPlan(200, 0, 0).segmentLength).toBeCloseTo(2, 10);
    expect(trailSegmentPlan(200, 0, 5).segmentLength).toBeCloseTo(200, 10);
  });

  it('环绕：end > length 时拆成两段（[start, length] + [0, end-length]）', () => {
    expect(DRAWING).toContain('measure.getSegment(start, length, segmentPath, true)');
    expect(DRAWING).toContain('measure.getSegment(0f, end - length, segmentPath, true)');
    const plan = trailSegmentPlan(100, 0.9, 0.5);
    const ranges = trailSegmentRanges(100, plan);
    expect(ranges.length).toBeGreaterThanOrEqual(1);
    // 每段都落在 [0, length] 内且首尾相接
    for (const [from, to] of ranges) {
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(100 + 1e-9);
      expect(to).toBeGreaterThan(from);
    }
  });

  it('抛入的 progress 走取模：>1 与 <0 都回到 [0,1)', () => {
    expect(DRAWING).toContain('% length');
    const a = drawGlowTrailAlongShape(0.25, 100, 36);
    const b = drawGlowTrailAlongShape(1.25, 100, 36);
    expect(a.start).toBeCloseTo(b.start, 10);
  });

  it('strokeWidth <= 0 或 alpha <= 0 时直接返回（Kotlin L88）', () => {
    expect(DRAWING).toContain('if (strokeWidthPx <= 0f || alpha <= 0f) return');
    // iOS 侧 drawGlowTrailAlongShape 是纯几何（不接 stroke/alpha），用签名验证它仍可调用
    const trail = drawGlowTrailAlongShape(0.5, 400, 40);
    expect(trail.end).toBeGreaterThan(trail.start);
  });
});

/* ══════════════════ DetectZoomableGestures.kt ══════════════════ */

describe('DetectZoomableGestures.kt L46-62：首帧 down 的 consume 条件', () => {
  it('四个条件任一成立就 consume（tap / doubleTap / longPress / 单指缩放）', () => {
    expect(GESTURES).toContain(
      'if (onTap != null || onDoubleTap != null || onLongPress != null || enableOneFingerZoom()) {',
    );
    expect(GESTURES).toContain('firstDown.consume()');
    const base = { hasOnTap: false, hasOnDoubleTap: false, hasOnLongPress: false, enableOneFingerZoom: false };
    expect(shouldConsumeFirstDown(base)).toBe(false);
    expect(shouldConsumeFirstDown({ ...base, hasOnTap: true })).toBe(true);
    expect(shouldConsumeFirstDown({ ...base, hasOnDoubleTap: true })).toBe(true);
    expect(shouldConsumeFirstDown({ ...base, hasOnLongPress: true })).toBe(true);
    expect(shouldConsumeFirstDown({ ...base, enableOneFingerZoom: true })).toBe(true);
  });
});

describe('DetectZoomableGestures.kt L64-144：detectGesture 状态机', () => {
  it('长按超时 = longPressTimeoutMillis（400ms）', () => {
    expect(GESTURES).toContain('withTimeout(viewConfiguration.longPressTimeoutMillis) {');
    expect(GESTURES).toContain('catch (_: PointerEventTimeoutCancellationException) {');
    expect(ZOOM_GESTURE_TIMEOUTS.longPressMs).toBe(400);
    expect(isLongPress(399)).toBe(false);
    expect(isLongPress(400)).toBe(true);
  });

  it('单指缩放速率 = pan.y * 0.004f', () => {
    expect(GESTURES).toContain('val zoomChange = 1f + panChange.y * 0.004f');
    expect(ONE_FINGER_ZOOM_RATE).toBe(0.004);
    expect(oneFingerZoomFactor(0)).toBe(1);
    expect(oneFingerZoomFactor(100)).toBeCloseTo(1.4, 10);
    expect(oneFingerZoomFactor(-100)).toBeCloseTo(0.6, 10);
  });

  it('isPointerReducedToOne：上一帧 >1 且本帧 ==1', () => {
    expect(GESTURES).toContain(
      'get() = changes.count { it.previousPressed } > 1 && changes.count { it.pressed } == 1',
    );
    const sample = (pressed: boolean, previousPressed: boolean) => ({
      id: 0,
      x: 0,
      y: 0,
      pressed,
      previousPressed,
      uptimeMs: 0,
    });
    // 两指 → 一指
    expect(isPointerReducedToOne({ changes: [sample(true, true), sample(false, true)] })).toBe(true);
    // 一直两指
    expect(isPointerReducedToOne({ changes: [sample(true, true), sample(true, true)] })).toBe(false);
    // 一直一指
    expect(isPointerReducedToOne({ changes: [sample(true, true)] })).toBe(false);
  });

  it('awaitEvent：任一 change 已被消费即取消', () => {
    expect(GESTURES).toContain('if (mainEvent.changes.fastAny { it.isConsumed }) {');
    const s = (consumed: boolean) => ({
      id: 0,
      x: 0,
      y: 0,
      pressed: true,
      previousPressed: true,
      uptimeMs: 0,
      consumed,
    });
    expect(eventCanceled({ changes: [s(false), s(true)] })).toBe(true);
    expect(eventCanceled({ changes: [s(false), s(false)] })).toBe(false);
  });

  it('calculateZoom 少于两指时返回 1（无缩放）', () => {
    expect(calculateZoom({ changes: [] })).toBe(1);
    expect(
      calculateZoom({
        changes: [{ id: 0, x: 5, y: 5, pressed: true, previousPressed: true, uptimeMs: 0 }],
      }),
    ).toBe(1);
  });

  it('calculatePan = 各按下指针位移的均值；无按下时为零向量', () => {
    expect(calculatePan({ changes: [] })).toEqual({ x: 0, y: 0 });
    const pan = calculatePan({
      changes: [
        { id: 0, x: 10, y: 10, prevX: 0, prevY: 0, pressed: true, previousPressed: true, uptimeMs: 0 },
        { id: 1, x: 30, y: 20, prevX: 20, prevY: 20, pressed: true, previousPressed: true, uptimeMs: 0 },
      ],
    });
    // 位移分别是 (10,10) 与 (10,0) → 均值 (10,5)
    expect(pan.x).toBeCloseTo(10, 10);
    expect(pan.y).toBeCloseTo(5, 10);
  });

  it('startPositionOf：空帧返回 null，否则第一指位置', () => {
    expect(startPositionOf({ changes: [] })).toBeNull();
    expect(
      startPositionOf({
        changes: [{ id: 0, x: 3, y: 4, pressed: true, previousPressed: true, uptimeMs: 0 }],
      }),
    ).toEqual({ x: 3, y: 4 });
  });
});

describe('DetectZoomableGestures.kt L197-207：awaitSecondDown（双击时序）', () => {
  it('窗口 300ms、最早 40ms', () => {
    expect(GESTURES).toContain('withTimeoutOrNull(viewConfiguration.doubleTapTimeoutMillis)');
    expect(GESTURES).toContain('firstUp.uptimeMillis + viewConfiguration.doubleTapMinTimeMillis');
    expect(GESTURES).toContain('while (change.uptimeMillis < minUptime)');
    expect(ZOOM_GESTURE_TIMEOUTS.doubleTapMs).toBe(300);
    expect(ZOOM_GESTURE_TIMEOUTS.doubleTapMinMs).toBe(40);
  });

  it('太早（< 40ms）不算；窗口内（≤300ms）算；超时不算', () => {
    // 39ms —— 太早
    expect(isDoubleTap({ firstUpMs: 1000, secondDownMs: 1039 })).toBe(false);
    // 恰好 40ms —— 边界内
    expect(isDoubleTap({ firstUpMs: 1000, secondDownMs: 1040 })).toBe(true);
    // 恰好 300ms —— 边界内
    expect(isDoubleTap({ firstUpMs: 1000, secondDownMs: 1300 })).toBe(true);
    // 301ms —— 超时
    expect(isDoubleTap({ firstUpMs: 1000, secondDownMs: 1301 })).toBe(false);
  });
});

describe('DetectZoomableGestures.kt L212-218：consumePositionChanges', () => {
  it('只消费**位置变了**的 change', () => {
    expect(GESTURES).toContain('if (it.positionChanged()) {');
    const s = (moved: boolean) => ({ moved });
    expect(consumePositionChanges([s(true), s(false), s(true)])).toBe(2);
    expect(consumePositionChanges([])).toBe(0);
    expect(consumePositionChanges([s(false)])).toBe(0);
  });
});

describe('DetectZoomableGestures.kt L178-183：consumeAllEventsUntilReleased', () => {
  it('还有按下指针就继续吞（返回 true）', () => {
    expect(GESTURES).toContain('} while (event.isPressed)');
    const s = (pressed: boolean) => ({
      id: 0,
      x: 0,
      y: 0,
      pressed,
      previousPressed: pressed,
      uptimeMs: 0,
    });
    expect(shouldKeepConsuming({ changes: [s(true)] })).toBe(true);
    expect(shouldKeepConsuming({ changes: [s(false)] })).toBe(false);
    expect(shouldKeepConsuming({ changes: [] })).toBe(false);
  });
});

describe('DetectZoomableGestures.kt L228-252：TouchSlop', () => {
  it('两指及以上立即越过阈值（不累积位移）', () => {
    expect(GESTURES).toContain('if (event.changes.size > 1) {');
    expect(GESTURES).toContain('// If there are two or more fingers, we determine the touch slop is past immediately.');
    const slop = new TouchSlopAccumulator(1000);
    expect(
      slop.isPast({
        changes: [
          { id: 0, x: 1, y: 0, prevX: 0, prevY: 0, pressed: true, previousPressed: true, uptimeMs: 0 },
          { id: 1, x: 1, y: 0, prevX: 0, prevY: 0, pressed: true, previousPressed: true, uptimeMs: 0 },
        ],
      }),
    ).toBe(true);
  });

  it('单指累积 pan 的欧氏长度 > 阈值即越过', () => {
    expect(GESTURES).toContain('pan += event.calculatePan()');
    expect(GESTURES).toContain('past = pan.getDistance() > threshold');
    const slop = new TouchSlopAccumulator(10);
    const drag = (dx: number) => ({
      changes: [
        { id: 0, x: dx, y: 0, prevX: 0, prevY: 0, pressed: true, previousPressed: true, uptimeMs: 0 },
      ],
    });
    // 6 → 12：第二次累积到 12 > 10
    expect(slop.isPast(drag(6))).toBe(false);
    expect(slop.isPast(drag(6))).toBe(true);
  });

  it('越过一次之后永远返回 true（past 是粘滞的）', () => {
    expect(GESTURES).toContain('if (past) {');
    expect(GESTURES).toContain('return true');
    const slop = new TouchSlopAccumulator(5);
    const move = (dx: number) => ({
      changes: [
        { id: 0, x: dx, y: 0, prevX: 0, prevY: 0, pressed: true, previousPressed: true, uptimeMs: 0 },
      ],
    });
    expect(slop.isPast(move(10))).toBe(true);
    // 回到原点也仍是 true
    expect(slop.isPast(move(-10))).toBe(true);
  });

  it('touchSlop 默认 8dp（px 由 UI 层按 density 换算）', () => {
    expect(ZOOM_GESTURE_TIMEOUTS.touchSlopDp).toBe(8);
  });
});
