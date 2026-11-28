/**
 * statisticsPageRecordActions.test.tsx —— 阅读记录行操作与删除后的**重读刷新**。
 *
 * 任务书 (b)：删除一条阅读记录后，视图必须重新读库并让**所有依赖它的部件**一起收敛
 * （图表 / 连续天数 / 封面），并且受保护分类的拦截仍然生效。
 *
 * Kotlin 权威（经 `tests/helpers/androidReference()` 读原文，不转述）：
 *   - `StatisticsScreen.kt:182` 空态判据是**持久化计数器** `totalReadTimeSeconds == 0L`，
 *     所以删掉最后一条记录**不会**把整页打回空态 —— 计数器只增不减
 *     （`MainViewModel.kt:1147-1150` 是唯一写入点，`deleteReadingRecord` 不碰它）。
 *   - `StatisticsScreen.kt:262-283` 本周格子的分钟数 / 书名 / 当日记录都从
 *     `readingRecords` 现算（`readingRecordsForDates` → `sumOf { durationSeconds } / 60`、
 *     `mergeDuplicateReadingRecords`），`StatisticsScreen.kt:309` 的当日明细也是现算。
 *     所以一次「记录列表变了」的重新发射就够让图表、天数、封面、明细全部收敛 —— Android
 *     靠 Room Flow，iOS 靠 `reload()` 之后 setState 出的新 `readingRecords`。
 *   - `StatisticsScreen.kt:129-131` 与 `L125-127` 两个 `LaunchedEffect` 以
 *     `readingRecords` 为 key 重新触发封面补抓，因此重读后 `onResolveRecordCovers`
 *     必须**再被调用一次**。
 *   - `StatisticsScreen.kt:710-763` 行内的删除入口是 `PullOutTextButton(onDeleteRecord)`，
 *     与「行可点」是两个独立控件：`localBook == null && recordBook == null` 时行不可点，
 *     但删除仍然可点。
 *
 * 数据全在进程内：`BookRepository` 换成只记调用序列的假仓库，`fetch` 是 200 空响应桩。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { getPlatform, resetPlatformCache } from '@platform/index';
import { getPrivacyService } from '@platform/privacyRuntime';
import type { BookRepository } from '@core/library/bookRepository';
import { resetGodMoments } from '@core/god/godMoments';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { StatisticsPage } from '@ui/pages/StatisticsPage';
import {
  bootstrapLibrary,
  resetLibraryBootstrapForTest,
  setBookRepository,
  useAppStore,
} from '@ui/state/appStore';
import { hideToast, Toast } from '@ui/toast';
import { androidReference } from '../helpers/androidReference';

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

const TODAY_SECONDS = 600;

interface RecordRow {
  id: number;
  bookId: number | null;
  bookTitle: string;
  dateStr: string;
  durationSeconds: number;
}

interface FakeRepo {
  records: RecordRow[];
  /** 每次仓库调用按顺序记一行：`shelf` / `records` / `sessions` / `delete:<id>`。 */
  calls: string[];
  deleted: number[];
  /** 让下一次 `deleteReadingRecordById` 失败（覆盖「不假装成功」）。 */
  failDelete: boolean;
  /** `books` 行（页面 `books` = `getBookshelf()`）。 */
  shelf: Array<{ id: number; title: string; coverUri: string | null; isFinished: number }>;
  /** `useAppStore.loadLibrary()` 会读分类表；受保护分类的拦截用例要用到它。 */
  categories: Array<{ id: number; name: string; isProtected: number }>;
}

function installFakeRepo(options: {
  records: RecordRow[];
  shelf?: FakeRepo['shelf'];
  categories?: FakeRepo['categories'];
}): FakeRepo {
  const fake: FakeRepo = {
    records: options.records,
    calls: [],
    deleted: [],
    failDelete: false,
    shelf: options.shelf ?? [],
    categories: options.categories ?? [{ id: 1, name: '默认', isProtected: 0 }],
  };
  const repo = {
    getBookshelf: async () => {
      fake.calls.push('shelf');
      return fake.shelf.map((row) => ({ ...row }));
    },
    getAllReadingRecordsFlow: async () => {
      fake.calls.push('records');
      return fake.records.map((row) => ({
        ...row,
        // 页面 `reload()` 会读 `row.id ?? 0`，其余字段原样透传。
      }));
    },
    getAllReadingSessionsFlow: async () => {
      fake.calls.push('sessions');
      return [];
    },
    deleteReadingRecordById: async (id: number) => {
      fake.calls.push(`delete:${id}`);
      if (fake.failDelete) throw new Error('disk I/O error');
      fake.deleted.push(id);
      fake.records = fake.records.filter((row) => row.id !== id);
    },
    listCategories: async () => {
      fake.calls.push('categories');
      return fake.categories.map((row) => ({ ...row }));
    },
    updateBookProgress: async () => undefined,
  };
  setBookRepository(repo as unknown as BookRepository);
  return fake;
}

