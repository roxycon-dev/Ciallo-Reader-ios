/**
 * statisticsTabOpenActions.test.tsx — 统计 Tab 的「打开」动作真的接上了。
 *
 * 缺陷（本轮任务）：`App.tsx` 的 `case 'stats'` 只渲染了裸 `<StatisticsPage />`。
 * 页面里两个「打开」入口（周明细封面 / 当日明细行）只调 `props.onOpenBook?.(…)` /
 * `props.onOpenRecordDetail?.(…)`，没有注入方时是**静默空操作**；而 Android
 * `MainActivity.kt` L1110-1121 是真实接线：
 *   `onOpenRecordDetail = { libraryViewModel.openComic(book); navigate("comic_chapters") }`
 *   `onOpenBook = { viewModel.selectBook(book);
 *                   if (book.isComic) navigate("comic_reader") else navigate("reader") }`
 *
 * 生产接线落在 `@ui/pages/StatisticsTab`（App 的统计分支只留一行），本文件把它钉在
 * **真实依赖**上：真 in-memory SQLite + 真 `BookRepository` + 真 `bootstrapLibrary()`
 * 装出来的 `LibraryViewModel`（`recordBooksState` / `recordCoversState` 原样使用）
 * + 真 `@ui/lib/openOnlineBook`。覆盖：
 *   ① 本地小说：点当日明细行 → `openBook` 落库进度链 + 路由 `reader`；
 *   ② 本地漫画：同一路径按 `contentType == "COMIC"` → 路由 `comicReader`；
 *   ③ 在线作品：`recordBooksState` 里有该记录 → 路由 `comicChapters`，且下游拿到的
 *      是**完整真实来源身份**（sourceId / comicId / 标题 / 作者 / 封面）；
 *   ④ 缺来源（`sourceId` 为空）→ 不导航（= Android 该行 disabled）；
 *   ⑤ 书已不在书库（本地书被删、记录仍在）→ 不导航；
 *   ⑥ 注入 props 仍然优先（测试/预览替换回调的老用法没被破坏）。
 *
 * 「不产生额外流量」：`recordBooksState` 在挂载前就为**每一条**记录预置好，
 * 于是 `resolveMissingRecordCovers` 的 `missing.length === 0` 分支直接返回，
 * 不会走到书源检索；封面是 `null`，`resolveRecordCoverHeaders` 也不会发请求。
 * fetch 全程是「200 空响应」桩，绝不联网；数据全在进程内 SQLite，结束 `db.close()`。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getPlatform, resetPlatformCache } from '@platform/index';
import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow } from '@core/library/bookTypes';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import type { LibraryViewModel } from '@core/library/libraryViewModel';
import { createSearchBook } from '@core/source/searchBook';
import { SettingsRepository } from '@core/settings/settingsRepository';
import {
  peekComicDetailTarget,
  setComicDetailTarget,
} from '@core/comic/comicChapters';
import { comicChapterRouteTarget } from '@ui/pages/comicChapterRouteTargets';
import { StatisticsPage } from '@ui/pages/StatisticsPage';
import { StatisticsTab } from '@ui/pages/StatisticsTab';
import {
  bootstrapLibrary,
  getBookRepository,
  resetLibraryBootstrapForTest,
  useAppStore,
} from '@ui/state/appStore';
import { hideToast, Toast } from '@ui/toast';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;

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

async function settle(rounds = 8): Promise<void> {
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

const NOVEL_TITLE = '合成本地小说';
const COMIC_TITLE = '合成本地漫画';
const ONLINE_TITLE = '合成在线漫画';
const TODAY_SECONDS = 600;
const ONLINE_SOURCE_ID = 'synthetic-source';
const ONLINE_COMIC_ID = 'comic-9001';

function bookRow(title: string, contentType: 'NOVEL' | 'COMIC'): Omit<BookRow, 'id'> {
  return {
    title,
    author: '测试作者',
    filePath: null,
    coverUri: null,
    category: '默认',
    currentChapterIndex: 0,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: 1,
    contentType,
    addedTime: 0,
    lastReadTime: 0,
    sourceId: null,
    comicId: null,
  };
}

/** 生产启动路径装出来的 `LibraryViewModel`（App 里由 `installLibraryRuntime` 建）。 */
function libraryViewModel(): LibraryViewModel {
  const viewModel = getLibraryRuntime()?.viewModel;
  expect(viewModel, 'bootstrapLibrary() 之后应有真实 LibraryViewModel').toBeTruthy();
  return viewModel as LibraryViewModel;
}

