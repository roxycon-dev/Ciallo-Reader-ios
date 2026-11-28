/**
 * E62 —— 沉浸式系统栏接线（**判据口径**，不是代码形状口径）。
 *
 * Android 权威 `ui/comic/ComicReaderCore.kt` L478-501：
 *
 * ```kotlin
 * DisposableEffect(Unit) {                                        // L480-488
 *     controller.show(WindowInsetsCompat.Type.systemBars())        // 进来先恢复
 *     onDispose { controller.show(WindowInsetsCompat.Type.systemBars()) }   // 退出恢复
 * }
 * DisposableEffect(config.hideSystemBars, controlsVisible) {        // L489-501
 *     if (config.hideSystemBars && !controlsVisible) {             // L493 ← 判据
 *         controller.systemBarsBehavior = BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
 *         controller.hide(WindowInsetsCompat.Type.systemBars())
 *     } else {
 *         controller.show(WindowInsetsCompat.Type.systemBars())
 *     }
 *     onDispose { }
 * }
 * ```
 *
 * 判据是 `config.hideSystemBars && !controlsVisible` —— **两把键都真才隐藏**。
 * 旧版本端口（E62 首版）在 `useEffect(..., [])` 里无条件 `setHidden(true)`，
 * 于是 ① 关掉「沉浸式」设置后状态栏仍被隐藏；② 首屏 `controlsVisible = true`
 * （控制层可见）时状态栏也已经被隐藏。本文件按**行为**钉住修正后的判据：
 *
 *  1. 设置关（`hideSystemBars = false`）→ 挂载不隐藏（只做「进来先 show」）；
 *  2. 设置开 + 控制层可见 → 挂载不隐藏；
 *  3. 设置开 + 控制层隐藏 → 隐藏（证明 effect 对 `controlsVisible` 是**有键**的）；
 *  4. 卸载 → 恢复（Kotlin L480-488 的 `onDispose { show(systemBars()) }`）。
 *
 * 另外两条源码断言只锁「判据 + 键集合」，**不锁代码形状**：上一版用
 * `/setHidden\(true\)[\s\S]{0,600}?\[\s*\]\s*\)/` 把「依赖数组必须是 `[]`」当契约，
 * 结果正确的修正（依赖数组必须含两把键）反而被测试判红 —— 那种形状断言不得再出现。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createStatusBarPort, STATUS_BAR_UNAVAILABLE } from '@platform/capabilities';
import { createWebMockPlatform } from '@platform/web-mock';
import { getPlatform, resetPlatformCache } from '@platform/index';
import { ComicReaderPage } from '@ui/pages/ComicReaderPage';
import {
  DEFAULT_COMIC_READER_CONFIG,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceOf(relative: string): string {
  return readFileSync(path.join(REPO_ROOT, relative), 'utf8');
}

/* ══════════════════════════════════════════════════════════════════════════
 * 端口契约（不变：web-mock 显式抛错，不静默降级）
 * ══════════════════════════════════════════════════════════════════════════ */

describe('createStatusBarPort（E62，web-mock）', () => {
  it('setHidden(true) 显式抛错：网页语境没有 OS 状态栏可隐藏（不静默降级）', async () => {
    const port = createStatusBarPort();
    await expect(port.setHidden(true)).rejects.toThrow(STATUS_BAR_UNAVAILABLE);
  });

  it('setHidden(false) 是安全的恢复语义，空返回不抛错', async () => {
    const port = createStatusBarPort();
    await expect(port.setHidden(false)).resolves.toBeUndefined();
  });
});

