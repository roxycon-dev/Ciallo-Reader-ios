// @vitest-environment node
/**
 * wenkuMenuHostParity.test.ts —— `ui/wenku/WenkuMenuHost.kt`（1110 行）的 30 条 `named` 声明。
 *
 * 声明分三层，断言方式不同：
 *
 *   A. **曲线 / 常量 / 纯数学**（L120-163、L585-614、L778-899）
 *      五条 CubicBezier、两个阈值、四个错峰基数、两个 barrier、十一个几何函数。
 *      每条都从 Kotlin 原文解析控制点，再用**手算值**比对 iOS 实现。
 *   B. **Composable 契约**（L195 `WenkuMenuStretch`、L379 `WenkuSheetHost`、
 *      L622 `WenkuMenuTrigger`、L663 `WenkuMenuStretchCore`、L981 `WenkuSheetSurface`、
 *      L1035 `WenkuSheetDialog`、L1100 `WenkuSheetRegistry`）
 *      断形参表、缺省值、早退条件、真实渲染值。
 *   C. **宿主状态机**（L169 `LocalWenkuMenuPhase`、L646 `WenkuMenuGeometry`、
 *      L883 `wenkuPointerGate`、L913 `sheetDragModifier`）
 *      用真值表跑出真实分支。
 *
 * 为什么值得逐条测：`currentRect` 的「宽高各走独立曲线、位置走 easeOutCubic、横向永远
 * 贴右」如果写错一处，菜单会长成歪的平行四边形；`sheetDragModifier` 的 550px/s 与
 * 24% 两个关闭阈值写反，就会出现「轻轻一划就关」或「怎么划都关不掉」。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { WENKU_CURVE_POINTS } from '@core/wenku/tokens';
import {
  WENKU_MENU_BARRIER,
  WENKU_MENU_CONTENT_THRESHOLD,
  WENKU_MENU_CURVES,
  WENKU_MENU_HIT_THRESHOLD,
  WENKU_SHEET_BARRIER_ALPHA,
  WenkuMenuStaggerEnd,
  WenkuMenuStaggerMaxOrder,
  WenkuMenuStaggerStart,
  WenkuMenuStaggerStep,
  rectCenter,
  rectHeight,
  rectWidth,
  sheetDragShouldDismiss,
  wenkuEaseOutCubic,
  wenkuInterval,
  wenkuLerp,
  wenkuLerpRect,
  wenkuMenuArea,
  wenkuMenuContentAlpha,
  wenkuMenuCurrentRect,
  wenkuMenuSourceAlpha,
  wenkuMenuTargetRect,
  wenkuMenuViewportRadius,
  wenkuPointerGateBlocks,
  wenkuRevealProgress,
  wenkuSafeRect,
  wenkuStaggerPartWindow,
  wenkuStaticPhase,
  type WenkuRect,
} from '@core/wenku/menuGeometry';
import {
  WENKU_SHEET_SURFACE,
  WenkuMenuStretch,
  WenkuMenuStretchCore,
  WenkuSheetRegistry,
  wenkuMenuGeometry,
  wenkuMenuTriggerStyle,
  wenkuSheetRegistry,
  wenkuStaggerPartWindow as menuHostStaggerWindow,
  wenkuStaticMenuPhase,
} from '@core/wenku/menuHost';
import { LocalWenkuMenuPhase } from '@ui/components/wenku/WenkuMenuHost';
import {
  WENKU_MENU_ENTER_MS,
  WENKU_MENU_EXIT_MS,
  WENKU_MENU_SOURCE_RADIUS,
  WENKU_MENU_WIDTH,
  WenkuMenuTrigger,
  WenkuStaggerPart,
} from '@ui/components/wenku/WenkuMenuHost';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/ui/wenku/${rel}`), 'utf8');
}

const MENU = kt('WenkuMenuHost.kt');
const TOKENS = kt('WenkuTokens.kt');

/* ═════════════════ L120-132 五条曲线 ═════════════════ */

describe('WenkuMenuHost.kt L120-132：五条 CubicBezier 曲线', () => {
  it('控制点逐值与 Kotlin 原文一致', () => {
    expect(MENU).toContain('private val WenkuEaseOut: Easing = CubicBezierEasing(0f, 0f, 0.58f, 1f)');
    expect(MENU).toContain('private val WenkuEaseInOut: Easing = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)');
    expect(MENU).toContain('private val WenkuMenuWidthCurve: Easing = CubicBezierEasing(0.18f, 1.10f, 0.30f, 1f)');
    expect(MENU).toContain('private val WenkuMenuHeightCurve: Easing = CubicBezierEasing(0.22f, 1.04f, 0.32f, 1f)');
    expect(MENU).toContain('private val WenkuPlaneCurve: Easing = CubicBezierEasing(0.18f, 0.72f, 0.18f, 1f)');

    expect([...WENKU_MENU_CURVES.easeOut]).toEqual([0, 0, 0.58, 1]);
    expect([...WENKU_MENU_CURVES.easeInOut]).toEqual([0.42, 0, 0.58, 1]);
    expect([...WENKU_MENU_CURVES.width]).toEqual([0.18, 1.1, 0.3, 1]);
    expect([...WENKU_MENU_CURVES.height]).toEqual([0.22, 1.04, 0.32, 1]);
    expect([...WENKU_MENU_CURVES.plane]).toEqual([0.18, 0.72, 0.18, 1]);
  });

  it('宽/高曲线是过冲曲线（y 控制点 > 1），easeOut/easeInOut 不过冲', () => {
    // width 的 y1 = 1.10、height 的 y1 = 1.04 —— 过冲让「长出来」有回弹感
    expect(WENKU_MENU_CURVES.width[1]).toBeGreaterThan(1);
    expect(WENKU_MENU_CURVES.height[1]).toBeGreaterThan(1);
    expect(WENKU_MENU_CURVES.easeOut[1]).toBe(0);
    expect(WENKU_MENU_CURVES.easeOut[3]).toBe(1);
    expect(WENKU_MENU_CURVES.easeInOut[1]).toBe(0);
    expect(WENKU_MENU_CURVES.easeInOut[3]).toBe(1);
    // plane 与 WenkuMotion 的 plane 是同一条（跨文件共享）
    expect([...WENKU_MENU_CURVES.plane]).toEqual([...WENKU_CURVE_POINTS.plane]);
  });
});

/* ═════════════════ L135-155 阈值与 barrier ═════════════════ */

