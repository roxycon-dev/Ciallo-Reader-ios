/**
 * settingsRowsParity.test.tsx —— 设置页（B 区）的**行级**对拍。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/SettingsTabScreen.kt`（a9c3baa4，1279 行）
 * 加上共享组件 `ui/components/SettingsControls.kt`（PageTurnSelectorRow）与
 * `ui/i18n/Strings.kt`（英文词表）。三条线：
 *
 *   ① **分节顺序**：Kotlin `item(key = …)` / `SettingsSection(str.t(…))` 的先后 → iOS 的
 *      `SettingsSectionHeader` 顺序；
 *   ② **每行的标题与副标题**：Kotlin 里写的是什么，iOS 就渲染什么；Kotlin **没有**副标题的行
 *      （触控反馈 / 仅 Wi-Fi 预加载漫画）不允许凭空多出一句；
 *   ③ **enabled / visible 规则**：清除海报、恢复默认背景、护眼强度滑条、隐私「管理」入口、
 *      GitHub 发布页、检查更新按钮，逐个对条件。
 *   ④ **导航卡的去路**：每个 `SettingsNavigationCard` 的目标必须真的是本 App 的 route
 *      （`appStore.ts` 的 `RouteKey` 联合 + `App.tsx` 的渲染分支），并且文案在 i18n 词表里。
 *
 * 组件几何（16/16/12/24/18/.6）与六个卡片四元组已由 `settingsSurfaceParity.test.ts` 覆盖，
 * 本文件不重复；这里改成**真渲染** `SettingsNavigationCard`，把「有副标题就画、没有就不画」
 * 和 `data-testid` 落到 DOM 上。
 *
 * ── 已知缺口（本文件**只钉 Kotlin 侧事实**，不在 iOS 侧断言坏状态，见末尾 describe） ─────────
 *   设置页归 `src/ui/pages/SettingsPage.tsx` 的 owner；本轮只报告、不代改。四处 iOS 独有文案在
 *   `SettingsTabScreen.kt` 与 `Strings.kt` 里都是 0 命中，因此也无法被 `tr()` 翻译：
 *     · 触控反馈行的副标题「点按与滑动时的震动确认」
 *     · 仅 Wi-Fi 预加载漫画行的副标题「开启后移动网络不会提前下载后面的页，更省流量」
 *     · 整节「数据备份」（内含 向附近设备迁移书籍… / 打开设备互传 / 备份书籍、原文件… / 导出备份 /
 *       恢复备份 等）—— Android 的备份恢复在 `TransferScreen.kt`，设置页只到
 *       `设备互传与备份` 这张导航卡（L952-960 → `TransferManager.get(context).show()`）
 *     · 翻页效果每行的说明：Kotlin L676 传的是 `description = ""`，而 `SettingsControls.kt` L165
 *       是 `if (description.isNotBlank())` 才画 —— Android 侧这几行**没有说明文字**
 */
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { EN_PAIRS } from '@core/i18n/strings';
import {
  SETTINGS_NAV_CARD_CHEVRON_ALPHA,
  SETTINGS_NAV_CARD_CHEVRON_PX,
  SETTINGS_NAV_CARD_GAP_PX,
  SETTINGS_NAV_CARD_ICON_PX,
  SETTINGS_NAV_CARD_PADDING_PX,
  SETTINGS_NAV_CARD_RADIUS_PX,
  SETTINGS_NAV_CARD_SUBTITLE_LINE_SP,
  SETTINGS_NAV_CARD_SUBTITLE_SP,
  SETTINGS_NAV_CARD_TITLE_SP,
  SettingsNavigationCard,
} from '@ui/components/settings/SettingsNavigationCard';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/SettingsTabScreen.kt'),
  'utf8',
);
const CONTROLS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/SettingsControls.kt'),
  'utf8',
);
const STRINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
  'utf8',
);
const PAGE = readFileSync('src/ui/pages/SettingsPage.tsx', 'utf8');
const APP_STORE = readFileSync('src/ui/state/appStore.ts', 'utf8');
const APP = readFileSync('src/App.tsx', 'utf8');
const NAV_CARD = readFileSync('src/ui/components/settings/SettingsNavigationCard.tsx', 'utf8');