describe('PlatformBundle 含 statusBars 端口（E62 装配）', () => {
  it('web-mock 工厂装配了 statusBars，且为 StatusBarPort 实现', () => {
    const platform = createWebMockPlatform();
    expect(platform.statusBars).toBeDefined();
    expect(typeof platform.statusBars.setHidden).toBe('function');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * 源码结构：只解析「这一条 effect 的依赖数组 + 判据」，不做字符窗口正则
 * ══════════════════════════════════════════════════════════════════════════ */

interface EffectSlice {
  /** `useEffect(() => { ... })` 的函数体文本（不含依赖数组）。 */
  readonly body: string;
  /** 依赖数组的原文（去括号），没有依赖数组时为 null。 */
  readonly deps: string | null;
}

/** 从 `(` / `[` / `{` 出发做括号配对，返回配对到的闭括号下标（失败 -1）。 */
function closingBracket(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * 取出包含 `needle` 的那条 `useEffect(` 调用，解析出函数体与依赖数组。
 *
 * 依赖数组 = 该调用**末尾**那个 `[...]` 组（它的 `]` 之后只剩空白/逗号再接 `)`），
 * 靠括号配对定位而不是靠「多少字符以内出现 `[]`」这种脆断言。
 */
function effectAround(source: string, needle: string): EffectSlice {
  const at = source.indexOf(needle);
  expect(at, `源码里找不到 ${needle}`).toBeGreaterThanOrEqual(0);
  const callStart = source.lastIndexOf('useEffect(', at);
  expect(callStart, `${needle} 不在任何 useEffect 里`).toBeGreaterThanOrEqual(0);
  const openParen = callStart + 'useEffect'.length;
  const closeParen = closingBracket(source, openParen);
  expect(closeParen).toBeGreaterThan(openParen);
  const inner = source.slice(openParen + 1, closeParen);

  let depsStart = -1;
  let depsEnd = -1;
  for (let i = inner.length - 1; i >= 0 && depsStart < 0; i -= 1) {
    if (inner[i] !== '[') continue;
    const close = closingBracket(inner, i);
    if (close < 0) continue;
    if (inner.slice(close + 1).replace(/[\s,]/g, '') === '') {
      depsStart = i;
      depsEnd = close;
    }
  }
  if (depsStart < 0) return { body: inner, deps: null };
  return { body: inner.slice(0, depsStart), deps: inner.slice(depsStart + 1, depsEnd) };
}

/** 取出该 effect 里所有 `statusBars.setHidden(<实参>)` 的实参原文。 */
function setHiddenArgs(body: string): string[] {
  return [...body.matchAll(/statusBars\.setHidden\(([^)]*)\)/g)].map((m) => (m[1] ?? '').trim());
}

describe('ComicReaderPage 的沉浸式系统栏判据（ComicReaderCore.kt L493）', () => {
  const page = sourceOf('src/ui/pages/ComicReaderPage.tsx');
  const effect = effectAround(page, 'statusBars.setHidden(');

  it('判据是 `config.hideSystemBars && !controlsVisible`（不是无条件隐藏）', () => {
    // 判据必须先被求值成一个名字，再把这个名字交给端口。
    const bound = /(?:const|let)\s+(\w+)\s*=\s*config\.hideSystemBars\s*&&\s*!\s*controlsVisible/.exec(
      effect.body,
    );
    expect(bound, 'effect 里没有 `X = config.hideSystemBars && !controlsVisible`').not.toBeNull();
    const predicateName = bound?.[1] ?? '';
    // 隐藏分支的实参就是这个判据名（Kotlin `if (config.hideSystemBars && !controlsVisible)）hide`）。
    expect(setHiddenArgs(effect.body)).toContain(predicateName);
  });

  it('effect 对两把键都有依赖（改设置 / 改控制层显隐都会重新求值）', () => {
    expect(effect.deps, '这条 effect 没有依赖数组（无条件挂载即求值）').not.toBeNull();
    expect(effect.deps).toContain('config.hideSystemBars');
    expect(effect.deps).toContain('controlsVisible');
  });

  it('隐藏与恢复两个分支都在：判据真 → 隐藏；清理 → 无条件恢复（Kotlin onDispose show）', () => {
    const args = setHiddenArgs(effect.body);
    expect(args.length, 'setHidden 调用少于 2 处（缺隐藏或恢复分支）').toBeGreaterThanOrEqual(2);
    expect(args).toContain('false');
  });

  it('文件正文不再把这个条目标成 SKIPPED / 待接', () => {
    expect(page).not.toMatch(/statusBar.*→\s*SKIPPED/);
    expect(page).not.toMatch(/E62.*待接/);
  });
});

describe('ReaderPage 的沉浸式系统栏接线（E62）', () => {
  const page = sourceOf('src/ui/pages/ReaderPage.tsx');
  const effect = effectAround(page, 'statusBars.setHidden(');

  it('进入隐藏 + 卸载恢复两处调用都在（Kotlin ReaderScreen 的 hide/show 对称语义）', () => {
    const args = setHiddenArgs(effect.body);
    expect(args.length).toBeGreaterThanOrEqual(2);
    expect(args).toContain('true');
    expect(args).toContain('false');
  });

  it('阅读页整程隐藏：依赖数组为空（Kotlin `DisposableEffect(Unit)`）', () => {
    // 注意：这条「键集合为空」的断言**只**属于 ReaderPage（阅读页没有
    // `controlsVisible` 判据）。漫画页按判据挂钩，见上一个 describe —— 那里
    // 绝不能出现「依赖必须是 `[]`」这类形状断言。
    expect(effect.deps).not.toBeNull();
    expect((effect.deps ?? '').trim()).toBe('');
  });

  it('文件头不再把这个条目标成 SKIPPED / 待接', () => {
    expect(page).not.toMatch(/statusBar.*→\s*SKIPPED/);
    expect(page).not.toMatch(/E62.*待接/);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * 行为验证：伪 StatusBarPort + 真渲染 ComicReaderPage
 * ══════════════════════════════════════════════════════════════════════════ */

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

/**
 * 装一个假的 `StatusBarPort`：把 `getPlatform()` 缓存包里的 `statusBars` 换掉，
 * 其余端口保持真实的 web-mock（页面里 appLifecycle / media 等照常工作）。
 * 返回按调用顺序记录的实参（true = 隐藏，false = 恢复）。
 */
function installFakeStatusBar(): boolean[] {
  resetPlatformCache();
  const calls: boolean[] = [];
  const bundle = getPlatform();
  bundle.statusBars = {
    async setHidden(hidden: boolean): Promise<void> {
      calls.push(hidden);
    },
  };
  return calls;
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

async function mount(node: ReactNode): Promise<Mounted> {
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

/** 让「动态 import + await 端口」这条异步链走完（effect 里是 `await import()`）。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  }
}

function comicNode(patch: Partial<ComicReaderConfig>): ReactElement {
  return createElement(ComicReaderPage, {
    pages: localPages(3),
    bookKey: null,
    loader: fastLoader(),
    store: storeWithConfig(patch),
  });
}

/** 顶栏那枚「隐藏控制栏」（Web 侧显式入口，等价 Kotlin 点按区 toggle）。 */
function hideControlsButton(m: Mounted): HTMLButtonElement | null {
  const direct = m.host.querySelector<HTMLButtonElement>(
    '.comic-top-bar button[aria-label="隐藏控制栏"]',
  );
  if (direct !== null) return direct;
  return (
    [...m.host.querySelectorAll('button')].find(
      (el) => el.textContent === '隐藏控制栏' || el.getAttribute('aria-label') === '隐藏控制栏',
    ) ?? null
  );
}

function lastCall(calls: readonly boolean[]): boolean | undefined {
  return calls[calls.length - 1];
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  if (typeof Element.prototype.scrollBy !== 'function') {
    Element.prototype.scrollBy = function scrollBy(): void {};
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
  vi.unstubAllGlobals();
  resetPlatformCache();
});

describe('ComicReaderPage 的沉浸式行为（判据 `hideSystemBars && !controlsVisible`）', () => {
  it('设置关：挂载不隐藏，只做「进来先 show」（旧实现在这里是 setHidden(true)）', async () => {
    const calls = installFakeStatusBar();
    const m = await mount(comicNode({ hideSystemBars: false }));
    try {
      await settle();
      expect(calls.length, 'effect 一次都没跑到端口').toBeGreaterThan(0);
      expect(calls).not.toContain(true);
      expect(lastCall(calls)).toBe(false);
    } finally {
      await unmount(m);
    }
  });

  it('设置开但控制层可见（首屏 controlsVisible = true）：不隐藏', async () => {
    const calls = installFakeStatusBar();
    const m = await mount(comicNode({ hideSystemBars: true }));
    try {
      await settle();
      expect(m.host.querySelector('.comic-top-bar'), '首屏顶栏应当在').not.toBeNull();
      expect(calls.length).toBeGreaterThan(0);
      expect(calls).not.toContain(true);
    } finally {
      await unmount(m);
    }
  });

  it('设置开 + 控制层隐藏：隐藏（证明 effect 真的挂在 controlsVisible 上）', async () => {
    const calls = installFakeStatusBar();
    const m = await mount(comicNode({ hideSystemBars: true }));
    try {
      await settle();
      expect(calls).not.toContain(true);
      const hide = hideControlsButton(m);
      expect(hide, '顶栏没有「隐藏控制栏」入口').not.toBeNull();
      await act(async () => {
        hide?.click();
      });
      await settle();
      expect(calls).toContain(true);
      expect(lastCall(calls)).toBe(true);
    } finally {
      await unmount(m);
    }
  });

  it('卸载即恢复：隐藏后卸载，最后一次调用是 setHidden(false)（Kotlin onDispose show）', async () => {
    const calls = installFakeStatusBar();
    const m = await mount(comicNode({ hideSystemBars: true }));
    await settle();
    const hide = hideControlsButton(m);
    expect(hide).not.toBeNull();
    await act(async () => {
      hide?.click();
    });
    await settle();
    expect(lastCall(calls)).toBe(true);
    await unmount(m);
    await settle();
    expect(lastCall(calls)).toBe(false);
  });

  it('控制层重新显出时立即恢复（判据从真变假 → show）', async () => {
    const calls = installFakeStatusBar();
    const m = await mount(
      comicNode({ hideSystemBars: true, longPressZoom: false, gestureLongPressPanel: true }),
    );
    try {
      await settle();
      const hide = hideControlsButton(m);
      expect(hide).not.toBeNull();
      await act(async () => {
        hide?.click();
      });
      await settle();
      expect(lastCall(calls)).toBe(true);
      // 长按呼出控制层（Kotlin `onLongPress = { controlsVisible = true }`）：
      // 判据变成 false，effect 必须重跑成 show。
      const cell = m.host.querySelector('.comic-spread-cell-zoom');
      expect(cell).not.toBeNull();
      await act(async () => {
        cell?.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            pointerId: 21,
            pointerType: 'touch',
            clientX: 200,
            clientY: 400,
          }),
        );
      });
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, 520);
        });
      });
      await settle();
      expect(m.host.querySelector('.comic-top-bar')).not.toBeNull();
      expect(lastCall(calls)).toBe(false);
    } finally {
      await unmount(m);
    }
  });
});
