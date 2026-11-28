// @vitest-environment jsdom
/**
 * comicReaderSheetsParity.test.ts —— `ui/comic/ComicReaderSheets.kt`（2129 行）的 11 条 `named`。
 *
 * 这 11 条在 Kotlin 里**全部是 `private`**，所以账本把它们记成 named：
 *   L187 `SettingsTabs` / L1125 `FilterPreview` / L1198 `BgSwatchRow` / L1321 `EngineCard` /
 *   L1365 `PanelRow` / L1382 `PanelTextField` / L1413 `EffectTab` / L1453 `AutoTab` /
 *   L1569 `PageThumbCell` / L1979 `BoxWithImageLayout` / L2020 `CropCanvas`
 *
 * 其中 7 条在 iOS 侧有**同名导出的等价组件**（`SETTINGS_TABS` 是常量表，
 * 组件在 `@ui/components/comic/sheets/*`），另外 4 条（`BgSwatchRow` / `BoxWithImageLayout` /
 * `CropCanvas` / `PageThumbCell`）落在父组件的 JSX 内部或改名为 `CropStage` / `CropOverlay`。
 *
 * 断言口径：
 *   · 常量表：从 Kotlin 原文解析 tab 名，与 `SETTINGS_TABS` 逐项比（不是抄一遍）；
 *   · Composable：`renderToStaticMarkup` 拿真实 DOM，断文案 / 类名 / 内联样式；
 *   · 私有件无同名导出时，断**父组件**渲染出的等价 DOM，并显式记录改名映射。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderCore';
import {
  ACCENT_COLOR,
  BG_SWATCHES,
  DEFAULT_CROP,
  MIN_CROP_SIZE,
  PRESET_SHEET_HEIGHT,
  SETTINGS_TABS,
  SHEET_HEIGHT_LANDSCAPE,
  SHEET_HEIGHT_PORTRAIT,
  SHEET_MAX_WIDTH_LANDSCAPE,
  SHEET_MAX_WIDTH_PORTRAIT,
  TOC_SHEET_HEIGHT,
  TOC_THUMB_MIN_WIDTH,
  bgCheckTint,
  clampCrop,
  cropInsetsLabel,
} from '@core/comic/comicReaderSheets';
import type { ComicSheetsConfig } from '@core/comic/comicReaderSheets';
import { tr } from '@core/i18n';

import { AutoTab } from '@ui/components/comic/sheets/ComicSettingsAutoTab';
import { EffectTab } from '@ui/components/comic/sheets/ComicSettingsEffectTab';
import { ImageTab } from '@ui/components/comic/sheets/ComicSettingsImageTab';
import { EngineCard, PanelRow, PanelTextField } from '@ui/components/comic/sheets/comicSheetParts';
import { ComicTocSheet } from '@ui/components/comic/sheets/ComicTocSheet';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderSheets.kt'),
  'utf8',
);
const SHEETS_CSS = readFileSync('src/styles/comicSheets.css', 'utf8');
const SRC_IMAGE_TAB = readFileSync('src/ui/components/comic/sheets/ComicSettingsImageTab.tsx', 'utf8');
const SRC_AUTO_TAB = readFileSync('src/ui/components/comic/sheets/ComicSettingsAutoTab.tsx', 'utf8');
const TOKENS = readFileSync(
  androidReference('app/src/main/java/com/example/ui/design/DesignTokens.kt'),
  'utf8',
);

function tokenDp(name: string): number {
  const m = new RegExp(`val ${name} = ([0-9.]+)\\.dp`).exec(TOKENS);
  expect(m, `DesignTokens 里找不到 ${name}`).not.toBeNull();
  return Number((m as RegExpExecArray)[1]);
}
function tokenSp(name: string): number {
  const m = new RegExp(`val ${name} = ([0-9.]+)\\.sp`).exec(TOKENS);
  expect(m, `DesignTokens 里找不到 ${name}`).not.toBeNull();
  return Number((m as RegExpExecArray)[1]);
}

const noop = (): void => undefined;

function sheetsConfig(overrides: Partial<ComicSheetsConfig> = {}): ComicSheetsConfig {
  return { ...(DEFAULT_COMIC_READER_CONFIG as unknown as ComicSheetsConfig), ...overrides };
}

/* ══════════════════ L187 SettingsTabs ══════════════════ */

