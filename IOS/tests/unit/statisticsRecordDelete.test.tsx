/**
 * statisticsRecordDelete.test.tsx — 统计页「删除阅读历史」真的落库。
 *
 * 缺陷（audit-library-statistics-parity.log）：`App.tsx` L231 `return <StatisticsPage />;`
 * 没有传 `onDeleteRecord`，而页面两处删除入口（周明细封面长按弹窗
 * `StatisticsScreen.kt` L550-602 / 当日明细 `L760`）都只调 `props.onDeleteRecord?.(…)`，
 * 于是 iOS 上点「删除阅读历史」是**静默空操作**：弹窗关掉、数据不动、也没有报错。
 * Android `MainActivity.kt` L1104 是 `viewModel.deleteReadingRecord(it.id)` →
 * `BookRepository.deleteReadingRecord(id)`（`DELETE FROM reading_records WHERE id = ?`）。
 *
 * 本文件把这条链路钉在真实仓库上（真 in-memory SQLite + 真 `BookRepository` +
 * 真 `getBookRepository()` + 页面自己的 `reload()`），覆盖：
 *   ① 周明细弹窗删除：行真的没了，且「今天」指标同步收敛（页面 replay 数据）；
 *   ② 当日明细删除：同一条路径；
 *   ③ 只删 reading_records —— 书和书签都还在；
 *   ④ 注入 `onDeleteRecord` 时页面**不再**自己删（可注入覆盖保留）；
 *   ⑤ 仓库失败 → 错误 toast 可见，且不假装成功（记录仍在，日历天数不变）。
 *
 * 数据全部在进程内 SQLite 里合成，测试结束 `db.close()`，绝不碰用户真实数据。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getPlatform, resetPlatformCache } from '@platform/index';
import type { BookRepository } from '@core/library/bookRepository';
import type { BookRow } from '@core/library/bookTypes';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { StatisticsPage } from '@ui/pages/StatisticsPage';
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
    // `Toast` 挂在 App 根部；本文件只挂页面，所以把提示宿主一起放进来，
    // 才能断言「失败要可见」在 DOM 上真的成立。
    root.render(
      <>
        {node}
        <Toast />
      </>,
    );
  });
  return host;
}

/** 让页面 effect 里的 `bootstrapLibrary()` + 读库 await 链跑完。 */
async function settle(rounds = 6): Promise<void> {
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

const BOOK_TITLE = '合成历史之书';
const TODAY_SECONDS = 600;

function bookRow(title: string): Omit<BookRow, 'id'> {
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
    contentType: 'NOVEL',
    addedTime: 0,
    lastReadTime: 0,
    sourceId: null,
    comicId: null,
  };
}

interface SeedResult {
  readonly repo: BookRepository;
  readonly bookId: number;
  readonly recordId: number;
}

/**
 * 合成历史：1 本书 + 1 条今天的阅读记录 + 1 个书签 + 持久化累计时长。
 * `total_read_time_seconds` 与记录时长一致，页面才走非空分支（Kotlin L164 语义）。
 */
async function seed(): Promise<SeedResult> {
  const repo = getBookRepository();
  expect(repo, 'bootstrapLibrary 之后应有真实仓库').not.toBeNull();
  const bookId = await repo!.insertBook(bookRow(BOOK_TITLE));
  await repo!.insertReadingRecord({
    bookId,
    bookTitle: BOOK_TITLE,
    dateStr: todayStr(),
    durationSeconds: TODAY_SECONDS,
  });
  await repo!.insertBookmark({
    bookId,
    chapterIndex: 0,
    scrollOffset: 0,
    title: '书签一',
    snippet: '片段',
    createdTime: 0,
  });
  const settings = new SettingsRepository(getPlatform().db);
  await settings.setLong('total_read_time_seconds', TODAY_SECONDS);
  const records = await repo!.getAllReadingRecordsFlow();
  expect(records).toHaveLength(1);
  return { repo: repo!, bookId, recordId: records[0]!.id ?? 0 };
}

/** 日历里「今天」那一格显示的时长标签（`formatShortDuration` 文本；没读 → null）。 */
function todayCellDuration(host: HTMLElement): string | null {
  const day = todayStr().slice(8);
  const cells = Array.from(host.querySelectorAll<HTMLButtonElement>('.cal-day'));
  const target = cells.find((cell) => cell.querySelector('.cal-day__num')?.textContent === day);
  return (target?.querySelector('.cal-day__dur')?.textContent ?? '').trim() || null;
}

