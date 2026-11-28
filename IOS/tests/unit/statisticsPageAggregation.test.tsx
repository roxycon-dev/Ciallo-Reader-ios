/**
 * statisticsPageAggregation.test.tsx —— 统计页聚合取整与周边界星期索引。
 *
 * 任务书要求核两件事：
 *   ① **今日分钟数**用 `kotlin.math.round` 语义（0 仍是 0，绝不被夹到 1）；
 *   ② **周边界**的「星期几 → 列下标」与 Kotlin 一致。
 *
 * 源码事实（`androidReference()` 读原文）：
 *   - 统计页的「今日分钟数」不是 `kotlin.math.round`，而是 **Kotlin 整除**：
 *     `StatisticsScreen.kt:265-270`
 *     `weekDates.map { date -> (recordsByDay[date].orEmpty().sumOf { it.durationSeconds } / 60).toInt() }`
 *     —— `Long / 60` 向零截断（秒数恒 ≥ 0 ⇒ 等价于向下取整）。所以 59 秒 → 0 分钟、
 *     0 秒 → 0 分钟，**都不会被抬成 1**。iOS 对应 `Math.floor(secs / 60)`。
 *   - `kotlin.math.round` 语义确实存在，但它在**书架**的今日卡片上：
 *     `HomeScreen.kt:2313-2316`
 *     `internal fun todayReadMinutes(todaySeconds: Long): Int = kotlin.math.round(todaySeconds / 60.0).toInt()`
 *     —— 29 秒 → 0、30 秒 → 1、0 秒 → 0。iOS 在 `@core/home/homeViewModel` 的
 *     `todayReadMinutes()`（`Math.round`）；秒数恒 ≥ 0 时两者逐值等价。
 *   - 曾经的真实缺陷是 `(seconds / 60).coerceAtLeast(1)` 把 20 秒显示成「1分」
 *     （`WeeklyReadingChart.kt:527-530` 的注释记的就是这次修复），统计页现在用
 *     `formatShortDuration`：`ReadingStats.kt:78-89` 不足 60 秒直接给「秒」。
 *   - 周边界：`ReadingStats.kt:110-120` `weekDatesOf` 用 `DAY_OF_WEEK`（SUNDAY=1…SATURDAY=7）
 *     与 `if (dow == SUNDAY) -6 else MONDAY - dow`；页面的今日列下标是
 *     `StatisticsScreen.kt:252-254` `(todayCal.get(DAY_OF_WEEK) + 5) % 7`，
 *     柱状图默认值同式（`WeeklyReadingChart.kt:75-78`）。
 *     JS `getDay()` 是 SUNDAY=0…SATURDAY=6，所以 `(getDay() + 6) % 7` 与之逐日等价；
 *     `(getDay() + 5) % 7` 会整体错一格（PORT_STATUS 第 220 行记过这个修复）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { getPlatform, resetPlatformCache } from '@platform/index';
import type { BookRepository } from '@core/library/bookRepository';
import { resetGodMoments } from '@core/god/godMoments';
import { todayReadMinutes } from '@core/home/homeViewModel';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { StatisticsPage } from '@ui/pages/StatisticsPage';
import {
  bootstrapLibrary,
  resetLibraryBootstrapForTest,
  setBookRepository,
  useAppStore,
} from '@ui/state/appStore';
import { formatShortDuration, weekDatesOf } from '@ui/components/ReadingStats';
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

function dateStrOf(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function todayStr(): string {
  return dateStrOf(new Date());
}

interface RecordRow {
  id: number;
  bookId: number | null;
  bookTitle: string;
  dateStr: string;
  durationSeconds: number;
}

function installFakeRepo(records: RecordRow[]): { records: RecordRow[] } {
  const fake = { records };
  const repo = {
    getBookshelf: async () => [],
    getAllReadingRecordsFlow: async () => fake.records.map((row) => ({ ...row })),
    getAllReadingSessionsFlow: async () => [],
    deleteReadingRecordById: async (id: number) => {
      fake.records = fake.records.filter((row) => row.id !== id);
    },
    listCategories: async () => [{ id: 1, name: '默认', isProtected: 0 }],
    updateBookProgress: async () => undefined,
  };
  setBookRepository(repo as unknown as BookRepository);
  return fake;
}

/** Kotlin `(Calendar.DAY_OF_WEEK + 5) % 7`（SUNDAY=1 ⇒ 0，MONDAY=2 ⇒ 1 …）。 */
function kotlinWeekdayIndex(javaDayOfWeek: number): number {
  return (javaDayOfWeek + 5) % 7;
}

/** JS `getDay()` → Java `DAY_OF_WEEK`（SUNDAY 0→1 … SATURDAY 6→7）。 */
function javaDayOfWeek(jsDay: number): number {
  return jsDay + 1;
}

