/**
 * statisticsPageGodEmptyState.test.tsx —— 统计页「神回 / 尾屏」的空态判据与卡片顺序。
 *
 * 任务来源：`docs/PORT_STATUS.md` 的 §「§三 第 13 屏（神回 / 尾屏）未完成」那条，
 * 断言（四份文档里的写法都一样）：
 *
 *   > 统计页空态判据是「**阅读记录**」而非「神回条数」。
 *   > 已用生产 `saveGodMoment()` 写入 1 条神回（`0→1` 成功）仍不渲染 `GodRankingCard`，
 *   > 需先造阅读记录。
 *
 * 这条陈述在源码里**不成立**，本文件把真相钉住（Kotlin 原文经 `androidReference()` 读，
 * 不是转述）：
 *
 *   ① 整页空态判据既不是阅读记录、也不是神回条数，而是**持久化累计计数器**：
 *      `StatisticsScreen.kt:182` `if (totalReadTimeSeconds == 0L)`，那个 `Long` 来自
 *      `MainViewModel.kt:436-437` 的 `MutableStateFlow(prefs.totalReadTimeSeconds)`，
 *      只在 `recordTime`（`MainViewModel.kt:1147-1150`）里被改写成
 *      `totalRecordedSeconds() + legacyUnattributedSeconds`，**永不回退**。
 *   ② 神回卡片自己有一套独立空态：`GodRankingCard.kt:106` `if (preview.isEmpty())` →
 *      `GodEmptyState`（文案 `GodRankingShared.kt:242`）。卡片本身在整页非空时**总是**
 *      渲染，「0 条神回」只影响卡片内部。
 *   ③ 因此「1 条神回 + 0 条阅读记录」在 Android 上就是**整页空态**（计数器为 0），
 *      观察到「写了神回还是看不到卡片」是正确行为，不是缺陷；真正的缺陷是卡片顺序：
 *      1.6.9 的 `LazyVerticalGrid` 顺序为 period(195) → calendar(208) → trend(218) →
 *      god(228) → weekly header(244)，而 iOS 曾把卡片放在 period 与 calendar 之间
 *      （1.6.4 的顺序）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { getPlatform, resetPlatformCache } from '@platform/index';
import { GodMomentRepository } from '@core/god/godMomentRepository';
import {
  attachGodMomentRepository,
  getGodMomentsSnapshot,
  hydrateGodMomentsFromDb,
  resetGodMoments,
  saveGodMomentPersisted,
} from '@core/god/godMoments';
import { SettingsRepository } from '@core/settings/settingsRepository';
import type { BookRepository } from '@core/library/bookRepository';
import { StatisticsPage } from '@ui/pages/StatisticsPage';
import {
  bootstrapLibrary,
  resetLibraryBootstrapForTest,
  setBookRepository,
  useAppStore,
} from '@ui/state/appStore';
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
    root.render(<>{node}</>);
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

interface FakeRepo {
  records: Array<{
    id: number;
    bookId: number | null;
    bookTitle: string;
    dateStr: string;
    durationSeconds: number;
  }>;
}

/**
 * 页面 `useStatisticsData().reload()` 只走这四个仓库方法，所以「假仓库」就够 ——
 * 测试要验的是**判据**，不是 SQLite。
 */
function installFakeRepo(records: FakeRepo['records']): FakeRepo {
  const fake: FakeRepo = { records };
  const repo = {
    getBookshelf: async () => [],
    getAllReadingRecordsFlow: async () => fake.records.map((row) => ({ ...row })),
    getAllReadingSessionsFlow: async () => [],
    deleteReadingRecordById: async (id: number) => {
      fake.records = fake.records.filter((row) => row.id !== id);
    },
    updateBookProgress: async () => undefined,
  };
  setBookRepository(repo as unknown as BookRepository);
  return fake;
}

/** Kotlin `Strings.kt:2653` 的同一句（`GodRankingShared.kt:242` 的默认文案）。 */
const GOD_EMPTY_TEXT = '还没有神回，读完一话向后滑试试';

const MOMENT = {
  bookId: 'local_1',
  chapterId: 'chapter-1',
  bookTitle: '合成神回之书',
  chapterTitle: '第1话',
  chapterNumber: 1,
  title: '一话封神',
  rating: 5,
  note: '备注',
};

/** 把神回真正写进库并 hydrate —— `useGodMoments()` 挂载时会用库内容覆盖内存 store。 */
async function seedPersistedMoment(): Promise<void> {
  const { db } = getPlatform();
  attachGodMomentRepository(new GodMomentRepository(db));
  await saveGodMomentPersisted(MOMENT);
  await hydrateGodMomentsFromDb();
  expect(getGodMomentsSnapshot()).toHaveLength(1);
}

async function setPersistedCounter(seconds: number): Promise<void> {
  await new SettingsRepository(getPlatform().db).setLong('total_read_time_seconds', seconds);
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  await bootstrapLibrary();
  // `openAppDatabase` 已经建好库；清掉上一条用例留下的神回，避免顺序耦合。
  attachGodMomentRepository(new GodMomentRepository(getPlatform().db));
  resetGodMoments();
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
  attachGodMomentRepository(null);
  resetGodMoments();
  resetLibraryBootstrapForTest();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
  resetPlatformCache();
});

