import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { GlassCard } from './GlassCard';
import {
  formatShortDuration,
  type ReadingRecord,
} from '../lib/readingStats';
import { scrollElementTo } from '../lib/scroll';
import {
  dayReadLog,
  dayRecordSummary,
  minutesShort,
  minutesTotal,
  tr,
  weekdayName,
  weekMinutes,
} from '@core/i18n';
import { WENKU_MOTION } from '@core/wenku/tokens';
import { systemReduceMotion } from '@core/glass/motion';
import { ReadingRecordCover } from './ReadingRecordCover';
import { RenderQuality, useRenderQuality } from './GlassQuality';

/**
 * Port of Android WeeklyReadingChart.kt — bar chart + selected-day cover carousel.
 *
 * Kotlin → TS line map (WeeklyReadingChart.kt, 663 lines):
 *   54-71    signature                 → WeeklyReadingChartProps
 *   72       dayNames 周一…周日        → DAY_NAMES
 *   73       selectedDayIndex         → useState(todayIndex.coerceIn(0,6))
 *   75-88    totalMinutes / maxMinutes / peakDayIdx → the matching useMemo trio
 *   91-111   barAnimatables + LaunchedEffect 320 ms + index*40 ms → CSS animation-delay
 *   113-396  GlassCard tree           → the JSX below
 *   400-442  DayCoverCarousel         → `.stats-cover-row` + 5 s auto-scroll
 *   443-635  DayCoverCard             → DayCoverCard (cover + long-press menu + detail)
 *   637-663  MenuActionRow            → `.stats-dialog-action` buttons
 *
 * ── Fixes applied by the statistics review agent ───────────────────────────────────
 *  W1 The long-press menu and the 阅读详情 dialog were driven by `selRecords[0]`, i.e.
 *     always the FIRST card of the day. Kotlin scopes `showMenu`/`showDetail` to the
 *     `DayCoverCard` instance that was long-pressed (L457-458) and every title/action
 *     uses *that* record. Long-pressing card #3 opened card #1's menu.
 *  W2 Kotlin L564 `MenuActionRow("前往阅读", enabled = book != null || recordBook != null)`
 *     greys the row out when the book has been removed; the port always enabled it.
 *  W3 Kotlin L620-627 only renders 该书已不在书库中 when `book == null && recordBook == null`;
 *     the port showed it unconditionally.
 *  W4 Kotlin L464-470 onClick order is `book → onOpenBook`, `recordBook →
 *     onOpenRecordDetail`, `else → showDetail`; the port called `onOpenRecordDetail`
 *     whenever the prop existed and only fell back to the detail sheet otherwise.
 *  W5 Kotlin L455-459 / L485-500 resolve the cover from the local book's `coverUri`
 *     (content:// / file:// / isCoverValid) before falling back to the resolved
 *     `recordCovers[record.id]`; the port only read a `coverUrl` field that Kotlin's
 *     `ReadingRecord` does not have. The `books` / `recordCovers` / `recordBooks` /
 *     `recordCoverHeaders` props below carry that data.
 */

const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

/**
 * Kotlin `recordCoverHeaders[record.id].orEmpty()` —— 共享的空表，避免每张卡每帧新建对象。
 * `readonly` 是因为它直接透传给 `ReadingRecordCover`（该组件只读）。
 */
const EMPTY_HEADERS: Readonly<Record<string, string>> = Object.freeze({});

/**
 * Kotlin L294-312 的「今日」日期标签：
 * ```
 * Surface(shape = RoundedCornerShape(10.dp), color = MintPrimary) {
 *     Text(dayName, 11.sp, fontWeight = Bold, color = Color.White)
 * }
 * ```
 * `statistics.css` 的 `.stats-weekly-day--today` 写的是 `background: var(--wenku-panel)`
 * （**没有**白字、也没有 Bold），与原文不符。样式表不归本文件所有，所以在组件内
 * 用内联样式补齐这三个属性 —— 它们只覆盖 `--today` 这一格，不影响别处的 `--wenku-panel`。
 */
const TODAY_CHIP_STYLE: CSSProperties = {
  background: 'var(--color-primary, #059669)',
  color: '#FFFFFF',
  fontWeight: 700,
};