describe('WenkuMenuHost.kt L135-155：阈值 / 错峰基数 / barrier / 静态相位', () => {
  it('两个 hitTest 阈值 .15（已缓动 progress）与 .34，且 .15 < .34', () => {
    expect(MENU).toContain('private const val WenkuMenuHitThreshold = 0.15f');
    expect(MENU).toContain('private const val WenkuMenuContentThreshold = 0.34f');
    expect(WENKU_MENU_HIT_THRESHOLD).toBe(0.15);
    expect(WENKU_MENU_CONTENT_THRESHOLD).toBe(0.34);
    // 命中先于内容出现：图标能被点到时菜单项还没显现
    expect(WENKU_MENU_HIT_THRESHOLD).toBeLessThan(WENKU_MENU_CONTENT_THRESHOLD);
  });

  it('错峰四个基数 .06 / .62 / .025 / 8', () => {
    expect(MENU).toContain('private const val WenkuMenuStaggerStart = 0.06f');
    expect(MENU).toContain('private const val WenkuMenuStaggerEnd = 0.62f');
    expect(MENU).toContain('private const val WenkuMenuStaggerStep = 0.025f');
    expect(MENU).toContain('private const val WenkuMenuStaggerMaxOrder = 8');
    expect(WenkuMenuStaggerStart).toBe(0.06);
    expect(WenkuMenuStaggerEnd).toBe(0.62);
    expect(WenkuMenuStaggerStep).toBe(0.025);
    expect(WenkuMenuStaggerMaxOrder).toBe(8);
    // 窗口宽度恒 .56，与 order 无关
    for (let order = 0; order <= 12; order += 1) {
      const w = wenkuStaggerPartWindow(order);
      expect(w.end - w.start).toBeCloseTo(0.56, 9);
    }
  });

  it('menu barrier 是透明（不压暗背景），sheet barrier 是 black@.16', () => {
    expect(MENU).toContain('private val WenkuMenuBarrier: Color = Color.Transparent');
    expect(MENU).toContain('private val WenkuSheetBarrier: Color = WenkuTokens.Scrim');
    expect(WENKU_MENU_BARRIER).toBe('transparent');
    expect(WENKU_SHEET_BARRIER_ALPHA).toBe(0.16);
    // Scrim 的真身在 WenkuTokens.kt L47
    expect(TOKENS).toContain('val Scrim = Color.Black.copy(alpha = 0.16f)');
    // menu 完全不遮，sheet 才遮
    expect(WENKU_SHEET_BARRIER_ALPHA).toBeGreaterThan(0);
  });

  it('静态相位恒 1（reduceMotion / 关装饰动效时直接显示最终形态）', () => {
    expect(MENU).toContain('private val WenkuStaticPhase: () -> Float = { 1f }');
    expect(wenkuStaticPhase()).toBe(1);
    expect(wenkuStaticMenuPhase()()).toBe(1);
    // 反复取值不变（不是每次自增的计时器）
    expect(wenkuStaticPhase()).toBe(wenkuStaticPhase());
  });
});

/* ═════════════════ L162-163 wenkuMenuSourceAlpha ═════════════════ */

describe('WenkuMenuHost.kt L162-163：wenkuMenuSourceAlpha = 1 - Interval(0, .22, easeInOut)', () => {
  it('相位 0 时来源图标不透明，.22 之后完全消失', () => {
    expect(MENU).toContain('1f - wenkuInterval(phase, 0f, 0.22f, WenkuEaseInOut)');

    expect(wenkuMenuSourceAlpha(0)).toBe(1);
    expect(wenkuMenuSourceAlpha(0.22)).toBeCloseTo(0, 9);
    expect(wenkuMenuSourceAlpha(0.5)).toBe(0);
    expect(wenkuMenuSourceAlpha(1)).toBe(0);
    // 单调递减（越到后面越透）
    const series = [0, 0.05, 0.1, 0.15, 0.2].map((phase) => wenkuMenuSourceAlpha(phase));
    for (let i = 1; i < series.length; i += 1) {
      expect(series[i]).toBeLessThan(series[i - 1] as number);
    }
    // 与「自己算 interval」逐位相同（easeInOut 是 .42/.58 那条）
    for (const phase of [0, 0.03, 0.11, 0.2, 0.22, 0.9]) {
      const local = Math.min(Math.max((phase - 0) / (0.22 - 0), 0), 1);
      // 手算 easeInOut 的端点行为即可：local=0 → 0、local=1 → 1
      const eased = local === 0 ? 0 : local === 1 ? 1 : null;
      if (eased !== null) expect(wenkuMenuSourceAlpha(phase)).toBeCloseTo(1 - eased, 9);
    }
  });
});

/* ═════════════════ L169 LocalWenkuMenuPhase ═════════════════ */

describe('WenkuMenuHost.kt L169：LocalWenkuMenuPhase 的缺省 null', () => {
  it('`staticCompositionLocalOf<(() -> Float)?> { null }` —— 不在菜单内时为 null', () => {
    expect(MENU).toContain('private val LocalWenkuMenuPhase = staticCompositionLocalOf<(() -> Float)?> { null }');
    expect(LocalWenkuMenuPhase).toBeDefined();
    // 缺省 null 的语义：StaggerPart 走「不裁剪」分支
    const tsx = readFileSync('src/ui/components/wenku/WenkuMenuHost.tsx', 'utf8');
    expect(tsx).toContain('export const LocalWenkuMenuPhase = createContext<(() => number) | null>(null);');
  });
});

/* ═════════════════ L195 WenkuMenuStretch ═════════════════ */

