/**
 * localComicRouteVolumeHandoff.test.tsx — 本地漫画路由的「续读位置」与「相邻卷」
 * 端到端对照（真实 `LocalComicReaderRoute` + 真实 `ComicReaderPage`，不替身）。
 *
 * 权威源（经 `tests/helpers/androidReference()` 读取）：
 *   · `ui/ComicReaderScreen.kt` L71-107  —— 页列表、initialPage 夹取、相邻卷定位
 *   · `ui/ComicReaderScreen.kt` L118-125 —— bookKey / onPrevChapter / onNextChapter / "本"
 *   · `MainActivity.kt` L1504-1531        —— onOpenBook / godContext
 *   · `MainViewModel.kt` L888-899         —— updateProgress 的 selectedBook 比对（迟到写入闸门）
 *   · `ui/comic/ComicReaderCore.kt` L401-410 —— 逐章续读的四步决议
 *   · `ui/comic/ComicSettingsStore.kt` L266-276 —— `resume_<bookKey>_<chapter>` 键
 *
 * 覆盖：
 *   ① 单卷（书架上只有这一本漫画）→ 不渲染「上一本 / 下一本」
 *   ② 受保护分类锁定 → 整本从相邻卷里剔除；解锁 → 回到序列
 *   ③ 打开时应用续读位置（含页数变少后的夹取）
 *   ④ 页 id 必须是 `b<bookId>_c<chapterId>`（逐章续读键与 Android 同形）
 *   ⑤ 迟到进度写不串卷（路由闸门 + Kotlin 的 selectedBook 比对）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow, CategoryRow, ChapterRow } from '@core/library/bookTypes';
import { chapterResumeKey, comicPrefsKey, KEY_GLOBAL_CONFIG } from '@core/comic/comicSettingsStore';
import { comicReaderConfigToJsonString } from '@core/comic/comicReaderConfig';
import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderCore';
import { androidReference } from '../helpers/androidReference';

function kt(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8').replace(/\r\n/g, '\n');
}

const SCREEN_KT = 'app/src/main/java/com/example/ui/ComicReaderScreen.kt';
const MAIN_ACTIVITY_KT = 'app/src/main/java/com/example/MainActivity.kt';
const MAIN_VM_KT = 'app/src/main/java/com/example/MainViewModel.kt';
const STORE_KT = 'app/src/main/java/com/example/ui/comic/ComicSettingsStore.kt';

const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

/* ══════════════════════════════════════════════════════════════════════
 * 模块替身
 * ══════════════════════════════════════════════════════════════════════ */

const h = vi.hoisted(() => ({
  privacy: {
    loaded: true,
    enabled: true,
    unlocked: [] as number[],
    listeners: new Set<() => void>(),
    snapshot: {
      loaded: true,
      enabled: true,
      hasPin: true,
      failures: 0,
      retryAfter: 0,
      favoritesUnlocked: false,
      unlockedCategoryIds: [] as readonly number[],
    } as {
      loaded: boolean;
      enabled: boolean;
      hasPin: boolean;
      failures: number;
      retryAfter: number;
      favoritesUnlocked: boolean;
      unlockedCategoryIds: readonly number[];
    },
  },
}));

function refreshSnapshot(): void {
  const current = h.privacy.snapshot;
  const next = {
    loaded: h.privacy.loaded,
    enabled: h.privacy.enabled,
    hasPin: true,
    failures: 0,
    retryAfter: 0,
    favoritesUnlocked: false,
    unlockedCategoryIds: [...h.privacy.unlocked],
  };
  if (
    current.loaded === next.loaded &&
    current.enabled === next.enabled &&
    current.unlockedCategoryIds.length === next.unlockedCategoryIds.length &&
    current.unlockedCategoryIds.every((id, index) => id === next.unlockedCategoryIds[index])
  ) {
    return;
  }
  h.privacy.snapshot = next;
  for (const listener of h.privacy.listeners) listener();
}

vi.mock('@platform/privacyRuntime', () => ({
  getPrivacyService: () => ({
    subscribe: (listener: () => void) => {
      h.privacy.listeners.add(listener);
      return () => h.privacy.listeners.delete(listener);
    },
    getSnapshot: () => h.privacy.snapshot,
    ready: async () => h.privacy.snapshot,
    canAccessCategory: (category: { id: number; isProtected: boolean }) =>
      !h.privacy.enabled || !category.isProtected || h.privacy.unlocked.includes(category.id),
  }),
}));

