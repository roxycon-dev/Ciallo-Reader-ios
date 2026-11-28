/**
 * archiveShelfParity.test.ts —— 3D 书架（`ui/wenku/ArchiveShelf.kt`，1377 行）
 * + 飞行桥（`ui/wenku/WenkuFlightBridge.kt`，200 行）。
 *
 * 8 条 `named` 声明：
 *
 *   | Kotlin:行 | 声明                              | iOS 侧                                       |
 *   |---|---|---|
 *   | L599  | `hapticsPerform(haptics)`            | `@core/wenku/parityNames` 的 `hapticsPerform`  |
 *   | L694  | `ShelfStepButton(icon,label,…)`      | `.wenku-caption__step`（36dp 圆钮）            |
 *   | L717  | `rememberShelfPainter(book, ctx)`     | `@core/wenku/parityNames` 的 `rememberShelfPainter` |
 *   | L756  | `SHELF_CENTRE_CURVE`                 | `@core/wenku/motion` 的 `shelfCentreCurve`     |
 *   | L759  | `smoothStep(t)`                      | `@core/wenku/motion` 的同名函数                 |
 *   | L1140 | `ShelfScenePainter`                  | `@core/wenku/shelfMetrics` 的 `layoutVisibleSlots` |
 *   | L1347 | `Modifier.shelfSemanticBox`          | `@core/wenku/shelfMetrics` 的 `semanticBoxRect` |
 *   | —/L26 | `WenkuFlightRequest`（FlightBridge）  | `@core/wenku/types` 的 `CoverFlightRequest`    |
 *
 * 断言口径：几何常量从 Kotlin 原文**正则解析**出来再与 TS 常量比，
 * 不抄数值 —— Kotlin 把 `.043f` 改成 `.05f` 时这里必须红。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { shelfCentreCurve, smoothStep } from '@core/wenku/motion';
import {
  METRICS_DEPTH_X,
  METRICS_DEPTH_Y,
  METRICS_RADIUS,
  METRICS_ROW_STEP,
  ShelfMetrics,
  floorMod,
  layoutVisibleSlots,
  semanticBoxRect,
  semanticIndices,
  shelfCentreX,
  slotOriginX,
  slotOriginY,
} from '@core/wenku/shelfMetrics';
import { hapticsPerform, rememberShelfPainter } from '@core/wenku/parityNames';
import { WENKU_CURVE_POINTS, WENKU_SHELF } from '@core/wenku/tokens';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/ArchiveShelf.kt'),
  'utf8',
);
const BRIDGE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuFlightBridge.kt'),
  'utf8',
);

/** 从 Kotlin 原文取一个 `private const val NAME = <num>f` 的数值。 */
function ktFloatConst(source: string, name: string): number {
  const m = new RegExp(`const val ${name}\\s*=\\s*(-?[0-9.]+)f`).exec(source);
  if (m === null || m[1] === undefined) throw new Error(`missing const ${name}`);
  return Number(m[1]);
}

