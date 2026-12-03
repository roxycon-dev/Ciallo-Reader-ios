/**
 * comicFadeParity.test.tsx — 漫画 FADE 生产接线回归（Android 1.6.12 / 92b7f922，选带；pin 仍 1.6.11）。
 *
 * 权威：`ComicReaderCore.kt` L1148-1159 + L1250-1268 —— FADE 的 alpha 是
 * pager 偏移的纯函数、逐帧直写 graphicsLayer（无 tween），且进场页
 * `zIndex = -off` 恒在上、离场页恒在下。
 *
 * 本文件只钉**生产接线**一件事：真实挂载的 `ComicReaderPage` 在滚动到半页 /
 * 落定下一页时，`.comic-pager-slot` 的内联 opacity + zIndex 与 Kotlin 同值，
 * 且 `.comic-pager-slot` 的 CSS 不再对 opacity 做 200ms 过渡。
 * 纯函数本身由 comicReaderCore.test.ts 覆盖；这里不重复数学推导。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { URL as FileURL } from 'node:url';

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

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const VIEW_W = 400;

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: 'LOCAL' as const,
    id: `p${String(i + 1)}`,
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

/** 写入 `scrollLeft` 并派发真实 scroll 事件（jsdom 无原生滚动合成）。 */
async function scrollTo(m: Mounted, left: number): Promise<void> {
  const el = m.host.querySelector('.comic-pager-scroll') as HTMLElement;
  await act(async () => {
    el.scrollLeft = left;
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
}

function slotStyles(m: Mounted): { opacity: string; zIndex: string }[] {
  return [...m.host.querySelectorAll<HTMLElement>('.comic-pager-slot')].map((el) => ({
    opacity: el.style.opacity,
    zIndex: el.style.zIndex,
  }));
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
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(): number {
      return VIEW_W;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(): number {
      return 800;
    },
  });
});

describe('FADE 生产接线（Android 1.6.12 / 92b7f922 L1148-1159, L1250-1268，选带）', () => {
  it('半页拖动与落定后 opacity / zIndex 与 Kotlin 同值，且 CSS 无 opacity 过渡', async () => {
    const m = await mount(
      <ComicReaderPage
        pages={localPages(3)}
        bookKey={null}
        loader={fastLoader()}
        store={storeWithConfig({ pageAnim: 'FADE', direction: 'LTR' })}
      />,
    );

    try {
      // 落定第 0 页：off0 = 0 → alpha 1 / z 0；off1 = -1 → alpha 0 / z 100。
      expect(slotStyles(m)).toEqual([
        { opacity: '1', zIndex: '0' },
        { opacity: '0', zIndex: '100' },
        { opacity: '0', zIndex: '150' },
      ]);

      // 拖到 1/4 页：off0 = 0.25 → 离场 alpha 1（仍满）/ z -25；
      // off1 = -0.75 → 进场 alpha 0.5 / z 75（进场页在上）。
      await scrollTo(m, VIEW_W / 4);
      expect(slotStyles(m)).toEqual([
        { opacity: '1', zIndex: '-25' },
        { opacity: '0.5', zIndex: '75' },
        { opacity: '0', zIndex: '150' },
      ]);

      // 落定第 1 页（前进方向终点）：旧页 off1 = 1 → alpha 0（不得垫底透出），
      // 新页 off1 = 0 → alpha 1 / z 0。
      await scrollTo(m, VIEW_W);
      expect(slotStyles(m)).toEqual([
        { opacity: '0', zIndex: '-100' },
        { opacity: '1', zIndex: '0' },
        { opacity: '0', zIndex: '100' },
      ]);

      // 回退方向：从第 1 页拖回 3/4 页 → off0 = 0.75 淡出到 0.5 / z -75，
      // off1 = -0.25 保持不透明 / z 25。
      await scrollTo(m, (VIEW_W * 3) / 4);
      expect(slotStyles(m)).toEqual([
        { opacity: '0.5', zIndex: '-75' },
        { opacity: '1', zIndex: '25' },
        { opacity: '0', zIndex: '125' },
      ]);

      // CSS：FADE 的 alpha 逐帧直写，槽位不得残留 opacity 过渡（Kotlin 无 tween）。
      const css = readFileSync(new FileURL('../../src/styles/comic.css', import.meta.url), 'utf8');
      const slotRule = /\.comic-pager-slot\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
      expect(slotRule).not.toBe('');
      expect(slotRule).not.toMatch(/opacity\s+\d+m?s/);
    } finally {
      await unmount(m);
    }
  });
});
