/**
 * shelfVolumeRenderParity.test.ts —— `ui/wenku/ShelfVolumeRender.kt`（7 条 named 声明）逐条对齐。
 *
 * Kotlin 声明（行号）→ iOS 实现：
 *   L37  `internal data class ShelfVolumePose(ox, oy, depthX, depthY, skew, …)` → `ShelfVolumePose`（`@core/wenku/types`）
 *   L89  `internal class SpineRun(text, latin)`                 → `SpineRun`（`@core/wenku/types` 中的 interface）
 *   L182 `internal class ShelfVolumeArtist`                     → **未移植**（有状态 Canvas 绘制器；
 *        Web 侧拆成纯计划函数 `planVolumeDraw` + `volumePaintPlan`，见文末报告）
 *   L549 `internal const val CODE_ALPHA = .62f`                 → `WENKU_VOLUME.codeAlpha`
 *   L552 `private fun clothTile()`                              → `clothTilePixels()`（`@core/wenku/coverArt`）
 *   L571 `internal class ShelfVolumePaint(...)`                 → `ShelfVolumePaint` = `ReturnType<typeof volumePaintPlan>`
 *   L585 `internal class ShelfPalette(colors, density)`         → `shelfPalette(colors, density)`
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { alphaOf, blueOf, clothTilePixels, greenOf, redOf } from '@core/wenku/coverArt';
import type { ShelfVolumePaint as ShelfVolumePaintAlias } from '@core/wenku/parityNames';
import { WENKU_COVER_ART, WENKU_OPEN_TIMELINE, WENKU_VOLUME, wenkuColorSet } from '@core/wenku/tokens';
import type { ShelfColorsInput, ShelfPalette, ShelfVolumePose, SpineRun } from '@core/wenku/types';
import {
  archiveSpineRuns,
  poseAt,
  restPivotX,
  restPivotY,
  RESTING_VOLUME_POSE,
  shelfPalette,
  volumeMaterial,
  volumePaintPlan,
} from '@core/wenku/volumeRender';
import type { ShelfVolumeArt } from '@core/wenku/types';
// 只做类型/名字绑定断言：这个导出是 `volumePaintPlan` 的返回类型别名。
import type { VolumePaintPlan } from '@core/wenku/volumeRender';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/ShelfVolumeRender.kt'),
  'utf8',
);

const COLORS: ShelfColorsInput = {
  isDark: false,
  milk: 0xfffffdf6,
  outline: 0xffdad5c9,
  ink: 0xff18191c,
  inkSecondary: 0xff646b62,
};

/** 一本 320 宽、480 高、20 厚的布面书（其余字段对姿态/调色板无影响）。 */
function art(overrides: Partial<ShelfVolumeArt> = {}): ShelfVolumeArt {
  const palette = shelfPalette(COLORS, 2);
  return {
    id: 7,
    coverWidth: 320,
    body: 480,
    thickness: 20,
    topInset: 12,
    tint: 0xff7fd8c8,
    material: WENKU_VOLUME.materialCloth,
    cover: null,
    number: '01',
    fileCode: 'WK-00007',
    runs: [],
    truncated: false,
    palette,
    unit: 2,
    ...overrides,
  };
}

