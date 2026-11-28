/**
 * godHapticsWiring.test.tsx —— 神回两处「真触觉」的接线（E28 / E47 / E65 的收尾）。
 *
 * 权威源（`androidReference()`，CI 缺 live 树时回落快照）：
 *   - `god/GodPull.kt` L142-152：`onArm = { if (HapticsGate.enabled)
 *     view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }`
 *     —— 只在 `setRaw` 的 `if (nowArmed && !armed)` 里触发一次。
 *   - `god/GodStarRating.kt` L96-104：`if (HapticsGate.enabled && v != lastHaptic)
 *     view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)`，`lastHaptic = v`
 *     在 `if` 之外。
 *
 * 锁住四件事（都是「接着现有原生钩子」而不是另起一套）：
 *   1. **事件档位**：`LONG_PRESS` → `Haptics.impact({ style: Medium })`；
 *      `CLOCK_TICK` → `Haptics.selectionChanged()`（最轻的步进反馈）。
 *   2. **全局设置项**：`MotionProvider hapticsEnabled={false}` → 一声都不震
 *      （= Android `LocalHapticsEnabled`，`Motion.kt` L107）。
 *   3. **进程级镜像**：`HapticsGate.enabled = false` → 一声都不震（`Motion.kt` L117-120）。
 *   4. **嵌入式显式抑制**：`hapticsEnabled={false}` prop → 一声都不震；
 *      并且**缺省是开**（不再像旧实现那样默认 `navigator.vibrate` 关闭）。
 *
 * 反向断言同样重要：`navigator.vibrate` 在 iOS Safari/WKWebView 上不存在，
 * 任何一处再回到它都是「永远不震」，因此这里断言两文件都只经 `useAppHaptics()`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HapticsGate } from '@core/glass/motion';
import { MotionProvider } from '@ui/components/feedback/Motion';
import { useGodPullState } from '@ui/components/god/GodPull';
import { GodStarRatingEditable } from '@ui/components/god/GodStarRatingEditable';

import { androidReference } from '../helpers/androidReference';

const mocks = vi.hoisted(() => ({
  impact: vi.fn().mockResolvedValue(undefined),
  notification: vi.fn().mockResolvedValue(undefined),
  selectionChanged: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));
vi.mock('@capacitor/haptics', () => ({
  Haptics: {
    impact: mocks.impact,
    notification: mocks.notification,
    selectionChanged: mocks.selectionChanged,
  },
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
  NotificationType: { Success: 'SUCCESS' },
}));

const KT_PULL = readFileSync(androidReference('app/src/main/java/com/example/god/GodPull.kt'), 'utf8');
const KT_RATING = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodStarRating.kt'),
  'utf8',
);

/* ── 挂载工具（仓库没有 @testing-library/react，沿用 react-dom/client + act） ── */

let container: HTMLDivElement;
let root: Root;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  mocks.impact.mockClear();
  mocks.notification.mockClear();
  mocks.selectionChanged.mockClear();
  HapticsGate.enabled = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  HapticsGate.enabled = true;
});

