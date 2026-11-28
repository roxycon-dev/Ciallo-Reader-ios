/**
 * weeklyChartGeometry.test.tsx —— 本周阅读趋势卡（`ui/components/WeeklyReadingChart.kt`）的
 * **柱体几何 / 轴标签 / 星期顺序 / 最大值缩放**，逐条对着 Kotlin 原文断言。
 *
 * 权威源全部经 `tests/helpers/androidReference()` 读取（快照优先，回退 sibling checkout）：
 *   · `app/src/main/java/com/example/ui/components/WeeklyReadingChart.kt`
 *   · `app/src/main/java/com/example/ui/StatisticsScreen.kt`（`minutesList` 的产生端）
 *   · `app/src/main/java/com/example/ui/components/ReadingStats.kt`（`weekDatesOf`）
 *
 * 覆盖的四件事（任务书点名的四项）：
 *   ① **柱体几何** — 轨道 22×100、标签盒 20、间距 4/8、0 分钟只画 3dp 基线；
 *   ② **轴标签** — `dayNamesShown = dayNames.map { weekdayName(it) }`，中英两套；
 *   ③ **星期顺序** — 固定 周一…周日（`listOf("周一"…"周日")`），与 `weekDatesOf` 的周一起始对齐，
 *      今日列下标 `(DAY_OF_WEEK + 5) % 7` = JS `(getDay() + 6) % 7`；
 *   ④ **最大值缩放** — `mins / maxMinutes` 夹在 `[0.04, 1]`，且 `maxMinutes` 至少 1。
 *
 * 断言分两层：Kotlin 原文（钉住口径）+ 移植版行为（渲染真实 DOM）。两层都必须过，
 * 否则「按 Kotlin 写的测试」会变成自说自话。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { AppLanguage, setAppLanguage } from '@core/i18n';
import { WENKU_MOTION } from '@core/wenku/tokens';
import { WeeklyReadingChart, weeklyBarFraction } from '@ui/components/WeeklyReadingChart';
import { weekDatesOf } from '@ui/lib/readingStats';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/WeeklyReadingChart.kt'),
  'utf8',
);
const SCREEN = readFileSync(
  androidReference('app/src/main/java/com/example/ui/StatisticsScreen.kt'),
  'utf8',
);
const STATS = readFileSync(
  androidReference('app/src/main/java/com/example/ui/components/ReadingStats.kt'),
  'utf8',
);
const CSS = readFileSync('src/styles/statistics.css', 'utf8');

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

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
    root.render(node);
  });
  return host;
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  setAppLanguage(AppLanguage.ZH);
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  setAppLanguage(AppLanguage.ZH);
});

/** 7 根柱子的列按钮（`.stats-weekly-col`）。 */
function columns(host: HTMLElement): HTMLButtonElement[] {
  return Array.from(host.querySelectorAll<HTMLButtonElement>('.stats-weekly-col'));
}

/** 某一列柱子的内联高度百分比 → number（`null` = 没画柱子）。 */
function barHeightPct(column: HTMLElement): number | null {
  const bar = column.querySelector<HTMLElement>('.stats-weekly-bar');
  if (bar === null) return null;
  const raw = bar.style.height;
  if (!/^\d+(\.\d+)?%$/.test(raw)) return null;
  return Number.parseFloat(raw);
}

/* ══════════════════════════════════════════════════════════════════════════
   ① 柱体几何
   ══════════════════════════════════════════════════════════════════════════ */