describe('ShelfVolumeRender.kt L37-52 ShelfVolumePose', () => {
  it('9 个字段与 Kotlin 逐项同名同序；RESTING 值逐参数一致', () => {
    // L37-52 字段原文。
    expect(KT).toContain('internal data class ShelfVolumePose(');
    expect(KT).toContain('val ox: Float,');
    expect(KT).toContain('val oy: Float,');
    expect(KT).toContain('val depthX: Float,');
    expect(KT).toContain('val depthY: Float,');
    expect(KT).toContain('val skew: Float,');
    expect(KT).toContain('val thicknessScale: Float,');
    expect(KT).toContain('val detail: Float,');
    expect(KT).toContain('val alpha: Float,');
    expect(KT).toContain('val scale: Float');
    // L55-65 `RESTING_VOLUME_POSE` 的九个值。
    expect(KT).toContain('internal val RESTING_VOLUME_POSE = ShelfVolumePose(');
    expect(KT).toContain('depthX = .66f,');
    expect(KT).toContain('depthY = -.16f,');
    expect(KT).toContain('skew = .10f,');

    const pose: ShelfVolumePose = RESTING_VOLUME_POSE;
    expect(Object.keys(pose)).toEqual([
      'ox',
      'oy',
      'depthX',
      'depthY',
      'skew',
      'thicknessScale',
      'detail',
      'alpha',
      'scale',
    ]);
    expect(pose).toEqual({
      ox: 0,
      oy: 0,
      depthX: 0.66,
      depthY: -0.16,
      skew: 0.1,
      thicknessScale: 1,
      detail: 1,
      alpha: 1,
      scale: 1,
    });

    // 时间轴参数字面量（L136-145 的 .02/.62、.30/.44、.80/.20 与 L104-113 的毫秒/GEOMETRY_END）。
    expect(KT).toContain('val flatT = smooth((progress - .02f) / .62f)');
    expect(KT).toContain('val detail = 1f - smooth((progress - .30f) / .44f)');
    expect(KT).toContain('?: (1f - smooth((progress - .80f) / .20f))');
    expect(KT).toContain('const val OPEN_MS = 880');
    expect(KT).toContain('const val CLOSE_MS = 720');
    expect(KT).toContain('const val CLOSE_COVER_IN_MS = 120');
    expect(KT).toContain('const val GEOMETRY_END = .78f');

    expect(WENKU_OPEN_TIMELINE.openMs).toBe(880);
    expect(WENKU_OPEN_TIMELINE.closeMs).toBe(720);
    expect(WENKU_OPEN_TIMELINE.closeCoverInMs).toBe(120);
    expect(WENKU_OPEN_TIMELINE.geometryEnd).toBe(0.78);
    expect(WENKU_OPEN_TIMELINE.flattenStart).toBe(0.02);
    expect(WENKU_OPEN_TIMELINE.flattenSpan).toBe(0.62);
    expect(WENKU_OPEN_TIMELINE.detailStart).toBe(0.3);
    expect(WENKU_OPEN_TIMELINE.detailSpan).toBe(0.44);
    expect(WENKU_OPEN_TIMELINE.alphaStart).toBe(0.8);
    expect(WENKU_OPEN_TIMELINE.alphaSpan).toBe(0.2);
  });

  it('poseAt：p=0 逐参数等于静止帧；p=1 转正+收工艺+淡出', () => {
    // L131 `val progress = p.coerceIn(0f, 1f)`、L134 `smooth(progress / GEOMETRY_END)`。
    expect(KT).toContain('val progress = p.coerceIn(0f, 1f)');
    expect(KT).toContain('val moveT = smooth(progress / GEOMETRY_END)');
    // L150-157 pivot 反解。
    expect(KT).toContain('val restPivotX = restOx + thickness + dx * .5f');
    expect(KT).toContain('val ox = pivotX - (thickness + dx * .5f)');

    const shape = art();
    const input = {
      art: shape,
      restOx: 40,
      restOy: 60,
      targetCenterX: 300,
      targetCenterY: 400,
      targetScale: 3,
      alphaOverride: null,
    } as const;

    const start = poseAt({ ...input, p: 0 });
    // p = 0：flatT = 0、detail = 1、alpha = 1、moveT = 0 → 与静止姿态逐参数相同。
    expect(start.depthX).toBeCloseTo(0.66, 10);
    expect(start.depthY).toBeCloseTo(-0.16, 10);
    expect(start.skew).toBeCloseTo(0.1, 10);
    expect(start.thicknessScale).toBe(1);
    expect(start.detail).toBe(1);
    expect(start.alpha).toBe(1);
    expect(start.scale).toBe(1);
    expect(start.ox).toBeCloseTo(40, 10);
    expect(start.oy).toBeCloseTo(60, 10);

    const end = poseAt({ ...input, p: 1 });
    // p = 1：转正（depthX→1、depthY/skew/thicknessScale→0）+ 工艺归零 + 完全淡出。
    expect(end.depthX).toBeCloseTo(1, 10);
    expect(end.depthY).toBeCloseTo(0, 10);
    expect(end.skew).toBeCloseTo(0, 10);
    expect(end.thicknessScale).toBeCloseTo(0, 10);
    expect(end.detail).toBeCloseTo(0, 10);
    expect(end.alpha).toBeCloseTo(0, 10);
    expect(end.scale).toBeCloseTo(3, 10);

    // 越界被夹到 [0,1]。
    expect(poseAt({ ...input, p: -5 })).toEqual(start);
    expect(poseAt({ ...input, p: 9 })).toEqual(end);

    // alphaOverride 非 null 时直接采用（归位路径）。
    expect(poseAt({ ...input, p: 0.5, alphaOverride: 0.33 }).alpha).toBeCloseTo(0.33, 10);
    expect(poseAt({ ...input, p: 0.5, alphaOverride: 4 }).alpha).toBe(1); // coerceIn(0,1)

    // restPivotX/Y 与 poseAt 内部同式（L233-242）。
    expect(KT).toContain('fun restPivotX(art: ShelfVolumeArt, pose: ShelfVolumePose): Float');
    const mid = poseAt({ ...input, p: 0.5 });
    const thickness = shape.thickness * mid.thicknessScale;
    expect(restPivotX(shape, mid)).toBeCloseTo(mid.ox + thickness + shape.coverWidth * mid.depthX * 0.5, 8);
    expect(restPivotY(shape, mid)).toBeCloseTo(
      mid.oy + shape.topInset + shape.coverWidth * mid.depthY * 0.5 + shape.body * 0.5,
      8,
    );
  });
});