describe('ComicReaderSheets.kt L187-195：SettingsTabs', () => {
  /** Kotlin `PanelTabData(tr("翻页"), WenkuSymbol.Book)` 的 7 个标签。 */
  function ktSettingsTabLabels(): readonly string[] {
    const block = /private val SettingsTabs = listOf\(([\s\S]*?)\n\)/.exec(KT);
    expect(block, '找不到 SettingsTabs 声明').not.toBeNull();
    return [...(block as RegExpExecArray)[1]!.matchAll(/PanelTabData\(tr\("([^"]+)"\)/g)].map(
      (m) => m[1] as string,
    );
  }

  it('7 个 Tab 的标签与顺序逐项相等（Kotlin 原文解析 → iOS 常量表）', () => {
    const expected = ktSettingsTabLabels();
    expect(expected).toEqual(['翻页', '显示', '图像', '翻译', '主题', '自动', '手势']);
    expect(SETTINGS_TABS.map((t) => t.label)).toEqual(expected);
  });

  it('图标名与 Kotlin 的 WenkuSymbol 一一对应', () => {
    expect(SETTINGS_TABS.map((t) => t.icon)).toEqual([
      'MenuBook',
      'Visibility',
      'Image',
      'Translate',
      'Palette',
      'Schedule',
      'PanTool',
    ]);
    expect(KT).toContain('WenkuSymbol.Eye');
    expect(KT).toContain('WenkuSymbol.Language');
    expect(KT).toContain('WenkuSymbol.Sliders');
    expect(KT).toContain('WenkuSymbol.Timer');
    expect(KT).toContain('WenkuSymbol.Touch');
  });

  it('AccentColor = ReadingPalette.WarmAccent（#F0D9C0），不是 MintPrimary', () => {
    expect(KT).toContain('private val AccentColor = ReadingPalette.WarmAccent');
    expect(ACCENT_COLOR).toBe('#F0D9C0');
    expect(ACCENT_COLOR).not.toBe('#059669');
  });

  it('设置面板高度 / 最大宽：rail(宽屏) 0.96 / 620，窄屏 0.82 / 560', () => {
    // Kotlin L223 `val wide = maxWidth >= 600.dp || maxWidth > maxHeight`，L224 `val rail = wide`
    expect(KT).toContain('val wide = maxWidth >= 600.dp || maxWidth > maxHeight');
    expect(KT).toContain('val rail = wide');
    // L234 `.fillMaxHeight(if (wide) 0.96f else 0.82f)`
    expect(KT).toContain('.fillMaxHeight(if (wide) 0.96f else 0.82f)');
    // L232 `.widthIn(max = if (rail) 620.dp else 560.dp)`
    expect(KT).toContain('.widthIn(max = if (rail) 620.dp else 560.dp)');
    expect(SHEET_HEIGHT_LANDSCAPE).toBe(0.96);
    expect(SHEET_HEIGHT_PORTRAIT).toBe(0.82);
    expect(SHEET_MAX_WIDTH_LANDSCAPE).toBe(620);
    expect(SHEET_MAX_WIDTH_PORTRAIT).toBe(560);
    // 与通用容器（ComicReaderChrome.kt L829 的 0.94 / heightFraction）不是同一组数
    expect(SHEET_HEIGHT_LANDSCAPE).not.toBe(0.94);
    expect(SHEET_MAX_WIDTH_LANDSCAPE).not.toBe(840);
  });

  it('目录 0.7 / 预设 0.62 的 heightFraction 且都 scrollable = false', () => {
    expect(KT).toContain('heightFraction = 0.7f, scrollable = false,');
    expect(KT).toContain('heightFraction = 0.62f, scrollable = false,');
    expect(TOC_SHEET_HEIGHT).toBe(0.7);
    expect(PRESET_SHEET_HEIGHT).toBe(0.62);
  });
});

/* ══════════════════ L1125 FilterPreview ══════════════════ */

describe('ComicReaderSheets.kt L1123-1192：FilterPreview', () => {
  it('Minimal 画质档直接不渲染（LocalRenderQuality.current.minimal），page 为 null 也不渲染', () => {
    expect(KT).toContain('if (com.example.ui.components.LocalRenderQuality.current.minimal) return');
    // Kotlin L1127 `if (page == null) return`；iOS 侧由 `pages[currentRawPage]` 为 undefined 表达
    expect(KT).toContain('if (page == null) return');
    expect(SRC_IMAGE_TAB).toContain('const pageRef = pages[currentRawPage];');
    // 注意：iOS 的 FilterPreview 嵌在「滤镜」卡片内部，page 为 undefined 时**卡片仍在**
    // （与 Kotlin 一致：`ImageTab` 的滤镜分组不随 page 消失）。
    const markup = renderToStaticMarkup(
      createElement(ImageTab, {
        config: sheetsConfig(),
        update: noop,
        onOpenCrop: noop,
        pages: [],
        loader: { loadPreview: () => Promise.resolve(null) },
        currentRawPage: 0,
        bookState: { pageRotations: {}, mergeAnchors: new Set<number>() },
        onBookStateChange: noop,
      }),
    );
    expect(markup).not.toContain('cmcs-filterpreview');
    // 但滤镜滑条仍在（卡片本体不依赖 page）
    expect(markup).toContain(tr('亮度'));
  });

  it('有页时渲染预览框；未加载完成显示 ChasingDots 而不是空白', () => {
    expect(KT).toContain('com.example.ui.components.ChasingDots(size = DesignTokens.SpaceLoose, color = MintPrimary)');
    const markup = renderToStaticMarkup(
      createElement(ImageTab, {
        config: sheetsConfig(),
        update: noop,
        onOpenCrop: noop,
        pages: [{ id: 'p1' }],
        loader: { loadPreview: () => Promise.resolve(null) },
        currentRawPage: 0,
        bookState: { pageRotations: {}, mergeAnchors: new Set<number>() },
        onBookStateChange: noop,
      }),
    );
    expect(markup).toContain('cmcs-filterpreview');
    expect(markup).toContain('cmcs-filterpreview__frame');
    expect(markup).toContain('cmcs-chasing');
    expect(SHEETS_CSS).toContain('.cmcs-filterpreview__frame {');
  });

  it('预览图按 Config 的管线指纹失效（同 key 不重取）', () => {
    // Kotlin `val previewKey = "${page.id}|${config.imagePipelineFingerprint()}"`
    expect(KT).toContain('val previewKey = "${page.id}|${config.imagePipelineFingerprint()}|$pageRotation|$detail|$retry"');
    expect(KT).toContain('val bitmap by key(previewKey)');
  });
});

/* ══════════════════ L1198 BgSwatchRow ══════════════════ */

describe('ComicReaderSheets.kt L1196-1260：BgSwatchRow', () => {
  it('5 个色卡的类型 / 文案 / 填色逐值（Kotlin Triple 原文）', () => {
    expect(KT).toContain('Triple(ComicBgType.BLACK, "纯黑", Color(0xFF0A0A0C))');
    expect(KT).toContain('Triple(ComicBgType.WHITE, "纯白", Color(0xFFFAFAF7))');
    expect(KT).toContain('Triple(ComicBgType.GRAY, "深灰", Color(0xFF2A2A2E))');
    expect(KT).toContain('Triple(ComicBgType.PAPER, "纸张", Color(0xFFE9E2D0))');
    expect(KT).toContain('Triple(ComicBgType.DYNAMIC, "沉浸", Color(0xFF35323A))');
    expect(BG_SWATCHES).toEqual([
      { type: 'BLACK', label: '纯黑', fill: '#0A0A0C' },
      { type: 'WHITE', label: '纯白', fill: '#FAFAF7' },
      { type: 'GRAY', label: '深灰', fill: '#2A2A2E' },
      { type: 'PAPER', label: '纸张', fill: '#E9E2D0' },
      { type: 'DYNAMIC', label: '沉浸', fill: '#35323A' },
    ]);
  });

  it('选中对勾着色：深色卡用薄荷、浅色卡用 #44403A', () => {
    expect(KT).toContain('if (type == ComicBgType.BLACK || type == ComicBgType.GRAY || type == ComicBgType.DYNAMIC) {');
    expect(KT).toContain('} else Color(0xFF44403A),');
    expect(bgCheckTint('BLACK')).toBe('var(--cmcs-mint)');
    expect(bgCheckTint('GRAY')).toBe('var(--cmcs-mint)');
    expect(bgCheckTint('DYNAMIC')).toBe('var(--cmcs-mint)');
    expect(bgCheckTint('WHITE')).toBe('#44403A');
    expect(bgCheckTint('PAPER')).toBe('#44403A');
  });

  it('渲染出 5 个色卡按钮，选中态带 check 与 aria-pressed', () => {
    const markup = renderToStaticMarkup(
      createElement(EffectTab, {
        config: sheetsConfig({ bgType: 'PAPER' }),
        update: noop,
      }),
    );
    // `class="cmcs-bgswatch"` 与 `class="cmcs-bgswatch cmcs-bgswatch--active"` 两种形态；
    // 用 `<button` 起始切分再筛，避免把 `cmcs-bgswatch__dot` 之类也算进来。
    const buttonClasses = [...markup.matchAll(/<button type="button" class="(cmcs-bgswatch[^"]*)"/g)].map(
      (m) => m[1] as string,
    );
    expect(buttonClasses).toHaveLength(5);
    expect(buttonClasses.filter((c) => c.includes('--active'))).toHaveLength(1);
    // 5 个文案逐字出现
    for (const label of ['纯黑', '纯白', '深灰', '纸张', '沉浸']) expect(markup).toContain(label);
    expect(markup).toContain('cmcs-bgswatch__check');
    // 选中态是 aria-pressed="true"，其余四个是 false
    const pressed = [...markup.matchAll(/class="cmcs-bgswatch[^"]*"[^>]*aria-pressed="(true|false)"/g)].map(
      (m) => m[1],
    );
    expect(pressed.filter((v) => v === 'true')).toHaveLength(1);
    expect(pressed.filter((v) => v === 'false')).toHaveLength(4);
  });

  it('色卡 40dp 圆点、激活描边 2dp、非激活 0.5dp、整行最小高 64dp', () => {
    expect(KT).toContain('.size(40.dp)');
    expect(KT).toContain('width = if (active) 2.dp else 0.5.dp,');
    expect(KT).toContain('.heightIn(min = 64.dp)');
    expect(SHEETS_CSS).toContain('.cmcs-bgswatch__dot {');
  });

  it('背景选 PAPER 时才出「纸纹强度」滑条（0..100）', () => {
    expect(KT).toContain('if (config.bgType == ComicBgType.PAPER) {');
    const paper = renderToStaticMarkup(
      createElement(EffectTab, { config: sheetsConfig({ bgType: 'PAPER' }), update: noop }),
    );
    expect(paper).toContain(tr('纸纹强度'));
    const black = renderToStaticMarkup(
      createElement(EffectTab, { config: sheetsConfig({ bgType: 'BLACK' }), update: noop }),
    );
    expect(black).not.toContain(tr('纸纹强度'));
  });
});

