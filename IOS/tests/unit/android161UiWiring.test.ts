import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * 1.6.11 新增界面的**接线门禁** —— 防止「组件做好了但没接进 App」。
 *
 * 这一轮的教训很具体：`CredentialVaultScreen` / `VoicePickerDialog` / `ZLibraryWebLoginDialog`
 * 三个组件都写完了、账本 gap 也是 0，但**没有人能点到它们** —— 因为：
 *   · `RouteKey` 里没有 `credentialVault`；
 *   · `SettingsPage` 里没有「密码箱」入口；
 *   · `App.tsx` 里没有 `route === 'credentialVault'` 的分支；
 *   · `PAPER_REVEAL_ROUTES` 里没有它（Kotlin 是 `revealContent = true`）。
 *
 * 账本只查「符号有没有同名导出」，查不出「界面上有没有入口」。所以补这层断言：
 * 逐条对照 Android 的接线点，缺任何一环就红。
 */
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

describe('密码箱：Android 1.6.11 的四环接线，一环不少', () => {
  it('① RouteKey 含 credentialVault（对应 MainActivity.kt:2050 paperComposable）', () => {
    const store = read('src/ui/state/appStore.ts');
    expect(store).toContain("| 'credentialVault'");
  });

  it('② 设置页「数据管理」分组里有密码箱入口，testId 与 Kotlin testTag 同名', () => {
    const settings = read('src/ui/pages/SettingsPage.tsx');
    // Kotlin `SettingsTabScreen.kt:960` `Modifier.testTag("credential_vault_entry")`
    expect(settings).toContain('testId="credential_vault_entry"');
    // 与「设备互传」同组，且排在它之后（顺序照 Kotlin）
    const deviceAt = settings.indexOf('testId="device_transfer_entry"');
    const vaultAt = settings.indexOf('testId="credential_vault_entry"');
    expect(deviceAt).toBeGreaterThan(-1);
    expect(vaultAt).toBeGreaterThan(deviceAt);
    expect(settings).toContain("setRoute('credentialVault')");
  });

  it('③ App.tsx 有该路由的渲染分支', () => {
    const app = read('src/App.tsx');
    expect(app).toContain("route === 'credentialVault'");
    expect(app).toContain('<CredentialVaultRoute />');
  });

  it('④ revealContent = true → 必须进 PAPER_REVEAL_ROUTES', () => {
    const host = read('src/ui/shared/paperRouteHost.ts');
    expect(host).toContain("'credentialVault'");
    // 注释里要指明 Kotlin 行号，方便下次对账
    expect(host).toMatch(/'credentialVault',\s*\/\/ MainActivity\.kt:2050/);
  });

  it('路由宿主注入了三样平台依赖（secure / clipboard / sources）', () => {
    const route = read('src/ui/pages/CredentialVaultRoute.tsx');
    // CredentialVault 用平台 secure store（iOS = Keychain，Android = EncryptedSharedPreferences）
    expect(route).toContain('new CredentialVault(platform.secure)');
    // 剪贴板走端口（core 不许碰 navigator）
    expect(route).toContain('platform.clipboard');
    // 来源列表来自 library runtime 的 allSources
    expect(route).toContain('allSources');
  });
});

describe('音色选择器：从听书弹窗里抽出来了，得真的独立可挂', () => {
  it('VoicePickerDialog / VoicePickerRow 都已导出且被组件文件实际使用', () => {
    const tsx = read('src/ui/reader/VoicePickerDialog.tsx');
    expect(tsx).toContain('export function VoicePickerDialog');
    expect(tsx).toContain('export function VoicePickerRow');
    // 行组件在列表里被真正渲染
    expect(tsx).toContain('<VoicePickerRow');
  });

  it('列表容器可独立滚动（上游抽独立全屏窗口的唯一目的）', () => {
    const tsx = read('src/ui/reader/VoicePickerDialog.tsx');
    expect(tsx).toContain("overflowY: 'auto'");
  });
});

describe('Z-Library 网页登录：三条脚本与 cookie 判定都在', () => {
  it('buildInjectJs / INSPECT_JS / GATE_CLICK_JS / MOBILE_UA 全部导出', () => {
    const scripts = read('src/ui/library/zLoginScripts.ts');
    // buildInjectJs 是函数，其余三个是常量 —— 按各自的声明形式断言。
    expect(scripts).toContain('export function buildInjectJs');
    for (const name of ['INSPECT_JS', 'GATE_CLICK_JS', 'MOBILE_UA']) {
      expect(scripts).toContain(`export const ${name}`);
    }
  });

  it('文件头如实声明了跨源 iframe 的能力边界（不许假装能自动填充）', () => {
    const tsx = read('src/ui/library/ZLibraryWebLoginDialog.tsx');
    expect(tsx).toContain('跨源');
    // 必须说明「跨源时读不到 DOM / cookie」，否则等于骗读者
    expect(tsx).toMatch(/读取不到|读不到|无法从父页面读取/);
  });
});

describe('文件名大小写：Windows 上 .ts 与 .tsx 只差大小写会冲突', () => {
  /**
   * 实测踩过：`voicePickerDialog.ts` + `VoicePickerDialog.tsx` 同目录，
   * Windows 上 tsc 报 "differs from already included file name only in casing"，
   * 7 个 tsx 用例整片挂掉。这条断言要求「逻辑层与组件层基名不同」。
   */
  const PAIRS: ReadonlyArray<readonly [string, string]> = [
    ['src/ui/reader/voicePickerModel.ts', 'src/ui/reader/VoicePickerDialog.tsx'],
    ['src/ui/library/zLoginScripts.ts', 'src/ui/library/ZLibraryWebLoginDialog.tsx'],
  ];

  for (const [logic, component] of PAIRS) {
    it(`${path.basename(logic)} 与 ${path.basename(component)} 基名不同`, () => {
      const base = (p: string): string => path.basename(p, path.extname(p)).toLowerCase();
      expect(base(logic)).not.toBe(base(component));
      // 两个文件都真的存在
      expect(() => read(logic)).not.toThrow();
      expect(() => read(component)).not.toThrow();
    });
  }
});
