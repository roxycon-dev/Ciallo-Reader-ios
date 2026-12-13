/**
 * StatisticsTab.tsx — 统计 Tab 的生产接线（`App.tsx` 的 `case 'stats'`）。
 *
 * Android `MainActivity.kt` L1083-1121 在 `composable("home")` 的 `3 ->` 分支里给
 * `StatisticsScreen` 注入了四类真实依赖，本文件逐条对上：
 *
 *   L1105  `recordCovers = libraryViewModel.recordCovers.collectAsStateWithLifecycle().value`
 *   L1106  `recordBooks  = libraryViewModel.recordBooks…`（`Map<recordId, SearchBook>`）
 *   L1107  `recordCoverHeaders = libraryViewModel.recordCoverHeaders…`
 *   L1108  `onResolveRecordCoverHeaders = libraryViewModel::resolveRecordCoverHeaders`
 *   L1109  `onResolveRecordCovers = { libraryViewModel.resolveMissingRecordCovers(it) }`
 *   L1110-1113 `onOpenRecordDetail = { book -> libraryViewModel.openComic(book);
 *              navController.navigate("comic_chapters") }`
 *   L1114-1121 `onOpenBook = { book -> viewModel.selectBook(book);
 *              if (book.isComic) navigate("comic_reader") else navigate("reader") }`
 *
 * 为什么单独一个组件而不是在 `App.tsx` 的 `switch` 里直接调 hook：`switch` 每个 tab
 * 是一个分支，在分支里调 hook 会让 hook 数量随 tab 变化（React 会直接抛错）。
 * 这里把「统计 Tab 独有的订阅 / 回调」收成一个组件，`App.tsx` 只保留一行
 * `<StatisticsTab />`，书库 / 书架 / 设置分支完全不受影响。
 *
 * 与 Android 的三处平台差异（全部保留原语义）：
 *  ① `onOpenRecordDetail` 收到的是 `ReadingRecord`（页面/chart 的既有契约），
 *     这里按 record id 从 **LibraryViewModel 当前的** `recordBooksState` 取真实
 *     `SearchBook`，再交给 `@ui/lib/openOnlineBook`。取书在点击时发生，所以即使
 *     `recordBooks` 是点击前一帧才发布（乐源解析刚刚完成）也能拿到最新值。
 *     `sourceId` 为空 = Android `recordBooks[record.id]?.takeIf { it.sourceId.isNotBlank() }`
 *     的 null 分支：**不导航**（Android 里该行是 disabled，点击不会发生）。
 *     这里不额外调用 `LibraryViewModel.openComic`：iOS 的漫画主页
 *     （`ComicChaptersPage`）自己按 target 加载目录，再开一遍会凭空多一轮章节请求。
 *  ② `onOpenBook` 收到的是本地书 id（页面契约不变），这里从真实
 *     `BookRepository.getBook(id)` 取 `contentType` 决定 `reader` / `comicReader`，
 *     走既有的 `appStore.openBook`（= `MainViewModel.selectBook` + 章节加载）。
 *     书已不在书架 → 不导航（与 Android `books` 里找不到该书等价）。
 *  ③ 解析入口只在页面 `LaunchedEffect(readingRecords)` 触发时调用（Android 同款），
 *     不在这里自行发起任何请求；测试里只挂 `<StatisticsPage />`（未注入）仍然
 *     不会触发解析 —— 生产接线只存在于本组件。
 *
 * 返回栈 / 隐私：打开阅读器走 `setRoute`，`routeHistory` 记下 `main`，返回时
 * `activeTab` 仍是 `stats`（统计 Tab 原样恢复）；`reader` / `comicReader` 两种
 * 路由在 `App.tsx` 里本来就包着 `ReaderPrivacyGate`，受保护分类的 PIN 闸门不受影响。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { tr } from '@core/i18n';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import type { LibraryViewModel, MutableValue } from '@core/library/libraryViewModel';
import type { LibraryReadingRecord } from '@core/library/libraryReadingRecords';
import type { SearchBook } from '@core/source/searchBook';
import { openOnlineBook } from '@ui/lib/openOnlineBook';
import type { ReadingRecord } from '@ui/lib/readingStats';
import {
  getBookRepository,
  useAppStore,
} from '@ui/state/appStore';
import { showToast } from '@ui/toast';
import { StatisticsPage } from './StatisticsPage';

const EMPTY_COVERS: Readonly<Record<number, string>> = {};
/** Kotlin `recordBooks: Map<Int, SearchBook>` — 值必须是完整 `SearchBook`。 */
const EMPTY_BOOKS: Readonly<Record<number, SearchBook>> = {};
const EMPTY_HEADERS: Readonly<Record<number, Readonly<Record<string, string>>>> = {};
const EMPTY_COVER_MAP = new Map<number, string>();
const EMPTY_BOOK_MAP = new Map<number, SearchBook>();
const EMPTY_HEADER_MAP = new Map<number, Readonly<Record<string, string>>>();