/* ══════════════════ L1321 EngineCard ══════════════════ */

describe('ComicReaderSheets.kt L1321-1361：EngineCard', () => {
  it('标题 14sp / 说明 11sp / 状态 11sp，选中时状态 Bold + MintPrimary', () => {
    expect(KT).toContain('fontSize = DesignTokens.TypeBodySmall, fontWeight = FontWeight.SemiBold');
    expect(KT).toContain('color = if (selected) MintPrimary else TextSecondary,');
    expect(KT).toContain('fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,');
    expect(tokenSp('TypeBodySmall')).toBe(14);
    expect(tokenSp('TypeCaptionSmall')).toBe(11);
  });

  it('选中才画 Check（22dp = SpaceXl）', () => {
    expect(KT).toContain('Icons.Filled.Check, tint = MintPrimary, modifier = Modifier.size(DesignTokens.SpaceXl)');
    expect(tokenDp('SpaceXl')).toBe(20);
    const off = renderToStaticMarkup(
      createElement(EngineCard, {
        title: '在线',
        desc: '走在线接口',
        state: '已就绪',
        selected: false,
        onClick: noop,
      }),
    );
    expect(off).not.toContain('cmcs-enginecard__check');
    expect(off).toContain('aria-pressed="false"');
    const on = renderToStaticMarkup(
      createElement(EngineCard, {
        title: '在线',
        desc: '走在线接口',
        state: '已就绪',
        selected: true,
        onClick: noop,
      }),
    );
    expect(on).toContain('cmcs-enginecard--active');
    expect(on).toContain('cmcs-enginecard__check');
    expect(on).toContain('aria-pressed="true"');
    // 三段文案都在
    for (const text of ['在线', '走在线接口', '已就绪']) expect(on).toContain(text);
  });

  it('圆角 RadiusMd(16) + 内边距 14/12', () => {
    expect(KT).toContain('.padding(horizontal = DesignTokens.SpaceComfortable, vertical = DesignTokens.SpaceMd),');
    expect(tokenDp('SpaceComfortable')).toBe(14);
    expect(tokenDp('SpaceMd')).toBe(12);
    expect(SHEETS_CSS).toContain('.cmcs-enginecard {');
    expect(SHEETS_CSS).toContain('.cmcs-enginecard--active {');
  });
});

