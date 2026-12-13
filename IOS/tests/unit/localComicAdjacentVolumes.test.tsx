/**
 * localComicAdjacentVolumes.test.tsx — 本地漫画「连续阅读」的相邻卷导航
 * （Android `ComicReaderScreen.kt` L100-107 / L118-125、`MainActivity.kt` L1502-1510）。
 *
 * 权威源逐行：
 *   DownloadedComicShelf.kt: localComicNeighbours 只在同分类、同源、同作品中续读。
 *   KT L123-124  `onPrevChapter = prevBook?.let { pb -> { onOpenBook?.invoke(pb) } }`（下一本同理）
 *   KT L125      `chapterNavLabel = "本"`
 *   KT L1508-10  `onOpenBook = { nextBook -> viewModel.selectBook(nextBook) }` —— **不**换路由
 *   KT VM L889   `updateProgress` 先比对 `_selectedBook.value?.id != bookId` 才落库
 *
 * 覆盖：
 *   ① 排序/相邻判定逐值（只收 COMIC、目录序、无可靠顺序 → 两端 null）
 *   ② 受保护分类：锁定 → 整本从候选里剔除（不暴露「私有书架里还有一本」）；
 *      解锁 → 回到序列里
 *   ③ 路由接线：`chapterNavLabel === "本"`、神回上下文保持 `local_<id>`、
 *      点「下一本」在同一路由内切书（`currentBookId` 变更、路由不变）
 *   ④ 生命周期：换书时旧书内容立即卸载（不残留旧标题），旧书迟到的
 *      `onPageChanged` 不写进新书进度
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：
 * `react-dom/client` + `act`。仓储用内存替身（可控的延迟 getBook）以便观测
 * 「新书尚未装载」的那一帧。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow, CategoryRow, ChapterRow } from '@core/library/bookTypes';
import type { ComicReaderPageProps } from '@ui/pages/ComicReaderPage';
import { adjacentComicVolumes, NO_ADJACENT_VOLUMES } from '@ui/pages/LocalComicReaderRoute';

/* ══════════════════════════════════════════════════════════════════════
 * 模块替身
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * `useSyncExternalStore` 要求 `getSnapshot` 返回**同一引用**直到状态真的变化
 * （真 `PrivacyService.getSnapshot` 返回缓存的 `this.state`）。替身也必须缓存，
 * 否则每帧新对象 → "Maximum update depth exceeded"。
 */
const h = vi.hoisted(() => ({
  props: [] as ComicReaderPageProps[],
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

/** 隐私状态变更后重算缓存快照（只有真变化才换引用）。 */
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
      !h.privacy.enabled ||
      !category.isProtected ||
      h.privacy.unlocked.includes(category.id),
  }),
}));
vi.mock('@ui/hooks/useReadingStatistics', () => ({ useReadingStatistics: () => undefined }));
vi.mock('@core/library/libraryRuntime', async (importOriginal) => ({
  ...await importOriginal<typeof import('@core/library/libraryRuntime')>(),
  getLibraryRuntime: () => ({
    comicDownloads: {
      tasks: () => new Map([...orders].map(([path, order]) => [
        path, { status: 'SUCCESS', book: { sourceId: 'src', id: 'series' }, chapter: { order } },
      ])),
      directory: async (key: string) => key,
    },
  }),
}));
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
        <span data-testid="god">{props.godContext?.bookId ?? ''}</span>
        <button type="button" onClick={() => props.onPrevChapter?.()}>prev</button>
        <button type="button" onClick={() => props.onNextChapter?.()}>next</button>
        <button type="button" onClick={() => props.onPageChanged?.(7, false)}>page</button>
      </div>
    );
  },
}));

import { setBookRepository, useAppStore } from '@ui/state/appStore';
import { LocalComicReaderRoute } from '@ui/pages/LocalComicReaderRoute';

/* ══════════════════════════════════════════════════════════════════════
 * 夹具
 * ══════════════════════════════════════════════════════════════════════ */

const CATEGORIES: CategoryRow[] = [
  { id: 1, name: '默认', isProtected: 0 },
  { id: 2, name: '私密', isProtected: 1 },
];

function book(id: number, title: string, lastReadTime: number, category = '默认'): BookRow {
  return {
    id,
    title,
    author: null,
    filePath: 'dir' + String(id),
    coverUri: null,
    category,
    currentChapterIndex: 0,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: 1,
    contentType: 'COMIC',
    addedTime: 1,
    lastReadTime,
    sourceId: 'src',
    comicId: 'series',
  };
}

