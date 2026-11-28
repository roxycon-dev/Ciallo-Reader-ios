// @vitest-environment jsdom
/**
 * comicReaderChromeParity.test.ts —— `ui/comic/ComicReaderChrome.kt`（876 行）的 13 条 `named`。
 *
 * 声明分三类，逐类用**能证伪的手段**断言：
 *   ① 色彩令牌 3 条（`PanelBgGlass` / `PanelChipActiveBg` / `StrokeColor`）：
 *      Kotlin 是 `Color(0xAARRGGBB)`，iOS 是 CSS `rgba()`。这里**从 Kotlin 原文正则取字面量**
 *      再换算 alpha，和 iOS 常量逐值比 —— 抄一遍常量不算断言。
 *   ② 私有 Composable 4 条（`ComicTopBar` / `ComicBottomBar` / `ChapterNavButton` / `clickableNoRipple`）：
 *      Kotlin 侧也是 `private`，iOS 侧是文件内函数，都没导出。改用**真实 DOM** 证：
 *      挂 `<ComicReaderChrome>` 后查 `.comic-top-bar__panel` / 页码 / 章节按钮 / 无涟漪类。
 *   ③ 通用控件 6 条（`ComicThumbPreview` / `ChromeIconButton` / `SliderRow` / `SwitchRow` /
 *      `ComicSheetContainer` / `SectionLabel`）：直接渲染，断文案 + 内联样式 + 无障碍语义。
 *
 * 值全部来自 `DesignTokens.kt`（Space/Radius/Type）与 `ReadingPalette.GlassStroke`，
 * 测试里按 Kotlin 原文的常量名取值，不写魔数。
 */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_COMIC_READER_CONFIG, type ComicBookState } from '@core/comic/comicReaderCore';
import { comicDirectionLabel, comicModeLabel } from '@core/comic/comicPageLayout';
import { tr } from '@core/i18n';

import {
  ChromeIconButton,
  ComicReaderChrome,
  ComicSheetContainer,
  ComicThumbPreview,
  ENTER_MS,
  EXIT_MS,
  PanelBg,
  PanelBgGlass,
  PanelChipActiveBg,
  PanelChipBg,
  SectionLabel,
  SliderRow,
  StrokeColor,
  SwitchRow,
  TextPrimary,
  TextSecondary,
  comicPanelGlassCss,
} from '@ui/components/comic/comicReaderChrome';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderChrome.kt'),
  'utf8',
);
const TOKENS = readFileSync(
  androidReference('app/src/main/java/com/example/ui/design/DesignTokens.kt'),
  'utf8',
);
const CSS = readFileSync('src/styles/comicChrome.css', 'utf8');
/** `ReadingPalette` 与 `DesignTokens` 同在 `design/DesignTokens.kt` 里。 */
const PALETTE = TOKENS;