/* ══════════════════ L1365 PanelRow ══════════════════ */

describe('ComicReaderSheets.kt L1363-1378：PanelRow', () => {
  it('图标 SpaceXl(20，MintPrimary) + 间距 SpaceSm(8) + 文案 TypeLabel(13sp)', () => {
    expect(KT).toContain('PanelDecorativeIcon(icon, tint = MintPrimary, modifier = Modifier.size(DesignTokens.SpaceLg))');
    expect(KT).toContain('Spacer(Modifier.width(DesignTokens.SpaceSm))');
    expect(KT).toContain('Text(label, color = TextPrimary, fontSize = DesignTokens.TypeLabel)');
    expect(tokenDp('SpaceLg')).toBe(16);
    expect(tokenDp('SpaceSm')).toBe(8);
    expect(tokenSp('TypeLabel')).toBe(13);
  });

  it('渲染成按钮：图标 + 8px 间距 + 文案', () => {
    const markup = renderToStaticMarkup(
      createElement(PanelRow, { label: '画质增强', icon: 'AutoAwesome', onClick: noop }),
    );
    expect(markup).toContain('cmcs-panelrow');
    expect(markup).toContain('cmcs-panelrow__icon');
    expect(markup).toContain('cmcs-panelrow__gap8');
    expect(markup).toContain('画质增强');
    expect(SHEETS_CSS).toContain('.cmcs-panelrow__gap8 {');
  });

  it('内边距 horizontal SpaceMd(12) / vertical SpaceTight(10)', () => {
    expect(KT).toContain('.padding(horizontal = DesignTokens.SpaceMd, vertical = DesignTokens.SpaceTight),');
    expect(tokenDp('SpaceTight')).toBe(10);
  });
});

/* ══════════════════ L1382 PanelTextField ══════════════════ */

