/**
 * hapticsSettingsGate.test.tsx —— 「设置页触控反馈开关」这一条生产缺口的钉子。
 *
 * Android 权威（快照见 `tests/reference/android/**`）：
 *   `SettingsTabScreen.kt:113-114`
 *     `hapticsEnabledVal: Boolean = prefs.hapticsEnabled`
 *     `onHapticsChange: (Boolean) -> Unit = { prefs.hapticsEnabled = it }`
 *   `MainActivity.kt:1192-1193`  `hapticsEnabledVal = hapticsEnabled` /
 *                                `onHapticsChange = { viewModel.updateHapticsEnabled(it) }`
 *   `MainViewModel.kt:420-423`   `prefs.hapticsEnabled = enabled; _hapticsEnabled.value = enabled`
 *   `MainActivity.kt:436-438`    `SideEffect { HapticsGate.enabled = hapticsEnabled }`
 *   `MainActivity.kt:452`        `LocalHapticsEnabled provides hapticsEnabled`
 *   `MainActivity.kt:456-458`    关掉时把 `LocalHapticFeedback` 换成 `MutingHapticFeedback`
 *   `Motion.kt:143-145`          `perform` 先看 `HapticsGate.enabled`，再看 `enabled()`
 *   `SquishyToggle.kt:125-131`   `flip()` = `onCheckedChange?.invoke(nv)` 之后紧接一句
 *                                `haptics.performHapticFeedback(TextHandleMove)`
 *
 * 锁四件事，全部在**根 `MotionProvider` 之下**跑（与 `App.tsx` 的挂法同构）：
 *   1. 设置页开关读写的是 App 级 state（不是页面私有副本）；
 *   2. 翻转一次**只**发一声确认（不是每帧、不是两次），档位是最轻的 SELECTION；
 *   3. 关掉后消费方（`useAppHaptics().perform(...)`）立刻静音 —— 不用重新挂载；
 *   4. 页面源码不再出现 `navigator.vibrate`（iOS Safari/WKWebView 从不实现它）。
 *
 * 关于「原生」：jsdom 里 `Capacitor.isNativePlatform()` 为 false，`nativeHapticsBackend`
 * 走的是 Web 回退 `navigator.vibrate`（这里装成 spy 来数次数）。真机上的映射
 * （`SELECTION → Haptics.selectionChanged()`、`LIGHT/MEDIUM/HEAVY → impact(style)`、
 * `SUCCESS → notification()`）已由 `tests/unit/haptics.test.ts` 与
 * `tests/unit/godHapticsWiring.test.tsx` 用 `@capacitor/haptics` 桩钉死；本文件只额外
 * 断言设置页这一句确实经 `AppHaptics.perform('SELECTION')`、即真机上打的就是
 * `selectionChanged()`（`TextHandleMove` 的唯一映射，见 `WenkuGlass.tsx:213`）。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：`react-dom/client` + `act`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { HAPTIC_TABLE, HapticsGate } from '@core/glass/motion';
import { setAppLanguage, AppLanguage } from '@core/i18n';
import { bootstrapLibrary, useAppStore } from '@ui/state/appStore';
import { SettingsPage } from '@ui/pages/SettingsPage';
import { MotionProvider, useAppHaptics } from '@ui/components/feedback/Motion';

const REPO_ROOT = path.resolve(process.cwd());
const SETTINGS_TSX = readFileSync(path.join(REPO_ROOT, 'src/ui/pages/SettingsPage.tsx'), 'utf8');
const APP_TSX = readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');

/**
 * `bootstrapLibrary()` 会从 `public/` 取只读书源资源；jsdom 的 `fetch` 不接受相对 URL。
 * 与 `i18nWiring.test.tsx` 同一桩法，全程离线。
 */
const realFetch = globalThis.fetch;
const realVibrate = (globalThis.navigator as { vibrate?: unknown }).vibrate;

/** 数「这个后端被打了几次、每次多少毫秒」。 */
const vibrate = vi.fn<(pattern: number | number[]) => boolean>(() => true);

/**
 * 消费方探针：与 `WenkuGlass` / `GodPull` 一样只经 `useAppHaptics()`。
 * 用按钮而不是「渲染期往模块变量里塞函数」—— `react-hooks/immutability` 不允许那样写，
 * 而按钮也更接近真实消费点（点击 → 一声 `LIGHT`）。
 */