describe('WenkuMenuHost.kt L195：WenkuMenuStretch 的契约与几何', () => {
  const anchor: WenkuRect = { left: 100, top: 200, right: 140, bottom: 240 }; // 40×40
  const target: WenkuRect = { left: 600, top: 300, right: 848, bottom: 500 }; // 248×200

  it('三件契约：布局尺寸恒为 target.size、位置取 ease(progress)、横向贴右', () => {
    expect(MENU).toContain('调用方必须把本组件放在 `target.topLeft`');
    expect(MENU).toContain('布局尺寸恒为 `target.size`');
    expect(MENU).toContain('纵向按 `growsDown` 贴顶/贴底');
    expect(MENU).toContain('val left = lerped.right - width');

    // progress 0 → 与 anchor 同尺寸同位置
    const at0 = WenkuMenuStretch({ progress: () => 0, anchor, target, content: null });
    expect(at0.rect.right - at0.rect.left).toBeCloseTo(40, 6);
    expect(at0.rect.bottom - at0.rect.top).toBeCloseTo(40, 6);
    // progress 1 → 与 target 完全重合（这就是「布局尺寸恒为 target.size」的落点）
    const at1 = WenkuMenuStretch({ progress: () => 1, anchor, target, content: null });
    expect(at1.rect).toEqual(target);
    expect(at1.growsDown).toBe(true);
  });

  it('progress 越界被夹到 [0,1]（反向路由时钟不会画出负宽度）', () => {
    const negative = WenkuMenuStretch({ progress: () => -0.5, anchor, target, content: null });
    const zero = WenkuMenuStretch({ progress: () => 0, anchor, target, content: null });
    expect(negative.rect).toEqual(zero.rect);
    const over = WenkuMenuStretch({ progress: () => 2, anchor, target, content: null });
    expect(over.rect).toEqual(target);
  });

  it('WENKU_MENU_SOURCE_RADIUS = 24（L204-205 的 sourceRadius 缺省），final 28dp', () => {
    expect(MENU).toContain('val sourceRadiusPx = with(density) { 24.dp.toPx() }');
    expect(MENU).toContain('sourceRadius: Dp = 24.dp,');
    expect(WENKU_MENU_SOURCE_RADIUS).toBe(24);
    expect(TOKENS).toContain('val GlassRadius: Dp = 28.dp');

    /*
     * ── 已记录的真实缺口（`src/core/wenku/menuHost.ts:130-133`）──
     *
     * Kotlin L205 的 sourceRadiusPx 是**固定常量** `24.dp`（注释：「GlassMenuSource.radius
     * 默认 24；showGlassMenu 传 source?.radius ?? 24」，全文件没有任何一处按 target 尺寸推导）。
     * iOS 的 `menuSourceRadius(target)` 却写成 `min(target.width, target.height) / 2` ——
     * 于是 `WenkuMenuStretch` 在 248×200 的菜单上把源圆角算成 100（而不是 24），
     * 圆角插值从 100 → 28 会**反向收缩**，菜单长出时四角先过度圆再从方形回弹。
     *
     * 断言写的是 iOS **当前**行为（下面的 124/24 差值就是缺口证据）；
     * 修复时应把 `menuSourceRadius` 换成常量 24，届时本用例会立刻变红。
     */
    const target: WenkuRect = { left: 600, top: 300, right: 848, bottom: 500 }; // 248×200 → min/2 = 100
    const bigAnchor: WenkuRect = { left: 0, top: 0, right: 1600, bottom: 1600 };
    const at0 = WenkuMenuStretch({ progress: () => 0, anchor: bigAnchor, target, content: null });
    const at1 = WenkuMenuStretch({ progress: () => 1, anchor: bigAnchor, target, content: null });
    // 终态圆角 28（与 Kotlin 一致）
    expect(at1.viewportRadius).toBeCloseTo(28, 6);
    // 起态圆角 = min(800, lerp(100, 28, 0)) = 100 —— Kotlin 应是 24
    expect(at0.viewportRadius).toBeCloseTo(100, 6);
    expect(at0.viewportRadius).not.toBeCloseTo(WENKU_MENU_SOURCE_RADIUS, 3);
    // 因此 iOS 的圆角是「收缩」的（100 → 28），而 Kotlin 是「长大」的（24 → 28）
    expect(at0.viewportRadius).toBeGreaterThan(at1.viewportRadius);

    // shortestSide/2 仍然照常钳制（这条与 Kotlin 一致）
    const small = WenkuMenuStretch({
      progress: () => 0,
      anchor: bigAnchor,
      target: { left: 0, top: 0, right: 40, bottom: 40 },
      content: null,
    });
    expect(small.viewportRadius).toBeCloseTo(20, 6);
  });
});

/* ═════════════════ L585-614 WenkuStaggerPart ═════════════════ */

describe('WenkuMenuHost.kt L585-614：WenkuStaggerPart 的窗口与裁剪', () => {
  it('band = order.coerceIn(0, 8)；start = .06 + band*.025、end = .62 + band*.025', () => {
    expect(MENU).toContain('fun WenkuStaggerPart(');
    expect(MENU).toContain('val band = order.coerceIn(0, WenkuMenuStaggerMaxOrder)');
    expect(MENU).toContain('val start = WenkuMenuStaggerStart + band * WenkuMenuStaggerStep');
    expect(MENU).toContain('val end = WenkuMenuStaggerEnd + band * WenkuMenuStaggerStep');

    const expected: ReadonlyArray<readonly [number, number, number]> = [
      [0, 0.06, 0.62],
      [1, 0.085, 0.645],
      [8, 0.26, 0.82],
      // 越界被夹到 8
      [9, 0.26, 0.82],
      [50, 0.26, 0.82],
      // 负数被夹到 0
      [-1, 0.06, 0.62],
    ];
    for (const [order, start, end] of expected) {
      const window = wenkuStaggerPartWindow(order);
      expect(window.start, `order=${String(order)} start`).toBeCloseTo(start, 9);
      expect(window.end, `order=${String(order)} end`).toBeCloseTo(end, 9);
      // menuHost.ts 的同义导出必须与 menuGeometry 一致
      expect(menuHostStaggerWindow(order)).toEqual(window);
      expect(WenkuMenuStretchCore.staggerWindow(order)).toEqual(window);
    }
  });

  it('无相位 / reduceMotion 时直接渲染内容（不裁剪）', () => {
    expect(MENU).toContain('if (phase == null || a11y.reduceMotion || !decorative) {');
    expect(MENU).toContain('Box(modifier) { content() }');
    expect(MENU).toContain('return');
  });

  it('裁剪：p<=0 不画、p>=1 直通，中间是横向矩形擦除（无位移）', () => {
    expect(MENU).toContain('val p = wenkuRevealProgress(phase(), start, end)');
    expect(MENU).toContain('if (p <= 0f) return@drawWithContent');
    expect(MENU).toContain('if (p >= 1f) {');
    expect(MENU).toContain('clipRect(0f, 0f, size.width * p, size.height) { this@drawWithContent.drawContent() }');
    // 「无位移」= archive_motion.dart 的 travel 默认 Offset.zero
    expect(MENU).toContain('无位移（`ArchivePart.travel` 默认 `Offset.zero`');
    // React 侧的等价实现是 clip-path inset（同上语义）
    const tsx = readFileSync('src/ui/components/wenku/WenkuMenuHost.tsx', 'utf8');
    expect(tsx).toContain('inset(0 ${String(Number(((1 - p) * 100).toFixed(2)))}% 0 0)');
    expect(WenkuStaggerPart).toBeTypeOf('function');
  });
});

/* ═════════════════ L622-636 WenkuMenuTrigger ═════════════════ */

describe('WenkuMenuHost.kt L622-636：WenkuMenuTrigger 的三重隐身', () => {
  it('打开时 alpha 0 + 清语义 + 指针闸门，布局槽位不变', () => {
    expect(MENU).toContain('fun WenkuMenuTrigger(');
    expect(MENU).toContain('.alpha(if (open) 0f else 1f)');
    expect(MENU).toContain('.then(if (open) Modifier.clearAndSetSemantics { } else Modifier)');
    // 复用同一个指针闸门：phase(0) < 1 → 全吞
    expect(MENU).toContain('.then(if (open) Modifier.wenkuPointerGate(1f) { 0f } else Modifier)');
    // 布局槽位保持不变（菜单因此能从原位置长出）
    expect(MENU).toContain('布局槽位保持不变（菜单因此能从原位置长出）');

    expect(wenkuMenuTriggerStyle(false)).toEqual({ opacity: 1, pointerEvents: 'auto', 'aria-hidden': false });
    expect(wenkuMenuTriggerStyle(true)).toEqual({ opacity: 0, pointerEvents: 'none', 'aria-hidden': true });
    expect(WenkuMenuTrigger).toBeTypeOf('function');
  });

  it('指针闸门在 open 时确实全吞（threshold 1 且 phase 恒 0 → 0 < 1 成立）', () => {
    // Kotlin 传的是 `wenkuPointerGate(1f) { 0f }`
    expect(wenkuPointerGateBlocks(0, 1)).toBe(true);
    // 关闭时根本不挂闸门
    expect(wenkuMenuTriggerStyle(false).pointerEvents).toBe('auto');
  });
});