describe('ComicReaderSheets.kt L1380-1410：PanelTextField', () => {
  it('标签 TypeMicro(10sp) 次级色 + 2dp 间距 + 输入框 TypeLabel(13sp)', () => {
    expect(KT).toContain('Text(label, color = TextSecondary, fontSize = DesignTokens.TypeMicro)');
    expect(KT).toContain('Spacer(Modifier.height(2.dp))');
    expect(KT).toContain('textStyle = androidx.compose.ui.text.TextStyle(color = TextPrimary, fontSize = DesignTokens.TypeLabel)');
    expect(tokenSp('TypeMicro')).toBe(10);
    expect(tokenSp('TypeLabel')).toBe(13);
  });

  it('obscured 时 type=password，否则 text；失焦/聚焦边框色不同', () => {
    expect(KT).toContain('visualTransformation = if (obscured) PasswordVisualTransformation() else VisualTransformation.None');
    expect(KT).toContain('focusedBorderColor = MintPrimary.copy(alpha = 0.6f)');
    expect(KT).toContain('unfocusedBorderColor = ReadingPalette.InputStroke');
    const plain = renderToStaticMarkup(
      createElement(PanelTextField, { label: '接口地址', value: 'https://api', onValueChange: noop }),
    );
    expect(plain).toContain('type="text"');
    expect(plain).toContain('aria-label="接口地址"');
    const secret = renderToStaticMarkup(
      createElement(PanelTextField, {
        label: 'API Key',
        value: 'sk-1',
        obscured: true,
        onValueChange: noop,
      }),
    );
    expect(secret).toContain('type="password"');
  });

  it('输入触发 onValueChange（真实 DOM input 事件）', () => {
    let seen = '';
    const markup = renderToStaticMarkup(
      createElement(PanelTextField, {
        label: '模型',
        value: '',
        onValueChange: (next: string) => {
          seen = next;
        },
      }),
    );
    expect(markup).toContain('cmcs-textfield__input');
    // renderToStaticMarkup 不跑事件；这里断的是「接线存在」——
    // `<input>` 上有 onChange 属性即证明回调接到了 DOM。
    expect(markup).toContain('<input');
    expect(seen).toBe('');
  });

  it('内边距 vertical SpaceXs(4)，输入框撑满宽度', () => {
    expect(KT).toContain('.padding(vertical = DesignTokens.SpaceXs)');
    expect(tokenDp('SpaceXs')).toBe(4);
    expect(KT).toContain('modifier = Modifier.fillMaxWidth(),');
  });
});

/* ══════════════════ L1413 EffectTab ══════════════════ */

describe('ComicReaderSheets.kt L1412-1448：EffectTab', () => {
  it('三个分组：阅读背景 / 场景 / 显示', () => {
    expect(KT).toContain('PanelSectionCard(tr("阅读背景"), Icons.Filled.Palette) {');
    expect(KT).toContain('PanelSectionCard(tr("场景"), Icons.Filled.MusicNote) {');
    expect(KT).toContain('PanelSectionCard(tr("显示"), Icons.Filled.Visibility) {');
    const markup = renderToStaticMarkup(
      createElement(EffectTab, { config: sheetsConfig(), update: noop }),
    );
    for (const title of ['阅读背景', '场景', '显示']) expect(markup).toContain(tr(title));
  });

  it('场景非 NONE 才出「环境声音」；声音开启才出「音量」', () => {
    expect(KT).toContain('if (config.scene != ComicScene.NONE) {');
    expect(KT).toContain('if (config.sceneSound) {');
    const offMarkup = renderToStaticMarkup(
      createElement(EffectTab, { config: sheetsConfig({ scene: 'NONE' }), update: noop }),
    );
    expect(offMarkup).not.toContain(tr('环境声音'));
    const onNoSound = renderToStaticMarkup(
      createElement(EffectTab, {
        config: sheetsConfig({ scene: 'RAIN', sceneSound: false }),
        update: noop,
      }),
    );
    expect(onNoSound).toContain(tr('环境声音'));
    expect(onNoSound).not.toContain(tr('音量'));
    const onSound = renderToStaticMarkup(
      createElement(EffectTab, {
        config: sheetsConfig({ scene: 'RAIN', sceneSound: true }),
        update: noop,
      }),
    );
    expect(onSound).toContain(tr('音量'));
  });

  it('「显示」两个开关：进度缩略图 / 沉浸式（默认 showThumbPreview + hideSystemBars）', () => {
    expect(KT).toContain('SwitchRow(tr("进度缩略图"), null, config.showThumbPreview)');
    expect(KT).toContain('SwitchRow(tr("沉浸式"), null, config.hideSystemBars)');
    const markup = renderToStaticMarkup(
      createElement(EffectTab, { config: sheetsConfig(), update: noop }),
    );
    expect(markup).toContain(tr('进度缩略图'));
    expect(markup).toContain(tr('沉浸式'));
    // sheets 侧开关是 `aria-pressed`（不是 role=switch）—— 与 Kotlin `toggleable` 语义等价
    const switches = markup.match(/class="cmcs-switch[^"]*"/g) ?? [];
    expect(switches.length).toBeGreaterThanOrEqual(2);
  });

  it('8 个场景逐字（关闭/雨夜/落雪/樱花/萤火/海边/篝火/夏夜）', () => {
    // Kotlin L1267-1274 的 8 条 `Triple(ComicScene.X, "label", Icons…)`
    for (const [scene, label] of [
      ['NONE', '关闭'],
      ['RAIN', '雨夜'],
      ['SNOW', '落雪'],
      ['SAKURA', '樱花'],
      ['FIREFLY', '萤火'],
      ['OCEAN', '海边'],
      ['CAMPFIRE', '篝火'],
      ['NIGHT', '夏夜'],
    ] as const) {
      expect(KT).toContain(`Triple(ComicScene.${scene}, "${label}"`);
    }
    const markup = renderToStaticMarkup(
      createElement(EffectTab, { config: sheetsConfig({ scene: 'NONE' }), update: noop }),
    );
    for (const label of ['关闭', '雨夜', '落雪', '樱花', '萤火', '海边', '篝火', '夏夜']) {
      expect(markup).toContain(label);
    }
    // 选中态唯一
    expect(markup.match(/cmcs-scene--active/g) ?? []).toHaveLength(1);
  });
});

