/**
 * comicReaderPage2ForegroundGates.test.tsx — 「页面在后台就让位」的三处 Kotlin 门控
 * （`ComicReaderCore.kt` L459-462 / L782-785 / L844-856）。
 *
 * 权威源逐行（经 `androidReference()` 真读）：
 *
 * ```kotlin
 * val readerResumed = lifecycleState.isAtLeast(Lifecycle.State.RESUMED)          // L461
 * val autoReadingActive = autoRead && !panelShown && readerResumed && !showTouchEditor
 *
 * if (!minimal && readerResumed && config.sceneEffect && config.scene != NONE) {  // L783
 *     ComicSceneEffectOverlay(...)
 * }
 * LaunchedEffect(config.scene, config.sceneSound, readerResumed, minimal) {       // L846
 *     if (!minimal && config.scene != NONE && config.sceneSound && readerResumed) {
 *         audio.start(config.scene, config.sceneVolume / 100f * 0.6f)
 *     } else audio.stop()
 * }
 * LaunchedEffect(config.sceneVolume) {                                            // L851
 *     if (config.scene != NONE && config.sceneSound) audio.setVolume(...)
 * }
 * ```
 *
 * 覆盖（本轮修掉的两条真实缺陷）：
 *   ① 环境音不再在后台继续播：`ON_STOP`（Web 侧 = 转后台）立刻 `stop()`，回前台且设置仍开着才重新起播
 *   ② 改音量只 `setVolume`，**不**把音轨从头重播（旧实现把音量并进 start 的依赖里，拖一次滑条重播一次）
 *   ③ 场景特效层同样按前台门（后台不再画粒子）
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { androidReference } from '../helpers/androidReference';
import {
  DEFAULT_COMIC_READER_CONFIG,
  type ComicBitmap,
  type ComicPageLoaderPort,
  type ComicPageRef,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';

/* ══════════════════════════════════════════════════════════════════════
 * Kotlin 原文
 * ══════════════════════════════════════════════════════════════════════ */

const CORE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderCore.kt'),
  'utf8',
).replace(/\r\n/g, '\n');

/** 本页源码：确认「音量 effect」与「起播 effect」真的拆成了两条（键集合不同）。 */
const PAGE_TS = readFileSync(
  androidReference('../IOS/src/ui/pages/ComicReaderPage.tsx'),
  'utf8',
);

/* ══════════════════════════════════════════════════════════════════════
 * 端口替身（音频 / 前后台 / 翻译运行时）
 * ══════════════════════════════════════════════════════════════════════ */

const h = vi.hoisted(() => ({
  audio: {
    start: vi.fn(),
    stop: vi.fn(),
    setVolume: vi.fn(),
  },
  /** 前后台订阅者：`fire(false)` = 转后台，`fire(true)` = 回前台。 */
  listeners: new Set<(foreground: boolean) => void>(),
  foreground: true,
}));

vi.mock('@core/audio/ambientAudio', () => ({
  getAmbientAudio: () => ({
    start: (scene: string, volume: number) => {
      h.audio.start(scene, volume);
      return {
        isRunning: () => true,
        setVolume: h.audio.setVolume,
        stop: h.audio.stop,
      };
    },
    setVolume: h.audio.setVolume,
    stop: h.audio.stop,
    isRunning: () => false,
  }),
}));

vi.mock('@platform/index', () => ({
  getPlatform: () => ({
    appLifecycle: {
      isForeground: () => h.foreground,
      subscribe: (listener: (foreground: boolean) => void) => {
        h.listeners.add(listener);
        listener(h.foreground);
        return () => h.listeners.delete(listener);
      },
    },
    statusBars: { setHidden: () => Promise.resolve() },
    // 「仅 Wi-Fi 预加载」读取走 SettingsRepository(db)；给个空库，避免落到 catch 分支刷日志
    db: {
      query: () => Promise.resolve([]),
      execute: () => Promise.resolve(),
    },
  }),
}));

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: vi.fn(() => null),
}));

import { ComicReaderPage } from '@ui/pages/ComicReaderPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/* ══════════════════════════════════════════════════════════════════════
 * 挂载环境（与 comicReaderPage.test.tsx 同一套最小桩）
 * ══════════════════════════════════════════════════════════════════════ */

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    id: `b9_c${String(i + 1)}`,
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