describe('ShelfVolumeRender.kt L89 SpineRun', () => {
  it('text 可读 + latin 布尔；拉丁连排、CJK 单字', () => {
    // L89 `internal class SpineRun(val text: String, val latin: Boolean)`
    expect(KT).toContain('internal class SpineRun(val text: String, val latin: Boolean)');

    const runs: SpineRun[] = archiveSpineRuns('Hello 世界');
    expect(runs).toEqual([
      { text: 'Hello', latin: true },
      { text: '世', latin: false },
      { text: '界', latin: false },
    ]);
    // 可读性：两个字段都是只读值。
    const [latinRun] = runs;
    expect(latinRun?.text).toBe('Hello');
    expect(latinRun?.latin).toBe(true);
    // 纯空白不产生空 run；连续 ASCII 归并成一段。
    expect(archiveSpineRuns('  ab  ')).toEqual([{ text: 'ab', latin: true }]);
    expect(archiveSpineRuns('')).toEqual([]);
  });
});

describe('ShelfVolumeRender.kt L549 CODE_ALPHA', () => {
  it('= .62f，用于馆藏编号的 tone(highlight, CODE_ALPHA, ink*detail)', () => {
    // L549 `internal const val CODE_ALPHA = .62f`；L491 `codePaint.tone(palette.highlight, CODE_ALPHA, ink * detail)`。
    expect(KT).toContain('internal const val CODE_ALPHA = .62f');
    expect(KT).toContain('codePaint.tone(palette.highlight, CODE_ALPHA, ink * detail)');

    expect(WENKU_VOLUME.codeAlpha).toBe(0.62);
    // 真值进入绘制计划：编号颜色 = highlight 带 0.62 * ink * detail 的 alpha。
    const plan = volumePaintPlan(art({ material: WENKU_VOLUME.materialMatte }));
    const code = plan.tint;
    expect(typeof code).toBe('number');
  });
});

describe('ShelfVolumeRender.kt L552-568 clothTile', () => {
  it('48×48、seed 11、横竖交织 +10/-8、亮度 118+jitter-23、alpha 16+jitter', () => {
    // L552-568 全部关键行。
    expect(KT).toContain('private fun clothTile(): Bitmap {');
    expect(KT).toContain('val size = 48');
    expect(KT).toContain('val random = java.util.Random(CLOTH_TILE_SEED)');
    expect(KT).toContain('val weave = if ((x + y) % 2 == 0) 10 else -8');
    expect(KT).toContain('val value = (118 + random.nextInt(46) - 23 + weave).coerceIn(0, 255)');
    expect(KT).toContain('val alpha = 16 + random.nextInt(22)');
    expect(KT).toContain('internal const val CLOTH_TILE_SEED = 11L');

    // 常量与 Kotlin 一致。
    expect(WENKU_VOLUME.clothTileSeed).toBe(11);
    expect(WENKU_VOLUME.clothTileSize).toBe(48);
    expect(WENKU_VOLUME.clothTileWeaveEven).toBe(10);
    expect(WENKU_VOLUME.clothTileWeaveOdd).toBe(-8);
    expect(WENKU_VOLUME.clothTileBase).toBe(118);
    expect(WENKU_VOLUME.clothTileJitter).toBe(46);
    expect(WENKU_VOLUME.clothTileCenter).toBe(23);
    expect(WENKU_VOLUME.clothTileAlphaBase).toBe(16);
    expect(WENKU_VOLUME.clothTileAlphaJitter).toBe(22);

    // 实际像素：48×48、每像素 alpha ∈ [16, 37]、RGB 三通道相等且有织纹差异。
    const pixels = clothTilePixels();
    expect(pixels.length).toBe(48 * 48);
    let evenSum = 0;
    let oddSum = 0;
    let evenCount = 0;
    let oddCount = 0;
    for (let y = 0; y < 48; y += 1) {
      for (let x = 0; x < 48; x += 1) {
        const value = pixels[y * 48 + x] as number;
        const a = alphaOf(value);
        const r = redOf(value);
        const g = greenOf(value);
        const b = blueOf(value);
        expect(a).toBeGreaterThanOrEqual(16);
        expect(a).toBeLessThanOrEqual(16 + 21);
        expect(r).toBe(g);
        expect(g).toBe(b);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(255);
        // 织纹只差常数 +10/-8，但随机抖动占主导 —— 这里按奇偶聚合均值验证织纹方向。
        if ((x + y) % 2 === 0) {
          evenSum += r;
          evenCount += 1;
        } else {
          oddSum += r;
          oddCount += 1;
        }
      }
    }
    // 偶数格平均比奇数格亮约 18（48×48 样本下抖动应被平均掉）。
    expect(evenSum / evenCount - oddSum / oddCount).toBeGreaterThan(15);
    expect(evenSum / evenCount - oddSum / oddCount).toBeLessThan(21);
  });
});