vi.mock('@ui/hooks/useReadingStatistics', () => ({ useReadingStatistics: () => undefined }));

// `ComicReaderPage` 的沉浸式状态栏 + `useReadingTranslation` 都读 getPlatform()。
// 这里给一个最小但仍具契约形状的端口：appLifecycle 恒前台，statusBars 空实现。
vi.mock('@platform/index', () => ({
  getPlatform: () => ({
    appLifecycle: {
      isForeground: () => true,
      subscribe: () => () => undefined,
    },
    statusBars: { setHidden: async () => undefined },
  }),
  getPlatformKind: () => 'web-mock',
}));

// ONNX 翻译运行时在 web-mock 下必然缺席（`getPlatformKind() !== 'ios-native'`），
// 但 `useReaderTranslation` 仍会去拿它 —— 显式替成 null，避免把平台端口 mock 得更厚。
vi.mock('@platform/ios-native/mangaTranslationRuntime', () => ({
  getMangaTranslationRuntime: () => null,
}));

vi.mock('@platform/raster/comicLoader', () => {
  // 1×1 PNG：`<img src="">` 会被 jsdom 抱怨并可能重取整页，这里给真 data URI。
  const src =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const bitmap = { src, width: 1, height: 1 };
  return {
    createAppComicLoader: () => ({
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
    }),
  };
});

// 「仅 Wi-Fi 预加载」偏好：阅读器挂载时会读一次；替身让这条链路不碰数据库。
vi.mock('@core/settings/settingsRepository', () => ({
  PreferencesManager: class {
    preloadWifiOnly = async (): Promise<boolean> => false;
  },
  SettingsRepository: class {},
}));

vi.mock('@platform/godCoverStorage', () => ({ loadGodCoverPage: async () => new Blob() }));

import { setBookRepository, useAppStore } from '@ui/state/appStore';
import { LocalComicReaderRoute, localComicGodContext } from '@ui/pages/LocalComicReaderRoute';

/* ══════════════════════════════════════════════════════════════════════
 * 夹具
 * ══════════════════════════════════════════════════════════════════════ */

const CATEGORIES: CategoryRow[] = [
  { id: 1, name: '默认', isProtected: 0 },
  { id: 2, name: '私密', isProtected: 1 },
];

function book(id: number, title: string, lastReadTime: number, category = '默认', progress = 0): BookRow {
  return {
    id,
    title,
    author: null,
    filePath: null,
    coverUri: null,
    category,
    currentChapterIndex: progress,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: 1,
    contentType: 'COMIC',
    addedTime: 1,
    lastReadTime,
    sourceId: null,
    comicId: null,
  };
}

const BOOKS: BookRow[] = [
  book(1, '甲卷', 300),
  book(2, '乙卷', 200),
  book(3, '丙卷', 100),
  book(4, '夜之卷', 250, '私密'),
];

function chaptersFor(count: number): ChapterRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    bookId: 1,
    chapterOrder: i,
    title: `页${String(i + 1)}`,
    content: PIXEL,
    startCharIndex: 0,
    endCharIndex: 0,
  }));
}

const chapters = new Map<number, ChapterRow[]>();
const stored = new Map<number, BookRow>();

const repository = {
  getBook: (id: number): Promise<BookRow | null> => Promise.resolve(stored.get(id) ?? null),
  listChapters: (id: number): Promise<ChapterRow[]> => Promise.resolve(chapters.get(id) ?? []),
  getBookmarks: async () => [],
  getBookshelf: async () => [...stored.values()],
  listCategories: async () => CATEGORIES,
  updateBookProgress: async () => undefined,
} as unknown as BookRepository;

let host: HTMLDivElement;
let root: Root;

async function flush(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mountAt(bookId: number): Promise<void> {
  setBookRepository(repository);
  useAppStore.setState({
    currentBookId: bookId,
    route: 'comicReader',
    routeHistory: ['main'],
    books: [],
    chapters: [],
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<LocalComicReaderRoute />);
  });
  await flush();
}

