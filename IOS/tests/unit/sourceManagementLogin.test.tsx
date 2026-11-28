/**
 * sourceManagementLogin.test.tsx — Android 1.6.9 书源管理的**登录态**口径。
 *
 * 权威源：`tests/reference/android/app/src/main/java/com/example/ui/source/SourceManagementScreen.kt`
 *   L1115-1121  行内「登录 / 验证」胶囊的出现条件
 *   L1280-1281   `sourceAuthEpoch`：登录成功后自增，驱动所有行重新查询登录态
 *   L1297-1305   `needsAuth` + `LaunchedEffect(source.id, sourceAuthEpoch.intValue)`
 *                → `authed = runCatching { source.isLoggedIn() }.getOrDefault(false)`
 *   L1341-1351   「需登录 / 已登录」「需验证 / 已验证」标签
 *   L1376-1378  胶囊文案：「验证」（mycomic / bilimanga / xbookcn）否则「登录」
 *
 * 本文件锁定四条行为：
 *   ① 导入的 JS 账号源（`supportsImportedLogin`）**出现登录入口**，与 Android 一致；
 *   ② 徽标读的是**真实异步 `isLoggedIn()`**，且随 `authEpoch` 重新求值（登录 / 注册后刷新）；
 *   ③ 无关书源**绝不**被查询登录态（不提前跑脚本）；
 *   ④ 页面把 `onOpenLogin` 收到的 `BookSource` 直接交给登录弹窗（xbookcn 这类内置源
 *      也走同一条路），注入的 `jsComicSource` 仍可覆盖 JS 源视图。
 */

import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BookSource } from '@core/source/bookSource';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { SourceResult } from '@core/source/sourceResult';
import { ParseError } from '@core/source/sourceException';
import { sourceAuthEpoch } from '@core/source/sourceViewModel';
import {
  SourceGroupCard,
  SourceGroupKind,
  type SourceGroup,
  type SourceGroupKindCode,
} from '@ui/components/source/SourceManagementParts';
import {
  NULL_SOURCE_IO,
  SourceManagementPage,
  loginCapableFor,
  type SourceManagementIo,
} from '@ui/pages/SourceManagementPage';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousFlags = flags.IS_REACT_ACT_ENVIRONMENT;

afterEach(() => {
  if (previousFlags === undefined) delete flags.IS_REACT_ACT_ENVIRONMENT;
  else flags.IS_REACT_ACT_ENVIRONMENT = previousFlags;
});

/* ── helpers ── */

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: ReactNode): Promise<Mounted> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = { host, root };
  mounted.push(entry);
  await act(async () => {
    root.render(node);
  });
  return entry;
}

async function rerender(entry: Mounted, node: ReactNode): Promise<void> {
  await act(async () => {
    entry.root.render(node);
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
});

interface FakeSpec {
  readonly id: string;
  readonly name?: string;
  /** Kotlin `capabilities.requiresLogin`（== downloadRequiresLogin）。 */
  readonly requiresLogin?: boolean;
  /** Kotlin `JsComicSource.supportsImportedLogin`。 */
  readonly supportsImportedLogin?: boolean;
  readonly loginOk?: boolean;
}

interface FakeSource {
  readonly id: string;
  readonly name: string;
  readonly capabilities: ReturnType<typeof createSourceCapabilities>;
  readonly supportsImportedLogin: boolean;
  readonly isLoggedIn: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  readonly login: ReturnType<typeof vi.fn>;
  readonly getRegistrationUrl: ReturnType<typeof vi.fn>;
  loggedIn: boolean;
}

function fakeSource(spec: FakeSpec): FakeSource {
  const source: FakeSource = {
    id: spec.id,
    name: spec.name ?? spec.id,
    capabilities: createSourceCapabilities({
      supportEbook: true,
      downloadRequiresLogin: spec.requiresLogin === true,
    }),
    supportsImportedLogin: spec.supportsImportedLogin === true,
    loggedIn: false,
    isLoggedIn: vi.fn(async () => source.loggedIn),
    login: vi.fn(async () =>
      spec.loginOk === false
        ? SourceResult.Error(new ParseError('登录失败'))
        : SourceResult.Success(true),
    ),
    getRegistrationUrl: vi.fn(async () => null),
  };
  return source;
}

function group(kind: SourceGroupKindCode, sources: readonly FakeSource[]): SourceGroup {
  return { title: kind === SourceGroupKind.COMIC ? '漫画' : '小说', kind, sources: sources as unknown as BookSource[] };
}

const baseGroupProps = {
  expanded: true,
  showAll: false,
  onToggleExpand: () => undefined,
  onToggleShowAll: () => undefined,
  activeSourceId: null,
  enabledStates: new Map<string, boolean>(),
  onToggleEnable: () => undefined,
  onOpenLogin: () => undefined,
  onOpenNodeManager: () => undefined,
  onDelete: () => undefined,
  onOpenInfo: () => undefined,
};

function badges(host: HTMLElement): string[] {
  return [...host.querySelectorAll('.source-row__label')].map((el) => el.textContent ?? '');
}

function chipTexts(host: HTMLElement): string[] {
  return [...host.querySelectorAll('.source-row__chip')].map((el) => el.textContent ?? '');
}

function clickByText(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (el) => el.textContent?.trim() === text,
  );
  expect(button, `找不到按钮：${text}`).not.toBeUndefined();
  act(() => {
    (button as HTMLButtonElement).click();
  });
}

