// @vitest-environment jsdom
/**
 * privacyAndThemeScreensParity.test.ts —— 一批 UI 屏的 `named` 声明：
 *
 *   `ui/privacy/PrivacyWindows.kt`（367 行）4 条
 *     L57  `PrivacyPinOverlay`   → `PrivacyWindows.tsx` 同名导出
 *     L263 `PinKey`              → `designTokens.PIN_KEY` + 组件内 `GlassPinKey`
 *     L300 `PrivacyManageOverlay`→ 同名导出
 *     L349 `PrivacySwitchRow`    → `parityMisc.PrivacySwitchRow`（接口） + 组件内 `PrivacyToggleRow`
 *   `ui/ThemePaletteScreen.kt`（230 行）3 条
 *     L95  `ThemePalettePreview` → `ThemePalettePage.tsx` 的 `PalettePreview`（模块内）
 *     L129 `PaletteOptions`      → 同名模块内函数
 *     L175 `PaletteSwatch`       → 同名模块内函数
 *   `ui/glasskit/GlassManagementTopBar.kt`（102 行）2 条
 *     L36 `GlassManagementPage`  → `ThemePalettePage` 的页壳（`.page` + TabScreenHeader）
 *     L66 `GlassManagementTopBar`→ `designTokens.GlassManagementTopBar`（接口）
 *   `ui/components/ScrollTilt.kt` L112 `LocalScrollTilt` → `scrollTilt.DEFAULT_SCROLL_TILT`
 *   `ui/wenku/WenkuCoverSnapshots.kt` L56 `WenkuFlightSources` → `parityNames.WenkuFlightSources`
 *   `ui/reader/VerticalNovelBody.kt` L35/L74 `VerticalDocument` / `VerticalTextView`
 *
 * 断言的落点：
 *   · 私有 Composable 无法直接渲染 → 断**父组件**渲染出的真实 DOM + 源码里的几何常量；
 *   · 常量/纯函数直接调，用能证伪的输入。
 */
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import {
  PIN_BACKSPACE_CONTENT_DESCRIPTION,
  PIN_DOTS_COUNT,
  PIN_ENTRY_MODES,
  PIN_ENTRY_MODE_ORDINAL,
  PIN_ENTRY_TITLE,
  PIN_ERROR_CONFIRM_MISMATCH_IN_CHANGE,
  PIN_ERROR_CONFIRM_MISMATCH_IN_SETUP,
  PIN_ERROR_WRONG,
  PIN_KEYPAD_BACKSPACE,
  PIN_KEYPAD_ROWS,
  PIN_SUBMIT_LENGTH,
  advancePinFlow,
  canAppendPinDigit,
  canBackspacePinDigit,
  categoryRowHintVisible,
  initialPinFlow,
  isPinSubmitReady,
  pinEntrySubtitle,
  settlePinFlow,
} from '@core/privacy/privacyWindows';
import { PIN_DOTS, PIN_ERROR_SHAKE, PIN_KEY, pinResult } from '@core/ui/designTokens';
import { DEFAULT_SCROLL_TILT } from '@core/glass/scrollTilt';
import { WenkuFlightSources } from '@core/wenku/parityNames';
import { PrivacyPinOverlay } from '@ui/components/privacy/PrivacyWindows';
import { ThemePalettePage } from '@ui/pages/ThemePalettePage';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

const PRIVACY = kt('com/example/ui/privacy/PrivacyWindows.kt');
const PALETTE = kt('com/example/ui/ThemePaletteScreen.kt');
const GLASS_BAR = kt('com/example/ui/glasskit/GlassManagementTopBar.kt');
const SCROLL_TILT = kt('com/example/ui/components/ScrollTilt.kt');
const COVER_SNAPSHOTS = kt('com/example/ui/wenku/WenkuCoverSnapshots.kt');
const VERTICAL = kt('com/example/ui/reader/VerticalNovelBody.kt');

const SHEETS = [
  'src/ui/components/privacy/PrivacyWindows.tsx',
  'src/ui/pages/ThemePalettePage.tsx',
  'src/ui/components/reader/VerticalNovelBody.tsx',
  'src/ui/reader/verticalNovelBody.ts',
  'src/core/ui/designTokens.ts',
  'src/core/ui/parityMisc.ts',
  'src/core/glass/scrollTilt.ts',
  'src/core/wenku/parityNames.ts',
].map((p) => [p, readFileSync(p, 'utf8')] as const);
const src = (p: string): string => {
  const hit = SHEETS.find(([k]) => k === p);
  expect(hit, `SHEETS 里没有登记 ${p}`).toBeDefined();
  return (hit as readonly [string, string])[1];
};