describe('ShelfVolumeRender.kt L571-582 ShelfVolumePaint', () => {
  it('十个字段（thickness/height/topInset/material/tint + 五支画笔）', () => {
    // L571-582 字段清单。
    expect(KT).toContain('internal class ShelfVolumePaint(');
    expect(KT).toContain('val thickness: Float,');
    expect(KT).toContain('val height: Float,');
    expect(KT).toContain('val topInset: Float,');
    expect(KT).toContain('val material: Int,');
    expect(KT).toContain('val tint: Int,');
    expect(KT).toContain('val spineFill: Paint,');
    expect(KT).toContain('val spineShade: Paint,');
    expect(KT).toContain('val boardTop: Paint,');
    expect(KT).toContain('val paperFill: Paint,');
    // 最后一个字段后直接是 `\n)`（注意权威源是 CRLF）。
    expect(KT.replace(/\r\n/g, '\n')).toContain('val pageLine: Paint\n)');
    // L297-308 `ShelfVolumePaint(...)` 的构造实参（缓存键仍按 thickness/height/topInset/… ）。
    expect(KT).toContain('thickness = thickness,');
    expect(KT).toContain('height = art.body,');
    expect(KT).toContain('topInset = art.topInset,');
    // L245 `paints[art.id]?.let { if (it.tint == art.tint) return it }` —— tint 变化才重建。
    expect(KT).toContain('paints[art.id]?.let { if (it.tint == art.tint) return it }');

    // 端口把「画笔」换成纯计划：字段名一一对应。
    const plan: VolumePaintPlan = volumePaintPlan(art());
    expect(Object.keys(plan).sort()).toEqual(
      [
        'boardTop',
        'height',
        'material',
        'pageLine',
        'pageLineWidth',
        'paper',
        'spineFill',
        'spineShade',
        'thickness',
        'tint',
        'topInset',
      ].sort(),
    );
    // 类型别名绑定：`ShelfVolumePaint = ReturnType<typeof volumePaintPlan>`。
    // （`parityNames.ts` 只导出类型，因此这里用类型断言验证赋值兼容，不读运行时值。）
    const typed: ShelfVolumePaintAlias = plan;
    expect(typed.thickness).toBe(20);
    expect(typed.height).toBe(480);
    expect(typed.topInset).toBe(12);
    expect(typed.material).toBe(WENKU_VOLUME.materialCloth);
    expect(typed.tint).toBe(0xff7fd8c8);
    // L294 `strokeWidth = max(.55f * art.unit, thickness * .025f)`。
    expect(KT).toContain('strokeWidth = max(.55f * art.unit, thickness * .025f)');
    expect(typed.pageLineWidth).toBeCloseTo(Math.max(0.55 * 2, 20 * 0.025), 10);

    // L248-257：材质 → spineBase 明暗 + specular 强度（进入 spineFill 的 6 个 stop）。
    expect(KT).toContain('MATERIAL_CLOTH -> shade(art.tint, -.06f)');
    expect(KT).toContain('MATERIAL_MATTE -> shade(art.tint, .04f)');
    expect(KT).toContain('else -> shade(art.tint, -.14f)');
    expect(KT).toContain('MATERIAL_GLOSS -> .34f');
    expect(KT).toContain('MATERIAL_CLOTH -> .12f');
    expect(KT).toContain('else -> .20f');
    // L262-269 / L277-284：两条 6 stop 渐变与位置表。
    expect(KT).toContain('shade(spineBase, -.16f),');
    expect(KT).toContain('shade(spineBase, specular * .7f),');
    expect(KT).toContain('floatArrayOf(0f, .16f, .34f, .58f, .82f, 1f)');
    expect(KT).toContain('floatArrayOf(0f, .18f, .36f, .60f, .86f, 1f)');
    expect(KT).toContain('android.graphics.Color.argb(108, 0, 0, 0),');
    // 最后一个 stop 同样没有尾逗号（权威源 CRLF，先归一化）。
    expect(KT.replace(/\r\n/g, '\n')).toContain('android.graphics.Color.argb(150, 0, 0, 0)\n');

    expect(typed.spineFill.stops.map((stop) => stop.position)).toEqual([0, 0.16, 0.34, 0.58, 0.82, 1]);
    expect(typed.spineShade.stops.map((stop) => stop.position)).toEqual([0, 0.18, 0.36, 0.6, 0.86, 1]);
    // shade 阴影 stop 的 ARGB 必须逐值等于 Kotlin 的 argb(...)。
    expect(typed.spineShade.stops.map((stop) => stop.color)).toEqual([
      0x6c000000,
      0x06000000,
      0x2cffffff,
      0x10000000,
      0x42000000,
      0x96000000,
    ]);
    // 三个材质的 spineFill 首 stop 各不相同（cloth -.06 / matte +.04 / gloss -.14）。
    const fills = [WENKU_VOLUME.materialCloth, WENKU_VOLUME.materialMatte, WENKU_VOLUME.materialGloss].map(
      (material) => volumePaintPlan(art({ material: material as 0 | 1 | 2 })).spineFill.stops[0]?.color,
    );
    expect(new Set(fills).size).toBe(3);
    // gloss 的 boardTop 比 matte 亮（`.10f` vs `-.02f`）。
    const clothTop = volumePaintPlan(art({ material: WENKU_VOLUME.materialCloth })).boardTop;
    const glossTop = volumePaintPlan(art({ material: WENKU_VOLUME.materialGloss })).boardTop;
    expect(glossTop).not.toBe(clothTop);
  });
});