/** 受控 `<input>`：用原型 setter 绕过 React 的值追踪器再派发 input。 */
async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/* ═══ ① 导入的 JS 账号源出现登录入口 ═══ */

describe('导入的 JS 账号源（Kotlin L1115-1121）', () => {
  it('supportsImportedLogin 的源出现「登录」胶囊与「需登录」标签，普通源两者都没有', async () => {
    const importedAccount = fakeSource({ id: 'js_readers', name: '读者源', supportsImportedLogin: true });
    const plain = fakeSource({ id: 'plain', name: '普通源' });
    const m = await mount(
      createElement(SourceGroupCard, {
        ...baseGroupProps,
        group: group(SourceGroupKind.COMIC, [importedAccount, plain]),
      }),
    );
    await flush();

    // 每行一颗：账号源有，普通源没有。
    const rows = [...m.host.querySelectorAll('.source-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.source-row__chip')?.textContent).toBe('登录');
    expect(rows[0]?.querySelector('.source-row__label')?.textContent).toBe('需登录');
    expect(rows[1]?.querySelector('.source-row__chip')).toBeNull();
    expect(rows[1]?.querySelector('.source-row__label')).toBeNull();
  });

  it('zlibrary 永不出登录胶囊（它走「节点」），验证型源用「验证 / 需验证」', async () => {
    const zlib = fakeSource({ id: 'zlibrary', name: 'Z-Library', requiresLogin: true });
    const xbook = fakeSource({ id: 'xbookcn', name: '书阁' });
    const m = await mount(
      createElement(SourceGroupCard, {
        ...baseGroupProps,
        group: group(SourceGroupKind.NOVEL, [zlib, xbook]),
      }),
    );
    await flush();
    const rows = [...m.host.querySelectorAll('.source-row')];
    // zlibrary 只有「节点」胶囊，没有「登录」胶囊（Kotlin L1122-1124 / L1118 的 `!= "zlibrary"`）。
    expect(chipTexts(m.host)).toEqual(['节点', '验证']);
    expect(rows[0]?.querySelector('.source-row__label')?.textContent).toBe('需登录');
    expect(rows[1]?.querySelector('.source-row__chip')?.textContent).toBe('验证');
    expect(rows[1]?.querySelector('.source-row__label')?.textContent).toBe('需验证');
  });
});

/* ═══ ② 徽标反映真实异步登录态，并随 authEpoch 刷新 ═══ */

describe('登录标签读真实 isLoggedIn（Kotlin L1297-1305 / L1341-1351）', () => {
  it('登录后（authEpoch 自增）标签从「需登录」变「已登录」并改用成功色', async () => {
    const source = fakeSource({ id: 'js_readers', name: '读者源', supportsImportedLogin: true });
    const node = (epoch: number): ReactNode =>
      createElement(SourceGroupCard, {
        ...baseGroupProps,
        authEpoch: epoch,
        group: group(SourceGroupKind.COMIC, [source]),
      });

    const m = await mount(node(0));
    await flush();
    expect(badges(m.host)).toEqual(['需登录']);

    source.loggedIn = true;
    await rerender(m, node(1));
    await flush();

    expect(badges(m.host)).toEqual(['已登录']);
    expect(source.isLoggedIn).toHaveBeenCalledTimes(2);
    // success=true 改用 tertiary 成功色调（#047857 → jsdom 序列化成 rgb），
    // 而不是未登录时的 accentText 深绿。
    const label = m.host.querySelector<HTMLElement>('.source-row__label');
    expect(label?.getAttribute('style')).toContain('rgb(4, 120, 87)');
    expect(label?.getAttribute('style')).toContain('rgba(16, 185, 129, 0.18)');
  });

  it('isLoggedIn 抛错时按 Kotlin `getOrDefault(false)` 落到「需登录」，不冒泡', async () => {
    const source = fakeSource({ id: 'js_readers', name: '读者源', supportsImportedLogin: true });
    source.isLoggedIn.mockRejectedValueOnce(new Error('worker 未就绪'));
    const m = await mount(
      createElement(SourceGroupCard, {
        ...baseGroupProps,
        group: group(SourceGroupKind.COMIC, [source]),
      }),
    );
    await flush();
    expect(badges(m.host)).toEqual(['需登录']);
  });
});

/* ═══ ③ 不提前为无关书源求值 ═══ */