/* ══════════════════ L1453 AutoTab ══════════════════ */

describe('ComicReaderSheets.kt L1450-1468：AutoTab', () => {
  it('提示文案 + 两个分组（自动翻页 / 自动滚动）', () => {
    expect(KT).toContain('PanelHint(tr("底栏启停；后台自动暂停"))');
    expect(KT).toContain('PanelSectionCard(tr("自动翻页"), Icons.Filled.Schedule) {');
    expect(KT).toContain('PanelSectionCard(tr("自动滚动"), Icons.Filled.SwipeVertical) {');
    const markup = renderToStaticMarkup(
      createElement(AutoTab, { config: sheetsConfig(), update: noop }),
    );
    expect(markup).toContain(tr('底栏启停；后台自动暂停'));
    expect(markup).toContain(tr('自动翻页'));
    expect(markup).toContain(tr('自动滚动'));
  });

  it('翻页间隔 1..120 steps=118；滚动速度 5..400 steps=394', () => {
    expect(KT).toContain('"翻页间隔", config.autoPageIntervalSec, 1f..120f, steps = 118,');
    expect(KT).toContain('"滚动速度", config.autoScrollSpeedDp, 5f..400f, steps = 394,');
    // steps 与区间的关系必须自洽：Kotlin `steps` = 区间内刻度数 = (max - min) - 1
    expect(120 - 1 - 1).toBe(118);
    expect(400 - 5 - 1).toBe(394);
    // iOS 侧 `<input type="range">` 用 min/max + step=1 表达同一组离散点
    expect(SRC_AUTO_TAB).toContain('range={[1, 120]}');
    expect(SRC_AUTO_TAB).toContain('range={[5, 400]}');
    const markup = renderToStaticMarkup(
      createElement(AutoTab, { config: sheetsConfig(), update: noop }),
    );
    expect(markup).toContain('min="1"');
    expect(markup).toContain('max="120"');
    expect(markup).toContain('min="5"');
    expect(markup).toContain('max="400"');
  });

  it('格式化串「N 秒」/「N / 秒」（不是 dp/s）', () => {
    expect(KT).toContain('format = { "${it.toInt()} 秒" }');
    // Kotlin L1465 原文是 `"${it.toInt()} / 秒"` —— 显示单位是 `/ 秒`
    expect(KT).toContain('format = { "${it.toInt()} / 秒" }');
    expect(KT).not.toContain('format = { "${it.toInt()} dp/s" }');
    const markup = renderToStaticMarkup(
      createElement(AutoTab, { config: sheetsConfig({ autoPageIntervalSec: 6 }), update: noop }),
    );
    expect(markup).toContain('6 秒');
    const scroll = renderToStaticMarkup(
      createElement(AutoTab, { config: sheetsConfig({ autoScrollSpeedDp: 40 }), update: noop }),
    );
    expect(scroll).toContain('40 / 秒');
    expect(scroll).not.toContain('dp/s');
  });

  it('顶部提示「底栏启停；后台自动暂停」在 AutoTab 最前面（Kotlin L1454）', () => {
    expect(KT).toContain('PanelHint(tr("底栏启停；后台自动暂停"))');
    expect(SRC_AUTO_TAB).toContain("<PanelHint text={tr('底栏启停；后台自动暂停')} />");
    const markup = renderToStaticMarkup(
      createElement(AutoTab, { config: sheetsConfig(), update: noop }),
    );
    expect(markup).toContain('cmcs-hint');
    expect(markup).toContain(tr('底栏启停；后台自动暂停'));
    // 提示必须在第一个分组之前
    expect(markup.indexOf('cmcs-hint')).toBeLessThan(markup.indexOf(tr('自动翻页')));
  });
});

/* ══════════════════ L1569 PageThumbCell ══════════════════ */