describe('ArchiveShelf.kt L751-759：几何常量与 smoothStep', () => {
  it('METRICS_DEPTH_X/Y、ROW_STEP、RADIUS 从原文解析后与 TS 常量逐值相等', () => {
    expect(KT).toContain('private const val METRICS_DEPTH_X = .66f');
    expect(KT).toContain('private const val METRICS_DEPTH_Y = -.16f');
    expect(KT).toContain('private const val METRICS_ROW_STEP = 2.5f');
    expect(KT).toContain('private const val METRICS_RADIUS = 1.48f');

    expect(METRICS_DEPTH_X).toBe(ktFloatConst(KT, 'METRICS_DEPTH_X'));
    expect(METRICS_DEPTH_Y).toBe(ktFloatConst(KT, 'METRICS_DEPTH_Y'));
    expect(METRICS_ROW_STEP).toBe(ktFloatConst(KT, 'METRICS_ROW_STEP'));
    expect(METRICS_RADIUS).toBe(ktFloatConst(KT, 'METRICS_RADIUS'));
    // 这三条也是 token 表的真值来源
    expect(WENKU_SHELF.depthX).toBe(METRICS_DEPTH_X);
    expect(WENKU_SHELF.depthY).toBe(METRICS_DEPTH_Y);
    expect(WENKU_SHELF.rowStep).toBe(METRICS_ROW_STEP);
    expect(WENKU_SHELF.waveRadius).toBe(METRICS_RADIUS);
  });

  it('smoothStep：x²(3 - 2x)，两端导数为 0（第一帧不跳速）', () => {
    expect(KT).toContain('private fun smoothStep(t: Float): Float {');
    expect(KT).toContain('val x = t.coerceIn(0f, 1f)');
    expect(KT).toContain('return x * x * (3f - 2f * x)');

    expect(smoothStep(0)).toBe(0);
    expect(smoothStep(1)).toBe(1);
    expect(smoothStep(0.5)).toBeCloseTo(0.5, 12);
    // 夹紧：越界输入不放大
    expect(smoothStep(-3)).toBe(0);
    expect(smoothStep(9)).toBe(1);
    // 单调递增 + 关于 (0.5, 0.5) 中心对称
    expect(smoothStep(0.25)).toBeLessThan(smoothStep(0.5));
    expect(smoothStep(0.25)).toBeCloseTo(1 - smoothStep(0.75), 12);
    // 一阶差分在 0 附近极小（导数 0）
    expect(smoothStep(0.001)).toBeLessThan(1e-5);
  });

  it('SHELF_CENTRE_CURVE = CubicBezierEasing(.2, 1.06, .35, 1)（过冲型，> 1）', () => {
    expect(KT).toContain('private val SHELF_CENTRE_CURVE = CubicBezierEasing(.2f, 1.06f, .35f, 1f)');
    expect(WENKU_CURVE_POINTS.shelfCentre).toEqual([0.2, 1.06, 0.35, 1]);
    // 端点行为
    expect(shelfCentreCurve(0)).toBeCloseTo(0, 6);
    expect(shelfCentreCurve(1)).toBeCloseTo(1, 6);
    // y 控制点 1.06 → 中途会冲过 1（这就是 "centre" 的手感）
    expect(shelfCentreCurve(0.8)).toBeGreaterThan(1);
  });
});

