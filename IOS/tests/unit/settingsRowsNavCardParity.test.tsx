/**
 * settingsRowsNavCardParity.test.tsx —— `SettingsNavigationCard` 的**行级契约**对拍。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/SettingsTabScreen.kt`
 * （a9c3baa4，1279 行）里的 L1236-1256 定义 + 六处生产调用；配色取
 * `ui/theme/Theme.kt` L36-42 / L62 / L79 / L99 / L126。
 *
 * 与 `settingsSurfaceParity.test.ts` / `settingsRowsParity.test.tsx` 的分工
 * ──────────────────────────────────────────────────────────────────────
 *   · 那两个文件用 `toContain` 逐条查「Kotlin 有这句话 + iOS 有这句话」，**不校验归属**
 *     —— 同一个 `symbol="Folder"` 写在哪张卡里都能过；也不校验**分节归属**与**卡片顺序**。
 *   · 本文件把两侧都**解析成结构**（Kotlin 调用块 ↔ iOS JSX 块），逐位比较：
 *     顺序 / 分节 / 标题 / 副标题 / 图标 / testId / 点击去路。任何一处「张冠李戴」都会红。
 *   · 另外钉住本轮修掉的两处真实偏差：
 *     ① 主色图标必须跟 `colorPrimaryIndex` 走（Kotlin `colors.primary`），
 *        不能读 `--color-primary`（该变量全仓无写入点，恒为 #059669）；
 *     ② `subtitle: String? = null` → 渲染侧判 `== null`（空串仍要画）。
 *
 * 已知偏差（**只登记、不在本文件断言坏状态**；改它要越界）
 * ────────────────────────────────────────────────────────
 *   L1251 的 `bodySmall`：`Type.kt` L109-115 覆盖成 13sp/19sp，`SettingsNavigationCard.tsx`
 *   仍出 12/16。修它要同步改 `settingsRowsParity.test.tsx` L415-417 与
 *   `wenkuGlassControls.test.tsx` L360-361 的期望值，后者不在本任务写集合内。
 *   `testTag` 落在包装层而非 GlassCard 本体（`GlassCard` 无 `testId` 入参）。
 */
import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { EN_PAIRS } from '@core/i18n/strings';
import { typography } from '@core/ui-theme';
import {
  SETTINGS_NAV_CARD_CHEVRON_PX,
  SETTINGS_NAV_CARD_GAP_PX,
  SETTINGS_NAV_CARD_ICON_PX,
  SETTINGS_NAV_CARD_PADDING_PX,
  SETTINGS_NAV_CARD_RADIUS_PX,
  SETTINGS_NAV_CARD_SUBTITLE_LINE_SP,
  SETTINGS_NAV_CARD_SUBTITLE_SP,
  SettingsNavigationCard,
  settingsNavCardPrimaryTint,
} from '@ui/components/settings/SettingsNavigationCard';
import { useAppStore } from '@ui/state/appStore';
import { COLORS } from '@ui/theme/tokens';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8');
}

const SETTINGS_KT = kt('ui/SettingsTabScreen.kt');
const THEME_KT = kt('ui/theme/Theme.kt');
const TYPE_KT = kt('ui/theme/Type.kt');
const PAGE = readFileSync('src/ui/pages/SettingsPage.tsx', 'utf8');
const NAV_CARD = readFileSync('src/ui/components/settings/SettingsNavigationCard.tsx', 'utf8');
const APP_STORE = readFileSync('src/ui/state/appStore.ts', 'utf8');
const APP = readFileSync('src/App.tsx', 'utf8');

const TS_KEYS = new Set(EN_PAIRS.map(([key]) => key));

/**
 * 去掉注释后的源码 —— 只看**代码**，避免撞到本文件（与组件）里引用的 Kotlin 原文。
 *
 * 逐行状态机而不是 `\/\*[\s\S]*?\*\/`：文件里有字符串/JSX 注释嵌套的 `/*`，
 * 非贪婪匹配会吞掉正文，让「代码里没有 X」这类断言假绿
 * （同一做法见 `settingsSurfaceParity.test.ts` L41-69）。
 */