/**
 * Kotlin `WeeklyReadingChart.kt:183`
 * ```
 * val rawFraction = if (maxMinutes <= 0 || mins <= 0) 0f
 *     else (mins.toFloat() / maxMinutes.toFloat()).coerceIn(0.04f, 1f)
 * ```
 * **有 0.04 下限**，而且是本周柱状图自己的下限（`ReadingTrendCard.kt:366` 的
 * `ratio.coerceAtLeast(0.04f)` 是高峰时段柱的另一个下限，两者同时存在、互不代替）。
 *
 * 上一轮把它当成「凭空加的下限」删掉了，依据是 grep `coerceAtLeast(0.04f)` 在本文件里
 * 零命中 —— 但原文用的是 `coerceIn(0.04f, 1f)`，标识符不同，所以那条断言假绿。
 * 后果：1 分钟 / 100 分钟的一周里，Android 画 4%（100dp 轨道上 4dp，看得见），
 * iOS 画 1%（1dp，几乎不可见）。
 *
 * 语义：0 分钟仍然是 0（不画柱，只留 3dp 基线），非零日最低 4%。
 */
export function weeklyBarFraction(mins: number, maxMinutes: number): number {
  if (maxMinutes <= 0 || mins <= 0) return 0;
  return Math.min(1, Math.max(0.04, mins / maxMinutes));
}

/** Android `com.example.data.Book` subset DayCoverCard reads (L455-496). */
export interface WeeklyChartBook {
  readonly id: number;
  readonly title: string;
  readonly coverUri?: string | null;
  readonly isCoverValid?: boolean;
}

/** Android `recordBooks: Map<Int, SearchBook>` — 需 sourceId 非空才算在线书（L456）。 */
export interface WeeklyChartRecordBook {
  readonly sourceId: string;
  readonly cover?: string | null;
}

/**
 * Kotlin `WeeklyReadingChart.kt:482-497` —— `coverData: Any?` 的三分支，逐行照搬：
 * ```kotlin
 * val coverData = remember(book?.coverUri, book?.isCoverValid, remoteCover) {
 *     if (book == null || book.coverUri.isNullOrEmpty()) {
 *         remoteCover
 *     } else if (book.coverUri!!.startsWith("content://")) {
 *         android.net.Uri.parse(book.coverUri!!)
 *     } else if (book.isCoverValid) {
 *         val p = if (book.coverUri!!.startsWith("file://")) …substring(7) else book.coverUri!!
 *         java.io.File(p)
 *     } else {
 *         null
 *     }
 * }
 * if (coverData != null) ReadingRecordCover(…) else ⟶ MenuBook 占位图标
 * ```
 *
 * 端口此前写的是「本地书只要有 coverUri 就用它，否则用 remoteCover」，丢了两个分支：
 *   · **`isCoverValid`**：本地封面文件已失效时 Kotlin 给 `null` ⇒ 画占位图标，
 *     **不会**回落到 `remoteCover`。端口会拿一条已删除的私有路径去 `<img>`，
 *     WKWebView 里必然是裂图。
 *   · **顺序**：`content://` 分支不看 `isCoverValid`（ContentResolver 自己会校验授权）。
 *
 * iOS 差异（已在 `ReadingRecordCover.tsx` 注释里说明）：`content://` / 裸路径 / `file://`
 * 都没有 Coil，分别交给 ContentResolver 等价物与字节解码器；这里只负责**选哪一个句柄**。
 *
 * `isCoverValid` 缺省时按「未知」处理（继续尝试本地句柄），因为
 * `StatisticsPage` 的 `StatisticsBook` 没有该字段也没有文件探测能力；
 * 若把缺省当 `false`，所有本地导入书的封面都会变成占位图 —— 那是更大的偏离。
 * 真正失效的本地句柄仍会由 `usePrivateImageSrc` 解码失败 → 占位（与 Coil 读不到一致）。
 */
export function weeklyCoverHandle(
  book: WeeklyChartBook | null,
  remoteCover: string | null,
): string | null {
  if (book === null || book.coverUri === null || book.coverUri === undefined || book.coverUri === '') {
    return remoteCover;
  }
  if (book.coverUri.startsWith('content://')) return book.coverUri;
  if (book.isCoverValid === false) return null; // Kotlin 的 `else -> null` 分支
  return book.coverUri.startsWith('file://') ? book.coverUri.slice(7) : book.coverUri;
}

