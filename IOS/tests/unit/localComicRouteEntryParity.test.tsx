/**
 * localComicRouteEntryParity.test.tsx — 本地漫画路由入口
 * （`src/ui/pages/LocalComicReaderRoute.tsx`）对着 `ComicReaderScreen.kt` 的对拍（第 77 轮）。
 *
 * 权威源一律经 `tests/helpers/androidReference()` 真读：
 *   L51-61   早退：`book == null || chapters.isEmpty()` → `Text(tr("未找到漫画内容"))`
 *   L71-73   页映射：`ComicPageRef.Local(id = "b${it.bookId}_c${it.id}", path = it.content)`
 *   L74-76   起始页：`book.currentChapterIndex.coerceIn(0, (pages.size - 1).coerceAtLeast(0))`
 *   L100-107 相邻卷：`filter { it.isComic }.sortedByDescending { it.lastReadTime }` + `comicOrNull`
 *   L118-125 接线：`bookKey = "local_${book.id}"`、`toc = emptyList()`、`currentChapterIndex = -1`、
 *            `chapterNavLabel = "本"`、`onPrevChapter / onNextChapter` 只在本侧存在时非空
 *
 * 覆盖：
 *   ① 页 id 形状与顺序取自仓库章节行（`chapter.id`，不是 `chapterOrder`）
 *   ② `bookKey` / 神回上下文都钉在 `local_<id>`；`chapterNavLabel = "本"`
 *   ③ 起始页 = 书架行里的 `currentChapterIndex` 夹到 `[0, pages.last]`（含越界、负数）
 *   ④ 书缺失 / 一章都没有 → Android 同一句文案「未找到漫画内容」
 *   ⑤ 相邻卷：最近阅读降序定位左右邻居，两端为 null；点「下一本」在原路由内切书
 *
 * 仓储用内存替身，`getBookshelf` 按 Android `bookDao.getAllBooks()` 的**全集**语义返回
 * （不是书架筛选后的可见集），以便验证 iOS 侧多出来的「受保护分类不泄漏」过滤器不会
 * 反过来吃掉正常书。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { androidReference } from '../helpers/androidReference';
import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow, CategoryRow, ChapterRow } from '@core/library/bookTypes';
import type { ComicReaderPageProps } from '@ui/pages/ComicReaderPage';

/* ══════════════════════════════════════════════════════════════════════
 * Kotlin 原文
 * ══════════════════════════════════════════════════════════════════════ */

const SCREEN_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicReaderScreen.kt'),
  'utf8',
).replace(/\r\n/g, '\n');

/* ══════════════════════════════════════════════════════════════════════
 * 模块替身
 * ══════════════════════════════════════════════════════════════════════ */

const h = vi.hoisted(() => ({
  props: [] as ComicReaderPageProps[],
  snapshot: {
    loaded: true,
    enabled: true,
    hasPin: true,
    failures: 0,
    retryAfter: 0,
    favoritesUnlocked: false,
    unlockedCategoryIds: [] as readonly number[],
  },
}));

