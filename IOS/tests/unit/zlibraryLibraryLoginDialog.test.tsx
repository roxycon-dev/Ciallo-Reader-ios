/**
 * zlibraryLibraryLoginDialog.test.tsx —— 审计项 (e)：「登录 Z-Library」弹窗
 * （`library/LibraryLoginDialog.kt`，71 行）的**字段集 / 宿主地址 / 会话校验请求 / 错误文案**。
 *
 * 权威源（经 `androidReference()` 读快照原文）：
 *   L24-29  形参 `message / loading / onLogin(email, password, closeAfterSuccess) / onDismiss`
 *   L34     `WenkuActionSheet(tr("登录 Z-Library"), onDismiss, dismissEnabled = !loading, fitKeyboard = true)`
 *   L37     `canSubmit = !loading && email.isNotBlank() && password.isNotBlank()`
 *   L44     `SourceCredentialFields(email, …, password, …, !loading, submit)` —— 与
 *           `ZLibraryLoginDialog` 同一个字段组件（「邮箱 / 账号」「密码」+ 可见性切换 +
 *           密码框 Enter 提交）
 *   L45-47  `if (message.isNotBlank()) Text(message, bodySmall, onSurfaceVariant)` —— **不过滤**
 *   L48-56  `if (loading) LinearProgressIndicator` + `tr("登录中") / tr("确认登录")`、`enabled = canSubmit`
 *   L57-69  「没有账号？去注册」：`https://${ZLibraryNodeConfig.domain}/registration`
 *           + 失败 toast `tr("无法打开注册页面")`
 *
 * 页面侧（`SourceManagementScreen.kt` L311-325 / L654-685 / L699-730）：
 *   挂载时用 **`CookieManager` 探针**（remix_userid / remix_userkey）或
 *   `credentialStorage.isLoggedIn()` 判定登录态；提交时用
 *   `LoginCredential(username = email, password = pass)` 发**登录请求**，
 *   Success → `tr("登录成功")` + 关闭 + `sourceAuthEpoch++`；
 *   Error → `result.exception.message ?: tr("登录失败，请检查账号密码")`，**弹窗不关**。
 */

import { readFileSync } from 'node:fs';

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BookSource } from '@core/source/bookSource';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { ParseError } from '@core/source/sourceException';
import { SourceResult } from '@core/source/sourceResult';
import { sourceAuthEpoch } from '@core/source/sourceViewModel';
import type { LoginCredential } from '@core/source/loginCredential';
import {
  NULL_SOURCE_IO,
  SourceManagementPage,
  type SourceManagementIo,
} from '@ui/pages/SourceManagementPage';
import { Toast, hideToast } from '@ui/toast';

import { androidReference } from '../helpers/androidReference';

/* ── 外部浏览器端口：`Intent(ACTION_VIEW, Uri.parse(url))` 的 iOS 等价物 ── */

const mockOpenExternal = vi.hoisted(() => vi.fn(async (_url: string): Promise<void> => {}));

vi.mock('@ui/lib/openExternalUrl', () => ({
  openExternalUrl: (url: string) => mockOpenExternal(url),
  openExternalUri: (url: string) => mockOpenExternal(url),
}));

/* ── Kotlin 原文 ── */

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8');
}

const DIALOG_KT = kt('library/LibraryLoginDialog.kt');
const SCREEN_KT = kt('ui/source/SourceManagementScreen.kt');
const NODE_CONFIG_KT = kt('library/ZLibraryNodeConfig.kt');

/* ── 挂载工具 ── */

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounted: { host: HTMLDivElement; root: Root }[] = [];

afterEach(async () => {
  act(() => hideToast());
  // 先复位 act 环境再卸载（否则 `root.unmount()` 落在 act 外，stderr 会刷警告）。
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  delete flags.IS_REACT_ACT_ENVIRONMENT;
  vi.restoreAllMocks();
  mockOpenExternal.mockReset();
  mockOpenExternal.mockImplementation(async () => undefined);
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(node);
  });
  await settle();
  return host;
}