function withoutComments(source: string): string {
  const out: string[] = [];
  let inBlock = false;
  for (const line of source.split('\n')) {
    if (inBlock) {
      const close = line.indexOf('*/');
      if (close < 0) continue;
      inBlock = false;
      out.push(line.slice(close + 2));
      continue;
    }
    const open = line.indexOf('/*');
    if (open >= 0) {
      const close = line.indexOf('*/', open + 2);
      if (close < 0) {
        inBlock = true;
        out.push(line.slice(0, open));
      } else {
        out.push(`${line.slice(0, open)}${line.slice(close + 2)}`);
      }
      continue;
    }
    const lineComment = line.indexOf('//');
    const isUrl = lineComment > 0 && line[lineComment - 1] === ':';
    out.push(isUrl || lineComment < 0 ? line : line.slice(0, lineComment));
  }
  return out.join('\n');
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① Kotlin 侧：把六处调用解析成结构（顺序、分节、四元组、去路）
   ══════════════════════════════════════════════════════════════════════════════ */

interface KotlinNavCard {
  /** `item(key = "…")` 的 key，决定这张卡在哪一节、点击做什么。 */
  readonly itemKey: string;
  /** 最近一个 `SettingsSection(str.t(…))` / `WenkuSectionHeader(…, str.t(…))` 的标题。 */
  readonly section: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly symbol: string;
  readonly testId: string | null;
  readonly onClick: string;
}

/** 从 `open` 处的 `(` 起做括号配平，返回配平 `)` 的下标。 */
function closingParen(src: string, open: number): number {
  let depth = 0;
  for (let index = open; index < src.length; index += 1) {
    const char = src[index];
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

const KOTLIN_MARKER = 'SettingsNavigationCard(';

function kotlinNavCards(): KotlinNavCard[] {
  const cards: KotlinNavCard[] = [];
  for (let from = 0; ; ) {
    const at = SETTINGS_KT.indexOf(KOTLIN_MARKER, from);
    if (at < 0) break;
    const lineStart = SETTINGS_KT.lastIndexOf('\n', at) + 1;
    // 声明本身（`private fun SettingsNavigationCard(`）不是调用点
    const isDeclaration = /private\s+fun\s+$/.test(SETTINGS_KT.slice(lineStart, at));
    const open = at + KOTLIN_MARKER.length - 1;
    const close = closingParen(SETTINGS_KT, open);
    from = close < 0 ? at + KOTLIN_MARKER.length : close + 1;
    if (isDeclaration || close < 0) continue;

    const body = SETTINGS_KT.slice(open + 1, close);
    const title = /str\.t\("([^"]+)"\)/.exec(body)?.[1];
    const symbol = /WenkuSymbol\.([A-Za-z]+)/.exec(body)?.[1];
    if (title === undefined || symbol === undefined) continue;

    const itemKey = [...SETTINGS_KT.slice(0, at).matchAll(/item\(key\s*=\s*"([^"]+)"\)/g)].at(-1)?.[1];
    const section = [
      ...SETTINGS_KT.slice(0, at).matchAll(
        /(?:SettingsSection\(str\.t\("([^"]+)"\)\)|WenkuSectionHeader\("01", "APPEARANCE", str\.t\("([^"]+)"\)\))/g,
      ),
    ].at(-1);
    cards.push({
      itemKey: itemKey ?? '',
      section: section?.[1] ?? section?.[2] ?? '',
      title,
      subtitle: /subtitle\s*=\s*str\.t\("([^"]+)"\)/.exec(body)?.[1] ?? null,
      symbol,
      testId: /testTag\("([^"]+)"\)/.exec(body)?.[1] ?? null,
      onClick: (/onClick\s*=\s*([\s\S]+?)\s*,?\s*$/.exec(body)?.[1] ?? '').replace(/\s+/g, ' '),
    });
  }
  return cards;
}

/* ══════════════════════════════════════════════════════════════════════════════
   ② iOS 侧：把 `<SettingsNavigationCard … />` 解析成同构结构
   ══════════════════════════════════════════════════════════════════════════════ */

interface IosNavCard {
  readonly section: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly symbol: string;
  readonly testId: string | null;
  readonly onClick: string;
}

const IOS_MARKER = '<SettingsNavigationCard';

/**
 * `onClick={…}` 的函数体 → 「打开的是什么」。
 *
 * 两侧的包装层不同（`() => X`、`() => { X; }`），比对的是同一个 X，
 * 所以箭头、花括号、句尾分号都归一掉。**保留** `setRoute('…')` 的参数，
 * 这样「把缓存管理指到设备互传」这种张冠李戴仍然会红。
 */
function navIntent(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\(\)\s*=>\s*/, '')
    .replace(/^\{/, '')
    .replace(/\}$/, '')
    .trim()
    .replace(/;$/, '');
}