const orders = new Map([['dir1', 10], ['dir2', 20], ['dir3', 30], ['dir4', 15]]);
const BOOKS: BookRow[] = [
  book(1, '甲卷', 300),
  book(2, '乙卷', 200),
  book(3, '丙卷', 500),
  book(4, '夜之卷', 250, '私密'),
  { ...book(5, '乙卷', 240), comicId: 'different' },
  { ...book(6, '乙卷', 230), sourceId: 'other' },
];

const CHAPTERS: Record<number, ChapterRow[]> = Object.fromEntries(
  BOOKS.map((row) => [
    row.id as number,
    [{ id: (row.id as number) * 10, bookId: row.id as number, chapterOrder: 0, title: '页1', content: `/comic/${String(row.id)}-1.png`, startCharIndex: 0, endCharIndex: 0 }],
  ]),
);

/** 可控延迟：`gate` 里有 id 时该书的 `getBook` 挂起，直到测试显式放行。 */
const gate = new Map<number, (row: BookRow | null) => void>();
const stored = new Map<number, BookRow>(BOOKS.map((row) => [row.id as number, { ...row }]));

const repository = {
  getBook: (id: number): Promise<BookRow | null> =>
    gate.has(id)
      ? new Promise((resolve) => gate.set(id, resolve))
      : Promise.resolve(stored.get(id) ?? null),
  listChapters: async (id: number) => CHAPTERS[id] ?? [],
  getBookmarks: async () => [],
  getBookshelf: async () => [...stored.values()],
  listCategories: async () => CATEGORIES,
  updateBookProgress: async (id: number, index: number, offset: number, finished: boolean) => {
    const row = stored.get(id);
    if (row !== undefined) Object.assign(row, { currentChapterIndex: index, scrollOffset: offset, isFinished: finished ? 1 : 0, lastReadTime: Date.now() });
  },
} as unknown as BookRepository;

let host: HTMLDivElement;
let root: Root;

function text(testId: string): string {
  return host.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '';
}

function click(label: string): void {
  const button = [...host.querySelectorAll('button')].find((el) => el.textContent === label);
  if (button === undefined) throw new Error(`找不到按钮：${label}`);
  button.click();
}

async function flush(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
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
  await act(async () => { root.render(<LocalComicReaderRoute />); });
  await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.props.length = 0;
  h.privacy.loaded = true;
  h.privacy.enabled = true;
  h.privacy.unlocked = [];
  h.privacy.listeners.clear();
  refreshSnapshot();
  gate.clear();
  stored.clear();
  for (const row of BOOKS) stored.set(row.id as number, { ...row });
  document.body.innerHTML = '';
});

afterEach(() => {
  // 纯判定用例不挂载，root/host 可能未被赋值
  if (root !== undefined) act(() => { root.unmount(); });
  host?.remove();
  setBookRepository(null);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});

/* ══════════════════════════════════════════════════════════════════════
 * ① 纯判定（KT L101-107 / L144-145）
 * ══════════════════════════════════════════════════════════════════════ */