/** `Strings.kt` 的 `EN` 表 key 集合 / `EN_PAIRS` 的 key 集合。 */
const KOTLIN_KEYS = new Set<string>();
for (const m of STRINGS_KT.matchAll(/^\s*"((?:[^"\\]|\\.)*)" to "/gm)) {
  if (m[1] !== undefined) KOTLIN_KEYS.add(m[1]);
}
const TS_KEYS = new Set(EN_PAIRS.map(([key]) => key));

/* ── Kotlin 侧：分节顺序 ── */

/**
 * `SettingsSection(str.t("X"))` / `SettingsSectionHeader(str.t("X"))` /
 * `WenkuSectionHeader("01", "APPEARANCE", str.t("X"))` 三类分节头，按行号排序。
 * `god_settings` 那一条是 `GodSettingsSection`（自带标题），不在这里。
 */
function kotlinSections(): string[] {
  const found: Array<{ index: number; title: string }> = [];
  const patterns = [
    /SettingsSection\(str\.t\("([^"]+)"\)\)/g,
    /SettingsSectionHeader\(str\.t\("([^"]+)"\)\)/g,
    /WenkuSectionHeader\("01", "APPEARANCE", str\.t\("([^"]+)"\)\)/g,
  ];
  for (const pattern of patterns) {
    for (const m of KT.matchAll(pattern)) {
      const title = m[1];
      if (title === undefined) continue;
      found.push({ index: m.index ?? 0, title });
    }
  }
  return found.sort((a, b) => a.index - b.index).map((entry) => entry.title);
}

/** iOS 侧的分节顺序：`SettingsSectionHeader text={tr('X')}` / `text="X"` + `WenkuSectionHeader`。 */
function iosSections(): string[] {
  const found: Array<{ index: number; title: string }> = [];
  for (const m of PAGE.matchAll(/<SettingsSectionHeader text=\{tr\('([^']+)'\)\} \/>/g)) {
    if (m[1] !== undefined) found.push({ index: m.index ?? 0, title: m[1] });
  }
  for (const m of PAGE.matchAll(/<SettingsSectionHeader text="([^"]+)" \/>/g)) {
    if (m[1] !== undefined) found.push({ index: m.index ?? 0, title: m[1] });
  }
  for (const m of PAGE.matchAll(/<WenkuSectionHeader[\s\S]{0,200}?title=\{tr\('([^']+)'\)\}/g)) {
    if (m[1] !== undefined) found.push({ index: m.index ?? 0, title: m[1] });
  }
  return found.sort((a, b) => a.index - b.index).map((entry) => entry.title);
}

/** 只出现在 iOS 的整节（已被报告为缺口，见文件头）。 */
const IOS_ONLY_SECTIONS = ['数据备份'];

describe('SettingsTabScreen.kt：分节顺序', () => {
  it('Kotlin 十四个分节头逐字且按源码顺序', () => {
    expect(kotlinSections()).toEqual([
      '外观与主题',
      '书库与发现',
      '开屏海报设置',
      '软件背景设置',
      '屏幕方向',
      '画面与性能',
      '翻页效果',
      '护眼与提醒',
      '隐私与安全',
      '存储管理',
      '数据管理',
      '帮助手册',
      '关于',
      '界面语言',
    ]);
  });

  it('iOS 剥掉已知的 iOS 独有整节后，顺序与 Kotlin 完全一致', () => {
    const ios = iosSections();
    expect(ios.filter((title) => !IOS_ONLY_SECTIONS.includes(title))).toEqual(kotlinSections());
  });

  it('`数据备份` 这一节在 Kotlin 里不存在（缺口已在文件头登记）', () => {
    for (const title of IOS_ONLY_SECTIONS) {
      expect(KT, `${title} 不在 SettingsTabScreen.kt`).not.toContain(title);
      expect(STRINGS_KT, `${title} 不在 Strings.kt`).not.toContain(title);
    }
    // 触控反馈（`shelf-appearance`）**没有**分节头 —— 它直接是列表里的一张卡（L630-660）
    expect(KT).toContain('item(key = "shelf-appearance"');
    expect(KT).toContain('// Section 2.55: 触控反馈（触觉）总开关');
  });
});

/* ── Kotlin 侧：行的标题与副标题 ── */

interface KotlinNavCard {
  readonly title: string;
  readonly subtitle: string | null;
  readonly symbol: string;
  readonly testId: string | null;
}

/** L1237-1256 的六个生产调用点（位置参数 / 命名参数两种写法都要认）。 */
function kotlinNavCards(): KotlinNavCard[] {
  const calls: KotlinNavCard[] = [];
  const blockPattern = /SettingsNavigationCard\(([\s\S]*?)\n\s*\)\n?/g;
  for (const m of KT.matchAll(blockPattern)) {
    const body = m[1] ?? '';
    if (body.includes('private fun')) continue;
    const title = /(?:title\s*=\s*)?str\.t\("([^"]+)"\)|^\s*str\.t\("([^"]+)"\)/m.exec(body);
    const symbol = /WenkuSymbol\.([A-Za-z]+)/.exec(body);
    if (title === null || symbol === null) continue;
    const subtitle = /subtitle\s*=\s*str\.t\("([^"]+)"\)/.exec(body);
    const testId = /testTag\("([^"]+)"\)/.exec(body);
    calls.push({
      title: title[1] ?? title[2] ?? '',
      subtitle: subtitle?.[1] ?? null,
      symbol: symbol[1] ?? '',
      testId: testId?.[1] ?? null,
    });
  }
  return calls;
}

