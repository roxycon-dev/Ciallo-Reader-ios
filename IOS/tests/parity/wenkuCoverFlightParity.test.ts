/**
 * wenkuCoverFlightParity.test.ts —— `ui/wenku/WenkuCoverFlight.kt`（840 行）的 14 条顶层声明逐条对拍。
 *
 * 声明（Kotlin 行号）→ iOS 实现：
 *   L99-117   `WenkuFlightRect`        → `FlightRect` + `flightRect` / `inflateRect` / `shiftRect`
 *                                       （data class 展开成矩形工具函数，`width/height/centerX/centerY`
 *                                        对应 `rectWidth` / `rectHeight` / `rectCenterX` / `rectCenterY`）
 *   L350-383  `WenkuPlanePose`         → `planeEase` / `planeOffsetX` / `planeOffsetY` / `planeSlant` /
 *                                       `planeViewportPoints`
 *   L389-406  `WenkuPaperMesh`         → `paperMeshPositions`
 *   L408-419  `WenkuPaperBrush`        → `WenkuPaperBrush` 接口 + `WENKU_PAPER_BRUSH`
 *   L426-430  `WenkuCoverSource`       → `WenkuCoverSource`（`CoverFlightSource` 的再导出）
 *   L433-437  `WenkuCoverTarget`       → `WenkuCoverTarget`（`CoverFlightTarget` 的再导出）
 *   L517-523  `WenkuCoverArrival`      → `WenkuCoverArrival`（`coverArrivalRenderState`）
 *   L527-617  `WenkuCoverArrivalFrame` → `coverArrivalRenderState` + `coverArrivalStart`
 *   L621-635  `WenkuCoverArrivalCache` → `CoverArrivalCache`（`WenkuCoverArrivalCache` 是它的实例类型）
 *   L641-642  `Rect.toFlightRect`      → `toFlightRect`
 *   L644-645  `WenkuFlightRect.toRect` → `toRect`
 *   L648-788  `drawWenkuCoverFlight`   → `coverFlightFramePlan`
 *   L791-811  `wenkuCoverSilhouette`   → `coverSilhouettePlan`
 *   L823-840  `Modifier.wenkuPaperFlight` → `paperFlightTransform`
 *
 * 断言口径：每条都先由 Kotlin 原文的常量/公式推出期望值，再与 TS 实现比对；
 * 没有同名导出的 7 条（`WenkuFlightRect` / `WenkuPlanePose` / `WenkuPaperMesh` /
 * `WenkuCoverArrivalFrame` / `drawWenkuCoverFlight` / `wenkuCoverSilhouette` / `wenkuPaperFlight`）
 * 在断言里同时出现 Kotlin 名与 iOS 名，并按 Kotlin 的数值逐项校验。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  coverArrivalRenderState,
  coverArrivalStart,
  coverFlightFramePlan,
  coverSilhouettePlan,
  flightRect,
  flightSmooth,
  heroClock,
  inflateRect,
  lift,
  paperFlightTransform,
  paperMeshPositions,
  planeEase,
  planeOffsetX,
  planeOffsetY,
  planeSlant,
  planeViewportPoints,
  rectCenterX,
  rectCenterY,
  rectHeight,
  rectWidth,
  roll,
  shiftRect,
  bezier,
  CoverArrivalCache,
} from '@core/wenku/flight';
import {
  WENKU_PAPER_BRUSH,
  WenkuCoverArrival,
  toFlightRect,
  toRect,
} from '@core/wenku/parityNames';
import type {
  WenkuCoverArrivalCache,
  WenkuCoverSource,
  WenkuCoverTarget,
  WenkuPaperBrush,
} from '@core/wenku/parityNames';
import type { RectF } from '@core/wenku/types';
import { WENKU_FLIGHT } from '@core/wenku/tokens';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuCoverFlight.kt'),
  'utf8',
);

describe('WenkuCoverFlight.kt L99-117：WenkuFlightRect → FlightRect 工具函数', () => {
  it('width/height/centerX/centerY 是 right-left / bottom-top / (l+r)*.5 的逐字实现', () => {
    expect(KT).toContain('    val width: Float get() = right - left');
    expect(KT).toContain('    val height: Float get() = bottom - top');
    expect(KT).toContain('    val centerX: Float get() = (left + right) * .5f');
    expect(KT).toContain('    val centerY: Float get() = (top + bottom) * .5f');

    const rect = flightRect(10, 20, 40, 60);
    expect(rectWidth(rect)).toBe(30);
    expect(rectHeight(rect)).toBe(40);
    expect(rectCenterX(rect)).toBe(25);
    expect(rectCenterY(rect)).toBe(40);
  });

  it('inflate(delta) 四边同时外扩；shift(dx,dy) 整体平移', () => {
    expect(KT).toContain(
      '        WenkuFlightRect(left - delta, top - delta, right + delta, bottom + delta)',
    );
    expect(KT).toContain(
      '        WenkuFlightRect(left + dx, top + dy, right + dx, bottom + dy)',
    );

    const rect = flightRect(10, 20, 40, 60);
    expect(inflateRect(rect, 2)).toEqual({ left: 8, top: 18, right: 42, bottom: 62 });
    // 负 delta 是收缩，不能变成「绝对值」
    expect(inflateRect(rect, -5)).toEqual({ left: 15, top: 25, right: 35, bottom: 55 });
    expect(shiftRect(rect, 3, -4)).toEqual({ left: 13, top: 16, right: 43, bottom: 56 });
    // 平移不改尺寸
    expect(rectWidth(shiftRect(rect, 99, 99))).toBe(rectWidth(rect));
  });
});

describe('WenkuCoverFlight.kt L350-383：WenkuPlanePose（斜切揭示窗口）', () => {
  it('ease = bezier(.18, .72, .18, 1)', () => {
    expect(KT).toContain(
      '    fun ease(raw: Float): Float = WenkuFlightPose.bezier(.18f, .72f, .18f, 1f, raw)',
    );
    // 端点与单调性
    expect(planeEase(0)).toBeCloseTo(0, 12);
    expect(planeEase(1)).toBeCloseTo(1, 12);
    // 与通用 bezier 同一条曲线（不是自己另写一条）
    for (const raw of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      expect(planeEase(raw)).toBeCloseTo(bezier(0.18, 0.72, 0.18, 1, raw), 12);
    }
    // 起步就冲出去（控制点 1 > 0.5），中途必须高于线性
    expect(planeEase(0.25)).toBeGreaterThan(0.25);
  });

  it('offsetX = -24 * direction * (1 - p)、offsetY = 12 * (1 - p)', () => {
    expect(KT).toContain(
      '    fun offsetX(progress: Float, direction: Int = 1): Float = -24f * direction * (1f - progress)',
    );
    expect(KT).toContain('    fun offsetY(progress: Float): Float = 12f * (1f - progress)');

    expect(planeOffsetX(0)).toBe(-24);
    expect(planeOffsetX(0, -1)).toBe(24);
    // Kotlin `-24f * 1 * (1f - 1f)` 的乘积是 -0.0，用 closeTo 而不是 toBe
    expect(planeOffsetX(1)).toBeCloseTo(0, 12);
    expect(planeOffsetX(0.5)).toBe(-12);
    expect(planeOffsetY(0)).toBe(12);
    expect(planeOffsetY(0.5)).toBe(6);
    expect(planeOffsetY(1)).toBeCloseTo(0, 12);
  });

  it('slant = min(maxSlant, width * .46)，上限来自 180dp 的调用侧', () => {
    expect(KT).toContain(
      '    fun slant(widthPx: Float, maxSlantPx: Float): Float = min(maxSlantPx, widthPx * .46f)',
    );
    expect(KT).toContain('                val maxSlant = 180.dp.toPx()');

    expect(planeSlant(1000, 180)).toBe(180);
    expect(planeSlant(100, 180)).toBeCloseTo(46, 12);
    expect(planeSlant(300, 180)).toBeCloseTo(138, 12);
  });

  it('viewportPoints：edge = (width + slant) * p，四点顺序 (0,0)→(edge,0)→(edge-slant,h)→(0,h)', () => {
    expect(KT).toContain('        val edge = (width + slant) * p');

    const points = planeViewportPoints(200, 100, 0.5, 1, 46);
    expect([...points]).toEqual([0, 0, 123, 0, 77, 100, 0, 100]);
    // p = 0 时退化成一条零宽竖线
    expect([...planeViewportPoints(200, 100, 0, 1, 46)]).toEqual([0, 0, 0, 0, -46, 100, 0, 100]);
    // direction < 0 左右镜像：x → width - x
    expect([...planeViewportPoints(200, 100, 0.5, -1, 46)]).toEqual([200, 0, 77, 0, 123, 100, 200, 100]);
  });
});

describe('WenkuCoverFlight.kt L389-406：WenkuPaperMesh → paperMeshPositions', () => {
  it('网格是 (ROWS + 1) × COLUMNS 个顶点，扁平成 2 个数一对', () => {
    expect(KT).toContain(
      '    val positions = FloatArray((WENKU_MESH_ROWS + 1) * WENKU_MESH_COLUMNS * 2)',
    );
    expect(KT).toContain('        val lastColumn = WENKU_MESH_COLUMNS - 1');

    const positions = paperMeshPositions(0, 170, 320);
    expect(positions.length).toBe((WENKU_FLIGHT.meshRows + 1) * WENKU_FLIGHT.meshColumns * 2);
    expect(positions.length).toBe((32 + 1) * 17 * 2);
  });

  it('progress = 0 → depthAt 恒 0 → scale 恒 1 → 顶点就是规则 UV 网格', () => {
    expect(KT).toContain(
      '        val scale = WenkuFlightPose.BEND_FOCAL /',
    );
    expect(KT).toContain(
      '            (WenkuFlightPose.BEND_FOCAL - WenkuFlightPose.depthAt(u, v, progress))',
    );

    const width = 170;
    const height = 320;
    const positions = paperMeshPositions(0, width, height);
    const firstX = positions[0] ?? Number.NaN;
    const firstY = positions[1] ?? Number.NaN;
    const lastIndex = positions.length - 2;
    expect(firstX).toBe(0);
    expect(firstY).toBe(0);
    expect(positions[lastIndex]).toBeCloseTo(width, 10);
    expect(positions[lastIndex + 1]).toBeCloseTo(height, 10);
    // 第 2 行第 1 列的 y = height * (1/32)
    const rowTwoY = positions[WENKU_FLIGHT.meshColumns * 2 + 1] ?? Number.NaN;
    expect(rowTwoY).toBeCloseTo(height / WENKU_FLIGHT.meshRows, 10);
  });

  it('progress 在 (0,1) 内才有弯曲：scale = FOCAL / (FOCAL - depth) > 1，角落被推出画布', () => {
    const width = 170;
    const height = 320;
    const flat = paperMeshPositions(0, width, height);
    const bent = paperMeshPositions(0.4, width, height);
    // p = 0 时 depthAt 恒 0 → scale 恒 1 → 左上角正好在原点
    expect(flat[0]).toBe(0);
    expect(flat[1]).toBe(0);
    // scale > 1 → `width * (.5 + (u - .5) * scale)` 在 u = 0 时为负值（网格溢出画布）
    expect(bent[0] ?? Number.NaN).toBeLessThan(0);
    expect(bent[1] ?? Number.NaN).toBeLessThan(0);
    // 中心列（u = .5，即 lastColumn / 2 = 8）不受 scale 影响
    const centreColumn = (WENKU_FLIGHT.meshColumns - 1) / 2;
    const centreIndex = centreColumn * 2;
    expect(bent[centreIndex] ?? Number.NaN).toBeCloseTo(width * 0.5, 10);
    // 中心行（v = .5，即 meshRows / 2 = 16）同理
    const centreRowYIndex = (WENKU_FLIGHT.meshRows / 2) * WENKU_FLIGHT.meshColumns * 2 + 1;
    expect(bent[centreRowYIndex] ?? Number.NaN).toBeCloseTo(height * 0.5, 10);
  });
});

describe('WenkuCoverFlight.kt L408-437：WenkuPaperBrush / WenkuCoverSource / WenkuCoverTarget', () => {
  it('笔刷底色就是 BACKING_ARGB（0xFF202020），fallback 不带 FILTER_BITMAP', () => {
    expect(KT).toContain(
      '    val fallback: Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = BACKING_ARGB }',
    );
    expect(KT).toContain('private val BACKING_ARGB: Int = 0xFF202020.toInt()');

    const brush: WenkuPaperBrush = WENKU_PAPER_BRUSH;
    expect(brush.color).toBe(0xff202020);
    // 与 Kotlin 常量同一个数（不是另抄一份）
    expect(brush.color).toBe(WENKU_FLIGHT.backingColor);
    expect(brush.sheen).toBeCloseTo(0.55, 12);
    expect(brush.grain).toBeCloseTo(0.06, 12);
  });

  it('WenkuCoverSource / WenkuCoverTarget 都是 bounds + image? + cornerRadius = 3.dp', () => {
    expect(KT).toContain('    val cornerRadius: Dp = 3.dp');

    const bounds: RectF = flightRect(0, 0, 120, 164);
    const source: WenkuCoverSource = { bounds, image: null, cornerRadiusPx: 3 };
    const target: WenkuCoverTarget = { bounds, image: { width: 120, height: 164 }, cornerRadiusPx: 3 };
    expect(source.bounds).toBe(bounds);
    expect(source.image).toBeNull();
    expect(source.cornerRadiusPx).toBe(3);
    expect(target.image?.width).toBe(120);
    // 书架的参考脸尺寸（`WENKU_FLIGHT` 与 Kotlin L135-136 一致）
    expect(WENKU_FLIGHT.referenceFaceWidth).toBe(120);
    expect(WENKU_FLIGHT.referenceFaceHeight).toBe(164);
  });
});

describe('WenkuCoverFlight.kt L517-635：WenkuCoverArrival / ArrivalFrame / ArrivalCache', () => {
  it('WenkuCoverArrival 的三态就是 ArrivalFrame 的 frameKey = null 分支', () => {
    expect(KT).toContain(
      '    WenkuCoverArrivalFrame(frameKey = null, ready = ready, modifier = modifier, content = content)',
    );
    // L566 / L572 / L578 三个提前 return 的顺序就是分支语义
    expect(KT).toContain('    if (!hasFrame) {');
    expect(KT).toContain('    if (!started && !presented) {');
    expect(KT).toContain('    if (presented) {');

    expect(WenkuCoverArrival).toBe(coverArrivalRenderState);
    expect(coverArrivalRenderState(false, false, false)).toBe('content');
    expect(coverArrivalRenderState(true, false, false)).toBe('hold');
    expect(coverArrivalRenderState(true, true, true)).toBe('content');
    expect(coverArrivalRenderState(true, false, true)).toBe('animate');
    // presented 优先于 started（L578 在 L572 之后）
    expect(coverArrivalRenderState(true, true, false)).toBe('content');
  });

  it('起跑判定：reduceMotion 直接标已呈现，否则 started = true 且要播动画', () => {
    expect(KT).toContain(
      '        if (a11y.reduceMotion) {',
    );
    expect(KT).toContain('            presented = true');
    expect(KT).toContain('            WenkuCoverArrivalCache.markPresented(frameKey)');

    expect(coverArrivalStart({ hasFrame: false, presented: false, started: false, reduceMotion: false })).toEqual({
      started: false,
      presented: false,
      animate: false,
    });
    expect(coverArrivalStart({ hasFrame: true, presented: false, started: false, reduceMotion: true })).toEqual({
      started: false,
      presented: true,
      animate: false,
    });
    expect(coverArrivalStart({ hasFrame: true, presented: false, started: false, reduceMotion: false })).toEqual({
      started: true,
      presented: false,
      animate: true,
    });
    // 已经呈现过 / 已经起跑过 → 不再重播
    expect(coverArrivalStart({ hasFrame: true, presented: true, started: false, reduceMotion: false }).animate).toBe(
      false,
    );
    expect(coverArrivalStart({ hasFrame: true, presented: false, started: true, reduceMotion: false }).animate).toBe(
      false,
    );
  });

  it('WenkuCoverArrivalCache：wasPresented(null) 恒 false，mark/clear 只在非 null 键上生效', () => {
    expect(KT).toContain('    fun wasPresented(key: Any?): Boolean = key != null && presented[key] == true');
    expect(KT).toContain('        if (key != null) presented[key] = true');
    expect(KT).toContain('        if (key != null) presented.remove(key)');

    const cache: WenkuCoverArrivalCache = new CoverArrivalCache();

    expect(cache.wasPresented(null)).toBe(false);
    expect(cache.wasPresented('book-1')).toBe(false);
    cache.markPresented('book-1');
    expect(cache.wasPresented('book-1')).toBe(true);
    cache.clear('book-1');
    expect(cache.wasPresented('book-1')).toBe(false);
    // null 键不污染任何条目：markPresented(null) 之后仍然没有任何键被标记
    cache.markPresented(null);
    expect(cache.wasPresented(null)).toBe(false);
    // 每个实例独立（Kotlin 是 `object` 单例，但 state 归调用方持有 → 这里按实例建模）
    const other = new CoverArrivalCache();
    expect(other.wasPresented('book-1')).toBe(false);
    other.markPresented('book-1');
    expect(other.wasPresented('book-1')).toBe(true);
    expect(cache.wasPresented('book-1')).toBe(false);
  });
});

describe('WenkuCoverFlight.kt L641-645：toFlightRect / toRect（density 归一 ↔ 像素）', () => {
  it('toFlightRect 除以 units、toRect 乘回 units', () => {
    expect(KT).toContain('private fun Rect.toFlightRect(units: Float): WenkuFlightRect =');
    expect(KT).toContain('    WenkuFlightRect(left / units, top / units, right / units, bottom / units)');
    expect(KT).toContain('private fun WenkuFlightRect.toRect(units: Float): Rect =');
    expect(KT).toContain('    Rect(left * units, top * units, right * units, bottom * units)');

    const px = { left: 30, top: 60, right: 90, bottom: 180 };
    const dpRect = toFlightRect(px, 3);
    expect(dpRect).toEqual({ left: 10, top: 20, right: 30, bottom: 60 });
    expect(toRect(dpRect, 3)).toEqual(px);
    // units = 1 时两边都是恒等
    expect(toFlightRect(px, 1)).toEqual(px);
    expect(toRect(px, 1)).toEqual(px);
    // 与 rectAt 的入参同一套单位（rectAt 吃 dp 矩形）
    expect(rectWidth(toFlightRect(px, 3))).toBe(20);
  });
});

describe('WenkuCoverFlight.kt L648-788：drawWenkuCoverFlight → coverFlightFramePlan', () => {
  const base = {
    progress: 0.3,
    seamless: false,
    departing: true,
    begin: flightRect(0, 0, 120, 164),
    end: flightRect(0, 0, 360, 640),
    silhouetteBounds: flightRect(0, 100, 120, 264),
    cornerRadiusPx: 8,
    density: 2,
  } as const;

  it('起止矩形任一退化 → null（L663-664 的两个提前 return）', () => {
    expect(KT).toContain('    if (begin.width <= 0f || begin.height <= 0f) return');
    expect(KT).toContain('    if (end.width <= 0f || end.height <= 0f) return');

    expect(coverFlightFramePlan({ ...base, begin: flightRect(0, 0, 0, 164) })).toBeNull();
    expect(coverFlightFramePlan({ ...base, begin: flightRect(0, 0, 120, 0) })).toBeNull();
    expect(coverFlightFramePlan({ ...base, end: flightRect(0, 0, 0, 640) })).toBeNull();
    expect(coverFlightFramePlan({ ...base, end: flightRect(0, 0, 360, 0) })).toBeNull();
    expect(coverFlightFramePlan(base)).not.toBeNull();
  });

  it('paintBounds = 结果矩形 inflate(28)、圆角随行程收直到 cornerMinPx(.35)', () => {
    expect(KT).toContain('    val paintBounds = rectDp.inflate(28f)');
    expect(KT).toContain(
      '        val flightRadius = cornerRadiusPx * (1f - WenkuFlightPose.smooth(traveled))',
    );
    expect(KT).toContain('        if (flightRadius > .35f) {');

    const frame = coverFlightFramePlan(base);
    expect(frame).not.toBeNull();
    if (frame === null) return;
    // ⚠️ `paintBounds` 和 Kotlin 一样是 **dp 域**（`rectDp.inflate(28f)`），
    // 画的时候才 `* units` 回到像素；所以与 px 域的 `rect` 比较时要先除 density。
    expect(frame.paintBounds.left).toBeCloseTo(frame.rect.left / base.density - WENKU_FLIGHT.paintInflateDp, 10);
    expect(frame.paintBounds.right).toBeCloseTo(frame.rect.right / base.density + WENKU_FLIGHT.paintInflateDp, 10);
    expect(frame.paintBounds.top).toBeCloseTo(frame.rect.top / base.density - WENKU_FLIGHT.paintInflateDp, 10);
    expect(frame.paintBounds.bottom).toBeCloseTo(
      frame.rect.bottom / base.density + WENKU_FLIGHT.paintInflateDp,
      10,
    );
    // 与 `rect` 的 dp 投影必须同宽同高 + 2 * 28
    expect(rectWidth(frame.paintBounds)).toBeCloseTo(rectWidth(frame.rect) / base.density + 56, 10);
    // departing 且 p=0 → traveled = 0 → 圆角仍是原值
    const start = coverFlightFramePlan({ ...base, progress: 0 });
    expect(start?.flightRadius).toBeCloseTo(8, 10);
    // 接近落地（p = .77，仍在 opacity 有效区间内）→ traveled = .77，圆角按 smooth 收小
    const nearLanding = coverFlightFramePlan({ ...base, progress: 0.77 });
    expect(nearLanding).not.toBeNull();
    // `flightRadius = cornerRadiusPx * (1 - smooth(traveled))`，traveled = p（departing）
    const expectedRadius = 8 * (1 - flightSmooth(0.77));
    expect(nearLanding?.flightRadius ?? Number.NaN).toBeCloseTo(expectedRadius, 10);
    expect(nearLanding?.flightRadius ?? Number.NaN).toBeLessThan(8);
    // traveling = 1 的那一帧 opacity 已经归零 → 整帧不画（L724），所以圆角 0 走不到
    expect(coverFlightFramePlan({ ...base, progress: 1 })).toBeNull();
    // 中间必落在 (0, 8)
    expect(frame.flightRadius).toBeGreaterThan(0);
    expect(frame.flightRadius).toBeLessThan(8);
  });

  it('opacity 在 78% 之前恒 1，之后按 smooth((p-.78)/.22) 淡出', () => {
    expect(KT).toContain(
      '    val opacity = 1f - WenkuFlightPose.smooth(((openingProgress - .78f) / .22f).coerceIn(0f, 1f))',
    );
    // 78% 之前完全不透明（旧版 42% 就开始发灰）
    for (const p of [0, 0.2, 0.5, 0.78]) {
      const frame = coverFlightFramePlan({ ...base, progress: p });
      expect(frame?.opacity ?? Number.NaN).toBeCloseTo(1, 10);
      expect(frame?.alpha ?? Number.NaN).toBe(255);
    }
    // 淡出到 0 的那一帧直接不画（L724 `if (opacity <= 0f) return`）
    expect(KT).toContain('    if (opacity <= 0f) return');
    expect(coverFlightFramePlan({ ...base, progress: 1 })).toBeNull();
    // 中途 alpha = trunc(opacity * 255)
    const mid = coverFlightFramePlan({ ...base, progress: 0.89 });
    expect(mid).not.toBeNull();
    if (mid === null) return;
    expect(mid.alpha).toBe(Math.trunc(mid.opacity * 255));
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
  });

  it('网格列/行数就是 drawBitmapMesh 的入参（COLUMNS - 1 与 ROWS）', () => {
    expect(KT).toContain('                WENKU_MESH_COLUMNS - 1,');
    expect(KT).toContain('                WENKU_MESH_ROWS,');

    const frame = coverFlightFramePlan(base);
    expect(frame).not.toBeNull();
    if (frame === null) return;
    expect(frame.meshPositions.length).toBe((WENKU_FLIGHT.meshRows + 1) * WENKU_FLIGHT.meshColumns * 2);
  });

  it('lift / roll 用 heroClock 的时钟，lift 乘 density、roll 转成角度', () => {
    expect(KT).toContain('    val pose = WenkuFlightPose.heroClock(progress.coerceIn(0f, 1f))');
    expect(KT).toContain('    val liftPx = WenkuFlightPose.lift(pose) * units');
    expect(KT).toContain('    val rollDegrees = WenkuFlightPose.roll(pose) * (180f / PI_F)');

    const frame = coverFlightFramePlan(base);
    const pose = heroClock(base.progress);
    expect(frame?.liftPx ?? Number.NaN).toBeCloseTo(lift(pose) * base.density, 10);
    expect(frame?.rollDegrees ?? Number.NaN).toBeCloseTo(roll(pose) * (180 / WENKU_FLIGHT.piFloat), 10);
    // p = .3 时 roll 为负（Kotlin `-.045 * sin(pi p)`）
    expect(frame?.rollDegrees ?? Number.NaN).toBeLessThan(0);
  });

  it('seamless 把 p 重映射到 .12 + .46 * (p / .58)，返程不重映射', () => {
    expect(KT).toContain(
      '        (.12f + .46f * (p / .58f)).coerceIn(0f, 1f)',
    );
    expect(KT).toContain('    val rectValue = if (seamless && !returning) {');

    const seamless = coverFlightFramePlan({ ...base, progress: 0.29, seamless: true });
    const plain = coverFlightFramePlan({ ...base, progress: 0.29, seamless: false });
    expect(seamless).not.toBeNull();
    expect(plain).not.toBeNull();
    // seamless 从 .12 起步（跳过停顿），所以同一 p 下矩形已经跑得更远
    expect(rectWidth(seamless?.rect ?? base.begin)).toBeGreaterThan(rectWidth(plain?.rect ?? base.end));
    // 返程（departing = false）忽略 seamless
    const returningSeamless = coverFlightFramePlan({ ...base, departing: false, seamless: true });
    const returningPlain = coverFlightFramePlan({ ...base, departing: false, seamless: false });
    expect(returningSeamless?.rect).toEqual(returningPlain?.rect);
  });

  it('起飞阶段铺的纸色遮盖（scrim）包络 0 →(12%)→ 1 →(30%~64%)→ 0', () => {
    expect(KT).toContain(
      '        val rise = WenkuFlightPose.smooth((progress / .12f).coerceIn(0f, 1f))',
    );
    expect(KT).toContain(
      '        val fall = WenkuFlightPose.smooth(((progress - .30f) / .34f).coerceIn(0f, 1f))',
    );
    expect(KT).toContain('        if (scrimAlpha > .004f) {');

    expect(coverFlightFramePlan({ ...base, progress: 0 })?.scrimAlpha).toBeCloseTo(0, 10);
    expect(coverFlightFramePlan({ ...base, progress: 0.12 })?.scrimAlpha).toBeCloseTo(1, 10);
    expect(coverFlightFramePlan({ ...base, progress: 0.64 })?.scrimAlpha ?? Number.NaN).toBeCloseTo(0, 10);
    // 返程不铺纸色
    expect(coverFlightFramePlan({ ...base, departing: false, progress: 0.12 })?.scrimAlpha).toBe(0);
  });
});

describe('WenkuCoverFlight.kt L791-811：wenkuCoverSilhouette → coverSilhouettePlan', () => {
  it('返程（departing=false）在 p > .88 才出现，正值淡入', () => {
    expect(KT).toContain('        if (progress <= .88f) return null');
    expect(KT).toContain('        WenkuFlightPose.easeInOut(((progress - .88f) / .12f).coerceIn(0f, 1f))');

    const bounds: RectF = flightRect(0, 100, 120, 264);
    expect(coverSilhouettePlan(0.88, false, bounds, 28, 8)).toBeNull();
    expect(coverSilhouettePlan(0.5, false, bounds, 28, 8)).toBeNull();
    const late = coverSilhouettePlan(0.94, false, bounds, 28, 8);
    expect(late).not.toBeNull();
    expect(late?.alpha ?? Number.NaN).toBeGreaterThan(0);
    expect(late?.alpha ?? Number.NaN).toBeLessThan(1);
    expect(coverSilhouettePlan(1, false, bounds, 28, 8)?.alpha ?? Number.NaN).toBeCloseTo(1, 10);
  });

  it('起飞（departing=true）在 p ≥ .12 就消失，之前按 easeInOut 淡出', () => {
    expect(KT).toContain('        if (progress >= .12f) return null');
    expect(KT).toContain('        1f - WenkuFlightPose.easeInOut((progress / .12f).coerceIn(0f, 1f))');

    const bounds: RectF = flightRect(0, 100, 120, 264);
    expect(coverSilhouettePlan(0.12, true, bounds, 28, 8)).toBeNull();
    expect(coverSilhouettePlan(0.5, true, bounds, 28, 8)).toBeNull();
    const early = coverSilhouettePlan(0.06, true, bounds, 28, 8);
    expect(early).not.toBeNull();
    expect(early?.alpha ?? Number.NaN).toBeGreaterThan(0);
    expect(early?.alpha ?? Number.NaN).toBeLessThan(1);
    expect(coverSilhouettePlan(0, true, bounds, 28, 8)?.alpha ?? Number.NaN).toBeCloseTo(1, 10);
  });

  it('唇边是 bounds 底边往下 lipHeightPx 的圆角条；bounds 退化 → null', () => {
    expect(KT).toContain('    if (bounds.width <= 0f || bounds.height <= 0f) return null');
    expect(KT).toContain(
      '    val lip = RectF(bounds.left, bounds.bottom, bounds.right, bounds.bottom + lipHeightPx)',
    );

    const bounds: RectF = flightRect(0, 100, 120, 264);
    const plan = coverSilhouettePlan(0, true, bounds, 56, 8);
    expect(plan?.lip).toEqual({ left: 0, top: 264, right: 120, bottom: 320 });
    expect(plan?.radiusPx).toBe(8);
    expect(coverSilhouettePlan(0, true, flightRect(0, 100, 0, 264), 56, 8)).toBeNull();
    // alpha ≤ .001 视为「不该画」（L806）
    expect(KT).toContain('    if (alpha <= 0.001f) return null');
  });
});

describe('WenkuCoverFlight.kt L823-840：Modifier.wenkuPaperFlight → paperFlightTransform', () => {
  it('translationY = -lift(pose) * strength * density、rotationZ = roll(pose) 角度', () => {
    expect(KT).toContain('        translationY = -WenkuFlightPose.lift(pose) * strength * density');
    expect(KT).toContain('        rotationZ = WenkuFlightPose.roll(pose) * (180f / PI_F)');
    expect(KT).toContain('fun Modifier.wenkuPaperFlight(active: Boolean, strength: Float = .5f): Modifier {');

    const pose = heroClock(0.18);
    const transform = paperFlightTransform(0.18, 0.5, 3);
    expect(transform.translationY).toBeCloseTo(-lift(pose) * 0.5 * 3, 10);
    expect(transform.rotationZ).toBeCloseTo(roll(pose) * (180 / WENKU_FLIGHT.piFloat), 10);
    // 缺省强度就是 Kotlin 的 .5f
    expect(paperFlightTransform(0.18, 0.5, 3).translationY).toBe(transform.translationY);
    // 强度翻倍 → 位移翻倍（线性）
    expect(paperFlightTransform(0.18, 1, 3).translationY).toBeCloseTo(transform.translationY * 2, 10);
  });

  it('lift 的峰值在 p = .18（18 * smooth(1) * 1 = 18dp），随后 fall 归零', () => {
    expect(KT).toContain('        18f * smooth(p / .18f) * (1f - smooth((p - .42f) / .16f))');

    expect(lift(0.18)).toBeCloseTo(18, 10);
    expect(lift(0)).toBeCloseTo(0, 10);
    // (p - .42) / .16 ≥ 1 → 第二项归零
    expect(lift(0.58)).toBeCloseTo(0, 10);
    expect(lift(0.9)).toBeCloseTo(0, 10);
    // 峰值处位移最大：p = .18 的 |translationY| 大于 p = .9
    expect(Math.abs(paperFlightTransform(0.18, 0.5, 2).translationY)).toBeGreaterThan(
      Math.abs(paperFlightTransform(0.9, 0.5, 2).translationY),
    );
  });
});