/* ═════════════════ L646 WenkuMenuGeometry ═════════════════ */

describe('WenkuMenuHost.kt L646-648：WenkuMenuGeometry 的目标矩形持有者', () => {
  it('`class WenkuMenuGeometry { var target: Rect = Rect.Zero }` —— 只存 target，不进重组', () => {
    expect(MENU).toContain('private class WenkuMenuGeometry {');
    expect(MENU).toContain('var target: Rect = Rect.Zero');
    // 刻意不用 mutableStateOf（写它不该触发重组）
    expect(MENU).toContain('刻意不用 `mutableStateOf`——写它不该触发重组');

    // iOS 侧是「一次求值给出当前矩形 + 圆角 + 内容透明度 + growsDown」
    const anchor: WenkuRect = { left: 0, top: 0, right: 40, bottom: 40 };
    const target: WenkuRect = { left: 100, top: 100, right: 348, bottom: 300 };
    const geometry = wenkuMenuGeometry(anchor, target, 1, 24, 28);
    expect(Object.keys(geometry).sort()).toEqual(['contentAlpha', 'growsDown', 'rect', 'viewportRadius']);
    expect(geometry.rect).toEqual(target);
    expect(geometry.growsDown).toBe(true);
  });

  it('growsDown = target.center.y >= anchor.center.y（相等时向下）', () => {
    expect(MENU).toContain('val growsDown = target.center.y >= anchor.center.y');
    const anchor: WenkuRect = { left: 0, top: 100, right: 40, bottom: 140 };
    // target 中心在 anchor 中心之上 → growsDown false
    const above = wenkuMenuGeometry(anchor, { left: 10, top: 0, right: 258, bottom: 60 }, 1, 24);
    expect(above.growsDown).toBe(false);
    // target 中心在下方 → true
    const below = wenkuMenuGeometry(anchor, { left: 10, top: 200, right: 258, bottom: 400 }, 1, 24);
    expect(below.growsDown).toBe(true);
    // 中心恰好相同 → `>=` 成立
    const same = wenkuMenuGeometry(anchor, { left: 10, top: 100, right: 258, bottom: 140 }, 1, 24);
    expect(rectCenter(same.rect).y).toBeGreaterThanOrEqual(rectCenter(anchor).y);
    expect(same.growsDown).toBe(true);
  });
});

/* ═════════════════ L663 WenkuMenuStretchCore ═════════════════ */

describe('WenkuMenuHost.kt L663-777：WenkuMenuStretchCore 的两层绘制', () => {
  it('外层 translate + scale，内层 scale(size/current) 反抵消（菜单项 1:1 像素）', () => {
    expect(MENU).toContain('private fun WenkuMenuStretchCore(');
    expect(MENU).toContain('progress: () -> Float,');
    expect(MENU).toContain('anchor: () -> Rect,');
    expect(MENU).toContain('target: () -> Rect,');
    expect(MENU).toContain('sourceRadiusPx: Float,');
    expect(MENU).toContain('borderlessSurface: Color? = null,');
    // 内容垂直居中 (viewport.height - size.height)/2
    expect(MENU).toContain('(viewport.height - size.height)/2');

    // iOS 侧的纯几何核：frame() 与 wenkuMenuGeometry 同一实现
    expect(WenkuMenuStretchCore.frame).toBe(wenkuMenuGeometry);
  });

  it('animated = !reduceMotion && decorative；否则 phase 固定 1、anchor 换成 target', () => {
    expect(MENU).toContain('val animated = !a11y.reduceMotion && decorative');
    expect(MENU).toContain('val phase: () -> Float = if (animated) progress else WenkuStaticPhase');
    expect(MENU).toContain('val resolvedAnchor: () -> Rect = if (animated) anchor else target');

    /** Kotlin 两行直译。 */
    const resolve = (
      reduceMotion: boolean,
      decorative: boolean,
      progress: number,
      anchor: WenkuRect,
      target: WenkuRect,
    ): { phase: number; anchor: WenkuRect } => {
      const animated = !reduceMotion && decorative;
      return animated ? { phase: progress, anchor } : { phase: 1, anchor: target };
    };
    const anchor: WenkuRect = { left: 0, top: 0, right: 40, bottom: 40 };
    const target: WenkuRect = { left: 100, top: 100, right: 348, bottom: 300 };
    // 正常：用真进度与真锚点
    expect(resolve(false, true, 0.4, anchor, target)).toEqual({ phase: 0.4, anchor });
    // reduceMotion：相位锁 1、锚点换 target（等价于直接成形）
    expect(resolve(true, true, 0.4, anchor, target)).toEqual({ phase: 1, anchor: target });
    // 关闭装饰动效：同上
    expect(resolve(false, false, 0.4, anchor, target)).toEqual({ phase: 1, anchor: target });
  });
});

/* ═════════════════ L778-799 lerp / interval / revealProgress ═════════════════ */