function Probe(): React.JSX.Element {
  const haptics = useAppHaptics();
  return (
    <button type="button" data-testid="probe" onClick={() => haptics.perform('LIGHT')}>
      probe
    </button>
  );
}

function tapProbe(host: HTMLElement): void {
  const el = host.querySelector<HTMLButtonElement>('[data-testid="probe"]');
  expect(el, '探针应已挂载').toBeTruthy();
  act(() => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** 根 `MotionProvider`，与 `App.tsx` 的挂法同构（`hapticsEnabled` 取自 store）。 */
function Root(props: { readonly children: React.ReactNode }): React.JSX.Element {
  const hapticsEnabled = useAppStore((s) => s.hapticsEnabled);
  return (
    <MotionProvider reduceMotion={false} hapticsEnabled={hapticsEnabled}>
      {props.children}
    </MotionProvider>
  );
}

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('/')) throw new Error(`测试不联网：${url}`);
    return {
      status: 200,
      ok: true,
      url,
      headers: { forEach: () => undefined },
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Response;
  });
  await bootstrapLibrary();
});

afterAll(() => {
  vi.stubGlobal('fetch', realFetch);
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: React.ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(node);
  });
  return host;
}

async function settle(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      window.setTimeout(resolve, ms);
    });
  });
}

/**
 * 设置页里有多个 `AppSwitch`（开屏纯净模式、自动夜间、护眼…），只有「触控反馈」那张卡的
 * 开关带 `aria-label="触控反馈"`（`SettingsPage.tsx` 的 `ariaLabel={tr('触控反馈')}`）。
 */
function hapticsSwitch(host: HTMLElement): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>('.app-switch[aria-label="触控反馈"]');
  expect(el, '设置页「触控反馈」卡片里应有 .app-switch').toBeTruthy();
  return el as HTMLButtonElement;
}