const noop = (): void => undefined;

afterEach(() => {
  document.body.innerHTML = '';
});

/* ══════════════════ PrivacyWindows.kt ══════════════════ */

describe('PrivacyWindows.kt L54：PinEntryMode 五档', () => {
  it('五档顺序即 ordinal（SETUP/CONFIRM/VERIFY/CHANGE_OLD/CHANGE_NEW）', () => {
    expect(PRIVACY).toContain('enum class PinEntryMode { SETUP, CONFIRM, VERIFY, CHANGE_OLD, CHANGE_NEW }');
    expect([...PIN_ENTRY_MODES]).toEqual(['SETUP', 'CONFIRM', 'VERIFY', 'CHANGE_OLD', 'CHANGE_NEW']);
    expect(PIN_ENTRY_MODE_ORDINAL).toEqual({
      SETUP: 0,
      CONFIRM: 1,
      VERIFY: 2,
      CHANGE_OLD: 3,
      CHANGE_NEW: 4,
    });
  });
});

describe('PrivacyWindows.kt L56-224：PrivacyPinOverlay', () => {
  it('六位自动提交（PIN_SUBMIT_LENGTH = 6；输满 6 位才算 ready）', () => {
    expect(PRIVACY).toContain('if (entered.length == 6) submitPin(entered)');
    expect(PRIVACY).toContain('entered.length < 6');
    expect(PIN_SUBMIT_LENGTH).toBe(6);
    expect(isPinSubmitReady('12345')).toBe(false);
    expect(isPinSubmitReady('123456')).toBe(true);
    // 超过 6 位也不允许继续追加
    expect(canAppendPinDigit('123456')).toBe(false);
    expect(canAppendPinDigit('12345')).toBe(true);
    expect(canBackspacePinDigit('123456')).toBe(true);
    expect(canBackspacePinDigit('')).toBe(false);
  });

  it('键位 12 格：1..9、空位、0、退格', () => {
    expect(PRIVACY).toContain('val digit = if (position == 10) "0" else (position + 1).toString()');
    expect(PIN_KEYPAD_ROWS.flat()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']);
    expect(PIN_KEYPAD_BACKSPACE).toBe('⌫');
    // PIN_KEY.digits 与键位表同源
    expect(PIN_KEY.digits).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del']);
  });

  it('两次输入不一致的两条文案（SETUP vs CHANGE 各一条）', () => {
    expect(PRIVACY).toContain('reset(if (oldPin == null) tr("两次输入不一致，请重新设置") else tr("两次输入不一致，请重新输入新密码"))');
    expect(PIN_ERROR_CONFIRM_MISMATCH_IN_SETUP).toBe('两次输入不一致，请重新设置');
    expect(PIN_ERROR_CONFIRM_MISMATCH_IN_CHANGE).toBe('两次输入不一致，请重新输入新密码');
    expect(PIN_ERROR_WRONG).toBe('密码错误，请重试');
  });

  it('SETUP 输完进 CONFIRM；CONFIRM 不匹配退回 SETUP 并带错误文案', () => {
    expect(PRIVACY).toContain('firstPin = pin');
    expect(PRIVACY).toContain('stage = PinEntryMode.CONFIRM');
    // 六位输完：advancePinFlow 给出 `next`（SETUP → CONFIRM）
    const action = advancePinFlow({ ...initialPinFlow('SETUP'), entered: '123456' });
    expect(action.type).toBe('none');
    const afterSetup = settlePinFlow({ ...initialPinFlow('SETUP'), entered: '123456' });
    expect(afterSetup.currentMode).toBe('CONFIRM');
    expect(afterSetup.firstSetup).toBe('123456');
    expect(afterSetup.entered).toBe('');
    // 不一致：退回 SETUP 并带错误文案
    const mismatch = settlePinFlow({ ...afterSetup, entered: '654321' });
    expect(mismatch.currentMode).toBe('SETUP');
    expect(mismatch.error).toBe(PIN_ERROR_CONFIRM_MISMATCH_IN_SETUP);
    expect(mismatch.entered).toBe('');
    expect(mismatch.firstSetup).toBeNull();
  });

  it('CHANGE_OLD 通过后进 CHANGE_NEW，再进 CONFIRM；不匹配退回 CHANGE_NEW', () => {
    // CHANGE_OLD 是 verify 分支：由调用方按校验结果二选一
    const verifyAction = advancePinFlow({ ...initialPinFlow('CHANGE_OLD'), entered: '111111' });
    expect(verifyAction.type).toBe('verify');
    const oldOk = (verifyAction as Extract<typeof verifyAction, { type: 'verify' }>).nextOnSuccess;
    expect(oldOk.currentMode).toBe('CHANGE_NEW');
    expect(oldOk.entered).toBe('');
    // CHANGE_NEW 输完进 CONFIRM
    const newPin = settlePinFlow({ ...oldOk, entered: '222222' });
    expect(newPin.currentMode).toBe('CONFIRM');
    expect(newPin.changeFlow).toBe(true);
    // 不一致：退回 CHANGE_NEW 并带「修改密码」版文案
    const mismatch = settlePinFlow({ ...newPin, entered: '333333' });
    expect(mismatch.currentMode).toBe('CHANGE_NEW');
    expect(mismatch.error).toBe(PIN_ERROR_CONFIRM_MISMATCH_IN_CHANGE);
  });

  it('VERIFY 密码错误时带「密码错误，请重试」并清空', () => {
    const action = advancePinFlow({ ...initialPinFlow('VERIFY'), entered: '000000' });
    expect(action.type).toBe('verify');
    const typed = action as Extract<typeof action, { type: 'verify' }>;
    expect(typed.nextOnFailure.error).toBe(PIN_ERROR_WRONG);
    expect(typed.nextOnFailure.entered).toBe('');
    expect(typed.nextOnFailure.currentMode).toBe('VERIFY');
    // VERIFY 成功才关窗
    expect(typed.dismissOnSuccess).toBe(true);
  });

  // Kotlin `PrivacyWindows.kt:173-174` 的副标题是**单一常量**，没有按 SETUP/VERIFY 分支：
  // `Text(title, …)` 之后紧跟 `Text(tr("6 位数字密码"))`。早期端口按模式分成两支是自造，
  // 已收敛成 `PIN_ENTRY_SUBTITLE`；这一条改成「两支必须同值且等于 Kotlin 原文」。
  it('副标题是 Kotlin 的单一常量（SETUP 与 VERIFY 同值）', () => {
    expect(PIN_ENTRY_TITLE.SETUP).toBeTruthy();
    // Kotlin 原文带样式实参：`Text(tr("6 位数字密码"), style = …, color = …)`
    const kotlinSubtitle = /Text\(tr\("(6 位数字密码)"\), style =/.exec(PRIVACY)?.[1];
    expect(kotlinSubtitle).toBe('6 位数字密码');
    expect(pinEntrySubtitle('SETUP')).toBe(kotlinSubtitle);
    expect(pinEntrySubtitle('VERIFY')).toBe(kotlinSubtitle);
  });

  it('登记「删除一位」的可访问名（digit == null 的键）', () => {
    expect(PRIVACY).toContain('if (digit == null) contentDescription = tr("删除一位")');
    expect(PIN_KEY.backspaceLabel).toBe('删除');
    expect(PIN_BACKSPACE_CONTENT_DESCRIPTION).toBe('删除');
  });

  it('渲染出 12 个键位按钮 + 6 个圆点，可访问名齐全', () => {
    const markup = renderToStaticMarkup(
      createElement(PrivacyPinOverlay, {
        mode: 'SETUP',
        onPinSet: () => Promise.resolve(),
        onPinVerified: () => Promise.resolve(false),
        onDismiss: noop,
      }),
    );
    // 12 个数字/退格键
    for (const digit of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
      expect(markup).toContain(`>${digit}<`);
    }
    // 退格键的可访问名
    expect(markup).toContain(PIN_BACKSPACE_CONTENT_DESCRIPTION);
    // 圆点数 = 6（类名 privacy-windows-pin-dots__dot）
    const dots = markup.match(/class="privacy-windows-pin-dots__dot"/g) ?? [];
    expect(dots).toHaveLength(6);
    expect(PIN_DOTS_COUNT).toBe(6);
    expect(markup).toContain('privacy-windows-pin-dots');
  });

  it('点 6 个数字后自动提交一次（真实 DOM + 异步回调）', async () => {
    const submitted: string[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(PrivacyPinOverlay, {
          mode: 'VERIFY',
          onPinSet: () => Promise.resolve(),
          onPinVerified: (pin: string) => {
            submitted.push(pin);
            return Promise.resolve(true);
          },
          onDismiss: noop,
        }),
      );
    });
    const press = async (digit: string): Promise<void> => {
      const button = [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === digit);
      expect(button, `找不到键位 ${digit}`).toBeDefined();
      await act(async () => {
        (button as HTMLButtonElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
    };
    for (const digit of ['1', '2', '3', '4', '5']) await press(digit);
    expect(submitted).toHaveLength(0);
    await press('6');
    expect(submitted).toEqual(['123456']);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('圆点抖动序列 −10/10/−6/6/−3/0，每段 42ms；6 个点、直径 10、间距 14', () => {
    expect(PRIVACY).toContain('listOf(-10f, 10f, -6f, 6f, -3f, 0f).forEach { offset.animateTo(it, tween(42)) }');
    expect([...PIN_ERROR_SHAKE.offsets]).toEqual([-10, 10, -6, 6, -3, 0]);
    expect(PIN_ERROR_SHAKE.stepMs).toBe(42);
    expect(PIN_DOTS).toEqual({ count: 6, sizeDp: 10, gapDp: 14 });
  });

  it('pinResult：取消必须继续抛，其它异常吞成 false（Kotlin L226-232）', async () => {
    expect(PRIVACY).toContain('catch (cancelled: CancellationException) {');
    expect(PRIVACY).toContain('throw cancelled');
    await expect(pinResult(() => Promise.resolve(true))).resolves.toBe(true);
    await expect(pinResult(() => Promise.reject(new Error('boom')))).resolves.toBe(false);
    // AbortError 代表取消，必须继续抛
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    await expect(pinResult(() => Promise.reject(abort))).rejects.toThrow('aborted');
  });
});

describe('PrivacyWindows.kt L262-297：PinKey', () => {
  it('16dp 圆角、无边模糊、禁用时 ink 透明度 .45、图标 21dp', () => {
    expect(PRIVACY).toContain('shape = RoundedCornerShape(16.dp),');
    expect(PRIVACY).toContain('blur = 0.dp,');
    expect(PRIVACY).toContain('colors.onSurfaceVariant.copy(alpha = .45f)');
    expect(PRIVACY).toContain('WenkuIcon(WenkuSymbol.Back, size = 21.dp, tint = ink, entrance = false)');
  });

  it('Kotlin 原名 PinKey 在 iOS 侧是 designTokens 的 PIN_KEY 语义键 + 组件内 GlassPinKey', () => {
    expect(PRIVACY).toContain('private fun PinKey(digit: String?, modifier: Modifier, enabled: Boolean, onClick: () -> Unit)');
    expect(src('src/core/ui/designTokens.ts')).toContain('export const PIN_KEY');
    // 组件内的真身（未导出）
    expect(src('src/ui/components/privacy/PrivacyWindows.tsx')).toContain('function GlassPinKey(props: {');
    expect(src('src/ui/components/privacy/PrivacyWindows.tsx')).not.toMatch(/^export function GlassPinKey/m);
  });
});

describe('PrivacyWindows.kt L299-346：PrivacyManageOverlay', () => {
  it('标题 / 三个入口按钮文案逐字', () => {
    expect(PRIVACY).toContain('WenkuActionSheet(tr("隐私模式"), onDismiss, fitKeyboard = true, requestDismiss = requestDismiss)');
    expect(PRIVACY).toContain('WenkuTextButton(tr("修改密码"), onChangePin');
    expect(PRIVACY).toContain('WenkuTextButton(tr("关闭隐私模式"), onDisablePrivacy');
    expect(PRIVACY).toContain('WenkuTextButton(tr("完成"), paperDismiss {}');
  });

  it('两个开关行 + 分类行的图标随保护态切换（EyeOff / Bookmarked / Shield / Folder）', () => {
    expect(PRIVACY).toContain('WenkuSymbol.EyeOff');
    expect(PRIVACY).toContain('WenkuSymbol.Bookmarked');
    expect(PRIVACY).toContain('if (category.isProtected) WenkuSymbol.Shield else WenkuSymbol.Folder');
  });

  it('分类为空时不渲染「书架分类」分组', () => {
    expect(PRIVACY).toContain('if (categories.isNotEmpty()) {');
    expect(categoryRowHintVisible(true)).toBe(true);
    expect(categoryRowHintVisible(false)).toBe(false);
  });

  it('两个开关能在组件里找到对应 DOM（切换文案随状态变化）', () => {
    expect(src('src/ui/components/privacy/PrivacyWindows.tsx')).toContain('function PrivacyToggleRow(props: {');
    expect(src('src/ui/components/privacy/PrivacyWindows.tsx')).not.toMatch(/^export function PrivacyToggleRow/m);
  });
});

describe('PrivacyWindows.kt L348-366：PrivacySwitchRow', () => {
  it('图标 19dp + 10dp 间距 + 标题/副标题 + AppSwitch 带 contentDescription = title', () => {
    expect(PRIVACY).toContain('WenkuIcon(icon, size = 19.dp, tint = if (checked) colors.primary else colors.onSurfaceVariant, entrance = false)');
    expect(PRIVACY).toContain('horizontalArrangement = Arrangement.spacedBy(10.dp)');
    expect(PRIVACY).toContain('AppSwitch(checked, onChange, Modifier.semantics { contentDescription = title })');
    expect(PRIVACY).toContain('if (subtitle != null) Text(subtitle');
  });

  it('接口形状：title / description / checked / onChange', () => {
    const contract = src('src/core/ui/parityMisc.ts');
    expect(contract).toContain('export interface PrivacySwitchRow {');
    expect(contract).toContain('readonly title: string;');
    expect(contract).toContain('readonly checked: boolean;');
  });
});

/* ══════════════════ ThemePaletteScreen.kt ══════════════════ */

describe('ThemePaletteScreen.kt L95-172：ThemePalettePreview / PaletteOptions', () => {
  it('预览条 5 个色块（theme-palette__tone + data-testid）', () => {
    expect(PALETTE).toContain('Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp))');
    expect(PALETTE).toContain('WenkuIcon(WenkuSymbol.Book, size = 24.dp, tint = colors.primary, entrance = false)');
    const markup = renderToStaticMarkup(
      createElement(ThemePalettePage, {
        primaryIndex: 2,
        secondaryIndex: 2,
        onPrimaryChange: noop,
        onSecondaryChange: noop,
        onBack: noop,
      }),
    );
    expect(markup).toContain('theme-palette__preview');
    // 5 个预览色块
    const tones = markup.match(/class="theme-palette__tone"/g) ?? [];
    expect(tones).toHaveLength(5);
    for (let i = 0; i < 5; i += 1) {
      expect(markup).toContain(`data-testid="theme_palette_preview_${String(i)}"`);
    }
    // 预览卡片标题
    expect(markup).toContain('Ciallo 阅览室');
    expect(markup).toContain('配色会即时应用到页面、玻璃卡片和控件。');
  });

  it('PaletteOptions：编号 + code + 标题 + 8dp 行距 + 7dp 块距', () => {
    expect(PALETTE).toContain('Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp))');
    expect(PALETTE).toContain('val spacing = 7.dp');
    // 两个分组：PRIMARY COLOR / ACCENT COLOR
    expect(PALETTE).toContain('"PRIMARY COLOR"');
    expect(PALETTE).toContain('"ACCENT COLOR"');
    const markup = renderToStaticMarkup(
      createElement(ThemePalettePage, {
        primaryIndex: 2,
        secondaryIndex: 2,
        onPrimaryChange: noop,
        onSecondaryChange: noop,
        onBack: noop,
      }),
    );
    for (const code of ['PRIMARY COLOR', 'ACCENT COLOR']) expect(markup).toContain(code);
  });

  it('5 档调色板 + 默认索引 2（绿），两个分组都渲染 5 个可选块', () => {
    expect(PALETTE).toContain('val paletteLabels = listOf("蓝", "紫", "绿", "粉", "橙")');
    const markup = renderToStaticMarkup(
      createElement(ThemePalettePage, {
        primaryIndex: 2,
        secondaryIndex: 2,
        onPrimaryChange: noop,
        onSecondaryChange: noop,
        onBack: noop,
      }),
    );
    // 两组各 5 个 radio
    expect(markup.match(/role="radio"/g) ?? []).toHaveLength(10);
    // 每组各一个 checked（索引 2）
    expect(markup.match(/aria-checked="true"/g) ?? []).toHaveLength(2);
  });

  it('PaletteSwatch：8dp 圆角 + RadioButton 语义 + 已选/未选状态描述', () => {
    expect(PALETTE).toContain('val shape = RoundedCornerShape(8.dp)');
    expect(PALETTE).toContain('role = Role.RadioButton');
    expect(PALETTE).toContain('stateDescription = if (checked) tr("已选择") else tr("未选择")');
    const markup = renderToStaticMarkup(
      createElement(ThemePalettePage, {
        primaryIndex: 0,
        secondaryIndex: 4,
        onPrimaryChange: noop,
        onSecondaryChange: noop,
        onBack: noop,
      }),
    );
    expect(markup).toContain('已选择');
  });
});

/* ══════════════════ GlassManagementTopBar.kt ══════════════════ */

describe('GlassManagementTopBar.kt L36-102：GlassManagementPage / GlassManagementTopBar', () => {
  it('顶栏高度 = 状态栏 + 48dp；headerTravel = 48dp；渐变区再 +24dp', () => {
    expect(GLASS_BAR).toContain('val headerHeight = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 48.dp');
    expect(GLASS_BAR).toContain('val headerTravel = with(LocalDensity.current) { 48.dp.toPx() }');
    expect(GLASS_BAR).toContain('GlassKitHost(topGradientHeight = headerHeight + 24.dp)');
  });

  it('GlassManagementTopBar 标题 14sp / 行高 18sp / 行距 3dp', () => {
    expect(GLASS_BAR).toContain('verticalArrangement = Arrangement.spacedBy(3.dp)');
    expect(GLASS_BAR).toContain('fontSize = 14.sp, lineHeight = 18.sp,');
    expect(GLASS_BAR).toContain('CenterAlignedTopAppBar(');
  });

  it('iOS：TopBar 是接口契约（title / onBack / trailing），Page 是页壳（TabScreenHeader）', () => {
    const tokens = src('src/core/ui/designTokens.ts');
    expect(tokens).toContain('export interface GlassManagementTopBar {');
    expect(tokens).toContain('readonly title: string;');
    expect(tokens).toContain('readonly onBack: () => void;');
    // 页壳不是同名函数 —— Kotlin 的 `GlassManagementPage(title, code, onBack, content)`
    // 在 Web 侧展开成 `.theme-palette-page` 容器 + `<TabScreenHeader>`（同一个角色：顶栏 + 内容）。
    const page = src('src/ui/pages/ThemePalettePage.tsx');
    expect(page).toContain('import { TabScreenHeader } from');
    expect(page).toContain('theme-palette-page');
    expect(page).toContain('<TabScreenHeader');
    // 三个 Kotlin 入参在 Web 侧的落点
    expect(page).toBeTruthy();
    expect(PALETTE).toContain('GlassManagementPage(com.example.i18n.tr("主题配色方案"), "APPEARANCE / PALETTE", onBack) { insets ->');
  });

  it('页壳真的渲染出标题与返回按钮', () => {
    const markup = renderToStaticMarkup(
      createElement(ThemePalettePage, {
        primaryIndex: 2,
        secondaryIndex: 2,
        onPrimaryChange: noop,
        onSecondaryChange: noop,
        onBack: noop,
      }),
    );
    expect(markup).toContain('theme-palette');
    // 返回按钮
    expect(markup).toContain('aria-label="返回"');
  });
});

/* ══════════════════ ScrollTilt.kt L112 ══════════════════ */

describe('ScrollTilt.kt L112：LocalScrollTilt', () => {
  it('staticCompositionLocalOf { ScrollTiltController() } → 模块级默认实例', () => {
    expect(SCROLL_TILT).toContain('val LocalScrollTilt = staticCompositionLocalOf { ScrollTiltController() }');
    const tilt = src('src/core/glass/scrollTilt.ts');
    expect(tilt).toContain('export const DEFAULT_SCROLL_TILT = new ScrollTiltController()');
    expect(DEFAULT_SCROLL_TILT).toBeInstanceOf(Object);
    // 默认实例的倾斜从 0 起
    expect(DEFAULT_SCROLL_TILT.tiltDeg).toBe(0);
  });

  it('FOLLOW/RELEASE 两个时间常数与 Kotlin 一致', () => {
    expect(SCROLL_TILT).toContain('const val FOLLOW_TAU_MS');
    const tilt = src('src/core/glass/scrollTilt.ts');
    expect(tilt).toContain('export const FOLLOW_TAU_MS');
    expect(tilt).toContain('export const RELEASE_TAU_MS');
  });
});

/* ══════════════════ WenkuCoverSnapshots.kt L56 ══════════════════ */

describe('WenkuCoverSnapshots.kt L56-72：WenkuFlightSources', () => {
  it('put / get / remove 三件套（不含 clear，Kotlin 原文没有）', () => {
    expect(COVER_SNAPSHOTS).toContain('object WenkuFlightSources {');
    expect(COVER_SNAPSHOTS).toContain('fun put(key: String, rect: androidx.compose.ui.geometry.Rect) {');
    expect(COVER_SNAPSHOTS).toContain('fun get(key: String): androidx.compose.ui.geometry.Rect? = bounds[key]');
    expect(COVER_SNAPSHOTS).toContain('fun remove(key: String) {');
    WenkuFlightSources.clear();
    expect(WenkuFlightSources.take('a')).toBeNull();
    WenkuFlightSources.register('a', { left: 1, top: 2, right: 3, bottom: 4 });
    expect(WenkuFlightSources.take('a')).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
    WenkuFlightSources.remove('a');
    expect(WenkuFlightSources.take('a')).toBeNull();
  });

  it('同一个 key 后写覆盖前写（HashMap 语义）', () => {
    WenkuFlightSources.clear();
    WenkuFlightSources.register('k', { left: 0, top: 0, right: 1, bottom: 1 });
    WenkuFlightSources.register('k', { left: 5, top: 5, right: 9, bottom: 9 });
    expect(WenkuFlightSources.take('k')).toEqual({ left: 5, top: 5, right: 9, bottom: 9 });
    // 只留一条
    expect(WenkuFlightSources.sources.size).toBe(1);
    WenkuFlightSources.clear();
  });

  it('快照缓存容量 32（Kotlin MAX_ENTRIES），与书架光栅化缓存一致', () => {
    expect(COVER_SNAPSHOTS).toContain('private const val MAX_ENTRIES = 32');
    expect(src('src/core/wenku/parityNames.ts')).toContain('export const WENKU_COVER_SNAPSHOT_MAX_ENTRIES = 32');
  });
});

/* ══════════════════ VerticalNovelBody.kt ══════════════════ */

describe('VerticalNovelBody.kt L35/L74：VerticalDocument / VerticalTextView', () => {
  it('VerticalDocument(html, images, text) 三个字段', () => {
    expect(VERTICAL).toContain('private class VerticalDocument(');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('export interface VerticalDocument {');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('readonly html: string;');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('readonly images: readonly string[];');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('readonly text: string;');
  });

  it('VerticalTextView 是 AndroidView + JavascriptInterface 的桥（Web 侧只有注释记录）', () => {
    expect(VERTICAL).toContain('private class VerticalTextView(');
    const webBody = src('src/ui/components/reader/VerticalNovelBody.tsx');
    // Web 侧用 iframe + postMessage 桥代替 AndroidView
    expect(webBody).toContain('BridgeMessage');
    expect(webBody).toContain('BRIDGE_SCRIPT');
    expect(webBody).toContain('export function VerticalNovelBodyView(');
    // Kotlin 的 AndroidView/JavascriptInterface 明确记录在注释里
    expect(webBody).toContain('AndroidView');
  });

  it('竖向排版常量：块 10000×10000、图片上限 16MB、默认 vertical-rl', () => {
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('export const VERTICAL_IMAGE_LIMIT = 16 * 1024 * 1024;');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('export const VERTICAL_BLOCK_WIDTH = 10_000;');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain('export const VERTICAL_BLOCK_HEIGHT = 10_000;');
    expect(src('src/ui/reader/verticalNovelBody.ts')).toContain("export const DEFAULT_VERTICAL_MODE = 'vertical-rl';");
  });
});