/**
 * 为**所有**现存记录预置 `recordBooksState`，让页面的 `onResolveRecordCovers`
 * 走 `missing.length === 0` 早退分支 —— 测试不产生任何书源检索流量。
 */
function primeRecordBooks(books: Readonly<Record<number, ReturnType<typeof createSearchBook>>>): void {
  libraryViewModel().recordBooksState.value = { ...books };
}

interface SeedResult {
  readonly repo: BookRepository;
  readonly bookId: number;
  readonly recordId: number;
}

async function seedLocal(
  contentType: 'NOVEL' | 'COMIC',
  title = contentType === 'COMIC' ? COMIC_TITLE : NOVEL_TITLE,
): Promise<SeedResult> {
  const repo = getBookRepository();
  expect(repo, 'bootstrapLibrary 之后应有真实仓库').not.toBeNull();
  const bookId = await repo!.insertBook(bookRow(title, contentType));
  await repo!.insertReadingRecord({
    bookId,
    bookTitle: title,
    dateStr: todayStr(),
    durationSeconds: TODAY_SECONDS,
  });
  const settings = new SettingsRepository(getPlatform().db);
  await settings.setLong('total_read_time_seconds', TODAY_SECONDS);
  const records = await repo!.getAllReadingRecordsFlow();
  expect(records).toHaveLength(1);
  return { repo: repo!, bookId, recordId: records[0]!.id ?? 0 };
}

/** 打开「今天」那一格的当日明细。 */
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

/** 当日明细里的第一条记录行（`PullOutTextButton` 之外的可点区域是整个 `<button>`）。 */
async function clickSheetRecord(sheet: HTMLElement): Promise<void> {
  const row = sheet.querySelector<HTMLButtonElement>('.stats-sheet-record');
  expect(row, '当日明细应有记录行').toBeTruthy();
  expect(row?.disabled, '记录行应可点（有本地书或在线来源）').toBe(false);
  await act(async () => {
    row?.click();
  });
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  hideToast();
  setComicDetailTarget(null);

  await bootstrapLibrary();
  // 每个用例从干净的统计映射开始（runtime 是进程级单例）。
  libraryViewModel().recordBooksState.value = {};
  libraryViewModel().recordCoverHeadersState.value = {};
  libraryViewModel().recordCoversState.value = {};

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
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
  resetPlatformCache();
});