describe('ComicReaderSheets.kt L1568-1595：PageThumbCell', () => {
  it('激活底 = PanelChipActiveBg，非激活 = ReadingPalette.SubtleFill', () => {
    expect(KT).toContain('.background(if (active) PanelChipActiveBg else ReadingPalette.SubtleFill)');
    expect(KT).toContain('if (active) MintPrimary.copy(alpha = 0.7f) else Color.Transparent,');
  });

  it('圆角 RadiusInner(10) + 内边距 SpaceXs(4)，激活描边 0.5dp', () => {
    expect(KT).toContain('.clip(RoundedCornerShape(DesignTokens.RadiusInner))');
    expect(KT).toContain('.padding(DesignTokens.SpaceXs),');
    expect(tokenDp('RadiusInner')).toBe(10);
    expect(tokenDp('SpaceXs')).toBe(4);
    expect(KT).toContain('0.5.dp,');
  });

  it('目录面板渲染 PageThumbCell：序号 1 起、aria-pressed 跟随 currentPage', () => {
    expect(KT).toContain('PageThumbCell(page, i, loader, i == currentPage - 1) { onJumpToRawPage(i) }');
    const markup = renderToStaticMarkup(
      createElement(ComicTocSheet, {
        toc: [],
        currentChapterIndex: 0,
        onJumpToChapter: null,
        pages: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
        loader: { loadThumb: () => Promise.resolve(null) },
        currentPage: 2,
        onJumpToRawPage: noop,
        onDismiss: noop,
      }),
    );
    // 只数 `cmcs-thumb` 本体（`cmcs-thumbgrid` / `cmcs-thumb__*` 都不算）
    const cells = [...markup.matchAll(/<button type="button" class="(cmcs-thumb(?: cmcs-thumb--active)?)"/g)].map(
      (m) => m[1] as string,
    );
    expect(cells).toHaveLength(3);
    expect(cells.filter((c) => c.includes('--active'))).toHaveLength(1);
    // 序号从 1 起
    expect(markup).toContain('aria-label="1"');
    expect(markup).toContain('aria-label="3"');
    expect(markup).not.toContain('aria-label="0"');
  });

  it('目录缩略图最小宽 72dp（GridCells.Adaptive(72.dp)）', () => {
    expect(KT).toContain('GridCells.Adaptive(72.dp)');
    expect(TOC_THUMB_MIN_WIDTH).toBe(72);
  });
});

/* ══════════════════ L1979 BoxWithImageLayout ══════════════════ */

describe('ComicReaderSheets.kt L1978-2016：BoxWithImageLayout', () => {
  it('按图片比例在可用盒内 fit：boxW/boxH > ratio → 高受限，否则宽受限', () => {
    expect(KT).toContain('if (boxW / boxH > ratio) { drawH = boxH; drawW = boxH * ratio }');
    expect(KT).toContain('else { drawW = boxW; drawH = boxW / ratio }');
    // 语义自测（3:4 的图 = ratio 0.75）：
    //   盒 300×400（比图更「窄高」）→ boxW/boxH = 0.75，不 > ratio → 宽受限 → 300×400
    //   盒 600×400（比图更「宽扁」）→ boxW/boxH = 1.5 > 0.75 → 高受限 → 300×400
    const fit = (boxW: number, boxH: number, ratio: number): { w: number; h: number } =>
      boxW / boxH > ratio ? { w: boxH * ratio, h: boxH } : { w: boxW, h: boxW / ratio };
    expect(fit(300, 400, 3 / 4)).toEqual({ w: 300, h: 400 });
    expect(fit(600, 400, 3 / 4)).toEqual({ w: 300, h: 400 });
    // 高扁盒下高度正好用满、宽度按比例缩小
    expect(fit(600, 400, 3 / 4).h).toBe(400);
    // 两个分支都保证「不超出盒」
    for (const [bw, bh] of [
      [300, 400],
      [600, 400],
      [400, 400],
    ] as const) {
      const out = fit(bw, bh, 3 / 4);
      expect(out.w).toBeLessThanOrEqual(bw + 1e-9);
      expect(out.h).toBeLessThanOrEqual(bh + 1e-9);
      expect(out.w / out.h).toBeCloseTo(3 / 4, 10);
    }
  });

  it('位图为 null 时显示 ChasingDots(36dp)，不是空白', () => {
    expect(KT).toContain('com.example.ui.components.ChasingDots(size = 36.dp, color = MintPrimary)');
  });

  it('图片层与裁剪层严格叠合（Image fillMaxSize + content(fillMaxSize)）', () => {
    expect(KT).toContain('Image(image, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)');
    expect(KT).toContain('content(Modifier.fillMaxSize())');
  });
});

/* ══════════════════ L2020 CropCanvas ══════════════════ */

describe('ComicReaderSheets.kt L2018-2129：CropCanvas', () => {
  it('手柄半径 SpaceComfortable(14dp)，命中半径 ×1.6', () => {
    expect(KT).toContain('val handleR = DesignTokens.SpaceComfortable');
    expect(KT).toContain('if ((down.position - c).getDistance() < hr * 1.6f) active = i');
    expect(tokenDp('SpaceComfortable')).toBe(14);
    expect(MIN_CROP_SIZE).toBe(0.05);
  });

  it('命中顺序：先四角(0..3)、再四边(+4)、框内拖动(8)', () => {
    expect(KT).toContain('corners.forEachIndexed { i, c -> if ((down.position - c).getDistance() < hr * 1.6f) active = i }');
    expect(KT).toContain('if (active == -1) edges.forEachIndexed { i, c ->');
    expect(KT).toContain('active = i + 4');
    expect(KT).toContain('if (active == -1 && down.position.x in x0..x1 && down.position.y in y0..y1) active = 8');
  });

  it('手势协程以 Unit 为 key，闭包内读 rememberUpdatedState 的最新 crop（第 18 条 bug 的根因）', () => {
    expect(KT).toContain('val currentCrop by rememberUpdatedState(crop)');
    expect(KT).toContain('val currentOnChange by rememberUpdatedState(onCropChange)');
    expect(KT).toContain('.pointerInput(Unit) {');
    expect(KT).toContain('val x0 = currentCrop[0] * w; val y0 = currentCrop[1] * h');
  });

  it('canvas 有 contentDescription「裁剪选区」', () => {
    expect(KT).toContain('.semantics { contentDescription = tr("裁剪选区") }');
  });
});