function click(element: Element | null | undefined): void {
  expect(element, '目标元素应当存在').not.toBeNull();
  act(() => {
    (element as HTMLElement).click();
  });
}

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((el) => el.textContent?.includes(text));
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/* ── 页面 I/O 替身 ── */

interface ZlibFixture {
  readonly io: SourceManagementIo;
  readonly login: ReturnType<typeof vi.fn>;
  readonly probe: ReturnType<typeof vi.fn>;
  readonly domain: string;
}

function zlibIo(options: { domain?: string; loggedIn?: boolean } = {}): ZlibFixture {
  const domain = options.domain ?? 'node.example';
  const login = vi.fn(async (_credential: LoginCredential) => SourceResult.Success(null));
  const probe = vi.fn(async (_domain: string) => options.loggedIn === true);
  const zlib = {
    id: 'zlibrary',
    name: 'Z-Library',
    capabilities: createSourceCapabilities({ supportEbook: true }),
  } as unknown as BookSource;

  const io: SourceManagementIo = {
    ...NULL_SOURCE_IO,
    allSources: async () => [zlib],
    isZLibraryLoggedIn: probe,
    zlibraryDomain: () => domain,
    zlibraryLoginSource: () => ({
      id: 'zlibrary',
      name: 'Z-Library',
      login,
      getRegistrationUrl: async () => null,
    }),
  };
  return { io, login, probe, domain };
}

async function openLoginDialog(host: HTMLElement): Promise<void> {
  // 快捷入口卡里的 Z-Library 砖（`enabled = hasZLibrary`）。
  click(buttonByText(host, 'Z-Library'));
  await settle();
  expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('登录 Z-Library');
}

function credentialInputs(host: HTMLElement): HTMLInputElement[] {
  return [...host.querySelectorAll<HTMLInputElement>('.source-credential-field__input')];
}

function dialogMessage(host: HTMLElement): string | null | undefined {
  return host.querySelector('[role="dialog"] .library-login__message')?.textContent;
}

/* ═══════════════════════════════════════════════════════════════════════
 * Kotlin 原文锚点
 * ═══════════════════════════════════════════════════════════════════════ */

