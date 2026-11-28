/**
 * comicReaderPage2ChromeChapterEnd.test.tsx — 漫画阅读页「控制层显隐 / 页码文案 / 章末行为」
 * 的 Kotlin 对拍（第 77 轮）。
 *
 * 权威源一律经 `tests/helpers/androidReference()` 真读，不抄文档：
 *   `ComicReaderScreen.kt`   本地漫画路由入口（L51-61 早退 / L71-76 页与起始页 / L100-107 相邻卷 /
 *                            L118-125 bookKey · chapterNavLabel · 回调接线）
 *   `ComicReaderCore.kt`     控制层状态机（L453 初值 / L553-599 手势与点按区 / L934-961 分区编辑器）
 *                            与章末翻页（L503-517）
 *   `ComicReaderChrome.kt`   页码文案（L559 `"$currentPage / $totalPages"` / L586-587 百分比）
 *
 * 覆盖：
 *   ① Kotlin 原文：`controlsVisible` 初值 true，全部改写点都是**手势/回调**，
 *      没有任何 `LaunchedEffect(...controlsVisible...)` —— 也就是**没有自动隐藏定时器**
 *   ② 渲染行为：进入即可见；点「上一页侧」先隐藏栏（不翻页）；隐藏后再点才翻页
 *   ③ 隐藏后不会自己回来（翻页 / 等时间都不回来）；打开目录面板时上下栏让位、关闭后回来
 *   ④ 页码文案逐字：`1 / 3` + `· 33%`，翻一页变 `2 / 3` + `· 66%`
 *   ⑤ 章末：末页「下一页」外翻到相邻卷（不钳在原地）；没有下一卷时停在末页并关掉自动阅读
 *
 * 环境：没有 `@testing-library/react`，沿用 tests/unit 的 `react-dom/client` + `act` 写法；
 * jsdom 不实现滚动 API / 排版，故补齐最小桩（与 comicReaderPage.test.tsx 同一套）。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { androidReference } from '../helpers/androidReference';
import { ComicReaderPage } from '@ui/pages/ComicReaderPage';
import {
  DEFAULT_COMIC_READER_CONFIG,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: vi.fn(() => null),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/* ══════════════════════════════════════════════════════════════════════
 * Kotlin 原文（androidReference 真读）
 * ══════════════════════════════════════════════════════════════════════ */

const kt = (rel: string): string =>
  // Kotlin 快照是 CRLF；统一成 LF，多行锚点才能逐字比对。
  readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8').replace(/\r\n/g, '\n');

/** 本地漫画路由入口（145 行）。 */
const SCREEN_KT = kt('ui/ComicReaderScreen.kt');
/** 统一阅读引擎（2445 行）。 */
const CORE_KT = kt('ui/comic/ComicReaderCore.kt');
/** 控制层 + 面板调度（875 行）。 */
const CHROME_KT = kt('ui/comic/ComicReaderChrome.kt');

/** 本页源码：用来断言「Web 侧也真的没有自动隐藏定时器」。 */
const PAGE_TS = readFileSync(
  androidReference('../IOS/src/ui/pages/ComicReaderPage.tsx'),
  'utf8',
);

/* ══════════════════════════════════════════════════════════════════════
 * 挂载环境
 * ══════════════════════════════════════════════════════════════════════ */

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    // Android `ComicPageRef.Local(id = "b${it.bookId}_c${it.id}", path = it.content)`
    id: `b7_c${String(i + 1)}`,
    path: PIXEL,
  }));
}

function fastLoader(bitmap: ComicBitmap = { src: PIXEL, width: 1, height: 1 }): ComicPageLoaderPort {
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

function storeWithConfig(patch: Partial<ComicReaderConfig>) {
  const config: ComicReaderConfig = { ...DEFAULT_COMIC_READER_CONFIG, ...patch };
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

beforeEach(() => {
  document.body.innerHTML = '';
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
  if (typeof Element.prototype.scrollBy !== 'function') {
    Element.prototype.scrollBy = function scrollBy(): void {};
  }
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
  vi.unstubAllGlobals();
});

function barButton(m: Mounted, label: string): HTMLButtonElement | undefined {
  return [...m.host.querySelectorAll('.comic-bottom-bar button')].find(
    (el) => el.textContent === label || el.getAttribute('aria-label') === label,
  ) as HTMLButtonElement | undefined;
}

function pageIndicator(m: Mounted): string {
  return m.host.querySelector('.comic-bottom-bar__page')?.textContent ?? '';
}

function percentText(m: Mounted): string {
  return m.host.querySelector('.comic-bottom-bar__percent')?.textContent ?? '';
}

/**
 * 控制层是否可见。
 *
 * Web 侧用 CSS 等价 `AnimatedVisibility`：可见 = `comic-top-bar`；不可见 = 加 `--out`
 * （跑退出动画）；「隐藏且无面板」时整个 chrome 层直接不渲染（`comicReaderChrome.tsx`
 * 的 early return）。三种状态都算「不可见」。
 */
function chromeVisible(m: Mounted): boolean {
  const top = m.host.querySelector('.comic-top-bar');
  return top !== null && !top.classList.contains('comic-top-bar--out');
}

/** 双击判定窗口（`DOUBLE_TAP_TOLERANCE_MS = 300`）。 */
async function waitPastDoubleTap(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 340));
  });
}