/** 日历里「今天」那一格（当日明细入口）。 */
async function clickTodayCell(host: HTMLElement): Promise<HTMLElement> {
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

/** 当日明细里的「删除」按钮（Kotlin L760 `PullOutTextButton(onDeleteRecord)`）。 */
async function clickSheetDelete(sheet: HTMLElement): Promise<void> {
  const del = sheet.querySelector<HTMLElement>('.stats-sheet-record-del');
  expect(del, '当日明细应有删除入口').toBeTruthy();
  await act(async () => {
    del?.click();
  });
}

/**
 * 周明细封面长按 → 弹窗 → 「删除阅读历史」（Kotlin L550-602 的 AcrylicDialog）。
 * 长按用 480ms 定时器触发，直接派发 pointerdown 后跑定时器即可。
 */
async function clickWeeklyPopupDelete(host: HTMLElement): Promise<void> {
  const card = host.querySelector<HTMLElement>('.stats-cover-card');
  expect(card, '周明细应有阅读记录封面卡').toBeTruthy();
  await act(async () => {
    card?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 520);
    });
  });
  const action = Array.from(host.querySelectorAll<HTMLButtonElement>('.stats-dialog-action')).find(
    (button) => (button.textContent ?? '').trim() === '删除阅读历史',
  );
  expect(action, '长按弹窗应有「删除阅读历史」').toBeTruthy();
  await act(async () => {
    action?.click();
  });
}