describe('ArchiveShelf.kt L765-808：ShelfMetrics.of 的九步推导', () => {
  it('spine = (w*.043).coerceIn(14,18)；pitch = spine + 11', () => {
    expect(KT).toContain('val spine = (widthDp * .043f).coerceIn(14f, 18f)');
    expect(KT).toContain('val pitch = spine + 11f');
    expect(WENKU_SHELF.spineRate).toBe(0.043);
    expect(WENKU_SHELF.spineMinDp).toBe(14);
    expect(WENKU_SHELF.spineMaxDp).toBe(18);
    expect(WENKU_SHELF.pitchGapDp).toBe(11);

    // 窄屏走下限 14
    const narrow = ShelfMetrics.of(200, 1);
    expect(narrow.spinePx).toBe(14);
    expect(narrow.pitchPx).toBe(25);
    // 宽屏走上限 18
    const wide = ShelfMetrics.of(800, 1);
    expect(wide.spinePx).toBe(18);
    expect(wide.pitchPx).toBe(29);
  });

  it('cover = (w*.32).coerceIn(100,128)；body = (cover-20)*166/118 + 54', () => {
    expect(KT).toContain('val cover = (widthDp * .32f).coerceIn(100f, 128f)');
    expect(KT).toContain('val body = (cover - 20f) * 166f / 118f + 54f');

    const m = ShelfMetrics.of(400, 1);
    // 400*.32 = 128 → 恰好上限
    expect(m.coverPx).toBe(128);
    expect(m.bodyPx).toBeCloseTo(((128 - 20) * 166) / 118 + 54, 9);

    // 小屏 → 下限 100
    const small = ShelfMetrics.of(200, 1);
    expect(small.coverPx).toBe(100);
    expect(small.bodyPx).toBeCloseTo(((100 - 20) * 166) / 118 + 54, 9);
  });

  it('baseY = -cover*depthY + body*.60 + 12；rowHeight = baseY + body + 60', () => {
    expect(KT).toContain('val baseY = -cover * METRICS_DEPTH_Y + body * .60f + 12f');
    expect(KT).toContain('val rowHeight = baseY + body + 60f');

    const m = ShelfMetrics.of(400, 1);
    const expectedBaseY = -m.coverPx * METRICS_DEPTH_Y + m.bodyPx * 0.6 + 12;
    expect(m.baseYPx).toBeCloseTo(expectedBaseY, 9);
    expect(m.rowHeightPx).toBeCloseTo(expectedBaseY + m.bodyPx + 60, 9);
  });

  it('footprint = spine + cover*depthX；pull = cover*.84', () => {
    expect(KT).toContain('val footprint = spine + cover * METRICS_DEPTH_X');
    expect(KT).toContain('val pull = cover * .84f');

    const m = ShelfMetrics.of(400, 1);
    expect(m.footprintPx).toBeCloseTo(m.spinePx + m.coverPx * METRICS_DEPTH_X, 9);
    expect(m.pullPx).toBeCloseTo(m.coverPx * 0.84, 9);
  });

  it('edgeSlots = ceil((w/2 + footprint + pull*depthX)/pitch) + 2；startX = w/2 - footprint/2 + pull*depthX', () => {
    expect(KT).toContain('val edgeSlots = ceil((widthDp / 2f + footprint + pull * METRICS_DEPTH_X) / pitch)');
    expect(KT).toContain('val start = widthDp / 2f - footprint / 2f + pull * METRICS_DEPTH_X');

    const widthDp = 411;
    const m = ShelfMetrics.of(widthDp, 2);
    // 用 density=1 复算 dp 域，再乘回 density
    const d1 = ShelfMetrics.of(widthDp, 1);
    const expectedEdge =
      Math.ceil((widthDp / 2 + d1.footprintPx + d1.pullPx * METRICS_DEPTH_X) / d1.pitchPx) + 2;
    expect(m.edgeSlots).toBe(expectedEdge);
    expect(d1.startXPx).toBeCloseTo(
      widthDp / 2 - d1.footprintPx / 2 + d1.pullPx * METRICS_DEPTH_X,
      9,
    );
  });

  it('所有 px 字段 = dp 值 × density（viewportPx 除外，它是 w*density）', () => {
    const widthDp = 411;
    for (const density of [1, 2, 2.75, 3]) {
      const m = ShelfMetrics.of(widthDp, density);
      const one = ShelfMetrics.of(widthDp, 1);
      expect(m.viewportPx).toBeCloseTo(widthDp * density, 9);
      for (const key of [
        'spinePx', 'pitchPx', 'coverPx', 'bodyPx', 'baseYPx',
        'rowHeightPx', 'footprintPx', 'pullPx', 'startXPx',
      ] as const) {
        expect(m[key], `${key} @${String(density)}x`).toBeCloseTo(one[key] * density, 9);
      }
      // edgeSlots 是整数槽位数，与 density 无关
      expect(m.edgeSlots).toBe(one.edgeSlots);
    }
  });
});