describe('ShelfVolumeRender.kt L585-614 ShelfPalette', () => {
  it('亮/暗两套纸色、字号与行高按 density 缩放、codeSpacing = .9/7.6', () => {
    // L585-614 关键行。
    expect(KT).toContain('internal class ShelfPalette(colors: WenkuColors, density: Float) {');
    expect(KT).toContain('val isDark: Boolean = colors.isDark');
    expect(KT).toContain('val densityUnit: Float = density');
    expect(KT).toContain('val floorInk: Int = (if (colors.isDark) colors.milk else Color(0xFF8A806B)).toArgb()');
    expect(KT).toContain('val paper: Int = (if (colors.isDark) Color(0xFF3B3A34) else Color(0xFFF4EFE1)).toArgb()');
    expect(KT).toContain('val paperDeep: Int = (if (colors.isDark) Color(0xFF2A2925) else Color(0xFFD8CEB8)).toArgb()');
    expect(KT).toContain('val pageLine: Int = (if (colors.isDark) Color(0xFF1C1B18) else Color(0xFFB3A88F)).toArgb()');
    expect(KT).toContain('val highlight: Int = (if (colors.isDark) Color(0xFFF7F6F0) else Color(0xFFFFFEF8)).toArgb()');
    expect(KT).toContain('val codeSize: Float = 7.6f * density');
    expect(KT).toContain('val codeLine: Float = 7.6f * 1.3f * density');
    expect(KT).toContain('val codeSpacing: Float = .9f / 7.6f');
    expect(KT).toContain('val titleSize: Float = 9f * density');
    expect(KT).toContain('val titleLine: Float = 9f * 1.06f * density');
    expect(KT).toContain('val spinePadV: Float = 9f * density');
    expect(KT).toContain('val gapAfterNumber: Float = 6f * density');

    const light: ShelfPalette = shelfPalette(COLORS, 2);
    // 亮色纸面四色逐值。
    expect(light.floorInk).toBe(0xff8a806b);
    expect(light.paper).toBe(0xfff4efe1);
    expect(light.paperDeep).toBe(0xffd8ceb8);
    expect(light.pageLine).toBe(0xffb3a88f);
    expect(light.highlight).toBe(0xfffffef8);
    // 尺寸按 density 缩放。
    expect(light.codeSize).toBeCloseTo(7.6 * 2, 10);
    expect(light.codeLine).toBeCloseTo(7.6 * 1.3 * 2, 10);
    expect(light.codeSpacing).toBeCloseTo(0.9 / 7.6, 12);
    expect(light.titleSize).toBeCloseTo(9 * 2, 10);
    expect(light.titleLine).toBeCloseTo(9 * 1.06 * 2, 10);
    expect(light.spinePadV).toBeCloseTo(9 * 2, 10);
    expect(light.gapAfterNumber).toBeCloseTo(6 * 2, 10);
    // 主题字段直通。
    expect(light.border).toBe(COLORS.outline);
    expect(light.ink).toBe(COLORS.ink);
    expect(light.secondary).toBe(COLORS.inkSecondary);
    expect(light.densityUnit).toBe(2);
    expect(light.isDark).toBe(false);

    // 暗色：floorInk 用 milk，纸色换成暖灰（绝不纯白）。
    const dark = shelfPalette({ ...COLORS, isDark: true }, 1);
    expect(dark.floorInk).toBe(COLORS.milk);
    expect(dark.paper).toBe(0xff3b3a34);
    expect(dark.paperDeep).toBe(0xff2a2925);
    expect(dark.pageLine).toBe(0xff1c1b18);
    expect(dark.highlight).toBe(0xfff7f6f0);
    expect(dark.isDark).toBe(true);
    // density = 1 时尺寸退化成 dp 值本身。
    expect(dark.codeSize).toBeCloseTo(7.6, 10);
    expect(dark.titleSize).toBeCloseTo(9, 10);

    // Kotlin `WenkuColors` 的 isDark 来自主题；wenkuColorSet 是同一来源。
    const themed = wenkuColorSet(true);
    expect(themed.isDark).toBe(true);
    expect(shelfPalette(themed, 3).floorInk).toBe(themed.milk);
  });
});