function iosNavCards(): IosNavCard[] {
  const cards: IosNavCard[] = [];
  for (let from = 0; ; ) {
    const at = PAGE.indexOf(IOS_MARKER, from);
    if (at < 0) break;
    const end = PAGE.indexOf('/>', at);
    if (end < 0) break;
    from = end + 2;
    const body = PAGE.slice(at, end);
    const title = /title=\{tr\('([^']+)'\)\}/.exec(body)?.[1];
    const symbol = /symbol="([A-Za-z]+)"/.exec(body)?.[1];
    if (title === undefined || symbol === undefined) continue;

    const heading = [
      ...PAGE.slice(0, at).matchAll(
        /<SettingsSectionHeader\s+text=(?:\{tr\('([^']+)'\)\}|"([^"]+)")\s*\/>|<WenkuSectionHeader[\s\S]{0,240}?title=\{tr\('([^']+)'\)\}/g,
      ),
    ].at(-1);
    cards.push({
      section: heading?.[1] ?? heading?.[2] ?? heading?.[3] ?? '',
      title,
      subtitle: /subtitle=\{tr\('([^']+)'\)\}/.exec(body)?.[1] ?? null,
      symbol,
      testId: /testId="([^"]+)"/.exec(body)?.[1] ?? null,
      // 去掉 `() => ` / `{ … }` 包装：两侧比的都是「打开的是哪一个东西」
      onClick: navIntent(/onClick=\{([\s\S]+)\}/.exec(body)?.[1] ?? ''),
    });
  }
  return cards;
}

const KOTLIN_CARDS = kotlinNavCards();
const IOS_CARDS = iosNavCards();

/**
 * Kotlin `item(key = …)` → iOS 里这张卡必须落到的去路。
 *
 * 去路本身两侧形态不同（Android 有三处是 `?.let { open -> … }` 的**回调**、两处是
 * 本地 `mutableStateOf` 悬浮层、一处是 `TransferManager.show()`），所以比对的是
 * 「打开的是同一个东西」，而不是同一种写法：
 *   · theme_palette / card_appearance / 存储管理 / user_backup → iOS 的独立 route
 *   · discover_settings / 帮助手册 → iOS 的悬浮层（Kotlin 也是 `if (…) Overlay()`）
 */
const TARGETS: Readonly<Record<string, (onClick: string) => boolean>> = {
  主题配色方案: (onClick) => onClick === "setRoute('themePalette')",
  自定义卡片参数: (onClick) => onClick === "setRoute('cardAppearance')",
  发现设置: (onClick) => onClick === 'openDiscoverSettings',
  缓存管理: (onClick) => onClick === "setRoute('cacheManagement')",
  设备互传与备份: (onClick) => onClick === "setRoute('deviceTransfer')",
  密码箱: (onClick) => onClick === "setRoute('credentialVault')",
  书库使用手册: (onClick) => onClick === 'setShowHelpBottomSheet(true)',
};

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 契约
   ══════════════════════════════════════════════════════════════════════════════ */