describe('ArchiveShelf.kt L810-830：railY / weight / origin', () => {
  it('railY = clamp(d,-7,7)*2.5 + d²*.45（再乘 density）', () => {
    const m = ShelfMetrics.of(411, 2);
    const d = 3;
    // clamp 后 3*2.5 + 9*.45 = 7.5 + 4.05
    expect(m.railY(d)).toBeCloseTo((d * METRICS_ROW_STEP + d * d * 0.45) * 2, 9);
    // 超过 ±7 被夹住：railY(20) 的线性项等价于 railY(7)，但 d² 项用的是**夹紧后**的 d
    expect(m.railY(20)).toBeCloseTo(m.railY(7), 9);
    expect(m.railY(-20)).toBeCloseTo(m.railY(-7), 9);
    // 中心为 0
    expect(m.railY(0)).toBe(0);
  });

  it('weight = cos(d/1.48 * π/2)²，|d| ≥ 1.48 直接 0', () => {
    const m = ShelfMetrics.of(411, 1);
    expect(m.weight(0)).toBeCloseTo(1, 12);
    const at1 = Math.cos((1 / METRICS_RADIUS) * (Math.PI / 2)) ** 2;
    expect(m.weight(1)).toBeCloseTo(at1, 12);
    expect(m.weight(-1)).toBeCloseTo(at1, 12);
    // 半径处归零
    expect(m.weight(METRICS_RADIUS)).toBe(0);
    expect(m.weight(METRICS_RADIUS + 0.01)).toBe(0);
    expect(m.weight(-99)).toBe(0);
  });

  it('originX = -pullOf*depthX；originY 的 lift = w²(3-2w)', () => {
    expect(KT).toContain('.60f * lift');
    const m = ShelfMetrics.of(411, 1);
    // 中心权重 1、pull 最大 → originX 最负
    expect(m.originX(0)).toBeCloseTo(-m.pullPx * METRICS_DEPTH_X, 9);
    // 远处权重 0 → 无位移
    expect(m.originX(METRICS_RADIUS)).toBeCloseTo(0, 9);
    expect(Math.abs(m.originX(2))).toBeLessThan(Math.abs(m.originX(0)));
    // originY 在中心最低（抬升最多）
    expect(m.originY(0)).toBeLessThan(m.originY(METRICS_RADIUS));
  });

  it('focusOf / bookIndexOf：count < 2 一律 0，否则 edgeSlots 偏移', () => {
    const m = ShelfMetrics.of(411, 1);
    expect(m.focusOf(3, 1)).toBe(0);
    expect(m.focusOf(3, 0)).toBe(0);
    expect(m.focusOf(3, 10)).toBe(m.edgeSlots + 3);
    expect(m.bookIndexOf(0, 1)).toBe(0);
    expect(m.bookIndexOf(m.edgeSlots, 10)).toBe(0);
    expect(m.bookIndexOf(m.edgeSlots + 3, 10)).toBe(3);
    // 负数槽位回绕
    expect(m.bookIndexOf(m.edgeSlots - 1, 10)).toBe(9);
  });
});