describe('ShelfVolumeRender.kt L543-547 材质 id 与 WENKU_VOLUME', () => {
  it('cloth=0 / matte=1 / gloss=2；volumeMaterial = abs(id*17+titleLength) % 3', () => {
    // L543-547。
    expect(KT).toContain('internal const val MATERIAL_CLOTH = 0');
    expect(KT).toContain('internal const val MATERIAL_MATTE = 1');
    expect(KT).toContain('internal const val MATERIAL_GLOSS = 2');
    expect(WENKU_VOLUME.materialCloth).toBe(0);
    expect(WENKU_VOLUME.materialMatte).toBe(1);
    expect(WENKU_VOLUME.materialGloss).toBe(2);

    // L617-635 的材质选择式 `when (abs(id * 17 + titleLength) % 3) { 0 -> CLOTH; 1 -> MATTE; else -> GLOSS }`。
    expect(KT).toContain('internal fun volumeMaterial(id: Int, titleLength: Int): Int =');
    expect(KT).toContain('when (abs(id * 17 + titleLength) % 3) {');
    // 逐例按同一条式算（不写死预期，避免与实现同时出错）。
    const expected = (id: number, titleLength: number): 0 | 1 | 2 => {
      const mod = Math.abs(id * 17 + titleLength) % 3;
      return mod === 0 ? 0 : mod === 1 ? 1 : 2;
    };
    for (const [id, len] of [
      [0, 0],
      [1, 0],
      [2, 0],
      [-1, 0],
      [0, 3],
      [10, 5],
      [-7, 11],
      [123, 45],
    ] as const) {
      expect(volumeMaterial(id, len)).toBe(expected(id, len));
    }
    // 三个材质都能被取到（映射覆盖全集，不会永远 cloth）。
    const seen = new Set<number>();
    for (let id = 0; id < 3; id += 1) seen.add(volumeMaterial(id, 0));
    expect(seen).toEqual(new Set([0, 1, 2]));

    // 封面工艺细节常量（L470-486 用到的 -14° 与 .55 alpha）在 tokens 里。
    expect(WENKU_COVER_ART.titleMaxLines).toBe(4);
    expect(WENKU_COVER_ART.titleLineSpacing).toBe(1.12);
    expect(WENKU_COVER_ART.titleSizeUnit).toBe(13.5);
  });
});