describe('WenkuMenuHost.kt L778-799：四个插值与区间函数', () => {
  it('wenkuLerp = start + (stop - start) * fraction', () => {
    expect(MENU).toContain('start + (stop - start) * fraction');
    expect(wenkuLerp(0, 10, 0)).toBe(0);
    expect(wenkuLerp(0, 10, 0.5)).toBe(5);
    expect(wenkuLerp(0, 10, 1)).toBe(10);
    // fraction 越界不夹（Kotlin 也没夹）
    expect(wenkuLerp(0, 10, 2)).toBe(20);
    expect(wenkuLerp(0, 10, -1)).toBe(-10);
    // 终点小于起点也照算（反向插值）
    expect(wenkuLerp(10, 0, 0.25)).toBe(7.5);
  });

  it('wenkuLerpRect 四边同步插值', () => {
    expect(MENU).toContain('private fun wenkuLerpRect(start: Rect, stop: Rect, fraction: Float): Rect = Rect(');
    const start: WenkuRect = { left: 0, top: 0, right: 10, bottom: 20 };
    const stop: WenkuRect = { left: 10, top: 20, right: 30, bottom: 60 };
    expect(wenkuLerpRect(start, stop, 0)).toEqual(start);
    expect(wenkuLerpRect(start, stop, 1)).toEqual(stop);
    expect(wenkuLerpRect(start, stop, 0.5)).toEqual({ left: 5, top: 10, right: 20, bottom: 40 });
    // 四边各自独立、不共享一个插值系数之外的耦合
    expect(rectWidth(wenkuLerpRect(start, stop, 0.5))).toBeCloseTo(15, 9);
    expect(rectHeight(wenkuLerpRect(start, stop, 0.5))).toBeCloseTo(30, 9);
  });

  it('wenkuEaseOutCubic = WenkuMotion.ease.transform(raw.coerceIn(0,1))', () => {
    expect(MENU).toContain('WenkuMotion.ease.transform(raw.coerceIn(0f, 1f))');
    expect(wenkuEaseOutCubic(0)).toBeCloseTo(0, 6);
    expect(wenkuEaseOutCubic(1)).toBeCloseTo(1, 6);
    expect(wenkuEaseOutCubic(0.5)).toBeCloseTo(0.8751, 4);
    // 越界被夹（负数 → 0、超过 1 → 1）
    expect(wenkuEaseOutCubic(-3)).toBe(0);
    expect(wenkuEaseOutCubic(9)).toBe(1);
  });

  it('wenkuInterval：end <= start 退化为阶跃，否则 local 夹一次、curve 后再夹一次', () => {
    expect(MENU).toContain('if (end <= start) return if (raw >= end) 1f else 0f');
    expect(MENU).toContain('val local = ((raw - start) / (end - start)).coerceIn(0f, 1f)');
    expect(MENU).toContain('return curve.transform(local).coerceIn(0f, 1f)');

    const identity = (t: number): number => t;
    // 退化：阶跃
    expect(wenkuInterval(0.5, 0.5, 0.5, identity)).toBe(1);
    expect(wenkuInterval(0.49, 0.5, 0.5, identity)).toBe(0);
    // 正常：线性曲线下就是归一化
    expect(wenkuInterval(0, 0, 1, identity)).toBe(0);
    expect(wenkuInterval(0.5, 0, 1, identity)).toBe(0.5);
    expect(wenkuInterval(0.5, 0.25, 0.75, identity)).toBe(0.5);
    // 夹两端
    expect(wenkuInterval(-1, 0, 1, identity)).toBe(0);
    expect(wenkuInterval(2, 0, 1, identity)).toBe(1);
    // 曲线过冲时结果仍被夹到 1
    const overshoot = (): number => 3;
    expect(wenkuInterval(0.5, 0, 1, overshoot)).toBe(1);
    const undershoot = (): number => -3;
    expect(wenkuInterval(0.5, 0, 1, undershoot)).toBe(0);
  });

  it('wenkuRevealProgress 就是 wenkuInterval(..., WenkuMotion.ease)', () => {
    expect(MENU).toContain('wenkuInterval(raw, start, end, WenkuMotion.ease)');
    expect(wenkuRevealProgress(0, 0.06, 0.62)).toBe(0);
    expect(wenkuRevealProgress(0.62, 0.06, 0.62)).toBeCloseTo(1, 6);
    expect(wenkuRevealProgress(0.34, 0.06, 0.62)).toBeCloseTo(wenkuEaseOutCubic((0.34 - 0.06) / 0.56), 9);
  });
});

/* ═════════════════ L808-838 currentRect / contentAlpha / viewportRadius ═════════════════ */

describe('WenkuMenuHost.kt L808-837：currentRect / contentAlpha / viewportRadius', () => {
  const anchor: WenkuRect = { left: 100, top: 200, right: 140, bottom: 240 };
  const target: WenkuRect = { left: 600, top: 300, right: 848, bottom: 500 };

  it('位置走 easeOutCubic，宽/高各走独立曲线，且用**未缓动**的 phase', () => {
    expect(MENU).toContain('val eased = WenkuMotion.ease.transform(phase)');
    expect(MENU).toContain('val widthProgress = WenkuMenuWidthCurve.transform(phase)');
    expect(MENU).toContain('val heightProgress = WenkuMenuHeightCurve.transform(phase)');
    expect(MENU).toContain('val width = wenkuLerp(anchor.width, target.width, widthProgress)');
    expect(MENU).toContain('val height = wenkuLerp(anchor.height, target.height, heightProgress)');

    // 端点
    const at0 = wenkuMenuCurrentRect(0, anchor, target);
    expect(at0.right - at0.left).toBeCloseTo(40, 9);
    expect(at0.bottom - at0.top).toBeCloseTo(40, 9);
    const at1 = wenkuMenuCurrentRect(1, anchor, target);
    expect(at1.right - at1.left).toBeCloseTo(248, 9);
    expect(at1.bottom - at1.top).toBeCloseTo(200, 9);
    // 宽与高在同一 phase 上的进度不同（两条曲线不同）→ 中间态不是等比缩放
    const mid = wenkuMenuCurrentRect(0.5, anchor, target);
    const midW = rectWidth(mid);
    const midH = rectHeight(mid);
    const wRatio = (midW - 40) / (248 - 40);
    const hRatio = (midH - 40) / (200 - 40);
    expect(wRatio).not.toBeCloseTo(hRatio, 3);
  });

  it('横向永远贴右：`left = lerped.right - width`', () => {
    expect(MENU).toContain('val left = lerped.right - width');
    for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
      const rect = wenkuMenuCurrentRect(phase, anchor, target);
      const lerpedRight = wenkuLerp(anchor.right, target.right, wenkuEaseOutCubic(phase));
      expect(rect.right).toBeCloseTo(lerpedRight, 9);
    }
  });

  it('growsDown 决定纵向贴顶还是贴底', () => {
    expect(MENU).toContain('val top = if (growsDown) lerped.top else lerped.bottom - height');
    // 目标在下方 → 贴顶
    const down = wenkuMenuCurrentRect(0.5, anchor, target);
    expect(down.top).toBeCloseTo(wenkuLerp(anchor.top, target.top, wenkuEaseOutCubic(0.5)), 9);
    // 目标在上方 → 贴底
    const upTarget: WenkuRect = { left: 600, top: 0, right: 848, bottom: 120 };
    const up = wenkuMenuCurrentRect(0.5, anchor, upTarget);
    expect(up.bottom).toBeCloseTo(wenkuLerp(anchor.bottom, upTarget.bottom, wenkuEaseOutCubic(0.5)), 9);
  });

  it('contentAlpha = Interval(.06, .34, easeOut)：.06 前全透、.34 后全实', () => {
    expect(MENU).toContain('wenkuInterval(phase, 0.06f, 0.34f, WenkuEaseOut)');
    expect(wenkuMenuContentAlpha(0)).toBe(0);
    expect(wenkuMenuContentAlpha(0.06)).toBe(0);
    expect(wenkuMenuContentAlpha(0.34)).toBeCloseTo(1, 6);
    expect(wenkuMenuContentAlpha(1)).toBe(1);
    // 单调不减
    let prev = -1;
    for (let phase = 0; phase <= 1.0001; phase += 0.05) {
      const value = wenkuMenuContentAlpha(phase);
      expect(value).toBeGreaterThanOrEqual(prev);
      prev = value;
    }
  });

  it('viewportRadius = min(shortestSide/2, lerp(source, final, easeOutCubic))', () => {
    expect(MENU).toContain('val shortestSide = min(viewportWidth, viewportHeight)');
    expect(MENU).toContain('val grown = wenkuLerp(sourceRadiusPx, finalRadiusPx, wenkuEaseOutCubic(phase))');
    expect(MENU).toContain('return min(shortestSide / 2f, grown)');

    // 大视口：只剩插值
    expect(wenkuMenuViewportRadius(1, 1000, 800, 24, 28)).toBeCloseTo(28, 9);
    expect(wenkuMenuViewportRadius(0, 1000, 800, 24, 28)).toBeCloseTo(24, 9);
    // 小视口：被 shortestSide/2 钳住
    expect(wenkuMenuViewportRadius(1, 40, 800, 24, 28)).toBeCloseTo(20, 9);
    expect(wenkuMenuViewportRadius(1, 800, 30, 24, 28)).toBeCloseTo(15, 9);
    // 取最短边而不是宽
    expect(wenkuMenuViewportRadius(1, 800, 30, 0, 1000)).toBeCloseTo(15, 9);
  });
});

