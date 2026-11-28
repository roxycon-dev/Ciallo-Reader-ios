/**
 * statisticsOpenRecordProtectedRoute.test.tsx — 统计页「阅读记录 → 打开书」的独立验收。
 *
 * 权威源：`MainActivity.kt` L1110-1121（本仓库快照 `tests/reference/android/.../MainActivity.kt`）：
 *   onOpenRecordDetail = { libraryViewModel.openComic(book); navigate("comic_chapters") }
 *   onOpenBook         = { viewModel.selectBook(book);
 *                          if (book.isComic) navigate("comic_reader") else navigate("reader") }
 *
 * 本文件只做两件事（不重复 `statisticsTabOpenActions` 的接线断言，也不碰源文件）：
 *   ① 挂**真实 `App`**（`main` + `activeTab: 'stats'`，即生产统计分支），用一条合成阅读记录
 *      点当日明细 → 断言打开的是**这本本地书**（`currentBookId`）且路由落到真实 `reader`；
 *      同时该书的分类是**受保护分类**且未解锁 → 断言 `ReaderPrivacyGate` 拦在 PIN 层
 *      （没有渲染 `.reader-page` 正文），并且导航过程**没有顺手发放**分类解锁授权
 *      （`unlockedCategoryIds` 不含该分类）—— 即不产生「点统计就绕过受保护内容」的越权。
 *   ② 同一条记录换成「已删本地书 + recordBooks 在线来源」，点开 → 断言落到 `comic_chapters`
 *      且下游拿到的是**真实来源身份**（sourceId / comicId），不是空壳 id。
 *
 * 数据全部是进程内合成：真 in-memory SQLite（`@platform/web-mock`）+ 真 `bootstrapLibrary`，
 * fetch 一律 200 空响应；结束 unmount 并重置平台缓存，绝不碰用户真实库/凭据/网络。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getPlatform, resetPlatformCache } from '@platform/index';
import { getPrivacyService } from '@platform/privacyRuntime';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow } from '@core/library/bookTypes';
import { createSearchBook } from '@core/source/searchBook';
import { peekComicDetailTarget, setComicDetailTarget } from '@core/comic/comicChapters';
import { comicChapterRouteTarget } from '@ui/pages/comicChapterRouteTargets';
import { SettingsRepository } from '@core/settings/settingsRepository';
import {
  bootstrapLibrary,
  getBookRepository,
  resetLibraryBootstrapForTest,
  useAppStore,
} from '@ui/state/appStore';
import { hideToast, Toast } from '@ui/toast';
// `src/App.tsx` 在 `@ui/` 别名之外（alias 只覆盖 `src/ui`），与既有测试一致走相对路径。
import { App } from '../../src/App';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;

/** jsdom 没有 matchMedia；统计页/App 会读 `prefers-reduced-motion`。 */
const mediaQueryStub = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: React.ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(
      <>
        {node}
        <Toast />
      </>,
    );
  });
  return host;
}

/** 冲干净页面/启动链里的 await（读库、bootstrap、隐私 ready）。 */
async function settle(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 10);
      });
    });
  }
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function todayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

const BOOK_TITLE = '合成受保护之书';
const RECORD_SECONDS = 600;
const PROTECTED_CATEGORY = '私密';
const ONLINE_SOURCE_ID = 'synthetic-source';
const ONLINE_COMIC_ID = 'comic-9001';
const ONLINE_TITLE = '合成在线作品';

function bookRow(title: string, category = '默认'): Omit<BookRow, 'id'> {
  return {
    title,
    author: '测试作者',
    filePath: null,
    coverUri: null,
    category,
    currentChapterIndex: 0,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: 1,
    contentType: 'NOVEL',
    addedTime: 0,
    lastReadTime: 0,
    sourceId: null,
    comicId: null,
  };
}

interface Seeded {
  readonly repo: BookRepository;
  readonly bookId: number;
  readonly recordId: number;
}

