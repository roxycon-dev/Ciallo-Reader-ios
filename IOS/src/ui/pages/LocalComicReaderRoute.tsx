import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ComicReaderPage } from './ComicReaderPage';
import { getBookRepository, useAppStore } from '@ui/state/appStore';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { getPlatform } from '@platform/index';
import { getPrivacyService } from '@platform/privacyRuntime';
import type { PrivacyService, PrivacyState } from '@core/privacy/privacyService';
import { createAppComicLoader } from '@platform/raster/comicLoader';
import { loadGodCoverPage } from '@platform/godCoverStorage';
import { DEFAULT_CATEGORY, isComicBook, type BookRow, type CategoryRow, type ChapterRow } from '@core/library/bookTypes';
import type { ComicPageLoaderPort, ComicPageRef } from '@core/comic/comicReaderCore';
import type { GodMomentContext } from '@core/god/godReaderBinding';
import { useReadingStatistics } from '@ui/hooks/useReadingStatistics';

/** Kotlin `ComicReaderScreen.kt` L58 `tr("未找到漫画内容")` —— 书缺失 / 一章都没有时的同一句文案。 */
export const COMIC_NOT_FOUND_COPY = '未找到漫画内容';

// Android treats the entire local volume as a single chapter.
export function localComicGodContext(book: BookRow): GodMomentContext | null {
  const id = book.id;
  if (id === undefined || !Number.isFinite(id)) return null;
  return {
    bookId: `local_${String(id)}`,
    chapterId: String(id),
    bookTitle: book.title,
    chapterTitle: book.title,
    chapterNumber: 1,
  };
}

/**
 * Kotlin `ComicReaderScreen.kt:118` 的 `bookKey = "local_${book.id}"` —— 漫画设置仓库里
 * 「每本漫画独立配置 / 阅读状态 / 逐章续读」三类键的**共同前缀**。
 *
 * 旧实现写的是 `local:${id}`（冒号）。这不只是样式差异：磁盘键是
 * `book_cfg_local:12` / `book_state_local:12` / `resume_local:12_<chapter>`，而
 * `PortableSettings.kt` 的键迁移正则 `^(?:book_cfg_|book_state_|resume_)(\d+)(?:_|$)`
 * 要求前缀后**紧跟数字** —— 冒号让这三类键在跨设备导入时**完全不匹配**，换机后
 * 每本漫画的配置、旋转/合页状态与逐章续读全部丢失（Android 的 `local_12` 能匹配，
 * 因为 `book_cfg_` 后面正好是 `12`）。
 *
 * 与 Android 同形后，`local_12` 的 `book_cfg_local_12` 依然不匹配那条正则（Kotlin 也一样），
 * 但至少两端**同样地**不匹配，而不是 iOS 单方面错形。
 */
function localComicBookKey(id: number): string {
  return `local_${String(id)}`;
}

/**
 * Kotlin `ComicReaderScreen.kt:71-73` —— 每章节一行 ↔ 一页：
 *
 * ```kotlin
 * val pages = remember(chapters) {
 *     chapters.map { ComicPageRef.Local(id = "b${it.bookId}_c${it.id}", path = it.content) }
 * }
 * ```
 *
 * 页 id 是 `<bookId>_<chapter 主键>`，**不是** `<bookId>:<chapterOrder>`。
 *
 * 为什么这条形状必须与 Android 一致（不只是"好不好看"）：
 *   ① 本页 `toc = emptyList()`，所以阅读器的 `chapterSig` 会回落到 `pages[0].id`
 *      （`ComicReaderCore.kt:401`），进而成为逐章续读的键
 *      `resume_<bookKey>_<chapterSig>`（`ComicSettingsStore.kt:266-276`）。
 *      Android 存的是 `resume_local_12_b12_c7`；iOS 旧实现存的是
 *      `resume_local_12_12:0` —— 两端**永不互通**，从 Android 导入的
 *      `PortableSettings` 备份里那些续读记录在 iOS 上一条都用不上。
 *   ② `bookState.pageRotations` / `mergeAnchors` 的键、以及
 *      `comicCacheKey(ref, …)` 的字节缓存身份都取自页 id。
 *
 * `chapter.id` 是 `Chapter` 的主键（Room `@PrimaryKey(autoGenerate = true)`）。
 * 仓库读出来的行一定带 id；只有测试替身/新建未落库的行才可能缺，故回落
 * `chapterOrder`（= 该行在同书内的稳定序号），不会产出 `b12_cundefined`。
 * `bookId` 由调用方显式传入（而不是读 `chapter.bookId`），这样替身行缺字段时
 * 也不会拼出 `bundefined_c7` —— Kotlin 侧 `it.bookId` 恒有值。
 */
function localComicPageRef(bookId: number, chapter: ChapterRow): ComicPageRef {
  const chapterKey = chapter.id ?? chapter.chapterOrder;
  return { kind: 'LOCAL', id: `b${String(bookId)}_c${String(chapterKey)}`, path: chapter.content };
}

export interface AdjacentComicVolumes {
  readonly previousId: number | null;
  readonly nextId: number | null;
}