describe('SettingsNavigationCard：八处文本出现 = 1 处声明 + 7 处调用', () => {
  it('参考实现里 `SettingsNavigationCard(` 出现 8 次，其中 1 次是 `private fun`', () => {
    const occurrences = SETTINGS_KT.split(KOTLIN_MARKER).length - 1;
    expect(occurrences).toBe(8);
    expect(SETTINGS_KT).toContain('private fun SettingsNavigationCard(');
    // 「八个调用点」的说法把声明也算进去了：生产调用只有七个。
    expect(KOTLIN_CARDS).toHaveLength(7);
    expect(IOS_CARDS).toHaveLength(7);
  });

  it('L1237-1243 的形参表与 `subtitle: String? = null` 的默认值', () => {
    const body = SETTINGS_KT.slice(
      SETTINGS_KT.indexOf('private fun SettingsNavigationCard('),
      SETTINGS_KT.indexOf('\n) {', SETTINGS_KT.indexOf('private fun SettingsNavigationCard(')),
    );
    for (const param of ['title: String', 'symbol: WenkuSymbol', 'modifier: Modifier = Modifier']) {
      expect(body).toContain(param);
    }
    expect(body).toContain('subtitle: String? = null');
    expect(body).toContain('onClick: () -> Unit');
  });
});