function countOf(calls: readonly string[], name: string): number {
  return calls.filter((entry) => entry === name).length;
}

/** 当日明细里的「今天」那一格。 */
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

/** 周明细封面长按 → 弹窗 → 「删除阅读历史」（Kotlin L550-602 的 AcrylicDialog）。 */
async function clickWeeklyPopupDelete(host: HTMLElement, title: string): Promise<void> {
  const cards = Array.from(host.querySelectorAll<HTMLElement>('.stats-cover-card'));
  const card = cards.find((node) => node.textContent?.includes(title));
  expect(card, `周明细里应有「${title}」的封面卡`).toBeTruthy();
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

/** 当日明细里某一行的删除按钮（Kotlin L760 `PullOutTextButton(onDeleteRecord)`）。 */
function sheetDeleteOf(sheet: HTMLElement, title: string): HTMLButtonElement {
  const rows = Array.from(sheet.querySelectorAll<HTMLElement>('.stats-sheet-row'));
  const row = rows.find(
    (node) => node.querySelector('.stats-sheet-record-title')?.textContent === title,
  );
  expect(row, `当日明细里应有「${title}」那一行`).toBeTruthy();
  const del = row?.querySelector<HTMLButtonElement>('.stats-sheet-record-del');
  expect(del, '每行都应有删除按钮').toBeTruthy();
  return del as HTMLButtonElement;
}

function todayDurationLabel(host: HTMLElement): string | null {
  const day = todayStr().slice(8);
  const cells = Array.from(host.querySelectorAll<HTMLButtonElement>('.cal-day'));
  const target = cells.find((cell) => cell.querySelector('.cal-day__num')?.textContent === day);
  return (target?.querySelector('.cal-day__dur')?.textContent ?? '').trim() || null;
}

/** 本周柱状图里「今天」那一格的分钟标签（`minutesShort(mins)` 或 `-`）。 */
function todayBarLabel(host: HTMLElement): string | null {
  const label = host.querySelector('.stats-weekly-mins--today')?.textContent ?? '';
  return label.trim() === '' ? null : label.trim();
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  hideToast();
  await bootstrapLibrary();
  resetGodMoments();
  await new SettingsRepository(getPlatform().db).setLong('total_read_time_seconds', TODAY_SECONDS);
  useAppStore.setState({
    route: 'main',
    activeTab: 'stats',
    libraryReady: true,
    currentBookId: null,
    routeHistory: [],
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
  resetGodMoments();
  resetLibraryBootstrapForTest();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
  resetPlatformCache();
});

describe('Kotlin 权威原文（经 tests/helpers/androidReference() 读取）', () => {
  const SCREEN = androidReference('app/src/main/java/com/example/ui/StatisticsScreen.kt');
  const MAIN_VM = androidReference('app/src/main/java/com/example/MainViewModel.kt');

  it('本周 / 当日 / 图表全部从 readingRecords 现算，一次重发射即全体收敛', () => {
    const kotlin = readFileSync(SCREEN, 'utf8');
    // L133-135：`dailyTotals = remember(readingRecords) { readingRecordsToDailyTotals(…) }`
    expect(kotlin).toContain('val dailyTotals = remember(readingRecords) {');
    expect(kotlin).toContain('readingRecordsToDailyTotals(readingRecords)');
    // L262-283：本周格子
    expect(kotlin).toContain('val recordsByDay = remember(readingRecords, weekDates) {');
    expect(kotlin).toContain('com.example.ui.components.readingRecordsForDates(readingRecords, weekDates)');
    expect(kotlin).toContain('.sumOf { it.durationSeconds } / 60).toInt()');
    // L309：当日明细的 records 也是现算（不是缓存的列表）
    expect(kotlin).toContain(
      'records = readingRecords.filter { it.dateStr == date }.let { mergeDuplicateReadingRecords(it) }',
    );
    // L125-131：两个 LaunchedEffect 以 readingRecords 为 key → 重读后再补抓封面
    expect(kotlin).toContain('LaunchedEffect(readingRecords) {');
    expect(kotlin).toContain('onResolveRecordCovers(readingRecords)');
    expect(kotlin).toContain('LaunchedEffect(readingRecords, recordBooks) {');
    expect(kotlin).toContain('onResolveRecordCoverHeaders(readingRecords)');
  });

  it('删除只删 reading_records：计数器不动，空态不会因此出现', () => {
    const vm = readFileSync(MAIN_VM, 'utf8');
    const fn = vm.slice(vm.indexOf('fun deleteReadingRecord(id: Int) {'));
    const body = fn.slice(0, fn.indexOf('fun addReadingSession('));
    expect(body).toContain('repository.deleteReadingRecord(id)');
    expect(body).toContain('getSharedPreferences("record_cover_cache"');
    expect(body).not.toContain('totalReadTimeSeconds');
    // 计数器唯一写入点是 recordTime 里的 totalRecordedSeconds + legacyUnattributed
    expect(vm).toContain(
      'val total = database.bookDao().totalRecordedSeconds() + prefs.legacyUnattributedSeconds',
    );
    expect(vm).toContain('_totalReadTimeSeconds.value = total');
  });

  it('行内删除是独立控件：行不可点时删除仍然可用（L710-763）', () => {
    const kotlin = readFileSync(SCREEN, 'utf8');
    const rowStart = kotlin.indexOf('val localBook = books.firstOrNull { it.id == record.bookId }');
    expect(rowStart).toBeGreaterThan(0);
    const block = kotlin.slice(rowStart, kotlin.indexOf('if (sessions.isNotEmpty()) {'));
    // 行可点性
    expect(block).toContain(
      '.pullOutClickable(enabled = localBook != null || recordBook != null)',
    );
    // 删除按钮不在那个 clickable 的 enabled 条件里
    expect(block).toContain('PullOutTextButton(onClick = { onDeleteRecord(record) })');
    const deleteIndex = block.indexOf('PullOutTextButton(onClick = { onDeleteRecord(record) })');
    const clickableIndex = block.indexOf('.pullOutClickable(enabled =');
    expect(deleteIndex).toBeGreaterThan(clickableIndex);
  });
});

describe('统计页删除阅读记录 → 重读并刷新所有依赖部件（真实页面 + 假仓库）', () => {
  it('删掉一条：仓库重读一次，图表 / 日历 / 当日明细 / 封面全部随之收敛', async () => {
    const fake = installFakeRepo({
      records: [
        {
          id: 1,
          bookId: null,
          bookTitle: '甲书',
          dateStr: todayStr(),
          durationSeconds: 600,
        },
        {
          id: 2,
          bookId: null,
          bookTitle: '乙书',
          dateStr: todayStr(),
          durationSeconds: 300,
        },
      ],
      shelf: [{ id: 7, title: '甲书', coverUri: null, isFinished: 0 }],
    });

    const host = await mount(<StatisticsPage />);
    await settle();

    // 删前：日历今天 = 15分，本周柱 = 15分，两张封面
    expect(todayDurationLabel(host)).toBe('15分');
    expect(todayBarLabel(host)).toContain('15');
    expect(host.querySelectorAll('.stats-cover-card')).toHaveLength(2);

    const beforeReads = countOf(fake.calls, 'records');
    const beforeShelves = countOf(fake.calls, 'shelf');
    fake.calls.length = 0;

    await clickWeeklyPopupDelete(host, '甲书');
    await settle();

    // ① 真的落库了，而且**重新读库**（不是只改本地 state）
    expect(fake.deleted).toEqual([1]);
    expect(countOf(fake.calls, 'records')).toBeGreaterThanOrEqual(1);
    expect(countOf(fake.calls, 'shelf')).toBeGreaterThanOrEqual(1);
    expect(beforeReads).toBeGreaterThanOrEqual(1);
    expect(beforeShelves).toBeGreaterThanOrEqual(1);

    // ② 图表 / 日历跟着收敛（Kotlin L262-283 现算）
    expect(todayDurationLabel(host)).toBe('5分');
    expect(todayBarLabel(host)).toContain('5');
    // ③ 封面（周明细的 cover card）少一张，剩下的是乙书
    const remainingCards = Array.from(host.querySelectorAll<HTMLElement>('.stats-cover-card'));
    expect(remainingCards).toHaveLength(1);
    expect(remainingCards[0]?.textContent).toContain('乙书');

    // ④ 当日明细也收敛（Kotlin L309 现算）
    const sheet = await openTodaySheet(host);
    const rows = Array.from(sheet.querySelectorAll<HTMLElement>('.stats-sheet-row'));
    expect(rows).toHaveLength(1);
    expect(sheet.querySelector('.stats-sheet-record-title')?.textContent).toBe('乙书');
    expect(sheet.querySelector('.stats-sheet-total')?.textContent).toContain('5分钟');

    // ⑤ 整页**没有**掉进空态（计数器不随删记录回退，Kotlin L182）
    expect(host.querySelector('[data-testid="stats_empty_state"]')).toBeNull();
  });

  it('连续天数随重读一起收敛：删掉今天的记录后连击归零（streakEndingAt 从今天起算）', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = `${yesterday.getFullYear()}-${pad2(yesterday.getMonth() + 1)}-${pad2(
      yesterday.getDate(),
    )}`;

    const fake = installFakeRepo({
      records: [
        { id: 1, bookId: null, bookTitle: '甲书', dateStr: todayStr(), durationSeconds: 600 },
        { id: 2, bookId: null, bookTitle: '甲书', dateStr: yesterdayStr, durationSeconds: 300 },
      ],
    });

    const host = await mount(<StatisticsPage />);
    await settle();

    // 连续 2 天（`ReadingStats.kt:139-152` `streakEndingAt` 从今天往回数）
    const miniValues = (): string[] =>
      Array.from(host.querySelectorAll('.stats-mini-value')).map(
        (node) => (node.textContent ?? '').trim(),
      );
    expect(miniValues()).toEqual(['2 天', '2 天']);

    fake.calls.length = 0;
    await clickWeeklyPopupDelete(host, '甲书');
    await settle();

    // 两次重读：今天的记录消失。`streakEndingAt` 的循环第一步就 break（今天为 0），
    // 所以连击回落成 **0**（不是 1）—— 这正是 Kotlin 的语义，不能"顺手"改成 1。
    expect(fake.deleted.length).toBeGreaterThanOrEqual(1);
    expect(countOf(fake.calls, 'records')).toBeGreaterThanOrEqual(1);
    expect(miniValues()).toEqual(['1 天', '0 天']);
    expect(todayDurationLabel(host)).toBeNull();
  });

  it('删除后封面补抓被重新触发（LaunchedEffect(readingRecords) 同语义）', async () => {
    const resolveCovers = vi.fn();
    installFakeRepo({
      records: [
        { id: 1, bookId: null, bookTitle: '甲书', dateStr: todayStr(), durationSeconds: 600 },
        { id: 2, bookId: null, bookTitle: '乙书', dateStr: todayStr(), durationSeconds: 300 },
      ],
    });

    const host = await mount(<StatisticsPage onResolveRecordCovers={resolveCovers} />);
    await settle();
    const beforeCalls = resolveCovers.mock.calls.length;
    expect(beforeCalls).toBeGreaterThanOrEqual(1);

    await clickWeeklyPopupDelete(host, '甲书');
    await settle();

    // 又一次触发，且这次的入参里已经没有甲书那条
    expect(resolveCovers.mock.calls.length).toBeGreaterThan(beforeCalls);
    const lastArgument = resolveCovers.mock.calls.at(-1)?.[0] as
      | ReadonlyArray<{ bookTitle: string }>
      | undefined;
    expect(lastArgument?.map((row) => row.bookTitle)).toEqual(['乙书']);
  });

  it('受保护分类拦截仍然生效：删除按钮不会绕过隐私闸门（gate 在路由层，页面不发放解锁）', async () => {
    installFakeRepo({
      records: [
        { id: 1, bookId: 11, bookTitle: '受保护之书', dateStr: todayStr(), durationSeconds: 600 },
      ],
      shelf: [{ id: 11, title: '受保护之书', coverUri: null, isFinished: 0 }],
      categories: [
        { id: 1, name: '默认', isProtected: 0 },
        { id: 2, name: '私密', isProtected: 1 },
      ],
    });
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    expect(await privacy.ready()).toMatchObject({ enabled: true });
    await useAppStore.getState().loadLibrary();
    const state = useAppStore.getState();
    const categoryId = state.categories.find((category) => category.isProtected)?.id ?? -1;
    expect(categoryId).toBe(2);
    // 当前没有任何分类被解锁
    expect(privacy.getSnapshot().unlockedCategoryIds).not.toContain(categoryId);

    const host = await mount(<StatisticsPage />);
    await settle();

    // 页面可渲染、可打开明细（统计页本身不是受保护内容的闸门；闸门在 reader/comicReader 路由上）
    const sheet = await openTodaySheet(host);
    const del = sheetDeleteOf(sheet, '受保护之书');
    await act(async () => {
      del.click();
    });
    await settle();

    // 删除动作**没有**顺手解锁任何分类，也没有把受保护分类标记改掉
    expect(privacy.getSnapshot().unlockedCategoryIds).not.toContain(categoryId);
    const categories = useAppStore.getState().categories;
    expect(categories.filter((category) => category.isProtected).length).toBe(1);
    // 受保护分类仍留在「已保护」名单里（书本身还在书架，删的只是阅读历史）
    expect(useAppStore.getState().books.map((book) => book.id)).toEqual([11]);
  });

  it('仓库失败：错误可见、不假装成功、也不多发一次读库（记录仍在）', async () => {
    const fake = installFakeRepo({
      records: [
        { id: 1, bookId: null, bookTitle: '甲书', dateStr: todayStr(), durationSeconds: 600 },
      ],
    });
    fake.failDelete = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const host = await mount(<StatisticsPage />);
      await settle();
      fake.calls.length = 0;

      await clickWeeklyPopupDelete(host, '甲书');
      await settle();

      expect(fake.calls).toContain('delete:1');
      // 失败不重读（`deleteReadingRecordById` 抛了就 return，reload 不会跑）
      expect(countOf(fake.calls, 'records')).toBe(0);
      // 提示可见 + 数据原封不动
      expect(document.querySelector('.app-error-snackbar__body')?.textContent ?? '').toContain(
        '删除阅读记录失败',
      );
      expect(fake.records).toHaveLength(1);
      expect(todayDurationLabel(host)).toBe('10分');
    } finally {
      warn.mockRestore();
    }
  });

  it('「书已删除、只剩阅读历史」的行：行不可点，但删除按钮可用且真的落库', async () => {
    const fake = installFakeRepo({
      records: [
        {
          id: 1,
          bookId: null, // 本地书没了
          bookTitle: '孤儿记录',
          dateStr: todayStr(),
          durationSeconds: 600,
        },
      ],
    });

    const host = await mount(<StatisticsPage />);
    await settle();
    const sheet = await openTodaySheet(host);

    const row = sheet.querySelector<HTMLButtonElement>('.stats-sheet-record');
    expect(row?.disabled, '没有本地书也没有在线来源 ⇒ 行 disabled（= Kotlin enabled=false）').toBe(
      true,
    );

    const del = sheetDeleteOf(sheet, '孤儿记录');
    // 删除按钮必须是行的**兄弟节点**，不能挂在 disabled 的按钮内部 ——
    // 真实 WebKit 对 disabled 控件的后代不派发指针事件，那样就永远删不掉。
    expect(row?.contains(del)).toBe(false);
    expect(del.closest('.stats-sheet-row')).not.toBeNull();
    expect(del.disabled).toBe(false);

    await act(async () => {
      del.click();
    });
    await settle();

    expect(fake.deleted).toEqual([1]);
    expect(fake.records).toEqual([]);
    // 空的当日明细显示空态文案
    const after = host.querySelector<HTMLElement>('.stats-sheet');
    expect(after?.querySelector('.stats-sheet-empty')?.textContent).toContain('没有阅读记录');
  });
});