describe('柱体几何：22×100 轨道 / 20dp 标签盒 / 4 与 8 间距 / 3dp 基线', () => {
  it('Kotlin 原文（L219-291）', () => {
    // 标签盒 `Box(Modifier.fillMaxWidth().height(20.dp), contentAlignment = BottomCenter)`
    expect(KT).toContain('.height(20.dp)');
    // 柱容器 `Box(Modifier.width(22.dp).height(100.dp), contentAlignment = BottomCenter)`
    expect(KT).toContain('.width(22.dp)');
    expect(KT).toContain('.height(100.dp)');
    // 标签盒 → 柱 → 日期标签 的两个 Spacer
    expect(KT).toContain('Spacer(modifier = Modifier.height(4.dp))');
    expect(KT).toContain('Spacer(modifier = Modifier.height(8.dp))');
    // 0 分钟日只画 3dp 基线（r2，LightGray@.4）
    expect(KT).toContain('.height(3.dp)');
    expect(KT).toContain('RoundedCornerShape(2.dp)');
    expect(KT).toContain('Color.LightGray.copy(alpha = 0.4f)');
    // 外层 Row 的垂直内边距
    expect(KT).toContain('.padding(vertical = 4.dp)');
  });

  it('移植版样式表用同一组数字', () => {
    expect(CSS).toContain('padding: 4px 0;');
    expect(CSS).toContain('width: 22px');
    expect(CSS).toContain('height: 100px');
    expect(CSS).toContain('height: 3px');
    expect(CSS).toContain('height: 20px');
  });

  it('渲染出 7 根柱子，每根都有基线；0 分钟日不画柱子', async () => {
    const host = await mount(
      <WeeklyReadingChart minutesPerDay={[0, 0, 0, 0, 0, 0, 0]} todayIndex={0} />,
    );
    const cols = columns(host);
    expect(cols).toHaveLength(7);
    for (const col of cols) {
      expect(col.querySelector('.stats-weekly-baseline'), '每天都有 3dp 基线').not.toBeNull();
      expect(col.querySelector('.stats-weekly-bar'), '0 分钟日不画柱子').toBeNull();
      expect(col.querySelector('.stats-weekly-mins')?.textContent, '0 分钟显示 -').toBe('-');
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   ② 轴标签
   ══════════════════════════════════════════════════════════════════════════ */

describe('轴标签：dayNamesShown = dayNames.map { weekdayName(it) }（L81-82）', () => {
  it('Kotlin 原文把轴标签与详情条都建立在已本地化的表上', () => {
    expect(KT).toContain(
      'val dayNames = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")',
    );
    expect(KT).toContain('val dayNamesShown = dayNames.map { com.example.i18n.weekdayName(it) }');
    // 轴标签消费点
    expect(KT).toContain('dayNamesShown.forEachIndexed { index, dayName ->');
    // 详情条消费点（不是同一个中文常量）
    expect(KT).toContain('val selDayName = dayNamesShown.getOrElse(selectedDayIndex) { "" }');
    expect(KT).toContain('com.example.i18n.dayReadLog(selDayName)');
  });

  it('中文界面：周一…周日 按序渲染', async () => {
    setAppLanguage(AppLanguage.ZH);
    const host = await mount(<WeeklyReadingChart minutesPerDay={[1, 2, 3, 4, 5, 6, 7]} todayIndex={2} />);
    const labels = columns(host).map((col) => col.querySelector('.stats-weekly-day')?.textContent);
    expect(labels).toEqual(['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  });

  it('英文界面：Mon…Sun，且详情条的「阅读记录」前缀也跟着换', async () => {
    setAppLanguage(AppLanguage.EN);
    const host = await mount(<WeeklyReadingChart minutesPerDay={[1, 2, 3, 4, 5, 6, 7]} todayIndex={2} />);
    const labels = columns(host).map((col) => col.querySelector('.stats-weekly-day')?.textContent);
    expect(labels).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    // `dayReadLog(day)`：中文「周一阅读记录：」，英文「Mon reading log:」
    expect(host.querySelector('.stats-weekly-detail-label')?.textContent).toBe('Wed reading log:');
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   ③ 星期顺序
   ══════════════════════════════════════════════════════════════════════════ */

describe('星期顺序：周一…周日（固定 7 格，不随今日旋转）', () => {
  it('Kotlin 轴标签顺序是字面量，不读 Calendar', () => {
    // `listOf("周一"…"周日")` 已在上一条钉住；这里钉「没有任何排序/轮转」。
    const row = KT.slice(
      KT.indexOf('dayNamesShown.forEachIndexed { index, dayName ->'),
      KT.indexOf('// 3. Day label tag at bottom'),
    );
    expect(row).not.toContain('sortedBy');
    expect(row).not.toContain('rotate');
  });

  it('周区间同样周一起始（ReadingStats.kt `weekDatesOf`）', () => {
    expect(STATS).toContain('val diffToMonday = if (dow == Calendar.SUNDAY) -6 else Calendar.MONDAY - dow');
    // 7 天连续、首元素是周一
    for (const offset of [-3, 0, 4]) {
      const anchor = new Date(2026, 1, 10 + offset); // 2026-02-10 是周二
      const week = weekDatesOf(anchor);
      expect(week).toHaveLength(7);
      expect(week[0]?.getDay(), '第 0 格必须是周一').toBe(1);
      expect(week[6]?.getDay(), '第 6 格必须是周日').toBe(0);
    }
  });

  it('今日列下标：Kotlin `(DAY_OF_WEEK + 5) % 7` == JS `(getDay() + 6) % 7`（7/7 逐日相等）', () => {
    expect(SCREEN).toContain('(todayCal.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7');
    expect(KT).toContain('(cal.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7');
    for (let jsDay = 0; jsDay <= 6; jsDay += 1) {
      // JS: SUNDAY=0…SATURDAY=6；Java: SUNDAY=1…SATURDAY=7
      const javaDayOfWeek = jsDay + 1;
      expect((jsDay + 6) % 7).toBe((javaDayOfWeek + 5) % 7);
    }
  });

  it('今日 / 选中 的修饰类互斥（Kotlin 是 `when`，不是叠加）', async () => {
    const host = await mount(<WeeklyReadingChart minutesPerDay={[1, 2, 3, 4, 5, 6, 7]} todayIndex={2} />);
    const cols = columns(host);
    // 初始选中 = todayIndex，所以第 2 列既是今日也是选中
    const today = cols[2] as HTMLElement;
    expect(today.className).toContain('stats-weekly-col--selected');
    expect(today.querySelector('.stats-weekly-day--today')).not.toBeNull();
    // 「今日」不再同时拿到 --selected（那样 CSS 顺序会让它画成淡绿底 + 绿字）
    expect(today.querySelector('.stats-weekly-day--selected')).toBeNull();
    expect(today.querySelector('.stats-weekly-mins--selected')).toBeNull();
    // 其它列都没有 --today
    for (const [index, col] of cols.entries()) {
      if (index === 2) continue;
      expect(col.querySelector('.stats-weekly-day--today')).toBeNull();
      expect(col.querySelector('.stats-weekly-mins--today')).toBeNull();
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   ④ 最大值缩放
   ══════════════════════════════════════════════════════════════════════════ */

describe('最大值缩放：mins / maxMinutes，夹在 [0.04, 1]，maxMinutes 至少 1', () => {
  it('Kotlin 原文（L86 / L183）', () => {
    // `val maxMinutes = remember(minutesPerDay) { (minutesPerDay.maxOrNull() ?: 1).coerceAtLeast(1) }`
    expect(KT).toContain(
      '(minutesPerDay.maxOrNull() ?: 1).coerceAtLeast(1)',
    );
    // 非零日夹在 [0.04, 1]
    expect(KT).toContain(
      'val rawFraction = if (maxMinutes <= 0 || mins <= 0) 0f else (mins.toFloat() / maxMinutes.toFloat()).coerceIn(0.04f, 1f)',
    );
  });

  it('纯函数语义与 coerceIn 逐值相同', () => {
    // `maxMinutes <= 0 || mins <= 0` → 0f
    expect(weeklyBarFraction(0, 100)).toBe(0);
    expect(weeklyBarFraction(50, 0)).toBe(0);
    expect(weeklyBarFraction(-5, 100)).toBe(0);
    // 非零日下限 0.04（1/100 被抬到 4%，不是 1%）
    expect(weeklyBarFraction(1, 100)).toBeCloseTo(0.04, 10);
    // 上限 1（超过最大值也画满，不是溢出）
    expect(weeklyBarFraction(500, 100)).toBe(1);
    expect(weeklyBarFraction(100, 100)).toBe(1);
    // 区间内原样
    expect(weeklyBarFraction(50, 100)).toBeCloseTo(0.5, 10);
  });

  it('全 0 的一周：没有柱子，也没有「峰值日」金色（L94-98 `takeIf { … > 0 }`）', async () => {
    expect(KT).toContain('?.takeIf { minutesPerDay.getOrElse(it) { 0 } > 0 }');
    const host = await mount(<WeeklyReadingChart minutesPerDay={[0, 0, 0, 0, 0, 0, 0]} todayIndex={0} />);
    expect(host.querySelectorAll('.stats-weekly-bar')).toHaveLength(0);
    expect(host.querySelectorAll('.stats-weekly-mins--peak')).toHaveLength(0);
  });

  it('峰值日拿金色、其余拿普通色（今日/选中除外）', async () => {
    const host = await mount(
      <WeeklyReadingChart minutesPerDay={[10, 80, 20, 0, 0, 0, 0]} todayIndex={0} />,
    );
    const cols = columns(host);
    // 第 1 列 = 峰值（80），且不是今日 / 不是选中 → 金
    expect(cols[1]?.querySelector('.stats-weekly-mins--peak')).not.toBeNull();
    expect(cols[1]?.querySelector('.stats-weekly-bar--peak')).not.toBeNull();
    // 第 0 列 = 今日（也是初始选中）→ 今日色，压过普通色
    expect(cols[0]?.querySelector('.stats-weekly-mins--today')).not.toBeNull();
    expect(cols[0]?.querySelector('.stats-weekly-bar--today')).not.toBeNull();
    // 第 2 列 = 普通
    expect(cols[2]?.querySelector('.stats-weekly-bar--normal')).not.toBeNull();
    expect(cols[2]?.querySelector('.stats-weekly-mins--peak')).toBeNull();
  });

  it('渲染高度 = fraction × 100%（1/100 → 4.00%，50/100 → 50.00%，超过 → 100.00%）', async () => {
    const host = await mount(
      <WeeklyReadingChart minutesPerDay={[1, 50, 200, 0, 0, 0, 0]} todayIndex={6} />,
    );
    const cols = columns(host);
    // maxMinutes = 200 → 1/200 = 0.5% 被抬到 4%，50/200 = 25%，200/200 = 100%
    expect(barHeightPct(cols[0] as HTMLElement)).toBeCloseTo(4, 6);
    expect(barHeightPct(cols[1] as HTMLElement)).toBeCloseTo(25, 6);
    expect(barHeightPct(cols[2] as HTMLElement)).toBeCloseTo(100, 6);
    expect(barHeightPct(cols[3] as HTMLElement), '0 分钟不画柱').toBeNull();
  });

  it('最大值取自本周最大分钟数（不是固定 100，也不是总和）', async () => {
    // maxMinutes = 30 → 15/30 = 50%，10/30 ≈ 33.33%
    const host = await mount(
      <WeeklyReadingChart minutesPerDay={[15, 30, 10, 0, 0, 0, 0]} todayIndex={6} />,
    );
    const cols = columns(host);
    expect(barHeightPct(cols[0] as HTMLElement)).toBeCloseTo(50, 6);
    expect(barHeightPct(cols[1] as HTMLElement)).toBeCloseTo(100, 6);
    expect(barHeightPct(cols[2] as HTMLElement)).toBeCloseTo(33.33, 4);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   柱体入场：WenkuMotion 窗口 / animateBars 闸门
   ══════════════════════════════════════════════════════════════════════════ */

describe('柱体入场错峰与 animateBars 闸门', () => {
  it('Kotlin 用 listStart/listEnd 窗口，且 listStart 先夹档位再乘步长', () => {
    expect(KT).toContain('val from = WenkuMotion.listStart(index)');
    expect(KT).toContain('val to = WenkuMotion.listEnd(index)');
    expect(WENKU_MOTION.enterMs).toBe(420);
    expect(WENKU_MOTION.listDelayStep).toBe(0.055);
    // `fun listStart(order) = order.coerceIn(0, LIST_MAX_DELAY_BANDS) * LIST_DELAY_STEP`
    const TOKENS = readFileSync(
      androidReference('app/src/main/java/com/example/ui/wenku/WenkuTokens.kt'),
      'utf8',
    );
    expect(TOKENS).toContain('order.coerceIn(0, LIST_MAX_DELAY_BANDS) * LIST_DELAY_STEP');
    expect(TOKENS).toContain('fun listEnd(order: Int): Float = listStart(order) + LIST_WINDOW');
    // 每档 = .055 × 420 = 23.1ms
    expect(1 * WENKU_MOTION.listDelayStep * WENKU_MOTION.enterMs).toBeCloseTo(23.1, 6);
  });

  it('每档延迟 = round(min(index, 8) × 23.1)ms，逐档与 Kotlin window 相同', async () => {
    const host = await mount(
      <WeeklyReadingChart minutesPerDay={[1, 1, 1, 1, 1, 1, 1]} todayIndex={0} />,
    );
    const delays = Array.from(host.querySelectorAll<HTMLElement>('.stats-weekly-bar')).map(
      (bar) => Number.parseFloat(bar.style.animationDelay),
    );
    expect(delays).toHaveLength(7);
    // Kotlin `listStart(i) * ENTER_MS`：0, 23.1, 46.2, 69.3, 92.4, 115.5, 138.6
    for (const [index, delay] of delays.entries()) {
      const expected = Math.round(index * WENKU_MOTION.listDelayStep * WENKU_MOTION.enterMs);
      expect(delay, `第 ${index} 档延迟`).toBe(expected);
    }
    // 逐档递增（没有 320ms 前摇，也不是全 0）
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBe(23);
    expect(delays[6]).toBe(139);
  });

  it('Kotlin `animateBars = !lowQuality && !reduceMotion`：画质 ≤ LOW 或减少动态效果时跳过', () => {
    expect(KT).toContain('val lowQuality = LocalRenderQuality.current <= RenderQuality.LOW');
    expect(KT).toContain('val reduceMotion = LocalReduceMotion.current');
    expect(KT).toContain('val animateBars = !lowQuality && !reduceMotion');
  });
});