describe('SettingsTabScreen.kt：六张卡的顺序 / 分节 / 四元组 / 去路', () => {
  it('Kotlin 侧解析出的六条（顺序、分节、标题、图标、副标题、testId）', () => {
    expect(
      KOTLIN_CARDS.map((card) => [
        card.itemKey,
        card.section,
        card.title,
        card.symbol,
        card.subtitle,
        card.testId,
      ]),
    ).toEqual([
      ['theme_palette', '外观与主题', '主题配色方案', 'Brightness', '预览和调整主色调与强调色', null],
      ['card_appearance', '外观与主题', '自定义卡片参数', 'Layers', '调整玻璃、圆角与按压反馈', null],
      ['discover_settings', '书库与发现', '发现设置', 'Discover', '浏览布局、推荐偏好与屏蔽管理', null],
      ['settings-存储管理', '存储管理', '缓存管理', 'Folder', '查看存储占用与离线文件', null],
      ['user_backup', '数据管理', '设备互传与备份', 'Sync', null, 'device_transfer_entry'],
      ['user_backup', '数据管理', '密码箱', 'Shield', null, 'credential_vault_entry'],
      ['settings-帮助手册', '帮助手册', '书库使用手册', 'Help', null, 'library_help_entry_card'],
    ]);
  });

  it('iOS 侧同样七条，且**逐位**等于 Kotlin（顺序 / 分节 / 标题 / 图标 / 副标题 / testId）', () => {
    expect(
      IOS_CARDS.map((card) => [card.section, card.title, card.symbol, card.subtitle, card.testId]),
    ).toEqual(
      KOTLIN_CARDS.map((card) => [
        card.section,
        card.title,
        card.symbol,
        card.subtitle,
        card.testId,
      ]),
    );
  });

  it('每张卡的去路与 Kotlin 打开的是同一个东西', () => {
    expect(IOS_CARDS.map((card) => card.title)).toEqual(KOTLIN_CARDS.map((card) => card.title));
    KOTLIN_CARDS.forEach((out, index) => {
      const matches = TARGETS[out.title];
      expect(matches, `${out.title} 没有登记去路`).toBeTypeOf('function');
      const actual = IOS_CARDS[index]?.onClick ?? '';
      expect(matches?.(actual), `${out.title} → ${actual}`).toBe(true);
    });
  });

  it('Kotlin 侧的去路写法（回调 / 悬浮层 / TransferManager）逐条可查', () => {
    const byTitle = new Map(KOTLIN_CARDS.map((card) => [card.title, card.onClick]));
    expect(byTitle.get('主题配色方案')).toBe('open');
    expect(byTitle.get('自定义卡片参数')).toBe('open');
    expect(byTitle.get('发现设置')).toBe('{ showDiscoverSettings = true }');
    expect(byTitle.get('缓存管理')).toBe('open');
    expect(byTitle.get('设备互传与备份')).toBe(
      '{ com.example.transfer.TransferManager.get(context).show() }',
    );
    expect(byTitle.get('密码箱')).toBe('{ onOpenCredentialVault?.invoke() }');
    expect(byTitle.get('书库使用手册')).toBe('{ showHelpBottomSheet = true }');
    // 三个 `?.let { open -> … }` 的守卫：没有回调就没有这张卡（iOS 侧由页面恒定提供）
    for (const guard of [
      'onOpenThemePalette?.let { open ->',
      'onOpenCardTweaks?.let { open ->',
      'onOpenCacheManager?.let { open ->',
      'if (onOpenThemePalette != null || onOpenCardTweaks != null) {',
      'onOpenCredentialVault?.invoke()',
    ]) {
      expect(SETTINGS_KT).toContain(guard);
    }
  });

  it('route 型去路都真实存在（RouteKey 联合 + App.tsx 渲染分支）', () => {
    for (const route of ['themePalette', 'cardAppearance', 'cacheManagement', 'deviceTransfer', 'credentialVault']) {
      expect(APP_STORE, `${route} 在 RouteKey 里`).toContain(`'${route}'`);
      expect(APP, `${route} 在 App.tsx 的渲染分支里`).toContain(`route === '${route}'`);
    }
    // 两个悬浮层型去路：iOS 侧真的有对应的渲染节点
    expect(PAGE).toContain('{discoverSettingsStore !== null ? (');
    expect(PAGE).toContain('<DiscoverSettings');
    expect(PAGE).toContain('{showHelpBottomSheet ? (');
  });

  it('七张卡的文案只在词表里（组件自身 0 个中文字面量）', () => {
    for (const card of KOTLIN_CARDS) {
      for (const text of card.subtitle === null ? [card.title] : [card.title, card.subtitle]) {
        expect(TS_KEYS.has(text), `${text} 在 EN_PAIRS 里`).toBe(true);
        expect(SETTINGS_KT, `${text} 在 SettingsTabScreen.kt`).toContain(`"${text}"`);
      }
    }
    // 「拷贝只走 props」：剥掉注释后，组件的**代码**里不该有任何中日韩字符
    // （注释里当然有 —— 那是 Kotlin 原文引用与差异说明）。
    expect(withoutComments(NAV_CARD)).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

describe('L1247 `tint = colors.primary`：跟 colorPrimaryIndex 走，不是常量', () => {
  it('Kotlin：`Theme.kt` 用 BasePrimaryColors[colorPrimaryIndex] 派生 primary', () => {
    expect(THEME_KT).toContain(
      'val targetPrimary = BasePrimaryColors.getOrElse(colorPrimaryIndex) { BasePrimaryColors[2] }',
    );
    // 亮 / 暗两套 scheme 与最终 copy 都把它给 primary
    expect(THEME_KT.match(/primary = primaryColor,/g)?.length).toBe(3);
    const palette = [...THEME_KT.matchAll(/Color\(0xFF([0-9A-Fa-f]{6})\)[,)]?/g)]
      .slice(0, 5)
      .map((match) => `#${match[1] ?? ''}`.toUpperCase());
    expect(palette).toEqual(['#2563EB', '#7C3AED', '#059669', '#DB2777', '#EA580C']);
  });

  it('TS 的 `COLORS.primaryPalette` 就是那五个值、同一顺序', () => {
    expect(COLORS.primaryPalette).toEqual(['#2563EB', '#7C3AED', '#059669', '#DB2777', '#EA580C']);
    expect(COLORS.defaultPrimaryIndex).toBe(2);
  });

  it('越界索引回落索引 2（`getOrElse(...) { BasePrimaryColors[2] }`）', () => {
    expect(settingsNavCardPrimaryTint(0)).toBe('#2563EB');
    expect(settingsNavCardPrimaryTint(2)).toBe('#059669');
    expect(settingsNavCardPrimaryTint(4)).toBe('#EA580C');
    expect(settingsNavCardPrimaryTint(-1)).toBe('#059669');
    expect(settingsNavCardPrimaryTint(99)).toBe('#059669');
  });

  it('组件不再把 `var(--color-primary)` 当图标色（该变量全仓无写入点）', () => {
    // 证据：`styles/library.css` 里既有的登记说明
    const libraryCss = readFileSync('src/styles/library.css', 'utf8');
    expect(libraryCss).toContain('`--color-primary` 全仓没有任何写入点');
    // 组件读 store，与 `GlassCard.tsx` 同一条链路
    expect(NAV_CARD).toContain('useAppStore((state) => state.primaryIndex)');
    expect(NAV_CARD).toContain('COLORS.primaryPalette[primaryIndex]');
    expect(NAV_CARD).not.toContain('tint="var(--color-primary)"');
    expect(NAV_CARD).toContain('tint={primaryTint}');
  });

  it('真渲染：primaryIndex=1 时图标描边色是调色板第 2 色', async () => {
    act(() => {
      useAppStore.setState({ primaryIndex: 1 });
    });
    const host = await renderNavCard({ title: '主题配色方案', symbol: 'Brightness', onClick: noop });
    const icon = host.querySelector('.settings-navigation-card__row .wenku-icon');
    // jsdom 把 `#7C3AED` 规范化成 `rgb(124, 58, 237)`，比的是同一个颜色
    expect(icon?.getAttribute('style')).toContain('color: rgb(124, 58, 237)');
    // 箭头仍走 onSurfaceVariant.copy(alpha = .6f)（L1253）
    expect(NAV_CARD).toContain('var(--color-medium-gray)');
    expect(NAV_CARD).toContain('SETTINGS_NAV_CARD_CHEVRON_ALPHA * 100');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 渲染层：L1245-1255 的几何与 `subtitle != null`
   ══════════════════════════════════════════════════════════════════════════════ */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function noop(): void {
  return undefined;
}

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];

async function renderNavCard(
  props: Parameters<typeof SettingsNavigationCard>[0],
): Promise<HTMLDivElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  // 用 async `act` 让 `GlassCard` 在挂载期排队的更新（MAX 档的尺寸测量）
  // 在同一段 act 里落定，否则它们会在 act 之后 setState 并打 act 警告。
  await act(async () => {
    root.render(<SettingsNavigationCard {...props} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return host;
}

afterEach(() => {
  // 每条用例结束就卸载：`primaryIndex` 是全局 store，留着挂载的卡片会在
  // `setState` 时收到未包 `act()` 的重渲染（`OpticalGlassCard` 的 act 警告来源）。
  for (const entry of mounted.splice(0)) {
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  act(() => {
    useAppStore.setState({ primaryIndex: COLORS.defaultPrimaryIndex });
  });
});

afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe('SettingsNavigationCard：几何 16/16/12/24/18（L1245-1253）', () => {
  it('常量与组件用法', () => {
    expect([SETTINGS_NAV_CARD_RADIUS_PX, SETTINGS_NAV_CARD_PADDING_PX, SETTINGS_NAV_CARD_GAP_PX]).toEqual([
      16, 16, 12,
    ]);
    expect([SETTINGS_NAV_CARD_ICON_PX, SETTINGS_NAV_CARD_CHEVRON_PX]).toEqual([24, 18]);
    expect(NAV_CARD).toContain('radius={SETTINGS_NAV_CARD_RADIUS_PX}');
    expect(NAV_CARD).toContain('padding={SETTINGS_NAV_CARD_PADDING_PX}');
    expect(SETTINGS_KT).toContain('Spacer(Modifier.width(12.dp))');
  });

  it('图标 24px、箭头 18px 落进 DOM', async () => {
    const host = await renderNavCard({ title: '缓存管理', symbol: 'Folder', onClick: noop });
    const icons = host.querySelectorAll('.settings-navigation-card__row .wenku-icon');
    expect(icons).toHaveLength(2);
    expect(icons[0]?.getAttribute('style')).toContain('width: 24px');
    expect(icons[0]?.getAttribute('data-wenku-symbol')).toBe('Folder');
    expect(icons[1]?.getAttribute('style')).toContain('width: 18px');
    expect(icons[1]?.getAttribute('data-wenku-symbol')).toBe('Forward');
  });
});

describe('L1251 `if (subtitle != null)`：null / 缺省都不画，空串照画', () => {
  it('Kotlin 用的是 `!= null`（不是 `isNotEmpty`）', () => {
    expect(SETTINGS_KT).toContain(
      'if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)',
    );
  });

  it('副标题缺省 / 显式 null → 整行不渲染', async () => {
    const omitted = await renderNavCard({ title: '设备互传与备份', symbol: 'Sync', onClick: noop });
    expect(omitted.querySelector('.settings-navigation-card__subtitle')).toBeNull();

    const explicitNull = await renderNavCard({
      title: '设备互传与备份',
      symbol: 'Sync',
      subtitle: null,
      onClick: noop,
    });
    expect(explicitNull.querySelector('.settings-navigation-card__subtitle')).toBeNull();
  });

  it('空串仍然渲染（Kotlin 的 `!= null` 不拦空串）', async () => {
    const host = await renderNavCard({ title: '书库使用手册', symbol: 'Help', subtitle: '', onClick: noop });
    expect(host.querySelector('.settings-navigation-card__subtitle')).not.toBeNull();
  });

  it('有副标题时标题在上、副标题在下（Column 顺序）', async () => {
    const host = await renderNavCard({
      title: '主题配色方案',
      symbol: 'Brightness',
      subtitle: '预览和调整主色调与强调色',
      onClick: noop,
    });
    const textBlock = host.querySelector('.settings-navigation-card__text');
    const order = [...(textBlock?.children ?? [])].map((child) => child.className);
    expect(order).toEqual([
      'settings-navigation-card__title',
      'settings-navigation-card__subtitle',
    ]);
    expect(textBlock?.firstElementChild?.textContent).toBe('主题配色方案');
  });
});

describe('可点击性：Kotlin 的 `onClick` 是唯一交互，没有 `enabled` 参数', () => {
  it('Kotlin 定义里没有 `enabled =`（六张卡恒可点）', () => {
    const signatureStart = SETTINGS_KT.indexOf('private fun SettingsNavigationCard(');
    const body = SETTINGS_KT.slice(signatureStart, SETTINGS_KT.indexOf('\n}', signatureStart));
    expect(body).not.toContain('enabled');
    expect(body).toContain('onClick = onClick');
  });

  it('渲染出来的卡是 role=button + tabIndex=0，点一下就回调', async () => {
    let clicks = 0;
    const host = await renderNavCard({
      title: '发现设置',
      symbol: 'Discover',
      onClick: () => {
        clicks += 1;
      },
    });
    const button = host.querySelector('[role="button"]');
    expect(button?.getAttribute('tabindex')).toBe('0');
    act(() => {
      (button as HTMLElement | null)?.click();
    });
    expect(clicks).toBe(1);
  });
});

describe('bodySmall（L1251）在 Kotlin 里是 13sp / 19sp —— 本轮只登记、不改', () => {
  it('`Type.kt` L109-115 覆盖了 bodySmall', () => {
    const start = TYPE_KT.indexOf('bodySmall = TextStyle(');
    expect(start).toBeGreaterThan(-1);
    const body = TYPE_KT.slice(start, TYPE_KT.indexOf('\n    ),', start));
    expect(body).toContain('fontSize = 13.sp');
    expect(body).toContain('lineHeight = 19.sp');
    expect(body).toContain('letterSpacing = 0.sp');
  });

  it('组件仍出 12 / 16（与 Type.kt 不一致，等 owner 同步两个测试后修）', () => {
    // 这两条是**现状**，不是期望值：改动需要同时改
    // `settingsRowsParity.test.tsx` L415-417 / L430-431 与 `wenkuGlassControls.test.tsx` L360-361。
    expect(SETTINGS_NAV_CARD_SUBTITLE_SP).toBe(12);
    expect(SETTINGS_NAV_CARD_SUBTITLE_LINE_SP).toBe(16);
    // `@core/ui-theme` 那份表已经是 Kotlin 的值 —— 说明缺口只在组件这一处
    expect(typography('bodySmall').fontSize).toBe(13);
    expect(typography('bodySmall').lineHeight).toBe(19);
  });
});
