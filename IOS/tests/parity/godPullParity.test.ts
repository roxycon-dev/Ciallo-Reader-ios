/**
 * godPullParity.test.ts —— 神回拉拽（`god/GodPull.kt` 397 行）的 3 条 `named` 声明。
 *
 *   | Kotlin:行 | 声明                               | iOS 侧                                       |
 *   |---|---|---|
 *   | L133  | `rememberGodPullState(...)`           | `@ui/components/god/GodPull` 的 `useGodPullState` |
 *   | L297  | `GodHintCapsule(visible, text, …)`    | 同名组件 + `GOD_HINT_CAPSULE_TEXT`            |
 *   | L372  | `Modifier.godPullScroll(...)`          | `useGodPullScroll`（`GodPullScrollHandlers`） |
 *
 * 本文件同时把这三个「UI 入口」背后的**可判定核心**（`GodPullState` 状态机）拉进来对拍：
 * `rememberGodPullState` 只是 UI 外壳，真正的语义在 `GodPullState` 的 setRaw/release/damp。
 * 只断言组件长得对、不断言状态机，等于没测（上一批的教训）。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  GOD_PULL_DAMPING,
  GOD_PULL_EDGES,
  GOD_PULL_THRESHOLD_DP,
  createGodPullMachine,
  godPullAddRaw,
  godPullDamp,
  godPullDampedToRaw,
  godPullPostFling,
  godPullPostScroll,
  godPullPreScroll,
  godPullProgress,
  godPullRelease,
  godPullReset,
  godPullSetRaw,
  isAtEnd,
} from '@core/god/godPull';
import { GOD_HINT_CAPSULE_TEXT, GodHintCapsule, godHintCapsuleShouldRender } from '@ui/components/god/GodPull';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodPull.kt'),
  'utf8',
);

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

describe('GodPull.kt L51-97：GodPullState 的阻尼与进度', () => {
  it('四条边 LEFT/RIGHT/TOP/BOTTOM，顺序一致', () => {
    expect(KT).toContain('enum class GodPullEdge { LEFT, RIGHT, TOP, BOTTOM }');
    expect([...GOD_PULL_EDGES]).toEqual(['LEFT', 'RIGHT', 'TOP', 'BOTTOM']);
  });

  it('progress = (offset / thresholdPx).coerceIn(0f, 1f)，threshold ≤ 0 时恒 0', () => {
    expect(KT).toContain(
      'val progress: Float get() = if (thresholdPx <= 0f) 0f else (offset.value / thresholdPx).coerceIn(0f, 1f)',
    );
    expect(godPullProgress(50, 100)).toBe(0.5);
    expect(godPullProgress(0, 100)).toBe(0);
    expect(godPullProgress(200, 100)).toBe(1);
    // 负 offset 夹到 0
    expect(godPullProgress(-10, 100)).toBe(0);
    // threshold ≤ 0 → 0（不是 NaN、不是 1）
    expect(godPullProgress(10, 0)).toBe(0);
    expect(godPullProgress(10, -5)).toBe(0);
  });

  it('阻尼公式 (1 - 1/(raw·c/span + 1)) · (span/c)，c = 0.55', () => {
    expect(KT).toContain('return (1f - 1f / (rawPx * c / spanPx + 1f)) * maxY');
    expect(GOD_PULL_DAMPING).toBe(0.55);
    expect(GOD_PULL_THRESHOLD_DP).toBe(96);

    // raw = 0 → 0
    expect(godPullDamp(0, 1000)).toBe(0);
    // span ≤ 0 → 0（防除零）
    expect(godPullDamp(100, 0)).toBe(0);
    // 手算：raw=550, span=1000, c=.55 → (1 - 1/(550*.55/1000+1)) * (1000/.55)
    const expected = (1 - 1 / ((550 * 0.55) / 1000 + 1)) * (1000 / 0.55);
    expect(godPullDamp(550, 1000)).toBeCloseTo(expected, 10);
    // 单调递增
    expect(godPullDamp(100, 1000)).toBeLessThan(godPullDamp(200, 1000));
  });

  it('dampedToRaw 是 damp 的反函数（往返一致）', () => {
    expect(KT).toContain('val ratio = (damped / (span / c)).coerceIn(0f, 0.999f)');
    expect(KT).toContain('return (1f / (1f - ratio) - 1f) * span / c');
    for (const raw of [10, 100, 500, 2000]) {
      const damped = godPullDamp(raw, 1200);
      expect(godPullDampedToRaw(damped, 1200)).toBeCloseTo(raw, 6);
    }
    // span ≤ 0 → 0
    expect(godPullDampedToRaw(100, 0)).toBe(0);
    // 收敛到 0.999 上界（不产生 Infinity）
    expect(Number.isFinite(godPullDampedToRaw(100000, 1000))).toBe(true);
  });
});

describe('GodPull.kt L97-126：setRaw / addRaw / release / reset', () => {
  it('setRaw：负值抬到 0、过阈瞬间只触发一次 onArm', () => {
    expect(KT).toContain('val next = rawPx.coerceAtLeast(0f)');
    expect(KT).toContain('if (nowArmed && !armed) onArm?.invoke()');

    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;
    let armCount = 0;
    m.onArm = () => {
      armCount += 1;
    };

    // 负 raw 被夹到 0
    godPullSetRaw(m, -100);
    expect(m.raw).toBe(0);
    expect(m.offset).toBe(0);
    expect(m.armed).toBe(false);

    // 拉过阈值 → armed + 一次 onArm
    godPullSetRaw(m, 2000);
    expect(m.armed).toBe(true);
    expect(armCount).toBe(1);

    // 继续拉 → 不再重复 onArm
    godPullSetRaw(m, 3000);
    expect(armCount).toBe(1);

    // 退回到阈值下、再拉过 → 第二次 onArm
    godPullSetRaw(m, 0);
    expect(m.armed).toBe(false);
    godPullSetRaw(m, 3000);
    expect(armCount).toBe(2);
  });

  it('addRaw 就是 setRaw(raw + delta)', () => {
    expect(KT).toContain('fun addRaw(deltaPx: Float) = setRaw(raw + deltaPx)');
    const a = createGodPullMachine({ spanPx: 1000 });
    const b = createGodPullMachine({ spanPx: 1000 });
    godPullAddRaw(a, 100);
    godPullAddRaw(a, 250);
    godPullSetRaw(b, 350);
    expect(a.raw).toBe(b.raw);
    expect(a.offset).toBe(b.offset);
  });

  it('release：只有 wasArmed 才触发；随后 raw 归零、armed 落回 false', () => {
    expect(KT).toContain('val wasArmed = armed');
    expect(KT).toContain('if (wasArmed) (onTriggered ?: onTrigger)?.invoke()');

    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;
    let triggered = 0;
    m.onTrigger = () => {
      triggered += 1;
    };

    // 未过阈值松手 → 不触发
    godPullSetRaw(m, 10);
    godPullRelease(m);
    expect(triggered).toBe(0);

    // 过阈值松手 → 触发一次
    godPullSetRaw(m, 2000);
    godPullRelease(m);
    expect(triggered).toBe(1);
    expect(m.raw).toBe(0);
    expect(m.armed).toBe(false);
  });

  it('⚠️ onTriggered 传空 lambda 会顶掉 onTrigger（Kotlin 同款陷阱）', () => {
    // Kotlin 注释明确警告：空 lambda 非 null → 当成「宿主自己处理」→ 永远打不开神回窗口
    expect(KT).toContain('空 lambda 非 null，会把它当成"宿主自己处理"而**永远打不开神回窗口**');
    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;
    let fallback = 0;
    let explicit = 0;
    m.onTrigger = () => {
      fallback += 1;
    };
    godPullSetRaw(m, 2000);
    godPullRelease(m, () => {
      explicit += 1;
    });
    // 显式回调赢，onTrigger 不被调用
    expect(explicit).toBe(1);
    expect(fallback).toBe(0);

    // 传 null / undefined → 回落到 onTrigger
    godPullSetRaw(m, 2000);
    godPullRelease(m, null);
    expect(fallback).toBe(1);
  });

  it('reset 直接归零（取消手势 / 页面切换），不触发任何回调', () => {
    expect(KT).toContain('fun reset() {');
    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;
    let any = 0;
    m.onTrigger = () => {
      any += 1;
    };
    m.onArm = () => {
      any += 1;
    };
    godPullSetRaw(m, 2000);
    const before = any;
    godPullReset(m);
    expect(m.raw).toBe(0);
    expect(m.armed).toBe(false);
    expect(any).toBe(before);
  });
});

describe('GodPull.kt L133-165：rememberGodPullState 的等价物 useGodPullState', () => {
  it('初始值照 Kotlin：spanPx / thresholdPx 的**构造默认值**是 1f，不是 96', () => {
    expect(KT).toContain('GodPullState(scope, 1f)');
    expect(KT).toContain('var thresholdPx: Float = 1f');
    const m = createGodPullMachine();
    expect(m.spanPx).toBe(1);
    expect(m.thresholdPx).toBe(1);
    expect(m.offset).toBe(0);
    expect(m.armed).toBe(false);
    expect(m.raw).toBe(0);
    expect(m.onArm).toBeNull();
    expect(m.onTrigger).toBeNull();
  });

  it('默认阈值常量 = GodMotion.PULL_THRESHOLD_DP（96dp）', () => {
    expect(KT).toContain('threshold: Dp = GodMotion.PULL_THRESHOLD_DP.dp');
    // 组件层的默认值取自该常量（不是硬编码 96 的巧合）
    expect(GOD_PULL_THRESHOLD_DP).toBe(96);
  });

  it('onArm 由 UI 层注入触觉（Kotlin HapticsGate.enabled 门控）', () => {
    expect(KT).toContain('this.onArm = {');
    expect(KT).toContain('if (HapticsGate.enabled) {');
    expect(KT).toContain('view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)');
  });

  it('span 按 edgeIsVertical 取屏高/屏宽，threshold 单独换算', () => {
    expect(KT).toContain('val d = if (edgeIsVertical) metrics.screenHeightDp.dp else metrics.screenWidthDp.dp');
    expect(KT).toContain('state.spanPx = span');
    expect(KT).toContain('state.thresholdPx = with(density) { threshold.toPx() }');
  });
});

describe('GodPull.kt L297-320：GodHintCapsule', () => {
  it('默认文案「继续滑动 · 标记神回」、alpha 门控 ≤ 0.01 即卸载', () => {
    expect(KT).toContain('text: String = tr("继续滑动 · 标记神回")');
    expect(KT).toContain('if (alpha <= 0.01f) return');
    expect(KT).toContain('targetValue = if (visible) 1f else 0f');

    expect(GOD_HINT_CAPSULE_TEXT).toBe('继续滑动 · 标记神回');
    expect(godHintCapsuleShouldRender(1)).toBe(true);
    expect(godHintCapsuleShouldRender(0.01)).toBe(false);
    expect(godHintCapsuleShouldRender(0)).toBe(false);
  });

  it('Surface：RoundedCornerShape(50)、#CC111318、12sp Medium、14/7 padding、shadow 6dp', () => {
    expect(KT).toContain('shape = RoundedCornerShape(50)');
    expect(KT).toContain('color = Color(0xCC111318)');
    expect(KT).toContain('contentColor = Color.White');
    expect(KT).toContain('shadowElevation = 6.dp');
    expect(KT).toContain('fontSize = 12.sp');
    expect(KT).toContain('fontWeight = FontWeight.Medium');
    expect(KT).toContain('modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)');
  });

  it('渲染默认文案；自定义文案会替换；隐藏时不留空壳', () => {
    const shown = html(createElement(GodHintCapsule, { visible: true }));
    expect(shown).toContain('继续滑动 · 标记神回');

    const custom = html(createElement(GodHintCapsule, { visible: true, text: '自定义提示' }));
    expect(custom).toContain('自定义提示');
    expect(custom).not.toContain('继续滑动 · 标记神回');

    // visible = false 且动画已结束 → 不渲染
    expect(html(createElement(GodHintCapsule, { visible: false }))).toBe('');
  });
});

describe('GodPull.kt L329-397：godPullScroll 的三个回调等价物', () => {
  it('onPreScroll：cur > 0.5 且 available.y > 0 才反向消化', () => {
    expect(KT).toContain('if (cur > 0.5f && available.y > 0f) {');
    expect(KT).toContain('val consume = min(available.y, cur)');
    expect(KT).toContain('return Offset(0f, consume)');

    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;
    godPullSetRaw(m, 500);
    const offsetBefore = m.offset;

    // 反向滚动：消化量 = min(available, cur)
    const consumed = godPullPreScroll(m, 5);
    expect(consumed).toBe(5);
    expect(m.offset).toBeLessThan(offsetBefore);

    // available.y <= 0（继续下拉）→ 不消费
    expect(godPullPreScroll(m, -5)).toBe(0);

    // offset 已归零 → 不消费
    godPullSetRaw(m, 0);
    expect(godPullPreScroll(m, 10)).toBe(0);
  });

  it('onPostScroll：canPullForward 且 available.y < 0 才累计', () => {
    expect(KT).toContain('if (!canPullForward()) return Offset.Zero');
    expect(KT).toContain('if (dy < 0f) {');
    expect(KT).toContain('state.addRaw(-dy)');

    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;

    // 不允许前拉 → 一律 0
    expect(godPullPostScroll(m, -100, () => false)).toBe(0);
    expect(m.raw).toBe(0);

    // 允许 + 上拉 → 累计 -dy
    expect(godPullPostScroll(m, -100, () => true)).toBe(-100);
    expect(m.raw).toBe(100);

    // 允许 + 下拉 → 不累计（交给 onPreScroll）
    expect(godPullPostScroll(m, 100, () => true)).toBe(0);
    expect(m.raw).toBe(100);
  });

  it('onPostFling：offset > 0 才走 release', () => {
    expect(KT).toContain('if (state.offset.value > 0f) state.release(onTriggered)');
    const m = createGodPullMachine({ spanPx: 1000 });
    m.thresholdPx = 50;
    let settled = 0;

    // offset == 0 → 不 release
    expect(godPullPostFling(m, null, () => { settled += 1; })).toBe(false);
    expect(settled).toBe(0);

    // offset > 0 → release + settled
    godPullSetRaw(m, 500);
    expect(godPullPostFling(m, null, () => { settled += 1; })).toBe(true);
    expect(settled).toBe(1);
    expect(m.raw).toBe(0);
  });

  it('isAtEnd / godAbs 的小工具语义', () => {
    expect(KT).toContain('fun isAtEnd(current: Int, count: Int): Boolean = count > 0 && current >= count - 1');
    expect(isAtEnd(9, 10)).toBe(true);
    expect(isAtEnd(8, 10)).toBe(false);
    // count == 0 → 永远 false（没有「末页」这个概念）
    expect(isAtEnd(0, 0)).toBe(false);
    expect(isAtEnd(5, 0)).toBe(false);
  });
});
