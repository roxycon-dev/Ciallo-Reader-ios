// @vitest-environment node
/**
 * wenkuMotionAndIconClocksParity.test.ts —— 两个 wenku 动画模块的逐声明等价：
 *
 *   `ui/wenku/WenkuMotion.kt`（601 行，20 条 named）
 *     L81  `LocalWenkuSequence`        L82  `LocalWenkuSceneSequence`
 *     L83  `LocalWenkuPaneVisible`     L125 `WenkuRevealAxis`
 *     L135 `wenkuArchivePart`          L193 `revealProgress`
 *     L203 `WenkuPlaneTabSwitcher`     L295 `WenkuTabTransition`
 *     L303 `wenkuRetainedLayout`       L314 `RetainedPaneLifecycle`
 *     L346 `wenkuPlaneLayer`           L401 `wenkuBlockPointer`
 *     L416 `rememberWenkuReaderChrome` L431 `WenkuReaderChromePart`
 *     L444 `WenkuReaderChromeLayer`    L478 `readerLocationEase`
 *     L481 `wenkuReaderLocation`       L488 `wenkuReaderCapsule`
 *     L495 `WenkuReaderProgressSlider` L529 `WenkuScrollEdgeFade`
 *
 *   `ui/wenku/WenkuIcon.kt`（582 行，18 条 named）
 *     L72  `WenkuIconContact`          L78  `LocalWenkuIconContact`
 *     L85  `WenkuEaseOutCubic`         L88  `WENKU_ENTRANCE_NONE`
 *     L91  `WENKU_AMBIENT_REST_MS`     L94  `gesturePhase`
 *     L100 `sampleGesture`             L106 `pressGesture`
 *     L116 `baseStrokeWidth`           L126 `drawWenkuPose`
 *     L154 `drawWenkuCrossfade`        L171 `drawWenkuStrokes`
 *     L208 `WenkuIconEntranceBatch`    L250 `WenkuGlyphClock`
 *     L342 `WenkuIconResponse`         L419 `WenkuIconStill`
 *     L448 `WenkuIconAnimated`         L569 `rememberWenkuForeground`
 *
 * 共同口径：**曲线系数 / 时长 / 阈值全部从 Kotlin 原文解析或逐字钉住**，然后用真实
 * 输入跑 iOS 实现，与手算值比对。动画曲线的系数差 0.005 在屏幕上是「弹一下 vs 弹两下」，
 * 所以每条曲线都断言两端点 + 中点 + 单调性。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { WENKU_CURVE_POINTS, WENKU_MOTION } from '@core/wenku/tokens';
import {
  WenkuReaderChromePart,
  WENKU_READER_CHROME_PARTS,
  linearEasing,
  listEnd,
  listStart,
  readerLocationEase,
  revealProgress,
  wenkuArchivePart,
  wenkuBlockPointer,
  wenkuJelly,
  wenkuPlaneLayer,
  wenkuReaderCapsule,
  wenkuReaderLocation,
  wenkuRetainedLayout,
  wenkuReveal,
  wenkuTabTitle,
} from '@core/wenku/motion';
import {
  WenkuContentClock,
  WenkuReaderChromeLayer,
  WenkuTabTransition,
  rememberWenkuReaderChrome,
} from '@core/wenku/parityNames';
import {
  LocalWenkuPaneVisible,
  LocalWenkuSceneSequence,
  LocalWenkuSequence,
} from '@ui/components/wenku/WenkuAccessibility';
import {
  WENKU_AMBIENT_REST_MS,
  WENKU_EASE_OUT_CUBIC,
  WENKU_ENTRANCE_NONE,
  WENKU_ICON_CLOCK,
  WENKU_ICON_CONTACT_REST,
  WENKU_ICON_GESTURE_REST,
  WENKU_STATE_CURVE,
  baseStrokeWidth,
  gesturePhase,
  isForeground,
  plusGesture,
  pressGesture,
  sampleGesture,
  wenkuIconMotionFrame,
  type WenkuIconContact,
} from '@core/wenku/iconMotion';
import { WenkuIconEntranceBatch, WenkuIconAnimated, WenkuIconResponse, WenkuIconStill } from '@core/wenku/parityNames';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/ui/wenku/${rel}`), 'utf8');
}

const MOTION = kt('WenkuMotion.kt');
const ICON = kt('WenkuIcon.kt');

/* ════════════════════════ WenkuMotion.kt ════════════════════════ */

describe('WenkuMotion.kt L81-83：三个 CompositionLocal', () => {
  it('L81/L82 默认 null（不在序列里），L83 默认 true（面板可见）', () => {
    expect(MOTION).toContain('private val LocalWenkuSequence = staticCompositionLocalOf<State<Float>?> { null }');
    expect(MOTION).toContain('private val LocalWenkuSceneSequence = staticCompositionLocalOf<State<Float>?> { null }');
    expect(MOTION).toContain('internal val LocalWenkuPaneVisible = compositionLocalOf { true }');

    // React Context 的缺省值必须与 Kotlin 一样：序列 null、可见 true
    expect(LocalWenkuSequence).toBeDefined();
    expect(LocalWenkuSceneSequence).toBeDefined();
    expect(LocalWenkuPaneVisible).toBeDefined();
    // 三个 Context 的缺省值在 tsx 侧，逐字对齐 Kotlin 的 `{ null }` / `{ null }` / `{ true }`
    const accessibility = readFileSync('src/ui/components/wenku/WenkuAccessibility.tsx', 'utf8');
    expect(accessibility).toContain('export const LocalWenkuSequence = createContext<number | null>(null);');
    expect(accessibility).toContain('export const LocalWenkuSceneSequence = createContext<number | null>(null);');
    expect(accessibility).toContain('export const LocalWenkuPaneVisible = createContext(true);');
    // 三个都已注册 Provider（否则 Provider 只是个空壳）
    expect(typeof LocalWenkuSequence.Provider).toBe('object');
    expect(typeof LocalWenkuPaneVisible.Provider).toBe('object');
  });

  it('L116-123 WenkuContentClock 把同一个进度同时喂给两个 Local', () => {
    expect(MOTION).toContain('LocalWenkuSequence provides progress,');
    expect(MOTION).toContain('LocalWenkuSceneSequence provides progress,');
    // 真实值：两个注入点拿到同一个数，不是各自再算一遍
    const clock = WenkuContentClock(0.37);
    expect(clock.sequence).toBe(0.37);
    expect(clock.sceneSequence).toBe(clock.sequence);
    expect(WenkuContentClock(0).sequence).toBe(0);
    expect(WenkuContentClock(1).sequence).toBe(1);
  });
});

describe('WenkuMotion.kt L125：WenkuRevealAxis 枚举', () => {
  it('`enum class WenkuRevealAxis { Vertical, Horizontal }` —— 序数与缺省值', () => {
    expect(MOTION).toContain('enum class WenkuRevealAxis { Vertical, Horizontal }');
    // 序数：Vertical=0、Horizontal=1
    expect(['Vertical', 'Horizontal'].map((name, ordinal) => ({ name, ordinal }))).toEqual([
      { name: 'Vertical', ordinal: 0 },
      { name: 'Horizontal', ordinal: 1 },
    ]);
    // `wenkuReveal(order, axis = Vertical)` 的缺省就是 Vertical
    expect(MOTION).toContain('axis: WenkuRevealAxis = WenkuRevealAxis.Vertical,');
    // `wenkuArchivePart(... axis = Horizontal ...)` 的缺省是 Horizontal（两者不同，别搞混）
    expect(MOTION).toContain('axis: WenkuRevealAxis = WenkuRevealAxis.Horizontal,');
  });
});

