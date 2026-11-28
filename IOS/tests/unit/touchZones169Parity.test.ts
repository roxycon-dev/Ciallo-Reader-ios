/**
 * touchZones169Parity.test.ts —— Android 1.6.9 给 `ui/reader/TouchZones.kt` 新增的五个声明。
 *
 * Kotlin 权威（L66-107）：
 *   ```kotlin
 *   internal fun List<TouchZone>?.zoneAt(point: Offset, size: IntSize): TouchZone?   // L68-69
 *   internal fun TouchZone?.allowsNativeSwipe() = this == null || swipe == SwipeAction.PAGE  // L71
 *   internal enum class ZoneHandle(val x: Int, val y: Int) { TOP_LEFT(-1,-1), … }      // L73-83
 *   internal fun dragTouchZone(zone, handle, delta, snap): TouchZone                   // L85-101
 *   internal fun novelPageTap(x, width, edge): TouchAction                            // L102-107
 *   ```
 *
 * 为什么这五条值得逐值钉：
 *   · `zoneAt` 与 `zoneHit` 的**单位不同**（像素 vs 比例）—— 混用会让触控区整体偏到左上角；
 *   · `allowsNativeSwipe()` 的 `null` 必须放行，否则「没配自定义区」等于「全站禁滑动」；
 *   · `ZoneHandle.point()` 的 `edge = min(inset, span/2)` 是防 `coerceIn(min>max)` 崩溃的唯一一行；
 *   · `dragTouchZone` 的「整体平移」与「单边缩放」是两套完全不同的夹紧规则；
 *   · `novelPageTap` 的两侧边界开闭不对称（左 `<`、右 `>`）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  MIN_ZONE_EDGE,
  SWIPE_ACTION_LABELS,
  ZONE_HANDLES,
  ZONE_HANDLE_AXES,
  allowsNativeSwipe,
  createTouchZone,
  dragTouchZone,
  novelPageTap,
  zoneAt,
  zoneHandlePoint,
  zoneHit,
} from '@core/reader/touchZones';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/TouchZones.kt'),
  'utf8',
);

describe('TouchZones.kt L66-71：zoneAt / allowsNativeSwipe', () => {
  it('L68-69 `zoneAt` 吃像素坐标，内部除成比例再查', () => {
    expect(KT).toContain('internal fun List<TouchZone>?.zoneAt(point: Offset, size: IntSize): TouchZone? =');
    expect(KT).toContain('this?.let { TouchZone.hit(it, point.x / size.width.coerceAtLeast(1), point.y / size.height.coerceAtLeast(1)) }');

    const zone = createTouchZone('z', { left: 0.2, top: 0.3, right: 0.8, bottom: 0.7 });
    const size = { width: 1000, height: 2000 };
    // 比例 (0.5, 0.5) → 像素 (500, 1000)
    expect(zoneAt([zone], { x: 500, y: 1000 }, size)?.id).toBe('z');
    // 比例 (0.1, 0.5) 在左边之外
    expect(zoneAt([zone], { x: 100, y: 1000 }, size)).toBeNull();
    // 与 zoneHit 等价（同一比例）
    expect(zoneAt([zone], { x: 500, y: 1000 }, size)).toEqual(zoneHit([zone], 0.5, 0.5));
    // null / undefined 表示「没有自定义区」
    expect(zoneAt(null, { x: 500, y: 1000 }, size)).toBeNull();
    expect(zoneAt(undefined, { x: 500, y: 1000 }, size)).toBeNull();
  });

  it('L69 `coerceAtLeast(1)` 防除零（首帧 0 尺寸）', () => {
    const zone = createTouchZone('z', { left: 0, top: 0, right: 1, bottom: 1 });
    // 0 尺寸时除数是 1，坐标 0/1 = 0 → 落在左上角
    expect(zoneAt([zone], { x: 0, y: 0 }, { width: 0, height: 0 })?.id).toBe('z');
    // 不抛错（React 首帧就是 0×0）
    expect(() => zoneAt([zone], { x: 5, y: 5 }, { width: 0, height: 0 })).not.toThrow();
  });

  it('L71 `allowsNativeSwipe() = this == null || swipe == PAGE` —— null 必须放行', () => {
    expect(KT).toContain('internal fun TouchZone?.allowsNativeSwipe() = this == null || swipe == SwipeAction.PAGE');
    expect(allowsNativeSwipe(null)).toBe(true);
    expect(allowsNativeSwipe(createTouchZone('a', { swipe: 'PAGE' }))).toBe(true);
    expect(allowsNativeSwipe(createTouchZone('b', { swipe: 'NONE' }))).toBe(false);
    expect(allowsNativeSwipe(createTouchZone('c', { swipe: 'CONTROLS' }))).toBe(false);
    expect(allowsNativeSwipe(createTouchZone('d', { swipe: 'SETTINGS' }))).toBe(false);
  });
});

describe('TouchZones.kt L73-83：ZoneHandle 八向与 point()', () => {
  it('L74-75 八个手柄的 (x, y) 声明值逐位', () => {
    expect(KT).toContain('internal enum class ZoneHandle(val x: Int, val y: Int) {');
    expect(KT).toContain('TOP_LEFT(-1, -1), TOP(0, -1), TOP_RIGHT(1, -1), RIGHT(1, 0),');
    expect(KT).toContain('BOTTOM_RIGHT(1, 1), BOTTOM(0, 1), BOTTOM_LEFT(-1, 1), LEFT(-1, 0);');

    expect([...ZONE_HANDLES]).toEqual([
      'TOP_LEFT', 'TOP', 'TOP_RIGHT', 'RIGHT', 'BOTTOM_RIGHT', 'BOTTOM', 'BOTTOM_LEFT', 'LEFT',
    ]);
    expect(ZONE_HANDLE_AXES.TOP_LEFT).toEqual([-1, -1]);
    expect(ZONE_HANDLE_AXES.TOP).toEqual([0, -1]);
    expect(ZONE_HANDLE_AXES.TOP_RIGHT).toEqual([1, -1]);
    expect(ZONE_HANDLE_AXES.RIGHT).toEqual([1, 0]);
    expect(ZONE_HANDLE_AXES.BOTTOM_RIGHT).toEqual([1, 1]);
    expect(ZONE_HANDLE_AXES.BOTTOM).toEqual([0, 1]);
    expect(ZONE_HANDLE_AXES.BOTTOM_LEFT).toEqual([-1, 1]);
    expect(ZONE_HANDLE_AXES.LEFT).toEqual([-1, 0]);
  });

  it('L77-82 point()：`-1` 取 low、`1` 取 high、`0` 取中点，再夹到 [edge, span-edge]', () => {
    expect(KT).toContain('fun point(zone: TouchZone, size: Size, inset: Float): Offset {');
    expect(KT).toContain('val edge = inset.coerceAtMost(span / 2f)');
    expect(KT).toContain('val value = when (direction) { -1 -> low; 1 -> high; else -> (low + high) / 2f }');
    expect(KT).toContain('return (value * span).coerceIn(edge, span - edge)');

    const zone = createTouchZone('z', { left: 0.2, top: 0.3, right: 0.8, bottom: 0.7 });
    const size = { width: 1000, height: 1000 };
    // TOP_LEFT → (0.2, 0.3) × 1000 = (200, 300)
    expect(zoneHandlePoint('TOP_LEFT', zone, size, 0)).toEqual({ x: 200, y: 300 });
    // BOTTOM_RIGHT → (800, 700)
    expect(zoneHandlePoint('BOTTOM_RIGHT', zone, size, 0)).toEqual({ x: 800, y: 700 });
    // RIGHT → x 取 right，y 取中点 (0.5) → 500
    expect(zoneHandlePoint('RIGHT', zone, size, 0)).toEqual({ x: 800, y: 500 });
    // TOP → x 取中点 500，y 取 top 300
    expect(zoneHandlePoint('TOP', zone, size, 0)).toEqual({ x: 500, y: 300 });
  });

  it('L78 `edge = inset.coerceAtMost(span / 2f)` —— 视口比手柄窄也不崩', () => {
    // inset 20 但 span 只有 30 → edge = 15，落点夹到 [15, 15] = 15
    const zone = createTouchZone('z', { left: 0, top: 0, right: 1, bottom: 1 });
    const point = zoneHandlePoint('TOP_LEFT', zone, { width: 30, height: 30 }, 20);
    expect(point).toEqual({ x: 15, y: 15 });
    // 正常情况按 inset 夹
    const wide = zoneHandlePoint('TOP_LEFT', zone, { width: 100, height: 100 }, 12);
    expect(wide).toEqual({ x: 12, y: 12 });
  });
});

describe('TouchZones.kt L85-101：dragTouchZone 两套夹紧规则', () => {
  const zone = createTouchZone('z', { left: 0.2, top: 0.3, right: 0.8, bottom: 0.7 });
  const noSnap = { x: 0, y: 0 };

  it('L88 `handle == null` → 整体平移，四边同步且各自不越 0..1', () => {
    expect(KT).toContain('if (handle == null) {');
    expect(KT).toContain('val dx = delta.x.coerceIn(-zone.left, 1f - zone.right)');
    expect(KT).toContain('val dy = delta.y.coerceIn(-zone.top, 1f - zone.bottom)');

    const moved = dragTouchZone(zone, null, { x: 0.1, y: 0.1 }, noSnap);
    expect(moved.left).toBeCloseTo(0.3, 10);
    expect(moved.right).toBeCloseTo(0.9, 10);
    expect(moved.top).toBeCloseTo(0.4, 10);
    expect(moved.bottom).toBeCloseTo(0.8, 10);
    // 宽高不变（平移不改尺寸）
    expect(moved.right - moved.left).toBeCloseTo(0.6, 10);
    expect(moved.bottom - moved.top).toBeCloseTo(0.4, 10);

    // 往右撞墙：dx 被 `1 - right = 0.2` 夹住
    const clamped = dragTouchZone(zone, null, { x: 1, y: 0 }, noSnap);
    expect(clamped.right).toBeCloseTo(1, 10);
    expect(clamped.left).toBeCloseTo(0.4, 10);
    // 往左撞墙
    const left = dragTouchZone(zone, null, { x: -1, y: 0 }, noSnap);
    expect(left.left).toBeCloseTo(0, 10);
  });

  it('L91-100 有手柄 → 只动被抓的边，且不能挤到 MIN_ZONE_EDGE 以下', () => {
    expect(KT).toContain('left = if (handle.x < 0) nearStart((zone.left + delta.x).coerceIn(0f, (zone.right - minimum).coerceAtLeast(0f)), snap.x) else zone.left,');
    expect(KT).toContain('right = if (handle.x > 0) nearEnd((zone.right + delta.x).coerceIn((zone.left + minimum).coerceAtMost(1f), 1f), snap.x) else zone.right,');

    // 只动左边
    const leftEdge = dragTouchZone(zone, 'TOP_LEFT', { x: 0.05, y: 0 }, noSnap);
    expect(leftEdge.left).toBeCloseTo(0.25, 10);
    expect(leftEdge.right).toBeCloseTo(0.8, 10);   // 右边不动
    expect(leftEdge.top).toBeCloseTo(0.3, 10);     // 上边随 handle.y = -1 动
    expect(leftEdge.bottom).toBeCloseTo(0.7, 10);  // 下边不动

    // 只动右边
    const rightEdge = dragTouchZone(zone, 'RIGHT', { x: -0.05, y: 0 }, noSnap);
    expect(rightEdge.right).toBeCloseTo(0.75, 10);
    expect(rightEdge.left).toBeCloseTo(0.2, 10);
    expect(rightEdge.top).toBeCloseTo(0.3, 10);
    expect(rightEdge.bottom).toBeCloseTo(0.7, 10);

    // 把左边往右推过头 → 夹在 `right - MIN_ZONE_EDGE`
    const squashed = dragTouchZone(zone, 'TOP_LEFT', { x: 5, y: 0 }, noSnap);
    expect(squashed.left).toBeCloseTo(zone.right - MIN_ZONE_EDGE, 10);
    expect(MIN_ZONE_EDGE).toBe(0.08);

    // 把右边往左推过头 → 夹在 `left + MIN_ZONE_EDGE`
    const squashed2 = dragTouchZone(zone, 'BOTTOM_RIGHT', { x: -5, y: 0 }, noSnap);
    expect(squashed2.right).toBeCloseTo(zone.left + MIN_ZONE_EDGE, 10);
  });

  it('L87-88 nearStart / nearEnd：落点进 snap 阈值就吸附到 0 / 1', () => {
    expect(KT).toContain('fun nearStart(value: Float, threshold: Float) = if (value <= threshold) 0f else value');
    expect(KT).toContain('fun nearEnd(value: Float, threshold: Float) = if (value >= 1f - threshold) 1f else value');

    // 左边界拖到 0.1，snap 0.15 → 吸附到 0
    const snapped = dragTouchZone(zone, 'TOP_LEFT', { x: -0.1, y: 0 }, { x: 0.15, y: 0.15 });
    expect(snapped.left).toBe(0);
    // 0.2 不在 0.15 内 → 保持 0.1
    const notSnapped = dragTouchZone(zone, 'TOP_LEFT', { x: -0.1, y: 0 }, { x: 0.05, y: 0.05 });
    expect(notSnapped.left).toBeCloseTo(0.1, 10);
    // 右边界拖到 0.95，snap 0.1 → 吸附到 1
    const rightSnapped = dragTouchZone(zone, 'RIGHT', { x: 0.15, y: 0 }, { x: 0.1, y: 0.1 });
    expect(rightSnapped.right).toBe(1);
    // snap = 0 时永不吸附
    const noSnapAtAll = dragTouchZone(zone, 'RIGHT', { x: 0.15, y: 0 }, noSnap);
    expect(noSnapAtAll.right).toBeCloseTo(0.95, 10);
  });

  it('不修改入参（返回新对象）', () => {
    dragTouchZone(zone, null, { x: 0.1, y: 0.1 }, noSnap);
    expect(zone.left).toBeCloseTo(0.2, 10);
    expect(zone.right).toBeCloseTo(0.8, 10);
  });
});

describe('TouchZones.kt L102-107：novelPageTap 裸三分区', () => {
  it('L102-107 原文逐字（左 `<`、右 `>`，边界上的点算中间）', () => {
    expect(KT).toContain('internal fun novelPageTap(x: Float, width: Int, edge: Float): TouchAction = when {');
    expect(KT).toContain('x < width * edge -> TouchAction.PREVIOUS');
    expect(KT).toContain('x > width * (1f - edge) -> TouchAction.NEXT');
    expect(KT).toContain('else -> TouchAction.CONTROLS');

    const width = 1000;
    const edge = 0.25;
    // 左边界内
    expect(novelPageTap(0, width, edge)).toBe('PREVIOUS');
    expect(novelPageTap(249, width, edge)).toBe('PREVIOUS');
    // 正好落在 250（= width*edge）→ 中间（`<` 不含）
    expect(novelPageTap(250, width, edge)).toBe('CONTROLS');
    expect(novelPageTap(500, width, edge)).toBe('CONTROLS');
    // 正好落在 750（= width*(1-edge)）→ 中间（`>` 不含）
    expect(novelPageTap(750, width, edge)).toBe('CONTROLS');
    expect(novelPageTap(751, width, edge)).toBe('NEXT');
    expect(novelPageTap(999, width, edge)).toBe('NEXT');
  });

  it('edge 为 0 时三区退化（左右都收不到，全归中间）', () => {
    expect(novelPageTap(0, 1000, 0)).toBe('CONTROLS');
    expect(novelPageTap(999, 1000, 0)).toBe('CONTROLS');
    expect(novelPageTap(500, 1000, 0)).toBe('CONTROLS');
  });

  it('edge 为 0.5 时中间区消失（x=500 仍算中间，其余左右）', () => {
    expect(novelPageTap(499, 1000, 0.5)).toBe('PREVIOUS');
    expect(novelPageTap(500, 1000, 0.5)).toBe('CONTROLS');
    expect(novelPageTap(501, 1000, 0.5)).toBe('NEXT');
  });
});

describe('TouchZones.kt L18-21：1.6.9 的两处文案改动', () => {
  it('NONE / PAGE 的措辞改成描述「手势归属」而不是结果', () => {
    expect(KT).toContain('NONE("禁用此区滑动"), PAGE("跟随阅读模式"), CONTROLS("呼出状态栏"), SETTINGS("打开设置");');
    expect(SWIPE_ACTION_LABELS.NONE).toBe('禁用此区滑动');
    expect(SWIPE_ACTION_LABELS.PAGE).toBe('跟随阅读模式');
    expect(SWIPE_ACTION_LABELS.CONTROLS).toBe('呼出状态栏');
    expect(SWIPE_ACTION_LABELS.SETTINGS).toBe('打开设置');
  });

  it('L56 缺失 / 未知 swipe 的回退值从 NONE 改成 PAGE', () => {
    expect(KT).toContain('swipe = SwipeAction.entries.firstOrNull { it.name == o.optString("swipe") } ?: SwipeAction.PAGE,');
    // 与 `TouchZone.swipe` 的默认值一致（L28 `val swipe: SwipeAction = SwipeAction.PAGE`）
    expect(KT).toContain('val swipe: SwipeAction = SwipeAction.PAGE,');
    expect(createTouchZone('x').swipe).toBe('PAGE');
  });
});