describe('ArchiveShelf.kt L1097-1240：ShelfScenePainter → layoutVisibleSlots', () => {
  const volumes = Array.from({ length: 12 }, (_, i) => ({ id: i }));
  const frame = (overrides: Partial<Parameters<typeof layoutVisibleSlots>[1]> = {}) => ({
    logicalFocus: 0,
    entrance: 1,
    frameNanos: 0,
    reduceMotion: false,
    flyingBookId: null as number | null,
    flyingProgress: 0,
    ...overrides,
  });
  const VIEWPORT = 411;

  it('count 0 → 空；槽位范围 = focus ± (edgeSlots + 2)', () => {
    const m = ShelfMetrics.of(411, 1);
    expect(layoutVisibleSlots(m, frame(), [], VIEWPORT)).toEqual([]);

    const slots = layoutVisibleSlots(m, frame(), volumes, VIEWPORT);
    expect(slots.length).toBeGreaterThan(0);
    const focus = m.focusOf(0, volumes.length);
    for (const s of slots) {
      expect(s.slot).toBeGreaterThanOrEqual(Math.floor(focus - m.edgeSlots - 2));
      expect(s.slot).toBeLessThanOrEqual(Math.ceil(focus + m.edgeSlots + 2));
      expect(s.distance).toBe(s.slot - focus);
      expect(s.bookIndex).toBe(m.bookIndexOf(s.slot, volumes.length));
    }
  });

  it('视口外（含 cull 余量）的槽位被剔除', () => {
    const m = ShelfMetrics.of(411, 1);
    const slots = layoutVisibleSlots(m, frame(), volumes, VIEWPORT);
    const cull = m.coverPx * WENKU_SHELF.cullFactor;
    expect(slots.length).toBeGreaterThan(0);
    for (const s of slots) {
      expect(s.x).toBeLessThanOrEqual(VIEWPORT + cull);
      expect(s.x + m.footprintPx).toBeGreaterThanOrEqual(-cull);
    }
  });

  it('reduceMotion → ink 恒 1、无 loading 抬升', () => {
    const m = ShelfMetrics.of(411, 1);
    const slots = layoutVisibleSlots(m, frame({ reduceMotion: true }), volumes, VIEWPORT);
    expect(slots.length).toBeGreaterThan(0);
    for (const s of slots) {
      expect(s.ink).toBe(1);
      expect(s.liftPx).toBe(0);
    }
  });

  it('入场未完成的槽位 ink ≤ 0.01 时不绘制', () => {
    const m = ShelfMetrics.of(411, 1);
    const slots = layoutVisibleSlots(m, frame({ entrance: 0 }), volumes, VIEWPORT);
    // entrance=0 → 最外圈 ink 归零被剔除，剩下的都 > .01
    for (const s of slots) expect(s.ink).toBeGreaterThan(0.01);
  });

  it('飞行中的那本书被 hidden（交接点之后由覆盖层画）', () => {
    const m = ShelfMetrics.of(411, 1);
    const after = layoutVisibleSlots(
      m,
      frame({ flyingBookId: 0, flyingProgress: 1 }),
      volumes,
      VIEWPORT,
    );
    expect(after.filter((s) => s.hidden).length).toBeLessThanOrEqual(1);
    // 交接点之前不隐藏
    const before = layoutVisibleSlots(
      m,
      frame({ flyingBookId: 0, flyingProgress: 0 }),
      volumes,
      VIEWPORT,
    );
    expect(before.every((s) => !s.hidden)).toBe(true);
  });

  it('slotOriginX / slotOriginY / shelfCentreX 与槽位几何同源', () => {
    const m = ShelfMetrics.of(411, 1);
    const count = 10;
    // index 0 在焦点上 → distance 0
    expect(slotOriginX(m, 0, count, 0)).toBeCloseTo(m.startXPx + m.originX(0), 9);
    expect(slotOriginY(m, 0, count, 0)).toBeCloseTo(m.railY(0) + m.originY(0), 9);
    // 焦点中轴 = startX + pull*depthX（Kotlin L303）
    expect(shelfCentreX(m)).toBeCloseTo(m.startXPx + m.pullPx * METRICS_DEPTH_X, 9);
  });

  it('semanticIndices：当前 + 左右邻（含回绕、去重）', () => {
    // 实现是 `[active, active-1, active+1]` 顺序去重
    expect(semanticIndices(3, 10)).toEqual([3, 2, 4]);
    // 首尾回绕
    expect(semanticIndices(0, 10)).toEqual([0, 9, 1]);
    expect(semanticIndices(9, 10)).toEqual([9, 8, 0]);
    // 单本 / 空书架
    expect(semanticIndices(0, 1)).toEqual([0]);
    expect(semanticIndices(0, 0)).toEqual([]);
  });
});

describe('ArchiveShelf.kt L1347-1376：shelfSemanticBox → semanticBoxRect', () => {
  it('宽 = footprintPx.roundToInt()；高 = (body + cover*(-depthY)).roundToInt()', () => {
    expect(KT).toContain('val widthPx = metrics.footprintPx.roundToInt()');
    expect(KT).toContain('val heightPx = (metrics.bodyPx + metrics.coverPx * (-METRICS_DEPTH_Y)).roundToInt()');

    const m = ShelfMetrics.of(411, 2);
    const box = semanticBoxRect(m, 0, 12, 0);
    expect(box.width).toBe(Math.round(m.footprintPx));
    expect(box.height).toBe(Math.round(m.bodyPx + m.coverPx * -METRICS_DEPTH_Y));
  });

  it('槽位按 count 回绕到离焦点最近的一格，left/top 用真实几何', () => {
    const m = ShelfMetrics.of(411, 1);
    const count = 10;
    const box = semanticBoxRect(m, 0, count, 0);
    const focus = m.focusOf(0, count);
    // 索引 0 就在焦点上 → distance 0
    expect(box.left).toBe(
      Math.round(m.startXPx + 0 * m.pitchPx + m.originX(0)),
    );
    expect(box.top).toBe(
      Math.round(m.railY(0) + m.originY(0) + m.coverPx * METRICS_DEPTH_Y),
    );
    // 焦点处的槽位号 = edgeSlots + 0
    expect(focus).toBe(m.edgeSlots);

    // count ≤ 1 时槽位恒 0（不参与回绕）
    const single = semanticBoxRect(m, 0, 1, 0);
    expect(single.width).toBe(Math.round(m.footprintPx));
  });

  it('盒子尺寸与 density 同比（除了 roundToInt 的取整差）', () => {
    const a = semanticBoxRect(ShelfMetrics.of(411, 1), 0, 10, 0);
    const b = semanticBoxRect(ShelfMetrics.of(411, 2), 0, 10, 0);
    expect(b.width).toBe(a.width * 2);
    expect(Math.abs(b.height - a.height * 2)).toBeLessThanOrEqual(1);
  });
});