describe('adjacentComicVolumes — 连续阅读候选', () => {
  const input = { books: BOOKS, categories: CATEGORIES, orderByPath: orders, bookId: 2, canAccessProtected: () => true };

  it('只按同分类、同源、同作品的目录序定位前后各一本，阅读时间不影响顺序', () => {
    expect(adjacentComicVolumes(input)).toEqual({ previousId: 1, nextId: 3 });
    expect(adjacentComicVolumes({ ...input, bookId: 1 })).toEqual({ previousId: null, nextId: 2 });
    expect(adjacentComicVolumes({ ...input, bookId: 3 }))
      .toEqual({ previousId: 2, nextId: null });
  });

  it('目录序缺失或有歧义时不跳卷', () => {
    const missing = new Map(orders);
    missing.delete('dir1');
    expect(adjacentComicVolumes({ ...input, orderByPath: missing })).toEqual(NO_ADJACENT_VOLUMES);
    expect(adjacentComicVolumes({ ...input, orderByPath: new Map(orders).set('dir3', 20) }))
      .toEqual(NO_ADJACENT_VOLUMES);
  });

  it('小说 / 非漫画行不进候选（filter isComic，KT L102）', () => {
    const novels = [...BOOKS, { ...book(9, '小说', 999), contentType: 'NOVEL' }];
    expect(adjacentComicVolumes({ ...input, books: novels })).toEqual({ previousId: 1, nextId: 3 });
  });

  it('找不到自己时两端都为 null（不是回退到首/末本）', () => {
    expect(adjacentComicVolumes({ ...input, bookId: 99 }))
      .toEqual(NO_ADJACENT_VOLUMES);
  });

  it('锁定的受保护分类整本剔除；解锁后回到序列', () => {
    const books = BOOKS.map((row) => ({ ...row, category: '私密' }));
    expect(adjacentComicVolumes({ ...input, books, canAccessProtected: () => false })).toEqual(NO_ADJACENT_VOLUMES);
    expect(adjacentComicVolumes({ ...input, books })).toEqual({ previousId: 4, nextId: 3 });
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ② 路由接线（KT L118-125 / MainActivity L1502-1510）
 * ══════════════════════════════════════════════════════════════════════ */

describe('LocalComicReaderRoute — 相邻卷接线', () => {
  it('无作品标识时不传相邻回调，即使标题与目录路径看似匹配', async () => {
    stored.set(2, { ...book(2, '乙卷', 200), comicId: null });
    await mountAt(2);
    expect(h.props.at(-1)?.onPrevChapter).toBeNull();
    expect(h.props.at(-1)?.onNextChapter).toBeNull();
  });

  it('chapterNavLabel="本"、神回键保持 local_<id>，点「下一本」在同一路由内切书', async () => {
    await mountAt(2);
    expect(text('title')).toBe('乙卷');
    expect(text('label')).toBe('本');
    expect(text('god')).toBe('local_2');
    const props = h.props.at(-1);
    expect(props?.loadGodPage).toBeTypeOf('function');
    // 丙卷最近读过，仍是乙卷的下一卷。
    expect(typeof props?.onNextChapter).toBe('function');

    await act(async () => { click('next'); });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(3);
    expect(useAppStore.getState().route).toBe('comicReader');
    expect(text('title')).toBe('丙卷');
    expect(text('god')).toBe('local_3');
  });

  it('锁定分类的漫画不出现在上一本/下一本里（不泄漏私有书架）', async () => {
    await mountAt(1); // 甲300 · 夜250(锁定) · 乙200
    expect(typeof h.props.at(-1)?.onNextChapter).toBe('function');
    await act(async () => { click('next'); });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(2); // 乙，而不是「夜之卷」
  });

  it('两端没有邻居时回调为 null（按钮禁用，KT L123-124 的 ?.let）', async () => {
    await mountAt(3);
    const props = h.props.at(-1);
    expect(props?.onPrevChapter).toBeTypeOf('function');
    expect(props?.onNextChapter).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * ③ 路由生命周期（防止旧书内容 / 旧页回调串到新书）
 * ══════════════════════════════════════════════════════════════════════ */

describe('LocalComicReaderRoute — 换书期间的陈旧状态', () => {
  it('新书未装载完时不残留旧书内容，装载后显示新书', async () => {
    await mountAt(2);
    expect(text('title')).toBe('乙卷');
    // 让丙卷的 getBook 挂起，观察「换书中的那一帧」
    gate.set(3, () => undefined);
    await act(async () => { click('next'); });
    await flush(2);
    expect(text('title')).toBe('');
    expect(host.textContent).toContain('正在打开漫画…');
    expect(host.textContent).not.toContain('乙卷');
    // 放行
    const resolve = gate.get(3);
    gate.delete(3);
    await act(async () => {
      resolve?.(stored.get(3) ?? null);
    });
    await flush();
    expect(text('title')).toBe('丙卷');
  });

  it('旧书迟到的 onPageChanged 不写进新书（KT VM L889 的 selectedBook 比对）', async () => {
    await mountAt(2);
    const staleBookId = useAppStore.getState().currentBookId;
    const staleCallback = h.props.at(-1)?.onPageChanged;
    const save = vi.fn();
    useAppStore.setState({ saveReaderProgress: save });

    await act(async () => { click('next'); });
    await flush();
    expect(useAppStore.getState().currentBookId).toBe(3);
    expect(useAppStore.getState().currentBookId).not.toBe(staleBookId);
    save.mockClear();

    // 旧书（乙卷）的页面回调迟到 —— 必须被生命周期闸门丢掉
    await act(async () => { staleCallback?.(5, false); });
    expect(save).not.toHaveBeenCalled();

    // 新书自己的回调照常落库
    await act(async () => { h.props.at(-1)?.onPageChanged?.(2, false); });
    expect(save).toHaveBeenCalledWith(2, 0, false);
  });
});