function pageLabel(): string {
  return host.querySelector('.comic-bottom-bar__page')?.textContent ?? '';
}

function buttonByLabel(label: string): HTMLButtonElement | null {
  return (
    ([...host.querySelectorAll('.comic-bottom-bar button')] as HTMLButtonElement[]).find(
      (el) => el.getAttribute('aria-label') === label || el.textContent === label,
    ) ?? null
  );
}

function navLabels(): string[] {
  return [...host.querySelectorAll('.comic-chapter-nav button')].map((el) => el.textContent ?? '');
}

function navButton(text: string): HTMLButtonElement | null {
  return (
    ([...host.querySelectorAll('.comic-chapter-nav button')] as HTMLButtonElement[]).find(
      (el) => el.textContent === text,
    ) ?? null
  );
}

function resumeKey(bookKey: string, chapterSig: string): string {
  return comicPrefsKey(chapterResumeKey(bookKey, chapterSig));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.privacy.loaded = true;
  h.privacy.enabled = true;
  h.privacy.unlocked = [];
  h.privacy.listeners.clear();
  refreshSnapshot();
  stored.clear();
  for (const row of BOOKS) stored.set(row.id as number, { ...row });
  chapters.clear();
  chapters.set(1, chaptersFor(4));
  chapters.set(2, chaptersFor(4));
  chapters.set(3, chaptersFor(4));
  chapters.set(4, chaptersFor(4));
  window.localStorage.clear();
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
  HTMLElement.prototype.setPointerCapture = function setPointerCapture(): void {};
  HTMLElement.prototype.releasePointerCapture = function releasePointerCapture(): void {};
  HTMLElement.prototype.hasPointerCapture = function hasPointerCapture(): boolean {
    return false;
  };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 400,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 200,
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
  if (root !== undefined) act(() => root.unmount());
  host?.remove();
  setBookRepository(null);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  vi.unstubAllGlobals();
});

/* ══════════════════════════════════════════════════════════════════════
 * ① 卷集维度：单卷 / 多卷 / 隐私锁定
 * ══════════════════════════════════════════════════════════════════════ */