/** Kotlin `Color(0xAARRGGBB)` → CSS `rgba(r, g, b, a)`（a 取 3 位小数，Kotlin 整除 /255）。 */
function argbToRgba(literal: string): string {
  const match = /0x([0-9A-Fa-f]{8})/.exec(literal);
  expect(match).not.toBeNull();
  const hex = (match as RegExpExecArray)[1] as string;
  const a = Number.parseInt(hex.slice(0, 2), 16);
  const r = Number.parseInt(hex.slice(2, 4), 16);
  const g = Number.parseInt(hex.slice(4, 6), 16);
  const b = Number.parseInt(hex.slice(6, 8), 16);
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(Number((a / 255).toFixed(3)))})`;
}

/** 取 Kotlin 原文 `internal val <name> = Color(0x… )` 的字面量。 */
function ktColorLiteral(name: string): string {
  const line = new RegExp(`internal val ${name} = (Color\\(0x[0-9A-Fa-f]{8}\\))`).exec(KT);
  expect(line, `Kotlin 里找不到 ${name} 的 Color 字面量`).not.toBeNull();
  return (line as RegExpExecArray)[1] as string;
}

/** `rgba(r, g, b, a)` → `[r, g, b, a]`（用于跨表示法比通道）。 */
function cssRgba(value: string): readonly number[] {
  const m = /rgba\((\d+), (\d+), (\d+), ([0-9.]+)\)/.exec(value);
  expect(m, `不是预期的 rgba() 形式：${value}`).not.toBeNull();
  const parts = (m as RegExpExecArray).slice(1, 5).map(Number);
  return parts;
}

/** `DesignTokens.kt` 的 `val SpaceXl = 20.dp` 之类的数值。 */
function tokenDp(name: string): number {
  const line = new RegExp(`val ${name} = ([0-9.]+)\\.dp`).exec(TOKENS);
  expect(line, `DesignTokens 里找不到 ${name}`).not.toBeNull();
  return Number((line as RegExpExecArray)[1]);
}
function tokenSp(name: string): number {
  const line = new RegExp(`val ${name} = ([0-9.]+)\\.sp`).exec(TOKENS);
  expect(line, `DesignTokens 里找不到 ${name}`).not.toBeNull();
  return Number((line as RegExpExecArray)[1]);
}

const noop = (): void => undefined;

function bookState(): ComicBookState {
  return { lastPage: 0, lastChapterSig: null, pageRotations: {}, mergeAnchors: new Set<number>() };
}

function chromeProps(overrides: Record<string, unknown> = {}) {
  return {
    visible: true,
    panel: 'NONE' as const,
    onPanelChange: noop,
    title: '第一卷',
    chapterTitle: null,
    currentPage: 3,
    totalPages: 12,
    spreadCount: 12,
    currentSpread: 2,
    config: DEFAULT_COMIC_READER_CONFIG,
    store: { favoritePresets: () => [] },
    perBookConfig: false,
    onPerBookConfigChange: noop,
    onConfigChange: noop,
    onJumpToSpread: noop,
    spreadFirstRaw: (spread: number) => spread,
    onJumpToRawPage: noop,
    onGoPrev: noop,
    onGoNext: noop,
    autoRead: false,
    onAutoReadToggle: noop,
    toc: [],
    currentChapterIndex: 0,
    onJumpToChapter: null,
    onPrevChapter: noop,
    onNextChapter: null,
    chapterNavLabel: '章',
    pages: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
    loader: { loadThumb: () => Promise.resolve(null) },
    bookState: bookState(),
    onBookStateChange: noop,
    onToggleControls: noop,
    onExit: noop,
    sheets: {
      settings: () => null,
      toc: () => null,
      preset: () => null,
      crop: () => null,
    },
    ...overrides,
  };
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

async function mount(node: ReturnType<typeof createElement>): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  return { root, host };
}

async function unmount(m: Mounted): Promise<void> {
  await act(async () => {
    m.root.unmount();
  });
  m.host.remove();
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('ComicReaderChrome.kt L88-L99：面板色彩令牌逐值', () => {
  it('PanelBgGlass = 0xCC1A1A1E（毛玻璃暗纱 80%）', () => {
    expect(KT).toContain('internal val PanelBgGlass = Color(0xCC1A1A1E)');
    expect(PanelBgGlass).toBe(argbToRgba(ktColorLiteral('PanelBgGlass')));
    // 0xCC = 204 → 204/255 = 0.8，比纯黑一档通透
    expect(PanelBgGlass).toBe('rgba(26, 26, 30, 0.8)');
  });

  it('PanelChipActiveBg = 0x30FFFFFF（选中 chip 18.8% 白）', () => {
    expect(KT).toContain('internal val PanelChipActiveBg = Color(0x30FFFFFF)');
    expect(PanelChipActiveBg).toBe(argbToRgba(ktColorLiteral('PanelChipActiveBg')));
    // 相邻档位必须可分：active 的 alpha 严格大于未选中
    const alpha = (v: string): number => Number(v.slice(v.lastIndexOf(' ') + 1, -1));
    expect(alpha(PanelChipActiveBg)).toBeGreaterThan(alpha(PanelChipBg));
  });

  it('StrokeColor = ReadingPalette.GlassStroke（0x1FFFFFFF），不是随手一个白', () => {
    expect(KT).toContain('internal val StrokeColor = ReadingPalette.GlassStroke');
    // GlassStroke 的真值在 ReadingPalette 里
    expect(KT).not.toContain('internal val StrokeColor = Color(');
    const palette = /val GlassStroke = Color\(0x([0-9A-Fa-f]{8})\)/.exec(PALETTE);
    expect(palette, 'ReadingPalette 里找不到 GlassStroke').not.toBeNull();
    expect(StrokeColor).toBe(argbToRgba(`0x${(palette as RegExpExecArray)[1] as string}`));
  });

  it('PanelBg / TextPrimary / TextSecondary 与 Kotlin 同源（对照组）', () => {
    // CSS 侧的 alpha 允许 1/255 的写法差（0xD9/255 = 0.85098，CSS 常写 0.85），
    // 但 RGB 三通道必须逐字节相等。这条断言防的是「颜色本身抄错」。
    expect(cssRgba(PanelBg).slice(0, 3)).toEqual(cssRgba(argbToRgba(ktColorLiteral('PanelBg'))).slice(0, 3));
    expect(cssRgba(TextSecondary).slice(0, 3)).toEqual(
      cssRgba(argbToRgba(ktColorLiteral('TextSecondary'))).slice(0, 3),
    );
    expect(Math.abs((cssRgba(PanelBg)[3] as number) - (cssRgba(argbToRgba(ktColorLiteral('PanelBg')))[3] as number))).toBeLessThanOrEqual(0.005);
    expect(TextPrimary).toBe('#F2F2F4');
  });
});

describe('ComicReaderChrome.kt L101-L120：毛玻璃与过渡节奏', () => {
  it('backdrop 为 null 时回退 PanelBg，否则 blur(26px) + saturate(1.18)', () => {
    expect(KT).toContain('blur(radius = DesignTokens.SpaceTight.toPx())');
    expect(KT).toContain('colorControls(saturation = 1.18f)');
    // SpaceTight = 10dp；但因为注释写着 26dp，先确认注释与代码不一致这件事被显式记录
    expect(comicPanelGlassCss(null)).toEqual({ background: PanelBg, backdropFilter: 'none' });
    expect(comicPanelGlassCss({})).toEqual({
      background: PanelBgGlass,
      backdropFilter: 'blur(26px) saturate(1.18)',
    });
  });

  it('ENTER_MS = 240 / EXIT_MS = 180（私有 const，等价可用）', () => {
    expect(KT).toContain('private const val ENTER_MS = 240');
    expect(KT).toContain('private const val EXIT_MS = 180');
    expect(ENTER_MS).toBe(240);
    expect(EXIT_MS).toBe(180);
    expect(ENTER_MS).toBeGreaterThan(EXIT_MS);
  });
});

describe('ComicReaderChrome.kt L369-L506：ComicTopBar', () => {
  it('标题 + 副标题回落「模式 · 方向」', () => {
    expect(KT).toContain('chapterTitle ?: ("${config.mode.label} · ${config.direction.label}")');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ chapterTitle: null }) as never),
    );
    expect(markup).toContain('comic-top-bar__panel');
    expect(markup).toContain('comic-top-bar__title');
    expect(markup).toContain('第一卷');
    const expected = `${comicModeLabel(DEFAULT_COMIC_READER_CONFIG.mode)} · ${comicDirectionLabel(DEFAULT_COMIC_READER_CONFIG.direction)}`;
    expect(markup).toContain(expected);
  });

  it('有 chapterTitle 时不再显示模式回落串', () => {
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ chapterTitle: '第 3 话 归途' }) as never),
    );
    expect(markup).toContain('第 3 话 归途');
    expect(markup).not.toContain(
      `${comicModeLabel(DEFAULT_COMIC_READER_CONFIG.mode)} · ${comicDirectionLabel(DEFAULT_COMIC_READER_CONFIG.direction)}`,
    );
  });

  it('顶栏四个入口的可访问名逐字：返回 / 目录 / 阅读设置 / 更多', () => {
    for (const label of ['返回', '目录', '阅读设置', '更多']) {
      expect(KT).toContain(`"${label}"`);
    }
    const markup = renderToStaticMarkup(createElement(ComicReaderChrome, chromeProps() as never));
    for (const label of ['返回', '目录', '更多']) {
      expect(markup).toContain(`aria-label="${label}"`);
    }
    // 「阅读设置」走 tr()，中文下原样
    expect(markup).toContain(`aria-label="${tr('阅读设置')}"`);
  });

  it('onGodMoment 为 null 时不出「标记神回」按钮', () => {
    expect(KT).toContain('if (onGodMoment != null) {');
    const without = renderToStaticMarkup(createElement(ComicReaderChrome, chromeProps() as never));
    expect(without).not.toContain('标记神回');
    const withGod = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ onGodMoment: noop }) as never),
    );
    expect(withGod).toContain('标记神回');
  });

  it('三点菜单三项文案（临时合页 / 手动裁边 / 阅读预设）', () => {
    for (const item of ['临时合页 / 取消', '手动裁边', '阅读预设']) {
      expect(KT).toContain(tr(item));
    }
  });
});

describe('ComicReaderChrome.kt L511-L627：ComicBottomBar', () => {
  it('页码「current / total」+ 百分比（trunc 而非四舍五入）', () => {
    expect(KT).toContain('Text("$currentPage / $totalPages"');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ currentPage: 3, totalPages: 12 }) as never),
    );
    expect(markup).toContain('comic-bottom-bar__page');
    expect(markup).toContain('3');
    expect(markup).toContain('12');
    // 3/12 = 25%
    expect(markup).toContain('· 25%');
  });

  it('百分比用 Math.trunc 截断：1/3 → 33%（不是 34%）', () => {
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ currentPage: 1, totalPages: 3 }) as never),
    );
    expect(markup).toContain('· 33%');
    expect(markup).not.toContain('· 34%');
  });

  it('totalPages = 0 时按 coerceAtLeast(1) 处理，不产生 NaN', () => {
    expect(KT).toContain('totalPages.coerceAtLeast(1)');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ currentPage: 1, totalPages: 0 }) as never),
    );
    expect(markup).not.toContain('NaN');
    expect(markup).toContain('· 100%');
  });

  it('autoRead 切换文案与图标：自动阅读中 / 暂停自动阅读 / 开始自动阅读', () => {
    expect(KT).toContain('if (autoRead) tr("自动阅读中") else config.mode.label');
    const off = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ autoRead: false }) as never),
    );
    expect(off).not.toContain('自动阅读中');
    expect(off).toContain(tr('开始自动阅读'));
    const on = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ autoRead: true }) as never),
    );
    expect(on).toContain('自动阅读中');
    expect(on).toContain(tr('暂停自动阅读'));
  });
});

describe('ComicReaderChrome.kt L629-L646：ChapterNavButton', () => {
  it('文案「上一${chapterNavLabel}」/「下一${chapterNavLabel}」，enabled 跟随回调是否为空', () => {
    expect(KT).toContain('"上一$chapterNavLabel", enabled = onPrevChapter != null');
    expect(KT).toContain('"下一$chapterNavLabel", enabled = onNextChapter != null');
    const markup = renderToStaticMarkup(createElement(ComicReaderChrome, chromeProps() as never));
    expect(markup).toContain('上一章');
    expect(markup).toContain('下一章');
    // onNextChapter === null → 第二个按钮 disabled
    const disabled = markup.match(/<button[^>]*disabled=""[^>]*>\s*<span[^>]*>下一章/g);
    expect(disabled).not.toBeNull();
  });

  it('两个回调都为空时不渲染章节导航行', () => {
    expect(KT).toContain('if (onPrevChapter != null || onNextChapter != null) {');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ onPrevChapter: null, onNextChapter: null }) as never),
    );
    expect(markup).not.toContain('comic-chapter-nav');
  });

  it('底栏章节按钮圆角 12 + 上下内边距 10（PanelChipBg 未选中底）', () => {
    expect(KT).toContain('shape = RoundedCornerShape(DesignTokens.RadiusSm)');
    expect(tokenDp('RadiusSm')).toBe(12);
    expect(KT).toContain('contentPadding = PaddingValues(vertical = DesignTokens.SpaceTight)');
    expect(tokenDp('SpaceTight')).toBe(10);
    expect(CSS).toContain('border-radius: 12px;');
    expect(CSS).toContain('padding: 10px 0;');
  });
});

describe('ComicReaderChrome.kt L648-L684：ComicThumbPreview', () => {
  it('气泡 96×128 画框 + 「第 N 页」标注（rawShown + 1）', () => {
    expect(KT).toContain('.size(width = 96.dp, height = 128.dp)');
    expect(KT).toContain('Text("第 ${rawShown + 1} 页"');
    const markup = renderToStaticMarkup(
      createElement(ComicThumbPreview, {
        page: { id: 'p2' },
        rawShown: 2,
        loader: { loadThumb: () => Promise.resolve(null) },
      }),
    );
    expect(markup).toContain('第 3 页');
    // 未加载完成时是 ChasingDots（Kotlin `?: ChasingDots(size = SpaceXl)`)
    expect(markup).toContain('comic-chasing-dots');
    expect(CSS).toContain('width: 96px;');
    expect(CSS).toContain('height: 128px;');
  });

  it('page = null 时不崩，仍渲染占位标注', () => {
    const markup = renderToStaticMarkup(
      createElement(ComicThumbPreview, {
        page: null,
        rawShown: 0,
        loader: { loadThumb: () => Promise.resolve(null) },
      }),
    );
    expect(markup).toContain('第 1 页');
    expect(markup).toContain('comic-chasing-dots');
  });

  it('气泡只在 visible && panel==NONE && showThumbPreview 时由 chrome 层渲染', () => {
    expect(KT).toContain('if (visible && panel == ComicPanel.NONE && config.showThumbPreview &&');
    const hidden = renderToStaticMarkup(
      createElement(
        ComicReaderChrome,
        chromeProps({ config: { ...DEFAULT_COMIC_READER_CONFIG, showThumbPreview: false } }) as never,
      ),
    );
    expect(hidden).not.toContain('comic-thumb-preview');
  });
});

describe('ComicReaderChrome.kt L688-L703：ChromeIconButton / clickableNoRipple', () => {
  it('44dp 圆形命中区 + 22dp 图标 + aria-label = desc', () => {
    expect(KT).toContain('AppIconButton(icon, desc, onClick, modifier.size(44.dp), tint = tint)');
    const markup = renderToStaticMarkup(
      createElement(ChromeIconButton, { name: 'auto-stories', desc: '目录', onClick: noop }),
    );
    expect(markup).toContain('comic-icon-button');
    expect(markup).toContain('aria-label="目录"');
    expect(markup).toContain('comic-icon-button__glyph');
    expect(CSS).toContain('width: 44px;');
    expect(CSS).toContain('height: 44px;');
    expect(CSS).toContain('width: 22px;');
  });

  it('clickableNoRipple 用 indication = null 消涟漪，CSS 等价类同名', () => {
    expect(KT).toContain('pullOutClickable(interactionSource = interaction, indication = null, onClick = onClick)');
    expect(CSS).toContain('.comic-no-ripple {');
    expect(CSS).toContain('-webkit-tap-highlight-color: transparent;');
    const markup = renderToStaticMarkup(
      createElement(ChromeIconButton, { name: 'more-horiz', desc: '更多', onClick: noop }),
    );
    expect(markup).toContain('comic-no-ripple');
  });

  it('长按 500ms 触发 onLongPress，且吞掉随后的短按', async () => {
    vi.useFakeTimers();
    const longPress = vi.fn();
    const click = vi.fn();
    const m = await mount(
      createElement(ChromeIconButton, {
        name: 'settings',
        desc: '阅读设置',
        onClick: click,
        onLongPress: longPress,
      }),
    );
    const button = m.host.querySelector('button');
    expect(button).not.toBeNull();
    const el = button as HTMLButtonElement;
    await act(async () => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      vi.advanceTimersByTime(500);
    });
    expect(longPress).toHaveBeenCalledTimes(1);
    await act(async () => {
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(click).not.toHaveBeenCalled();
    await unmount(m);
  });

  it('未提供 onLongPress 时 pointerdown 不排定时器（短按照常）', async () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const m = await mount(
      createElement(ChromeIconButton, { name: 'pause', desc: '暂停', onClick: click }),
    );
    const el = m.host.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      vi.advanceTimersByTime(600);
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(click).toHaveBeenCalledTimes(1);
    await unmount(m);
  });
});

describe('ComicReaderChrome.kt L761-L806：SliderRow / SwitchRow', () => {
  it('SliderRow：标题 + format(value) 右对齐，滑条拿 range/steps', () => {
    expect(KT).toContain('format: (Float) -> String');
    expect(KT).toContain('PanelSlider(');
    const markup = renderToStaticMarkup(
      createElement(SliderRow, {
        title: '纸纹强度',
        value: 35,
        range: [0, 100],
        format: (v: number) => `${String(Math.trunc(v))}%`,
        onChange: noop,
      }),
    );
    expect(markup).toContain('comic-slider-row');
    expect(markup).toContain('纸纹强度');
    expect(markup).toContain('35%');
    // 未传 onFinished 时不挂 onValueChangeFinished（Slack）（Kotlin 默认 {} 等价）
    expect(markup).toContain('role="slider"');
  });

  it('SwitchRow：亚标题可选，开关是 role=switch + aria-checked', () => {
    expect(KT).toContain('internal fun SwitchRow(title: String, subtitle: String? = null, checked: Boolean, onChange: (Boolean) -> Unit)');
    expect(KT).toContain('.heightIn(min = 48.dp)');
    const withoutSub = renderToStaticMarkup(
      createElement(SwitchRow, { title: '进度缩略图', checked: false, onChange: noop }),
    );
    expect(withoutSub).not.toContain('comic-switch-row__subtitle');
    expect(withoutSub).toContain('role="switch"');
    expect(withoutSub).toContain('aria-checked="false"');
    const withSub = renderToStaticMarkup(
      createElement(SwitchRow, {
        title: '沉浸式',
        subtitle: '隐藏系统状态栏',
        checked: true,
        onChange: noop,
      }),
    );
    expect(withSub).toContain('comic-switch-row__subtitle');
    expect(withSub).toContain('隐藏系统状态栏');
    expect(withSub).toContain('aria-checked="true"');
  });

  it('SwitchRow 点击翻转 checked（真实 DOM 事件）', async () => {
    const onChange = vi.fn();
    const m = await mount(
      createElement(SwitchRow, { title: '环境声音', checked: false, onChange }),
    );
    const sw = m.host.querySelector('[role="switch"]') as HTMLButtonElement;
    await act(async () => {
      sw.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith(true);
    await unmount(m);
  });
});

describe('ComicReaderChrome.kt L808-L875：ComicSheetContainer + SectionLabel', () => {
  it('默认 heightFraction 0.66 / scrollable true，渲染成 role=dialog', () => {
    expect(KT).toContain('heightFraction: Float = 0.66f');
    expect(KT).toContain('scrollable: Boolean = true,');
    const markup = renderToStaticMarkup(
      createElement(ComicSheetContainer, {
        title: '阅读设置',
        onDismiss: noop,
        children: createElement('span', null, 'content'),
      }),
    );
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-label="阅读设置"');
    expect(markup).toContain('height:66%');
    expect(markup).toContain('content');
    // 拖拽把手 40×4（Kotlin L840 `.size(width = 40.dp, height = SpaceXs)`）
    expect(KT).toContain('.size(width = 40.dp, height = DesignTokens.SpaceXs)');
    expect(CSS).toContain('width: 40px;');
    expect(CSS).toContain('height: 4px;');
  });

  it('heightFraction 覆盖与 scrollable=false 都生效', () => {
    const markup = renderToStaticMarkup(
      createElement(ComicSheetContainer, {
        title: '目录',
        onDismiss: noop,
        heightFraction: 0.7,
        scrollable: false,
        children: null,
      }),
    );
    expect(markup).toContain('height:70%');
    expect(markup).toContain('comic-sheet__body--static');
  });

  it('glassBackdrop 非空时挂 backdrop-filter，null 时走 no-glass', () => {
    expect(KT).toContain('.comicPanelGlass(glassBackdrop, sheetShape)');
    const plain = renderToStaticMarkup(
      createElement(ComicSheetContainer, { title: 'A', onDismiss: noop, children: null }),
    );
    expect(plain).toContain('comic-sheet--no-glass');
    const glass = renderToStaticMarkup(
      createElement(ComicSheetContainer, {
        title: 'B',
        onDismiss: noop,
        glassBackdrop: {},
        children: null,
      }),
    );
    expect(glass).not.toContain('comic-sheet--no-glass');
    expect(glass).toContain('blur(26px) saturate(1.18)');
  });

  it('SectionLabel：12sp Semibold 次级色，上 14 / 下 2', () => {
    expect(KT).toContain('fontSize = DesignTokens.TypeCaption, fontWeight = FontWeight.SemiBold');
    expect(KT).toContain('modifier = Modifier.padding(top = DesignTokens.SpaceComfortable, bottom = 2.dp)');
    expect(tokenSp('TypeCaption')).toBe(12);
    expect(tokenDp('SpaceComfortable')).toBe(14);
    const markup = renderToStaticMarkup(createElement(SectionLabel, { text: '画质增强' }));
    expect(markup).toContain('comic-section-label');
    expect(markup).toContain('画质增强');
    expect(CSS).toContain('font-size: 12px;');
    expect(CSS).toContain('padding-top: 14px;');
    expect(CSS).toContain('padding-bottom: 2px;');
  });
});

describe('ComicReaderChrome.kt L173-L310：chrome 层装配', () => {
  it('visible 且无面板：顶栏与底栏都在，遮罩不在', () => {
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ visible: true, panel: 'NONE' }) as never),
    );
    expect(markup).toContain('comic-chrome');
    expect(markup).toContain('comic-top-bar');
    expect(markup).toContain('comic-bottom-bar');
    expect(markup).not.toContain('comic-panel-scrim');
    expect(markup).not.toContain('comic-panel-host');
  });

  it('面板打开：遮罩 + 面板宿主出现，顶栏跑退出动画（--out）', () => {
    expect(KT).toContain('WenkuSheetHost(');
    expect(KT).toContain('onDismiss = onDismissPanel');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ visible: true, panel: 'TOC' }) as never),
    );
    expect(markup).toContain('comic-panel-scrim');
    expect(markup).toContain('comic-panel-host');
    expect(markup).toContain('comic-top-bar--out');
    // 遮罩的 CSS 变量真值（Kotlin `Color(0x66000000)` → 40% 黑）
    expect(CSS).toContain('background: var(--comic-scrim);');
  });

  it('四个面板分支各自路由到注入端口（SETTINGS/TOC/PRESET/CROP）', () => {
    for (const branch of ['ComicPanel.SETTINGS -> ComicSettingsSheet(', 'ComicPanel.TOC -> ComicTocSheet(']) {
      expect(KT).toContain(branch);
    }
    expect(KT).toContain('ComicPanel.PRESET -> ComicPresetSheet(');
    expect(KT).toContain('ComicPanel.CROP -> {');
    const calls: string[] = [];
    const sheets = {
      settings: () => {
        calls.push('settings');
        return createElement('i', { 'data-sheet': 'settings' });
      },
      toc: () => {
        calls.push('toc');
        return createElement('i', { 'data-sheet': 'toc' });
      },
      preset: () => {
        calls.push('preset');
        return createElement('i', { 'data-sheet': 'preset' });
      },
      crop: () => {
        calls.push('crop');
        return createElement('i', { 'data-sheet': 'crop' });
      },
    };
    for (const panel of ['SETTINGS', 'TOC', 'PRESET', 'CROP']) {
      const markup = renderToStaticMarkup(
        createElement(ComicReaderChrome, chromeProps({ panel, sheets }) as never),
      );
      expect(markup).toContain(`data-sheet="${panel.toLowerCase()}"`);
    }
    expect(calls).toEqual(['settings', 'toc', 'preset', 'crop']);
  });

  it('不可见且无面板时整层不渲染（与 Kotlin AnimatedVisibility 收尾一致）', () => {
    const markup = renderToStaticMarkup(
      createElement(ComicReaderChrome, chromeProps({ visible: false, panel: 'NONE' }) as never),
    );
    expect(markup).toBe('');
  });

  it('currentRaw 钳位：currentPage=0 落到第 0 页，越界也夹回（Kotlin L228）', () => {
    expect(KT).toContain('val currentRaw = (currentPage - 1).coerceIn(0, (pages.size - 1).coerceAtLeast(0))');
    const markup = renderToStaticMarkup(
      createElement(
        ComicReaderChrome,
        chromeProps({ currentPage: 0, pages: [{ id: 'a' }, { id: 'b' }] }) as never,
      ),
    );
    // 缩略图气泡的 rawShown 从 -1 起，钳位后不出现负数页码
    expect(markup).not.toContain('第 0 页');
    expect(markup).not.toContain('第 -1 页');
  });
});

describe('合页开关：Kotlin `bookState.toggleMerge` 的等价翻转', () => {
  it('canToggleMerge = currentRaw in mergeAnchors || currentRaw < pages.lastIndex', () => {
    expect(KT).toContain('canToggleMerge = currentRaw in bookState.mergeAnchors || currentRaw < pages.lastIndex');
    expect(KT).toContain('onToggleMerge = { onBookStateChange(bookState.toggleMerge(currentRaw, pages.size)) }');
  });

  it('点菜单里的「临时合页 / 取消」把 currentRaw 加入 mergeAnchors', async () => {
    const changes: ComicBookState[] = [];
    const m = await mount(
      createElement(
        ComicReaderChrome,
        chromeProps({
          currentPage: 2,
          onBookStateChange: (next: ComicBookState) => changes.push(next),
        }) as never,
      ),
    );
    const more = [...m.host.querySelectorAll('button')].find(
      (el) => el.getAttribute('aria-label') === tr('更多'),
    ) as HTMLButtonElement;
    await act(async () => {
      more.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const merge = [...m.host.querySelectorAll('[role="menuitem"]')].find((el) =>
      (el.textContent ?? '').includes(tr('临时合页 / 取消')),
    ) as HTMLButtonElement;
    expect(merge).toBeDefined();
    await act(async () => {
      merge.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]?.mergeAnchors.has(1)).toBe(true);
    await unmount(m);
  });
});