describe('统计 Tab 的打开动作（App.tsx `case \'stats\'` 的生产接线）', () => {
  it('本地小说：点当日明细行 → 真开书（章节 + 当前书），路由 reader', async () => {
    const seeded = await seedLocal('NOVEL');
    primeRecordBooks({});

    const host = await mount(<StatisticsTab />);
    await settle();

    const sheet = await openTodaySheet(host);
    await clickSheetRecord(sheet);
    await settle();

    const state = useAppStore.getState();
    expect(state.currentBookId).toBe(seeded.bookId);
    expect(state.route).toBe('reader');
    // 打开的是真的书：`openBook` 读过章节表（合成书没有章节 = 空数组，但链路跑通）
    expect(state.chapters).toEqual([]);
    expect(state.bookmarks).toEqual([]);
    // 统计 Tab 的返回栈被保留：pop 回 main，且 activeTab 仍是 stats
    expect(state.routeHistory).toEqual(['main']);
    expect(state.activeTab).toBe('stats');
  });

  it('本地漫画：同一路径按 contentType == COMIC → 路由 comicReader', async () => {
    const seeded = await seedLocal('COMIC');
    primeRecordBooks({});

    const host = await mount(<StatisticsTab />);
    await settle();

    const sheet = await openTodaySheet(host);
    await clickSheetRecord(sheet);
    await settle();

    const state = useAppStore.getState();
    expect(state.currentBookId).toBe(seeded.bookId);
    expect(state.route).toBe('comicReader');
    expect(state.routeHistory).toEqual(['main']);
  });

  it('在线作品：recordBooks 命中 → comicChapters，且携带完整真实来源身份', async () => {
    const seeded = await seedLocal('NOVEL'); // 只为造一条阅读记录
    const onlineBook = createSearchBook({
      id: ONLINE_COMIC_ID,
      sourceId: ONLINE_SOURCE_ID,
      title: ONLINE_TITLE,
      author: '在线作者',
      cover: null,
      comicId: ONLINE_COMIC_ID,
      format: 'comic',
    });
    // 该记录在本地书库里**没有**对应书行（模拟「书已删除、只剩阅读历史」），
    // 于是当日明细走 recordBooks 分支。
    await seeded.repo.nullifyBookIdInReadingRecords(seeded.bookId);
    primeRecordBooks({ [seeded.recordId]: onlineBook });

    // 「不产生额外流量」的可观测证据：页面首帧的 records 还是空数组，
    // 生产壳必须跳过它，否则 `resolveMissingRecordCovers([])` 会把刚预置的
    // recordBooks 清空并触发整轮书源检索。
    const resolveCovers = vi.spyOn(libraryViewModel(), 'resolveMissingRecordCovers');

    try {
      const host = await mount(<StatisticsTab />);
      await settle();

      expect(resolveCovers.mock.calls.length).toBeGreaterThan(0);
      for (const [records] of resolveCovers.mock.calls) {
        expect(records.length).toBeGreaterThan(0);
      }
      expect(resolveCovers).toHaveBeenCalledWith([
        { id: seeded.recordId, bookId: null, bookTitle: NOVEL_TITLE },
      ]);

      const sheet = await openTodaySheet(host);
      await clickSheetRecord(sheet);
      await settle();

      const state = useAppStore.getState();
      expect(state.route).toBe('comicChapters');
      expect(state.routeHistory).toEqual(['main']);
      expect(state.currentBookId).toBeNull();

      // 下游（`ComicChaptersPage` 的 target 解析）拿到的是完整身份，不是只有 id 的空壳。
      const target =
        peekComicDetailTarget() ?? comicChapterRouteTarget(state.route) ?? null;
      expect(target).not.toBeNull();
      expect(target?.sourceId).toBe(ONLINE_SOURCE_ID);
      expect(target?.comicId).toBe(ONLINE_COMIC_ID);
      expect(target?.book).toMatchObject({
        id: ONLINE_COMIC_ID,
        sourceId: ONLINE_SOURCE_ID,
        title: ONLINE_TITLE,
        author: '在线作者',
        format: 'comic',
      });
    } finally {
      resolveCovers.mockRestore();
    }
  });

  it('App.tsx 的 stats 分支渲染 StatisticsTab（生产接线不是死代码）', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/App.tsx', 'utf8');
    expect(source).toContain("import { StatisticsTab } from '@ui/pages/StatisticsTab';");
    expect(source).not.toContain("import { StatisticsPage } from '@ui/pages/StatisticsPage';");
    const statsBranch = source.slice(source.indexOf("case 'stats':"));
    expect(statsBranch.slice(0, statsBranch.indexOf('default:'))).toContain(
      'return <StatisticsTab />;',
    );
  });

  it('裸 StatisticsPage（未注入回调）= 点击不出路由；接线由 StatisticsTab 负责', async () => {
    const seeded = await seedLocal('NOVEL');
    primeRecordBooks({});

    const host = await mount(<StatisticsPage />);
    await settle();

    const sheet = await openTodaySheet(host);
    await clickSheetRecord(sheet);
    await settle();

    // 这就是本轮修掉的缺陷形态：页面自带数据、行可点，但没人接回调 → 什么也不发生。
    const state = useAppStore.getState();
    expect(state.route).toBe('main');
    expect(state.currentBookId).toBeNull();
    expect(state.routeHistory).toEqual([]);
    // 顺带确认页面确实加载到了那条真实记录（不是空态导致的"没反应"）
    expect(host.querySelectorAll('.stats-cover-card').length).toBeGreaterThan(0);
    void seeded;
  });


  it('缺来源（sourceId 为空）→ 不导航（= Android 该行 disabled）', async () => {
    const seeded = await seedLocal('NOVEL');
    await seeded.repo.nullifyBookIdInReadingRecords(seeded.bookId);
    primeRecordBooks({
      [seeded.recordId]: createSearchBook({
        id: ONLINE_COMIC_ID,
        sourceId: '', // 空来源：Android `takeIf { it.sourceId.isNotBlank() }` → null
        title: ONLINE_TITLE,
        author: '',
      }),
    });

    const host = await mount(<StatisticsTab />);
    await settle();

    // 没有本地书、也没有可用来源 ⇒ 行本身 disabled，点击无效果
    const sheet = await openTodaySheet(host);
    const row = sheet.querySelector<HTMLButtonElement>('.stats-sheet-record');
    expect(row?.disabled).toBe(true);
    await act(async () => {
      row?.click();
    });
    await settle();

    const state = useAppStore.getState();
    expect(state.route).toBe('main');
    expect(state.routeHistory).toEqual([]);
    expect(peekComicDetailTarget()).toBeNull();
  });

  it('书已不在书库（记录里 bookId 指向已删书）→ 不导航，也不改当前书', async () => {
    const seeded = await seedLocal('NOVEL');
    // 记录仍在，但书行被删掉：页面 `books` 里找不到 localBook。
    await seeded.repo.nullifyBookIdInReadingRecords(seeded.bookId);
    await seeded.repo.deleteBookDb({ ...bookRow(NOVEL_TITLE, 'NOVEL'), id: seeded.bookId });
    primeRecordBooks({});

    const host = await mount(<StatisticsTab />);
    await settle();

    const sheet = await openTodaySheet(host);
    const row = sheet.querySelector<HTMLButtonElement>('.stats-sheet-record');
    expect(row?.disabled).toBe(true);
    await act(async () => {
      row?.click();
    });
    await settle();

    const state = useAppStore.getState();
    expect(state.route).toBe('main');
    expect(state.currentBookId).toBeNull();
  });

  it('注入 props 仍然优先：显式 onOpenBook / onOpenRecordDetail 不被生产接线覆盖', async () => {
    const seeded = await seedLocal('NOVEL');
    primeRecordBooks({});
    const openBook = vi.fn();
    const openRecord = vi.fn();

    const host = await mount(
      <StatisticsPage
        totalReadTimeSeconds={TODAY_SECONDS}
        readingRecords={[
          {
            id: seeded.recordId,
            bookId: seeded.bookId,
            bookTitle: NOVEL_TITLE,
            dateStr: todayStr(),
            durationSeconds: TODAY_SECONDS,
          },
        ]}
        readingSessions={[]}
        books={[
          { id: seeded.bookId, title: NOVEL_TITLE, coverUri: null, isFinished: false },
        ]}
        onOpenBook={openBook}
        onOpenRecordDetail={openRecord}
      />,
    );
    await settle();

    const sheet = await openTodaySheet(host);
    await clickSheetRecord(sheet);
    await settle();

    expect(openBook).toHaveBeenCalledWith(seeded.bookId);
    expect(openRecord).not.toHaveBeenCalled();
    // 注入方接管后，页面/生产壳都不再自己导航
    expect(useAppStore.getState().route).toBe('main');
  });
});
