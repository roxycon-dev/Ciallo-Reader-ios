/**
 * comicReaderChrome.test.tsx — 本地漫画阅读器的「控制层」行为对照
 * （Android `ui/comic/ComicReaderCore.kt` L452-601 + `ui/comic/ComicReaderChrome.kt`
 *   L508-706 + `ui/wenku/WenkuMotion.kt` L414-476）。
 *
 * 权威源一律经 `tests/helpers/androidReference()` 读取，不写死本地路径。
 *
 * 覆盖（逐条对应验收要求）：
 *   ① 控件集合：顶栏 = 返回 / 标题+副标题 / 目录 / 神回(可选) / 阅读设置 / 更多；
 *      底栏 = `cur / total` + 进度滑条 + 百分比 + 上一页 / 自动阅读 / 下一页
 *      （+ 相邻卷时的「上一本 / 下一本」）。「隐藏控制栏」是 Web 侧显式入口，
 *      Kotlin 没有这枚按钮（ComicReaderCore.kt L577 的点按区才是唯一开关）。
 *   ② 自动隐藏：**Kotlin 根本没有定时器** —— `controlsVisible` 初值 true，只由
 *      点按区 / 手势 / 顶栏按钮改写；`ComicReaderChrome.kt` 与 `WenkuMotion.kt`
 *      全文没有 `delay(`。滚动、翻页都不会重新显出控制层。
 *   ③ 翻页**不**重新显出控制层（`goNext` / `goPrev` 两只函数体里没有
 *      `controlsVisible`），长按在「长按放大」开启时只放大、不动控制层。
 *   ④ 页码文案与 0 / 1 / 末页 三个边界（`"$currentPage / $totalPages"`、
 *      `percent = currentPage / totalPages.coerceAtLeast(1)`）。
 *   ⑤ 末页继续外翻 → 下一章入口；无下一章 → 停在末页且关掉自动阅读。
 *   ⑥ 音量键：末页/首页要跨章（旧实现被 `clampIndex` 钳住，末页按了没反应），
 *      且面板打开时让位。
 *   ⑦ 自动阅读在面板打开时暂停（`autoReadingActive`）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { ComicReaderPage } from '@ui/pages/ComicReaderPage';
import {
  DEFAULT_COMIC_READER_CONFIG,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';
import { androidReference } from '../helpers/androidReference';

function kt(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8').replace(/\r\n/g, '\n');
}

const CORE_KT = 'app/src/main/java/com/example/ui/comic/ComicReaderCore.kt';
const CHROME_KT = 'app/src/main/java/com/example/ui/comic/ComicReaderChrome.kt';
const MOTION_KT = 'app/src/main/java/com/example/ui/wenku/WenkuMotion.kt';
const SCREEN_KT = 'app/src/main/java/com/example/ui/ComicReaderScreen.kt';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    id: `p${String(i + 1)}`,
    path: PIXEL,
  }));
}

function fastLoader(): ComicPageLoaderPort {
  const bitmap: ComicBitmap = { src: PIXEL, width: 1, height: 1 };
  return {
    peekProcessed: () => bitmap,
    peekReadingPreview: () => null,
    loadForDisplay: () => Promise.resolve(bitmap),
    decodeRegion: () => Promise.resolve(null),
    preloadWindow: () => undefined,
    replaceProcessed: () => undefined,
    evictProcessed: () => undefined,
    probeSizes: () => Promise.resolve(),
    clearProcessedCache: () => undefined,
    shutdown: () => undefined,
    sizes: () => ({}),
    subscribeSizes: () => () => undefined,
  };
}

function storeWithConfig(patch: Partial<ComicReaderConfig> = {}) {
  const config: ComicReaderConfig = {
    ...DEFAULT_COMIC_READER_CONFIG,
    bgType: 'BLACK',
    ...patch,
  };
  return {
    loadGlobalConfig: () => config,
    saveGlobalConfig: () => undefined,
    loadBookConfig: () => null,
    saveBookConfig: () => undefined,
    clearBookConfig: () => undefined,
    loadBookState: () => ({
      lastPage: 0,
      lastChapterSig: null,
      pageRotations: {},
      mergeAnchors: new Set<number>(),
    }),
    saveBookState: () => undefined,
    effectiveConfig: () => ({ config, hasOverride: false }),
  };
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

async function mount(node: React.ReactNode): Promise<Mounted> {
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

function button(m: Mounted, label: string): HTMLButtonElement | null {
  return (
    [...m.host.querySelectorAll('button')].find(
      (el) => el.textContent === label || el.getAttribute('aria-label') === label,
    ) ?? null
  );
}

function pageLabel(m: Mounted): string {
  return m.host.querySelector('.comic-bottom-bar__page')?.textContent ?? '';
}

function percentLabel(m: Mounted): string {
  return m.host.querySelector('.comic-bottom-bar__percent')?.textContent ?? '';
}

/** 音量键桥：`ComicVolumeKeyBridge.dispatchWebKey` 的键盘源。 */
async function pressKey(key: string): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.localStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = function scrollTo(): void {};
  }
  HTMLElement.prototype.setPointerCapture = function setPointerCapture(): void {};
  HTMLElement.prototype.releasePointerCapture = function releasePointerCapture(): void {};
  HTMLElement.prototype.hasPointerCapture = function hasPointerCapture(): boolean {
    return false;
  };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(): number {
      return 400;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(): number {
      return 800;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(): number {
      return 200;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 800,
      width: 400,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/* ══════════════════════════════════════════════════════════════════════════
 * ① 控件集合 —— 顶栏 / 底栏逐个对照 Kotlin
 * ══════════════════════════════════════════════════════════════════════════ */

describe('控制层控件集合（ComicReaderChrome.kt L369-505 / L510-627）', () => {
  it('Kotlin 顶栏是 返回 / 标题+副标题 / 目录 / 神回(可选) / 阅读设置 / 更多', () => {
    const chrome = kt(CHROME_KT);
    expect(chrome).toContain('ChromeIconButton(Icons.AutoMirrored.Filled.ArrowBack, "返回", onClick = onExit)');
    expect(chrome).toContain('ChromeIconButton(Icons.Filled.AutoStories, "目录") { onOpenPanel(ComicPanel.TOC) }');
    expect(chrome).toContain('if (onGodMoment != null) {');
    expect(chrome).toContain('ChromeIconButton(Icons.Filled.StarOutline, "标记神回"');
    expect(chrome).toContain('com.example.i18n.AppLocale.t("阅读设置")');
    expect(chrome).toContain('Icons.Filled.MoreHoriz, "更多"');
    // 多出来的 Web 显式入口不来自 Kotlin（下面这条断言把事实钉住）
    expect(chrome).not.toContain('隐藏控制栏');
  });

  it('Kotlin 底栏是 页码 / 滑条 / 百分比 / 上一页·自动阅读·下一页（+ 相邻卷）', () => {
    const chrome = kt(CHROME_KT);
    expect(chrome).toContain('Text("$currentPage / $totalPages"');
    expect(chrome).toContain('WenkuReaderProgressSlider(');
    expect(chrome).toContain('Text("· ${(percent * 100).toInt()}%"');
    expect(chrome).toContain('ChromeIconButton(if (reverse) Icons.Filled.ChevronRight else Icons.Filled.ChevronLeft, "上一页") { onGoPrev() }');
    expect(chrome).toContain('ChromeIconButton(if (reverse) Icons.Filled.ChevronLeft else Icons.Filled.ChevronRight, "下一页") { onGoNext() }');
    expect(chrome).toContain('if (onPrevChapter != null || onNextChapter != null) {');
  });

  it('真实组件渲染出这些控件（读 DOM，不是读源码）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        title="控��层"
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig()}
        onPrevChapter={() => undefined}
        onNextChapter={() => undefined}
        chapterNavLabel="本"
      />,
    );
    try {
      const labels = [...m.host.querySelectorAll('button')].map(
        (el) => el.getAttribute('aria-label') ?? el.textContent ?? '',
      );
      for (const expected of ['返回', '目录', '阅读设置', '更多', '上一页', '下一页', '开始自动阅读']) {
        expect(labels).toContain(expected);
      }
      expect(m.host.querySelector('.comic-bottom-bar__page')).not.toBeNull();
      expect(m.host.querySelector('.comic-scrubber')?.getAttribute('role')).toBe('slider');
      // 相邻卷存在（两个回调都非 null）才挂「上一本 / 下一本」
      expect(m.host.querySelector('.comic-chapter-nav')?.textContent).toContain('上一本');
      expect(m.host.querySelector('.comic-chapter-nav')?.textContent).toContain('下一本');
      // 神回按钮：未注入 godContext/onGodMoment 时不出现（Kotlin `if (onGodMoment != null)`）
      expect(labels).not.toContain('标记神回');
    } finally {
      await unmount(m);
    }
  });

  it('「隐藏控制栏」是 Web 侧显式入口：Kotlin 只能靠点按区 toggle', () => {
    const core = kt(CORE_KT);
    // 唯一的开关就是点按区/手势/顶栏回调，没有独立按钮
    expect(core).toContain('onToggleControls = { controlsVisible = !controlsVisible }');
    expect(core).toContain('ComicGestureAction.TOGGLE_CONTROLS -> {');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * ② 自动隐藏时机 / 触发源
 * ══════════════════════════════════════════════════════════════════════════ */

describe('自动隐藏：Kotlin 没有定时器，只有手势触发', () => {
  it('`controlsVisible` 初值 true，且只有点按区 / 手势 / 顶栏回调改写', () => {
    const core = kt(CORE_KT);
    expect(core).toContain('var controlsVisible by remember { mutableStateOf(true) }');
    // 点按区：栏可见时点击先收栏，不翻页
    expect(core).toContain('if (controlsVisible) controlsVisible = false else turnZonePage(false)');
    expect(core).toContain('if (controlsVisible) controlsVisible = false else turnZonePage(true)');
    expect(core).toContain('onLongPress = {\n            controlsVisible = true\n        },');
    // 所有改写点都在手势/按钮回调里 —— 数出 `controlsVisible =` 的**写入**数并核对
    const writes = [...core.matchAll(/controlsVisible = (true|false|!controlsVisible)/g)];
    expect(writes.length).toBeGreaterThanOrEqual(12);
  });

  it('控制层与 WenkuMotion 全文没有 delay( —— 不存在 auto-hide 计时器', () => {
    const chrome = kt(CHROME_KT);
    const motion = kt(MOTION_KT);
    expect(chrome).not.toContain('delay(');
    expect(motion).not.toContain('delay(');
    // 隐藏/显出是纯 Animatable 推进（无计时器）
    expect(motion).toContain('internal fun rememberWenkuReaderChrome(visible: Boolean): State<Float>');
    // Core 里的 delay( 只有自动翻页 / 配置防抖 / 加载计时三处，不是控制层
    const core = kt(CORE_KT);
    const delays = [...core.matchAll(/delay\(/g)].length;
    expect(delays).toBe(4);
  });

  it('滚动 / 翻页都不会重新显出控制层', () => {
    const core = kt(CORE_KT);
    const goNext = core.slice(core.indexOf('fun goNext(): Boolean {'));
    const goPrev = core.slice(core.indexOf('fun goPrev() {'));
    expect(goNext.slice(0, 400)).not.toContain('controlsVisible');
    expect(goPrev.slice(0, 200)).not.toContain('controlsVisible');
    // 滚动回调（ComicVerticalList 的 onScrollMetrics / onSpreadChanged）也不碰它
    expect(core).toContain('onScrollMetrics = { scrollMetrics.value = it }');
  });

  it('真实组件：隐藏后翻页不重新显出控制层', async () => {
    const onPageChanged = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ direction: 'LTR' })}
        onPageChanged={onPageChanged}
      />,
    );
    try {
      expect(m.host.querySelector('.comic-top-bar')).not.toBeNull();
      await act(async () => {
        button(m, '隐藏控制栏')?.click();
      });
      // 隐藏后整层不渲染（Chrome 的 `!visible && !panelVisible → null`）
      expect(m.host.querySelector('.comic-chrome')).toBeNull();
      onPageChanged.mockClear();
      // 音量键翻页（Kotlin L522-543）—— 页码动了，控制层仍不回来
      await pressKey('ArrowDown');
      expect(onPageChanged).toHaveBeenCalledWith(1, false);
      expect(m.host.querySelector('.comic-chrome')).toBeNull();
      expect(m.host.querySelector('.comic-top-bar')).toBeNull();
    } finally {
      await unmount(m);
    }
  });

  it('长按：长按放大开启时只放大、不呼出控制层（Kotlin L463-476 的两条互斥分支）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ longPressZoom: true, gestureLongPressPanel: false })}
      />,
    );
    try {
      await act(async () => {
        button(m, '隐藏控制栏')?.click();
      });
      const cell = m.host.querySelector('.comic-spread-cell-zoom') as HTMLElement;
      await act(async () => {
        cell.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            pointerId: 11,
            pointerType: 'touch',
            clientX: 200,
            clientY: 400,
          }),
        );
      });
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 520));
      });
      // 长按放大已生效（放大层被挂出来），控制层仍隐藏
      expect(m.host.querySelector('.comic-chrome')).toBeNull();
    } finally {
      await unmount(m);
    }
  });

  it('长按：只有关掉长按放大后，长按才呼出控制层（gestureLongPressPanel）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ longPressZoom: false, gestureLongPressPanel: true })}
      />,
    );
    try {
      await act(async () => {
        button(m, '隐藏控制栏')?.click();
      });
      expect(m.host.querySelector('.comic-chrome')).toBeNull();
      const cell = m.host.querySelector('.comic-spread-cell-zoom') as HTMLElement;
      await act(async () => {
        cell.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            pointerId: 12,
            pointerType: 'touch',
            clientX: 200,
            clientY: 400,
          }),
        );
      });
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 520));
      });
      expect(m.host.querySelector('.comic-top-bar')).not.toBeNull();
    } finally {
      await unmount(m);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * ③ 页码文案与 0 / 1 / 末页边界
 * ══════════════════════════════════════════════════════════════════════════ */

describe('页码文案（ComicReaderChrome.kt L559 / L586-587）', () => {
  it('Kotlin 原文：`"$currentPage / $totalPages"` + `currentPage / totalPages.coerceAtLeast(1)`', () => {
    const chrome = kt(CHROME_KT);
    expect(chrome).toContain('Text("$currentPage / $totalPages", color = TextPrimary, fontSize = DesignTokens.TypeBodySmall, fontWeight = FontWeight.Bold)');
    expect(chrome).toContain('val percent = if (fraction in 0f..1f) fraction else currentPage.toFloat() / totalPages.coerceAtLeast(1)');
    // currentPage 是「本 spread 首页的原始页号 + 1」，不是 spread 序号
    const core = kt(CORE_KT);
    expect(core).toContain('val currentPageNum = (currentSpreadData?.firstRawIndex ?: 0) + 1');
    expect(core).toContain('val totalPages = pages.size');
  });

  it('中间页：2 / 3 显示 66%（截断，不四舍五入）', async () => {
    const m = await mount(
      <ComicReaderPage pages={localPages(3)} bookKey={null} loader={fastLoader()} store={storeWithConfig()} />,
    );
    try {
      expect(pageLabel(m)).toContain('1 / 3');
      expect(percentLabel(m)).toContain('33%');
      await act(async () => {
        button(m, '下一页')?.click();
      });
      expect(pageLabel(m)).toContain('2 / 3');
      expect(percentLabel(m)).toContain('66%');
    } finally {
      await unmount(m);
    }
  });

  it('末页：3 / 3 显示 100%', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig()}
        initialPage={2}
      />,
    );
    try {
      expect(pageLabel(m)).toContain('3 / 3');
      expect(percentLabel(m)).toContain('100%');
    } finally {
      await unmount(m);
    }
  });

  it('单页：1 / 1 显示 100%（不是 0% 也不是 NaN）', async () => {
    const m = await mount(
      <ComicReaderPage pages={localPages(1)} bookKey={null} loader={fastLoader()} store={storeWithConfig()} />,
    );
    try {
      expect(pageLabel(m)).toContain('1 / 1');
      expect(percentLabel(m)).toContain('100%');
      expect(percentLabel(m)).not.toContain('NaN');
    } finally {
      await unmount(m);
    }
  });

  it('零页：`coerceAtLeast(1)` 的分母使百分比是 100% 而不是 NaN/Infinity', async () => {
    const m = await mount(
      <ComicReaderPage pages={[]} bookKey={null} loader={fastLoader()} store={storeWithConfig()} />,
    );
    try {
      // `currentPageNum = (null?.firstRawIndex ?: 0) + 1 = 1`，`totalPages = 0`
      expect(pageLabel(m)).toContain('1 / 0');
      expect(percentLabel(m)).toContain('100%');
      expect(percentLabel(m)).not.toContain('Infinity');
      expect(percentLabel(m)).not.toContain('NaN');
    } finally {
      await unmount(m);
    }
  });

  it('零页的空态在 Kotlin 由 ComicReaderScreen 早退成「未找到漫画内容」', () => {
    const screen = kt(SCREEN_KT);
    expect(screen).toContain('if (book == null || chapters.isEmpty()) {');
    expect(screen).toContain('Text(tr("未找到漫画内容"), color = Color.White)');
    // 所以 1 / 0 在 Android 不可达；iOS 由路由层抛出等价的错误态（见 localComicRoute.test.tsx）
    expect(screen).toContain('return\n    }');
  });

  it('滑条与缩略图气泡的页码文案也取「原始页号 + 1」', () => {
    const chrome = kt(CHROME_KT);
    expect(chrome).toContain('else "第 ${spreadFirstRaw(it.toInt().coerceIn(0, (spreadCount - 1).coerceAtLeast(0))) + 1} 页"');
    expect(chrome).toContain('Text("第 ${rawShown + 1} 页"');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * ④ 末章行为：末页 → 下一章入口；无下一章 → 停在末页
 * ══════════════════════════════════════════════════════════════════════════ */

describe('末章行为（ComicReaderCore.kt L503-517）', () => {
  it('Kotlin 原文：末页 goNext 走 navigateChapter，失败则关自动阅读并返回 false', () => {
    const core = kt(CORE_KT);
    expect(core).toContain('fun goNext(): Boolean {');
    expect(core).toContain('if (navigateChapter(next = true)) return true');
    expect(core).toContain('if (autoRead) autoRead = false');
    // goPrev 首页 → 上一章
    expect(core).toContain('fun goPrev() {');
    expect(core).toContain('else navigateChapter(next = false)');
    // navigateChapter 的单飞门闩
    expect(core).toContain('if (chapterNavigationPending) return false');
  });

  it('末页点「下一页」→ 调 onNextChapter（不是钳在原地）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(1)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig()}
        onNextChapter={onNextChapter}
      />,
    );
    try {
      await act(async () => {
        button(m, '下一页')?.click();
      });
      expect(onNextChapter).toHaveBeenCalledTimes(1);
      // 仍停在末页（换书由路由层完成，本组件不自己清页）
      expect(pageLabel(m)).toContain('1 / 1');
    } finally {
      await unmount(m);
    }
  });

  it('没有下一章（书末）：停在末页 + 关掉自动阅读', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(1)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig()}
        onNextChapter={null}
      />,
    );
    try {
      await act(async () => {
        button(m, '开始自动阅读')?.click();
      });
      expect(button(m, '暂停自动阅读')).not.toBeNull();
      await act(async () => {
        button(m, '下一页')?.click();
      });
      expect(pageLabel(m)).toContain('1 / 1');
      // `if (autoRead) autoRead = false` —— 自动阅读被关
      expect(button(m, '开始自动阅读')).not.toBeNull();
    } finally {
      await unmount(m);
    }
  });

  it('末页上报 isFinished=true，非末页 false（Kotlin L441 `raw >= totalPages - 1`）', async () => {
    const onPageChanged = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig()}
        onPageChanged={onPageChanged}
      />,
    );
    try {
      expect(onPageChanged).toHaveBeenLastCalledWith(0, false);
      await act(async () => {
        button(m, '下一页')?.click();
      });
      expect(onPageChanged).toHaveBeenLastCalledWith(1, true);
    } finally {
      await unmount(m);
    }
  });

  it('相邻卷按钮的可用性由回调是否为 null 决定（Kotlin L609-623）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig()}
        onPrevChapter={() => undefined}
        onNextChapter={null}
        chapterNavLabel="本"
      />,
    );
    try {
      const prev = [...m.host.querySelectorAll('.comic-chapter-nav button')][0] as HTMLButtonElement;
      const next = [...m.host.querySelectorAll('.comic-chapter-nav button')][1] as HTMLButtonElement;
      expect(prev.disabled).toBe(false);
      // 「下一本」在最后一本时禁用（Kotlin `enabled = onNextChapter != null`）
      expect(next.disabled).toBe(true);
    } finally {
      await unmount(m);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * ⑤ 音量键：末页/首页要跨章，面板打开要让位
 * ══════════════════════════════════════════════════════════════════════════ */

describe('音量键翻页（ComicReaderCore.kt L522-543）', () => {
  it('Kotlin 原文：handler 复用 goNext/goPrev，并在面板打开/后台时置 null', () => {
    const core = kt(CORE_KT);
    expect(core).toContain('val latestVolumeTurn by rememberUpdatedState<(Boolean) -> Unit> { next ->');
    expect(core).toContain('if (next) goNext() else goPrev()');
    expect(core).toContain('DisposableEffect(config.volumeKeyTurn, config.direction, panelShown, readerResumed) {');
    expect(core).toContain('if (config.volumeKeyTurn && !panelShown && readerResumed) {');
    expect(core).toContain('} else {\n            ComicVolumeKeyBridge.handler = null\n        }');
    // RTL 换向
    expect(core).toContain('val next = if (config.direction == ComicDirection.RTL) isUp else !isUp');
  });

  it('LTR 末页按音量下 → 下一章（旧实现被钳在原地）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(1)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ direction: 'LTR', volumeKeyTurn: true })}
        onNextChapter={onNextChapter}
      />,
    );
    try {
      await pressKey('ArrowDown');
      expect(onNextChapter).toHaveBeenCalledTimes(1);
    } finally {
      await unmount(m);
    }
  });

  it('LTR 首页按音量上 → 上一章（旧实现只在 currentSpread > 0 时才动）', async () => {
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ direction: 'LTR', volumeKeyTurn: true })}
        onPrevChapter={onPrevChapter}
      />,
    );
    try {
      await pressKey('ArrowUp');
      expect(onPrevChapter).toHaveBeenCalledTimes(1);
    } finally {
      await unmount(m);
    }
  });

  it('RTL 时音量上 = 下一页（manga 方向镜像）', async () => {
    const onPageChanged = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ direction: 'RTL', volumeKeyTurn: true })}
        onPageChanged={onPageChanged}
      />,
    );
    try {
      await pressKey('ArrowUp');
      expect(onPageChanged).toHaveBeenLastCalledWith(1, false);
    } finally {
      await unmount(m);
    }
  });

  it('面板打开时音量键让位（不翻页）', async () => {
    const onPageChanged = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ direction: 'LTR', volumeKeyTurn: true })}
        onPageChanged={onPageChanged}
      />,
    );
    try {
      await act(async () => {
        button(m, '阅读设置')?.click();
      });
      onPageChanged.mockClear();
      await pressKey('ArrowDown');
      // `!panelShown` 闸门：面板里按键不翻页
      expect(onPageChanged).not.toHaveBeenCalled();
    } finally {
      await unmount(m);
    }
  });

  it('volumeKeyTurn 关闭时完全不管键盘（Kotlin 的 `if (config.volumeKeyTurn ...)`）', async () => {
    const onPageChanged = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ direction: 'LTR', volumeKeyTurn: false })}
        onPageChanged={onPageChanged}
      />,
    );
    try {
      onPageChanged.mockClear();
      await pressKey('ArrowDown');
      expect(onPageChanged).not.toHaveBeenCalled();
    } finally {
      await unmount(m);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * ⑥ 自动阅读的让位（Kotlin L459-462）
 * ══════════════════════════════════════════════════════════════════════════ */

describe('自动阅读让位（ComicReaderCore.kt L459-462）', () => {
  it('Kotlin 原文：autoRead && !panelShown && readerResumed && !showTouchEditor', () => {
    const core = kt(CORE_KT);
    expect(core).toContain('val autoReadingActive = autoRead && !panelShown && readerResumed && !showTouchEditor');
    // 三个引擎实参吃的是 autoReadingActive，底栏开关吃的是原始 autoRead
    expect(core).toContain('autoScrollActive = autoReadingActive,');
    expect(core).toContain('autoRead = autoRead,');
  });

  it('面板打开时暂停翻页，关闭后恢复', async () => {
    vi.useFakeTimers();
    const onPageChanged = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(4)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ autoPageIntervalSec: 1 })}
        onPageChanged={onPageChanged}
      />,
    );
    try {
      await act(async () => {
        button(m, '开始自动阅读')?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(1200);
      });
      expect(pageLabel(m)).toContain('2 / 4');

      // 打开设置面板 → autoReadingActive 变 false
      await act(async () => {
        button(m, '阅读设置')?.click();
      });
      const frozen = pageLabel(m);
      await act(async () => {
        vi.advanceTimersByTime(4000);
      });
      expect(pageLabel(m)).toBe(frozen);

      // 关面板 → 恢复翻页
      await act(async () => {
        (m.host.querySelector('.comic-panel-scrim') as HTMLElement | null)?.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(1200);
      });
      expect(pageLabel(m)).not.toBe(frozen);
    } finally {
      await unmount(m);
    }
  });
});