async function seedProtectedReadingRecord(): Promise<Seeded> {
  const repo = getBookRepository();
  expect(repo, 'bootstrapLibrary() 之后应有真实仓库').not.toBeNull();
  const categoryId = await repo!.insertCategory({ name: PROTECTED_CATEGORY, isProtected: 1 });
  expect(categoryId).toBeGreaterThan(0);
  const bookId = await repo!.insertBook(bookRow(BOOK_TITLE, PROTECTED_CATEGORY));
  await repo!.insertReadingRecord({
    bookId,
    bookTitle: BOOK_TITLE,
    dateStr: todayStr(),
    durationSeconds: RECORD_SECONDS,
  });
  await new SettingsRepository(getPlatform().db).setLong(
    'total_read_time_seconds',
    RECORD_SECONDS,
  );
  // 页面自己的 reload() 读的是 `getBookshelf()`，store 的 books/categories 由 `loadLibrary()`
  // 喂给 `ReaderPrivacyGate`；两者都必须看到刚种下的这一行。
  await useAppStore.getState().loadLibrary();
  const records = await repo!.getAllReadingRecordsFlow();
  expect(records).toHaveLength(1);
  return { repo: repo!, bookId, recordId: records[0]!.id ?? 0 };
}

/** 打开「今天」那一格的当日明细（统计页生产入口，非测试专用 DOM）。 */
async function openTodaySheet(host: HTMLElement): Promise<HTMLElement> {
  const day = todayStr().slice(8);
  const cells = Array.from(host.querySelectorAll<HTMLButtonElement>('.cal-day'));
  const target = cells.find((cell) => cell.querySelector('.cal-day__num')?.textContent === day);
  expect(target, '日历里应能找到今天那一格').toBeTruthy();
  await act(async () => {
    target?.click();
  });
  const sheet = host.querySelector<HTMLElement>('.stats-sheet');
  expect(sheet, '点击日格应打开当日明细').toBeTruthy();
  return sheet as HTMLElement;
}

async function clickSheetRecord(sheet: HTMLElement): Promise<void> {
  const row = sheet.querySelector<HTMLButtonElement>('.stats-sheet-record');
  expect(row, '当日明细应有记录行').toBeTruthy();
  expect(row?.disabled, '记录行应可点（本地书存在）').toBe(false);
  await act(async () => {
    row?.click();
  });
}

beforeAll(async () => {
  // `bootstrapLibrary()` 会从 `public/` 取只读书源资源；jsdom 的 fetch 不接受相对 URL，
  // 这里换成「只回 200 空响应」的桩 —— 不联网。
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
});

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  hideToast();
  setComicDetailTarget(null);
  resetPlatformCache();
  resetLibraryBootstrapForTest();

  await bootstrapLibrary();
  const viewModel = getLibraryRuntime()?.viewModel;
  expect(viewModel, 'bootstrapLibrary() 之后应有真实 LibraryViewModel').toBeTruthy();
  viewModel!.recordBooksState.value = {};
  viewModel!.recordCoversState.value = {};
  viewModel!.recordCoverHeadersState.value = {};

  useAppStore.setState({
    route: 'main',
    routeHistory: [],
    activeTab: 'stats',
    currentBookId: null,
    libraryReady: true,
  });
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  hideToast();
  setComicDetailTarget(null);
  resetLibraryBootstrapForTest();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  resetPlatformCache();
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
});