/** 在翻页区点一下（clientX/clientY 为视口坐标）。 */
async function tap(m: Mounted, clientX: number, clientY: number): Promise<void> {
  const cell = m.host.querySelector('.comic-spread-cell-zoom') as HTMLElement;
  if (cell === null) throw new Error('找不到翻页区');
  await act(async () => {
    cell.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, clientX, clientY }),
    );
    cell.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 9, clientX, clientY }),
    );
  });
}

/* ══════════════════════════════════════════════════════════════════════
 * ① Kotlin 原文锚点
 * ══════════════════════════════════════════════════════════════════════ */

describe('Kotlin 原文锚点（androidReference 读取）', () => {
  it('控制层状态机：初值 true，全部改写点都是手势/回调，没有「定时隐藏」', () => {
    // L453 `var controlsVisible by remember { mutableStateOf(true) }` —— 进入阅读即显示
    expect(CORE_KT).toContain('var controlsVisible by remember { mutableStateOf(true) }');
    // L558 分区滑动 CONTROLS：翻转，且「关掉的那一刻」才收面板
    expect(CORE_KT).toContain(
      'TouchAction.CONTROLS -> { controlsVisible = !controlsVisible; if (!controlsVisible) panel = ComicPanel.NONE }',
    );
    // L571 / L574 点按 PREV/NEXT：栏可见时**先隐藏栏，不翻页**
    expect(CORE_KT).toContain('if (controlsVisible) controlsVisible = false else turnZonePage(false)');
    expect(CORE_KT).toContain('if (controlsVisible) controlsVisible = false else turnZonePage(true)');
    // L587 长按呼出
    expect(CORE_KT).toContain('onLongPress = {\n            controlsVisible = true\n        }');
    // 没有任何 effect 以 controlsVisible 为键 —— 也就不存在「N 秒后自动隐藏」
    expect(CORE_KT).not.toMatch(/LaunchedEffect\([^)]*controlsVisible/);
    expect(CORE_KT).not.toMatch(/DisposableEffect\([^)]*\)[\s\S]{0,200}?controlsVisible = false/);
    // 本页同样没有：`setControlsVisible(false)` 只出现在手势 / 分区编辑器回调里
    expect(PAGE_TS).not.toMatch(/setTimeout\([^)]*setControlsVisible\(false\)/);
    expect(PAGE_TS).not.toMatch(/setControlsVisible\(false\);\s*\}, \d+\)/);
  });

  it('页码文案：`"$currentPage / $totalPages"` + `"· ${(percent * 100).toInt()}%"`', () => {
    expect(CHROME_KT).toContain(
      'Text("$currentPage / $totalPages", color = TextPrimary, fontSize = DesignTokens.TypeBodySmall, fontWeight = FontWeight.Bold)',
    );
    expect(CHROME_KT).toContain(
      'val percent = if (fraction in 0f..1f) fraction else currentPage.toFloat() / totalPages.coerceAtLeast(1)',
    );
    expect(CHROME_KT).toContain('Text("· ${(percent * 100).toInt()}%", color = TextSecondary,');
  });

  it('章末：末页 goNext 外翻到相邻卷，失败时关掉自动阅读并返回 false', () => {
    expect(CORE_KT).toContain('if (currentSpread < spreadCount - 1) {');
    expect(CORE_KT).toContain('if (navigateChapter(next = true)) return true');
    expect(CORE_KT).toContain('if (autoRead) autoRead = false');
    // 首页对称：`if (currentSpread > 0) currentSpread-- else navigateChapter(next = false)`
    expect(CORE_KT).toContain('if (currentSpread > 0) currentSpread--');
    expect(CORE_KT).toContain('else navigateChapter(next = false)');
  });

  it('本地入口：chapterNavLabel = "本"、bookKey = local_<id>、toc 空、currentChapterIndex = -1', () => {
    expect(SCREEN_KT).toContain('bookKey = "local_${book.id}"');
    expect(SCREEN_KT).toContain('chapterNavLabel = "本"');
    expect(SCREEN_KT).toContain('toc = emptyList()');
    expect(SCREEN_KT).toContain('currentChapterIndex = -1');
    expect(SCREEN_KT).toContain('onJumpToChapter = null');
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ② 显隐 + 自动隐藏
 * ══════════════════════════════════════════════════════════════════════ */

describe('控制层显隐（Kotlin L453 / L558 / L571-587）', () => {
  it('进入阅读即显示；没有定时器把它收走（等 1.2 秒仍在）', async () => {
    const m = await mount(
      <ComicReaderPage pages={localPages(3)} loader={fastLoader()} store={storeWithConfig({})} />,
    );
    try {
      expect(chromeVisible(m)).toBe(true);
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
      });
      expect(chromeVisible(m)).toBe(true);
    } finally {
      await unmount(m);
    }
  });

  it('栏可见时点「上一页侧」= 先隐藏栏（不翻页）；隐藏后再点才翻页', async () => {
    const onPrevChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(1)}
        loader={fastLoader()}
        store={storeWithConfig({})}
        onPrevChapter={onPrevChapter}
      />,
    );
    try {
      // 默认 direction = RTL：右侧三分之一 = 逻辑上一页侧
      await tap(m, 390, 400);
      expect(chromeVisible(m)).toBe(false);
      expect(onPrevChapter).not.toHaveBeenCalled();
      await waitPastDoubleTap();
      await tap(m, 390, 400);
      expect(onPrevChapter).toHaveBeenCalledTimes(1);
    } finally {
      await unmount(m);
    }
  });

  it('翻页后不会自己重新显出控制层（Kotlin 只在手势里置 true）', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(1)}
        loader={fastLoader()}
        store={storeWithConfig({})}
        onNextChapter={onNextChapter}
      />,
    );
    try {
      await tap(m, 390, 400); // 右侧 = 上一页侧：先隐藏栏
      expect(chromeVisible(m)).toBe(false);
      await waitPastDoubleTap();
      // 左侧 = 下一页侧（RTL 镜像）：这一下真翻页
      await tap(m, 4, 400);
      expect(onNextChapter).toHaveBeenCalledTimes(1);
      expect(chromeVisible(m)).toBe(false);
    } finally {
      await unmount(m);
    }
  });

  it('打开设置面板时上下栏让位（panel != NONE），关闭后控制层回到可见', async () => {
    const m = await mount(
      <ComicReaderPage pages={localPages(3)} loader={fastLoader()} store={storeWithConfig({})} />,
    );
    try {
      const settings = [...m.host.querySelectorAll('button')].find((el) => el.textContent === '设置');
      expect(settings).toBeDefined();
      await act(async () => {
        settings?.click();
      });
      // 面板真的开了（ComicReaderChrome.kt L269-307 的 when(panel) → ComicSettingsSheet）
      expect(m.host.querySelector('.cmcs-sheet--settings')).not.toBeNull();
      // Kotlin `AnimatedVisibility(visible && panel == ComicPanel.NONE)` —— 面板打开时上下栏让位
      expect(chromeVisible(m)).toBe(false);
      expect(
        m.host.querySelector('.comic-bottom-bar')?.classList.contains('comic-bottom-bar--out'),
      ).toBe(true);
      // 点遮罩关闭面板（Kotlin L248-260 的遮罩 clickableNoRipple(onDismissPanel)）
      const overlay = m.host.querySelector('.cmcs-overlay') as HTMLElement | null;
      expect(overlay).not.toBeNull();
      await act(async () => {
        overlay?.click();
      });
      expect(m.host.querySelector('.cmcs-sheet--settings')).toBeNull();
      // controlsVisible 未被面板开关改动（Kotlin 的 onPanelChange 只写 panel）→ 控制层回来
      expect(chromeVisible(m)).toBe(true);
    } finally {
      await unmount(m);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ③ 页码文案（逐字）
 * ══════════════════════════════════════════════════════════════════════ */

describe('页码文案（ComicReaderChrome.kt L559 / L586-587）', () => {
  it('3 页：首屏 `1 / 3` + `· 33%`，翻一页 `2 / 3` + `· 66%`', async () => {
    const m = await mount(
      <ComicReaderPage pages={localPages(3)} loader={fastLoader()} store={storeWithConfig({})} />,
    );
    try {
      expect(pageIndicator(m)).toBe('1 / 3');
      expect(percentText(m)).toBe('· 33%');
      const next = barButton(m, '下一页');
      expect(next).toBeDefined();
      await act(async () => {
        next?.click();
      });
      expect(pageIndicator(m)).toBe('2 / 3');
      // Kotlin `(percent * 100).toInt()` 截断，不四舍五入
      expect(percentText(m)).toBe('· 66%');
      await act(async () => {
        barButton(m, '下一页')?.click();
      });
      expect(pageIndicator(m)).toBe('3 / 3');
      expect(percentText(m)).toBe('· 100%');
    } finally {
      await unmount(m);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ④ 章末行为
 * ══════════════════════════════════════════════════════════════════════ */

describe('章末行为（ComicReaderCore.kt L503-517）', () => {
  it('末页「下一页」外翻到相邻卷，不钳在原地', async () => {
    const onNextChapter = vi.fn();
    const m = await mount(
      <ComicReaderPage
        pages={localPages(2)}
        loader={fastLoader()}
        store={storeWithConfig({})}
        onNextChapter={onNextChapter}
      />,
    );
    try {
      await act(async () => {
        barButton(m, '下一页')?.click(); // 1 → 2（末页）
      });
      expect(pageIndicator(m)).toBe('2 / 2');
      await act(async () => {
        barButton(m, '下一页')?.click(); // 末页 → 外翻
      });
      expect(onNextChapter).toHaveBeenCalledTimes(1);
    } finally {
      await unmount(m);
    }
  });

  it('没有下一卷时停在末页，并关掉自动阅读（Kotlin `if (autoRead) autoRead = false`）', async () => {
    const m = await mount(
      <ComicReaderPage pages={localPages(1)} loader={fastLoader()} store={storeWithConfig({})} />,
    );
    try {
      expect(barButton(m, '开始自动阅读')).toBeDefined();
      await act(async () => {
        barButton(m, '开始自动阅读')?.click();
      });
      expect(barButton(m, '暂停自动阅读')).toBeDefined();
      await act(async () => {
        barButton(m, '下一页')?.click();
      });
      // 末页 + 无相邻卷 → goNext 返回 false，自动阅读被关掉
      expect(pageIndicator(m)).toBe('1 / 1');
      expect(barButton(m, '开始自动阅读')).toBeDefined();
    } finally {
      await unmount(m);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ⑤ 自动阅读的「让位」（Kotlin L1218-1224 / L1393-1404）
 * ══════════════════════════════════════════════════════════════════════ */

describe('自动阅读让位（ComicReaderCore.kt L1218-1224 / L1393-1404）', () => {
  it('Kotlin 原文：放大中不组合整条 effect，且计时到点要等拖动落定', () => {
    // 分页引擎
    expect(CORE_KT).toContain('if (autoRead && !childZoomed.value) {');
    expect(CORE_KT).toContain('snapshotFlow { pagerState.isScrollInProgress }.first { !it }');
    // 磁吸引擎：拖拽中**等待**而不是放弃（注释点明「直接 return 会静默冻结」）
    expect(CORE_KT).toContain('if (magDragActive.value) {');
    expect(CORE_KT).toContain('snapshotFlow { magDragActive.value }.first { !it }');
    // Web 侧两道判据都在
    expect(PAGE_TS).toContain('if (!autoRead || childZoomed) return;');
    expect(PAGE_TS).toContain('if (!autoRead || childZoomedRef.current) return;');
    expect(PAGE_TS).toContain('AUTO_READ_SETTLE_FRACTION');
    expect(PAGE_TS).toContain('if (magDragActiveRef.current) {');
  });

  it('正向对照：自动阅读仍然按间隔翻页（让位门没有把功能关掉）', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        loader={fastLoader()}
        store={storeWithConfig({ autoPageIntervalSec: 0.05 })}
      />,
    );
    try {
      expect(pageIndicator(m)).toBe('1 / 3');
      await act(async () => {
        barButton(m, '开始自动阅读')?.click();
      });
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 200));
      });
      expect(pageIndicator(m)).toBe('2 / 3');
    } finally {
      await unmount(m);
    }
  });
});