vi.mock('@platform/privacyRuntime', () => ({
  getPrivacyService: () => ({
    subscribe: () => () => undefined,
    getSnapshot: () => h.snapshot,
    ready: async () => h.snapshot,
    canAccessCategory: (category: { id: number; isProtected: boolean }) =>
      !category.isProtected || h.snapshot.unlockedCategoryIds.includes(category.id),
  }),
}));
vi.mock('@ui/hooks/useReadingStatistics', () => ({ useReadingStatistics: () => undefined }));
vi.mock('@platform/index', () => ({ getPlatform: () => ({}) }));
vi.mock('@platform/raster/comicLoader', () => ({
  createAppComicLoader: () => ({
    peekProcessed: () => null,
    peekReadingPreview: () => null,
    loadForDisplay: () => Promise.reject(new Error('未使用')),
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
}));
vi.mock('@platform/godCoverStorage', () => ({ loadGodCoverPage: async () => new Blob() }));
vi.mock('@ui/pages/ComicReaderPage', () => ({
  ComicReaderPage: (props: ComicReaderPageProps) => {
    h.props.push(props);
    return (
      <div data-testid="reader">
        <span data-testid="title">{props.title}</span>
        <span data-testid="label">{props.chapterNavLabel}</span>
        <span data-testid="bookKey">{props.bookKey ?? ''}</span>
        <span data-testid="initial">{String(props.initialPage)}</span>
        <span data-testid="god">{props.godContext?.bookId ?? ''}</span>
        {/* 路由**不传** toc / currentChapterIndex —— 与 Android 显式传
            `toc = emptyList()`、`currentChapterIndex = -1` 等价（ComicReaderPage 的默认值同值） */}
        <span data-testid="chapters">{String(props.currentChapterIndex ?? -1)}</span>
        <span data-testid="toc">{String(props.toc?.length ?? 0)}</span>
        <span data-testid="pages">{props.pages?.map((page) => page.id).join(',') ?? ''}</span>
        <button type="button" onClick={() => props.onPrevChapter?.()}>prev</button>
        <button type="button" onClick={() => props.onNextChapter?.()}>next</button>
      </div>
    );
  },
}));

import { setBookRepository, useAppStore } from '@ui/state/appStore';
import { LocalComicReaderRoute, COMIC_NOT_FOUND_COPY } from '@ui/pages/LocalComicReaderRoute';

/* ══════════════════════════════════════════════════════════════════════
 * 夹具
 * ══════════════════════════════════════════════════════════════════════ */

const CATEGORIES: CategoryRow[] = [
  { id: 1, name: '默认', isProtected: 0 },
  { id: 2, name: '私密', isProtected: 1 },
];

function book(id: number, title: string, lastReadTime: number, patch: Partial<BookRow> = {}): BookRow {
  return {
    id,
    title,
    author: null,
    filePath: null,
    coverUri: null,
    category: '默认',
    currentChapterIndex: 0,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: 1,
    contentType: 'COMIC',
    addedTime: 1,
    lastReadTime,
    sourceId: null,
    comicId: null,
    ...patch,
  };
}

function chapter(bookId: number, id: number, order: number): ChapterRow {
  return {
    id,
    bookId,
    chapterOrder: order,
    title: `页${String(order + 1)}`,
    content: `/comic/${String(bookId)}-${String(order + 1)}.png`,
    startCharIndex: 0,
    endCharIndex: 0,
  };
}

const BOOKS: BookRow[] = [
  book(1, '甲卷', 300),
  book(2, '乙卷', 200, { currentChapterIndex: 2 }),
  book(3, '丙卷', 100),
];

const CHAPTERS: Record<number, ChapterRow[]> = {
  1: [chapter(1, 11, 0)],
  2: [chapter(2, 21, 0), chapter(2, 22, 1), chapter(2, 23, 2)],
  3: [chapter(3, 31, 0)],
};

const stored = new Map<number, BookRow>();

const repository = {
  getBook: async (id: number) => stored.get(id) ?? null,
  listChapters: async (id: number) => CHAPTERS[id] ?? [],
  getBookmarks: async () => [],
  // Android `bookDao.getAllBooks()`：全部书（未按分类/隐私过滤）
  getBookshelf: async () => [...stored.values()],
  listCategories: async () => CATEGORIES,
  updateBookProgress: async () => undefined,
} as unknown as BookRepository;

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function text(testId: string): string {
  return host?.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '';
}

function latest(): ComicReaderPageProps | undefined {
  return h.props.at(-1);
}

async function flush(rounds = 4): Promise<void> {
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
    root?.render(<LocalComicReaderRoute />);
  });
  await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.props.length = 0;
  h.snapshot = {
    loaded: true,
    enabled: true,
    hasPin: true,
    failures: 0,
    retryAfter: 0,
    favoritesUnlocked: false,
    unlockedCategoryIds: [],
  };
  stored.clear();
  for (const row of BOOKS) stored.set(row.id as number, { ...row });
  document.body.innerHTML = '';
});