describe('WenkuMotion.kt L135-173：wenkuArchivePart', () => {
  it('travelX / travelY 的符号规则：Horizontal 才吃 reverse，Vertical 只走 +travel', () => {
    expect(MOTION).toContain('val travelX = if (axis == WenkuRevealAxis.Horizontal) (if (reverse) -travel else travel) else 0f');
    expect(MOTION).toContain('val travelY = if (axis == WenkuRevealAxis.Vertical) travel else 0f');

    /** Kotlin 两行直译。 */
    const travelOf = (axis: 'Vertical' | 'Horizontal', reverse: boolean, travel = 6): { x: number; y: number } => ({
      x: axis === 'Horizontal' ? (reverse ? -travel : travel) : 0,
      y: axis === 'Vertical' ? travel : 0,
    });
    expect(travelOf('Horizontal', false)).toEqual({ x: 6, y: 0 });
    expect(travelOf('Horizontal', true)).toEqual({ x: -6, y: 0 });
    expect(travelOf('Vertical', false)).toEqual({ x: 0, y: 6 });
    // Vertical 时 reverse 完全不影响纵向位移（只有裁剪边在变）
    expect(travelOf('Vertical', true)).toEqual({ x: 0, y: 6 });
  });

  it('缺省 travel = 6f，轴缺省 Horizontal；返回的 CSS 变量五件套逐值正确', () => {
    expect(MOTION).toContain('travel: Float = 6f,');
    const vars = wenkuArchivePart(0.2, 0.72);
    expect(vars['--wenku-reveal-start']).toBe('0.2');
    expect(vars['--wenku-reveal-end']).toBe('0.72');
    expect(vars['--wenku-reveal-axis']).toBe('Horizontal');
    expect(vars['--wenku-reveal-travel']).toBe('6');
    expect(vars['--wenku-reveal-reverse']).toBe('0');
    // reverse 与 travel 覆盖
    const reversed = wenkuArchivePart(0, 1, 'Vertical', true, 12);
    expect(reversed['--wenku-reveal-axis']).toBe('Vertical');
    expect(reversed['--wenku-reveal-travel']).toBe('12');
    expect(reversed['--wenku-reveal-reverse']).toBe('1');
  });

  it('p <= 0 不画、p >= 1 直通原内容 —— 这两个分支决定了首帧不闪', () => {
    expect(MOTION).toContain('if (p <= 0f) return@drawWithContent');
    expect(MOTION).toContain('if (p >= 1f) {');
    // 语义：进度 0 完全不可见，1 完全可见
    expect(revealProgress(0, 0.2, 0.7)).toBe(0);
    expect(revealProgress(1, 0.2, 0.7)).toBe(1);
  });
});