/** 可改配置的仓库替身：`patch` 会原地合并进配置对象（改音量用）。 */
function storeWithConfig(patch: Partial<ComicReaderConfig>) {
  const config: ComicReaderConfig = { ...DEFAULT_COMIC_READER_CONFIG, ...patch };
  return {
    config,
    store: {
      loadGlobalConfig: () => config,
      saveGlobalConfig: (next: ComicReaderConfig) => Object.assign(config, next),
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
    },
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

/** 推一次前后台状态给所有订阅者。 */
async function fireLifecycle(foreground: boolean): Promise<void> {
  h.foreground = foreground;
  await act(async () => {
    for (const listener of [...h.listeners]) listener(foreground);
    await Promise.resolve();
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  h.audio.start.mockClear();
  h.audio.stop.mockClear();
  h.audio.setVolume.mockClear();
  h.listeners.clear();
  h.foreground = true;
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

/* ══════════════════════════════════════════════════════════════════════
 * 用例
 * ══════════════════════════════════════════════════════════════════════ */

describe('Kotlin 原文锚点（androidReference 读取）', () => {
  it('前台门：`readerResumed` 进三条 effect 的键，环境音与特效层都读它', () => {
    expect(CORE_KT).toContain(
      'val readerResumed = lifecycleState.isAtLeast(Lifecycle.State.RESUMED)',
    );
    expect(CORE_KT).toContain(
      'val autoReadingActive = autoRead && !panelShown && readerResumed && !showTouchEditor',
    );
    expect(CORE_KT).toContain(
      'if (!minimal && readerResumed && config.sceneEffect && config.scene != ComicScene.NONE) {',
    );
    expect(CORE_KT).toContain(
      'LaunchedEffect(config.scene, config.sceneSound, readerResumed, minimal) {',
    );
    expect(CORE_KT).toContain(
      'if (!minimal && config.scene != ComicScene.NONE && config.sceneSound && readerResumed) {',
    );
    // 音量单独一条 effect：只 setVolume，不重启音轨
    expect(CORE_KT).toContain('LaunchedEffect(config.sceneVolume) {');
    expect(CORE_KT).toContain('audio.setVolume(config.sceneVolume / 100f * 0.6f)');
  });
});

describe('环境音跟随前后台（ComicReaderCore.kt L844-856）', () => {
  it('前台：起播一次（音量 = sceneVolume / 100 × 0.6）；转后台 → stop；回前台 → 重新起播', async () => {
    const { store } = storeWithConfig({ scene: 'RAIN', sceneSound: true, sceneVolume: 50 });
    const m = await mount(
      <ComicReaderPage pages={localPages(2)} loader={fastLoader()} store={store} />,
    );
    try {
      expect(h.audio.start).toHaveBeenCalledTimes(1);
      expect(h.audio.start).toHaveBeenLastCalledWith('RAIN', 0.3);

      await fireLifecycle(false);
      expect(h.audio.stop).toHaveBeenCalled();
      const startsBefore = h.audio.start.mock.calls.length;

      await fireLifecycle(true);
      expect(h.audio.start.mock.calls.length).toBe(startsBefore + 1);
    } finally {
      await unmount(m);
    }
  });

  it('改音量走独立 effect：只 `setVolume`，不把音轨从头重播', () => {
    // Kotlin L851-855 是**另一条** LaunchedEffect(config.sceneVolume)，体内只有 setVolume；
    // Web 侧照同一形状拆成两条 effect：start 的依赖里有 appForeground，setVolume 的没有
    // （否则拖一次音量滑条就会 stop()+start() 一次）。
    expect(PAGE_TS).toContain('getAmbientAudio().setVolume(');
    expect(PAGE_TS).toMatch(
      /\}, \[config\.scene, config\.sceneSound, config\.sceneVolume, appForeground\]\);/,
    );
    expect(PAGE_TS).toMatch(/\}, \[config\.scene, config\.sceneSound, config\.sceneVolume\]\);/);
  });

  it('场景特效层按前台门：前台画，后台不画', async () => {
    const { store } = storeWithConfig({ scene: 'RAIN', sceneEffect: true, sceneSound: false });
    const m = await mount(
      <ComicReaderPage pages={localPages(2)} loader={fastLoader()} store={store} />,
    );
    try {
      expect(m.host.querySelector('.comic-scene-overlay')).not.toBeNull();
      await fireLifecycle(false);
      expect(m.host.querySelector('.comic-scene-overlay')).toBeNull();
      await fireLifecycle(true);
      expect(m.host.querySelector('.comic-scene-overlay')).not.toBeNull();
    } finally {
      await unmount(m);
    }
  });
});