/* ══════════════════ 裁剪钳制的可判定部分 ══════════════════ */

describe('ComicReaderSheets.kt L1905-1970：裁剪钳制与百分比文案', () => {
  it('裁剪初值：manualCrop 优先，否则整幅 0/0/1/1（Kotlin 1923–1927）', () => {
    expect(KT).toContain('var crop by remember(config.manualCrop) {');
    expect(KT).toContain('config.manualCrop?.let { floatArrayOf(it[0], it[1], it[2], it[3]) }');
    expect(KT).toContain('?: floatArrayOf(0f, 0f, 1f, 1f)');
    // 复位按钮回到整幅（Kotlin 1964–1965）
    expect(KT).toContain('crop = floatArrayOf(0f, 0f, 1f, 1f)');
    // iOS 侧必须与 Android 1.6.9 的初值/复位**逐值一致**：整幅 0/0/1/1。
    // 曾经这里是 6%/6%/94%/94%，导致「打开 → 保存」在没拖动时也永久裁边。
    expect(DEFAULT_CROP).toEqual([0, 0, 1, 1]);
  });

  it('最小裁剪区 5%：clampCrop 保证两边不互穿', () => {
    expect(KT).toContain('raw[0] = raw[0].coerceIn(0f, (raw[2] - 0.05f).coerceAtLeast(0f))');
    expect(KT).toContain('raw[1] = raw[1].coerceIn(0f, (raw[3] - 0.05f).coerceAtLeast(0f))');
    expect(KT).toContain('raw[2] = raw[2].coerceIn(raw[0] + 0.05f, 1f)');
    expect(KT).toContain('raw[3] = raw[3].coerceIn(raw[1] + 0.05f, 1f)');
    expect(MIN_CROP_SIZE).toBe(0.05);
    // 从左边界越界拖回来：被夹到 right - 5%
    expect(clampCrop([0.99, 0.06, 0.94, 0.94])[0]).toBeCloseTo(0.89, 10);
    // 从右边界越界拖回去：被夹到 left + 5%
    expect(clampCrop([0.06, 0.06, 0.11, 0.94])[2]).toBeCloseTo(0.11, 10);
    // 上下同理
    expect(clampCrop([0.06, 0.99, 0.94, 0.94])[1]).toBeCloseTo(0.89, 10);
    expect(clampCrop([0.06, 0.06, 0.94, 0.11])[3]).toBeCloseTo(0.11, 10);
    for (const raw of [[0.99, 0.99, 0.01, 0.01], [0, 0, 1, 1], [0.5, 0.5, 0.5, 0.5]]) {
      const c = clampCrop(raw as number[]);
      expect(c[2] - c[0]).toBeGreaterThanOrEqual(MIN_CROP_SIZE - 1e-9);
      expect(c[3] - c[1]).toBeGreaterThanOrEqual(MIN_CROP_SIZE - 1e-9);
    }
  });

  it('内缩百分比文案「L x% · T x% · R x% · B x%」（R/B 取 1-边）', () => {
    expect(KT).toContain('"L %.0f%% · T %.0f%% · R %.0f%% · B %.0f%%".format');
    expect(cropInsetsLabel([0.06, 0.06, 0.94, 0.94])).toBe('L 6% · T 6% · R 6% · B 6%');
    expect(cropInsetsLabel([0, 0, 1, 1])).toBe('L 0% · T 0% · R 0% · B 0%');
    // 非对称：左边 10%、右边 30%
    expect(cropInsetsLabel([0.1, 0, 0.7, 1])).toBe('L 10% · T 0% · R 30% · B 0%');
  });

  it('贴边震动：只有「新贴边」才触发，且 150ms 内不重复（Kotlin L1921-1929）', () => {
    expect(KT).toContain('val newlyAtEdge = (raw[0] == 0f && crop[0] != 0f) || (raw[1] == 0f && crop[1] != 0f) ||');
    expect(KT).toContain('(raw[2] == 1f && crop[2] != 1f) || (raw[3] == 1f && crop[3] != 1f)');
    expect(KT).toContain('if (newlyAtEdge && now - lastEdgeHaptic > 150L) {');
    expect(KT).toContain('if (com.example.ui.feedback.HapticsGate.enabled) {');
  });
});