describe('统计阅读记录 → 打开书（真实 App 路由 + 受保护分类闸门）', () => {
  it('本地受保护书：点记录 → 打开正确的书 id / reader 路由，且不绕过 PIN 闸门', async () => {
    const seeded = await seedProtectedReadingRecord();

    // 隐私模式已开启（有 PIN），但该受保护分类**未解锁** —— 与「刚进 App」一致。
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    expect(await privacy.ready()).toMatchObject({ enabled: true });
    const category = useAppStore.getState().categories.find((item) => item.name === PROTECTED_CATEGORY);
    expect(category?.isProtected, '合成分类应被标记为受保护').toBe(true);
    const categoryId = category?.id ?? 0;
    expect(privacy.getSnapshot().unlockedCategoryIds).not.toContain(categoryId);

    const host = await mount(<App />);
    await settle();

    // 统计页真的渲染了这条记录的当日明细（不是空态）。
    expect(host.querySelector('[data-testid="stats_empty_state"]')).toBeNull();
    const sheet = await openTodaySheet(host);
    expect(sheet.querySelector('.stats-sheet-record-title')?.textContent).toBe(BOOK_TITLE);

    await clickSheetRecord(sheet);
    await settle();

    // ① 打开的是这条记录对应的那本本地书，路由落到真实 reader。
    const after = useAppStore.getState();
    expect(after.currentBookId).toBe(seeded.bookId);
    expect(after.route).toBe('reader');
    expect(after.routeHistory).toContain('main');

    // ② 受保护分类未被「顺手」解锁：点击统计不发放授权。
    expect(privacy.getSnapshot().unlockedCategoryIds).not.toContain(categoryId);

    // ③ 真实 App 的 `ReaderPrivacyGate` 把正文拦在 PIN 层：没有渲染 `.reader-page`，
    //    显示的是隐私 PIN 覆盖层（未解锁内容不泄漏）。
    expect(host.querySelector('.reader-page')).toBeNull();
    expect(host.querySelector('.privacy-windows-pin-card')).not.toBeNull();
    expect(host.querySelector('.privacy-windows-overlay')).not.toBeNull();

    // ④ 因果对照：同一路由上补一次 PIN 解锁后正文才出现 —— 证明 ③ 的「没有正文」
    //    确实来自隐私闸门，而不是阅读器自己加载失败造成的假绿。
    expect(await privacy.unlockCategory(categoryId, '123456')).toBe(true);
    await settle();
    expect(privacy.getSnapshot().unlockedCategoryIds).toContain(categoryId);
    expect(host.querySelector('.reader-page')).not.toBeNull();
    expect(host.querySelector('.privacy-windows-pin-card')).toBeNull();
    // 解锁只是放行当前这本书的阅读，不会改变已选中的书。
    expect(useAppStore.getState().currentBookId).toBe(seeded.bookId);
  });

  it('在线来源记录：点记录 → comic_chapters，下游拿到真实 sourceId / comicId', async () => {
    const seeded = await seedProtectedReadingRecord();
    // 书已不在书架，只剩阅读历史 + LibraryViewModel 发布出来的在线来源。
    await seeded.repo.nullifyBookIdInReadingRecords(seeded.bookId);
    await seeded.repo.deleteBookDb({ ...bookRow(BOOK_TITLE, PROTECTED_CATEGORY), id: seeded.bookId });
    await useAppStore.getState().loadLibrary();
    const viewModel = getLibraryRuntime()!.viewModel;
    const onlineBook = createSearchBook({
      id: ONLINE_COMIC_ID,
      sourceId: ONLINE_SOURCE_ID,
      title: ONLINE_TITLE,
      author: '在线作者',
      cover: null,
      comicId: ONLINE_COMIC_ID,
      format: 'comic',
    });
    viewModel.recordBooksState.value = { [seeded.recordId]: onlineBook };

    // 同样走真实 App（统计是主壳的一个 tab），而不是测试专用入口。
    const host = await mount(<App />);
    await settle();

    const sheet = await openTodaySheet(host);
    await clickSheetRecord(sheet);
    await settle();

    const after = useAppStore.getState();
    expect(after.route).toBe('comicChapters');
    expect(after.routeHistory).toContain('main');
    // App 根的路由容器真的切到了漫画主页（不是只有 store 字段变了）。
    expect(host.querySelector('.app-route')?.getAttribute('data-route')).toBe('comicChapters');
    // 在线作品不占用「当前本地书」。
    expect(after.currentBookId).toBeNull();

    // 下游（漫画主页 target 解析）拿到完整来源身份，而不是只有 id 的空壳。
    const target = peekComicDetailTarget() ?? comicChapterRouteTarget(after.route);
    expect(target).not.toBeNull();
    expect(target?.sourceId).toBe(ONLINE_SOURCE_ID);
    expect(target?.comicId).toBe(ONLINE_COMIC_ID);
    expect(target?.book?.id).toBe(ONLINE_COMIC_ID);
    expect(target?.book?.title).toBe(ONLINE_TITLE);
  });
});