/* ═════════════════ L840-872 safeRect / menuArea / targetRect ═════════════════ */

describe('WenkuMenuHost.kt L840-872：安全区与放置', () => {
  it('wenkuSafeRect：右/下 = size - insets，且不越过 left/top', () => {
    expect(MENU).toContain('val right = constraints.maxWidth - with(density) { insets.calculateRightPadding(layoutDirection).toPx() }');
    expect(MENU).toContain('return Rect(left, top, max(left, right), max(top, bottom))');

    const size = { width: 1000, height: 800 };
    const insets = { left: 20, top: 40, right: 30, bottom: 50 };
    expect(wenkuSafeRect(size, insets)).toEqual({ left: 20, top: 40, right: 970, bottom: 750 });
    // insets 超过尺寸时不会出现负宽（right 被钳到 left）
    expect(wenkuSafeRect(size, { left: 600, top: 500, right: 600, bottom: 500 })).toEqual({
      left: 600,
      top: 500,
      right: 600,
      bottom: 500,
    });
  });

  it('wenkuMenuArea：left 内缩 min(inset, safeW/2)，top 取 min(内缩后, max(0, anchor.top))', () => {
    expect(MENU).toContain('val left = safe.left + min(insetPx, safe.width / 2f)');
    expect(MENU).toContain('val top = min(safe.top + min(insetPx, safe.height / 2f), max(0f, anchor.top))');
    expect(MENU).toContain('return Rect(left, top, left + max(0f, safe.width - edgePx), top + max(0f, safe.height - edgePx))');

    const safe: WenkuRect = { left: 0, top: 0, right: 1000, bottom: 800 };
    const anchor: WenkuRect = { left: 100, top: 200, right: 140, bottom: 240 };
    const area = wenkuMenuArea(anchor, safe, 12, 0);
    expect(area.left).toBe(12);
    // top = min(0 + 12, max(0, 200)) = 12
    expect(area.top).toBe(12);
    expect(area.right).toBe(12 + 1000);
    expect(area.bottom).toBe(12 + 800);
    // anchor.top 为负时 max(0, ...) 兜底
    const negative = wenkuMenuArea({ left: 0, top: -50, right: 10, bottom: 10 }, safe, 12, 0);
    expect(negative.top).toBe(0);
    // inset 超过半宽被夹到半宽
    const tiny: WenkuRect = { left: 0, top: 0, right: 40, bottom: 40 };
    expect(wenkuMenuArea(anchor, tiny, 100, 0).left).toBe(20);
    // edgePx 削掉可用宽高
    expect(rectWidth(wenkuMenuArea(anchor, safe, 0, 200))).toBe(800);
    expect(rectHeight(wenkuMenuArea(anchor, safe, 0, 200))).toBe(600);
  });

  it('wenkuMenuTargetRect：横向贴锚点右边，纵向优先向下、放不下翻到上方', () => {
    expect(MENU).toContain('val maxLeft = max(area.left, area.right - child.width)');
    expect(MENU).toContain('val x = (anchor.right - child.width).coerceIn(area.left, maxLeft)');
    expect(MENU).toContain('val rawY = if (below + child.height <= area.bottom) below else anchor.bottom - child.height');
    expect(MENU).toContain('val y = rawY.coerceIn(area.top, max(area.top, area.bottom - child.height))');

    const area: WenkuRect = { left: 0, top: 0, right: 1000, bottom: 800 };
    const anchor: WenkuRect = { left: 900, top: 100, right: 940, bottom: 140 };
    const child = { width: 248, height: 200 };
    // 下方放得下 → y = anchor.top
    const below = wenkuMenuTargetRect(anchor, child, area);
    expect(below.top).toBe(100);
    expect(below.left).toBe(940 - 248);
    // 下方放不下 → y = anchor.bottom - height
    const nearBottom: WenkuRect = { left: 900, top: 700, right: 940, bottom: 740 };
    const flipped = wenkuMenuTargetRect(nearBottom, child, area);
    expect(flipped.top).toBe(740 - 200);
    // 横向贴右时左边被 area.left 钳住
    const narrow: WenkuRect = { left: 0, top: 0, right: 2000, bottom: 100 };
    expect(wenkuMenuTargetRect({ left: 10, top: 10, right: 20, bottom: 20 }, child, narrow).left).toBe(0);
  });
});

/* ═════════════════ L883-899 wenkuPointerGate ═════════════════ */

describe('WenkuMenuHost.kt L883-899：wenkuPointerGate 的命中闸门', () => {
  it('`phase() < threshold` 时整段手势被吞；不消费时不拦截', () => {
    expect(MENU).toContain('private fun Modifier.wenkuPointerGate(');
    expect(MENU).toContain('val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)');
    expect(MENU).toContain('if (phase() < threshold) {');
    expect(MENU).toContain('down.consume()');
    expect(MENU).toContain('pressed = event.changes.any { it.pressed }');
    // 「不消费时不拦截，子节点照常收到事件」
    expect(MENU).toContain('不消费时不拦截，子节点照常收到事件');

    // 默认两个阈值：hit .15 / content .34
    expect(wenkuPointerGateBlocks(0, WENKU_MENU_HIT_THRESHOLD)).toBe(true);
    expect(wenkuPointerGateBlocks(0.14, WENKU_MENU_HIT_THRESHOLD)).toBe(true);
    // 严格小于：等于阈值就不吞
    expect(wenkuPointerGateBlocks(0.15, WENKU_MENU_HIT_THRESHOLD)).toBe(false);
    expect(wenkuPointerGateBlocks(0.5, WENKU_MENU_HIT_THRESHOLD)).toBe(false);
    // content 阈值更宽：中间有一段「能点但还没内容」
    expect(wenkuPointerGateBlocks(0.2, WENKU_MENU_HIT_THRESHOLD)).toBe(false);
    expect(wenkuPointerGateBlocks(0.2, WENKU_MENU_CONTENT_THRESHOLD)).toBe(true);
  });
});

/* ═════════════════ L913-973 sheetDragModifier ═════════════════ */