/** 本周柱状图 7 个列按钮（`.stats-weekly-col`）。 */
function weekColumns(host: HTMLElement): HTMLButtonElement[] {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('.stats-weekly-col'));
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  await bootstrapLibrary();
  resetGodMoments();
  await new SettingsRepository(getPlatform().db).setLong('total_read_time_seconds', 600);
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
  resetGodMoments();
  resetLibraryBootstrapForTest();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
  resetPlatformCache();
});

describe('Kotlin 原文：统计页今日分钟是整除，不是 round（经 androidReference() 读取）', () => {
  const SCREEN = androidReference('app/src/main/java/com/example/ui/StatisticsScreen.kt');
  const STATS = androidReference('app/src/main/java/com/example/ui/components/ReadingStats.kt');
  const HOME = androidReference('app/src/main/java/com/example/ui/HomeScreen.kt');
  const WEEKLY = androidReference('app/src/main/java/com/example/ui/components/WeeklyReadingChart.kt');

  it('本周每格分钟 = `sumOf { durationSeconds } / 60`（Long 整除，0 仍是 0）', () => {
    const kotlin = readFileSync(SCREEN, 'utf8');
    expect(kotlin).toContain('val minutesList = remember(recordsByDay, weekDates) {');
    expect(kotlin).toContain('.sumOf { it.durationSeconds } / 60).toInt()');
    // 这一段里没有 round / coerceAtLeast —— 0 秒不允许被抬成 1 分钟
    const slice = kotlin.slice(
      kotlin.indexOf('val minutesList = remember(recordsByDay, weekDates)'),
      kotlin.indexOf('val booksList = remember(recordsByDay, weekDates)'),
    );
    expect(slice).not.toContain('round');
    expect(slice).not.toContain('coerceAtLeast');
    expect(slice).not.toContain('maxOf');
  });

  it('`kotlin.math.round` 只出现在书架的 todayReadMinutes（不在统计页）', () => {
    const home = readFileSync(HOME, 'utf8');
    expect(home).toContain('internal fun todayReadMinutes(todaySeconds: Long): Int =');
    expect(home).toContain('kotlin.math.round(todaySeconds / 60.0).toInt()');
    // 统计页整份文件里没有 round（判据/聚合都不用它）
    const screen = readFileSync(SCREEN, 'utf8');
    expect(screen).not.toContain('kotlin.math.round');
    // 柱状图的「不足 1 分钟显示秒」走 formatShortDuration，不是 coerceAtLeast(1)
    const weekly = readFileSync(WEEKLY, 'utf8');
    expect(weekly).toContain('text = formatShortDuration(record.durationSeconds)');
    expect(weekly).toContain('原来 (seconds / 60).coerceAtLeast(1) 会把 20 秒');
  });

  it('`formatShortDuration` 不足 60 秒给秒，0 秒给 0（不会被抬成 1 分）', () => {
    const kotlin = readFileSync(STATS, 'utf8');
    expect(kotlin).toContain('if (totalSeconds < 60) return "${totalSeconds}秒"');
    expect(kotlin).toContain('val m = totalSeconds / 60');
  });

  it('周边界用 DAY_OF_WEEK（SUNDAY=1），今日列下标是 `(DAY_OF_WEEK + 5) % 7`', () => {
    const stats = readFileSync(STATS, 'utf8');
    expect(stats).toContain('val diffToMonday = if (dow == Calendar.SUNDAY) -6 else Calendar.MONDAY - dow');
    const screen = readFileSync(SCREEN, 'utf8');
    expect(screen).toContain('(todayCal.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7');
    const weekly = readFileSync(WEEKLY, 'utf8');
    expect(weekly).toContain('(cal.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7');
  });
});