describe('无关书源不触发登录查询（Kotlin L1303 `if (needsAuth)`）', () => {
  it('只有需要登录的行调用 isLoggedIn；普通源 / 关闭的漫画组一行都不查', async () => {
    const account = fakeSource({ id: 'js_readers', supportsImportedLogin: true });
    const requiresLogin = fakeSource({ id: 'needs-login', requiresLogin: true });
    const plainA = fakeSource({ id: 'plain-a' });
    const plainB = fakeSource({ id: 'plain-b' });

    await mount(
      createElement(SourceGroupCard, {
        ...baseGroupProps,
        group: group(SourceGroupKind.NOVEL, [account, requiresLogin, plainA, plainB]),
      }),
    );
    await flush();

    expect(account.isLoggedIn).toHaveBeenCalledTimes(1);
    expect(requiresLogin.isLoggedIn).toHaveBeenCalledTimes(1);
    expect(plainA.isLoggedIn).not.toHaveBeenCalled();
    expect(plainB.isLoggedIn).not.toHaveBeenCalled();
    // 脚本 / 引擎侧的登录入口同样一次没碰。
    expect(plainA.login).not.toHaveBeenCalled();
    expect(plainB.login).not.toHaveBeenCalled();
  });

  it('折叠的分组不求值登录态', async () => {
    const account = fakeSource({ id: 'js_readers', supportsImportedLogin: true });
    await mount(
      createElement(SourceGroupCard, {
        ...baseGroupProps,
        expanded: false,
        group: group(SourceGroupKind.COMIC, [account]),
      }),
    );
    await flush();
    expect(account.isLoggedIn).not.toHaveBeenCalled();
  });
});

/* ═══ ④ 页面：登录成功后刷新徽标；内置源也能打开登录弹窗 ═══ */

function pageIo(sources: readonly FakeSource[], jsView: (id: string) => FakeSource | null): SourceManagementIo {
  return {
    ...NULL_SOURCE_IO,
    allSources: async () => sources as unknown as BookSource[],
    activeSource: async () => null,
    enabledStates: async () => new Map<string, boolean>(),
    isCustomSource: async () => false,
    jsComicSource: (id) => {
      const source = jsView(id);
      return source === null ? null : loginCapableFor(source as unknown as BookSource);
    },
  };
}

describe('SourceManagementPage 的登录链（Kotlin L673 / L691 / L511-513）', () => {
  it('导入的 JS 账号源：登录成功后 sourceAuthEpoch +1，行标签变「已登录」', async () => {
    const account = fakeSource({
      id: 'js_vomic',
      name: 'vomic 漫画',
      supportsImportedLogin: true,
    });
    const startEpoch = sourceAuthEpoch.intValue;
    const m = await mount(<SourceManagementPage io={pageIo([account], () => account)} />);
    await flush();

    expect(badges(m.host)).toEqual(['需登录']);
    clickByText(m.host, '登录');
    await flush();
    expect(m.host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toContain('vomic');

    const inputs = [...m.host.querySelectorAll<HTMLInputElement>('.source-credential-field__input')];
    expect(inputs).toHaveLength(2);
    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    await typeInto(inputs[1] as HTMLInputElement, 'fixture-only');

    // 登录成功 → 运行期登录态翻转（模拟 `engine.setLoggedIn(true)` 落盘）
    account.login.mockImplementationOnce(async () => {
      account.loggedIn = true;
      return SourceResult.Success(true);
    });
    clickByText(m.host, '确认登录');
    await flush();

    expect(sourceAuthEpoch.intValue).toBe(startEpoch + 1);
    expect(badges(m.host)).toEqual(['已登录']);
    expect(m.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('内置源（xbookcn）：jsComicSource 未命中时仍把 BookSource 交给弹窗，「验证」成功变「已验证」', async () => {
    const xbook = fakeSource({ id: 'xbookcn', name: '书阁' });
    const m = await mount(
      // 注入的 I/O 对内置源返回 null —— 旧实现因此点「验证」什么都不弹。
      <SourceManagementPage io={pageIo([xbook], () => null)} />,
    );
    await flush();

    expect(badges(m.host)).toEqual(['需验证']);
    clickByText(m.host, '验证');
    await flush();
    expect(m.host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('验证 书阁');

    xbook.login.mockImplementationOnce(async () => {
      xbook.loggedIn = true;
      return SourceResult.Success(true);
    });
    // 站点验证形态没有输入框，直接点「打开站点验证」
    clickByText(m.host, '打开站点验证');
    await flush();

    expect(xbook.login).toHaveBeenCalledTimes(1);
    expect(badges(m.host)).toEqual(['已验证']);
  });

  it('loginCapableFor 保留 id / name / login / getRegistrationUrl 四个成员', async () => {
    const source = fakeSource({ id: 'xbookcn', name: '书阁', loginOk: false });
    source.getRegistrationUrl.mockResolvedValueOnce('https://xbookcn.app/register');
    const view = loginCapableFor(source as unknown as BookSource);
    expect(view.id).toBe('xbookcn');
    expect(view.name).toBe('书阁');
    expect(await view.getRegistrationUrl()).toBe('https://xbookcn.app/register');
    const result = await view.login({ username: 'u', password: 'p', cookie: null, extraData: {} });
    expect(result.kind).toBe('error');
  });
});