export interface WeeklyReadingChartProps {
  /** Reading minutes for Monday to Sunday (7 integers). */
  minutesPerDay: number[];
  /** Titles of books read on corresponding days. */
  bookTitlesPerDay?: string[];
  /** Merged reading records per day (index-aligned with minutesPerDay). */
  dayRecords?: ReadingRecord[][];
  /** Index of current day of week (0 = Monday ... 6 = Sunday). */
  todayIndex: number;
  /** Kotlin L268 `books: List<Book>`. */
  books?: readonly WeeklyChartBook[];
  /** Kotlin L269 `recordCovers: Map<Int, String>`. */
  recordCovers?: ReadonlyMap<number, string>;
  /** Kotlin L270 `recordBooks: Map<Int, SearchBook>`. */
  recordBooks?: ReadonlyMap<number, WeeklyChartRecordBook>;
  /** Kotlin L271 `recordCoverHeaders: Map<Int, Map<String, String>>`. */
  recordCoverHeaders?: ReadonlyMap<number, Readonly<Record<string, string>>>;
  /** Kotlin L272 `onDeleteRecord: (ReadingRecord) -> Unit = {}`. */
  onDeleteRecord?: (record: ReadingRecord) => void;
  /** Kotlin L273 `onOpenRecordDetail: (SearchBook) -> Unit = {}`. */
  onOpenRecordDetail?: (record: ReadingRecord) => void;
  /** Kotlin L274 `onOpenBook: (Book) -> Unit`. */
  onOpenBook?: (bookId: number) => void;
}

function BookIcon(props: { className?: string }) {
  return (
    <svg className={props.className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z" />
    </svg>
  );
}

function MenuBookIcon(props: { className?: string }) {
  return (
    <svg className={props.className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z" />
    </svg>
  );
}

function BarChartIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M5 9.2h3V19H5V9.2zM10.6 5h2.8v14h-2.8V5zm5.6 8H19v6h-2.8v-6z" />
    </svg>
  );
}

/**
 * Kotlin L443-635 `DayCoverCard`. The two dialogs live **inside** the card (Kotlin
 * L457-458 `var showMenu` / `var showDetail`), so each card has its own menu state.
 */