describe('iOS 侧聚合：整除取整、今日分钟不被夹到 1', () => {
  it('今日列的下标与 Kotlin `(DAY_OF_WEEK + 5) % 7` 逐日相等（7/7）', async () => {
    installFakeRepo([
      { id: 1, bookId: null, bookTitle: '甲书', dateStr: todayStr(), durationSeconds: 600 },
    ]);
    const host = await mount(<StatisticsPage />);
    await settle();

    const columns = weekColumns(host);
    expect(columns).toHaveLength(7);
    const todayColumnIndex = columns.findIndex((column) =>
      column.className.includes('stats-weekly-col--selected'),
    );
    // 页面把 todayIndex 喂给 `selectedDayIndex` 的初始值（`WeeklyReadingChart.kt:83`
    // `remember { mutableIntStateOf(todayIndex.coerceIn(0, 6)) }`），所以「选中列」= 今日列。
    const expected = kotlinWeekdayIndex(javaDayOfWeek(new Date().getDay()));
    expect(todayColumnIndex).toBe(expected);
    // 同一列内部必须也带 `--today`（`todayIndex` 的第二个消费点：日期标签 / 分钟标签 / 柱子）
    expect(
      columns[expected]?.querySelector('.stats-weekly-day--today'),
      '今日列里的日期标签应带 --today',
    ).not.toBeNull();
    expect(
      columns[expected]?.querySelector('.stats-weekly-mins--today'),
      '今日列里的分钟标签应带 --today',
    ).not.toBeNull();

    // 反证：错的公式 `(getDay() + 5) % 7` 会在这 7 天里至少错一天
    const wrong = (new Date().getDay() + 5) % 7;
    for (let jsDay = 0; jsDay <= 6; jsDay += 1) {
      expect((jsDay + 6) % 7).toBe(kotlinWeekdayIndex(javaDayOfWeek(jsDay)));
    }
    if (wrong !== expected) expect(todayColumnIndex).not.toBe(wrong);
  });

  it('周区间 = 本周一到周日（与 Kotlin weekDatesOf 同构，含周日锚点）', () => {
    // 逐日验：以任意一天为锚，`weekDatesOf` 的首元素必须是那个自然周的周一
    for (let offset = -14; offset <= 14; offset += 1) {
      const anchor = new Date();
      anchor.setDate(anchor.getDate() + offset);
      const week = weekDatesOf(anchor);
      expect(week).toHaveLength(7);
      // Monday = getDay() 1
      expect(week[0]?.getDay()).toBe(1);
      expect(week[6]?.getDay()).toBe(0);
      // 7 天连续、且含锚点当天
      for (let i = 1; i < 7; i += 1) {
        expect(week[i - 1]!.getTime() + 86_400_000).toBe(week[i]!.getTime());
      }
      expect(week.map(dateStrOf)).toContain(dateStrOf(anchor));
    }
  });

  it('45 秒 / 0 秒的今日记录：柱状图分钟标签是「-」，绝不显示「1分」', async () => {
    installFakeRepo([
      { id: 1, bookId: null, bookTitle: '甲书', dateStr: todayStr(), durationSeconds: 45 },
    ]);
    const host = await mount(<StatisticsPage />);
    await settle();

    const columns = weekColumns(host);
    const todayColumnIndex = kotlinWeekdayIndex(javaDayOfWeek(new Date().getDay()));
    const label = columns[todayColumnIndex]?.querySelector('.stats-weekly-mins')?.textContent;
    // `minutesPerDay` 是 `Math.floor(45/60) = 0` ⇒ Kotlin L226 `if (mins > 0) … else "-"`
    expect(label).toBe('-');
    // 也没有柱子（`mins > 0` 才渲染）
    expect(columns[todayColumnIndex]?.querySelector('.stats-weekly-bar')).toBeNull();
    // 日历格子里显示的是 45 秒（`formatShortDuration`），不是 1 分
    expect(formatShortDuration(45)).toBe('45秒');
    expect(formatShortDuration(0)).toBe('0秒');
    // 整页仍非空（计数器有值）
    expect(host.querySelector('[data-testid="stats_empty_state"]')).toBeNull();
  });

  it('59 秒 → 0 分钟；60 秒 → 1 分钟；3599 秒 → 59 分钟（整除边界）', async () => {
    const cases: Array<[number, string]> = [
      [59, '-'],
      [60, '1分'],
      [119, '1分'],
      [3599, '59分'],
    ];
    for (const [seconds, expectedLabel] of cases) {
      installFakeRepo([
        { id: 1, bookId: null, bookTitle: '甲书', dateStr: todayStr(), durationSeconds: seconds },
      ]);
      const host = await mount(<StatisticsPage />);
      await settle();
      const columns = weekColumns(host);
      const todayColumnIndex = kotlinWeekdayIndex(javaDayOfWeek(new Date().getDay()));
      expect(
        columns[todayColumnIndex]?.querySelector('.stats-weekly-mins')?.textContent,
        `${seconds} 秒的今日列标签`,
      ).toBe(expectedLabel);
      for (const entry of mounted.splice(0)) {
        await act(async () => {
          entry.root.unmount();
        });
        entry.host.remove();
      }
    }
  });

  it('todayReadMinutes（书架用）是 kotlin.math.round 语义：0→0、29→0、30→1、300→5', () => {
    expect(todayReadMinutes(0)).toBe(0);
    expect(todayReadMinutes(29)).toBe(0);
    expect(todayReadMinutes(30)).toBe(1);
    expect(todayReadMinutes(299)).toBe(5);
    expect(todayReadMinutes(300)).toBe(5);
    expect(todayReadMinutes(330)).toBe(6);
    // 关键回归：0 绝不能被夹成 1
    expect(todayReadMinutes(0)).not.toBe(1);
    expect(todayReadMinutes(59)).toBe(1);
  });
});
