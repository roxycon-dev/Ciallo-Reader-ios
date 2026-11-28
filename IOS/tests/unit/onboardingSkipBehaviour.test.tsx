/**
 * Kotlin → TS map
 * ──────────────
 * `ui/OnboardingScreen.kt` L96-174 的**交互**（不是文案）→ `OnboardingPage.tsx`。
 *
 * 覆盖题目点名的「skip behaviour」，逐条对应 Kotlin：
 *  - L96-101 `fun finish()`：`finishing` 闩锁 → `onFinished()` 只会跑一次。
 *  - L125-132 「跳过」常驻、`enabled = !finishing`、点击即 finish（不看当前第几页）。
 *  - L115-124 「上一步」只在 `page > 0` 时存在，点一次回退一页。
 *  - L149-164 步骤点：条数 = 页数，选中 22×5、未选 7×5，间距 5；
 *    `contentDescription = stepCounter(page + 1, size)`。
 *
 * 断言只针对**行为与几何**，文案由 `onboardingKotlinParity.test.ts` /
 * `onboardingSplash.test.tsx` 负责。
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { OnboardingPage } from '../../src/ui/pages/OnboardingPage';
import { ONBOARDING_PAGES } from '../../src/core/onboarding/onboardingPages';
import { useAppStore } from '../../src/ui/state/appStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

function mount(): { host: HTMLDivElement; unmount: () => void } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(<OnboardingPage />);
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

const store = () => useAppStore.getState();

beforeEach(() => {
  store().setHasSeenOnboarding(false);
  store().setRoute('onboarding');
});

const cta = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('[data-testid="onboarding_action_button"]');
const skip = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('[data-testid="onboarding_skip_button"]');
const back = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('[data-testid="onboarding_back_button"]');
const dots = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.onboarding-dot')];

describe('OnboardingScreen.kt L125-132 —— 「跳过」', () => {
  it('是常驻按钮：第 0 页和末页都在', () => {
    const m = mount();
    expect(skip(m.host)).not.toBeNull();
    for (let i = 0; i < ONBOARDING_PAGES.length - 1; i++) {
      act(() => cta(m.host)?.click());
    }
    expect(skip(m.host)).not.toBeNull();
    m.unmount();
  });

  it('点一次立刻 finish（不看第几页），并落库 hasSeenOnboarding', () => {
    const m = mount();
    act(() => cta(m.host)?.click());
    act(() => cta(m.host)?.click());
    act(() => skip(m.host)?.click());
    expect(store().route).toBe('main');
    expect(store().hasSeenOnboarding).toBe(true);
    m.unmount();
  });

  it('finishing 闩锁：连点/换按钮重复触发只跳一次（Kotlin `if (finishing) return`）', () => {
    // spy 必须在挂载**之前**装好：组件用 selector 取 `setRoute`，挂载后再换会取不到。
    const original = useAppStore.getState().setRoute;
    let setRouteCalls = 0;
    useAppStore.setState({
      setRoute: (route) => {
        setRouteCalls += 1;
        original(route);
      },
    });
    try {
      const m = mount();
      act(() => {
        skip(m.host)?.click();
        skip(m.host)?.click();
        cta(m.host)?.click();
      });
      expect(setRouteCalls).toBe(1);
      m.unmount();
    } finally {
      useAppStore.setState({ setRoute: original });
    }
  });

  it('finish 后按钮进入禁用态（Kotlin `enabled = !finishing`）', () => {
    const m = mount();
    act(() => skip(m.host)?.click());
    expect(skip(m.host)?.disabled).toBe(true);
    expect(cta(m.host)?.disabled).toBe(true);
    m.unmount();
  });
});

describe('OnboardingScreen.kt L103-124 —— 「上一步」', () => {
  it('第 0 页没有「上一步」，第 1 页起才有', () => {
    const m = mount();
    expect(back(m.host)).toBeNull();
    act(() => cta(m.host)?.click());
    expect(back(m.host)).not.toBeNull();
    m.unmount();
  });

  it('点「上一步」回退一页，回到第 0 页后按钮消失', () => {
    const m = mount();
    act(() => cta(m.host)?.click());
    act(() => cta(m.host)?.click());
    expect(dots(m.host)[2]?.getAttribute('aria-current')).toBe('step');
    act(() => back(m.host)?.click());
    expect(dots(m.host)[1]?.getAttribute('aria-current')).toBe('step');
    act(() => back(m.host)?.click());
    expect(dots(m.host)[0]?.getAttribute('aria-current')).toBe('step');
    expect(back(m.host)).toBeNull();
    m.unmount();
  });

  it('「上一步」不会触发 finish', () => {
    const m = mount();
    act(() => cta(m.host)?.click());
    act(() => back(m.host)?.click());
    expect(store().route).toBe('onboarding');
    expect(store().hasSeenOnboarding).toBe(false);
    m.unmount();
  });
});

describe('OnboardingScreen.kt L149-164 —— 步骤点', () => {
  it('条数 = 页数，任意时刻恰好一个选中', () => {
    const m = mount();
    expect(dots(m.host)).toHaveLength(ONBOARDING_PAGES.length);
    for (let i = 0; i < ONBOARDING_PAGES.length; i++) {
      expect(m.host.querySelectorAll('.onboarding-dot--selected')).toHaveLength(1);
      expect(dots(m.host)[i]?.getAttribute('aria-current')).toBe('step');
      if (i < ONBOARDING_PAGES.length - 1) act(() => cta(m.host)?.click());
    }
    m.unmount();
  });

  it('选中 22×5 / 未选 7×5，间距由 gap 给出（Kotlin `size(width.dp, 5.dp)`）', () => {
    const m = mount();
    const list = dots(m.host);
    expect(list[0]?.style.width).toBe('22px');
    expect(list[0]?.style.height).toBe('5px');
    expect(list[1]?.style.width).toBe('7px');
    expect(list[1]?.style.height).toBe('5px');
    // 旧实现是 margin 0 4px；Kotlin 是 Row spacedBy(5.dp)。
    expect(list[0]?.style.margin).toBe('0px');
    const row = m.host.querySelector<HTMLElement>('.onboarding-dots');
    expect(row?.style.gap).toBe('5px');
    m.unmount();
  });

  it('无障碍文案是 stepCounter(page + 1, size)，不是写死的「引导进度」', () => {
    const m = mount();
    const row = m.host.querySelector<HTMLElement>('.onboarding-dots');
    expect(row?.getAttribute('aria-label')).toBe(`第 1 步，共 ${String(ONBOARDING_PAGES.length)} 步`);
    act(() => cta(m.host)?.click());
    expect(m.host.querySelector<HTMLElement>('.onboarding-dots')?.getAttribute('aria-label')).toBe(
      `第 2 步，共 ${String(ONBOARDING_PAGES.length)} 步`,
    );
    m.unmount();
  });
});

describe('OnboardingScreen.kt L165-173 —— CTA 与末页', () => {
  it('走到末页后 CTA 变文案且再点即 finish', () => {
    const m = mount();
    for (let i = 0; i < ONBOARDING_PAGES.length - 1; i++) {
      act(() => cta(m.host)?.click());
    }
    expect(store().route).toBe('onboarding');
    act(() => cta(m.host)?.click());
    expect(store().route).toBe('main');
    expect(store().hasSeenOnboarding).toBe(true);
    m.unmount();
  });

  it('每一步都渲染对应页的插图卡（索引与页一致）', () => {
    const m = mount();
    for (let i = 0; i < ONBOARDING_PAGES.length; i++) {
      expect(
        m.host.querySelector(`[data-testid="onboarding_illustration_card_${i}"]`),
        `card ${i}`,
      ).not.toBeNull();
      if (i < ONBOARDING_PAGES.length - 1) act(() => cta(m.host)?.click());
    }
    m.unmount();
  });
});