describe('Kotlin 权威原文（经 tests/helpers/androidReference() 读取）', () => {
  const SCREEN = androidReference('app/src/main/java/com/example/ui/StatisticsScreen.kt');
  const CARD = androidReference('app/src/main/java/com/example/god/GodRankingCard.kt');
  const SHARED = androidReference('app/src/main/java/com/example/god/GodRankingShared.kt');
  const MAIN_VM = androidReference('app/src/main/java/com/example/MainViewModel.kt');

  it('整页空态判据是持久化计数器 `totalReadTimeSeconds == 0L`，不是阅读记录也不是神回条数', () => {
    const kotlin = readFileSync(SCREEN, 'utf8');
    // ① 判据本身
    expect(kotlin).toContain('if (totalReadTimeSeconds == 0L) {');
    const gate = kotlin.split('\n').findIndex((line) => line.includes('if (totalReadTimeSeconds == 0L)'));
    expect(gate + 1).toBe(182);
    // ② 计数器类型是 StateFlow<Long>，入参不是列表
    expect(kotlin).toContain('totalReadTimeSecondsFlow: kotlinx.coroutines.flow.StateFlow<Long>,');
    expect(kotlin).toContain('val totalReadTimeSeconds by totalReadTimeSecondsFlow.collectAsStateWithLifecycle()');
    // ③ 判据里**没有** records / godMoments：空态那一支只读计数器
    const gateBlock = kotlin.slice(kotlin.indexOf('if (totalReadTimeSeconds == 0L)'));
    const emptyItem = gateBlock.slice(0, gateBlock.indexOf('} else {'));
    expect(emptyItem).not.toContain('readingRecords');
    expect(emptyItem).not.toContain('godMoments');
    // ④ 计数器的来源与唯一写入点
    const vm = readFileSync(MAIN_VM, 'utf8');
    expect(vm).toContain('private val _totalReadTimeSeconds = MutableStateFlow(prefs.totalReadTimeSeconds)');
    expect(vm).toContain('val totalReadTimeSeconds: StateFlow<Long> = _totalReadTimeSeconds.asStateFlow()');
    expect(vm).toContain('prefs.totalReadTimeSeconds = total');
    expect(vm).toContain('_totalReadTimeSeconds.value = total');
    // 唯一写入是 `recordTime` 里的 totalRecordedSeconds() + legacyUnattributedSeconds
    expect(vm).toContain(
      'val total = database.bookDao().totalRecordedSeconds() + prefs.legacyUnattributedSeconds',
    );
    // ⑤ 删记录不碰计数器（`deleteReadingRecord` 只删行 + 清封面缓存键）
    const deleteFn = vm.slice(vm.indexOf('fun deleteReadingRecord(id: Int) {'));
    const deleteBody = deleteFn.slice(0, deleteFn.indexOf('fun addReadingSession('));
    expect(deleteBody).toContain('repository.deleteReadingRecord(id)');
    expect(deleteBody).not.toContain('totalReadTimeSeconds');
  });

  it('神回卡片自己的空态是 `preview.isEmpty()`，文案来自 GodRankingShared.kt', () => {
    const card = readFileSync(CARD, 'utf8');
    expect(card).toContain('if (preview.isEmpty()) {');
    expect(card).toContain('GodEmptyState(modifier = Modifier.fillMaxWidth(), reduceMotion = reduceMotion)');
    // 卡片在整页非空时无条件存在（不是按神回条数决定整页）
    const shared = readFileSync(SHARED, 'utf8');
    expect(shared).toContain('message: String = com.example.i18n.tr("还没有神回，读完一话向后滑试试"),');
    // 全屏排行榜的空态判据是 `ranked`（排序后的完整列表），与卡片同源
    expect(card).toContain('if (ranked.isEmpty()) {');
  });

  it('网格顺序：period(195) → calendar(208) → trend(218) → god(228) → weekly header(244)', () => {
    const kotlin = readFileSync(SCREEN, 'utf8');
    const lineOf = (needle: string): number => {
      const index = kotlin.split('\n').findIndex((line) => line.trim().startsWith(needle));
      expect(index, `Kotlin 里应能找到 ${needle}`).toBeGreaterThanOrEqual(0);
      return index + 1;
    };
    const period = lineOf('item(key = "stats_period"');
    const calendar = lineOf('item(key = "stats_calendar")');
    const trend = lineOf('item(key = "stats_trend")');
    const god = lineOf('item(key = "stats_god_ranking"');
    const weeklyHeader = lineOf('item(key = "stats_weekly_header"');
    expect(period).toBeLessThan(calendar);
    expect(calendar).toBeLessThan(trend);
    expect(trend).toBeLessThan(god);
    expect(god).toBeLessThan(weeklyHeader);
    // 具体行号也钉住，避免「顺序对了但比对的是别的 item」
    expect([period, calendar, trend, god, weeklyHeader]).toEqual([195, 208, 218, 228, 244]);
  });
});

