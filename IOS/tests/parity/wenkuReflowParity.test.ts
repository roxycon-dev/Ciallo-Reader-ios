/**
 * wenkuReflowParity.test.ts —— 文库面板的「保留位置重排」(`ui/wenku/WenkuReflow.kt`，669 行)。
 *
 * 12 条 `named` 声明 + 本轮修掉的**真实偏差**：
 *
 *   | Kotlin:行 | 声明                          | iOS 侧                                       |
 *   |---|---|---|
 *   | L96   | `ReflowEasing`                      | `@core/wenku/motion` 的 `reflowCurve`         |
 *   | L102  | `LocalWenkuReflowState`             | `@ui/components/wenku/WenkuReflow` 的 context |
 *   | L112  | `WenkuReflowState`                  | `@core/wenku/parityNames` 的同名类             |
 *   | L320  | `rememberWenkuReflowState()`        | 同名                                         |
 *   | L346  | `WenkuReflowItem(key, order, …)`    | 同名接口                                      |
 *   | L362  | `Modifier.wenkuReflowItemLayer`     | `@core/wenku/reflow` 的 `reflowItemTransform` |
 *   | L414  | `WenkuReflowScope(state, …)`        | 同名组件                                      |
 *   | L459  | `WenkuReflowViewport`               | 同名接口 + `wenkuReflowVisibleSize`           |
 *   | L494  | `WenkuSplitWorkspace(...)`          | `WENKU_SPLIT_WORKSPACE` + `splitWorkspaceLayout` |
 *   | L608  | `Modifier.wenkuHiddenDraw`          | 由 UI 层持有（本文件给出「未迁移」清单证据）        |
 *   | L616  | `Modifier.wenkuDetailPlane`         | `@core/wenku/reflow` 的 `detailPlanePlan`     |
 *   | L654  | `Modifier.wenkuBlockWhile`          | 由 UI 层持有（同上）                            |
 *
 * **本轮修掉的偏差**：`WenkuReflowState.end()` 在 Kotlin L292-299 是**立刻落位**
 * （`activeState.value = false` + `progressTick.floatValue = 1f`），旧端口写成
 * `closing = true; raw = 0` → `end()` 之后 `active` 仍为真、`progress` 掉回 0，
 * 这一轮重排永远收不了尾。本文件的「end() 立刻落位」用例就是这条的证伪网。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { planeOffsetX, planeOffsetY, planeSlant } from '@core/wenku/flight';
import { WENKU_CURVE_POINTS, WENKU_REFLOW } from '@core/wenku/tokens';
import { reflowCurve } from '@core/wenku/motion';
import {
  REFLOW_DURATION_MS,
  REFLOW_RISE_DP,
  REFLOW_STAGGER_BANDS,
  REFLOW_STAGGER_STEP,
  WORKSPACE_CLOSE_MS,
  WORKSPACE_GAP_DP,
  WORKSPACE_MAX_WIDTH_DP,
  WORKSPACE_SELECTED_MAX_WIDTH_DP,
  WORKSPACE_WIDE_MIN_HEIGHT_DP,
  WORKSPACE_WIDE_MIN_WIDTH_DP,
  detailPlanePlan,
  paintedRect,
  reflowItemTransform,
  reflowProgress,
  splitWorkspaceLayout,
  staggerProgress,
  visibleSize,
  viewportRect,
} from '@core/wenku/reflow';
import {
  WENKU_SPLIT_WORKSPACE,
  WenkuReflowState,
  wenkuReflowStaggerProgress,
  wenkuReflowViewportRect,
  wenkuReflowVisibleSize,
  rememberWenkuReflowState,
} from '@core/wenku/parityNames';
import { LocalWenkuReflowState, WenkuReflowScope, useWenkuReflowState } from '@ui/components/wenku/WenkuReflow';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuReflow.kt'),
  'utf8',
);

describe('WenkuReflow.kt L96 + L77-93：常量与 ReflowEasing', () => {
  it('ReflowEasing = CubicBezierEasing(0.18, 0.72, 0.18, 1)', () => {
    expect(KT).toContain('private val ReflowEasing: Easing = CubicBezierEasing(0.18f, 0.72f, 0.18f, 1f)');
    expect(WENKU_CURVE_POINTS.reflow).toEqual([0.18, 0.72, 0.18, 1]);
    // 端点行为：缓动函数必过 (0,0) 与 (1,1)
    expect(reflowCurve(0)).toBeCloseTo(0, 6);
    expect(reflowCurve(1)).toBeCloseTo(1, 6);
    // 0.18/0.72 强烈前倾：中点就已走完四分之三以上
    expect(reflowCurve(0.5)).toBeGreaterThan(0.75);
  });

  it('时长与错峰常量：420 / 280 / .025 / 9 / 10 / 1000·500·1200·1440·24', () => {
    expect(KT).toContain('private const val REFLOW_DURATION_MS = 420');
    expect(KT).toContain('private const val WORKSPACE_CLOSE_MS = 280');
    expect(KT).toContain('private const val REFLOW_STAGGER_STEP = 0.025f');
    expect(KT).toContain('private const val REFLOW_STAGGER_BANDS = 9');
    expect(KT).toContain('private const val REFLOW_RISE_DP = 10f');
    expect(KT).toContain('private const val WORKSPACE_WIDE_MIN_WIDTH_DP = 1000f');
    expect(KT).toContain('private const val WORKSPACE_WIDE_MIN_HEIGHT_DP = 500f');
    expect(KT).toContain('private const val WORKSPACE_MAX_WIDTH_DP = 1200f');
    expect(KT).toContain('private const val WORKSPACE_SELECTED_MAX_WIDTH_DP = 1440f');
    expect(KT).toContain('private const val WORKSPACE_GAP_DP = 24f');

    expect(REFLOW_DURATION_MS).toBe(420);
    expect(WORKSPACE_CLOSE_MS).toBe(280);
    expect(REFLOW_STAGGER_STEP).toBe(0.025);
    expect(REFLOW_STAGGER_BANDS).toBe(9);
    expect(REFLOW_RISE_DP).toBe(10);
    expect(WORKSPACE_WIDE_MIN_WIDTH_DP).toBe(1000);
    expect(WORKSPACE_WIDE_MIN_HEIGHT_DP).toBe(500);
    expect(WORKSPACE_MAX_WIDTH_DP).toBe(1200);
    expect(WORKSPACE_SELECTED_MAX_WIDTH_DP).toBe(1440);
    expect(WORKSPACE_GAP_DP).toBe(24);
  });

  it('token 表与 reflow 常量是同一份真值（不是两处各写一遍）', () => {
    expect(WENKU_REFLOW.durationMs).toBe(REFLOW_DURATION_MS);
    expect(WENKU_REFLOW.workspaceCloseMs).toBe(WORKSPACE_CLOSE_MS);
    expect(WENKU_REFLOW.staggerStep).toBe(REFLOW_STAGGER_STEP);
    expect(WENKU_REFLOW.staggerBands).toBe(REFLOW_STAGGER_BANDS);
    expect(WENKU_REFLOW.riseDp).toBe(REFLOW_RISE_DP);
  });
});

describe('WenkuReflow.kt L146-151：progress', () => {
  it('未激活恒为 1；激活时是 ReflowEasing(clamp(raw))', () => {
    expect(KT).toContain('if (!activeState.value) return 1f');
    expect(KT).toContain('return ReflowEasing.transform(source().coerceIn(0f, 1f))');

    expect(reflowProgress(0.3, false)).toBe(1);
    expect(reflowProgress(0, false)).toBe(1);
    expect(reflowProgress(0.3, true)).toBeCloseTo(reflowCurve(0.3), 12);
    // raw 越界被夹：负数当 0、>1 当 1
    expect(reflowProgress(-5, true)).toBeCloseTo(reflowCurve(0), 12);
    expect(reflowProgress(9, true)).toBeCloseTo(reflowCurve(1), 12);
  });
});

describe('WenkuReflow.kt L112-299：WenkuReflowState（含本轮修的 end）', () => {
  it('初值：未激活、progress = 1', () => {
    const s = new WenkuReflowState();
    expect(s.active).toBe(false);
    expect(s.progress).toBe(1);
  });

  it('begin() 展开：active = true，progress 从 0 起', () => {
    expect(KT).toContain('fun begin() {');
    const s = new WenkuReflowState();
    s.begin();
    expect(s.active).toBe(true);
    expect(s.progress).toBeCloseTo(reflowCurve(0), 12);
  });

  it('pushClock(raw) 夹到 [0,1]，progress 跟着 ReflowEasing 走', () => {
    expect(KT).toContain('progressTick.floatValue = raw.coerceIn(0f, 1f)');
    const s = new WenkuReflowState();
    s.begin();
    s.pushClock(0.5);
    expect(s.progress).toBeCloseTo(reflowCurve(0.5), 12);
    s.pushClock(-3);
    expect(s.progress).toBeCloseTo(reflowCurve(0), 12);
    s.pushClock(7);
    expect(s.progress).toBeCloseTo(reflowCurve(1), 12);
  });

  it('end() 是**立刻落位**：active = false 且 progress = 1（不是「开始关闭」）', () => {
    // 原文四条落位语句
    expect(KT).toContain('sourceRects.clear()');
    expect(KT).toContain('sourceViewportState.value = null');
    expect(KT).toContain('progressTick.floatValue = 1f');
    expect(KT).toContain('activeState.value = false');

    const s = new WenkuReflowState();
    s.begin();
    s.pushClock(0.42);
    expect(s.active).toBe(true);
    s.end();
    // 关键：两值同时落定。旧端口这里是 active=true / progress≈0
    expect(s.active).toBe(false);
    expect(s.progress).toBe(1);
  });

  it('begin(reduceMotion=true) 直接落位（Kotlin `if (reduceMotion) { end(); return }`）', () => {
    expect(KT).toContain('if (reduceMotion) {');
    expect(KT).toContain('// 关闭动效时直接落位：不留旧矩形，下一次绘制就是终态。');
    const s = new WenkuReflowState();
    s.begin(true);
    expect(s.active).toBe(false);
    expect(s.progress).toBe(1);
  });

  it('rememberWenkuReflowState() 每次给出**独立**实例（remember { } 语义）', () => {
    expect(KT).toContain('val state = remember { WenkuReflowState() }');
    const a = rememberWenkuReflowState();
    const b = rememberWenkuReflowState();
    expect(a).toBeInstanceOf(WenkuReflowState);
    expect(a).not.toBe(b);
    a.begin();
    expect(a.active).toBe(true);
    expect(b.active).toBe(false);
  });

  it('reduceMotion 由 UI 层 SideEffect 灌入（端口以参数形态进入 begin）', () => {
    expect(KT).toContain('val reduceMotion = rememberWenkuAccessibility().reduceMotion');
    expect(KT).toContain('SideEffect { state.reduceMotion = reduceMotion }');
  });
});

describe('WenkuReflow.kt L327-335：staggerProgress 错峰', () => {
  it('(progress - (order % 9) * .025) / (1 - (order % 9) * .025)，夹到 0..1', () => {
    expect(KT).toContain('val bandIndex = ((order % REFLOW_STAGGER_BANDS) + REFLOW_STAGGER_BANDS) % REFLOW_STAGGER_BANDS');
    expect(KT).toContain('if (bandIndex == 0) return progress');
    expect(KT).toContain('val start = bandIndex * REFLOW_STAGGER_STEP');
    expect(KT).toContain('return ((progress - start) / (1f - start)).coerceIn(0f, 1f)');

    // 端点短路
    expect(staggerProgress(0, 3)).toBe(0);
    expect(staggerProgress(1, 3)).toBe(1);
    // bandIndex 0 → 原样返回
    expect(staggerProgress(0.4, 0)).toBe(0.4);
    expect(staggerProgress(0.4, 9)).toBe(0.4);
    // order=1 → start=.025
    expect(staggerProgress(0.4, 1)).toBeCloseTo((0.4 - 0.025) / (1 - 0.025), 12);
    // order=2 → start=.05
    expect(staggerProgress(0.4, 2)).toBeCloseTo((0.4 - 0.05) / (1 - 0.05), 12);
    // 负数 order 也要规整回 0..8（Kotlin 的双向取模）
    expect(staggerProgress(0.4, -1)).toBeCloseTo((0.4 - 0.2) / (1 - 0.2), 12);
    // 晚到的档位更「滞后」（同 progress 下 reveal 更小）
    expect(staggerProgress(0.5, 3)).toBeLessThan(staggerProgress(0.5, 1));
  });

  it('parityNames 的 wenkuReflowStaggerProgress 就是同一个实现', () => {
    expect(wenkuReflowStaggerProgress).toBe(staggerProgress);
  });
});

describe('WenkuReflow.kt L255-266：visibleSize（同尺寸不裁剪）', () => {
  it('progress ≥ 1 或尺寸相同 → null（不裁剪）；否则线性插值', () => {
    expect(KT).toContain('if (kotlin.math.abs(source.width - layout.width) < .5f &&');
    expect(KT).toContain('kotlin.math.abs(source.height - layout.height) < .5f');
    expect(KT).toContain('if (p >= 1f) return layout');

    // 无旧尺寸
    expect(visibleSize(null, { width: 300, height: 200 }, 0.5)).toBeNull();
    // progress 到 1 → 不需要裁剪
    expect(visibleSize({ width: 100, height: 100 }, { width: 300, height: 300 }, 1)).toBeNull();
    // 尺寸相同（差 < .5）→ 不裁剪
    expect(visibleSize({ width: 300, height: 200 }, { width: 300, height: 200 }, 0.5)).toBeNull();
    // 尺寸真变了 → 插值
    const mid = visibleSize({ width: 100, height: 100 }, { width: 300, height: 300 }, 0.5);
    expect(mid).toEqual({ width: 200, height: 200 });
  });

  it('wenkuReflowVisibleSize / wenkuReflowViewportRect 是转出（同一真值）', () => {
    expect(wenkuReflowVisibleSize).toBe(visibleSize);
    expect(wenkuReflowViewportRect).toBe(viewportRect);
  });
});

describe('WenkuReflow.kt L239-252：viewport 插值', () => {
  it('无旧视口 / 未激活 / progress ≥ 1 → 当前边界', () => {
    const size = { width: 400, height: 800 };
    const bounds = { left: 0, top: 0, right: 400, bottom: 800 };
    expect(viewportRect(null, { x: 0, y: 0 }, size, true, 0.5)).toEqual(bounds);
    expect(viewportRect({ left: 10, top: 10, right: 110, bottom: 110 }, { x: 0, y: 0 }, size, false, 0.5)).toEqual(bounds);
    expect(viewportRect({ left: 10, top: 10, right: 110, bottom: 110 }, { x: 0, y: 0 }, size, true, 1)).toEqual(bounds);
  });

  it('旧视口先减去容器 root 再插值（root 坐标 → 容器本地坐标）', () => {
    expect(KT).toContain('source.left - containerRoot.x');
    expect(KT).toContain('source.top - containerRoot.y');
    const size = { width: 400, height: 800 };
    // source 在 root 坐标 (100,100)-(300,300)，容器 root 在 (50,50)
    const mid = viewportRect({ left: 100, top: 100, right: 300, bottom: 300 }, { x: 50, y: 50 }, size, true, 0.5);
    // 移位后 (50,50)-(250,250)，与 (0,0)-(400,800) 插值一半
    expect(mid.left).toBeCloseTo(25, 9);
    expect(mid.top).toBeCloseTo(25, 9);
    expect(mid.right).toBeCloseTo(325, 9);
    expect(mid.bottom).toBeCloseTo(525, 9);
  });
});

describe('WenkuReflow.kt L292-298：paintedRect（当前真实矩形）', () => {
  it('位移按 (source - layout) * (1 - progress) 回退，尺寸插值', () => {
    expect(KT).toContain('val dx = (source.left - layout.left) * (1f - progress)');
    expect(KT).toContain('val dy = (source.top - layout.top) * (1f - progress)');

    // 无 source → 就是布局矩形
    expect(paintedRect({ left: 10, top: 20, right: 110, bottom: 120 }, null, 0.5)).toEqual({
      left: 10, top: 20, right: 110, bottom: 120,
    });

    // 有 source：progress=0 完全停在旧位置
    const source = { left: 0, top: 0, right: 100, bottom: 100 };
    const layout = { left: 200, top: 300, right: 300, bottom: 400 };
    const at0 = paintedRect(layout, source, 0);
    expect(at0.left).toBeCloseTo(0, 9);
    expect(at0.top).toBeCloseTo(0, 9);
    // progress=1 完全落到新位置
    const at1 = paintedRect(layout, source, 1);
    expect(at1).toEqual({ left: 200, top: 300, right: 300, bottom: 400 });
  });
});

describe('WenkuReflow.kt L362-404：wenkuReflowItemLayer → reflowItemTransform', () => {
  it('未激活 / progress ≥ 1 → 零变换、alpha 1、不裁剪', () => {
    const idle = reflowItemTransform({
      progress: 0.5, active: false, source: null, live: null,
      layout: { width: 100, height: 100 }, order: 0, density: 2,
    });
    expect(idle).toEqual({ translationX: 0, translationY: 0, alpha: 1, clip: null });

    const done = reflowItemTransform({
      progress: 1, active: true, source: null, live: null,
      layout: { width: 100, height: 100 }, order: 0, density: 2,
    });
    expect(done).toEqual({ translationX: 0, translationY: 0, alpha: 1, clip: null });
  });

  it('有旧矩形的子项：平移到旧位置、alpha 恒 1、按可见尺寸裁剪', () => {
    expect(KT).toContain('translationX = (source.left - origin.left) * (1f - p)');
    expect(KT).toContain('translationY = (source.top - origin.top) * (1f - p)');
    expect(KT).toContain('alpha = 1f');

    const t = reflowItemTransform({
      progress: 0.5,
      active: true,
      source: { left: 0, top: 0, right: 100, bottom: 100 },
      live: { left: 40, top: 60, right: 140, bottom: 160 },
      layout: { width: 300, height: 300 },
      order: 0,
      density: 1,
    });
    // (0 - 40) * (1 - .5) = -20； (0 - 60) * .5 = -30
    expect(t.translationX).toBeCloseTo(-20, 9);
    expect(t.translationY).toBeCloseTo(-30, 9);
    expect(t.alpha).toBe(1);
    // 旧尺寸 100→300，progress .5 → 200
    expect(t.clip).toEqual({ width: 200, height: 200 });
  });

  it('新出现的子项：10dp 上浮 × density、alpha = 错峰 reveal、不裁剪', () => {
    expect(KT).toContain('translationY = REFLOW_RISE_DP.dp.toPx() * (1f - reveal)');
    expect(KT).toContain('alpha = reveal');

    const t = reflowItemTransform({
      progress: 0.5, active: true, source: null, live: null,
      layout: { width: 100, height: 100 }, order: 1, density: 2,
    });
    const reveal = staggerProgress(0.5, 1);
    expect(t.alpha).toBeCloseTo(reveal, 12);
    // 10dp * density 2 * (1 - reveal)
    expect(t.translationY).toBeCloseTo(20 * (1 - reveal), 12);
    expect(t.translationX).toBe(0);
    expect(t.clip).toBeNull();
  });
});

describe('WenkuReflow.kt L485-605：WenkuSplitWorkspace 布局', () => {
  it('宽屏判据 maxWidth ≥ 1000dp && maxHeight ≥ 500dp', () => {
    expect(KT).toContain('val wide = maxWidth >= WORKSPACE_WIDE_MIN_WIDTH_DP.dp &&');
    expect(KT).toContain('maxHeight >= WORKSPACE_WIDE_MIN_HEIGHT_DP.dp');

    expect(splitWorkspaceLayout({ maxWidthDp: 1000, maxHeightDp: 500, expanded: false, closing: false }).wide).toBe(true);
    expect(splitWorkspaceLayout({ maxWidthDp: 999, maxHeightDp: 800, expanded: false, closing: false }).wide).toBe(false);
    expect(splitWorkspaceLayout({ maxWidthDp: 1200, maxHeightDp: 499, expanded: false, closing: false }).wide).toBe(false);
  });

  it('total = min(maxWidth, selected && wide ? 1440 : 1200)；split = (total - 24) / 2', () => {
    expect(KT).toContain('val total = if (maxWidth < cap) maxWidth else cap');
    expect(KT).toContain('val split = (total - WORKSPACE_GAP_DP.dp) / 2');

    const narrowCap = splitWorkspaceLayout({ maxWidthDp: 2000, maxHeightDp: 900, expanded: false, closing: false });
    expect(narrowCap.total).toBe(1200);
    expect(narrowCap.split).toBe((1200 - 24) / 2);

    const wideCap = splitWorkspaceLayout({ maxWidthDp: 2000, maxHeightDp: 900, expanded: true, closing: false });
    expect(wideCap.total).toBe(1440);
    expect(wideCap.split).toBe((1440 - 24) / 2);

    // maxWidth 小于 cap → total = maxWidth
    const small = splitWorkspaceLayout({ maxWidthDp: 800, maxHeightDp: 900, expanded: true, closing: false });
    expect(small.total).toBe(800);
    expect(small.split).toBe((800 - 24) / 2);
  });

  it('master：展开且宽屏且非关闭 → split；否则按上限收敛', () => {
    expect(KT).toContain('val master = when {');
    expect(KT).toContain('selected && wide && !closing -> split');
    expect(KT).toContain('total < WORKSPACE_MAX_WIDTH_DP.dp -> total');

    expect(splitWorkspaceLayout({ maxWidthDp: 1600, maxHeightDp: 900, expanded: true, closing: false }).master)
      .toBe((1440 - 24) / 2);
    // 关闭中 → 不再走 split
    expect(splitWorkspaceLayout({ maxWidthDp: 1600, maxHeightDp: 900, expanded: true, closing: true }).master)
      .toBe(1200);
  });

  it('masterLeft / detailLeft / listHidden', () => {
    expect(KT).toContain('val masterLeft = if (closing && wide) (total - master) / 2 else 0.dp');
    expect(KT).toContain('val detailLeft = if (wide) split + WORKSPACE_GAP_DP.dp else 0.dp');
    expect(KT).toContain('val listHidden = selected && !wide');

    // 关闭中且宽屏 → master 居中
    const closing = splitWorkspaceLayout({ maxWidthDp: 1600, maxHeightDp: 900, expanded: true, closing: true });
    expect(closing.masterLeft).toBe((closing.total - closing.master) / 2);
    // 非关闭 → 靠左
    const open = splitWorkspaceLayout({ maxWidthDp: 1600, maxHeightDp: 900, expanded: true, closing: false });
    expect(open.masterLeft).toBe(0);
    // detailLeft = split + 24（宽屏）
    expect(open.detailLeft).toBe(open.split + 24);
    // 窄屏 + 选中 → 列表隐藏
    expect(splitWorkspaceLayout({ maxWidthDp: 700, maxHeightDp: 900, expanded: true, closing: false }).listHidden).toBe(true);
  });

  it('WENKU_SPLIT_WORKSPACE 常量表与 reflow 同源', () => {
    expect(WENKU_SPLIT_WORKSPACE).toEqual({
      wideMinWidthDp: WORKSPACE_WIDE_MIN_WIDTH_DP,
      wideMinHeightDp: WORKSPACE_WIDE_MIN_HEIGHT_DP,
      maxWidthDp: WORKSPACE_MAX_WIDTH_DP,
      selectedMaxWidthDp: WORKSPACE_SELECTED_MAX_WIDTH_DP,
      gapDp: WORKSPACE_GAP_DP,
    });
  });
});

describe('WenkuReflow.kt L616-648：wenkuDetailPlane → detailPlanePlan', () => {
  it('p ≥ 1 → 可见整窗无位移；p ≤ 0 → 不可见', () => {
    expect(KT).toContain('if (p >= 1f) {');
    expect(KT).toContain('if (p <= 0f) return@drawWithContent');

    const done = detailPlanePlan(1, { width: 400, height: 300 }, 1);
    expect(done.visible).toBe(true);
    expect(done.translationX).toBe(0);
    expect(done.translationY).toBe(0);

    // planeEase(0) = 0 → p ≤ 0
    const idle = detailPlanePlan(0, { width: 400, height: 300 }, 1);
    expect(idle.visible).toBe(false);
  });

  it('斜切 = min(180dp, width * 0.46)；位移 (-24d(1-p), 12(1-p))', () => {
    expect(KT).toContain('val slant = min(180.dp.toPx(), size.width * 0.46f)');
    expect(KT).toContain('translationX = -24f * direction * (1f - p) * density');
    expect(KT).toContain('translationY = 12f * (1f - p) * density');

    // 宽 100 → 0.46*100 = 46 < 180 → 斜切 46
    expect(planeSlant(100, 180)).toBeCloseTo(46, 9);
    // 宽 1000 → 0.46*1000 = 460 > 180 → 封顶 180
    expect(planeSlant(1000, 180)).toBe(180);

    expect(planeOffsetX(0.5, 1)).toBeCloseTo(-12, 9);
    expect(planeOffsetY(0.5)).toBeCloseTo(6, 9);
    expect(planeOffsetX(0.5, -1)).toBeCloseTo(12, 9);
  });

  it('direction 镜像：反向时斜切窗口从右侧起、位移取反', () => {
    const plan = detailPlanePlan(0.5, { width: 400, height: 300 }, 2, -1);
    expect(plan.visible).toBe(true);
    // direction=-1 → translationX 取正
    expect(plan.translationX).toBeGreaterThan(0);
    // 顶点 4 个
    expect(plan.clip.points).toHaveLength(4);
  });
});

describe('WenkuReflow.kt L102-414：LocalWenkuReflowState / WenkuReflowScope', () => {
  it('L102 是 staticCompositionLocalOf<WenkuReflowState?> { null } → React context 默认 null', () => {
    expect(KT).toContain('val LocalWenkuReflowState = staticCompositionLocalOf<WenkuReflowState?> { null }');
    expect(LocalWenkuReflowState).toBeDefined();
    // context 的默认值就是 null（不在重排作用域内）—— `_currentValue` 是 React 内部字段，显式收窄
    const defaultValue = (LocalWenkuReflowState as { readonly _currentValue?: unknown })._currentValue;
    expect(defaultValue).toBeNull();
  });

  it('L414 WenkuReflowScope 首次组合不播动画（initialised 门控）', () => {
    expect(KT).toContain('val initialised = remember { mutableStateOf(false) }');
    expect(KT).toContain('if (!initialised.value) {');
    expect(KT).toContain('initialised.value = true');
    expect(KT).toContain('return@LaunchedEffect');
    // 减少动效 → 直接落位
    expect(KT).toContain('if (state.reduceMotion) {');
    expect(KT).toContain('state.end()');
  });

  it('WenkuReflowScope(state, content) 把 state 注入子树', () => {
    expect(WenkuReflowScope).toBeTypeOf('function');
    // 端口形态：props 里同时收 state 与 children
    expect(WenkuReflowScope.length).toBe(1);
    expect(useWenkuReflowState).toBeTypeOf('function');
  });
});

describe('WenkuReflow.kt L608-680：未迁移的两个 Modifier（指针拦截）', () => {
  it('wenkuHiddenDraw：隐藏时保留布局、不绘制', () => {
    expect(KT).toContain('private fun Modifier.wenkuHiddenDraw(hidden: Boolean): Modifier =');
    expect(KT).toContain('if (!hidden) this else drawWithContent { /* 隐藏：保留布局，不绘制 */ }');
  });

  it('wenkuBlockWhile：在 Initial pass 吞掉整段手势', () => {
    expect(KT).toContain('private fun Modifier.wenkuBlockWhile(blocked: () -> Boolean): Modifier = composed {');
    expect(KT).toContain('awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)');
    expect(KT).toContain('if (!current.value()) return@awaitEachGesture');
    expect(KT).toContain('event.changes.forEach { change -> change.consume() }');
  });

  it('这两个 Modifier 仍在 UI 层（core 的未迁移清单里明确登记）', () => {
    const reflowTs = readFileSync('src/core/wenku/reflow.ts', 'utf8');
    expect(reflowTs).toContain('`wenkuBlockWhile` / `wenkuHiddenDraw` 的指针/绘制拦截（UI 层职责）');
    // 宿主侧确实用 pointer-events 做了等价拦截
    const wenkuMenuHost = readFileSync('src/ui/components/wenku/WenkuMenuHost.tsx', 'utf8');
    expect(wenkuMenuHost).toContain('pointer-events: none');
  });
});