describe('LibraryLoginDialog.kt 原文口径（1.6.11）', () => {
  it('字段集：账号 / 密码走同一个 `SourceCredentialFields`，不是裸输入框', () => {
    expect(DIALOG_KT).toContain('import com.example.ui.source.SourceCredentialFields');
    expect(DIALOG_KT).toContain('SourceCredentialFields(');
    expect(DIALOG_KT).toContain('{ email = it; message = "" },');
    expect(DIALOG_KT).toContain('{ password = it; message = "" },');
    expect(DIALOG_KT).toContain(
      '{ if (!loading && email.isNotBlank() && password.isNotBlank()) { keyboard?.hide(); submit() } },',
    );
    // 弹窗自己**不**定义 label（label 由字段组件提供「邮箱 / 账号」「密码」）。
    expect(DIALOG_KT).not.toContain('OutlinedTextField');
  });

  it('可提交判定：两个字段都非空且不在 loading（内联，无 `val canSubmit`）', () => {
    expect(DIALOG_KT).not.toContain('val canSubmit = ');
    expect(DIALOG_KT).toContain('enabled = !loading && email.isNotBlank() && password.isNotBlank(),');
    expect(DIALOG_KT).toContain('if (loading) tr("登录中") else tr("确认登录"),');
  });

  it('消息行不过滤内容；loading 时显示进度条', () => {
    expect(DIALOG_KT).toContain('if (message.isNotBlank()) {');
    expect(DIALOG_KT).toContain('color = if (loading) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error');
    expect(DIALOG_KT).toContain('if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())');
    // loading 中不允许滑动关闭。
    expect(DIALOG_KT).toContain('dismissEnabled = !loading,');
    expect(DIALOG_KT).toContain('fitKeyboard = true,');
    expect(DIALOG_KT).toContain('centerVertically = true,');
  });

  it('宿主地址：`https://${ZLibraryNodeConfig.domain}/registration`，失败 toast「无法打开注册页面」', () => {
    expect(DIALOG_KT).toContain('val url = "https://${ZLibraryNodeConfig.domain}/registration"');
    expect(DIALOG_KT).toContain('runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.onFailure {');
    expect(DIALOG_KT).toContain('AppToast.makeText(context, tr("无法打开注册页面"), Toast.LENGTH_SHORT).show()');
    // 域名是「当前节点」，由 ZLibraryNodeConfig 暴露（不是写死的默认域）。
    expect(NODE_CONFIG_KT).toContain('var domain: String = ""');
  });

  it('登录状态探测与登录请求：探针看 Cookie，提交只带账号密码（1.6.11 移进弹窗）', () => {
    // 挂载 / 源变化时探针一次（Kotlin L321-325）。
    expect(SCREEN_KT).toContain('LaunchedEffect(Unit, zlibSource) {');
    expect(SCREEN_KT).toContain('CookieManager.getInstance().getCookie("https://${ZLibraryNodeConfig.domain}/")');
    expect(SCREEN_KT).toContain('cookies.contains("remix_userid") || cookies.contains("remix_userkey") ||');
    expect(SCREEN_KT).toContain('zlibSource?.credentialStorage?.isLoggedIn() == true');
    // 1.6.11：页面只传 initialMessage / source，登录与文案由弹窗自己持有。
    expect(SCREEN_KT).toContain('LibraryLoginDialog(');
    expect(SCREEN_KT).toContain('initialMessage = loginMessage,');
    expect(SCREEN_KT).toContain('source = zlibSource,');
    expect(SCREEN_KT).toContain('sourceAuthEpoch.intValue++');
    expect(DIALOG_KT).toContain('src.login(LoginCredential(username = email.trim(), password = password))');
    expect(DIALOG_KT).toContain('message = tr("登录成功")');
    expect(DIALOG_KT).toContain('message = tr("正在用内置接口登录…")');
    expect(DIALOG_KT).toContain('message = result.exception.message ?: tr("登录失败")');
    expect(DIALOG_KT).toContain('message = tr("当前书源不可用")');
  });

  it('1.6.11：密码箱自动填入 / 保存，以及网页登录兜底', () => {
    expect(DIALOG_KT).toContain('CredentialVault.get(context, it)');
    expect(DIALOG_KT).toContain('CredentialVault.save(');
    expect(DIALOG_KT).toContain('tr("保存到密码箱")');
    expect(DIALOG_KT).toContain('tr("改用内置网页登录（可过人机验证）"),');
    expect(DIALOG_KT).toContain('if (webLogin) {');
    expect(DIALOG_KT).toContain('ZLibraryWebLoginDialog(');
  });
});

/* ═══════════════════════════════════════════════════════════════════════
 * 页面行为
 * ═══════════════════════════════════════════════════════════════════════ */

describe('(e) 会话校验请求（Kotlin L311-325）', () => {
  it('用当前节点域名发登录态探针；未登录显示「未登录」', async () => {
    const fixture = zlibIo({ domain: 'node.example', loggedIn: false });
    const host = await mount(<SourceManagementPage io={fixture.io} />);

    // Kotlin 的 key 是 `(Unit, zlibSource)`：源异步到达后会再探一次，
    // 所以这里断言「探过、且探的就是当前节点」，而不是次数恰好为 1。
    expect(fixture.probe).toHaveBeenCalled();
    expect(fixture.probe).toHaveBeenCalledWith('node.example');
    for (const call of fixture.probe.mock.calls) expect(call[0]).toBe('node.example');
    expect(host.querySelector('.source-quick-tile__statusrow')?.textContent).toContain('未登录');
  });

  it('源在挂载之后才注册进来时重新探一次（否则「已登录」会停在挂载那一刻）', async () => {
    const probe = vi.fn(async (domain: string) => domain === 'late.node');
    const zlib = {
      id: 'zlibrary',
      name: 'Z-Library',
      capabilities: createSourceCapabilities({ supportEbook: true }),
    } as unknown as BookSource;
    let sources: BookSource[] = [];
    const io: SourceManagementIo = {
      ...NULL_SOURCE_IO,
      allSources: async () => sources,
      isZLibraryLoggedIn: probe,
      zlibraryDomain: () => 'late.node',
      // Venera 砖：刷新完成后重载列表（页面原有的收尾路径）。
      refreshJsSources: async () => undefined,
    };
    const host = await mount(<SourceManagementPage io={io} />);
    const before = probe.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    // 页面已经在跑，源此刻才注册完成：点 Venera 砖 → refresh → loadAll。
    sources = [zlib];
    click(buttonByText(host, 'Venera 源'));
    await settle();

    // 源实例从 null 变成实例 → 探针按 Kotlin 的 `zlibSource` key 再跑一次。
    expect(probe.mock.calls.length).toBeGreaterThan(before);
    expect(probe).toHaveBeenLastCalledWith('late.node');
  });

  it('探针为真时显示「已登录」', async () => {
    const fixture = zlibIo({ loggedIn: true });
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    expect(host.querySelector('.source-quick-tile__statusrow')?.textContent).toContain('已登录');
  });
});