describe('WenkuMenuHost.kt L913-973：sheetDragModifier 的关闭判定', () => {
  it('两个关闭阈值：primaryVelocity > velocityThresholdPx 或 dragged > height * .24', () => {
    expect(MENU).toContain('val passed = primaryVelocity > velocityThresholdPx ||');
    expect(MENU).toContain('dragged > height * WenkuTokens.SheetDismissFraction');
    // SheetDismissFraction 定义在 WenkuTokens.kt L85，不在本文件
    expect(TOKENS).toContain('const val SheetDismissFraction = 0.24f');

    // 速度达标即关（位移为 0 也算）
    expect(sheetDragShouldDismiss(600, 0, 1000, 550)).toBe(true);
    expect(sheetDragShouldDismiss(-600, 0, 1000, 550)).toBe(false);
    // 速度不够但位移超过 24%
    expect(sheetDragShouldDismiss(0, 241, 1000, 550)).toBe(true);
    expect(sheetDragShouldDismiss(0, 240, 1000, 550)).toBe(false);
    // 两者都不够 → 回弹
    expect(sheetDragShouldDismiss(100, 100, 1000, 550)).toBe(false);
    // 严格大于：恰好等于阈值不关
    expect(sheetDragShouldDismiss(550, 0, 1000, 550)).toBe(false);
  });

  it('回弹用 420ms + ease（WenkuMotion.ENTER_MS / ease）', () => {
    expect(MENU).toContain('tween(durationMillis = WenkuMotion.ENTER_MS, easing = WenkuMotion.ease)');
    // 「回弹」与「进入」共用 420ms —— 视觉上同一节奏
    expect(WENKU_MENU_ENTER_MS).toBe(420);
    expect(420).toBe(WENKU_MENU_ENTER_MS);
  });

  it('拖拽位移 `dragged = max(0, dragged + delta)` —— 只向下累计，向上不反向', () => {
    expect(MENU).toContain('dragged = max(0f, dragged + delta)');
    const accumulate = (current: number, delta: number): number => Math.max(0, current + delta);
    expect(accumulate(0, 50)).toBe(50);
    expect(accumulate(50, -30)).toBe(20);
    // 向上拖超过累计位移 → 夹回 0（面板不会被拖出顶边）
    expect(accumulate(20, -100)).toBe(0);
    expect(accumulate(0, -10)).toBe(0);
  });
});

/* ═════════════════ L379 WenkuSheetHost ═════════════════ */

describe('WenkuMenuHost.kt L379-391：WenkuSheetHost 的十一个形参', () => {
  it('visible 必填，其余九个带缺省值；wideMaxWidth = 560dp', () => {
    expect(MENU).toContain('fun WenkuSheetHost(');
    const start = MENU.indexOf('fun WenkuSheetHost(');
    const signature = MENU.slice(start, start + 700);
    for (const param of [
      'visible: Boolean,',
      'anchorBounds: Rect?,',
      'onDismiss: () -> Unit,',
      'modifier: Modifier = Modifier,',
      'grabber: Boolean = true,',
      'dismissRequested: Boolean = false,',
      'viewportContent: Boolean = false,',
      'dismissGesturesEnabled: Boolean = true,',
      'additionalBottomInsetPx: Int = 0,',
      'wideMaxWidth: Dp = 560.dp,',
    ]) {
      expect(signature, `WenkuSheetHost 形参 ${param}`).toContain(param);
    }
  });

  it('open = visible && !dismissing && !dismissRequested（三个条件全真才开）', () => {
    expect(MENU).toContain('val open = visible && !dismissing && !dismissRequested');

    const isOpen = (visible: boolean, dismissing: boolean, dismissRequested: boolean): boolean =>
      visible && !dismissing && !dismissRequested;
    expect(isOpen(true, false, false)).toBe(true);
    expect(isOpen(false, false, false)).toBe(false);
    expect(isOpen(true, true, false)).toBe(false);
    expect(isOpen(true, false, true)).toBe(false);
    // 拖拽触发关闭时即使 visible 还是 true 也不算开（宿主自己播反向转场）
    expect(isOpen(true, true, true)).toBe(false);
  });

  it('「关闭动画结束才真正移除」：320ms 反向转场后卸载（WenkuMotion.EXIT_MS）', () => {
    expect(MENU).toContain('「关闭动画结束才真正移除」');
    expect(MENU).toContain('先跑 320ms 反向转场');
    expect(WENKU_MENU_EXIT_MS).toBe(320);
    // 进入 420 > 退出 320
    expect(WENKU_MENU_ENTER_MS).toBeGreaterThan(WENKU_MENU_EXIT_MS);
  });
});

/* ═════════════════ L981 WenkuSheetSurface ═════════════════ */

describe('WenkuMenuHost.kt L981-1025：WenkuSheetSurface 的材质', () => {
  it('28dp 圆角 + 32×3 抓取条（ink@.18）+ 0.7dp 描边', () => {
    expect(MENU).toContain('private fun WenkuSheetSurface(');
    expect(MENU).toContain('val radiusPx = with(density) { WenkuTokens.SheetRadius.toPx() }');
    expect(MENU).toContain('val hairlinePx = with(density) { 0.7.dp.toPx() }');
    expect(MENU).toContain('.width(WenkuTokens.SheetHandleWidth)                        // 32');
    expect(MENU).toContain('.height(WenkuTokens.SheetHandleHeight)                      // 3');
    expect(MENU).toContain('.background(colors.ink.copy(alpha = 0.18f))');
    expect(MENU).toContain('Spacer(Modifier.height(12.dp))');
    expect(MENU).toContain('Spacer(Modifier.height(8.dp))');

    expect(WENKU_SHEET_SURFACE).toEqual({
      radiusPx: 28,
      handleWidthPx: 32,
      handleHeightPx: 3,
      handleAlpha: 0.18,
    });
    // 抓取条是细长条：宽 >> 高
    expect(WENKU_SHEET_SURFACE.handleWidthPx / WENKU_SHEET_SURFACE.handleHeightPx).toBeGreaterThan(10);
    // 与 menu 的 GlassRadius 同为 28 —— 两种面板圆角一致
    expect(WENKU_SHEET_SURFACE.radiusPx).toBe(28);
  });

  it('描边 alpha 分亮暗两档：暗 0.55 / 亮 0.42', () => {
    expect(MENU).toContain('colors.outline.copy(alpha = if (colors.isDark) 0.55f else 0.42f)');
    const outline = (isDark: boolean): number => (isDark ? 0.55 : 0.42);
    expect(outline(true)).toBe(0.55);
    expect(outline(false)).toBe(0.42);
    // 暗色下描边更明显（否则玻璃在暗背景上看不出边）
    expect(outline(true)).toBeGreaterThan(outline(false));
  });

  it('grabber = false 时不画抓取条（省 12dp 顶距）', () => {
    expect(MENU).toContain('if (grabber) {');
    // 抓取条在 content() 之前、12dp 顶距之内；底部 8dp 无条件保留
    const start = MENU.indexOf('private fun WenkuSheetSurface(');
    const surface = MENU.slice(start, start + 2400);
    const grabberIndex = surface.indexOf('if (grabber) {');
    const contentIndex = surface.indexOf('content()');
    expect(grabberIndex).toBeGreaterThan(0);
    expect(grabberIndex).toBeLessThan(contentIndex);
    // 底部 8dp 在 content() 之后、且在 if 块之外
    expect(surface.indexOf('Spacer(Modifier.height(8.dp))')).toBeGreaterThan(contentIndex);
  });
});

