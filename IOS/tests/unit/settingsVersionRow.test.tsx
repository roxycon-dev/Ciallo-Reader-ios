/**
 * settingsVersionRow.test.tsx —— 设置页「关于」里的版本行（`SettingsTabScreen.kt:990-1000`）。
 *
 * Android 原文：
 *   val versionName = remember {
 *       try { context.packageManager.getPackageInfo(context.packageName, 0)?.versionName
 *             ?: BuildConfig.VERSION_NAME } catch (_: Exception) { BuildConfig.VERSION_NAME }
 *   }
 *   Text(str.version(versionName), …)
 *
 * 三条口径：
 *   ① Web 预览的 `AppInfoPort` 必须给出**真实基线元数据**（`tests/reference/android/manifest.json`
 *      的 `androidVersion`，与 `scripts/sync-ios-version.mjs` 同源），而不是未接线异常；
 *   ② 正常路径渲染 `版本 <versionName>`（逐字 `str.version` 的中文分支）；
 *   ③ 读取失败时退回中性的 `版本 状态未知`，**绝不**把端口内部异常原文（`应用版本未接线…`）
 *      或「版本读取失败：…」这类告警文案印到用户界面 —— Kotlin 的 catch 只会落到版本号兜底。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { APP_INFO_UNWIRED } from '@platform/capabilities';
import { getPlatform } from '@platform/index';
import { createWebMockPlatform } from '@platform/web-mock';
import { SettingsPage } from '@ui/pages/SettingsPage';
import { androidReference } from '../helpers/androidReference';

const MANIFEST = JSON.parse(
  readFileSync(androidReference('manifest.json'), 'utf8'),
) as { androidVersion: string };
const PBXPROJ = readFileSync(
  path.join(process.cwd(), 'ios/App/App.xcodeproj/project.pbxproj'),
  'utf8',
);
const MARKETING_VERSION = /MARKETING_VERSION = ([^;]+);/u.exec(PBXPROJ)?.[1]?.trim();

/* React 19 要求显式声明 act 环境。 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* ── jsdom 缺件（设置页会读 matchMedia / rAF，bootstrap 会走 fetch） ── */
const mediaQueryStub = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

const realFetch = globalThis.fetch;

beforeAll(() => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number =>
    window.setTimeout(() => {
      callback(performance.now());
    }, 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (handle: number): void => {
    window.clearTimeout(handle);
  });
});

afterAll(() => {
  vi.stubGlobal('fetch', realFetch);
  vi.unstubAllGlobals();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

const mounted: Mounted[] = [];

async function mount(node: ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  mounted.push({ root, host });
  return host;
}

/** 冲掉挂载期 effect 里的异步 setState（版本号读取）。 */
async function settle(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, ms));
  });
}

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  vi.restoreAllMocks();
});

function versionRow(host: HTMLElement): HTMLElement {
  const found = host.querySelector<HTMLElement>('.settings-about__version');
  if (found === null) throw new Error('.settings-about__version 未渲染');
  return found;
}

describe('Web 预览的 AppInfoPort 用真实基线元数据', () => {
  it('web-mock 的 versionName() 等于 manifest.androidVersion（不是未接线异常）', async () => {
    const name = await createWebMockPlatform().appInfo.versionName();

    expect(name).toBe(MANIFEST.androidVersion);
    // 与 iOS 原生 `MARKETING_VERSION` 同源（`scripts/sync-ios-version.mjs` 的约定），
    // 防止预览显示一个原生版本不存在的号。
    expect(MARKETING_VERSION).toBe(MANIFEST.androidVersion);
  });

  it('未接线端口仍然显式抛错（原生装配失败不会被静默掩盖）', async () => {
    const { createUnwiredAppInfoPort } = await import('@platform/capabilities');
    await expect(createUnwiredAppInfoPort().versionName()).rejects.toThrow(APP_INFO_UNWIRED);
  });
});

describe('关于卡片版本行（Kotlin str.version(versionName)）', () => {
  it('正常路径：渲染「版本 <manifest.androidVersion>」', async () => {
    const host = await mount(<SettingsPage />);
    await settle();

    expect(versionRow(host).textContent?.trim()).toBe(`版本 ${MANIFEST.androidVersion}`);
    expect(versionRow(host).textContent).not.toContain(APP_INFO_UNWIRED);
  });

  it('读取失败：退回「版本 状态未知」，不印内部异常 / 不印「版本读取失败」', async () => {
    vi.spyOn(getPlatform().appInfo, 'versionName').mockRejectedValue(
      new Error(APP_INFO_UNWIRED),
    );

    const host = await mount(<SettingsPage />);
    await settle();

    const text = versionRow(host).textContent?.trim() ?? '';
    expect(text).toBe('版本 状态未知');
    expect(text).not.toContain(APP_INFO_UNWIRED);
    expect(text).not.toContain('版本读取失败');
  });

  it('读取失败时点「检查更新」：只提示稍后重试，不回显端口异常', async () => {
    vi.spyOn(getPlatform().appInfo, 'versionName').mockRejectedValue(
      new Error(APP_INFO_UNWIRED),
    );

    const host = await mount(<SettingsPage />);
    await settle();

    const check = [...host.querySelectorAll('button')].find(
      (button) => (button.textContent ?? '').trim() === '检查更新',
    );
    expect(check).toBeTruthy();
    await act(async () => {
      check?.click();
    });
    await settle();

    const message = host.querySelector('.settings-about__update')?.textContent ?? '';
    expect(message).toBe('版本号尚未读取完成，请稍后重试。');
    expect(message).not.toContain(APP_INFO_UNWIRED);
  });
});