describe('相邻卷入口的出现条件（ComicReaderScreen.kt L100-107 / L118-125）', () => {
  it('Kotlin 原文：书架漫画按 lastReadTime 降序定位左右邻居，越界为 null', () => {
    const screen = kt(SCREEN_KT);
    expect(screen).toContain('val comics = libraryBooks.filter { it.isComic }');
    expect(screen).toContain('.sortedByDescending { it.lastReadTime }');
    expect(screen).toContain('if (idx >= 0) (comicOrNull(comics, idx - 1) to comicOrNull(comics, idx + 1))');
    expect(screen).toContain('else null to null');
    expect(screen).toContain('onPrevChapter = prevBook?.let { pb -> { onOpenBook?.invoke(pb) } },');
    expect(screen).toContain('onNextChapter = nextBook?.let { nb -> { onOpenBook?.invoke(nb) } },');
    expect(screen).toContain('chapterNavLabel = "本",');
  });

  it('单卷：书架上只有这一本漫画 → 不渲染「上一本 / 下一本」', async () => {
    stored.clear();
    stored.set(1, { ...book(1, '独卷', 100) });
    await mountAt(1);
    expect(pageLabel()).toContain('1 / 4');
    expect(host.querySelector('.comic-chapter-nav')).toBeNull();
    expect(navLabels()).toEqual([]);
  });

  it('多卷：首卷只有「下一本」，末卷只有「上一本」', async () => {
    await mountAt(1); // 甲300 · 夜250(锁定) · 乙200 · 丙100 → 甲是首卷
    expect(navLabels()).toEqual(['上一本', '下一本']);
    expect(navButton('上一本')?.disabled).toBe(true);
    expect(navButton('下一本')?.disabled).toBe(false);
    act(() => root.unmount());
    host.remove();

    await mountAt(3); // 丙是末卷
    expect(navButton('上一本')?.disabled).toBe(false);
    expect(navButton('下一本')?.disabled).toBe(true);
  });

  it('受保护分类未解锁的卷被整本剔除（不泄漏「私有书架里还有一本」）', async () => {
    await mountAt(1);
    // 甲300 · 乙200 · 丙100（夜250 被剔除）→ 点「下一本」应到乙(2)，不是夜(4)
    await act(async () => {
      navButton('下一本')?.click();
    });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(2);
    expect(pageLabel()).toContain('1 / 4');
  });

  it('解锁后受保护卷回到序列里，导航顺序与书架一致', async () => {
    h.privacy.unlocked = [2];
    refreshSnapshot();
    await mountAt(1);
    // 甲300 · 夜250 · 乙200 · 丙100 → 甲的下一本 = 夜(4)
    await act(async () => {
      navButton('下一本')?.click();
    });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(4);
  });

  it('相邻卷按钮不换路由（MainActivity.kt 的 selectBook 语义）', async () => {
    const main = kt(MAIN_ACTIVITY_KT);
    expect(main).toContain('onOpenBook = { nextBook ->');
    expect(main).toContain('viewModel.selectBook(nextBook)');
    await mountAt(1);
    await act(async () => {
      navButton('下一本')?.click();
    });
    await flush();
    expect(useAppStore.getState().route).toBe('comicReader');
  });

  it('神回上下文仍是整本一话 `local_<id>`（MainActivity.kt L1523-1531）', () => {
    const main = kt(MAIN_ACTIVITY_KT);
    expect(main).toContain('bookId = "local_${b.id}"');
    expect(main).toContain('chapterId = b.id.toString()');
    expect(main).toContain('chapterNumber = 1');
    const ctx = localComicGodContext(book(7, '卷', 0));
    expect(ctx).toEqual({
      bookId: 'local_7',
      chapterId: '7',
      bookTitle: '卷',
      chapterTitle: '卷',
      chapterNumber: 1,
    });
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ② 打开时应用续读位置
 * ══════════════════════════════════════════════════════════════════════ */

describe('打开时应用续读位置（ComicReaderScreen.kt L74-78 / ComicReaderCore.kt L401-410）', () => {
  it('Kotlin 原文：initialPage = currentChapterIndex 夹取到 [0, pages.last]', () => {
    const screen = kt(SCREEN_KT);
    expect(screen).toContain(
      'book.currentChapterIndex.coerceIn(0, (pages.size - 1).coerceAtLeast(0))',
    );
    expect(screen).toContain('initialPage = initialPage,');
  });

  it('books.currentChapterIndex 就是打开页（本地漫画一章 = 一页）', async () => {
    stored.set(1, { ...book(1, '甲卷', 300, '默认', 2) });
    await mountAt(1);
    expect(pageLabel()).toContain('3 / 4');
  });

  it('记录页数超过现有页数时夹到末页（导入后页数变少）', async () => {
    stored.set(1, { ...book(1, '甲卷', 300, '默认', 9) });
    chapters.set(1, chaptersFor(2));
    await mountAt(1);
    expect(pageLabel()).toContain('2 / 2');
  });

  it('逐章续读记录优先于书籍进度（resume_<bookKey>_<chapter>）', async () => {
    // `comicChapterStartPage` 规则 5：requested == 0（书里记第 1 页）且非纵向 → 用 resume.page
    window.localStorage.setItem(
      resumeKey('local_1', 'b1_c1'),
      JSON.stringify({ page: 3, scrollPage: -1, scrollOffset: 0 }),
    );
    await mountAt(1);
    expect(pageLabel()).toContain('4 / 4');
  });

  it('显式 initialPage 与记录不同时以 initialPage 为准（规则 2）', async () => {
    window.localStorage.setItem(
      resumeKey('local_1', 'b1_c1'),
      JSON.stringify({ page: 3, scrollPage: -1, scrollOffset: 0 }),
    );
    stored.set(1, { ...book(1, '甲卷', 300, '默认', 1) });
    await mountAt(1);
    expect(pageLabel()).toContain('2 / 4');
  });

  it('Kotlin 的 startPage 四步决议确实是这套语义', () => {
    const core = kt('app/src/main/java/com/example/ui/comic/ComicChapterResume.kt');
    expect(core).toContain('if (requested == Int.MAX_VALUE) count - 1');
    expect(core).toContain('else if (requested > 0 && requested != page) requested');
    expect(core).toContain('else if (vertical && scrollPage >= 0) scrollPage else if (requested > 0) requested else page');
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ③ 页 id 形状（逐章续读键与 Android 同形）
 * ══════════════════════════════════════════════════════════════════════ */

describe('页 id 形状 `b<bookId>_c<chapterId>`（ComicReaderScreen.kt L71-73）', () => {
  it('Kotlin 原文与 TS 的页面映射逐字同形', () => {
    const screen = kt(SCREEN_KT);
    expect(screen).toContain(
      'chapters.map { ComicPageRef.Local(id = "b${it.bookId}_c${it.id}", path = it.content) }',
    );
    const route = readFileSync('src/ui/pages/LocalComicReaderRoute.tsx', 'utf8');
    expect(route).toContain('return { kind: \'LOCAL\', id: `b${String(bookId)}_c${String(chapterKey)}`, path: chapter.content };');
  });

  it('真实挂载后写盘用的就是 Android 的续读键（第 1 章 = b<bookId>_c<chapter.id>）', async () => {
    await mountAt(1);
    // 章节 id = 1（`chaptersFor` 的 id = i + 1）→ chapterSig = pages[0].id = "b1_c1"
    expect(window.localStorage.getItem(resumeKey('local_1', 'b1_c1'))).not.toBeNull();
    // 旧形状（`1:0`）绝不能出现在磁盘上 —— 那会让 Android 备份的续读记录全部失效
    expect(window.localStorage.getItem(resumeKey('local_1', '1:0'))).toBeNull();
  });

  it('Kotlin 的 resume 键格式就是 `resume_<bookKey>_<chapter>`', () => {
    const store = kt(STORE_KT);
    expect(store).toContain('prefs.getString("resume_${bookKey}_$chapter", null)?.let {');
    expect(store).toContain('prefs.edit().putString("resume_${bookKey}_$chapter", resume.toJson().toString())');
    expect(resumeKey('local_12', 'b12_c7')).toBe('comic_reader_store:resume_local_12_b12_c7');
  });

  it('翻页后写盘的是「当前页号」而不是起始页', async () => {
    await mountAt(1);
    await act(async () => {
      buttonByLabel('下一页')?.click();
    });
    await flush();
    const raw = window.localStorage.getItem(resumeKey('local_1', 'b1_c1'));
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw as string)).toMatchObject({ page: 1 });
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ④ 条漫的像素级续读位置（ComicReaderCore.kt L729-736 / L1572-1599）
 * ══════════════════════════════════════════════════════════════════════ */

describe('条漫续读的像素偏移（ComicReaderCore.kt L732-736 / L1572-1599）', () => {
  it('Kotlin 原文：initialScrollOffset 只在 scrollPage == startRaw 时生效；上报带 flush', () => {
    const core = kt('app/src/main/java/com/example/ui/comic/ComicReaderCore.kt');
    expect(core).toContain(
      'initialScrollOffset = if (savedResume?.scrollPage == startRaw) savedResume.scrollOffset else 0,',
    );
    expect(core).toContain('resume = resume.copy(scrollPage = raw, scrollOffset = offset)');
    expect(core).toContain('if (bookKey != null && chapterSig != null) store.saveChapterResume(bookKey, chapterSig, resume, flush)');
    // 恢复过程中不上报（避免把中间位置写进记录）
    expect(core).toContain('.distinctUntilChanged().debounce(200).filterNotNull().collect');
  });

  it('条漫模式滚动后，续读记录里带上了像素偏移', async () => {
    stored.set(1, { ...book(1, '甲卷', 300) });
    // 预置全局配置为条漫：路由自己 new 的 `ComicSettingsStore` 读的就是
    // `comic_reader_store:global_config`，与 Android 的 SharedPreferences 同名键。
    window.localStorage.setItem(
      comicPrefsKey(KEY_GLOBAL_CONFIG),
      comicReaderConfigToJsonString({
        ...DEFAULT_COMIC_READER_CONFIG,
        mode: 'WEBTOON',
        direction: 'TTB',
        bgType: 'BLACK',
      }),
    );
    await mountAt(1);
    const scroll = host.querySelector('.comic-vertical-scroll') as HTMLElement | null;
    expect(scroll).not.toBeNull();
    if (scroll === null) return;
    scroll.scrollTop = 150;
    await act(async () => {
      scroll.dispatchEvent(new Event('scroll', { bubbles: true }));
      // Kotlin L1585 `debounce(200)`：滚动停下 200ms 后才落盘
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 260);
      });
    });
    await flush(2);

    const entries = Object.keys(window.localStorage).filter((key) => key.includes('resume_local_1_'));
    expect(entries.length).toBeGreaterThan(0);
    const parsed = JSON.parse(window.localStorage.getItem(entries[0] as string) ?? '{}') as {
      scrollPage?: number;
      scrollOffset?: number;
    };
    // 首可见项 = 第 0 项（页 0），项内偏移 = 150
    expect(parsed.scrollPage).toBe(0);
    expect(parsed.scrollOffset).toBe(150);
  });

  it('恢复时用记录的像素偏移定位（不是回到长图顶部）', async () => {
    stored.set(1, { ...book(1, '甲卷', 300) });
    window.localStorage.setItem(
      comicPrefsKey(KEY_GLOBAL_CONFIG),
      comicReaderConfigToJsonString({
        ...DEFAULT_COMIC_READER_CONFIG,
        mode: 'WEBTOON',
        direction: 'TTB',
        bgType: 'BLACK',
      }),
    );
    window.localStorage.setItem(
      resumeKey('local_1', 'b1_c1'),
      JSON.stringify({ page: 0, scrollPage: 0, scrollOffset: 120 }),
    );
    await mountAt(1);
    const scroll = host.querySelector('.comic-vertical-scroll') as HTMLElement | null;
    expect(scroll).not.toBeNull();
    // `restoring` 会连续几帧把 scrollTop 对齐到「首项顶部 + 120」
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 120);
      });
    });
    await flush(2);
    expect(Math.round(scroll?.scrollTop ?? -1)).toBe(120);
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ⑤ 迟到的旧卷进度写不串新卷
 * ══════════════════════════════════════════════════════════════════════ */

describe('换卷时的陈旧写入闸门（MainViewModel.kt L888-889）', () => {
  it('Kotlin 原文：updateProgress 先比对 selectedBook 的 id', () => {
    const vm = kt(MAIN_VM_KT);
    expect(vm).toContain('fun updateProgress(bookId: Int, chapterIndex: Int, scrollOffset: Int, isFinished: Boolean) {');
    expect(vm).toContain('if (_selectedBook.value?.id != bookId) return');
    const route = readFileSync('src/ui/pages/LocalComicReaderRoute.tsx', 'utf8');
    expect(route).toContain('if (useAppStore.getState().currentBookId !== bookId) return;');
  });

  it('换卷后新卷自己的进度照常落库，且落的是新卷的页号', async () => {
    await mountAt(1);
    const save = vi.fn();
    useAppStore.setState({ saveReaderProgress: save });
    await act(async () => {
      navButton('下一本')?.click();
    });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(2);
    save.mockClear();

    // 新卷（乙）自己的翻页回调
    await act(async () => {
      buttonByLabel('下一页')?.click();
    });
    await flush();
    expect(save).toHaveBeenCalledWith(1, 0, false);
  });

  it('换卷期间旧卷内容立即卸载（不残留旧标题）', async () => {
    await mountAt(1);
    await act(async () => {
      navButton('下一本')?.click();
    });
    await flush(1);
    expect(host.textContent).not.toContain('甲卷');
  });

  it('父组件重渲染不重复回写进度（Kotlin 的 effect 只有 currentSpread / layout 两把键）', async () => {
    await mountAt(1);
    const save = vi.fn();
    useAppStore.setState({ saveReaderProgress: save });
    save.mockClear();
    // 隐私快照发布 → 路由重渲染 → 内联 `onPageChanged` 换身份。
    // 旧实现把 `onPageChanged` 列进进度 effect 的依赖，于是每次父渲染都会
    // 重写 `resume_*` / `bookState` 并再调一次 `onPageChanged`（= 又一次
    // `saveReaderProgress` + `updateBookProgress`）。
    await act(async () => {
      h.privacy.unlocked = [2];
      refreshSnapshot();
    });
    await flush(2);
    expect(save).not.toHaveBeenCalled();
  });
});