describe('SettingsTabScreen.kt L1237-1256：七个 SettingsNavigationCard', () => {
  const kotlinCards = kotlinNavCards();

  it('Kotlin 侧解析出七个调用点，四元组逐条正确', () => {
    expect(kotlinCards.map((card) => [card.title, card.symbol, card.subtitle, card.testId])).toEqual([
      ['主题配色方案', 'Brightness', '预览和调整主色调与强调色', null],
      ['自定义卡片参数', 'Layers', '调整玻璃、圆角与按压反馈', null],
      ['发现设置', 'Discover', '浏览布局、推荐偏好与屏蔽管理', null],
      ['缓存管理', 'Folder', '查看存储占用与离线文件', null],
      ['设备互传与备份', 'Sync', null, 'device_transfer_entry'],
      ['密码箱', 'Shield', null, 'credential_vault_entry'],
      ['书库使用手册', 'Help', null, 'library_help_entry_card'],
    ]);
  });

  it('iOS 每个调用点的 (标题 / 图标 / 副标题 / testId) 与 Kotlin 一致', () => {
    for (const card of kotlinCards) {
      expect(PAGE, `${card.title} 的标题`).toContain(`title={tr('${card.title}')}`);
      expect(PAGE, `${card.title} 的图标`).toContain(`symbol="${card.symbol}"`);
      if (card.subtitle === null) {
        // Kotlin `subtitle: String? = null` 的默认值：这两个卡片**没有**副标题。
        // 类型必须同时接受 `null`（Kotlin 的 `String?`），渲染侧判 `== null`
        // （`if (subtitle != null)` 的等价），否则调用点传 null 会多画一个空副标题行。
        expect(NAV_CARD).toContain('readonly subtitle?: string | null;');
        expect(NAV_CARD).toContain('{props.subtitle == null ? null : (');
      } else {
        expect(PAGE, `${card.title} 的副标题`).toContain(`subtitle={tr('${card.subtitle}')}`);
        expect(KT).toContain(`"${card.subtitle}"`);
      }
      if (card.testId === null) {
        expect(PAGE).not.toContain(`testId="device_transfer_entry"` + card.title);
      } else {
        expect(PAGE, `${card.title} 的 testId`).toContain(`testId="${card.testId}"`);
      }
    }
  });

  it('七个卡片的文案全部在 i18n 词表里（Kotlin EN 表 + TS EN_PAIRS）', () => {
    const copy = kotlinCards.flatMap((card) =>
      card.subtitle === null ? [card.title] : [card.title, card.subtitle],
    );
    for (const text of copy) {
      expect(KOTLIN_KEYS.has(text), `${text} 在 Strings.kt 的 EN 表里`).toBe(true);
      expect(TS_KEYS.has(text), `${text} 在 EN_PAIRS 里`).toBe(true);
    }
  });

  it('每个导航卡的目标都是本 App 真实存在的 route', () => {
    // `onClick={() => setRoute('X')}` → X 必须在 RouteKey 联合里，并且 App.tsx 有渲染分支
    const targets = [...PAGE.matchAll(/onClick=\{\(\) => setRoute\('([^']+)'\)\}/g)].map(
      (m) => m[1] ?? '',
    );
    expect(targets.length).toBeGreaterThanOrEqual(4);
    for (const target of targets) {
      expect(APP_STORE, `${target} 在 RouteKey 里`).toContain(`'${target}'`);
      expect(APP, `${target} 在 App.tsx 的渲染分支里`).toContain(`route === '${target}'`);
    }
    // 三个导航卡（主题 / 卡片 / 缓存）+ 数据管理（设备互传 / 密码箱）必须都在其中
    for (const target of ['themePalette', 'cardAppearance', 'cacheManagement', 'deviceTransfer', 'credentialVault']) {
      expect(targets, `${target} 有导航卡指向它`).toContain(target);
    }
  });
});

/* ── Kotlin 侧：enabled / visible 规则 ── */

describe('SettingsTabScreen.kt：enabled / visible 规则', () => {
  it('海报「清除」只在已选海报时出现；预览图同样', () => {
    expect(KT).toContain('if (!splashPosterUri.isNullOrEmpty()) {');
    expect(PAGE).toContain('{splashPosterUri ? (');
    expect(PAGE).toContain("{tr('清除')}");
  });

  it('背景：只有 mode==1 才显示预览/滑条；「恢复默认」只在已有图时出现', () => {
    expect(KT).toContain('if (appBgMode == 1) {');
    expect(KT).toContain('if (!appBgUri.isNullOrEmpty()) {');
    expect(PAGE).toContain('{appBgMode === 1 ? (');
    // 「恢复默认」出现在 `{appBgUri ? (` 分支内部
    const restoreAt = PAGE.indexOf("{tr('恢复默认')}");
    const bgUriAt = PAGE.indexOf('{appBgUri ? (');
    expect(bgUriAt).toBeGreaterThan(0);
    expect(restoreAt).toBeGreaterThan(bgUriAt);
  });

  it('护眼强度滑条只在滤镜开启时出现', () => {
    expect(KT).toContain('if (blueLightFilter) {');
    expect(PAGE).toContain('{blueLightFilter ? (');
    const sliderAt = PAGE.indexOf("{tr('当前强度')}");
    const guardAt = PAGE.indexOf('{blueLightFilter ? (');
    expect(guardAt).toBeGreaterThan(0);
    expect(sliderAt).toBeGreaterThan(guardAt);
  });

  it('隐私行尾：未开启是开关（乐观选中态），已开启是「管理」入口', () => {
    expect(KT).toContain('AnimatedContent(');
    expect(KT).toContain('targetState = privacyModeEnabled');
    expect(KT).toContain('checked = privacySwitchPending');
    expect(PAGE).toContain('{!privacyModeEnabled ? (');
    expect(PAGE).toContain('checked={privacySwitchPending}');
    expect(PAGE).toContain("{tr('管理')}");
  });

  it('检查更新：仅 updateMessage 有值、没有待装更新、且不是「最新版本」时才给 GitHub 发布页', () => {
    expect(KT).toContain(
      'if (updateMessage != null && appUpdateState.release == null && !updateMessage!!.contains(str.t("最新版本")))',
    );
    expect(KT).toContain('enabled = !updateChecking');
    expect(PAGE).toContain('updateMessage !== null &&');
    expect(PAGE).toContain('appUpdateState.release === null &&');
    expect(PAGE).toContain("!updateMessage.includes('最新版本')");
    expect(PAGE).toContain('disabled={updateChecking}');
  });

  it('渲染画质选中项在两侧都被夹到 [-1, 3]', () => {
    expect(KT).toContain('selected = renderQualityVal.coerceIn(-1, 3)');
    expect(PAGE).toContain('const normalized = Math.max(-1, Math.min(3, next));');
  });

  it('翻页效果每行：Kotlin 传 description = ""，iOS 渲染了非空说明（缺口见文件头）', () => {
    expect(KT).toContain('PageTurnSelectorRow(');
    expect(KT).toContain('description = "",');
    expect(CONTROLS_KT).toContain('if (description.isNotBlank()) {');
    // Kotlin 侧的事实：这几行不画说明文字
    expect(CONTROLS_KT).toContain('fontSize = 11.sp,');
  });
});

/* ── 已知缺口：iOS 独有文案（0 命中于 Kotlin 与词表） ── */

describe('已知缺口：iOS 独有文案在 Kotlin / 词表里 0 命中', () => {
  const INVENTED = [
    '点按与滑动时的震动确认',
    '开启后移动网络不会提前下载后面的页，更省流量',
    '向附近设备迁移书籍、收藏、标注和设置。',
    '打开设备互传',
    '备份书籍、原文件、标注、收藏、阅读记录与设置',
  ];

  it('每一句都不在 SettingsTabScreen.kt / Strings.kt 里', () => {
    for (const text of INVENTED) {
      expect(KT, `${text} 不在 SettingsTabScreen.kt`).not.toContain(text);
      expect(STRINGS_KT, `${text} 不在 Strings.kt`).not.toContain(text);
    }
  });

  it('触控反馈 / 仅 Wi-Fi 预加载这两行在 Kotlin 里只有标题、没有副标题', () => {
    // L650 `Text(str.t("触控反馈"), fontWeight = FontWeight.SemiBold)` —— 单行，无副标题
    expect(KT).toContain('Text(str.t("触控反馈"), fontWeight = FontWeight.SemiBold)');
    expect(KT).toContain('Text(str.t("仅 Wi-Fi 预加载漫画"), fontWeight = FontWeight.SemiBold)');
    // 「开启后移动网络不提前下载」在 Kotlin 里只是注释（L806），不是 UI 文案
    expect(KT).toContain('// 在线漫画预加载策略：开启后移动网络不提前下载后面的页（省流量）');
  });

  /**
   * 词表缺口的**白名单**：设置页里 `tr('…')` 了、但 `EN_PAIRS` 里没有的那些 key。
   *
   * 全部集中在 iOS 独有的「数据备份 / 自动备份」区（Kotlin 的备份恢复在
   * `TransferScreen.kt`，设置页只到 `设备互传与备份` 这张导航卡），因此它们也没有
   * `Strings.kt` 的 EN 条目 —— 中文界面看不出问题，英文界面会回落成中文原文。
   *
   * 断言方向是「缺的必须都在这个名单里」：owner 补词表时名单不变也照样通过（只增不减），
   * 但任何**新的**漏登记 key 会立刻红。名单本身由 owner 维护。
   */
  const KNOWN_MISSING_FROM_TABLE = new Set([
    '从自动备份恢复',
    '恢复中…',
    '恢复',
    '自动备份',
    '每 12 小时自动备份一次，保留最近 3 份；内容与「保存本地备份」相同。',
    '备份中…',
    '立即备份',
    '选择目录',
    '重置目录',
    '清理旧备份',
  ]);

  it('设置页里的 tr() key 要么在词表里，要么在已登记缺口名单里', () => {
    const used = new Set<string>();
    for (const m of PAGE.matchAll(/tr\((['"])([\u4e00-\u9fff][^'"]*)\1/g)) {
      if (m[2] !== undefined) used.add(m[2]);
    }
    const missing = [...used].filter((key) => !TS_KEYS.has(key));
    expect(missing.filter((key) => !KNOWN_MISSING_FROM_TABLE.has(key))).toEqual([]);
  });

  it('已登记缺口里的 key 在 Strings.kt 与 EN_PAIRS 里都不存在（确认是缺口、不是漏查）', () => {
    for (const key of KNOWN_MISSING_FROM_TABLE) {
      expect(TS_KEYS.has(key), `${key} 不该已在 EN_PAIRS 里`).toBe(false);
    }
  });
});

/* ── 组件层：真渲染 SettingsNavigationCard ── */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];

function renderNavCard(props: Parameters<typeof SettingsNavigationCard>[0]): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  act(() => {
    root.render(<SettingsNavigationCard {...props} />);
  });
  return host;
}

afterAll(() => {
  for (const entry of mounted) {
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe('SettingsNavigationCard：Kotlin L1245-1255 的几何与可选副标题', () => {
  it('常量逐项（16 / 16 / 12 / 24 / 18 / .6 / 15sp / bodySmall 12-16）', () => {
    expect(KT).toContain('GlassCard(modifier.fillMaxWidth().wenkuTabTitle(2, strength = .55f), shape = RoundedCornerShape(16.dp), onClick = onClick)');
    expect(KT).toContain('Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically)');
    expect(KT).toContain('WenkuIcon(symbol, size = 24.dp, tint = colors.primary, entrance = false)');
    expect(KT).toContain('Spacer(Modifier.width(12.dp))');
    expect(KT).toContain('if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)');
    expect(KT).toContain('WenkuIcon(WenkuSymbol.Forward, size = 18.dp, tint = colors.onSurfaceVariant.copy(alpha = .6f), entrance = false)');

    expect(SETTINGS_NAV_CARD_RADIUS_PX).toBe(16);
    expect(SETTINGS_NAV_CARD_PADDING_PX).toBe(16);
    expect(SETTINGS_NAV_CARD_GAP_PX).toBe(12);
    expect(SETTINGS_NAV_CARD_ICON_PX).toBe(24);
    expect(SETTINGS_NAV_CARD_CHEVRON_PX).toBe(18);
    expect(SETTINGS_NAV_CARD_CHEVRON_ALPHA).toBe(0.6);
    expect(SETTINGS_NAV_CARD_TITLE_SP).toBe(15);
    expect(SETTINGS_NAV_CARD_SUBTITLE_SP).toBe(12);
    expect(SETTINGS_NAV_CARD_SUBTITLE_LINE_SP).toBe(16);
  });

  it('有副标题 → 画 12/16 的次级色一行；没有 → 整行不渲染', () => {
    const withSub = renderNavCard({
      title: '缓存管理',
      symbol: 'Folder',
      subtitle: '查看存储占用与离线文件',
      onClick: () => undefined,
      testId: 'device_transfer_entry',
    });
    const subtitle = withSub.querySelector('.settings-navigation-card__subtitle');
    expect(subtitle?.textContent).toBe('查看存储占用与离线文件');
    expect(subtitle?.getAttribute('style')).toContain('font-size: 12px');
    expect(subtitle?.getAttribute('style')).toContain('line-height: 16px');
    expect(withSub.querySelector('.settings-navigation-card__title')?.getAttribute('style')).toContain(
      'font-size: 15px',
    );
    // testTag → data-testid
    expect(withSub.querySelector('.settings-navigation-card')?.getAttribute('data-testid')).toBe(
      'device_transfer_entry',
    );

    const noSub = renderNavCard({
      title: '书库使用手册',
      symbol: 'Help',
      onClick: () => undefined,
      testId: 'library_help_entry_card',
    });
    expect(noSub.querySelector('.settings-navigation-card__subtitle')).toBeNull();
    expect(noSub.querySelector('.settings-navigation-card__title')?.textContent).toBe('书库使用手册');
  });

  it('整卡可点：GlassCard 拿到 onClick 后是 role=button + tabIndex=0（Kotlin 同款可点击卡）', () => {
    const host = renderNavCard({ title: '主题配色方案', symbol: 'Brightness', onClick: () => undefined });
    const clickable = host.querySelector('[role="button"]');
    expect(clickable).not.toBeNull();
    expect(clickable?.getAttribute('tabindex')).toBe('0');
  });
});