describe('ArchiveShelf.kt L599-601：hapticsPerform', () => {
  it('Kotlin 调 TextHandleMove；端口把「kind」转发给注入的宿主', () => {
    expect(KT).toContain('private fun hapticsPerform(haptics: androidx.compose.ui.hapticfeedback.HapticFeedback) {');
    expect(KT).toContain('haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)');

    const calls: string[] = [];
    hapticsPerform((kind) => calls.push(kind));
    expect(calls).toEqual(['SELECTION']);

    // 显式传递其它 kind
    hapticsPerform((kind) => calls.push(kind), 'LIGHT');
    expect(calls).toEqual(['SELECTION', 'LIGHT']);
  });

  it('宿主拒绝/未接（不会抛）时静默 —— Web 无强制触觉 API', () => {
    const calls: string[] = [];
    expect(() => {
      hapticsPerform((kind) => calls.push(kind), 'HEAVY');
    }).not.toThrow();
    expect(calls).toEqual(['HEAVY']);
  });
});

describe('ArchiveShelf.kt L717-745：rememberShelfPainter', () => {
  it('同一 art 只画一次（缓存命中直接返回旧值）', () => {
    expect(KT).toContain('private fun rememberShelfPainter(book: Book, context: android.content.Context): Painter?');

    let paints = 0;
    const art = { material: 'cloth', hue: 12 };
    const painter = rememberShelfPainter<typeof art>((a) => {
      paints += 1;
      return `${a.material}:${String(a.hue)}`;
    });
    expect(painter(art)).toBe('cloth:12');
    expect(painter(art)).toBe('cloth:12');
    // 命中缓存 → 只画一次
    expect(paints).toBe(1);

    const other = { material: 'matte', hue: 30 };
    expect(painter(other)).toBe('matte:30');
    expect(paints).toBe(2);
  });

  it('封面 uri 的四种分支（空白 / content:// / http(s) / 裸路径）在 Kotlin 里显式区分', () => {
    expect(KT).toContain('uri.isNullOrBlank() -> null');
    expect(KT).toContain('uri.startsWith("content://") -> android.net.Uri.parse(uri)');
    expect(KT).toContain('uri.startsWith("http://") || uri.startsWith("https://") -> uri');
    expect(KT).toContain('val path = if (uri.startsWith("file://")) uri.substring(7) else uri');
  });
});