describe('统计页神回 / 整页空态（真实页面 + 假仓库）', () => {
  it('0 条神回 + 有阅读记录 ⇒ 走神回卡片自己的空态，整页不是空态', async () => {
    await setPersistedCounter(TODAY_SECONDS);
    installFakeRepo([
      {
        id: 1,
        bookId: null,
        bookTitle: '合成阅读之书',
        dateStr: todayStr(),
        durationSeconds: TODAY_SECONDS,
      },
    ]);

    const host = await mount(<StatisticsPage />);
    await settle();

    // 整页非空（判据是计数器，不是记录数）
    expect(host.querySelector('[data-testid="stats_empty_state"]')).toBeNull();
    expect(host.querySelector('.stats-period-card')).not.toBeNull();
    // 卡片在，卡片内部是空态（`GodRankingCard.kt:106`）
    expect(host.querySelector('.god-rank-card')).not.toBeNull();
    expect(host.querySelector('.god-empty')).not.toBeNull();
    expect(host.querySelector('.god-empty__text')?.textContent).toBe(GOD_EMPTY_TEXT);
    // 计数徽标是 0（Kotlin `GodCountPill(count = moments.size)`）
    expect(host.querySelector('.god-rank-card__head')?.textContent).toContain('0');
  });

  it('1 条神回 ⇒ 卡片渲染内容（不再有 GodEmptyState）', async () => {
    await setPersistedCounter(TODAY_SECONDS);
    installFakeRepo([
      {
        id: 1,
        bookId: null,
        bookTitle: '合成阅读之书',
        dateStr: todayStr(),
        durationSeconds: TODAY_SECONDS,
      },
    ]);
    await seedPersistedMoment();

    const host = await mount(<StatisticsPage />);
    await settle();

    expect(host.querySelector('.god-rank-card')).not.toBeNull();
    expect(host.querySelector('.god-empty')).toBeNull();
    expect(host.querySelector('.god-empty__text')).toBeNull();
    // 计数徽标 1，且卡片头里有「神回排行榜」与「查看全部」
    const head = host.querySelector('.god-rank-card__head');
    expect(head?.textContent).toContain('1');
    expect(head?.textContent).toContain('神回排行榜');
    expect(head?.textContent).toContain('查看全部');
    // 卡片体真的画了那一条（领奖台/黑胶/排行行三种陈列之一）
    expect(
      host.querySelector('.god-pod, .god-vinyl, .god-pod-column, .god-rank-card__body'),
    ).not.toBeNull();
  });

  it('计数器为 0 但存在阅读记录 ⇒ 仍是整页空态（判据是计数器，不是记录）', async () => {
    await setPersistedCounter(0);
    installFakeRepo([
      {
        id: 1,
        bookId: null,
        bookTitle: '合成阅读之书',
        dateStr: todayStr(),
        durationSeconds: TODAY_SECONDS,
      },
    ]);

    const host = await mount(<StatisticsPage />);
    await settle();

    // 这就是 PORT_STATUS 记的那一幕的正解：有记录也可能整页空态。
    expect(host.querySelector('[data-testid="stats_empty_state"]')).not.toBeNull();
    expect(host.querySelector('.stats-empty-title')?.textContent).toBe('「暂无阅读统计记录」');
    // 整页空态时神回卡片根本不渲染（Kotlin L182 的 if 分支只有 MascotEmptyState）
    expect(host.querySelector('.god-rank-card')).toBeNull();
    expect(host.querySelector('.stats-period-card')).toBeNull();
  });

  it('DOM 顺序 = Kotlin 网格顺序（period → calendar → trend → god → weekly）', async () => {
    await setPersistedCounter(TODAY_SECONDS);
    installFakeRepo([
      {
        id: 1,
        bookId: null,
        bookTitle: '合成阅读之书',
        dateStr: todayStr(),
        durationSeconds: TODAY_SECONDS,
      },
    ]);

    const host = await mount(<StatisticsPage />);
    await settle();

    const list = host.querySelector('.statistics-list');
    expect(list).not.toBeNull();
    // 只看**顶层**子节点 —— `WenkuSectionHeader` 也出现在周期总览卡与本周明细标题里
    // （Kotlin `L435` 的 "01 / READING OVERVIEW" 与 `L245` 的 "03 / READING LOG"），
    // 用后代选择器会把卡内那个也算进来。
    const order = Array.from(list?.children ?? []).map((node) => {
      if (node.classList.contains('stats-period-card')) return 'period';
      if (node.classList.contains('cal-card')) return 'calendar';
      if (node.classList.contains('trend-card')) return 'trend';
      if (node.classList.contains('god-rank-card')) return 'god';
      if (node.classList.contains('wenku-section-header')) return 'weekly-header';
      if (node.classList.contains('stats-weekly-card')) return 'weekly';
      return `other:${node.className}`;
    });
    expect(order).toEqual([
      'period',
      'calendar',
      'trend',
      'god',
      'weekly-header',
      'weekly',
    ]);
  });
});