export const NO_ADJACENT_VOLUMES: AdjacentComicVolumes = { previousId: null, nextId: null };

// The importer stores the work identity on each book and the chapter order
// on its download task. Join by the exact import directory, never by title.
async function downloadedChapterOrders(current: BookRow | undefined): Promise<Map<string, number>> {
  const orders = new Map<string, number>();
  if (!current || !isComicBook(current) || !current.sourceId?.trim() || !current.comicId?.trim()) return orders;
  const downloads = getLibraryRuntime()?.comicDownloads;
  if (!downloads) return orders;
  const matches = [...downloads.tasks()].filter(([, task]) =>
    task.status === 'SUCCESS' && task.book.sourceId === current.sourceId && task.book.id === current.comicId);
  await Promise.all(matches.map(async ([key, task]) => {
    orders.set(await downloads.directory(key), task.chapter.order);
  }));
  return orders;
}

export function adjacentComicVolumes(input: {
  readonly books: readonly BookRow[];
  readonly categories: readonly CategoryRow[];
  readonly orderByPath: ReadonlyMap<string, number>;
  readonly bookId: number;
  readonly canAccessProtected: (category: CategoryRow) => boolean;
}): AdjacentComicVolumes {
  const current = input.books.find((book) => book.id === input.bookId);
  if (!current || !isComicBook(current) || !current.sourceId?.trim() || !current.comicId?.trim()) {
    return NO_ADJACENT_VOLUMES;
  }
  const name = current.category ?? DEFAULT_CATEGORY;
  const category = input.categories.find((row) => row.name === name);
  if (category?.isProtected === 1 && !input.canAccessProtected(category)) return NO_ADJACENT_VOLUMES;

  const comics: { id: number; order: number }[] = [];
  const seen = new Set<number>();
  for (const book of input.books) {
    if (!isComicBook(book) || book.sourceId !== current.sourceId || book.comicId !== current.comicId ||
        (book.category ?? DEFAULT_CATEGORY) !== name) continue;
    const order = book.filePath ? input.orderByPath.get(book.filePath) : undefined;
    // Missing task history or duplicate source order (e.g. each volume restarts
    // at 1) cannot establish the next chapter. Do not guess or skip over it.
    if (book.id === undefined || order === undefined || !Number.isFinite(order) || order < 0 || seen.has(order)) {
      return NO_ADJACENT_VOLUMES;
    }
    seen.add(order);
    comics.push({ id: book.id, order });
  }
  comics.sort((a, b) => a.order - b.order);
  const index = comics.findIndex((book) => book.id === input.bookId);
  if (index < 0) return NO_ADJACENT_VOLUMES;
  return {
    previousId: comics[index - 1]?.id ?? null,
    nextId: comics[index + 1]?.id ?? null,
  };
}

function canAccessProtectedCategory(
  service: PrivacyService,
  snapshot: PrivacyState,
  category: CategoryRow,
): boolean {
  if (!snapshot.loaded) return false;
  return service.canAccessCategory({ id: category.id ?? 0, isProtected: true });
}

interface LoadedComic {
  readonly book: BookRow;
  readonly pages: ComicPageRef[];
  readonly loader: ComicPageLoaderPort;
}

interface ShelfSnapshot {
  readonly bookId: number;
  readonly books: readonly BookRow[];
  readonly categories: readonly CategoryRow[];
  readonly orderByPath: ReadonlyMap<string, number>;
}