describe('(e) 字段集与提交（LibraryLoginDialog.kt L34-56）', () => {
  it('弹窗只有两个字段、label 与 Kotlin 一致；两字段都填好前主按钮禁用', async () => {
    const fixture = zlibIo();
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    await openLoginDialog(host);

    const inputs = credentialInputs(host);
    expect(inputs).toHaveLength(2);
    const labels = [...host.querySelectorAll('[role="dialog"] .source-credential-field__label')].map(
      (el) => el.textContent,
    );
    expect(labels).toEqual(['邮箱 / 账号', '密码']);
    // 密码框默认遮蔽，且有可见性切换（与 ZLibraryLoginDialog 同一组件）。
    expect(inputs[1]?.getAttribute('type')).toBe('password');
    expect(host.querySelector('[role="dialog"] .source-credential-field__reveal')).not.toBeNull();

    const submit = buttonByText(host, '确认登录');
    expect(submit?.disabled).toBe(true);

    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    expect(buttonByText(host, '确认登录')?.disabled).toBe(true);
    await typeInto(inputs[1] as HTMLInputElement, 'fixture-only');
    expect(buttonByText(host, '确认登录')?.disabled).toBe(false);
  });

  it('空白字符不算「已填」（Kotlin `isNotBlank()`）', async () => {
    const fixture = zlibIo();
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    await openLoginDialog(host);
    const inputs = credentialInputs(host);
    await typeInto(inputs[0] as HTMLInputElement, '   ');
    await typeInto(inputs[1] as HTMLInputElement, '   ');
    expect(buttonByText(host, '确认登录')?.disabled).toBe(true);
  });

  it('提交发的是账号密码凭据（带 cookie:null），过程中显示「登录中…」', async () => {
    const fixture = zlibIo();
    let release: (() => void) | null = null;
    fixture.login.mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          release = () => {
            resolve(SourceResult.Success(null));
          };
        }),
    );
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    await openLoginDialog(host);
    const inputs = credentialInputs(host);
    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    await typeInto(inputs[1] as HTMLInputElement, 'fixture-only');
    click(buttonByText(host, '确认登录'));
    await settle();

    expect(fixture.login).toHaveBeenCalledTimes(1);
    const credential = fixture.login.mock.calls[0]?.[0] as unknown as LoginCredential;
    expect(credential.username).toBe('reader@example.com');
    expect(credential.password).toBe('fixture-only');
    expect(credential.cookie).toBeNull();
    // 进行中文案来自 Kotlin 1.6.11（tr("正在用内置接口登录…")），按钮同时变「登录中」且禁用。
    expect(dialogMessage(host)).toBe('正在用内置接口登录…');
    expect(buttonByText(host, '登录中')?.disabled).toBe(true);

    await act(async () => {
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
  });
});