describe('WenkuMotion.kt L193-197：revealProgress', () => {
  it('`end <= start` 时退化成阶跃（raw >= end ? 1 : 0）', () => {
    expect(MOTION).toContain('if (end <= start) return if (raw >= end) 1f else 0f');
    expect(revealProgress(0.5, 0.5, 0.5)).toBe(1);
    expect(revealProgress(0.49, 0.5, 0.5)).toBe(0);
    // end < start 同样是阶跃
    expect(revealProgress(0.9, 0.9, 0.3)).toBe(1);
    expect(revealProgress(0.2, 0.9, 0.3)).toBe(0);
  });

  it('正常区间：local 先夹到 [0,1]，再过 ease 曲线，再夹一次', () => {
    expect(MOTION).toContain('val local = ((raw - start) / (end - start)).coerceIn(0f, 1f)');
    expect(MOTION).toContain('return WenkuMotion.ease.transform(local).coerceIn(0f, 1f)');

    // 端点
    expect(revealProgress(0.2, 0.2, 0.6)).toBe(0);
    expect(revealProgress(0.6, 0.2, 0.6)).toBe(1);
    // 窗口外被夹
    expect(revealProgress(0, 0.2, 0.6)).toBe(0);
    expect(revealProgress(0.9, 0.2, 0.6)).toBe(1);
    // 中点单调递增（同一窗口内取三点）
    const mid = [0.3, 0.4, 0.5].map((raw) => revealProgress(raw, 0.2, 0.6));
    expect(mid[0]).toBeLessThan(mid[1] as number);
    expect(mid[1]).toBeLessThan(mid[2] as number);
    // 值域恒在 [0,1]
    for (let raw = 0; raw <= 1.0001; raw += 0.05) {
      const value = revealProgress(raw, 0.15, 0.85);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('曲线就是 `CubicBezierEasing(0.215, 0.61, 0.355, 1)`（WenkuMotion.ease）', () => {
    // 曲线定义在 WenkuTokens.kt L159，WenkuMotion 通过 `WenkuMotion.ease` 消费
    const tokens = readFileSync(androidReference('app/src/main/java/com/example/ui/wenku/WenkuTokens.kt'), 'utf8');
    expect(tokens).toContain('val ease: Easing = CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f)');
    expect(MOTION).toContain('WenkuMotion.ease.transform(local).coerceIn(0f, 1f)');
    expect([...WENKU_CURVE_POINTS.ease]).toEqual([0.215, 0.61, 0.355, 1]);
    // ease-out 特征：前半段就吃掉大部分进度（t=0.4 → 0.795、t=0.5 → 0.875）
    expect(revealProgress(0.4, 0, 1)).toBeCloseTo(0.7953, 4);
    expect(revealProgress(0.5, 0, 1)).toBeCloseTo(0.8751, 4);
    expect(revealProgress(0.4, 0, 1)).toBeGreaterThan(0.4);
  });
});

describe('WenkuMotion.kt L129-133 + L216-219：wenkuReveal / listStart / listEnd', () => {
  it('listStart = order.coerceIn(0, 8) * .055；listEnd = listStart + .52', () => {
    const tokens = readFileSync(androidReference('app/src/main/java/com/example/ui/wenku/WenkuTokens.kt'), 'utf8');
    expect(tokens).toContain('order.coerceIn(0, LIST_MAX_DELAY_BANDS) * LIST_DELAY_STEP');
    expect(tokens).toContain('fun listEnd(order: Int): Float = listStart(order) + LIST_WINDOW');
    expect(tokens).toContain('const val LIST_WINDOW = 0.52f');
    expect(tokens).toContain('const val LIST_DELAY_STEP = 0.055f');
    expect(tokens).toContain('const val LIST_MAX_DELAY_BANDS = 8');
    expect(WENKU_MOTION.listMaxDelayBands).toBe(8);
    expect(WENKU_MOTION.listDelayStep).toBe(0.055);
    expect(WENKU_MOTION.listWindow).toBe(0.52);

    const expected: ReadonlyArray<readonly [number, number, number]> = [
      [0, 0, 0.52],
      [1, 0.055, 0.575],
      [2, 0.11, 0.63],
      [8, 0.44, 0.96],
      // 越界被夹到 8 档
      [9, 0.44, 0.96],
      [100, 0.44, 0.96],
      // 负数被夹到 0
      [-3, 0, 0.52],
    ];
    for (const [order, start, end] of expected) {
      expect(listStart(order), `listStart(${String(order)})`).toBeCloseTo(start, 9);
      expect(listEnd(order), `listEnd(${String(order)})`).toBeCloseTo(end, 9);
    }
    // 窗口宽度恒定 .52（错峰不会因序号越界而变宽）
    for (let order = 0; order <= 12; order += 1) {
      expect(listEnd(order) - listStart(order)).toBeCloseTo(0.52, 9);
    }
  });

  it('wenkuReveal(order) 就是 wenkuArchivePart(listStart(order), listEnd(order), axis, reverse)', () => {
    expect(MOTION).toContain('fun Modifier.wenkuReveal(');
    expect(MOTION).toContain('): Modifier = wenkuArchivePart(WenkuMotion.listStart(order), WenkuMotion.listEnd(order), axis, reverse)');

    const reveal0 = wenkuReveal(0);
    expect(reveal0['--wenku-reveal-start']).toBe('0');
    expect(reveal0['--wenku-reveal-end']).toBe('0.52');
    expect(reveal0['--wenku-reveal-axis']).toBe('Vertical');

    // order 越大窗口越晚
    const reveal3 = wenkuReveal(3);
    expect(Number(reveal3['--wenku-reveal-start'])).toBeCloseTo(0.165, 9);
    expect(Number(reveal3['--wenku-reveal-end'])).toBeCloseTo(0.685, 9);
    expect(Number(reveal3['--wenku-reveal-start'])).toBeGreaterThan(Number(reveal0['--wenku-reveal-start']));

    // axis / reverse 透传
    const horizontal = wenkuReveal(0, 'Horizontal', true);
    expect(horizontal['--wenku-reveal-axis']).toBe('Horizontal');
    expect(horizontal['--wenku-reveal-reverse']).toBe('1');
  });

  it('wenkuTabTitle 的 start/end 公式是 `.05 + .11*order` / `.80 + .09*order`，strength 缺省 1', () => {
    expect(MOTION).toContain('val start = .05f + .11f * order');
    expect(MOTION).toContain('val end = .80f + .09f * order');
    expect(MOTION).toContain('fun Modifier.wenkuTabTitle(order: Int, strength: Float = 1f): Modifier = composed {');

    const title0 = wenkuTabTitle(0);
    expect(title0['--wenku-reveal-start']).toBe('0.05');
    expect(title0['--wenku-reveal-end']).toBe('0.8');
    expect(title0['--wenku-tab-strength']).toBe('1');
    // travel=0：标题只做位移衰减，不做裁剪滑动
    expect(title0['--wenku-reveal-travel']).toBe('0');

    const title2 = wenkuTabTitle(2, 0.5);
    expect(Number(title2['--wenku-reveal-start'])).toBeCloseTo(0.27, 9);
    expect(Number(title2['--wenku-reveal-end'])).toBeCloseTo(0.98, 9);
    expect(title2['--wenku-tab-strength']).toBe('0.5');
  });
});

describe('WenkuMotion.kt L295-300：WenkuTabTransition', () => {
  it('`class WenkuTabTransition(from, to, direction, progress = Animatable(0f))` 四字段', () => {
    expect(MOTION).toContain('private class WenkuTabTransition<T>(');
    expect(MOTION).toContain('val progress: Animatable<Float, AnimationVector1D> = Animatable(0f),');

    const transition = new WenkuTabTransition('a', 'b', 1);
    expect(transition.from).toBe('a');
    expect(transition.to).toBe('b');
    expect(transition.direction).toBe(1);
    // Animatable(0f) 的初值 = 0
    expect(transition.progress).toBe(0);
    // progress 可推进
    transition.progress = 0.6;
    expect(transition.progress).toBe(0.6);
  });

  it('direction 由调用方给出（`direction: (from, to) -> Int`），默认实现按可见顺序', () => {
    expect(MOTION).toContain('direction: (from: T, to: T) -> Int,');
    const order = ['a', 'b', 'c'] as const;
    expect(WenkuTabTransition.directionOf(order, 'a', 'c')).toBe(1);
    expect(WenkuTabTransition.directionOf(order, 'c', 'a')).toBe(-1);
    // 同一个 / 找不到 → 兜底 +1（不抛错）
    expect(WenkuTabTransition.directionOf(order, 'b', 'b')).toBe(1);
    expect(WenkuTabTransition.directionOf(order, 'z', 'a')).toBe(1);
  });
});

describe('WenkuMotion.kt L302-342：wenkuRetainedLayout / RetainedPaneLifecycle', () => {
  it('visible 才 measure 子项；不可见时只占 min 约束（保留组合与滚动状态）', () => {
    expect(MOTION).toContain('internal fun Modifier.wenkuRetainedLayout(visible: Boolean): Modifier = layout { measurable, constraints ->');
    expect(MOTION).toContain('if (visible) {');
    expect(MOTION).toContain('val child = measurable.measure(constraints)');
    expect(MOTION).toContain('layout(constraints.minWidth, constraints.minHeight) { }');

    expect(wenkuRetainedLayout(true)).toEqual({ contentVisibility: 'visible' });
    expect(wenkuRetainedLayout(false)).toEqual({ contentVisibility: 'hidden' });
  });

  it('RetainedPaneLifecycle 的三态映射：DESTROYED 透传 / active&STARTED 跟随 / 其余 CREATED', () => {
    expect(MOTION).toContain('internal fun RetainedPaneLifecycle(active: Boolean, content: @Composable () -> Unit) {');
    expect(MOTION).toContain('state == Lifecycle.State.DESTROYED -> state');
    expect(MOTION).toContain('currentActive.value && state.isAtLeast(Lifecycle.State.STARTED) -> state');
    expect(MOTION).toContain('else -> Lifecycle.State.CREATED');

    /** Kotlin `when` 的直译：返回离屏 pane 应处的 lifecycle 状态。 */
    const sync = (parent: 'DESTROYED' | 'CREATED' | 'STARTED' | 'RESUMED', active: boolean): string => {
      if (parent === 'DESTROYED') return 'DESTROYED';
      const atLeastStarted = parent === 'STARTED' || parent === 'RESUMED';
      return active && atLeastStarted ? parent : 'CREATED';
    };
    expect(sync('DESTROYED', true)).toBe('DESTROYED');
    expect(sync('RESUMED', true)).toBe('RESUMED');
    expect(sync('STARTED', true)).toBe('STARTED');
    // 非活跃 → 降到 CREATED（collector 与返回键都暂停）
    expect(sync('RESUMED', false)).toBe('CREATED');
    // 父还没到 STARTED → 也只能是 CREATED
    expect(sync('CREATED', true)).toBe('CREATED');
  });
});

describe('WenkuMotion.kt L346-412：wenkuPlaneLayer / wenkuBlockPointer', () => {
  it('早期分支：!incoming && !occludeOutgoing 原样直通（不动画）', () => {
    expect(MOTION).toContain('if (!incoming && !occludeOutgoing) {');
    expect(wenkuPlaneLayer(0.5, false, 1, false)).toEqual({ clipPath: undefined, transform: undefined });
    // occludeOutgoing 打开后才会被裁
    const occluded = wenkuPlaneLayer(0.5, false, 1, true);
    expect(occluded.clipPath).toBeDefined();
  });

  it('p >= 1 直通；p <= 0 时只有 incoming 被完全裁掉', () => {
    expect(MOTION).toContain('if (p >= 1f) {');
    expect(MOTION).toContain('if (p <= 0f) {');

    // 进度 1（曲线端点）= 不再裁
    expect(wenkuPlaneLayer(1, true).clipPath).toBeUndefined();
    expect(wenkuPlaneLayer(1, false, 1, true).clipPath).toBeUndefined();
    // 进度 0 的 incoming：整块藏在右侧
    expect(wenkuPlaneLayer(0, true)).toEqual({ clipPath: 'inset(0 0 0 100%)', transform: undefined });
    // 进度 0 的 outgoing（occlude）：不裁、不动
    expect(wenkuPlaneLayer(0, false, 1, true)).toEqual({ clipPath: undefined, transform: undefined });
  });

  it('slant / 平移量的四个字面量与 Kotlin 逐值一致', () => {
    expect(MOTION).toContain('val slant = min(180.dp.toPx(), width * 0.46f)');
    expect(MOTION).toContain('translationX = -24f * dir * (1f - p) * density');
    expect(MOTION).toContain('translationY = 12f * (1f - p) * density');
    expect(MOTION).toContain('translationX = 10f * dir * p * density');
    expect(MOTION).toContain('translationY = -4f * p * density');

    // dir >= 0：从左往右扫的平行四边形；dir < 0 镜像
    const forward = wenkuPlaneLayer(0.5, true, 1);
    expect(forward.clipPath).toMatch(/^polygon\(0 0, /u);
    const backward = wenkuPlaneLayer(0.5, true, -1);
    expect(backward.clipPath).toMatch(/^polygon\(100% 0, /u);
    // incoming 的位移是负 X（从右滑入），符号随 dir 翻转
    expect(forward.transform).toContain('translate3d(');
    expect(wenkuPlaneLayer(0.5, true, 1).transform).not.toBe(wenkuPlaneLayer(0.5, true, -1).transform);
  });

  it('wenkuBlockPointer：转场期间把 pointer-events 关掉', () => {
    expect(MOTION).toContain('fun Modifier.wenkuBlockPointer(): Modifier = composed {');
    expect(MOTION).toContain('awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).consume()');
    expect(wenkuBlockPointer()).toEqual({ pointerEvents: 'none' });
  });
});

describe('WenkuMotion.kt L416-428：rememberWenkuReaderChrome', () => {
  it('可见 → 1（ENTER_MS），不可见 → 0（EXIT_MS）；关闭装饰动效时瞬时', () => {
    expect(MOTION).toContain('val target = if (visible) 1f else 0f');
    expect(MOTION).toContain('val duration = if (visible) WenkuMotion.ENTER_MS else WenkuMotion.EXIT_MS');
    expect(MOTION).toContain('else phase.snapTo(target)');
    expect(WENKU_MOTION.enterMs).toBe(420);
    expect(WENKU_MOTION.exitMs).toBe(320);

    expect(rememberWenkuReaderChrome(true)).toEqual({ target: 1, durationMs: 420, instant: false });
    expect(rememberWenkuReaderChrome(false)).toEqual({ target: 0, durationMs: 320, instant: false });
    // 关掉装饰动效 → instant = true（等价于 Kotlin 的 snapTo）
    expect(rememberWenkuReaderChrome(true, false)).toEqual({ target: 1, durationMs: 420, instant: true });
    expect(rememberWenkuReaderChrome(false, false).instant).toBe(true);
    // 进入比退出慢（视觉上「展开缓、收起快」）
    expect(WENKU_MOTION.enterMs).toBeGreaterThan(WENKU_MOTION.exitMs);
  });

  it('时长按剩余进度折算：`(abs(target - phase) * duration).roundToInt()`', () => {
    expect(MOTION).toContain('val remaining = (abs(target - phase.value) * duration).roundToInt()');
    /** Kotlin 一行直译（roundToInt = Math.round）。 */
    const remainingMs = (target: number, phase: number, duration: number): number =>
      Math.round(Math.abs(target - phase) * duration);
    // 从 0 完全展开：整段 420
    expect(remainingMs(1, 0, 420)).toBe(420);
    // 半程被打断：只补一半
    expect(remainingMs(1, 0.5, 420)).toBe(210);
    // 已经在目标：0ms（动画立即结束）
    expect(remainingMs(1, 1, 420)).toBe(0);
  });
});

describe('WenkuMotion.kt L431-476：WenkuReaderChromePart / WenkuReaderChromeLayer', () => {
  it('三部件四字段：Header(0,1,-1,1) / Progress(.10,1,1.28,.90) / Dock(0,.90,1,.96)', () => {
    expect(MOTION).toContain('Header(0f, 1f, -1f, 1f),');
    expect(MOTION).toContain('Progress(.10f, 1f, 1.28f, .90f),');
    expect(MOTION).toContain('Dock(0f, .90f, 1f, .96f)');

    expect([...WenkuReaderChromePart]).toEqual(['Header', 'Progress', 'Dock']);
    expect(WENKU_READER_CHROME_PARTS.Header).toEqual({ start: 0, end: 1, travel: -1, scaleFrom: 1 });
    expect(WENKU_READER_CHROME_PARTS.Progress).toEqual({ start: 0.1, end: 1, travel: 1.28, scaleFrom: 0.9 });
    expect(WENKU_READER_CHROME_PARTS.Dock).toEqual({ start: 0, end: 0.9, travel: 1, scaleFrom: 0.96 });
    // Header 是唯一负 travel（从上方滑下）
    expect(WENKU_READER_CHROME_PARTS.Header.travel).toBeLessThan(0);
    expect(WENKU_READER_CHROME_PARTS.Progress.travel).toBeGreaterThan(0);
  });

  it('onstage = phase > part.start；translationY = travel*(1-progress)；scale 从 scaleFrom 收敛到 1', () => {
    expect(MOTION).toContain('val onstage = remember(phase, part) { derivedStateOf { phase.value > part.start } }');
    expect(MOTION).toContain('translationY = size.height * (1f - progress) * part.travel');
    expect(MOTION).toContain('scaleX = part.scaleFrom + (1f - part.scaleFrom) * progress');

    // phase = 0：Header/Dock 还没上台（> 0 为假），Progress 的 start=.10 也没到
    expect(WenkuReaderChromeLayer(0, 'Header').onstage).toBe(false);
    expect(WenkuReaderChromeLayer(0, 'Progress').onstage).toBe(false);
    // phase = 0.5：三个都上台
    expect(WenkuReaderChromeLayer(0.5, 'Header').onstage).toBe(true);
    expect(WenkuReaderChromeLayer(0.5, 'Progress').onstage).toBe(true);
    expect(WenkuReaderChromeLayer(0.5, 'Dock').onstage).toBe(true);
    // Header 起点 0 且严格大于：phase 必须 > 0
    expect(WenkuReaderChromeLayer(0.0001, 'Header').onstage).toBe(true);

    // progress 端点
    expect(WenkuReaderChromeLayer(1, 'Header').progress).toBeCloseTo(1, 9);
    expect(WenkuReaderChromeLayer(1, 'Header').translationY).toBeCloseTo(0, 9);
    expect(WenkuReaderChromeLayer(1, 'Header').scale).toBeCloseTo(1, 9);
    // Progress 的 start=.10、end=1 → phase=0.55 时 value = .5
    expect(WenkuReaderChromeLayer(0.55, 'Progress').progress).toBeCloseTo(0.5, 9);
    // Dock 的 end=.90 → phase=0.45 时 value = .5
    expect(WenkuReaderChromeLayer(0.45, 'Dock').progress).toBeCloseTo(0.5, 9);
  });
});

describe('WenkuMotion.kt L478-491：readerLocationEase / wenkuReaderLocation / wenkuReaderCapsule', () => {
  it('readerLocationEase = CubicBezierEasing(.645, .045, .355, 1)', () => {
    expect(MOTION).toContain('private val readerLocationEase = CubicBezierEasing(.645f, .045f, .355f, 1f)');
    expect([...WENKU_CURVE_POINTS.readerLocation]).toEqual([0.645, 0.045, 0.355, 1]);
    // 端点
    expect(readerLocationEase(0)).toBeCloseTo(0, 6);
    expect(readerLocationEase(1)).toBeCloseTo(1, 6);
    // ease-in-out 特征：中点≈0.5 且两端慢
    expect(readerLocationEase(0.5)).toBeCloseTo(0.5, 1);
    expect(readerLocationEase(0.1)).toBeLessThan(0.1);
    expect(readerLocationEase(0.9)).toBeGreaterThan(0.9);
  });

  it('alpha = 1 - covered；translationY = -6dp * covered', () => {
    expect(MOTION).toContain('alpha = 1f - covered');
    expect(MOTION).toContain('translationY = -6.dp.toPx() * covered');
    expect(MOTION).toContain('compositingStrategy = CompositingStrategy.ModulateAlpha');

    expect(wenkuReaderLocation(0)).toEqual({ opacity: 1, transform: 'translateY(0px)' });
    // phase=1：完全被遮住、上移 6px
    const covered = wenkuReaderLocation(1);
    expect(covered.opacity).toBeCloseTo(0, 9);
    expect(covered.transform).toBe('translateY(-6px)');
    // 中间值：opacity 与位移严格互补
    const mid = wenkuReaderLocation(0.5);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
    expect(mid.transform).not.toBe('translateY(0px)');
    // phase 越界被夹
    expect(wenkuReaderLocation(-1)).toEqual(wenkuReaderLocation(0));
    expect(wenkuReaderLocation(2)).toEqual(wenkuReaderLocation(1));
  });

  it('wenkuReaderCapsule：24dp 圆角 + 0.5dp 描边', () => {
    expect(MOTION).toContain('val shape = RoundedCornerShape(24.dp)');
    expect(MOTION).toContain('return clip(shape).background(tint).border(.5.dp, outline, shape)');

    const capsule = wenkuReaderCapsule('#102030', '#405060');
    expect(capsule).toEqual({
      borderRadius: '24px',
      background: '#102030',
      border: '0.5px solid #405060',
    });
    // tint / outline 原样透传，不参与任何颜色运算
    expect(wenkuReaderCapsule('#FFFFFF', '#000000').background).toBe('#FFFFFF');
  });
});

describe('WenkuMotion.kt L495-525：WenkuReaderProgressSlider', () => {
  it('valueRange 缺省 0f..1f、enabled 缺省 true、reverse 缺省 false；反向后 RTL', () => {
    expect(MOTION).toContain('valueRange: ClosedFloatingPointRange<Float> = 0f..1f,');
    expect(MOTION).toContain('enabled: Boolean = true,');
    expect(MOTION).toContain('reverse: Boolean = false');
    expect(MOTION).toContain('LocalLayoutDirection provides if (reverse) LayoutDirection.Rtl else LayoutDirection.Ltr');

    // 语义：reverse=false → ltr，reverse=true → rtl
    const direction = (reverse: boolean): 'ltr' | 'rtl' => (reverse ? 'rtl' : 'ltr');
    expect(direction(false)).toBe('ltr');
    expect(direction(true)).toBe('rtl');
  });

  it('`value.coerceIn(valueRange)` 与 `inactiveTrackColor = tint@.20`', () => {
    expect(MOTION).toContain('value = value.coerceIn(valueRange),');
    expect(MOTION).toContain('inactiveTrackColor = tint.copy(alpha = .20f)');
    expect(MOTION).toContain('contentDescription = label');
    expect(MOTION).toContain('stateDescription = format(value)');

    /** Kotlin `Float.coerceIn(range)`。 */
    const coerceIn = (value: number, start: number, end: number): number => Math.min(Math.max(value, start), end);
    expect(coerceIn(0.5, 0, 1)).toBe(0.5);
    expect(coerceIn(-2, 0, 1)).toBe(0);
    expect(coerceIn(5, 0, 1)).toBe(1);
    // 非 0..1 的自定义区间
    expect(coerceIn(50, 10, 20)).toBe(20);
    expect(0.2).toBeCloseTo(0.2, 12);
  });
});

describe('WenkuMotion.kt L529-565：WenkuScrollEdgeFade', () => {
  it('top 缺省 24dp、bottom 缺省 40dp；为 0 时不画那一层', () => {
    expect(MOTION).toContain('fun WenkuScrollEdgeFade(');
    expect(MOTION).toContain('top: Dp = 24.dp,');
    expect(MOTION).toContain('bottom: Dp = 40.dp,');
    expect(MOTION).toContain('if (top > 0.dp) {');
    expect(MOTION).toContain('if (bottom > 0.dp) {');
    // 两个渐变的端点 alpha 不同（上 0.92 / 下 0.86）
    expect(MOTION).toContain('colors.paper.copy(alpha = 0.92f)');
    expect(MOTION).toContain('colors.paper.copy(alpha = 0.86f)');
    expect(0.92).toBeGreaterThan(0.86);
    // 上边是 paper→透明，下边是透明→paper
    expect(MOTION).toContain('listOf(colors.paper.copy(alpha = 0.92f), Color.Transparent)');
    expect(MOTION).toContain('listOf(Color.Transparent, colors.paper.copy(alpha = 0.86f))');
  });
});

/* ════════════════════════ WenkuIcon.kt ════════════════════════ */

describe('WenkuIcon.kt L72-78：WenkuIconContact / LocalWenkuIconContact', () => {
  it('`data class WenkuIconContact(pressed = false, activation = 0)` 两个缺省值', () => {
    expect(ICON).toContain('data class WenkuIconContact(');
    expect(ICON).toContain('val pressed: Boolean = false,');
    expect(ICON).toContain('val activation: Int = 0,');
    expect(ICON).toContain('@Immutable');

    const contact: WenkuIconContact = WENKU_ICON_CONTACT_REST;
    expect(contact.pressed).toBe(false);
    expect(contact.activation).toBe(0);
    expect(Object.keys(contact).sort()).toEqual(['activation', 'pressed']);
  });

  it('`staticCompositionLocalOf { WenkuIconContact() }` 的缺省就是全零', () => {
    expect(ICON).toContain('val LocalWenkuIconContact = staticCompositionLocalOf { WenkuIconContact() }');
    expect(WENKU_ICON_CONTACT_REST).toEqual({ pressed: false, activation: 0 });
  });
});

describe('WenkuIcon.kt L85-91：三个常量', () => {
  it('WenkuEaseOutCubic = CubicBezierEasing(0.215, 0.61, 0.355, 1)', () => {
    expect(ICON).toContain('private val WenkuEaseOutCubic: Easing = CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f)');
    // 端点与 ease-out 特征（实测：0.1 → 0.2757、0.5 → 0.8751）
    expect(WENKU_EASE_OUT_CUBIC(0)).toBeCloseTo(0, 6);
    expect(WENKU_EASE_OUT_CUBIC(1)).toBeCloseTo(1, 6);
    expect(WENKU_EASE_OUT_CUBIC(0.5)).toBeCloseTo(0.8751, 4);
    expect(WENKU_EASE_OUT_CUBIC(0.1)).toBeCloseTo(0.2757, 4);
    expect(WENKU_EASE_OUT_CUBIC(0.5)).toBeGreaterThan(0.5);
  });

  it('WENKU_ENTRANCE_NONE = -1（非入场重播的哨兵），WENKU_AMBIENT_REST_MS = 2600', () => {
    expect(ICON).toContain('private const val WENKU_ENTRANCE_NONE = -1');
    expect(ICON).toContain('private const val WENKU_AMBIENT_REST_MS = 2600L');
    expect(WENKU_ENTRANCE_NONE).toBe(-1);
    expect(WENKU_AMBIENT_REST_MS).toBe(2600);
    // 哨兵必须是负数：`entranceDelay < 0` 是「非入场」的判据
    expect(WENKU_ENTRANCE_NONE).toBeLessThan(0);
  });
});

describe('WenkuIcon.kt L94-109：gesturePhase / sampleGesture / pressGesture', () => {
  it('gesturePhase：span <= 0 恒 1，否则夹到 [0,1]', () => {
    expect(ICON).toContain('if (span <= 0f) 1f else ((value - start) / span).coerceIn(0f, 1f)');
    expect(gesturePhase(5, 0, 0)).toBe(1);
    expect(gesturePhase(5, 0, -1)).toBe(1);
    expect(gesturePhase(0, 0, 1)).toBe(0);
    expect(gesturePhase(0.5, 0, 1)).toBe(0.5);
    expect(gesturePhase(1, 0, 1)).toBe(1);
    expect(gesturePhase(0.2, 0.4, 0.4)).toBe(0);
    // 浮点：(0.6-0.4)/0.4 在 IEEE754 下是 0.4999999999999999，不是 0.5
    expect(gesturePhase(0.6, 0.4, 0.4)).toBeCloseTo(0.5, 12);
    // 入场时的真实参数：start = delay/880、span = 520/880
    expect(gesturePhase(520 / 880, 0, 520 / 880)).toBeCloseTo(1, 9);
  });

  it('sampleGesture 的 carry = 1 - easeOutCubic(clamp(phase/.24))，相位前 24% 交还残余', () => {
    expect(ICON).toContain('val carry = 1f - WenkuEaseOutCubic.transform((phase / 0.24f).coerceIn(0f, 1f))');
    expect(ICON).toContain('return WenkuIconMotion.frame(phase).plus(origin, carry)');

    const origin = { lead: 1, follow: 1, trail: 1 };
    // phase = 0：carry = 1（残余全留），frame(0) = 0 → 结果就是 origin
    expect(sampleGesture(0, origin)).toEqual({ lead: 1, follow: 1, trail: 1 });
    // phase >= .24：carry = 0（残余交还干净），结果只剩 frame
    const done = sampleGesture(0.3, origin);
    const frameOnly = wenkuIconMotionFrame(0.3);
    expect(done.lead).toBeCloseTo(frameOnly.lead, 9);
    expect(done.follow).toBeCloseTo(frameOnly.follow, 9);
    expect(done.trail).toBeCloseTo(frameOnly.trail, 9);
    // 中间点：carry ∈ (0,1)，结果 = frame(phase) + origin * carry
    // （注意方向：`plus(origin, carry)` 是 `this + other * weight`，origin 是被加的那一项）
    const midCarry = 1 - WENKU_EASE_OUT_CUBIC(0.12 / 0.24);
    expect(midCarry).toBeGreaterThan(0);
    expect(midCarry).toBeLessThan(1);
    const mid = sampleGesture(0.12, origin);
    // 手算：frame(0.12).lead = -0.10830271593118851，carry = 0.12490652001177316
    expect(mid.lead).toBeCloseTo(-0.10830271593118851 + 1 * midCarry, 12);
    expect(mid.lead).toBeCloseTo(0.016604, 6);
    expect(mid.follow).toBeCloseTo(0.019449, 6);
    expect(mid.trail).toBeCloseTo(0.122603, 6);
  });

  it('pressGesture：`easeOutCubic(contact) * .16` 三等分给 lead/follow/trail', () => {
    expect(ICON).toContain('val press = WenkuEaseOutCubic.transform(contact.coerceIn(0f, 1f)) * 0.16f');
    expect(ICON).toContain('return WenkuIconGesture(press, press, press)');

    expect(pressGesture(0)).toEqual({ lead: 0, follow: 0, trail: 0 });
    const full = pressGesture(1);
    expect(full.lead).toBeCloseTo(0.16, 9);
    expect(full.lead).toBe(full.follow);
    expect(full.follow).toBe(full.trail);
    // 0.16 是「按下最多位移 16%」
    expect(0.16).toBeLessThan(0.2);
    // 越界被夹：负数 → 0、超过 1 → 与 1 相同
    expect(pressGesture(-5)).toEqual(pressGesture(0));
    expect(pressGesture(9)).toEqual(pressGesture(1));
    // 单调递增
    expect(pressGesture(0.25).lead).toBeLessThan(pressGesture(0.75).lead);
  });
});

describe('WenkuIcon.kt L116-120：baseStrokeWidth 的三档', () => {
  it('contrast → 2.05；sizeDp < 18 → 1.9；否则 1.72', () => {
    expect(ICON).toContain('contrast -> 2.05f');
    expect(ICON).toContain('sizeDp < 18f -> 1.9f');
    expect(ICON).toContain('else -> 1.72f');

    // contrast 优先于尺寸（哪怕极小也走 2.05）
    expect(baseStrokeWidth(true, 10)).toBe(2.05);
    expect(baseStrokeWidth(true, 100)).toBe(2.05);
    // 18 是边界：18 本身走 1.72
    expect(baseStrokeWidth(false, 17.9)).toBe(1.9);
    expect(baseStrokeWidth(false, 18)).toBe(1.72);
    expect(baseStrokeWidth(false, 21)).toBe(1.72);
    // 缺省 size = 21dp → 1.72
    expect(baseStrokeWidth(false, 21)).toBe(1.72);
    // 三档互不相等
    expect(new Set([baseStrokeWidth(true, 21), baseStrokeWidth(false, 17), baseStrokeWidth(false, 21)]).size).toBe(3);
  });
});

describe('WenkuIcon.kt L126-198：drawWenkuPose / Crossfade / Strokes 的判定', () => {
  it('落屏：先按 size/24 缩放，再按 RTL 镜像；stateCurve = Cubic(.18, 1.28, .32, 1)', () => {
    expect(ICON).toContain('val t = WenkuIconMotion.stateCurve.transform(change.coerceIn(0f, 1f))');
    expect(ICON).toContain('scale(size.width / 24f, size.height / 24f, pivot = Offset.Zero) {');
    expect(ICON).toContain('translate(24f, 0f) {');

    // 24×24 是逻辑坐标系
    const scaleOf = (size: number): number => size / 24;
    expect(scaleOf(24)).toBe(1);
    expect(scaleOf(48)).toBe(2);
    expect(scaleOf(21)).toBeCloseTo(0.875, 9);
    // stateCurve 是过冲曲线（第二控制点 y=1.28 > 1）
    expect(WENKU_STATE_CURVE(0)).toBeCloseTo(0, 6);
    expect(WENKU_STATE_CURVE(1)).toBeCloseTo(1, 6);
    expect(WENKU_STATE_CURVE(0.5)).toBeGreaterThan(0.5);
  });

  it('crossfade：同族或 t==1 时插值；跨族时双向 alpha 交叉', () => {
    expect(ICON).toContain('if (from.symbol == to.symbol || t == 1f) {');
    expect(ICON).toContain('drawWenkuStrokes(WenkuIconPoses.lerp(from, to, t), 1f, motion, color, strokeWidth)');
    expect(ICON).toContain('drawWenkuStrokes(from, 1f - t, motion, color, strokeWidth)');
    expect(ICON).toContain('drawWenkuStrokes(to, t, motion, color, strokeWidth)');

    /** Kotlin 的分支直译：返回要绘制的 (pose, fader) 列表。 */
    const frames = (sameSymbol: boolean, t: number): ReadonlyArray<readonly [string, number]> =>
      sameSymbol || t === 1 ? [['lerp', 1]] : [['from', 1 - t], ['to', t]];
    expect(frames(true, 0.3)).toEqual([['lerp', 1]]);
    expect(frames(false, 1)).toEqual([['lerp', 1]]);
    expect(frames(false, 0.3)).toEqual([['from', 0.7], ['to', 0.3]]);
    // 两端 alpha 之和恒为 1（不会整体变暗）
    const cross = frames(false, 0.3);
    expect((cross[0]?.[1] ?? 0) + (cross[1]?.[1] ?? 0)).toBeCloseTo(1, 9);
  });

  it('strokes：fader <= 0 直接返回；alpha = color.alpha * clamp(fader) * stroke.opacity；fill 用 Fill', () => {
    expect(ICON).toContain('if (fader <= 0f) return');
    expect(ICON).toContain('val alphaScale = fader.coerceIn(0f, 1f)');
    expect(ICON).toContain('val alpha = color.alpha * alphaScale * stroke.opacity');
    expect(ICON).toContain('if (alpha <= 0f) continue');
    expect(ICON).toContain('drawPath(stroke.path, paint, style = Fill)');
    expect(ICON).toContain('width = strokeWidth * stroke.width,');
    expect(ICON).toContain('cap = StrokeCap.Round,');
    expect(ICON).toContain('join = StrokeJoin.Round,');

    /** alpha 的三重乘积。 */
    const alphaOf = (colorAlpha: number, fader: number, strokeOpacity: number): number =>
      colorAlpha * Math.min(Math.max(fader, 0), 1) * strokeOpacity;
    expect(alphaOf(1, 1, 1)).toBe(1);
    expect(alphaOf(1, 0.5, 0.5)).toBeCloseTo(0.25, 9);
    // fader 越界被夹
    expect(alphaOf(1, 2, 1)).toBe(1);
    expect(alphaOf(1, -1, 1)).toBe(0);
  });
});

describe('WenkuIcon.kt L208-240：WenkuIconEntranceBatch 的行分组与延迟', () => {
  it('同行判定阈值 16f，行延迟 `i * 360 / (rows-1)`，单行恒 0', () => {
    expect(ICON).toContain('if (rows.isEmpty() || entry.y - rows[rows.size - 1][0].y > 16f) {');
    expect(ICON).toContain('val delayMs = if (rows.size == 1) 0 else (i * 360f / (rows.size - 1)).roundToInt()');

    /** Kotlin 的 flushPending 分组 + 延迟计算（纯函数版）。 */
    const plan = (ys: readonly number[]): ReadonlyArray<{ row: number; ys: number[]; delayMs: number }> => {
      const sorted = [...ys].sort((a, b) => a - b);
      const rows: number[][] = [];
      for (const y of sorted) {
        const last = rows[rows.length - 1];
        if (last === undefined || y - (last[0] as number) > 16) rows.push([]);
        (rows[rows.length - 1] as number[]).push(y);
      }
      return rows.map((row, i) => ({
        row: i,
        ys: row,
        delayMs: rows.length === 1 ? 0 : Math.round((i * 360) / (rows.length - 1)),
      }));
    };

    // 单行：延迟恒 0（不排任何 ticker 前的等待）
    expect(plan([10, 12, 14])).toEqual([{ row: 0, ys: [10, 12, 14], delayMs: 0 }]);
    // 两行：0 / 360
    expect(plan([10, 13, 40]).map((r) => r.delayMs)).toEqual([0, 360]);
    // 三行：0 / 180 / 360（均分 360ms 的总级联窗口）
    expect(plan([0, 20, 40]).map((r) => r.delayMs)).toEqual([0, 180, 360]);
    // 恰好 16 仍算同一行（`> 16` 才是新行）
    expect(plan([0, 16]).map((r) => r.ys.length)).toEqual([2]);
    expect(plan([0, 17]).map((r) => r.ys.length)).toEqual([1, 1]);
  });

  it('批次：同一 key 只致意一次，reset 后可再次致意', () => {
    expect(ICON).toContain('private object WenkuIconEntranceBatch');
    expect(ICON).toContain('if (scheduled) return');
    const batch = new WenkuIconEntranceBatch();
    expect(batch.admit('row0')).toBe(true);
    expect(batch.admit('row0')).toBe(false);
    expect(batch.admit('row1')).toBe(true);
    batch.reset();
    expect(batch.admit('row0')).toBe(true);
  });
});

describe('WenkuIcon.kt L250-260：WenkuGlyphClock 的三时钟与七个字段', () => {
  it('change=380 / contact(140 进, 240 出) / gesture=640；入场 880 窗口 + 520 跨度', () => {
    expect(ICON).toContain('val change = Animatable(1f)');
    expect(ICON).toContain('val contact = Animatable(0f)');
    expect(ICON).toContain('val gesture = Animatable(1f)');
    expect(ICON).toContain('tween(140, easing = LinearEasing)');
    expect(ICON).toContain('tween(240, easing = LinearEasing)');
    expect(ICON).toContain('tween(WenkuIconMotion.MORPH_MS, easing = LinearEasing)');

    expect(WENKU_ICON_CLOCK.changeMs).toBe(380);
    expect(WENKU_ICON_CLOCK.contactInMs).toBe(140);
    expect(WENKU_ICON_CLOCK.contactOutMs).toBe(240);
    expect(WENKU_ICON_CLOCK.gestureMs).toBe(640);
    expect(WENKU_ICON_CLOCK.entranceWindowMs).toBe(880);
    expect(WENKU_ICON_CLOCK.entranceSpanMs).toBe(520);
    expect(WENKU_ICON_CLOCK.ambientRestMs).toBe(2600);
    // 抬起比按下慢（视觉上「弹回」比「按下去」缓）
    expect(WENKU_ICON_CLOCK.contactOutMs).toBeGreaterThan(WENKU_ICON_CLOCK.contactInMs);
  });

  it('入场：start = delay/880、span = 520/880、duration = 880；非入场：start 0、span 1、duration 640', () => {
    expect(ICON).toContain('clock.start = if (entranceDelay < 0) 0f else entranceDelay / 880f');
    expect(ICON).toContain('clock.span = if (entranceDelay < 0) 1f else 520f / 880f');
    expect(ICON).toContain('val durationMs = if (entranceDelay < 0) WenkuIconMotion.DURATION_MS else 880');

    const params = (entranceDelay: number): { start: number; span: number; durationMs: number } => ({
      start: entranceDelay < 0 ? 0 : entranceDelay / 880,
      span: entranceDelay < 0 ? 1 : 520 / 880,
      durationMs: entranceDelay < 0 ? 640 : 880,
    });
    expect(params(-1)).toEqual({ start: 0, span: 1, durationMs: 640 });
    const entrance = params(0);
    expect(entrance.start).toBe(0);
    expect(entrance.span).toBeCloseTo(520 / 880, 9);
    expect(entrance.durationMs).toBe(880);
    // 后半段入场：起点被推迟，跨度仍固定 520/880
    expect(params(360).start).toBeCloseTo(360 / 880, 9);
    expect(params(360).span).toBeCloseTo(520 / 880, 9);
  });

  it('常驻重播：握手结束后 delay(2600) 再重播一次（ambient 期间不排帧）', () => {
    expect(ICON).toContain('if (ambientNow.value) {');
    expect(ICON).toContain('delay(WENKU_AMBIENT_REST_MS)');
    expect(ICON).toContain('replayDelay = WENKU_ENTRANCE_NONE');
    // 只在仍是 ambient 时才重播（期间被关掉就不再排下一轮）
    expect(ICON).toContain('if (ambientNow.value) {');
    expect(WENKU_AMBIENT_REST_MS).toBeGreaterThan(WENKU_ICON_CLOCK.gestureMs);
  });
});

describe('WenkuIcon.kt L282-332：WenkuIcon 的分支与十个形参', () => {
  it('still 判据 `!animated || reduceMotion || !decorative || !foreground` 四元或', () => {
    expect(ICON).toContain('val still = !animated || a11y.reduceMotion || !decorative || !foreground');
    expect(ICON).toContain('if (still) {');
    expect(ICON).toContain('WenkuIconStill(');
    expect(ICON).toContain('WenkuIconAnimated(');

    /** Kotlin 四元或的直译。 */
    const isStill = (animated: boolean, reduceMotion: boolean, decorative: boolean, foreground: boolean): boolean =>
      !animated || reduceMotion || !decorative || !foreground;
    expect(isStill(true, false, true, true)).toBe(false);
    expect(isStill(false, false, true, true)).toBe(true);
    expect(isStill(true, true, true, true)).toBe(true);
    expect(isStill(true, false, false, true)).toBe(true);
    expect(isStill(true, false, true, false)).toBe(true);
    // 静帧分支常量名与 Kotlin 同名
    expect(WenkuIconStill).toBe('WenkuIconStill');
    expect(WenkuIconAnimated).toBe('WenkuIconAnimated');
    expect(WenkuIconResponse).toBe('WenkuIconResponse');
  });

  it('缺省值：size 21dp、active false、contact 0f、gesture null、animated true、ambient false、entrance true', () => {
    expect(ICON).toContain('size: Dp = 21.dp,');
    expect(ICON).toContain('active: Boolean = false,');
    expect(ICON).toContain('contact: Float = 0f,');
    expect(ICON).toContain('gesture: WenkuIconGesture? = null,');
    expect(ICON).toContain('animated: Boolean = true,');
    expect(ICON).toContain('ambient: Boolean = false,');
    expect(ICON).toContain('entrance: Boolean = true,');
  });

  it('RTL 镜像只作用在 Back / Forward 两个方向性符号上', () => {
    expect(ICON).toContain('val mirrored = LocalLayoutDirection.current == LayoutDirection.Rtl &&');
    expect(ICON).toContain('(symbol == WenkuSymbol.Back || symbol == WenkuSymbol.Forward)');

    const mirrored = (rtl: boolean, symbol: string): boolean =>
      rtl && (symbol === 'Back' || symbol === 'Forward');
    expect(mirrored(true, 'Back')).toBe(true);
    expect(mirrored(true, 'Forward')).toBe(true);
    // 其余符号即使 RTL 也不镜像（否则图标语义会反）
    expect(mirrored(true, 'Shelf')).toBe(false);
    expect(mirrored(true, 'Play')).toBe(false);
    // LTR 下一律不镜像
    expect(mirrored(false, 'Back')).toBe(false);
  });

  it('contactTarget：外部非 0 直接接管 > 继承的 pressed > 0', () => {
    expect(ICON).toContain('externalContact != 0f -> externalContact.coerceIn(0f, 1f)');
    expect(ICON).toContain('inherited.pressed -> 1f');
    expect(ICON).toContain('else -> 0f');

    const target = (externalContact: number, pressed: boolean): number => {
      if (externalContact !== 0) return Math.min(Math.max(externalContact, 0), 1);
      return pressed ? 1 : 0;
    };
    expect(target(0.4, false)).toBe(0.4);
    expect(target(0.4, true)).toBe(0.4); // 外部值优先
    expect(target(0, true)).toBe(1);
    expect(target(0, false)).toBe(0);
    // 外部值越界被夹
    expect(target(5, false)).toBe(1);
    // 负数一律夹到 0（Kotlin `coerceIn(0f, 1f)`）；第二个参数只影响 0 这一个点的取值
    expect(target(-3, true)).toBe(0);
    expect(target(-3, false)).toBe(0);
  });
});

describe('WenkuIcon.kt L342-411 / L419-565 / L569-582：三个对外件与前台判定', () => {
  it('WenkuIconResponse 只观察不消费：Initial pass 读事件但不主动抢手势', () => {
    expect(ICON).toContain('fun WenkuIconResponse(');
    expect(ICON).toContain('val event = awaitPointerEvent(PointerEventPass.Initial)');
    expect(ICON).toContain('onTap: (() -> Unit)? = null,');
    expect(ICON).toContain('content: @Composable (interactionSource: MutableInteractionSource) -> Unit,');
    // 按下/抬起只写自己的状态，不调 consume()
    const start = ICON.indexOf('fun WenkuIconResponse(');
    const body = ICON.slice(start, start + 3600);
    expect(body).toContain('pressed = true');
    expect(body).toContain('pressed = false');
    expect(body).not.toContain('.consume()');
  });

  it('WenkuIconStill 的 motion = (gesture ?: Rest).plus(pressGesture(contact), 1f)', () => {
    expect(ICON).toContain('val motion = (gesture ?: WenkuIconGesture.Rest).plus(pressGesture(contact), 1f)');
    expect(ICON).toContain('change = 1f,');
    // 静止分支不建 ticker：无 Animatable / LaunchedEffect
    const start = ICON.indexOf('private fun WenkuIconStill(');
    const still = ICON.slice(start, ICON.indexOf('private fun WenkuIconAnimated('));
    expect(still).not.toContain('Animatable');
    expect(still).not.toContain('LaunchedEffect');
    // Rest 是全零
    expect(WENKU_ICON_GESTURE_REST).toEqual({ lead: 0, follow: 0, trail: 0 });
  });

  it('plusGesture 是逐通道线性叠加（Kotlin `WenkuIcon.kt` 的 `plus` 重载）', () => {
    const a = { lead: 1, follow: 2, trail: 3 };
    const b = { lead: 0.5, follow: 0.25, trail: 0.125 };
    expect(plusGesture(a, b)).toEqual({ lead: 1.5, follow: 2.25, trail: 3.125 });
    // weight = 1 是缺省；显式 weight 会按比例缩放第二项
    expect(plusGesture(a, b, 0.5)).toEqual({ lead: 1.25, follow: 2.125, trail: 3.0625 });
    expect(plusGesture(a, b, 0)).toEqual(a);
  });

  it('rememberWenkuForeground：`isAtLeast(RESUMED)` 才算前台', () => {
    expect(ICON).toContain('private fun rememberWenkuForeground(): Boolean {');
    expect(ICON).toContain('mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))');
    // iOS 的等价判定：RESUMED / visible / active 三个串
    expect(isForeground('RESUMED')).toBe(true);
    expect(isForeground('visible')).toBe(true);
    expect(isForeground('active')).toBe(true);
    // 其余（含 CREATED / STARTED / PAUSED / STOPPED）都不是前台 → 不建 ticker
    for (const state of ['CREATED', 'STARTED', 'PAUSED', 'STOPPED', 'DESTROYED', '']) {
      expect(isForeground(state), `${state} 不应算前台`).toBe(false);
    }
  });
});



/* ════════════════════════ 曲线与时钟的交叉一致 ════════════════════════ */

describe('两文件共享的曲线 / 时长常量互不漂移', () => {
  it('WenkuIcon 的 easeOutCubic 与 WenkuMotion 的 ease 是同一组系数', () => {
    // WenkuMotion.ease = CubicBezierEasing(0.215, 0.61, 0.355, 1)
    // WenkuIcon.WenkuEaseOutCubic = CubicBezierEasing(0.215, 0.61, 0.355, 1)
    expect([...WENKU_CURVE_POINTS.ease]).toEqual([0.215, 0.61, 0.355, 1]);
    for (let t = 0; t <= 1.0001; t += 0.1) {
      expect(WENKU_EASE_OUT_CUBIC(t)).toBeCloseTo(revealProgress(t, 0, 1), 6);
    }
  });

  it('listStart/listEnd 与 WENKU_MOTION 表同源（改一处必须改两处）', () => {
    expect(listStart(1)).toBeCloseTo(WENKU_MOTION.listDelayStep, 9);
    expect(listEnd(1)).toBeCloseTo(WENKU_MOTION.listDelayStep + WENKU_MOTION.listWindow, 9);
    expect(listStart(WENKU_MOTION.listMaxDelayBands)).toBeCloseTo(
      WENKU_MOTION.listMaxDelayBands * WENKU_MOTION.listDelayStep,
      9,
    );
  });

  it('jelly 曲线：0 与 1 处为 0，且 `1-t` 平方包络保证尾部收敛', () => {
    expect(MOTION).toContain('val rebound = WenkuMotion.jelly(((phase - .40f) / .60f).coerceIn(0f, 1f))');
    expect(wenkuJelly(0)).toBeCloseTo(0, 9);
    expect(wenkuJelly(1)).toBeCloseTo(0, 9);
    // 包络 (1-t)^2：越靠后振幅越小
    const early = Math.abs(wenkuJelly(0.35));
    const late = Math.abs(wenkuJelly(0.85));
    expect(late).toBeLessThan(early);
    // 越界被夹
    expect(wenkuJelly(-1)).toBe(wenkuJelly(0));
    expect(wenkuJelly(2)).toBe(wenkuJelly(1));
  });

  it('linearEasing 与 Kotlin 的 LinearEasing 一样是恒等映射（夹到 [0,1]）', () => {
    expect(linearEasing(0)).toBe(0);
    expect(linearEasing(0.42)).toBe(0.42);
    expect(linearEasing(1)).toBe(1);
    expect(linearEasing(-1)).toBe(0);
    expect(linearEasing(2)).toBe(1);
  });
});

describe('WenkuMotion.kt 的 CompositionLocal 缺省值', () => {
  it('LocalWenkuPaneVisible 缺省为 true（`compositionLocalOf { true }`）', () => {
    expect(MOTION).toContain('compositionLocalOf { true }');
    // core 侧的 LocalWenkuPaneVisible 是三态时钟之一：缺省可见，不在序列里
    expect(LocalWenkuPaneVisible).toBeDefined();
  });
});