function click(testId: string): void {
  const el = container.querySelector(`[data-testid="${testId}"]`);
  expect(el).not.toBeNull();
  act(() => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/* ── GodPull：LONG_PRESS → impact(Medium) ── */

/**
 * GodPull 的驱动壳：hook 必须在 **MotionProvider 之内** 调用，否则读不到
 * `MotionContext.hapticsEnabled`（与真实宿主一致 —— `App.tsx` 把 Provider 挂在根上）。
 */
function PullBody(props: { readonly hapticsEnabled?: boolean }): React.JSX.Element {
  const state = useGodPullState({
    edgeIsVertical: true,
    threshold: 10,
    spanPx: 100,
    onTriggered: () => {},
    ...(props.hapticsEnabled === undefined ? {} : { hapticsEnabled: props.hapticsEnabled }),
  });
  return (
    <div>
      {/* span 100 / c 0.55：addRaw(50) 阻尼后 ≈ 39.2px ≥ 阈值 10 → 过阈；addRaw(1) ≈ 1.0px 不过阈 */}
      <button data-testid="arm" onClick={() => state.addRaw(50)} type="button">
        arm
      </button>
      <button data-testid="nudge" onClick={() => state.addRaw(1)} type="button">
        nudge
      </button>
      <button data-testid="release" onClick={() => state.release()} type="button">
        release
      </button>
      <button data-testid="reset" onClick={() => state.reset()} type="button">
        reset
      </button>
    </div>
  );
}

function PullHarness(props: {
  readonly hapticsEnabled?: boolean;
  readonly providerHaptics?: boolean;
}): React.JSX.Element {
  if (props.providerHaptics === false) {
    return (
      <MotionProvider reduceMotion={false} hapticsEnabled={false}>
        <PullBody {...(props.hapticsEnabled === undefined ? {} : { hapticsEnabled: props.hapticsEnabled })} />
      </MotionProvider>
    );
  }
  return <PullBody {...(props.hapticsEnabled === undefined ? {} : { hapticsEnabled: props.hapticsEnabled })} />;
}

describe('GodPull.kt L145-148：过阈一次 = 一声 LONG_PRESS 档触觉', () => {
  it('Kotlin 原文：onArm 里读 HapticsGate.enabled 后发 LONG_PRESS', () => {
    expect(KT_PULL).toContain('this.onArm = {');
    expect(KT_PULL).toContain('if (HapticsGate.enabled) {');
    expect(KT_PULL).toContain(
      'view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)',
    );
    // 只在「刚过阈」那一下触发，不是每次 setRaw 都震
    expect(KT_PULL).toContain('if (nowArmed && !armed) onArm?.invoke()');
  });

  it('过阈 → impact({ style: Medium })；同一 armed 期内不重复；回弹/归零不震', () => {
    act(() => {
      root.render(<PullHarness />);
    });

    // 未过阈的微动 → 不震
    click('nudge');
    expect(mocks.impact).not.toHaveBeenCalled();

    // 过阈那一下 → 一声 MEDIUM
    click('arm');
    expect(mocks.impact).toHaveBeenCalledTimes(1);
    expect(mocks.impact).toHaveBeenNthCalledWith(1, { style: 'MEDIUM' });
    // 过阈用的是 impact 档，不是 selection / notification
    expect(mocks.selectionChanged).not.toHaveBeenCalled();
    expect(mocks.notification).not.toHaveBeenCalled();

    // 仍在 armed 期继续加量 → 不重复震
    click('arm');
    expect(mocks.impact).toHaveBeenCalledTimes(1);

    // 松手回弹（弹簧归零）与重置都是纯被动收尾 → 不震
    click('release');
    click('reset');
    expect(mocks.impact).toHaveBeenCalledTimes(1);
  });

  it('全局设置项关闭（MotionProvider hapticsEnabled=false）→ 过阈也不震', () => {
    act(() => {
      root.render(<PullHarness providerHaptics={false} />);
    });
    click('arm');
    expect(mocks.impact).not.toHaveBeenCalled();
  });

  it('进程级 HapticsGate.enabled=false → 过阈也不震', () => {
    HapticsGate.enabled = false;
    act(() => {
      root.render(<PullHarness />);
    });
    click('arm');
    expect(mocks.impact).not.toHaveBeenCalled();
  });

  it('嵌入式显式抑制 hapticsEnabled={false} → 过阈也不震；缺省即开', () => {
    act(() => {
      root.render(<PullHarness hapticsEnabled={false} />);
    });
    click('arm');
    expect(mocks.impact).not.toHaveBeenCalled();
  });
});

/* ── GodStarRatingEditable：CLOCK_TICK → selectionChanged() ── */

function RatingHarness(props: {
  readonly rating: number;
  readonly hapticsEnabled?: boolean;
  readonly providerHaptics?: boolean;
}): React.JSX.Element {
  const [rating, setRating] = useState(props.rating);
  const row = (
    <GodStarRatingEditable
      rating={rating}
      onRatingChange={setRating}
      {...(props.hapticsEnabled === undefined ? {} : { hapticsEnabled: props.hapticsEnabled })}
    />
  );
  return props.providerHaptics === false ? (
    <MotionProvider reduceMotion={false} hapticsEnabled={false}>
      {row}
    </MotionProvider>
  ) : (
    row
  );
}

function pressKey(key: string): void {
  const slider = container.querySelector('[role="slider"]');
  expect(slider).not.toBeNull();
  act(() => {
    slider?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

describe('GodStarRating.kt L96-104：每跨半星一步 = 一声 CLOCK_TICK 档触觉', () => {
  it('Kotlin 原文：HapticsGate.enabled + v != lastHaptic 双门，lastHaptic 在门外推进', () => {
    expect(KT_RATING).toContain('if (HapticsGate.enabled && v != lastHaptic) {');
    expect(KT_RATING).toContain(
      'view.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)',
    );
    // lastHaptic = v 在 if 之外 → 关着触觉划过的格子不会「攒着」
    expect(KT_RATING).toMatch(/lastHaptic = v\s*\n\s*onRatingChange\(v\)/);
  });

  it('一次步进 → selectionChanged()（不是 impact）；同一格不重复', () => {
    act(() => {
      root.render(<RatingHarness rating={3} />);
    });

    pressKey('ArrowRight');
    expect(mocks.selectionChanged).toHaveBeenCalledTimes(1);
    expect(mocks.impact).not.toHaveBeenCalled();
    expect(mocks.notification).not.toHaveBeenCalled();

    // 3 → 3.5 → 4：每次跨格各一声
    pressKey('ArrowRight');
    expect(mocks.selectionChanged).toHaveBeenCalledTimes(2);
  });

  it('全局设置项关闭（MotionProvider hapticsEnabled=false）→ 步进不震', () => {
    act(() => {
      root.render(<RatingHarness rating={3} providerHaptics={false} />);
    });
    pressKey('ArrowRight');
    expect(mocks.selectionChanged).not.toHaveBeenCalled();
  });

  it('进程级 HapticsGate.enabled=false → 步进不震', () => {
    HapticsGate.enabled = false;
    act(() => {
      root.render(<RatingHarness rating={3} />);
    });
    pressKey('ArrowRight');
    expect(mocks.selectionChanged).not.toHaveBeenCalled();
  });

  it('嵌入式显式抑制 hapticsEnabled={false} → 步进不震；缺省即开', () => {
    act(() => {
      root.render(<RatingHarness rating={3} hapticsEnabled={false} />);
    });
    pressKey('ArrowRight');
    expect(mocks.selectionChanged).not.toHaveBeenCalled();
  });
});

/* ── 平台边界：不许再回到 navigator.vibrate ── */

describe('iOS 平台边界（E28/E47/E65）', () => {
  const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
  const pullSrc = readFileSync(
    path.join(REPO_ROOT, 'src/ui/components/god/GodPull.tsx'),
    'utf8',
  );
  const ratingSrc = readFileSync(
    path.join(REPO_ROOT, 'src/ui/components/god/GodStarRatingEditable.tsx'),
    'utf8',
  );

  it('两处都走 useAppHaptics()，代码里不再直调 navigator.vibrate', () => {
    for (const src of [pullSrc, ratingSrc]) {
      const code = src
        .split('\n')
        .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
        .join('\n');
      expect(code).toContain("import { useAppHaptics } from '@ui/components/feedback/Motion';");
      expect(code).toContain('useAppHaptics()');
      expect(code).not.toContain('navigator.vibrate');
    }
  });
});