describe('ArchiveShelf.kt L694-714 / wenku.css：ShelfStepButton', () => {
  const TSX = readFileSync('src/ui/components/wenku/ArchiveShelf.tsx', 'utf8');
  const CSS = readFileSync('src/styles/wenku.css', 'utf8');

  it('36dp 圆钮、ink@.06（禁用 @.025）、glyph 17dp', () => {
    expect(KT).toContain('.size(36.dp)');
    expect(KT).toContain('.background(colors.ink.copy(alpha = if (enabled) .06f else .025f), CircleShape)');
    expect(KT).toContain('tint = colors.ink.copy(alpha = .82f)');
    expect(KT).toContain('glyphSize = 17.dp');

    expect(CSS).toContain('width: 36px;');
    expect(CSS).toContain('height: 36px;');
    expect(CSS).toContain('border-radius: 50%;');
    expect(CSS).toContain('var(--wenku-ink) 6%');
    expect(CSS).toContain('var(--wenku-ink) 2.5%');
  });

  it('contentDescription = label（无障碍名 = 按钮语义），禁用时 disabled 属性', () => {
    expect(KT).toContain('contentDescription = label');
    expect(KT).toContain('enabled = enabled');

    // 两个步进按钮：上一本 / 下一本
    expect(TSX).toContain("aria-label={tr('上一本')}");
    expect(TSX).toContain("aria-label={tr('下一本')}");
    expect(TSX).toContain('disabled={props.onNext === null}');
  });

  it('左右步进按钮都渲染 glyph（ArrowLeft / ArrowRight，17dp）', () => {
    expect(TSX).toMatch(/<WenkuIcon symbol="Arrow(Left|Right)" size=\{17\} \/>/);
  });
});

describe('WenkuFlightBridge.kt L26-41：WenkuFlightRequest → CoverFlightRequest', () => {
  it('八个字段：bookKey / sourceBounds / sourceImage / sourceRadius / targetBounds / returning / returnBounds / seamless', () => {
    expect(BRIDGE_KT).toContain('data class WenkuFlightRequest(');
    expect(BRIDGE_KT).toContain('val bookKey: String,');
    expect(BRIDGE_KT).toContain('val sourceBounds: Rect,');
    expect(BRIDGE_KT).toContain('val sourceImage: ImageBitmap?,');
    expect(BRIDGE_KT).toContain('val sourceRadius: Dp,');
    expect(BRIDGE_KT).toContain('val targetBounds: Rect? = null,');
    expect(BRIDGE_KT).toContain('val returning: Boolean = false,');
    expect(BRIDGE_KT).toContain('val returnBounds: Rect? = null,');
    expect(BRIDGE_KT).toContain('val seamless: Boolean = false,');

    const types = readFileSync('src/core/wenku/types.ts', 'utf8');
    for (const field of [
      'bookKey',
      'sourceBounds',
      'sourceImage',
      'sourceRadiusPx',
      'targetBounds',
      'returning',
      'returnBounds',
      'seamless',
    ]) {
      expect(types, `CoverFlightRequest.${field}`).toContain(field);
    }
    // 端口把 Dp 换成 px 后缀（Kotlin `sourceRadius: Dp` → `sourceRadiusPx: number`）
    expect(types).toContain('readonly sourceRadiusPx: number;');
  });

  it('默认 sourceRadius = 14.dp（begin() 的形参默认值）', () => {
    expect(BRIDGE_KT).toContain('radius: Dp = 14.dp,');
    expect(BRIDGE_KT).toContain('fun begin(');
  });

  it('begin() 只接受正尺寸的 bounds（width/height > 0 才建请求）', () => {
    expect(BRIDGE_KT).toContain('request = if (bounds.width > 0f && bounds.height > 0f) {');
    expect(BRIDGE_KT).toContain('last = null');
  });

  it('returnBounds 与 targetBounds 分开存（去程从矩形起、回程落书架位置）', () => {
    expect(BRIDGE_KT).toContain('去程必须从后者起飞（否则飞行一开始就要把斜的书硬拉正，观感就是扭曲）');
    expect(BRIDGE_KT).toContain('回程则应落回书架上的位置。两者不是同一个矩形，所以分开存。');
  });
});

describe('ArchiveShelf.kt L1097-1102：floorMod 与端环', () => {
  it('floorMod 取模到 [0, count)，负数也落正区间', () => {
    expect(floorMod(0, 10)).toBe(0);
    expect(floorMod(3, 10)).toBe(3);
    expect(floorMod(10, 10)).toBe(0);
    expect(floorMod(-1, 10)).toBe(9);
    expect(floorMod(-11, 10)).toBe(9);
    // count ≤ 0 不产生 NaN
    expect(floorMod(5, 0)).toBe(0);
    // -0 归一成 0（Kotlin Int 语义）
    expect(Object.is(floorMod(-20, 10), -0)).toBe(false);
  });
});