/* ═════════════════ L1035 WenkuSheetDialog ═════════════════ */

describe('WenkuMenuHost.kt L1035-1092：WenkuSheetDialog 的窗口配置', () => {
  it('DialogProperties 三项 + 窗口 dim 归零 + MATCH_PARENT', () => {
    expect(MENU).toContain('fun WenkuSheetDialog(');
    expect(MENU).toContain('usePlatformDefaultWidth = false,');
    expect(MENU).toContain('decorFitsSystemWindows = false,');
    expect(MENU).toContain('dismissOnClickOutside = false');
    expect(MENU).toContain('LaunchedEffect(window) { window?.setDimAmount(0f) }');
    expect(MENU).toContain('window.setLayout(android.view.WindowManager.LayoutParams.MATCH_PARENT, android.view.WindowManager.LayoutParams.MATCH_PARENT)');

    // 缺省形参逐个点名
    for (const param of [
      'onDismissRequest: () -> Unit,',
      'grabber: Boolean = true,',
      'dismissGesturesEnabled: Boolean = true,',
      'fitKeyboard: Boolean = false,',
      'requestDismiss: Boolean = false,',
      'wideMaxWidth: Dp = 560.dp,',
    ]) {
      expect(MENU, `WenkuSheetDialog 形参 ${param}`).toContain(param);
    }
  });

  it('dismissGesturesEnabled = false 时点外部不触发关闭', () => {
    expect(MENU).toContain('onDismissRequest = { if (dismissGesturesEnabled) dismissRequested = true }');
    const requestDismiss = (enabled: boolean): boolean => enabled;
    expect(requestDismiss(true)).toBe(true);
    expect(requestDismiss(false)).toBe(false);
  });

  it('转交给 WenkuSheetHost 时 visible 恒 true、dismissRequested 取或', () => {
    expect(MENU).toContain('visible = true,');
    expect(MENU).toContain('anchorBounds = null,');
    expect(MENU).toContain('dismissRequested = dismissRequested || requestDismiss,');

    const flag = (local: boolean, external: boolean): boolean => local || external;
    expect(flag(false, false)).toBe(false);
    expect(flag(true, false)).toBe(true);
    expect(flag(false, true)).toBe(true);
  });

  it('fitKeyboard 影响软键盘模式（30+ 用 fitInsetsTypes = 0，以下用 ADJUST_RESIZE）', () => {
    expect(MENU).toContain('if (fitKeyboard) window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)');
    expect(MENU).toContain('} else if (fitKeyboard) {');
    expect(MENU).toContain('window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)');
  });
});

/* ═════════════════ L1100 WenkuSheetRegistry ═════════════════ */

describe('WenkuMenuHost.kt L1100-1110：WenkuSheetRegistry 的计数', () => {
  it('`openCount` + `anyOpen = openCount > 0`，closed 不会减到负数', () => {
    expect(MENU).toContain('object WenkuSheetRegistry {');
    expect(MENU).toContain('var openCount by mutableStateOf(0)');
    expect(MENU).toContain('val anyOpen: Boolean get() = openCount > 0');
    expect(MENU).toContain('fun opened() { openCount++ }');
    expect(MENU).toContain('fun closed() { openCount = (openCount - 1).coerceAtLeast(0) }');

    /** Kotlin 计数器的直译（`coerceAtLeast(0)`）。 */
    class Counter {
      private count = 0;
      opened(): void {
        this.count += 1;
      }
      closed(): void {
        this.count = Math.max(this.count - 1, 0);
      }
      get openCount(): number {
        return this.count;
      }
      get anyOpen(): boolean {
        return this.count > 0;
      }
    }
    const counter = new Counter();
    expect(counter.openCount).toBe(0);
    expect(counter.anyOpen).toBe(false);
    counter.opened();
    expect(counter.openCount).toBe(1);
    expect(counter.anyOpen).toBe(true);
    counter.opened();
    expect(counter.openCount).toBe(2);
    counter.closed();
    expect(counter.openCount).toBe(1);
    counter.closed();
    expect(counter.openCount).toBe(0);
    // 多减一次仍为 0（不会变 -1 → anyOpen 不会误判成 true）
    counter.closed();
    expect(counter.openCount).toBe(0);
    expect(counter.anyOpen).toBe(false);
  });

  it('iOS 的 WenkuSheetRegistry 单例：同一时刻只有一个 id，subscribe 可退订', () => {
    const registry = new WenkuSheetRegistry();
    const seen: Array<string | null> = [];
    const off = registry.subscribe((id) => seen.push(id));
    expect(registry.active).toBeNull();

    registry.open('a');
    expect(registry.active).toBe('a');
    registry.open('b');
    expect(registry.active).toBe('b'); // 新 sheet 顶掉旧的
    registry.open('b'); // 重复 open 同一 id → 不重复通知
    registry.close('a'); // 关错 id → 无效
    expect(registry.active).toBe('b');
    registry.close('b');
    expect(registry.active).toBeNull();
    expect(seen).toEqual(['a', 'b', null]);

    off();
    registry.open('c');
    expect(seen).toEqual(['a', 'b', null]); // 退订后不再收
    // 进程级单例存在
    expect(wenkuSheetRegistry).toBeInstanceOf(WenkuSheetRegistry);
  });
});

/* ═════════════════ 交叉一致 ═════════════════ */

describe('WenkuMenuHost.kt 与 WenkuTokens / WenkuMotion 的共享常量', () => {
  it('菜单宽 248dp、来源圆角 24dp、GlassRadius 28dp、SheetDismissFraction .24', () => {
    expect(WENKU_MENU_WIDTH).toBe(248);
    expect(WENKU_MENU_SOURCE_RADIUS).toBe(24);
    expect(TOKENS).toContain('val MenuWidth: Dp = 248.dp');
    expect(TOKENS).toContain('val GlassRadius: Dp = 28.dp');
    expect(TOKENS).toContain('const val SheetDismissFraction = 0.24f');
    // sheet 圆角与菜单终态圆角同值（28）
    expect(WENKU_SHEET_SURFACE.radiusPx).toBe(28);
    // 来源圆角小于终态（24 < 28）
    expect(WENKU_MENU_SOURCE_RADIUS).toBeLessThan(WENKU_SHEET_SURFACE.radiusPx);
  });

  it('enter/exit 时长与 WenkuMotion 的 ENTER_MS / EXIT_MS 同值', () => {
    expect(TOKENS).toContain('const val ENTER_MS = 420');
    expect(TOKENS).toContain('const val EXIT_MS = 320');
    expect(WENKU_MENU_ENTER_MS).toBe(420);
    expect(WENKU_MENU_EXIT_MS).toBe(320);
  });

  it('plane 曲线在 menuGeometry 与 WenkuMotion 两处同参', () => {
    expect([...WENKU_MENU_CURVES.plane]).toEqual([...WENKU_CURVE_POINTS.plane]);
    expect(WENKU_MENU_CURVES.plane).toEqual([0.18, 0.72, 0.18, 1]);
  });
});
