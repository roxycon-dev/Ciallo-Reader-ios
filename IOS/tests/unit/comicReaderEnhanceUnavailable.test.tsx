// @vitest-environment jsdom
/**
 * comicReaderEnhanceUnavailable.test.tsx — 阅读器加载占位在「MangaJaNai 档但运行时
 * 没有引擎」时必须说「增强不可用 · 已保留原图」，而不是「AI 增强处理中 · 约 0s」。
 *
 * 现状回顾：`enhanceHintFor` 对 `MANGAJANAI` / `MANGAJANAI_FULL` 走
 * `enhanceEstimateSec` 的 `default: return 0`，于是产出「约 0s」这种假进度；
 * 而管线其实在这两档显式抛错、加载器回落原图。`ComicReaderPage.enhanceStatusHint`
 * 只在**这一种**档位上替换文案，其余档位逐字走 `enhanceHintFor`。
 *
 * 断言用真实挂载 + 合成图片 + 永远 pending 的解码器（页面停在 LOADING，占位文案可见）。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { ComicReaderPage } from '@ui/pages/ComicReaderPage';
import { ComicSettingsStore, createMemoryComicStore } from '@core/comic/comicSettingsStore';
import {
  createComicReaderConfig,
  type ComicEnhanceMode,
} from '@core/comic/comicReaderConfig';
import type {
  ComicBitmap,
  ComicPageLoaderPort,
  ComicPageRef,
} from '@core/comic/comicReaderCore';
import { AppLanguage, setAppLanguage, tr } from '@core/i18n';

vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: vi.fn(() => null),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function localPages(count: number): ComicPageRef[] {
  return Array.from({ length: count }, (_unused, i) => ({
    kind: 'LOCAL' as const,
    id: `p${String(i + 1)}`,
    path: PIXEL,
  }));
}

/** 永远 pending 的解码器：页面停在 LOADING，占位文案（含增强提示）留在 DOM 里。 */
function pendingLoader(): ComicPageLoaderPort {
  return {
    peekProcessed: () => null,
    peekReadingPreview: () => null,
    loadForDisplay: () => new Promise<ComicBitmap>(() => {}),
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

function realStore(mode: ComicEnhanceMode) {
  const settings = new ComicSettingsStore(createMemoryComicStore());
  // 配置只改增强两档，其余字段一律取默认值；助手返回的是完整配置
  // （touchZones 已按默认值落盘），无需再 cast 或按场景表收窄。
  settings.saveGlobalConfig(
    createComicReaderConfig({
      enhanceMode: mode,
      enhanceStrength: 60,
      scene: 'NONE',
    }),
  );
  return settings;
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

async function mount(mode: ComicEnhanceMode): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <ComicReaderPage
        pages={localPages(2)}
        bookKey={null}
        loader={pendingLoader()}
        store={realStore(mode)}
      />,
    );
  });
  return { root, host };
}

async function unmount(m: Mounted): Promise<void> {
  await act(async () => {
    m.root.unmount();
  });
  m.host.remove();
}

/** 阅读器里的增强提示（`.comic-hint` 只在增强/加载提示处出现）。 */
function hints(m: Mounted): string[] {
  return [...m.host.querySelectorAll('.comic-hint')].map((el) => el.textContent ?? '');
}

beforeEach(() => {
  document.body.innerHTML = '';
  setAppLanguage(AppLanguage.ZH);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
});

describe('阅读器加载占位 · 增强状态文案', () => {
  it('MANGAJANAI：提示「增强不可用 · 已保留原图」，不再是「约 0s」的假进度', async () => {
    const m = await mount('MANGAJANAI');
    const text = hints(m);
    expect(text).toContain(tr('增强不可用 · 已保留原图'));
    for (const line of text) {
      expect(line).not.toContain('约 0s');
      expect(line).not.toContain('AI 增强处理中');
    }
    await unmount(m);
  });

  it('MANGAJANAI_FULL 同样不给假耗时', async () => {
    const m = await mount('MANGAJANAI_FULL');
    expect(hints(m)).toContain(tr('增强不可用 · 已保留原图'));
    await unmount(m);
  });

  it('其余档位逐字沿用 enhanceHintFor（CAS 仍是「AI 增强处理中 · 约 …s」）', async () => {
    const m = await mount('CAS');
    const text = hints(m);
    expect(text.some((line) => /^AI 增强处理中 · 约 .+s$/.test(line))).toBe(true);
    expect(text).not.toContain(tr('增强不可用 · 已保留原图'));
    await unmount(m);
  });

  it('关闭增强时没有增强提示（Kotlin `enhanceMode == OFF` 一律 null）', async () => {
    const m = await mount('OFF');
    expect(hints(m)).toEqual([]);
    await unmount(m);
  });
});

describe('边界：不改动像素管线与页面加载语义', () => {
  it('ComicReaderPage 的替换只发生在文案层（enhanceStatusHint 包 enhanceHintFor）', () => {
    const source = readFileSync('src/ui/pages/ComicReaderPage.tsx', 'utf8');
    // 三处调用点全部改走能力判定后的包装
    expect(source).not.toContain('? enhanceHintFor(config, Math.max(rawA');
    expect(source).not.toContain('? enhanceHintFor(config, Math.max(raw?.width');
    expect(source.match(/enhanceStatusHint\(config,/g) ?? []).toHaveLength(3);
    // 源仍复用 core 的估算函数（不重写公式）
    expect(source).toContain('return enhanceHintFor(config, longEdge);');
  });
});