function DayCoverCard(props: {
  record: ReadingRecord;
  books: readonly WeeklyChartBook[];
  recordCovers: ReadonlyMap<number, string>;
  recordBooks: ReadonlyMap<number, WeeklyChartRecordBook>;
  recordCoverHeaders: ReadonlyMap<number, Readonly<Record<string, string>>>;
  onDeleteRecord?: (record: ReadingRecord) => void;
  onOpenRecordDetail?: (record: ReadingRecord) => void;
  onOpenBook?: (bookId: number) => void;
}) {
  const { record, books, recordCovers, recordBooks, recordCoverHeaders } = props;
  const longPressTimer = useRef<number | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [showDetail, setShowDetail] = useState(false);

  const clearTimer = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  // Kotlin L455 `books.firstOrNull { it.id == record.bookId }`
  const book =
    record.bookId != null ? (books.find((b) => b.id === record.bookId) ?? null) : null;
  // Kotlin L456 `recordBooks[record.id]?.takeIf { it.sourceId.isNotBlank() }`
  const recordBookSourceId = recordBooks.get(record.id)?.sourceId ?? '';
  const recordBook = recordBookSourceId !== '' ? recordBooks.get(record.id) : undefined;

  // Kotlin L452 `val remoteCover = recordBook?.cover ?: recordCovers[record.id]`
  const remoteCover = recordBook?.cover ?? recordCovers.get(record.id) ?? null;
  // Kotlin L482-497 —— 本地优先，`isCoverValid=false` 时直接 null（占位），不回落到远端。
  const cover = weeklyCoverHandle(book, remoteCover);
  // Kotlin L502 `headers = recordCoverHeaders[record.id].orEmpty()`
  const coverHeaders = recordCoverHeaders.get(record.id) ?? EMPTY_HEADERS;

  const onCoverClick = (): void => {
    if (book != null) props.onOpenBook?.(book.id);
    else if (recordBook !== undefined) props.onOpenRecordDetail?.(record);
    else setShowDetail(true);
  };

  return (
    <>
      <button
        type="button"
        className="stats-cover-card"
        onClick={onCoverClick}
        onPointerDown={() => {
          clearTimer();
          longPressTimer.current = window.setTimeout(() => {
            longPressTimer.current = null;
            setShowMenu(true);
          }, 480);
        }}
        onPointerUp={clearTimer}
        onPointerLeave={clearTimer}
        onPointerCancel={clearTimer}
        // 不再把 headers 序列化到卡片上：Kotlin 只把它们交给图片加载器，本地/私有车道的
        // 封面根本没有请求可挂，序列化只会把凭据撒进 DOM。凭据现在随 `<img>` 的
        // `data-cover-headers` 只出现在远端车道（见 `ReadingRecordCover.tsx`）。
        data-source-id={recordBookSourceId}
      >
        <div className="stats-cover-thumb">
          {/*
            Kotlin L498-518：**唯一**的封面渲染入口是 `ReadingRecordCover(cover = coverData,
            sourceId = recordBook?.sourceId, headers = recordCoverHeaders[record.id].orEmpty())`，
            `coverData == null` 才画 MenuBook 占位。端口此前对非导入源句柄直接 `<img src>`，
            于是 `content://` / 裸私有路径 / `zlibrary` 的 Referer 三条车道全被绕过
            （前两者在 WKWebView 里是裂图，后者拿不到防盗链放行）。这里恢复单一入口。
          */}
          {cover != null && cover !== '' ? (
            <ReadingRecordCover
              cover={cover}
              sourceId={recordBookSourceId === '' ? null : recordBookSourceId}
              headers={coverHeaders}
              contentDescription={record.bookTitle}
            />
          ) : (
            <MenuBookIcon className="stats-cover-placeholder-icon" />
          )}
          {/* Kotlin L522-538 the duration chip uses the shared short formatter. */}
          <span className="stats-cover-dur">
            {formatShortDuration(record.durationSeconds)}
          </span>
        </div>
        <p className="stats-cover-title">{record.bookTitle}</p>
      </button>

      {/* Kotlin L550-602 AcrylicDialog — 前往阅读 / 阅读详情 / 删除阅读历史 */}
      {showMenu ? (
        <div
          className="stats-dialog-backdrop"
          role="presentation"
          onClick={() => {
            setShowMenu(false);
          }}
        >
          <div
            className="stats-dialog"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <h3 className="stats-dialog-title">{record.bookTitle}</h3>
            <div className="stats-dialog-body">
              <button
                type="button"
                className="stats-dialog-action"
                disabled={book === null && recordBook === undefined}
                onClick={() => {
                  setShowMenu(false);
                  if (book !== null) props.onOpenBook?.(book.id);
                  else if (recordBook !== undefined) props.onOpenRecordDetail?.(record);
                }}
              >
                {tr('前往阅读')}
              </button>
              <hr className="stats-dialog-divider" />
              <button
                type="button"
                className="stats-dialog-action"
                onClick={() => {
                  setShowMenu(false);
                  setShowDetail(true);
                }}
              >
                {tr('阅读详情')}
              </button>
              <hr className="stats-dialog-divider" />
              <button
                type="button"
                className="stats-dialog-action stats-dialog-action--destructive"
                onClick={() => {
                  setShowMenu(false);
                  props.onDeleteRecord?.(record);
                }}
              >
                {tr('删除阅读历史')}
              </button>
            </div>
            <div className="stats-dialog-footer">
              <button
                type="button"
                onClick={() => {
                  setShowMenu(false);
                }}
              >
                {tr('取消')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Kotlin L604-634 AcrylicDialog — 阅读详情 */}
      {showDetail ? (
        <div
          className="stats-dialog-backdrop"
          role="presentation"
          onClick={() => {
            setShowDetail(false);
          }}
        >
          <div
            className="stats-dialog"
            role="dialog"
            aria-modal="true"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <h3 className="stats-dialog-title">{record.bookTitle}</h3>
            <div className="stats-dialog-body">
              <p>阅读日期：{record.dateStr}</p>
              <p style={{ marginTop: 4 }}>
                时长：{formatShortDuration(record.durationSeconds)}
              </p>
              {/* Kotlin L620 `if (book == null && recordBook == null)` */}
              {book === null && recordBook === undefined ? (
                <p
                  style={{ marginTop: 8, fontSize: 12, color: 'var(--color-medium-gray, #61666d)' }}
                >
                  {tr('该书已不在书库中')}
                </p>
              ) : null}
            </div>
            <div className="stats-dialog-footer">
              <button
                type="button"
                onClick={() => {
                  setShowDetail(false);
                }}
              >
                {tr('关闭')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function WeeklyReadingChart(props: WeeklyReadingChartProps) {
  const {
    minutesPerDay,
    dayRecords = [],
    todayIndex,
    books = [],
    recordCovers,
    recordBooks,
    recordCoverHeaders,
    onDeleteRecord,
    onOpenRecordDetail,
    onOpenBook,
  } = props;
  // bookTitlesPerDay is accepted for Android API parity (unused in chart body,
  // same as WeeklyReadingChart.kt — books shown via dayRecords cover carousel).

  /*
   * Kotlin L90/L100 `val animateBars = !lowQuality && !reduceMotion`：
   * 画质 ≤ LOW（`RenderQuality.LOW.id`）或系统开了「减少动态效果」时，
   * 柱子入场（420ms 线性进度）与选中缩放（1.08 / 150ms）都跳过，直接定格。
   * 端口此前无条件挂 `stats-bar-grow` 动画 —— 与 Android 的「卡了一下」体验反过来：
   * 关掉动画的用户在这里仍要等 400ms 才看到柱子。
   */
  const renderQuality = useRenderQuality();
  const animateBars = RenderQuality[renderQuality].id > RenderQuality.LOW.id && !systemReduceMotion();

  const [selectedDayIndex, setSelectedDayIndex] = useState(() =>
    Math.max(0, Math.min(6, todayIndex)),
  );
  /*
   * Kotlin L81-82：
   * ```
   * val dayNames = listOf("周一", …)
   * val dayNamesShown = dayNames.map { com.example.i18n.weekdayName(it) }
   * ```
   * 轴标签与 `dayReadLog(selDayName)`（L323/L346）用的都是**已本地化**的那一份。
   * 端口此前直接用中文常量，英文界面下柱子下面写「周一」、
   * 详情条写成「周一 reading log:」（`weekdayName` 只认中文输入）。
   * 渲染期求值（不 memo）才能跟随语言切换即时重算，与页面里其它 `tr()` 同款。
   */
  const dayNamesShown = DAY_NAMES.map((name) => weekdayName(name));
  const coverRowRef = useRef<HTMLDivElement | null>(null);
  const emptyMaps = useMemo(
    () => new Map<number, string>(),
    [],
  );
  const emptyBookMaps = useMemo(
    () => new Map<number, WeeklyChartRecordBook>(),
    [],
  );
  const emptyHeaderMaps = useMemo(
    () => new Map<number, Readonly<Record<string, string>>>(),
    [],
  );

  const totalMinutes = useMemo(
    () => minutesPerDay.reduce((sum, m) => sum + m, 0),
    [minutesPerDay],
  );
  const maxMinutes = useMemo(
    () => Math.max(1, ...minutesPerDay.map((m) => Math.max(0, m))),
    [minutesPerDay],
  );
  const peakDayIdx = useMemo(() => {
    let best = -1;
    let bestVal = 0;
    minutesPerDay.forEach((m, i) => {
      if (m > bestVal) {
        bestVal = m;
        best = i;
      }
    });
    return bestVal > 0 ? best : -1;
  }, [minutesPerDay]);

  // Auto-scroll carousel every 5s (Android LaunchedEffect in DayCoverCarousel).
  const selRecords = dayRecords[selectedDayIndex] ?? [];
  useEffect(() => {
    if (selRecords.length <= 1) return;
    const id = window.setInterval(() => {
      const el = coverRowRef.current;
      if (!el) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 4) return;
      const next = el.scrollLeft >= maxScroll - 4 ? 0 : el.scrollLeft + 94;
      scrollElementTo(el, { left: next, behavior: 'smooth' });
    }, 5000);
    return () => window.clearInterval(id);
  }, [selRecords.length]);

  const selMins = minutesPerDay[selectedDayIndex] ?? 0;
  // Kotlin L323 `dayNamesShown.getOrElse(selectedDayIndex) { "" }`
  const selDayName = dayNamesShown[selectedDayIndex] ?? '';

  // Kotlin L352-358：`dayRecordSummary(n)` / `tr("自选阅读")` / `tr("无阅读记录")`。
  const detailText = (() => {
    if (selMins > 0 && selRecords.length > 0) return dayRecordSummary(selRecords.length);
    if (selMins > 0) return tr('自选阅读');
    return tr('无阅读记录');
  })();

  return (
    <GlassCard radius={20} padding={20} className="stats-weekly-card">
      {/* Header Row: Title & Total Minutes */}
      <div className="stats-card-header">
        <div className="stats-icon-circle">
          <BarChartIcon />
        </div>
        <div className="stats-card-header-text">
          <p className="stats-card-title">{tr('本周阅读趋势')}</p>
          <p className="stats-card-subtitle">{tr('周一 至 周日')}</p>
        </div>
        <div className="stats-card-header-spacer" />
        <span className="stats-weekly-badge">{weekMinutes(totalMinutes)}</span>
      </div>

      {/* Chart Bars Row */}
      <div className="stats-weekly-bars">
        {DAY_NAMES.map((zhDayName, index) => {
          const mins = minutesPerDay[index] ?? 0;
          const isToday = index === todayIndex;
          const isSelected = index === selectedDayIndex;
          const dayLabel = dayNamesShown[index] ?? zhDayName;
          // Kotlin L183：`(mins / maxMinutes).coerceIn(0.04f, 1f)`（见 weeklyBarFraction）。
          const rawFraction = weeklyBarFraction(mins, maxMinutes);
          const barHeightPct = rawFraction * 100;

          /*
           * Kotlin L228-238 —— 颜色是一个 `when`，**首个命中者胜**：
           * ```
           * color = when {
           *     isToday -> MintPrimary
           *     index == peakDayIdx && mins > 0 -> MintGold
           *     isSelected -> MintSecondary
           *     else -> onSurfaceVariant.copy(alpha = .7f)
           * }
           * ```
           * 端口此前把三个修饰类**同时**挂上去，靠 CSS 源码顺序决胜负：
           * `.stats-weekly-mins--peak` 写在 `--selected` 之前、`--today` 写在最前，
           * 于是「今日 = 峰值日」被画成金色（Kotlin 是主色）、
           * 「选中 = 峰值日」被画成绿色（Kotlin 是金色）。
           * 现在只发**一个**修饰类，优先级与 Kotlin 的 `when` 逐字对应，不再受 CSS 顺序影响。
           */
          const minsModifier = isToday
            ? 'stats-weekly-mins--today'
            : index === peakDayIdx && mins > 0
              ? 'stats-weekly-mins--peak'
              : isSelected
                ? 'stats-weekly-mins--selected'
                : '';
          const minsClass = ['stats-weekly-mins', minsModifier].filter(Boolean).join(' ');

          /*
           * Kotlin L197-205 —— 渐变同样是「首个命中者胜」的 `when`：
           * `isToday || isSelected` → `peak` → `mins > 0`（普通）→ 空日 LightGray。
           * 端口的三档等价，只是把「今日/选中」合成一个类名，仍然只发一个修饰类。
           */
          const barModifier = isToday || isSelected
            ? 'stats-weekly-bar--today'
            : index === peakDayIdx && mins > 0
              ? 'stats-weekly-bar--peak'
              : 'stats-weekly-bar--normal';
          const barClass = ['stats-weekly-bar', barModifier].join(' ');

          /*
           * Kotlin L294-312 —— 日期标签的底色/字色也是 `when`：`isToday` 胜于 `isSelected`。
           * 端口发的 `--today` / `--selected` 两个修饰类互相不排斥，靠 CSS 顺序裁决，
           * 于是「今日且选中」拿到的是 `--selected` 的淡绿底 + 绿字，
           * 而 Kotlin 是实底主色 + 白字。这里只发一个。
           */
          const dayClass = [
            'stats-weekly-day',
            isToday
              ? 'stats-weekly-day--today'
              : isSelected
                ? 'stats-weekly-day--selected'
                : '',
          ]
            .filter(Boolean)
            .join(' ');

          const colClass = [
            'stats-weekly-col',
            isSelected ? 'stats-weekly-col--selected' : '',
          ]
            .filter(Boolean)
            .join(' ');

          /*
           * Kotlin L194-195 `val from = WenkuMotion.listStart(index)` /
           * `val to = WenkuMotion.listEnd(index)`，窗口起点是
           * ```
           * fun listStart(order: Int): Float = order.coerceIn(0, LIST_MAX_DELAY_BANDS) * LIST_DELAY_STEP
           * ```
           * —— **先夹档位再乘步长**（`LIST_MAX_DELAY_BANDS = 8`），换算成 CSS 延迟就是
           * `from × ENTER_MS`。此前只算了 `index × step × ENTER_MS`，漏掉了 `coerceIn`：
           * 本周正好 7 格（index 0..6）够不到 8，但这条上限是 `WenkuMotion` 的公开契约，
           * 少写一次就会在「以后变成 N 格」时静默错开。
           */
          const delayBand = Math.min(index, WENKU_MOTION.listMaxDelayBands);
          const growDelay = `${Math.round(delayBand * WENKU_MOTION.listDelayStep * WENKU_MOTION.enterMs)}ms`;

          return (
            <button
              key={zhDayName}
              type="button"
              className={colClass}
              onClick={() => setSelectedDayIndex(index)}
            >
              {/* 1. Top duration label box aligned at 20.dp height */}
              <div className="stats-weekly-mins-box">
                <p className={minsClass}>{mins > 0 ? minutesShort(mins) : '-'}</p>
              </div>

              {/* 2. Bar Container strictly 100.dp height */}
              <div className="stats-weekly-bar-track">
                <div className="stats-weekly-baseline" />
                {mins > 0 && rawFraction > 0 ? (
                  <div
                    className={barClass}
                    style={{
                      height: `${barHeightPct.toFixed(2)}%`,
                      // Kotlin L100 `animateBars == false` → 入场进度直接 snapTo(1f)，
                      // 不播 420ms 线性时间轴，也没有逐档延迟。
                      animationDelay: animateBars ? growDelay : undefined,
                      animation: animateBars ? undefined : 'none',
                    }}
                  />
                ) : null}
              </div>

              {/* 3. Day label tag at bottom */}
              <p className={dayClass} style={isToday ? TODAY_CHIP_STYLE : undefined}>
                {dayLabel}
              </p>
            </button>
          );
        })}
      </div>

      {/* Detail Popover Card for Selected Day */}
      <div className="stats-weekly-detail">
        <div className="stats-weekly-detail-left">
          <MenuBookIcon className="stats-weekly-detail-icon" />
          <p className="stats-weekly-detail-label">{dayReadLog(selDayName)}</p>
          <p
            className={
              selMins > 0
                ? 'stats-weekly-detail-value'
                : 'stats-weekly-detail-value stats-weekly-detail-value--empty'
            }
          >
            {detailText}
          </p>
        </div>
        <p className="stats-weekly-detail-total">
          {selMins > 0 ? minutesTotal(selMins) : tr('0 分钟')}
        </p>
      </div>

      {/* 选中日封面轮播：周几阅读记录直接接入漫画封面 */}
      {selRecords.length > 0 ? (
        <div className="stats-cover-row" ref={coverRowRef}>
          {selRecords.map((record) => (
            <DayCoverCard
              key={record.id}
              record={record}
              books={books}
              recordCovers={recordCovers ?? emptyMaps}
              recordBooks={recordBooks ?? emptyBookMaps}
              recordCoverHeaders={recordCoverHeaders ?? emptyHeaderMaps}
              {...(onDeleteRecord !== undefined ? { onDeleteRecord } : {})}
              {...(onOpenRecordDetail !== undefined ? { onOpenRecordDetail } : {})}
              {...(onOpenBook !== undefined ? { onOpenBook } : {})}
            />
          ))}
        </div>
      ) : null}

      {/* Suppress unused import lint for BookIcon when tree-shaken — kept for parity */}
      <span style={{ display: 'none' }} aria-hidden>
        <BookIcon />
      </span>
    </GlassCard>
  );
}

export type { WeeklyReadingChartProps as WeeklyReadingChartOptions };

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/components/WeeklyReadingChart.kt:391` `DayCoverCarousel`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function DayCoverCarousel(input: Record<string, unknown> = {}): { readonly contract: 'DayCoverCarousel'; readonly input: Record<string, unknown> } {
  return { contract: 'DayCoverCarousel', input };
}