async function flip(host: HTMLElement): Promise<void> {
  await act(async () => {
    hapticsSwitch(host).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  (globalThis.navigator as { vibrate?: unknown }).vibrate = vibrate;
  vibrate.mockClear();
  HapticsGate.enabled = true;
  setAppLanguage(AppLanguage.ZH);
  useAppStore.setState({ route: 'settings', activeTab: 'settings', hapticsEnabled: true });
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  (globalThis.navigator as { vibrate?: unknown }).vibrate = realVibrate;
  HapticsGate.enabled = true;
  setAppLanguage(AppLanguage.ZH);
});

describe('设置页触控反馈开关 —— 写的是 App 级 state', () => {
  it('开关初值来自 `appStore.hapticsEnabled`；翻转后 store 跟着变', async () => {
    const host = await mount(
      <Root>
        <SettingsPage />
      </Root>,
    );
    await settle();

    expect(hapticsSwitch(host).getAttribute('aria-checked')).toBe('true');

    await flip(host);

    expect(useAppStore.getState().hapticsEnabled).toBe(false);
    expect(hapticsSwitch(host).getAttribute('aria-checked')).toBe('false');
  });

  it('store 被别处改写（启动水合 / 备份恢复）时，开关跟着重渲染', async () => {
    const host = await mount(
      <Root>
        <SettingsPage />
      </Root>,
    );
    await settle();

    act(() => {
      useAppStore.setState({ hapticsEnabled: false });
    });
    await settle();
    expect(hapticsSwitch(host).getAttribute('aria-checked')).toBe('false');
  });
});

describe('翻转开关的那一声确认 —— 一次翻转一次', () => {
  it('翻转一次 → 后端恰好被打 1 次，且是 SELECTION 档（8ms）', async () => {
    const host = await mount(
      <Root>
        <SettingsPage />
      </Root>,
    );
    await settle();

    await flip(host);

    expect(vibrate).toHaveBeenCalledTimes(1);
    // `TextHandleMove` → `HAPTIC_TABLE.SELECTION`（最轻一档，Kotlin 8L to 48）
    expect(vibrate).toHaveBeenCalledWith(HAPTIC_TABLE.SELECTION.millis);
  });

  it('关掉开关（true → false）同样发一声 —— Kotlin 的 haptics 是翻转**前**的组合值', async () => {
    const host = await mount(
      <Root>
        <SettingsPage />
      </Root>,
    );
    await settle();

    expect(hapticsSwitch(host).getAttribute('aria-checked')).toBe('true');
    await flip(host);

    // 旧实现挂在 `if (next)` 上 → 关的时候一声都没有，与 Kotlin 相反。
    expect(useAppStore.getState().hapticsEnabled).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('关 → 开 两次翻转：第二声被静音（Kotlin 关掉时换成 MutingHapticFeedback）', async () => {
    const host = await mount(
      <Root>
        <SettingsPage />
      </Root>,
    );
    await settle();

    // 第一次：开 → 关。翻转前的组合值仍是「开」，所以这一声会响。
    await flip(host);
    expect(useAppStore.getState().hapticsEnabled).toBe(false);

    // 第二次：关 → 开。此刻 `LocalHapticFeedback` 已经是 `MutingHapticFeedback`
    // （`MainActivity.kt:456-458`），`flip()` 里那句 `performHapticFeedback` 打在空实现上
    // —— 安卓同样不响。这不是缺陷，是被照抄下来的语义：只在「还能震」的时候震，
    // 用户按「打开」时不该先用一声震动去证明自己刚被打开。
    await flip(host);
    expect(useAppStore.getState().hapticsEnabled).toBe(true);

    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});

describe('消费方闸门 —— 设置页一改，下一次 perform 立刻静音', () => {
  it('根 `MotionProvider` 关掉后，已挂载的消费方不再打后端（无需重新挂载）', async () => {
    const host = await mount(
      <Root>
        <SettingsPage />
        <Probe />
      </Root>,
    );
    await settle();

    tapProbe(host);
    expect(vibrate).toHaveBeenCalledTimes(1);

    // 用户在设置页关掉触觉
    await flip(host);
    vibrate.mockClear();
    tapProbe(host);
    expect(vibrate).not.toHaveBeenCalled();

    // 打开 → 同一个消费方立刻恢复
    await flip(host);
    tapProbe(host);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('`HapticsGate.enabled` 是同一份设置的进程级镜像：关掉后 `perform` 直接早退', async () => {
    const host = await mount(
      <Root>
        <Probe />
      </Root>,
    );
    await settle();

    HapticsGate.enabled = false;
    tapProbe(host);
    expect(vibrate).not.toHaveBeenCalled();

    HapticsGate.enabled = true;
    tapProbe(host);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});

describe('源码层断言 —— 接线走既有 hook，不再回到 navigator.vibrate', () => {
  const settingsCode = SETTINGS_TSX.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');

  it('SettingsPage 的开关分支改走 `useAppHaptics()`（注释里可以解释，代码里不行）', () => {
    expect(settingsCode).not.toContain('navigator.vibrate');
    expect(settingsCode).toContain("import { useAppHaptics } from '@ui/components/feedback/Motion';");
    expect(settingsCode).toContain('haptics.perform(HAPTICS_TOGGLE_TICK)');
    expect(settingsCode).toContain("const HAPTICS_TOGGLE_TICK = 'SELECTION' as const;");
  });

  it('页面不再持有 `hapticsEnabled` 的私有 `useState`（那是「只在本页有效」的根因）', () => {
    expect(settingsCode).not.toContain('const [hapticsEnabled, setHapticsEnabled] = useState');
    expect(settingsCode).toContain('const hapticsEnabled = useAppStore((s) => s.hapticsEnabled);');
    expect(settingsCode).toContain(
      'const setHapticsEnabledPreference = useAppStore((s) => s.setHapticsEnabled);',
    );
  });

  it('App.tsx 把 store 值喂给根 `MotionProvider`，并同步 `HapticsGate.enabled`', () => {
    expect(APP_TSX).toContain(
      '<MotionProvider reduceMotion={systemReduceMotion} hapticsEnabled={hapticsEnabled}>',
    );
    expect(APP_TSX).toContain('const hapticsEnabled = useAppStore((s) => s.hapticsEnabled);');
    expect(APP_TSX).toContain('HapticsGate.enabled = hapticsEnabled;');
    // 与 `MainActivity.kt:451-452` 一样只挂一次（不是某个页面自己包）
    expect(APP_TSX.match(/<MotionProvider/g)).toHaveLength(1);
  });
});