/**
 * `collectAsStateWithLifecycle()` over a `MutableValue`（StateFlow 端口）。
 *
 * runtime 取用规则见 {@link useLibraryViewModel}。`empty` 是模块级常量，`cell` 只在
 * runtime 装上 / 换掉之后才换引用，所以 `getSnapshot` 不会每帧返回新对象
 * （否则 `useSyncExternalStore` 会自激重渲染）。
 */
function useLibraryCell<T>(
  cellOf: (viewModel: LibraryViewModel) => MutableValue<T>,
  empty: T,
): T {
  const viewModel = useLibraryViewModel();
  const cell = viewModel === null ? null : cellOf(viewModel);
  const getSnapshot = useCallback(() => cell?.value ?? empty, [cell, empty]);
  const subscribe = useCallback(
    (onChange: () => void) => (cell === null ? () => undefined : cell.subscribe(onChange)),
    [cell],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * 取 `libraryRuntime` 里的 `LibraryViewModel`，并在「runtime 比首帧晚一拍」时补读。
 *
 * 启动顺序（`appStore.bootstrapLibrary`）：`loadLibrary()` 先把 `libraryReady` 置
 * true，**之后**才 `installLibraryRuntime()`。统计 Tab 若恰好在这两条之间挂载，
 * 首帧拿到的是 null；只订阅 `libraryReady` 不会再触发第二次渲染。
 * 所以这里对它只补读**一次**（每个 `libraryReady` 取值一次，不会自激循环）：
 * 落一个宏任务重新读 runtime，拿到了就正常订阅，仍没有就按空状态渲染。
 */
function useLibraryViewModel(): LibraryViewModel | null {
  const libraryReady = useAppStore((s) => s.libraryReady);
  const [, bumpRuntime] = useState(0);
  const retriedFor = useRef<boolean | null>(null);
  const viewModel = getLibraryRuntime()?.viewModel ?? null;

  useEffect(() => {
    if (viewModel !== null) {
      retriedFor.current = null;
      return undefined;
    }
    if (retriedFor.current === libraryReady) return undefined;
    retriedFor.current = libraryReady;
    const timer = setTimeout(() => bumpRuntime((tick) => tick + 1), 0);
    return () => clearTimeout(timer);
  }, [viewModel, libraryReady]);

  return viewModel;
}

/** 页面 `ReadingRecord` → `LibraryViewModel.resolveMissingRecordCovers` 的入参。 */
function libraryRecordOf(record: ReadingRecord): LibraryReadingRecord {
  return {
    id: record.id,
    bookId: record.bookId ?? null,
    bookTitle: record.bookTitle,
  };
}

function toNumberMap<V>(source: Readonly<Record<number, V>>): ReadonlyMap<number, V> {
  return new Map(Object.entries(source).map(([key, value]) => [Number(key), value]));
}

function toHeaderMap(
  source: Readonly<Record<number, Readonly<Record<string, string>>>>,
): ReadonlyMap<number, Readonly<Record<string, string>>> {
  return new Map(Object.entries(source).map(([key, value]) => [Number(key), value]));
}

/**
 * 统计 Tab 的生产壳：把 LibraryViewModel 的三张阅读记录映射 + 四个回调注入页面。
 *
 * 注入式用法（测试 / 预览）仍然直接渲染 `<StatisticsPage … />`；本组件不改变页面
 * 的任何既有 prop 契约（`onOpenRecordDetail(record)` / `onOpenBook(bookId)`）。
 */
export function StatisticsTab() {
  const rawCovers = useLibraryCell((vm) => vm.recordCoversState, EMPTY_COVERS);
  const rawBooks = useLibraryCell((vm) => vm.recordBooksState, EMPTY_BOOKS);
  const rawHeaders = useLibraryCell((vm) => vm.recordCoverHeadersState, EMPTY_HEADERS);

  const recordCovers = useMemo(
    () => (rawCovers === EMPTY_COVERS ? EMPTY_COVER_MAP : toNumberMap(rawCovers)),
    [rawCovers],
  );
  /**
   * `recordBooks` 的值是完整 `SearchBook`（`sourceId` / `id` / `title` / `author` /
   * `cover` / `format` 全带上），页面与 chart 只读 `sourceId` / `cover`，
   * 但点击回调可以拿到**真实完整来源身份**去开漫画主页。
   */
  const recordBooks = useMemo(
    () => (rawBooks === EMPTY_BOOKS ? EMPTY_BOOK_MAP : toNumberMap(rawBooks)),
    [rawBooks],
  );
  const recordCoverHeaders = useMemo(
    () => (rawHeaders === EMPTY_HEADERS ? EMPTY_HEADER_MAP : toHeaderMap(rawHeaders)),
    [rawHeaders],
  );

  // Kotlin L1109 `libraryViewModel.resolveMissingRecordCovers(it)`
  const resolveRecordCovers = useCallback((records: readonly ReadingRecord[]): void => {
    // Android 的 `readingRecords` 来自 Room Flow，首次发射就是权威列表；iOS 侧页面
    // 自己异步读库，首帧必然是空数组。空列表调进 `resolveMissingRecordCovers`
    // 会被它的 `keepById(activeIds = {})` 当成「记录全没了」，把已发布的
    // `recordBooks / recordCovers / recordCoverHeaders` 整套清空，随后真实记录到达
    // 时再整轮重查书源 —— 既是多余流量，也会让封面闪一下。
    //
    // 代价：用户真的把历史删空时，三张映射里会留下不可见的旧条目（页面此时是
    // 空态，不渲染任何封面；下一次非空发射会照常 prune）。换来的是「首帧空列表
    // 不误伤已发布结果」，严格更接近 Android 的语义。
    if (records.length === 0) return;
    const viewModel = getLibraryRuntime()?.viewModel;
    if (viewModel === undefined) return;
    viewModel.resolveMissingRecordCovers(records.map(libraryRecordOf));
  }, []);

  // Kotlin L1108 `libraryViewModel::resolveRecordCoverHeaders`
  const resolveRecordCoverHeaders = useCallback((records: readonly ReadingRecord[]): void => {
    if (records.length === 0) return;
    const viewModel = getLibraryRuntime()?.viewModel;
    if (viewModel === undefined) return;
    viewModel.resolveRecordCoverHeaders(records.map(libraryRecordOf));
  }, []);

  /**
   * Kotlin L1110-1113：拿到 `recordBooks[record.id]` 的真实 `SearchBook` 后
   * `openComic(book)` + `navigate("comic_chapters")`。iOS 的漫画主页由
   * `openOnlineBook` 记录 target（`setComicDetailTarget` + 路由级 target），
   * 目录加载交给 `ComicChaptersPage`，不再重复 `openComic` 的章节请求。
   */
  const openRecordDetail = useCallback((record: ReadingRecord): void => {
    const book = getLibraryRuntime()?.viewModel.recordBooksState.value[record.id];
    // Android：`recordBook != null` 才可点（sourceId 非空）。缺失/空来源 = 无目的地。
    if (book === undefined || book.sourceId.trim() === '') return;
    openOnlineBook(book);
  }, []);

  /**
   * Kotlin L1114-1121：`selectBook(book)` 后按 `book.isComic` 选路由。
   * 页面只传 id，`contentType` 从真实仓库行取（`bookFromRow` 不保留 contentType，
   * store 里的 `Book` 无法区分小说/漫画，所以必须读库）。
   */
  const openLocalBook = useCallback((bookId: number): void => {
    const repo = getBookRepository();
    if (repo === null) return;
    void (async () => {
      let row;
      try {
        row = await repo.getBook(bookId);
      } catch {
        row = null;
      }
      // 书已不在书架：Android 的 `books` 列表里也不会出现这一行 → 不导航。
      if (row === null) return;
      const state = useAppStore.getState();
      state.setCurrentBookId(bookId);
      try {
        // 既有 `MainViewModel.selectBook` 等价物：加载章节 + 书签。
        await state.openBook(bookId);
      } catch {
        showToast(tr('章节加载失败'));
        return;
      }
      const after = useAppStore.getState();
      // 期间用户已经改选别的书 → 不抢路由（与 HomePage.openBookToReader 同款守卫）。
      if (after.currentBookId !== bookId) return;
      after.setRoute(row.contentType === 'COMIC' ? 'comicReader' : 'reader');
    })();
  }, []);

  return (
    <StatisticsPage
      onGoToShelf={() => useAppStore.getState().setTab('bookshelf')}
      recordCovers={recordCovers}
      recordBooks={recordBooks}
      recordCoverHeaders={recordCoverHeaders}
      onResolveRecordCovers={resolveRecordCovers}
      onResolveRecordCoverHeaders={resolveRecordCoverHeaders}
      onOpenRecordDetail={openRecordDetail}
      onOpenBook={openLocalBook}
    />
  );
}