describe('(e) 失败类别的文案（Screen L676-680）', () => {
  it('错误时把 exception.message 原样显示，弹窗不关，且不出现成功文案', async () => {
    const fixture = zlibIo();
    fixture.login.mockImplementationOnce(async () => SourceResult.Error(new ParseError('账号或密码错误')));
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    const startEpoch = sourceAuthEpoch.intValue;
    await openLoginDialog(host);
    const inputs = credentialInputs(host);
    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    await typeInto(inputs[1] as HTMLInputElement, 'wrong');
    click(buttonByText(host, '确认登录'));
    await settle();

    expect(dialogMessage(host)).toBe('账号或密码错误');
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(host.textContent).not.toContain('登录成功');
    // 失败不推进登录态代数。
    expect(sourceAuthEpoch.intValue).toBe(startEpoch);
  });

  it('异常没有 message 时回落到「登录失败」', async () => {
    const fixture = zlibIo();
    fixture.login.mockImplementationOnce(async () => SourceResult.Error(new ParseError('')));
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    await openLoginDialog(host);
    const inputs = credentialInputs(host);
    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    await typeInto(inputs[1] as HTMLInputElement, 'wrong');
    click(buttonByText(host, '确认登录'));
    await settle();

    expect(dialogMessage(host)).toBe('登录失败');
  });

  it('运行期没装 Z-Library 源时提示「当前书源不可用」', async () => {
    const fixture = zlibIo();
    const io: SourceManagementIo = { ...fixture.io, zlibraryLoginSource: () => null };
    const host = await mount(<SourceManagementPage io={io} />);
    await openLoginDialog(host);
    const inputs = credentialInputs(host);
    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    await typeInto(inputs[1] as HTMLInputElement, 'fixture-only');
    click(buttonByText(host, '确认登录'));
    await settle();

    expect(dialogMessage(host)).toBe('当前书源不可用');
  });

  it('成功：显示「登录成功」后关闭弹窗，快捷入口变「已登录」，epoch +1', async () => {
    const fixture = zlibIo();
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    const startEpoch = sourceAuthEpoch.intValue;
    await openLoginDialog(host);
    const inputs = credentialInputs(host);
    await typeInto(inputs[0] as HTMLInputElement, 'reader@example.com');
    await typeInto(inputs[1] as HTMLInputElement, 'fixture-only');
    click(buttonByText(host, '确认登录'));
    await settle();

    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(sourceAuthEpoch.intValue).toBe(startEpoch + 1);
    expect(host.querySelector('.source-quick-tile__statusrow')?.textContent).toContain('已登录');
  });
});

describe('(e) 宿主地址解析与「去注册」（LibraryLoginDialog.kt L57-69）', () => {
  it('用当前节点域名拼注册页，并交给外部浏览器', async () => {
    const fixture = zlibIo({ domain: 'node.example' });
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    await openLoginDialog(host);

    click(buttonByText(host, '没有账号？去注册'));
    await settle();

    expect(mockOpenExternal).toHaveBeenCalledTimes(1);
    expect(mockOpenExternal).toHaveBeenCalledWith('https://node.example/registration');
    // 失败没有 toast。
    expect(host.querySelector('[data-testid="app_error_snackbar"]')).toBeNull();
  });

  it('换节点后注册页跟着换（域名来自 io.zlibraryDomain()，不是写死的默认域）', async () => {
    const fixture = zlibIo({ domain: 'another.node' });
    const host = await mount(<SourceManagementPage io={fixture.io} />);
    await openLoginDialog(host);
    click(buttonByText(host, '没有账号？去注册'));
    await settle();
    expect(mockOpenExternal).toHaveBeenCalledWith('https://another.node/registration');
  });

  it('打不开注册页时 toast「无法打开注册页面」', async () => {
    mockOpenExternal.mockImplementationOnce(async () => {
      throw new Error('no browser');
    });
    const fixture = zlibIo();
    const host = await mount(
      <div>
        <SourceManagementPage io={fixture.io} />
        <Toast />
      </div>,
    );
    await openLoginDialog(host);
    click(buttonByText(host, '没有账号？去注册'));
    await settle();

    expect(host.querySelector('[data-testid="app_error_snackbar"]')?.textContent).toContain(
      '无法打开注册页面',
    );
  });
});