function toastText(): string {
  // error 皮肤走 `AppErrorSnackbar`（`.app-error-snackbar__body`），成功/带动作才走
  // `.toast__text`；两者都算「可见」。
  const body = document.querySelector('.app-error-snackbar__body')?.textContent;
  return (body ?? document.querySelector('.toast__text')?.textContent ?? '').trim();
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  hideToast();

  // 走生产启动路径建库/装仓库 —— 页面自己的 `bootstrapLibrary()` 就是拿到这个库，
  // 夹具必须落在同一个 DB 上，否则断言的「删掉了」只是另一个库里的幻觉。
  await bootstrapLibrary();
  useAppStore.setState({
    route: 'main',
    activeTab: 'stats',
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
  resetLibraryBootstrapForTest();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
  resetPlatformCache();
});

describe('iOS 统计页删除阅读历史：真实仓库链路（App.tsx 无 props 的路由形态）', () => {
  it('周明细封面弹窗删除：行真的删掉，今天指标同步收敛，书与书签不动', async () => {
    const seeded = await seed();
    const host = await mount(<StatisticsPage />);
    await settle();

    // 删除前：日历里「今天」那一格带着 10分 的时长标签
    expect(todayCellDuration(host)).toBe('10分');
    expect(host.querySelector('.stats-sheet')).toBeNull();

    await clickWeeklyPopupDelete(host);
    await settle();

    // ① 真实仓库里那行没了
    const remaining = await seeded.repo.getAllReadingRecordsFlow();
    expect(remaining).toEqual([]);

    // ② 页面按 Room Flow 语义重读了统计：今天的时长归零
    expect(await seeded.repo.recordedSecondsForDate(todayStr())).toBe(0);
    // 今天/本周的日历格不再有时长标签，但**没有**掉进「暂无阅读统计记录」空态：
    // 持久化的 total_read_time_seconds 不因删记录而回落（Kotlin L164 同语义）。
    expect(todayCellDuration(host)).toBeNull();
    expect(host.querySelector('[data-testid="stats_empty_state"]')).toBeNull();
    expect(host.querySelector('.stats-period-card')).toBeTruthy();
    // 本期时长真的收敛到 0 分钟（区间总览不是删前残留）
    expect(host.querySelector('.stats-period-value')?.textContent).toBe('0分钟');

    await act(async () => {
      await clickTodayCell(host);
    });
    const sheet = host.querySelector<HTMLElement>('.stats-sheet');
    expect(sheet).toBeTruthy();
    expect(sheet?.querySelector('.stats-sheet-total')?.textContent).toContain('0分钟');
    expect(sheet?.querySelector('.stats-sheet-empty')?.textContent).toContain('没有阅读记录');

    // ③ 只删阅读历史：书和书签都还在
    const books = await seeded.repo.listBooks();
    expect(books.map((row) => row.title)).toEqual([BOOK_TITLE]);
    expect(await seeded.repo.getBookmarksForBook(seeded.bookId)).toHaveLength(1);
  });

  it('当日明细删除：同一条路径也真的删掉（不再是静默空操作）', async () => {
    const seeded = await seed();
    const host = await mount(<StatisticsPage />);
    await settle();

    const sheet = await clickTodayCell(host);
    await clickSheetDelete(sheet);
    await settle();

    expect(await seeded.repo.getAllReadingRecordsFlow()).toEqual([]);
    // 弹窗随数据重读一起收敛：当天记录清空后明细只剩空态
    const after = host.querySelector<HTMLElement>('.stats-sheet');
    expect(after?.querySelector('.stats-sheet-empty')?.textContent).toContain('没有阅读记录');
  });

  it('注入 onDeleteRecord 时页面不自己删（可注入覆盖保留）', async () => {
    const seeded = await seed();
    const injected = vi.fn();
    const host = await mount(
      <StatisticsPage
        totalReadTimeSeconds={TODAY_SECONDS}
        readingRecords={[
          {
            id: seeded.recordId,
            bookId: seeded.bookId,
            bookTitle: BOOK_TITLE,
            dateStr: todayStr(),
            durationSeconds: TODAY_SECONDS,
          },
        ]}
        readingSessions={[]}
        onDeleteRecord={injected}
      />,
    );
    await settle();

    await clickWeeklyPopupDelete(host);
    await settle();

    expect(injected).toHaveBeenCalledTimes(1);
    expect(injected.mock.calls[0]?.[0]).toMatchObject({ id: seeded.recordId });
    // 注入方接管后，页面绝不偷偷落库
    expect(await seeded.repo.getAllReadingRecordsFlow()).toHaveLength(1);
  });

  it('仓库失败 → 错误提示可见，且不假装成功（记录仍在）', async () => {
    const seeded = await seed();
    const repo = getBookRepository();
    expect(repo).not.toBeNull();
    const failure = vi
      .spyOn(repo!, 'deleteReadingRecordById')
      .mockRejectedValue(new Error('disk I/O error'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      const host = await mount(<StatisticsPage />);
      await settle();

      await clickWeeklyPopupDelete(host);
      await settle();

      expect(failure).toHaveBeenCalledWith(seeded.recordId);
      // 失败必须可见（error 皮肤），不是静默 no-op
      expect(toastText()).toContain('删除阅读记录失败');
      expect(document.querySelector('.app-error-snackbar-host, .toast--error')).toBeTruthy();
      // 没有「成功」假象：记录（以及今天指标）原封不动
      expect(await seeded.repo.getAllReadingRecordsFlow()).toHaveLength(1);
      expect(await seeded.repo.recordedSecondsForDate(todayStr())).toBe(TODAY_SECONDS);

      // 卸载后迟到的 state 不再写（不产生 unmounted 警告 / 幽灵更新）
      const errors: unknown[] = [];
      const onError = (event: ErrorEvent): void => {
        errors.push(event.error);
      };
      window.addEventListener('error', onError);
      await act(async () => {
        entryUnmount(host);
      });
      window.removeEventListener('error', onError);
      expect(errors).toEqual([]);
    } finally {
      failure.mockRestore();
      warn.mockRestore();
    }
  });

  it('组件已卸载后删除失败不再弹提示（不产生卸载后的迟到状态）', async () => {
    const seeded = await seed();
    const repo = getBookRepository();
    let reject: ((error: Error) => void) | null = null;
    const failure = vi.spyOn(repo!, 'deleteReadingRecordById').mockImplementation(
      () =>
        new Promise<void>((_resolve, onReject) => {
          reject = onReject;
        }),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      const host = await mount(<StatisticsPage />);
      await settle();
      await clickWeeklyPopupDelete(host);

      // 请求在途时卸载页面
      await act(async () => {
        entryUnmount(host);
      });
      hideToast();

      await act(async () => {
        reject?.(new Error('late failure'));
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 30);
        });
      });

      expect(failure).toHaveBeenCalledTimes(1);
      expect(toastText()).toBe('');
      expect(await seeded.repo.getAllReadingRecordsFlow()).toHaveLength(1);
    } finally {
      failure.mockRestore();
      warn.mockRestore();
    }
  });

  it('bootstrapLibrary() 的真实入口也走同一套（未被测试夹具旁路）', async () => {
    resetLibraryBootstrapForTest();
    await bootstrapLibrary();
    expect(getBookRepository()).not.toBeNull();
    const repo = getBookRepository()!;
    const bookId = await repo.insertBook(bookRow(BOOK_TITLE));
    await repo.insertReadingRecord({
      bookId,
      bookTitle: BOOK_TITLE,
      dateStr: todayStr(),
      durationSeconds: TODAY_SECONDS,
    });
    const settings = new SettingsRepository(getPlatform().db);
    await settings.setLong('total_read_time_seconds', TODAY_SECONDS);

    const host = await mount(<StatisticsPage />);
    await settle();
    await clickWeeklyPopupDelete(host);
    await settle();

    expect(await repo.getAllReadingRecordsFlow()).toEqual([]);
    expect((await repo.listBooks()).map((row) => row.title)).toEqual([BOOK_TITLE]);
  });
});

/** 按宿主 DOM 找到这次挂载的 root 并卸载。 */
function entryUnmount(host: HTMLElement): void {
  const index = mounted.findIndex((entry) => entry.host === host);
  expect(index).toBeGreaterThanOrEqual(0);
  const [entry] = mounted.splice(index, 1);
  if (entry === undefined) return;
  entry.root.unmount();
  entry.host.remove();
}