export function LocalComicReaderRoute() {
  const bookId = useAppStore((state) => state.currentBookId);
  const goBack = useAppStore((state) => state.goBack);
  const openBook = useAppStore((state) => state.openBook);
  const [retry, setRetry] = useState(0);
  // 隐私单例按挂载固定一次：`getPrivacyService()` 内部 `getPlatform()` 不应每帧重取。
  const [privacy] = useState(() => getPrivacyService());
  const privacyState = useSyncExternalStore(privacy.subscribe, privacy.getSnapshot, privacy.getSnapshot);
  const [content, setContent] = useState<LoadedComic | null>(null);
  const [shelf, setShelf] = useState<ShelfSnapshot | null>(null);
  const [failure, setFailure] = useState<{ bookId: number | null; message: string } | null>(null);

  // Comparing IDs immediately unmounts the old reader while the next book loads.
  const loaded = content !== null && content.book.id === bookId ? content : null;
  const error = failure !== null && failure.bookId === bookId ? failure.message : null;

  useReadingStatistics({
    bookId,
    // 只统计**已装载**的那一本：换书期间 title 不能沿用旧书。
    title: loaded?.book.title ?? '',
    enabled: loaded !== null && error === null,
  });

  useEffect(() => {
    let cancelled = false;
    let loader: ComicPageLoaderPort | null = null;
    void (async () => {
      const repo = getBookRepository();
      if (repo === null || bookId === null) throw new Error('书籍不存在，请返回书架重新打开');
      const book = await repo.getBook(bookId);
      const chapters = await repo.listChapters(bookId);
      /*
       * Kotlin `ComicReaderScreen.kt` L51-61 的两条早退合成一个条件：
       *
       * ```kotlin
       * if (book == null || chapters.isEmpty()) {
       *     Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Center) {
       *         Text(tr("未找到漫画内容"), color = Color.White)
       *     }
       *     return
       * }
       * ```
       *
       * 也就是说「书不存在」与「一章都没有」对 Android 用户是**同一句话**。
       * 旧实现把这句换成了「漫画页面缺失，请重新导入」—— 同一状态下两端文案不同，
       * 且「请重新导入」是 iOS 侧凭空的建议（Android 并未给出处置指引）。
       * 非漫画行仍走同一句：Android 的漫画路由只会在 `isComic` 的书上进入，
       * 走到这里说明库里那行已经坏掉，与「未找到漫画内容」同义。
       */
      if (!book || book.contentType !== 'COMIC' || !chapters.length) throw new Error(COMIC_NOT_FOUND_COPY);
      if (cancelled) return;
      loader = createAppComicLoader(getPlatform());
      setContent({ book, loader, pages: chapters.map((chapter) => localComicPageRef(bookId, chapter)) });
      setFailure(null);
    })().catch((reason: unknown) => {
      if (cancelled) return;
      setFailure({ bookId, message: reason instanceof Error ? reason.message : '漫画打开失败' });
    });
    return () => { cancelled = true; loader?.shutdown(); };
  }, [bookId, retry]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const repo = getBookRepository();
      if (repo === null || bookId === null) return;
      // 先等隐私状态落定，否则「受保护分类已解锁」会被当成未载入（fail closed）
      // 而暂时丢掉邻居。载入失败不抛：下面的判定本身就是 fail closed。
      try {
        await privacy.ready();
      } catch {
        // 记录损坏：保持未载入 → 受保护分类不出现在导航里
      }
      const [books, categories] = await Promise.all([repo.getBookshelf(), repo.listCategories()]);
      if (cancelled) return;
      const orderByPath = await downloadedChapterOrders(books.find((book) => book.id === bookId));
      if (!cancelled) setShelf({ bookId, books, categories, orderByPath });
    })().catch(() => {
      // 书架读不到只影响「上一本/下一本」按钮，阅读本身照常
      if (!cancelled) setShelf(null);
    });
    return () => { cancelled = true; };
  }, [bookId, retry, privacy]);

  const adjacent = useMemo<AdjacentComicVolumes>(() => {
    if (bookId === null || shelf === null || shelf.bookId !== bookId) return NO_ADJACENT_VOLUMES;
    return adjacentComicVolumes({
      books: shelf.books,
      categories: shelf.categories,
      orderByPath: shelf.orderByPath,
      bookId,
      canAccessProtected: (category) => canAccessProtectedCategory(privacy, privacyState, category),
    });
  }, [bookId, shelf, privacy, privacyState]);

  const openVolume = (id: number | null): void => {
    if (id === null || id === bookId) return;
    void openBook(id).catch((reason: unknown) => {
      // 打开失败由内容装载 effect 报错（它会读到同一个 currentBookId）
      console.warn('[comic] 无法打开相邻卷：', reason);
    });
  };

  const back = (): void => { goBack(); };
  if (error) return <main className="startup-status" role="alert"><p>{error}</p><button onClick={() => setRetry((value) => value + 1)}>重试</button><button onClick={back}>返回书架</button></main>;
  if (loaded === null) return <main className="startup-status" role="status">正在打开漫画…</main>;
  const book = loaded.book;
  const key = book.id;
  /*
   * Kotlin `ComicReaderScreen.kt:74-76`：
   * ```kotlin
   * val initialPage = remember(book.id) {
   *     book.currentChapterIndex.coerceIn(0, (pages.size - 1).coerceAtLeast(0))
   * }
   * ```
   * 本地漫画「一章 = 一页」，`currentChapterIndex` 就是页下标。这里显式夹取
   * （`ReaderPage` 里的 `comicChapterStartPage` 也会夹，但那个函数只在
   * `requested > 0` 时才认 `initialPage`；先夹一次让「书里只剩 3 页、记录却是第
   * 9 页」（导入后页数变少）落在可见范围内，而不是被当成"末页哨兵"以外的东西）。
   */
  const initialPage = Math.min(
    Math.max(book.currentChapterIndex, 0),
    Math.max(loaded.pages.length - 1, 0),
  );
  return <ComicReaderPage key={String(bookId)} pages={loaded.pages} loader={loaded.loader}
    title={book.title} bookKey={key === undefined ? null : localComicBookKey(key)}
    initialPage={initialPage} onExit={back}
    godContext={localComicGodContext(book)} loadGodPage={loadGodCoverPage}
    onPrevChapter={adjacent.previousId === null ? null : () => { openVolume(adjacent.previousId); }}
    onNextChapter={adjacent.nextId === null ? null : () => { openVolume(adjacent.nextId); }}
    chapterNavLabel="本"
    onPageChanged={(page, finished) => {
      // A late page callback must still belong to the selected book.
      if (useAppStore.getState().currentBookId !== bookId) return;
      useAppStore.getState().saveReaderProgress(page, 0, finished);
    }} />;
}