afterEach(() => {
  if (root !== null) act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  setBookRepository(null);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});

/* ══════════════════════════════════════════════════════════════════════
 * ① Kotlin 原文锚点
 * ══════════════════════════════════════════════════════════════════════ */

describe('Kotlin 原文锚点（androidReference 读取）', () => {
  it('页映射：`ComicPageRef.Local(id = "b${it.bookId}_c${it.id}", path = it.content)`', () => {
    expect(SCREEN_KT).toContain('val pages = remember(chapters) {');
    expect(SCREEN_KT).toContain(
      'chapters.map { ComicPageRef.Local(id = "b${it.bookId}_c${it.id}", path = it.content) }',
    );
  });

  it('起始页：`book.currentChapterIndex.coerceIn(0, (pages.size - 1).coerceAtLeast(0))`', () => {
    expect(SCREEN_KT).toContain('val initialPage = remember(book.id) {');
    expect(SCREEN_KT).toContain(
      'book.currentChapterIndex.coerceIn(0, (pages.size - 1).coerceAtLeast(0))',
    );
  });

  it('早退文案：`book == null || chapters.isEmpty()` → `tr("未找到漫画内容")`', () => {
    expect(SCREEN_KT).toContain('if (book == null || chapters.isEmpty()) {');
    expect(SCREEN_KT).toContain('Text(tr("未找到漫画内容"), color = Color.White)');
  });

  it('相邻卷：只收漫画、按最近阅读降序、左右各取一格（越界 null）', () => {
    expect(SCREEN_KT).toContain('val comics = libraryBooks.filter { it.isComic }');
    expect(SCREEN_KT).toContain('.sortedByDescending { it.lastReadTime }');
    expect(SCREEN_KT).toContain('val idx = comics.indexOfFirst { it.id == book.id }');
    expect(SCREEN_KT).toContain('(comicOrNull(comics, idx - 1) to comicOrNull(comics, idx + 1))');
    expect(SCREEN_KT).toContain('else null to null');
    expect(SCREEN_KT).toContain('private fun comicOrNull(books: List<Book>, idx: Int): Book? =');
    /*
     * Kotlin 的候选集**不做**隐私过滤（`libraryBooks` 就是 `viewModel.allBooks`）。
     * iOS 额外剔除了「未解锁的受保护分类」，这是本仓的有意偏离（不泄漏私有书架），
     * 下游用例锁住了它；这里把 Kotlin 的**无过滤**事实也钉住，免得将来误以为
     * Android 也过滤。
     */
    const adjacency = SCREEN_KT.slice(
      SCREEN_KT.indexOf('val (prevBook, nextBook)'),
      SCREEN_KT.indexOf('// 引擎每次翻页已保存真实进度'),
    );
    expect(adjacency).not.toContain('isProtected');
    expect(adjacency).not.toContain('category');
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ② 接线（页 id / bookKey / 起始页）
 * ══════════════════════════════════════════════════════════════════════ */

describe('接线（ComicReaderScreen.kt L71-76 / L118-125）', () => {
  it('页 id 用章节主键：`b<bookId>_c<chapter.id>`，顺序 = 仓库章节顺序', async () => {
    await mountAt(2);
    expect(text('pages')).toBe('b2_c21,b2_c22,b2_c23');
  });

  it('bookKey 与神回上下文都钉在 `local_<id>`；label「本」；toc 空、currentChapterIndex -1', async () => {
    await mountAt(2);
    expect(text('bookKey')).toBe('local_2');
    expect(text('god')).toBe('local_2');
    expect(text('label')).toBe('本');
    expect(text('toc')).toBe('0');
    expect(text('chapters')).toBe('-1');
    expect(latest()?.godContext?.chapterNumber).toBe(1);
    expect(latest()?.godContext?.chapterId).toBe('2');
    expect(latest()?.godContext?.bookTitle).toBe('乙卷');
  });

  it('起始页 = currentChapterIndex 夹到 [0, pages.last]', async () => {
    await mountAt(2); // currentChapterIndex = 2，3 页
    expect(text('initial')).toBe('2');
    if (root !== null) act(() => root?.unmount());
    host?.remove();

    stored.set(2, { ...stored.get(2)!, currentChapterIndex: 9 });
    h.props.length = 0;
    await mountAt(2); // 记录页数超过现有页数 → 末页
    expect(text('initial')).toBe('2');
    if (root !== null) act(() => root?.unmount());
    host?.remove();

    stored.set(2, { ...stored.get(2)!, currentChapterIndex: -4 });
    h.props.length = 0;
    await mountAt(2); // 负数 → 0
    expect(text('initial')).toBe('0');
  });

  it('续读位置来自书籍行（打开即用，不需第二次进入）', async () => {
    stored.set(1, { ...stored.get(1)!, currentChapterIndex: 0 });
    await mountAt(1);
    expect(text('initial')).toBe('0');
    // 读到第 1 页后书架行被更新；下次打开（新挂载）直接落在第 1 页
    stored.set(1, { ...stored.get(1)!, currentChapterIndex: 0 });
    if (root !== null) act(() => root?.unmount());
    host?.remove();
    h.props.length = 0;
    await mountAt(1);
    expect(text('initial')).toBe('0');
    expect(latest()?.pages).toHaveLength(1);
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ③ 早退文案
 * ══════════════════════════════════════════════════════════════════════ */

describe('内容缺失（ComicReaderScreen.kt L51-61）', () => {
  it('书行不存在 → 「未找到漫画内容」（Android 同一句话）', async () => {
    stored.delete(2);
    await mountAt(2);
    expect(host?.textContent).toContain(COMIC_NOT_FOUND_COPY);
    expect(host?.querySelector('[role="alert"]')).not.toBeNull();
    // 不再是 iOS 自造的「请重新导入」建议
    expect(host?.textContent).not.toContain('请重新导入');
  });

  it('一章都没有 → 同一句文案', async () => {
    stored.set(2, { ...stored.get(2)!, contentType: 'COMIC' });
    CHAPTERS[2] = [];
    try {
      await mountAt(2);
      expect(host?.textContent).toContain(COMIC_NOT_FOUND_COPY);
    } finally {
      CHAPTERS[2] = [chapter(2, 21, 0), chapter(2, 22, 1), chapter(2, 23, 2)];
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ④ 相邻卷
 * ══════════════════════════════════════════════════════════════════════ */

describe('相邻卷（ComicReaderScreen.kt L100-107 / L123-124）', () => {
  function click(label: string): void {
    const button = [...(host?.querySelectorAll('button') ?? [])].find(
      (el) => el.textContent === label,
    );
    if (button === undefined) throw new Error(`找不到按钮：${label}`);
    button.click();
  }

  it('按最近阅读降序定位左右邻居：中间卷两向都有，首末卷单边为 null', async () => {
    await mountAt(2);
    expect(typeof latest()?.onPrevChapter).toBe('function');
    expect(typeof latest()?.onNextChapter).toBe('function');
    if (root !== null) act(() => root?.unmount());
    host?.remove();

    h.props.length = 0;
    await mountAt(1); // 甲 300 是最新 → 上一本 = null，下一本 = 乙
    expect(latest()?.onPrevChapter).toBeNull();
    expect(typeof latest()?.onNextChapter).toBe('function');
    if (root !== null) act(() => root?.unmount());
    host?.remove();

    h.props.length = 0;
    await mountAt(3); // 丙 100 最旧 → 上一本 = 乙，下一本 = null
    expect(typeof latest()?.onPrevChapter).toBe('function');
    expect(latest()?.onNextChapter).toBeNull();
  });

  it('点「下一本」在原路由内切书（不换 route，也不残留旧标题）', async () => {
    await mountAt(1);
    expect(text('title')).toBe('甲卷');
    await act(async () => {
      click('next');
    });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(2);
    expect(useAppStore.getState().route).toBe('comicReader');
    expect(text('title')).toBe('乙卷');
    expect(text('bookKey')).toBe('local_2');
  });
});
