import { useReadingStatistics } from '@ui/hooks/useReadingStatistics';
/**
 * ReaderPage.tsx — line-by-line port of Android `ui/ReaderScreen.kt` (5154 lines)
 * plus the helpers it leans on (`ReaderPagination.kt`, `ui/reader/*`).
 *
 * SOURCE MAP — Kotlin line ranges → this file
 *   ReaderScreen.kt 1-246    imports / annotations                    → SKIPPED (no imports in TS; `@OptIn` has no analogue)
 *   ReaderScreen.kt 248-298  fun ReaderScreen signature                → `ReaderPage()`
 *   ReaderScreen.kt 300-402  `remember` state hoists                   → local `useState`（沿用 Kotlin 变量名）
 *   ReaderScreen.kt 405-430  fontFileLauncher (GetContent font/ttf)   → `HiddenFontInput` + `installCustomFontFile`
 *   ReaderScreen.kt 432-488  readerPosterLauncher（开屏海报）           → SKIPPED（属 SplashScreen.kt，不在阅读器职责内）
 *   ReaderScreen.kt 492      currentChapter                           → `chapters[currentChapterIndex] ?? null`
 *   ReaderScreen.kt 494      scrollState                              → `<ScrollReader>` DOM 滚动容器
 *   ReaderScreen.kt 498-520  自动滚屏引擎                                → `useAutoScroll`
 *   ReaderScreen.kt 524-556  overscroll / chapter-entry state          → `useBoundaryPull` + CSS class
 *   ReaderScreen.kt 560-610  triggerSwitch（拉穿 130px / tween 110）      → `switchChapter` + `rd-scroll-inner--switching`
 *   ReaderScreen.kt 614-682  弹簧归零 / 新章节入场动画                    → `rd-scroll-inner--spring` / `rd-chapter-entry`
 *   ReaderScreen.kt 686-710  keepScreenOn                             → useEffect + `platform.screenAwake`（E52/E66 已接，2026-10-07）
 *   ReaderScreen.kt 709-726  沉浸式隐藏状态栏                            → useEffect + `platform.statusBars`（E62 已接，2026-10-07）
 *   ReaderScreen.kt 729-756  ReadingTimerEffect + 休息提醒               → `useReadingTimer`
 *   ReaderScreen.kt 760-845  进度恢复 / 4 条保存路径                     → `useReaderProgress` 内联的四个 effect
 *   ReaderScreen.kt 851-869  退出兜底保存                               → `useReaderProgress`（cleanup 分支）
 *   ReaderScreen.kt 873-901  toggleBookmark                           → `toggleBookmark`
 *   ReaderScreen.kt 904-948  switchPageMode                           → `switchPageMode`（`modeSwitchAnchor`）
 *   ReaderScreen.kt 952-968  readerTheme → (bgColor, textColor)       → `readerThemeColors`（readerScreenLogic.ts）
 *   ReaderScreen.kt 972-988  customTypeface / AppFonts                 → `readingFontFamilyCss`
 *   ReaderScreen.kt 992-1057 formattedContent / scrollChunks / ready  → `useMemo`（`formatForReader` / `chunkForScroll`）
 *   ReaderScreen.kt 1061-1089 模式切换锚定                             → `useEffect` × 2
 *   ReaderScreen.kt 1093-1138 共享封面转场                            → `ReaderCoverLayer`（CSS 420/480/380ms，残留 0.06）
 *   ReaderScreen.kt 1142-1216 Box + AsyncImage 共享封面                → `ReaderCoverLayer`
 *   ReaderScreen.kt 1218-1301 BoxWithConstraints + WindowInsets       → `useElementSize` + `useSafeInsets`
 *   ReaderScreen.kt 1298-1322 bodyTextStyle / titleStyle              → 内联样式 + `READER_TITLE_*` 令牌
 *   ReaderScreen.kt 1324-1350 textWidth/Height + titleReserve          → `measureTitleReservePx`
 *   ReaderScreen.kt 1354-1368 rememberChapterPages（当前章）           → `useChapterPages`
 *   ReaderScreen.kt 1372-1491 前后章分页与槽位                          → `useChapterPages` × 2 + `PageTurnHost`
 *   ReaderScreen.kt 1495-1529 activeSubPageIndex + 重锚定              → `pageIndexForOffset` + 重锚定 effect
 *   ReaderScreen.kt 1533-1549 updateSubPage                           → `updateSubPage`
 *   ReaderScreen.kt 1551-1658 滚动模式搜索跳转                         → 搜索跳转 effect 的 `scrollMode` 分支
 *   ReaderScreen.kt 1660-1677 相邻页插图预热                           → 预热 effect
 *   ReaderScreen.kt 1679-1714 翻页模式搜索跳转 + 高亮                  → 搜索跳转 effect 的翻页分支
 *   ReaderScreen.kt 1716-1728 离开目标页清除高亮                       → `shouldClearSearchHighlight`
 *   ReaderScreen.kt 1732-1773 handleNextPage                          → `handleNextPage`
 *   ReaderScreen.kt 1777-1809 handlePrevPage                          → `handlePrevPage`
 *   ReaderScreen.kt 1813-1821 readerLoadError                         → `LoadErrorState`（`章节加载失败：…` / `重试加载`）
 *   ReaderScreen.kt 1823-1832 加载指示器                               → `ReaderLoading`
 *   ReaderScreen.kt 1834-1854 UNSUPPORTED_CHAPTER_TITLE               → `UnsupportedChapterState`
 *   ReaderScreen.kt 1856-1859 本章暂无正文                              → `EmptyChapterState`
 *   ReaderScreen.kt 1864-1880 safeDrawingPadding Column               → CSS `padding-top/bottom: var(--safe-top/--safe-bottom)`
 *   ReaderScreen.kt 1884-1912 常驻占位版页眉                            → `ReaderOverlayHeader`
 *   ReaderScreen.kt 1916-1934 page container + onSizeChanged           → `useElementSize`
 *   ReaderScreen.kt 1940-2216 滚动档 currentSlot                       → `ScrollChapter` / `ScrollBlockSequence`
 *   ReaderScreen.kt 2218-2258 当前页 RenderSinglePage                 → `SinglePage`
 *   ReaderScreen.kt 2264-2377 下一页 RenderSinglePage（3 分支）          → `SinglePage`
 *   ReaderScreen.kt 2381-2496 上一页 RenderSinglePage（3 分支）          → `SinglePage`
 *   ReaderScreen.kt 2500-2549 PageCurlReaderContainer                 → `PageTurnHost`（`mode === 0` 分派给
 *                                                                        `@ui/components/pageturn/PageCurlReaderContainer`）
 *   ReaderScreen.kt 2551-2601 PageTurnContainer                       → `PageTurnHost`（其余档位分派给
 *                                                                        `@ui/components/pageturn/PageTurnContainer`）
 *   ReaderScreen.kt 2606-2637 PageScrubberOverlay                    → `@ui/components/pageturn/PageScrubberOverlay`（`PageScrubber.kt` 逐行移植）
 *   ReaderScreen.kt 4956-5002 RenderSinglePage 的图片块尺寸           → `PageBlock`（`block.heightPx` 来自
 *                                                                        `novelInlineImages.displaySize`，Kotlin 无二次 clamp）
 *   ReaderScreen.kt 4019 自定义字体未导入时的预览字族                  → `TypographySheet` 的 `NOTO_SANS_SC`（`AppFonts.Default`）
 *
 * REVIEW-2026-10-06（本轮逐行审查的改动，逐条对应 Kotlin）
 *   ① 删掉本文件自带的 `PageTurnHost` 手写翻页层（`PageLayer` / `pageLayerClass` /
 *      `rd-layer` CSS），改用 `ui/components/pageturn/*` 里已逐行移植好的容器，按
 *      ReaderScreen.kt:2500 的 `if (!isScrollMode && mode == SIMULATE) PageCurlReaderContainer
 *      else PageTurnContainer` 分派。理由：旧实现的 COVER 档把 current/prev 套同一个
 *      `translateX(p·100%)`（Kotlin 是 current=`p*0.15f`、prev=`p - widthPx`），
 *      SIMULATE 档没有 pagecurl 三页窗口，FADE 档同时点亮 next 与 prev。
 *   ② 删掉本文件自带的"快速翻页"紧凑 DOM 改写（横向页条 + scroll-snap），
 *      改用 `PageScrubber.kt` 的串珠环移植。原注释说"PageScrubber.kt 不在本模块范围"
 *      但 `PARITY_EXCEPTIONS.md` 无对应条目 —— 未登记的砍功能。
 *   ③ `pageBlocks` 不再二次扫描 `[IMG:]` 正则：Kotlin `InlineBlock.Image` 自带
 *      `path` / `widthPx` / `heightPx`，补齐后直接取用。
 *   ④ 图片块高度改为直接用 `block.heightPx`（Kotlin `height(block.heightPx.toDp())`），
 *      去掉 TS 侧多出来的 `max(1, min(h, maxImageHeightPx))` 二次 clamp。
 *   ⑤ 自定义字体未导入时预览字族 `MONOSPACE` → `NOTO_SANS_SC`（`AppFonts.Default`）。
 *   ⑥ 相邻页预热改用 `readerScreenLogic.prewarmImagePathsForPages`（删掉本地重复实现）。
 *   ⑦ 引入 `styles/pageturn.css`（此前 `src/ui/components/pageturn/*` 的样式从未被引用）。
 *   ⑧ 删除 EXTRA：`handleNextPage` / `handlePrevPage` 里的 `getPageFlipSound().play()`。
 *      Android 全仓仅 `ui/pageturn/PageScrubber.kt:97` 播 `R.raw.page_flip`（串珠遮罩用），
 *      普通翻页无声。串珠遮罩改用 `PageScrubberOverlay` 的 `pageFlipSoundUrl` 端口后，
 *      翻纸声回到它应在的位置。
 *
 *   2026-10-28：计时已接入 useReadingStatistics → ReadingStatisticsWriter，
 *   实际保存日记录及前台会话，原生后台停止，按本地午夜分日并过滤无痕阅读。
 *
 *   等价说明（未改）：
 *   - Kotlin 滚动档也把 `PageTurnContainer` 套在滚动内容外层（其 pointerInput 对 SCROLL
 *     直接 `return`）。TS 直接渲染滚动容器，省掉一层无行为的包装 —— COSMETIC。
 *   - `ReaderScreen.kt:1615-1632` 的"最多让出 6 帧"用 rAF 计数复现 —— COSMETIC。
 *   - `ReaderScreen.kt:1718-1728` 的 1500ms 保护期，TS 用 `setTimeout(max(0, 1500-elapsed)+16)`
 *     后再判定 —— COSMETIC（判定条件本身在 `shouldClearSearchHighlight` 中逐字对齐）。
 *   - `ReadingTimerEffect.kt:117` 的"屏幕亮着"闸门在 web 端换成
 *     `platform.appLifecycle`（E67，2026-10-08）；原生走 `@capacitor/app` 的
 *     `appStateChange`（UIApplication willResignActive/didBecomeActive），
 *     覆盖 `document.visibilityState` 覆盖不到的控制中心下拉/来电/锁屏等原生前后台切换。
 *   ReaderScreen.kt 2641-2764 越界切章提示 chip                        → `PullSwitchChip`
 *   ReaderScreen.kt 2766-2788 书签吊坠                                → `BookmarkRibbon`（4614-4696 的 SVG 化）
 *   ReaderScreen.kt 2794-2832 常驻占位版页脚                            → `ReaderOverlayFooter`
 *   ReaderScreen.kt 2836-2963 TTS 播放条                               → `ReaderListeningPanel`（`TtsManager`）
 *   ReaderScreen.kt 2965-3006 返回上次处 chip                          → `ReturnChip`
 *   ReaderScreen.kt 3016-3066 自动滚屏指示器                            → `AutoScrollPill`
 *   ReaderScreen.kt 3070-3119 回到顶部                                  → `BackToTopButton`
 *   ReaderScreen.kt 3122-3144 亮度遮罩                                  → `<div className="rd-dim">`
 *   ReaderScreen.kt 3148-3186 菜单遮罩                                  → `<button className="rd-scrim">`
 *   ReaderScreen.kt 3190-3393 顶栏 + 更多菜单                            → `ReaderTopBar`
 *   ReaderScreen.kt 3399-3527 底栏进度与听书胶囊                       → `ReaderBottomBar` + `ReaderProgressSlider`
 *   ReaderScreen.kt 3668-3799 目录面板                                  → `TocSheet`
 *   ReaderScreen.kt 3803-4163 阅读排版面板                               → `TypographySheet`
 *   ReaderScreen.kt 4167-4310 全文搜索对话框                             → `SearchDialog`
 *   ReaderScreen.kt 4314-4402 书签记录面板                              → `AnnotationsSheet`
 *   ReaderScreen.kt 4406-4534 定时休息提醒                               → `RestDialog`
 *   ReaderScreen.kt 4538-4608 Ciallo～(∠・ω< )⌒★                        → `ReaderCelebration`（右下角独立彩蛋）
 *   ReaderScreen.kt 4614-4696 BookmarkHangingRibbon Canvas             → `BookmarkRibbon` SVG
 *   ReaderScreen.kt 4702-4720 formatForReader                         → readerScreenLogic.ts
 *   ReaderScreen.kt 4724-4762 chunkForScroll                          → readerScreenLogic.ts
 *   ReaderScreen.kt 4766-4834 measureTitleReservePx                   → readerScreenLogic.ts
 *   ReaderScreen.kt 4838-5009 RenderSinglePage                        → `SinglePage`
 *   ReaderScreen.kt 5011-5064 ReaderThemePreview(Card)                 → READER_THEME_PREVIEWS + `ThemePreviewCard`
 *   ReaderScreen.kt 5066-5110 ReaderPageModeChip                       → `PageModeChip`
 *   ReaderScreen.kt 5112-5154 ReaderFontOptionRow                      → `FontOptionRow`
 *   ReaderPagination.kt 40-388（整文件）                               → core/reader/readerPagination.ts
 *   reader/NovelInlineImages.kt 41-288 token/block/registry           → core/reader/novelInlineImages.ts + `ImageHitRegistry` + `InlineImageDecoder`
 *   reader/NovelInlineImages.kt 293-331 NovelInlineImage              → `InlineImage`
 *   reader/NovelInlineImages.kt 339-406 buildAnnotatedWithImages      → SKIPPED（块驱动渲染取代 AnnotatedString + InlineTextContent，见内注释）
 *   reader/NovelImageFullscreen.kt 46-172 NovelImageFullscreenViewer → `ImageFullscreenViewer`
 *   reader/NovelImageFullscreen.kt 174-204 saveNovelImageToGallery   → `saveNovelImage`（`图片读取失败` / `保存失败` / `已保存到相册 Pictures/Ciallo Reader`）
 *
 * ADAPTATIONS（core 层的清单见 readerScreenLogic.ts 文件头；此处为 UI 层）
 *   - Compose Canvas / 书本页绘制 → DOM + CSS 3D transform + 一枚 SVG 吊坠。
 *   - `HorizontalPager`（pageturn 模块，不在本模块范围）→ 三层绝对定位页面 + CSS
 *     transition；四种档位差异用 transform/opacity 表达。手势数学
 *     （touchSlop、`screenWidth * 0.15f` 阈值、0.35/0.65 点击区、
 *     `tween(180)`、先 `-0.05w tween(60)` 轻推、下拉书签 0.5 阻尼 clamp 160px /
 *     80px 触发、静置 1s 唤出串珠翻页）逐值移植。
 *   - `detectTransformGestures`（捏合）→ Pointer Events + `setPointerCapture`
 *     + 多指针 `Map<pointerId, Point>`。
 *   - Coil `AsyncImage` → `<img>` + 注入的 `InlineImageDecoder` 端口。
 *   - `BitmapFactory` 采样 → 只声明端口（浏览器负责解码）。
 *   - TTS → `@core/data/ttsManager` 的 `TtsManager`（逐行移植 `TtsManager.kt` 666 行），
 *     实例由 `@ui/reader/listeningHost` 装配、面板由 `ReaderListeningPanel` 承载。
 *   - Room `Flow` → 异步 getter + `ListenerRegistry`。
 *   - `prefs: PreferencesManager`（SharedPreferences）→ `SettingsRepository`
 *     的原始键（键名与 SharedPreferences 一致），写入 300ms 防抖。
 *   - `searchResults` / `isSearching` ViewModel 流 → 本地 state +
 *     `BookRepository.searchChapters` + `SearchLocator.buildResults`。
 *   - `LaunchedEffect` → `useEffect`；所有 effect 都通过回调（setTimeout /
 *     Promise / rAF / observer / 订阅）发布状态，因为 `react-hooks/set-state-in-effect`
 *     禁止在 effect body 里同步 setState。
 *   - `UUID.randomUUID()`（4963）→ `useId()`。
 *   - `System.currentTimeMillis()`（1708）→ 仅在事件 / 定时器回调里 `Date.now()`。
 *   - 自定义字体：Android 落盘 `custom_font.ttf` + `Typeface.createFromFile`；
 *     web 用 `FontFace` + blob URL，仅会话内有效（对象 URL 不可持久化）。
 */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { tr } from '@core/i18n';
import { splitIntoBlocks, stripTokens, type InlineBlock } from '@core/reader/novelInlineImages';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import { SegmentedPillSelector } from '@ui/components/SegmentedPillSelector';
import {
  cachedChapterPages,
  loadChapterPages,
  paginationCacheKeyFor,
  shouldCelebrateAfterForwardTurn,
  type ChapterPaginationRequest,
  type MeasureLines,
} from '@core/reader/readerPagination';
import {
  AUTO_SCROLL_FRAME_MS,
  AUTO_SCROLL_STEP_PX,
  CHAPTER_ENTRY_PULL_DP,
  CUSTOM_FONT_INDEX,
  ImageHitRegistry,
  DEFAULT_READER_PREFS,
  DIM_ALPHA_SCALE,
  NOTO_SANS_SC,
  OVERSCROLL_FOLLOW,
  PAGE_TURN_SIMULATE,
  PAGE_TURN_TYPES,
  PAGE_TEXT_BOTTOM_PADDING_DP,
  PAGE_VERTICAL_PADDING_DP,
  READING_FONT_FAMILIES,
  READER_THEME_PREVIEWS,
  READER_TITLE_FONT_SIZE_PX,
  READER_TITLE_LINE_HEIGHT_PX,
  RETURN_CHIP_AUTO_HIDE_MS,
  SCROLL_SAVE_DEBOUNCE_MS,
  SCROLL_THRESHOLD_DP,
  SEARCH_HIGHLIGHT_KEEP_MS,
  SWITCH_PULL_MS,
  TRANSITION_DELAY_MS,
  bookmarkSnippet,
  brightnessFromSlider,
  brightnessToSlider,
  chapterSwitchTarget,
  scrollChunksWithOffsets,
  clampRestoreChapterIndex,
  clampSubPageIndex,
  findPageForPosition,
  findScrollBlockTarget,
  formatClockHHmm,
  formatForReader,
  isScrollMode,
  isSimulateMode,
  lineHeightFromSlider,
  lineHeightToSlider,
  marginFromSlider,
  measureTitleReservePx,
  modeSwitchAnchor,
  nextReaderLocation,
  onColor,
  pageIndexForOffset,
  pageTurnChipLabel,
  prewarmImagePathsForPages,
  prevReaderLocation,
  pullHintText,
  pullProgress,
  readerPercent,
  readerProgressFooterText,
  readerThemeColors,
  readingFontFamilyCss,
  readingFontName,
  resolveReaderProgress,
  scrollTargetForRatio,
  shouldClearSearchHighlight,
  shouldShowBackToTop,
  shouldShowRestReminder,
  splitByHighlights,
  stepFontSizeDown,
  stepFontSizeUp,
  subPageState,
  withAlpha,
  type InlineImageDecoder,
  type ReaderPrefs,
  type ReaderProgressInput,
} from '@core/reader/readerScreenLogic';
import { UNSUPPORTED_CHAPTER_TITLE, type Bookmark, type ChapterRow } from '@core/library/bookTypes';
import { bookmarkAnchor, bookmarkSourceOffset } from '@core/library/bookmarkAnchor';
import { SearchLocator, type SearchResultItem } from '@core/data/searchLocator';
// data/ReaderChapterWindow.kt（42 行）—— 打开书籍 / 越界翻页时的「当前章 ±1」窗口。
import {
  buildLogicalChapters,
  loadReaderChapterWindow,
  type Chapter,
} from '@core/data/chapterMerger';
import { createSettingsRepository, type SettingsRepository } from '@core/settings/settingsRepository';
import { getPlatform } from '@platform/index';
import { createReaderListeningContinuation, getListeningManager, getListeningPanelManager } from '@ui/reader/listeningHost';
import type { LocalListeningContinuation } from '@ui/reader/localListeningContinuation';
import { ReaderListeningPanel } from '@ui/components/reader/ReaderListeningPanel';
import { ReaderDictionarySheet } from '@ui/components/reader/ReaderDictionarySheet';
import { ReaderSelectionSheet } from '@ui/components/reader/ReaderSelectionSheet';
import { ReaderAnnotationsSheet } from '@ui/components/reader/ReaderAnnotationsSheet';
import { useReaderTextLongPress } from '@ui/reader/useReaderTextLongPress';
import { ReaderPageAnchors } from '@core/reader/paginationEnvironment';
import { VerticalNovelBodyView } from '@ui/components/reader/VerticalNovelBody';
import { bookSpanRanges, layoutBookSpans } from '@ui/reader/bookSpanLayout';
import { bookSpanCanvasFont, horizontalBookSpanCss } from '@ui/reader/bookSpanCss';
import type { BookTextSpan } from '@core/data/formattedBookText';
import { addReaderMarks, ReaderTextCoordinates, toReaderMark, type ReaderMark } from '@ui/reader/readerTextCoordinates';
import { contentMutationGate } from '@core/library/contentMutationGate';
import type { HighlightRow } from '@core/library/readingSessionTypes';
import type { ReaderTextSelection } from '@ui/reader/readerSelection';
import { SELECTION_MARK_COLOR_HEX } from '@ui/reader/readerSelection';
import { createReaderDictionaryDeps, pickDictionaryFiles } from '@ui/reader/dictionaryHost';
import {
  spokenParagraphs,
  type ListeningChapter,
  type ListeningState,
  type SpokenParagraph,
} from '@core/data/listeningChapter';
import type { TtsManager } from '@core/data/ttsManager';
import type { ListeningPanelManager } from '@ui/reader/listeningPanelTypes';
import { paragraphAt } from '@core/data/listeningChapter';
// ReaderScreen.kt:2316 / 4826 / 2423 —— 朗读段的「块内可见区间」换算（监听高亮唯一来源）。
import { addListeningHighlight } from '@ui/reader/listeningHighlight';
// E6：Compose 排版的等价实现（canvas measureText + Intl.Segmenter + CJK 禁则）。
import { createCanvasMeasureLines } from '@platform/web/webTextLayout';
import { showToast } from '@ui/toast';
// E97：加书签 / 读完一本书 → 吉祥物（Kotlin `MainActivity.kt:1453` / `ReaderScreen.kt:1642`）。
import { playMascotEvent } from '@ui/components/mascot/MascotAnimationController';
import { ReaderCelebration } from '@ui/components/mascot/ReaderCelebration';
import { scrollElementIntoView, scrollElementTo } from '@ui/lib/scroll';
import { getBookRepository, useAppStore } from '@ui/state/appStore';
import { PageTurnContainer } from '@ui/components/pageturn/PageTurnContainer';
import { PageCurlReaderContainer } from '@ui/components/pageturn/PageCurlReaderContainer';
import { PageScrubberOverlay } from '@ui/components/pageturn/PageScrubber';
import { LiquidSlider } from '@ui/components/LiquidSlider';
import { TouchZoneEditor } from '@ui/components/reader/TouchZoneEditor';
import {
  DEFAULT_TOUCH_DISTANCE_RATIO,
  allowsNativeSwipe,
  loadNovelTouchZones,
  novelDefaultTouchZones,
  novelTouchZoneProfile,
  novelTouchZoneSplit,
  saveNovelTouchZones,
  zoneAt,
  type NovelTouchZoneProfile,
  type TouchAction,
  type TouchZoneConfig,
} from '@core/reader/touchZones';
import { useTouchZoneGestures } from '@ui/reader/touchZoneGestures';
import { useRenderQuality } from '@ui/components/GlassQuality';
import '../../styles/reader.css';
import '../../styles/pageturn.css';

/**
 * 把 caught 值压成一行可读原因，供 `console.warn` 使用。
 *
 * 为什么不要直接把 `error` 传给 console：下面三处端口 catch 都跑在
 * **每次挂载** 的 effect 里，把 Error 对象丢进 console 会连带打出完整堆栈
 * （jsdom 下路径还特别长），测试日志里一次挂载刷 5 行、25 个用例刷 125 行，
 * 真正的失败信息反而被埋掉。`message` 里保留了 `WAKE_LOCK_UNAVAILABLE` /
 * `STATUS_BAR_UNAVAILABLE` 这类可搜索关键字，排障能力不受影响。
 *
 * 未知 thrown 值（非 Error）按 String() 兜底，不做 instanceof 之外的花活。
 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ═════════════════════════════════════════════════════════════════════════════
// Module constants（渲染期绝不新建随机 / 时钟对象 —— React 纯性规则）
// ═════════════════════════════════════════════════════════════════════════════

/** ReaderScreen.kt:1258-1278 — fallback 容器尺寸下限 `.coerceAtLeast(100)`. */
const MIN_CONTAINER_PX = 100;

/** ReaderScreen.kt:1262-1270 — 页眉 / 页脚基础 24dp + 常驻占位时 48dp. */
const HEADER_FOOTER_PAD_DP = 24;
const HEADER_FOOTER_EXTRA_DP = 48;

/** ReaderScreen.kt:1642 — 搜索跳转等待目标块组合的最大帧数. */
const SEARCH_JUMP_FRAME_TRIES = 6;



/** Android `viewConfiguration.touchSlop`（≈8dp）—— 拖拽判定阈值. */
const TOUCH_SLOP_PX = 8;

/**
 * REVIEW-2026-10-06：`LONG_PRESS_MS = 1000`（PageTurnContainer.kt:161-163）已随
 * 宿主层的 `PageTurnHost` DOM 重写一起删除 —— 静置 1s 唤出串珠翻页的计时现在由
 * `ui/components/pageturn/PageTurnContainer` 与 `PageCurlReaderContainer` 各自持有，
 * 与 Kotlin 的 `longPressDeadline` 同一来源。
 */

/** ReaderScreen.kt:3488 / 3504 — 拖动条气泡取值. */
const EMPTY_PAGES: string[] = [];

/** Prefs 写入防抖（SharedPreferences.apply 本身即异步写入）. */
const PREFS_WRITE_DEBOUNCE_MS = 300;

/** MintPrimary（Color.kt:9-11 → MaterialTheme.colorScheme.primary）. */
const MINT_PRIMARY = 'var(--color-primary)';

/** MintGold（Color.kt:17）. */
const MINT_GOLD = '#E8C97A';

/**
 * `Color.toArgb()` 的等价物：CSS 颜色串 → `0xAARRGGBB`。
 *
 * `VerticalNovelBody.kt` 的两个形参是 Compose `Color`，宿主侧用
 * `color.toArgb() and 0xffffff` 拼 CSS；反过来（CSS → ARGB）只在把主题色
 * 交给竖排正文时用一次。支持 `#rgb` / `#rrggbb` / `#rrggbbaa` / `rgb()` / `rgba()`。
 */
function cssColorToArgb(value: string): number {
  const text = value.trim();
  if (text.startsWith('#')) {
    const hex = text.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0] as string, 16);
      const g = Number.parseInt(hex[1] as string, 16);
      const b = Number.parseInt(hex[2] as string, 16);
      return ((0xff000000 | ((r * 17) << 16) | ((g * 17) << 8) | (b * 17)) >>> 0);
    }
    if (hex.length === 6) return (0xff000000 | Number.parseInt(hex, 16)) >>> 0;
    if (hex.length === 8) {
      // CSS 的 `#rrggbbaa` → ARGB
      const rgb = Number.parseInt(hex.slice(0, 6), 16);
      const alpha = Number.parseInt(hex.slice(6), 16);
      return ((alpha << 24) | rgb) >>> 0;
    }
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(text);
  if (fn !== null) {
    const r = Math.round(Number(fn[1]));
    const g = Math.round(Number(fn[2]));
    const b = Math.round(Number(fn[3]));
    const a = fn[4] === undefined ? 1 : Number(fn[4]);
    const alpha = Math.round(Math.min(Math.max(a, 0), 1) * 255);
    return ((alpha << 24) | (r << 16) | (g << 8) | b) >>> 0;
  }
  // 解析不了就退到不透明黑，与 Compose `Color.Black` 的兜底一致（不会静默成透明）
  return 0xff000000;
}

/**
 * PageScrubber.kt:97 — `soundPool.load(context, R.raw.page_flip, 1)` 的 web 替身。
 * 与 `core/audio/pageFlipSound` 共用同一份素材（Android 侧是 `res/raw/page_flip.ogg`，
 * 本项目打包为 m4a），音量 0.8 / 单流与 SoundPool 的 `play(soundId, 0.8f, 0.8f, 1, 0, 1f)` 对齐。
 */
const PAGE_FLIP_SOUND_URL = '/audio/page_flip.m4a';

// ═════════════════════════════════════════════════════════════════════════════
// Injected ports + default adapters
// ═════════════════════════════════════════════════════════════════════════════

let epzipImageResolver: ((spec: string) => string | null) | null = null;

/** 平台层注册 `epzip:` 引用解包器（NovelInlineImages.kt:92-129 的 iOS 对应物）. */
export function registerEpzipImageResolver(
  resolver: ((spec: string) => string | null) | null,
): void {
  epzipImageResolver = resolver;
}

/**
 * ADAPTATION of `BitmapFactory.decodeSampled` / `decodeSampledFromEpub`
 * （NovelInlineImages.kt:87-140）：采样与缓存交给浏览器，decoder 只把
 * `epzip:` 引用翻成可显示 URL。
 */
const browserInlineImageDecoder: InlineImageDecoder = {
  resolve(path: string): Promise<string | null> {
    if (path.startsWith('epzip:')) {
      return Promise.resolve(epzipImageResolver === null ? null : epzipImageResolver(path));
    }
    return Promise.resolve(path);
  },
  prewarm(paths: ReadonlyArray<string>): void {
    for (const path of paths) {
      if (path.length === 0) continue;
      void browserInlineImageDecoder.resolve(path);
    }
  },
};

let inlineImageDecoder: InlineImageDecoder = browserInlineImageDecoder;

function resolveNovelInlineImage(path: string): Promise<string | null> {
  return inlineImageDecoder.resolve(path);
}

/** PORT 注入点：平台层可覆盖插图解析（例如 `file://` → Capacitor convertFileSrc）。 */
export function setInlineImageDecoder(decoder: InlineImageDecoder): void {
  inlineImageDecoder = decoder;
}

/**
 * `TtsManager`（`data/TtsManager.kt`，666 行）的单例入口。
 *
 * 原先是本文件内的简化版控制器（只做「按行切段 + 逐段 speak」，
 * 没有进度、没有设置、没有音色、没有定时）。逐行移植 `TtsManager.kt` 之后，**唯一**
 * 状态机在 `@core/data/ttsManager`，这里只取它的实例：
 *   · `TtsManager.stateFlow` ↔ Kotlin `ttsManager.state`（`StateFlow<ListeningState>`）
 *   · `manager.play/seek/moveParagraph/skipSeconds/pause/stop/setTimer` ↔ 同名 Kotlin 方法
 *   · `manager.savedParagraph/followText/gapMillis` ↔ 同名属性
 *
 * 单例与九依赖的装配在 `@ui/reader/listeningHost`（含 `reader_listening:*` 的
 * `SharedPreferences` 投影、`SpeechClipPlayerPort`/`SpeechWebSocketPort` 三层端口）。
 *
 * ⚠️ **不要**把它提到模块顶层直接调用：`tests/unit` 里有 16 个文件直接渲染
 * `ReaderPage`，模块级调用 `getListeningManager()` 会在**每次 import** 时触发
 * `getPlatform()`（建 DB / 读 localStorage），实测把整套 vitest 从 167s 拖到 680s
 * 并引发若干超时。这里用「首次**渲染**才求值 + 进程内缓存」的模块函数：
 * 既保住 Kotlin 的单例语义，又不让 import 有副作用。
 */
let cachedManagers: { readonly manager: TtsManager; readonly panel: ListeningPanelManager } | null = null;

function listeningManagers(): { readonly manager: TtsManager; readonly panel: ListeningPanelManager } {
  if (cachedManagers === null) {
    cachedManagers = { manager: getListeningManager(), panel: getListeningPanelManager() };
  }
  return cachedManagers;
}

/**
 * `TtsManager.kt:88-90` 的 `var followText` setter。
 *
 * 放在模块级而不是组件体内：`react-hooks` 的编译器规则会把「改写渲染期取到的值」
 * 判成非法（`This value cannot be modified`），而 Kotlin 侧这就是一次普通赋值。
 * 语义完全一致 —— 只是把赋值挪到一个不参与渲染的函数里。
 */
function persistFollowText(manager: TtsManager, value: boolean): void {
  manager.followText = value;
}

/** NovelInlineImages.kt:167-224 — 插图屏幕矩形注册表（窗口坐标）. */
const imageHitRegistry = new ImageHitRegistry();

// ═════════════════════════════════════════════════════════════════════════════
// Preferences plumbing（PreferencesManager ↔ appStore）
// ═════════════════════════════════════════════════════════════════════════════

let prefsRepo: SettingsRepository | null = null;

function getPrefsRepo(): SettingsRepository | null {
  if (prefsRepo === null) {
    try {
      prefsRepo = createSettingsRepository(getPlatform().db);
    } catch {
      prefsRepo = null;
    }
  }
  return prefsRepo;
}

// ═════════════════════════════════════════════════════════════════════════════
// data/ReaderChapterWindow.kt —— 三章滑动窗口的 UI 侧接线
// ═════════════════════════════════════════════════════════════════════════════

/** `ChapterRow`（DB 行，`id` 可空）→ `Chapter`（reader 层实体）。 */
function toMergedChapter(row: ChapterRow): Chapter {
  return {
    id: row.id ?? row.chapterOrder,
    bookId: row.bookId,
    chapterOrder: row.chapterOrder,
    title: row.title,
    content: row.content,
    startCharIndex: row.startCharIndex,
    endCharIndex: row.endCharIndex,
  };
}

/** 哪些逻辑章已经有正文（= `loadReaderChapterWindow` 的 `loaded` 入参）。 */
export function loadedChapterIndices(rows: ReadonlyArray<ChapterRow>): Set<number> {
  const loaded = new Set<number>();
  rows.forEach((row, index) => {
    if (row.content.length > 0) loaded.add(index);
  });
  return loaded;
}

export interface ReaderChapterWindowLoad {
  /** 逻辑章节列表：窗口内的章带正文，窗口外的章只有标题。 */
  chapters: Chapter[];
  /** 正文已在内存里的逻辑下标（下一次调用据此决定复用 / 新拉）。 */
  loaded: Set<number>;
  /**
   * `false` = 目录里存在被合并的「(续)」分片（`buildLogicalChapters` 把两行并成一行），
   * 逻辑下标与 store 的 `chapters` 下标不再一一对应 —— 调用方此时不写回正文，
   * 继续走原来的整本 `openBook` 路径（差异见报告）。
   */
  aligned: boolean;
}

/**
 * Kotlin `loadReaderChapterWindow(mapping, currentIndex, previous, loaded, readParts)`
 * （`ReaderChapterWindow.kt` L12-41）的调用包装：建逻辑映射 → 定位逻辑下标 → 交给纯函数。
 *
 * 差异：Kotlin 的 `currentIndex` 已是逻辑下标（`MainViewModel` 先建 mapping 再把
 * `book.currentChapterIndex` 经 `resolveLogicalStart` 换算），本页 store 里存的是
 * **物理/行下标**，所以这里用 `mapping.logicalIndexOf` 换一次。
 */
export async function loadChapterWindowAround(args: {
  rows: ReadonlyArray<ChapterRow>;
  currentIndex: number;
  previous: ReadonlyArray<Chapter> | null;
  loaded: ReadonlySet<number>;
  readParts: (orders: number[]) => Promise<ChapterRow[]>;
  signal?: AbortSignal;
}): Promise<ReaderChapterWindowLoad> {
  const mapping = buildLogicalChapters(args.rows.map(toMergedChapter));
  const currentLogical = mapping.logicalIndexOf(args.currentIndex);
  const window = await loadReaderChapterWindow(
    mapping,
    currentLogical,
    args.previous ?? mapping.chapters,
    args.loaded,
    async (orders) => (await args.readParts(orders)).map(toMergedChapter),
    args.signal,
  );
  return {
    chapters: window.chapters,
    loaded: window.loaded,
    aligned: mapping.chapters.length === args.rows.length,
  };
}

/**
 * PreferencesManager.kt:15-126 — 阅读器读写的全部设置项。
 * ADAPTATION: 直接走 `SettingsRepository` 的原始键（`PreferencesManager` 包装类只
 * 暴露了少数 setter），键名与 `SETTING_SPECS` / SharedPreferences 完全一致。
 */
async function loadReaderPrefs(repo: SettingsRepository): Promise<Partial<ReaderPrefs>> {
  const [
    fontSize,
    lineHeight,
    marginHorizontal,
    firstLineIndent,
    readerTheme,
    fontFamilyIndex,
    pageTurnMode,
    readerBrightness,
    showOverlayHeaderFooter,
    keepScreenOn,
    restReminderMinutes,
    ttsSpeed,
    ttsPitch,
    customFontPath,
  ] = await Promise.all([
    repo.getFloat('font_size'),
    repo.getFloat('line_height'),
    repo.getInt('margin_horizontal'),
    repo.getBoolean('first_line_indent'),
    repo.getInt('reader_theme'),
    repo.getInt('font_family_index'),
    repo.getInt('page_turn_mode'),
    repo.getFloat('reader_brightness'),
    repo.getBoolean('show_overlay_header_footer'),
    repo.getBoolean('keep_screen_on'),
    repo.getInt('rest_reminder_minutes'),
    repo.getFloat('tts_speed'),
    repo.getFloat('tts_pitch'),
    repo.getString('custom_font_path'),
  ]);
  return {
    fontSize,
    lineHeight,
    marginHorizontal,
    firstLineIndent,
    readerTheme,
    fontFamilyIndex,
    pageTurnMode,
    // PreferencesManager.kt:220 — readerBrightness 读取 clamp 到 (0.2, 1.0)
    readerBrightness: Math.min(Math.max(readerBrightness, 0.2), 1),
    showOverlayHeaderFooter,
    keepScreenOn,
    restReminderMinutes,
    ttsSpeed,
    ttsPitch,
    customFontPath,
  };
}

async function persistReaderPrefs(patch: Partial<ReaderPrefs>): Promise<void> {
  const repo = getPrefsRepo();
  if (repo === null) return;
  const writes: Array<Promise<void>> = [];
  if (patch.fontSize !== undefined) writes.push(repo.setFloat('font_size', patch.fontSize));
  if (patch.lineHeight !== undefined) writes.push(repo.setFloat('line_height', patch.lineHeight));
  if (patch.marginHorizontal !== undefined) {
    writes.push(repo.setInt('margin_horizontal', patch.marginHorizontal));
  }
  if (patch.firstLineIndent !== undefined) {
    writes.push(repo.setBoolean('first_line_indent', patch.firstLineIndent));
  }
  if (patch.readerTheme !== undefined) writes.push(repo.setInt('reader_theme', patch.readerTheme));
  if (patch.fontFamilyIndex !== undefined) {
    writes.push(repo.setInt('font_family_index', patch.fontFamilyIndex));
  }
  if (patch.pageTurnMode !== undefined) writes.push(repo.setInt('page_turn_mode', patch.pageTurnMode));
  if (patch.readerBrightness !== undefined) {
    // PreferencesManager.kt:221 — 写入时 clamp 到 (0.2f, 1.0f)
    writes.push(
      repo.setFloat('reader_brightness', Math.min(Math.max(patch.readerBrightness, 0.2), 1)),
    );
  }
  /**
   * `PreferencesManager.kt:148-153` 的 `ttsSpeed` / `ttsPitch`。
   *
   * 听书面板的语速 / 音调滑条在 Kotlin 里直接写这两个 `var`（`ReaderListeningPanel.kt:214`
   * `prefs.ttsSpeed = speed` / `:218` `prefs.ttsPitch = pitch`），**不经过**阅读排版面板。
   * 本页此前只把它们塞进 `ReaderPrefs` 的 React state（`applyPrefs`），`persistReaderPrefs`
   * 里没有这两支 —— 于是 `loadReaderPrefs`（读 `tts_speed` / `tts_pitch`）永远读回默认 1.0：
   * 退出阅读器再进来，语速回到 1.00×，而管理器里还是上次的 rate/pitch。下次点播放
   * 用的却是 `prefs.ttsSpeed` 的默认值 —— 面板显示 1.00×、听感也是 1.00×，
   * 用户改过的速度**整个丢失**。
   */
  if (patch.ttsSpeed !== undefined) writes.push(repo.setFloat('tts_speed', patch.ttsSpeed));
  if (patch.ttsPitch !== undefined) writes.push(repo.setFloat('tts_pitch', patch.ttsPitch));
  if (patch.customFontPath !== undefined) {
    writes.push(repo.setString('custom_font_path', patch.customFontPath));
  }
  await Promise.all(writes);
}

// ═════════════════════════════════════════════════════════════════════════════
// Small hooks
// ═════════════════════════════════════════════════════════════════════════════

interface Size {
  width: number;
  height: number;
}

const EMPTY_SIZE: Size = { width: 0, height: 0 };

/**
 * 触控区编辑器要求的「真实阅读视口」矩形（CSS px、视口坐标）。
 *
 * Kotlin 用 `onGloballyPositioned { it.positionInWindow() }` 得到同一份数据
 * （`ReaderScreen.kt` L3502-3516 的 `viewportInWindow = touchViewport`）。
 */
interface TouchZoneViewport {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Insets {
  top: number;
  bottom: number;
}

interface Viewport {
  width: number;
  height: number;
}

/** 替代 `Modifier.onSizeChanged`（ReaderScreen.kt:1924-1932）. */
function useElementRef<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  return ref;
}

/**
 * ADAPTATION: ref 与 size 拆成两个 hook —— 返回值里混装 `RefObject` 会让
 * `react-hooks/refs` 把整条读取链判成「渲染期读 ref」。
 */
function useElementSize<T extends HTMLElement>(ref: RefObject<T | null>): Size {
  const [size, setSize] = useState<Size>(EMPTY_SIZE);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const apply = (): void => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
    };
    apply();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', apply);
      return () => window.removeEventListener('resize', apply);
    }
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * ADAPTATION of `WindowInsets.displayCutout / statusBars / navigationBars`
 * （ReaderScreen.kt:1242-1254）：web 端由 CSS `env(safe-area-inset-*)` 承担
 * `maxOf(系统栏, 挖孔)`，这里只把令牌读成数值。
 */
function useSafeInsets(): Insets {
  const [insets, setInsets] = useState<Insets>({ top: 0, bottom: 0 });
  useEffect(() => {
    const apply = (): void => {
      const styles = getComputedStyle(document.documentElement);
      const top = Number.parseFloat(styles.getPropertyValue('--safe-top'));
      const bottom = Number.parseFloat(styles.getPropertyValue('--safe-bottom'));
      setInsets({
        top: Number.isFinite(top) ? top : 0,
        bottom: Number.isFinite(bottom) ? bottom : 0,
      });
    };
    apply();
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    return () => {
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
    };
  }, []);
  return insets;
}

/** ReaderScreen.kt:1258-1278 fallback 分支用的窗口尺寸. */
function useViewport(): Viewport {
  const [viewport, setViewport] = useState<Viewport>(() => ({
    width: typeof window === 'undefined' ? 0 : window.innerWidth,
    height: typeof window === 'undefined' ? 0 : window.innerHeight,
  }));
  useEffect(() => {
    const apply = (): void => setViewport({ width: window.innerWidth, height: window.innerHeight });
    apply();
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    return () => {
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
    };
  }, []);
  return viewport;
}

/** ReaderPagination.kt:97-170 `rememberChapterPages` 的 Hook 形态. */
export function useChapterPages(request: ChapterPaginationRequest): string[] {
  const key = paginationCacheKeyFor(request);
  const [state, setState] = useState<{ key: string; pages: string[] }>(() => ({
    key,
    pages: cachedChapterPages(request),
  }));

  /**
   * E6：真实排版测量器（等价 Kotlin 的 `android.text.Paragraph`）。
   *
   * `request.fontFamilyKey` 就是 CSS 字体串（`readingFontFamilyCss` 的产物），
   * 直接作为 canvas 的 `font` 简写用。**失败不阻断**：canvas 不可用时
   * 回落到 core 的估算器（与 Kotlin 无 Paragraph 时的降级一致）。
   */
  const canvasMeasure = useMemo<MeasureLines | undefined>(() => {
    if (typeof document === 'undefined') return undefined;
    if (request.fontSizePx <= 0 || request.widthPx <= 0) return undefined;
    try {
      const canvas = document.createElement('canvas');
      const font = `${String(request.fontSizePx)}px ${request.fontFamilyKey}`;
      return createCanvasMeasureLines(canvas, {
        widthPx: request.widthPx,
        pageHeightPx: request.heightPx,
        firstPageHeightPx: Math.max(request.heightPx - request.titleReservePx, 80),
        fontSizePx: request.fontSizePx,
        lineHeightPx: request.lineHeightPx,
        titleReservePx: request.titleReservePx,
        font,
        bookSpans: request.bookSpans,
        fontForBookStyle: (flags) => bookSpanCanvasFont(font, flags),
      });
    } catch {
      return undefined;
    }
  }, [
    request.widthPx,
    request.heightPx,
    request.fontSizePx,
    request.lineHeightPx,
    request.titleReservePx,
    request.fontFamilyKey,
    request.bookSpans,
  ]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadChapterPages(
        request,
        (next) => {
          if (cancelled) return;
          setState({ key, pages: next });
        },
        canvasMeasure,
      );
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key, request, canvasMeasure]);
  // 键变化（旋转 / 改字号 / 分页重算）时先回落到空页，等异步补齐 —— 与 Kotlin
  // `remember(key){ mutableStateOf(cache ?: emptyList()) }` 同构。
  if (state.key !== key) return EMPTY_PAGES;
  return state.pages;
}

/** 统一「延时后再改状态」的 effect 通道（`react-hooks/set-state-in-effect` 只允许回调里 setState）. */
function useDeferredEffect(
  run: () => void,
  delayMs: number,
  deps: ReadonlyArray<unknown>,
): void {
  const ref = useRef(run);
  useEffect(() => {
    ref.current = run;
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      ref.current();
    }, delayMs);
    return () => window.clearTimeout(timer);
    // deps 由调用方显式传入（数组展开无法被静态分析）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delayMs, ...deps]);
}

/** ReaderScreen.kt:500-520 `LaunchedEffect(isAutoScrolling, autoScrollSpeed, isScrollMode)`. */
function useAutoScroll(args: {
  enabled: boolean;
  scrollMode: boolean;
  speed: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onReachedEnd: () => void;
}): void {
  const argsRef = useRef(args);
  useEffect(() => {
    argsRef.current = args;
  });
  useEffect(() => {
    if (!args.enabled || !args.scrollMode) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number): void => {
      const el = argsRef.current.scrollRef.current;
      if (el === null) return;
      const max = Math.max(el.scrollHeight - el.clientHeight, 0);
      if (el.scrollTop >= max) {
        argsRef.current.onReachedEnd();
        return;
      }
      const delta = now - last;
      last = now;
      if (delta >= AUTO_SCROLL_FRAME_MS) {
        el.scrollTop += AUTO_SCROLL_STEP_PX * argsRef.current.speed * (delta / AUTO_SCROLL_FRAME_MS);
      }
      frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [args.enabled, args.scrollMode]);
}

/**
 * ReaderScreen.kt:1972-2062 — 滚动模式统一手势。
 * Keep ordinary scrolling native. When a gesture starts at a chapter boundary,
 * an active touch listener allows the reader to take over an outward pull.
 */
function useBoundaryPull(args: {
  scrollRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  zones: TouchZoneConfig;
  hasPrev: boolean;
  hasNext: boolean;
  switching: boolean;
  onPull: (deltaPx: number, direction: number) => void;
  onRelease: (totalPx: number, direction: number) => void;
  onTap: () => void;
}): void {
  const argsRef = useRef(args);
  useEffect(() => {
    argsRef.current = args;
  });
  const { scrollRef, enabled } = args;
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null || !enabled) return;
    let gesture: {
      id: number;
      x: number;
      y: number;
      lastY: number;
      moved: boolean;
      startedAt: number;
      pull: number;
      direction: 1 | -1 | 0;
    } | null = null;

    const cancel = (): void => {
      if (gesture?.direction) argsRef.current.onPull(0, 0);
      gesture = null;
    };
    const begin = (id: number, x: number, y: number): void => {
      const rect = el.getBoundingClientRect();
      if (!allowsNativeSwipe(zoneAt(argsRef.current.zones, {
        x: x - rect.left,
        y: y - rect.top,
      }, rect))) return;
      gesture = { id, x, y, lastY: y, moved: false, startedAt: Date.now(), pull: 0, direction: 0 };
    };

    const move = (id: number, x: number, y: number, event: Event): void => {
      if (gesture === null || gesture.id !== id) return;
      const deltaY = y - gesture.lastY;
      gesture.lastY = y;
      if (Math.hypot(x - gesture.x, y - gesture.y) > TOUCH_SLOP_PX) gesture.moved = true;
      const current = argsRef.current;
      if (!current.enabled) return;
      const atBottom = el.scrollTop >= el.scrollHeight - el.clientHeight;
      const atTop = el.scrollTop <= 0;
      const pullNext = atBottom && deltaY < 0 && current.hasNext && !current.switching;
      const pullPrev = atTop && deltaY > 0 && current.hasPrev && !current.switching;
      let direction: 1 | -1 | 0 = 0;
      if (event.cancelable && !event.defaultPrevented) {
        if (pullNext) direction = 1;
        else if (pullPrev) direction = -1;
      }
      if (gesture.direction !== 0 && gesture.direction !== direction) {
        current.onPull(0, 0);
        gesture.pull = 0;
      }
      gesture.direction = direction;
      if (direction === 0) return;
      event.preventDefault();
      gesture.pull += Math.abs(deltaY);
      current.onPull(Math.abs(deltaY), direction);
    };

    const finish = (id: number): void => {
      if (gesture === null || gesture.id !== id) return;
      const current = argsRef.current;
      const { direction, pull, moved, startedAt } = gesture;
      gesture = null;
      if (direction && current.enabled) current.onRelease(pull, direction);
      else if (!moved && current.zones === null && Date.now() - startedAt < 500 &&
        (el.ownerDocument.getSelection()?.isCollapsed ?? true)) current.onTap();
    };

    const onDown = (event: PointerEvent): void => {
      if (event.pointerType === 'touch' || event.button !== 0) return;
      if (gesture !== null) cancel();
      else begin(event.pointerId, event.clientX, event.clientY);
    };
    const onMove = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') move(event.pointerId, event.clientX, event.clientY, event);
    };
    const onUp = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') finish(event.pointerId);
    };
    const onCancel = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch' && event.pointerId === gesture?.id) cancel();
    };
    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length !== 1) { cancel(); return; }
      const touch = event.touches[0];
      if (touch) begin(touch.identifier, touch.clientX, touch.clientY);
    };
    const onTouchMove = (event: TouchEvent): void => {
      const touch = event.touches.length === 1 ? event.touches[0] : undefined;
      if (touch) move(touch.identifier, touch.clientX, touch.clientY, event);
    };
    const onTouchEnd = (event: TouchEvent): void => {
      const touch = event.changedTouches[0];
      if (touch) finish(touch.identifier);
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove, { passive: false });
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', cancel);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', cancel);
    };
  }, [scrollRef, enabled]);
}

// ═════════════════════════════════════════════════════════════════════════════
// Inline-image plumbing
// ═════════════════════════════════════════════════════════════════════════════

interface PageBlockEntry {
  block: InlineBlock;
  path: string;
  heightPx: number;
}

/**
 * REVIEW-2026-10-06：删掉了本地那份重复的 `IMAGE_TOKEN_RE` + 二次正则扫描。
 * Kotlin 的 `splitIntoBlocks` 本身就产出 `path` / `widthPx` / `heightPx`，
 * 再扫一遍反而掩盖了「块里没有 path」的移植缺口。
 */

/** ReaderScreen.kt:4956 + NovelInlineImages.kt:254-287 — 页面 → (块, 图片路径, 高度). */
function pageBlocks(
  pageText: string,
  contentWidthPx: number,
  maxHeightPx: number,
): PageBlockEntry[] {
  return splitIntoBlocks(pageText, contentWidthPx, maxHeightPx).map((block) => ({
    block,
    path: block.kind === 'image' ? block.path : '',
    heightPx: block.kind === 'image' ? block.heightPx : 0,
  }));
}

interface ScrollReaderBlock extends PageBlockEntry { readonly index: number; readonly start: number; }

function scrollReaderBlocks(content: string, widthPx: number): ScrollReaderBlock[] {
  const blocks: ScrollReaderBlock[] = [];
  for (const chunk of scrollChunksWithOffsets(content)) {
    let start = chunk.start;
    for (const entry of pageBlocks(chunk.text, widthPx, Number.MAX_VALUE)) {
      blocks.push({ ...entry, index: blocks.length, start });
      start += entry.block.kind === 'image' ? entry.block.raw.length : entry.block.text.length;
    }
  }
  return blocks;
}

// ═════════════════════════════════════════════════════════════════════════════
// 滚动正文的 DOM 几何（朗读跟随 / 可见偏移）
//
// Kotlin 侧这一切都由 Compose 的 `TextLayoutResult` + `onGloballyPositioned` 提供：
//   · `chunkTopYs[gb]`              ↔ 块元素的 `offsetTop`（`onGeometry` 已写入 `blockTops`）
//   · `chunkTextLayouts[gb]`        ↔ 块元素里的文本节点 + `Range.getClientRects()`
//   · `layout.getLineForVerticalPosition / getLineTop / getLineStart`
//                                   ↔ 块内文本的「单字符 Range → 行盒 rect」几何
// 下面的几个函数是这两套坐标之间的桥；都是只读查询，不会触发重排之外的副作用。
//
// 为什么不再用 `caretRangeFromPoint` 取「视口顶那一行」（2026-11 修）：
// 浏览器先把**屏幕坐标**命中测试到底下的元素，再从中取光标位置。听书面板是
// `ReaderSheet` 的 portal 浮层（`document.body` 上的一层全屏 `.wenku-sheet__scrim`），
// 它盖住整个阅读器，于是「从阅读位置听起」这一刻 `caretRangeFromPoint` 命中的是
// 遮罩而不是正文 —— 命中失败时按 Kotlin `?: return 0` 回落，`readingOffset()` 就
// 变成 0（陈旧的分章偏移），起播从章首开口。Compose 侧没有这层屏幕空间命中测试：
// `chunkTextLayouts[block].getLineForVerticalPosition(localY)` 是纯布局查询，
// 与任何浮层无关。所以这里同样改成**与命中测试无关的 DOM 行几何**：
//   ① 用块元素（`data-reader-block-start` 已索引）相对滚动内容原点的 rect 顶边
//      定位「视口顶落在哪个块」（Kotlin 的 `chunkTopYs` 过滤 + `maxOrNull`）；
//   ② 在该块内按行盒 rect 做二分，求出该行行首的块内字符偏移
//      （Kotlin `getLineStart(getLineForVerticalPosition(localY))`）。
// 不新增任何 DOM 标记、不改命中样式，也不绕过面板 —— 面板照常挡在最上层，只是
// 读数不再依赖它下面的命中测试。
// ═════════════════════════════════════════════════════════════════════════════

/** 块内文本节点到「章节原文」偏移的换算表（行几何反查 + `revealScrollOffset` 共用）。 */
interface BlockTextIndex {
  /** 块在章节原文里的起点（`scrollReaderBlocks` 的 `start`）。 */
  readonly start: number;
  /** 块内所有文本节点，按文档顺序。 */
  readonly nodes: readonly Text[];
  /** 每个节点在块内文本里的起点（前缀和）。 */
  readonly nodeStarts: readonly number[];
  /** 块内文本总长（= `row.block.text.length`）。 */
  readonly length: number;
}

function blockTextIndex(element: Element, start: number): BlockTextIndex {
  const nodes: Text[] = [];
  const nodeStarts: number[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let length = 0;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node as Text;
    nodes.push(text);
    nodeStarts.push(length);
    length += text.data.length;
  }
  return { start, nodes, nodeStarts, length };
}

/**
 * 滚动正文里一个文本块的**布局几何**（与命中测试无关）。
 *
 * `top` 用滚动内容原点（`.rd-scroll-inner`）作为 0，因此可以直接和 `scrollTop`
 * 比大小 —— 这正是 Kotlin `chunkTopYs[gb]` 的坐标系。
 */
interface BlockGeometry {
  /** 块元素（`scrollReaderBlocks` 的 DOM 对应物）。 */
  readonly element: HTMLElement;
  /** 块在章节原文里的起点（`data-reader-block-start`）。 */
  readonly start: number;
  /** 块内文本总长（= 块元素纯文本长度）。 */
  readonly length: number;
  /** 块元素顶边在**滚动内容**里的 y。 */
  readonly top: number;
}

/** 滚动内容原点：`.rd-scroll-inner`（越界跟手时带 `translateY`，必须一起扣掉）。 */
function scrollContentOrigin(viewport: HTMLElement): HTMLElement {
  return viewport.firstElementChild instanceof HTMLElement
    ? viewport.firstElementChild
    : viewport;
}

/**
 * 文本块列表 + 各自的顶边（按文档顺序），与 `scrollReaderBlocks` 的全局块序号一一对应。
 *
 * 只用**布局查询**（`getBoundingClientRect`），不碰 `elementFromPoint` /
 * `caretRangeFromPoint`，所以听书面板的遮罩 / 菜单浮层盖在正文上也不影响读数。
 */
function scrollBlockGeometries(viewport: HTMLElement): BlockGeometry[] {
  const originTop = scrollContentOrigin(viewport).getBoundingClientRect().top;
  const out: BlockGeometry[] = [];
  for (const element of viewport.querySelectorAll<HTMLElement>('.rd-body')) {
    const start = Number(element.dataset.readerBlockStart ?? '');
    if (!Number.isFinite(start)) continue;
    out.push({
      element,
      start,
      length: element.textContent?.length ?? 0,
      top: element.getBoundingClientRect().top - originTop,
    });
  }
  return out;
}

/**
 * 块内第 `local` 个字符所在行盒的顶边（相对块元素顶边）。
 *
 * 换行符 / 折叠空白没有自己的行盒（`getClientRects()` 为空），此时沿用前一个
 * 有行盒的字符 —— 与 Compose 把这些字符算在上一行末尾一致。行盒 top 随字符下标
 * 单调不减，所以 `visibleLineOffset` 可以在它上面做二分。
 */
function charLineTopAt(index: BlockTextIndex, local: number): number | null {
  const clamped = Math.max(0, Math.min(local, index.length - 1));
  const range = index.nodes[0]?.ownerDocument.createRange();
  if (range === undefined) return null;
  for (let probe = clamped; probe >= 0 && probe >= clamped - 64; probe -= 1) {
    // 找到 `probe` 落在哪个文本节点、节点内偏移是多少。
    let position = index.nodes.length - 1;
    while (position > 0 && (index.nodeStarts[position] ?? 0) > probe) position -= 1;
    const node = index.nodes[position];
    if (node === undefined) return null;
    const localInNode = probe - (index.nodeStarts[position] ?? 0);
    if (localInNode >= node.data.length) continue;
    range.setStart(node, localInNode);
    range.setEnd(node, Math.min(localInNode + 1, node.data.length));
    const rect = range.getClientRects()[0];
    if (rect !== undefined) return rect.top;
  }
  return null;
}

/**
 * `TextLayoutResult.getLineStart(getLineForVerticalPosition(y))` 的 DOM 等价物：
 * 块内 y（相对块元素顶边）那一行的**行首**块内偏移。
 *
 * 两步：
 *   ① 在字符下标上二分，找最后一个行盒 top ≤ y 的字符（行盒 top 单调不减）；
 *   ② 从它往回走同一行（top 相同）的第一个字符 —— 即行首。
 *
 * 全部是 `Range.getClientRects()` 布局查询，O(log n) 次测量 + 一行内回退。
 * 拿不到任何行盒（jsdom / 尚未排版）时返回 `null`，由调用方回落到块首。
 */
function lineStartOffsetAt(element: HTMLElement, y: number): number | null {
  const index = blockTextIndex(element, 0);
  if (index.length === 0) return null;
  const blockTop = element.getBoundingClientRect().top;
  const topAt = (local: number): number | null => {
    const top = charLineTopAt(index, local);
    return top === null ? null : top - blockTop;
  };
  const first = topAt(0);
  if (first === null) return null;
  // `y` 在块首之上：算第 1 行。
  if (y < first) return 0;
  let low = 0;
  let high = index.length - 1;
  let hit = 0;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const top = topAt(mid);
    // 没有行盒的探测点（理论上被 charLineTopAt 吃掉了）按「还在上一行」处理。
    if (top === null || top <= y) {
      hit = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const lineTop = topAt(hit);
  if (lineTop === null) return 0;
  let start = hit;
  while (start > 0) {
    const previous = topAt(start - 1);
    if (previous === null || Math.abs(previous - lineTop) > 1) break;
    start -= 1;
  }
  return start;
}

/**
 * ReaderScreen.kt:1526-1535 `readingOffset()` 的滚动档：视口顶那一行的行首偏移。
 *
 * ```kotlin
 * val viewportTop = scrollState.value - listeningBodyTop
 * val block = chunkTextLayouts.keys.filter { (chunkTopYs[it] ?: MAX) <= viewportTop }.maxOrNull() ?: return 0
 * val localY = viewportTop - (chunkTopYs[block] ?: return 0)
 * return (scrollBlockOffsets.getOrNull(block) ?: 0) + layout.getLineStart(layout.getLineForVerticalPosition(localY))
 * ```
 *
 * `viewportTop` 就是 `scrollTop`：DOM 侧的块 `top` 已经相对滚动内容原点，
 * 等价于 Kotlin 的 `chunkTopYs`（`listeningBodyTop` 只是把正文原点折算进同一坐标系）。
 *
 * 回落：
 *   · 视口顶在第一个块之上（只露出章标题）→ 取第一个块（Kotlin 的 `maxOrNull()`
 *     此时为 `null` → `return 0`；正文首块起点同样是 0，语义一致，且首块起点不为 0
 *     时也不会把读者送回章首）；
 *   · 完全没有块几何（jsdom / 未排版）→ `null`，调用方回落到 `currentCharOffset`。
 */
function visibleLineOffset(viewport: HTMLElement): number | null {
  const blocks = scrollBlockGeometries(viewport);
  if (blocks.length === 0) return null;
  const viewportTop = viewport.scrollTop;
  let target = blocks[0] as BlockGeometry;
  for (const block of blocks) {
    if (block.top <= viewportTop) target = block;
    else break;
  }
  const local = lineStartOffsetAt(target.element, viewportTop - target.top);
  if (local === null) return target.start;
  return target.start + Math.max(0, Math.min(local, Math.max(target.length - 1, 0)));
}

/** 文本块列表（按文档顺序），与 `scrollReaderBlocks` 的全局块序号一一对应。 */
function scrollTextBlocks(viewport: HTMLElement): HTMLElement[] {
  return Array.from(viewport.querySelectorAll<HTMLElement>('.rd-body'));
}

/**
 * ReaderScreen.kt:1603-1621 `revealTextOffset(offset, follow)` 的滚动档：
 * 找到偏移所在的文本块与行，把该行滚到视口 1/5 处。
 *
 * @returns `false` = 目标块还没渲染（跨章重挂时为常态），调用方下一帧再试。
 */
function revealScrollOffset(viewport: HTMLElement, offset: number, alignTop = false): boolean {
  const blocks = scrollTextBlocks(viewport);
  if (blocks.length === 0) return false;
  let target: HTMLElement | null = null;
  let local = 0;
  for (const block of blocks) {
    const start = Number(block.dataset.readerBlockStart ?? '');
    if (!Number.isFinite(start)) continue;
    const length = block.textContent?.length ?? 0;
    // 末块兼容「偏移正好越过块尾」的边界（Kotlin 用 `coerceIn(0, text.length - 1)`）。
    if (offset >= start && (offset < start + length || block === blocks[blocks.length - 1])) {
      target = block;
      local = Math.max(0, Math.min(offset - start, Math.max(length - 1, 0)));
      break;
    }
  }
  if (target === null) return false;
  const index = blockTextIndex(target, Number(target.dataset.readerBlockStart ?? '0'));
  let node: Text | null = null;
  let nodeOffset = 0;
  for (let position = index.nodes.length - 1; position >= 0; position -= 1) {
    const start = index.nodeStarts[position] ?? 0;
    if (start <= local) {
      node = index.nodes[position] ?? null;
      nodeOffset = local - start;
      break;
    }
  }
  if (node === null || node.data.length === 0) return false;
  const range = target.ownerDocument.createRange();
  const clamped = Math.max(0, Math.min(nodeOffset, node.data.length - 1));
  range.setStart(node, clamped);
  range.setEnd(node, Math.min(clamped + 1, node.data.length));
  const rects = range.getClientRects();
  const line = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
  if (line === undefined) return false;
  // 行盒相对**滚动内容原点**的距离（不是相对视口）：`.rd-scroll-inner` 在越界跟手时带
  // `translateY`，用它的 rect 当原点可以把这个位移一起扣掉，算出的仍是内容坐标。
  const origin = viewport.firstElementChild ?? viewport;
  const y = line.top - origin.getBoundingClientRect().top;
  // Kotlin: `if (!follow || y < value || y >= value + viewport * .75f) scrollTo(...)` ——
  // 目标行已经在视口上方 3/4 区间内就**不动**，否则把行放到 1/5 高度处。
  if (!alignTop && y >= viewport.scrollTop && y < viewport.scrollTop + viewport.clientHeight * 0.75) return true;
  const max = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  scrollElementTo(viewport, {
    top: Math.min(Math.max(0, Math.round(alignTop ? y : y - viewport.clientHeight / 5)), max),
  });
  return true;
}

// ═════════════════════════════════════════════════════════════════════════════
// Presentational primitives
// ═════════════════════════════════════════════════════════════════════════════

/** Material `Icons.Filled.*` 的文本字形替身（本项目无图标字体）. */
function Glyph(props: { name: string; size?: number }): ReactNode {
  const size = props.size ?? 20;
  return (
    <span
      className="rd-glyph"
      style={{ fontSize: `${size}px`, lineHeight: `${size}px` }}
      aria-hidden="true"
    >
      {props.name}
    </span>
  );
}

/** ReaderScreen.kt:1906 — `remember(showBars) { SimpleDateFormat("HH:mm").format(Date()) }`. */
function HeaderClock(props: { resetKey: boolean }): ReactNode {
  const [text] = useState(() => formatClockHHmm(new Date()));
  void props.resetKey;
  return <span>{text}</span>;
}

/** ReaderScreen.kt:1884-1912 — 常驻占位版页眉（章节标题 + 时钟，菜单开合只切透明度）. */
function ReaderOverlayHeader(props: { title: string; hidden: boolean }): ReactNode {
  return (
    <div className={props.hidden ? 'rd-overlay-row rd-overlay-row--hidden' : 'rd-overlay-row'}>
      <span className="rd-overlay-title">{props.title}</span>
      <span className="rd-overlay-clock">
        <HeaderClock resetKey={props.hidden} />
      </span>
    </div>
  );
}

/** ReaderScreen.kt:2794-2832 — 常驻占位版页脚（页码进度 + 全书百分比）. */
function ReaderOverlayFooter(props: {
  progressText: string;
  percentText: string;
  hidden: boolean;
}): ReactNode {
  return (
    <div className={props.hidden ? 'rd-overlay-row rd-overlay-row--hidden' : 'rd-overlay-row'}>
      <span className="rd-overlay-title">{props.progressText}</span>
      <span className="rd-overlay-clock">{props.percentText}</span>
    </div>
  );
}

/** ReaderScreen.kt:4614-4696 BookmarkHangingRibbon — 20×34dp，V 缺口 8dp. */
function BookmarkRibbon(): ReactNode {
  return (
    <svg className="rd-ribbon" width="20" height="34" viewBox="0 0 20 34" role="img" aria-label={tr('书签')}>
      <defs>
        <linearGradient id="rd-ribbon-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={MINT_GOLD} />
          <stop offset="50%" stopColor="#FFB300" />
          <stop offset="100%" stopColor="#E65100" />
        </linearGradient>
      </defs>
      <path
        d="M0 0 H20 V34 L10 26 L0 34 Z"
        fill="url(#rd-ribbon-grad)"
        stroke="rgba(255,255,255,0.6)"
        strokeWidth="1"
      />
    </svg>
  );
}

/** ReaderScreen.kt:2645-2764 — 滚动模式越界切章提示 chip. */
function PullSwitchChip(props: { direction: number; progress: number }): ReactNode {
  if (props.direction === 0) return null;
  const isNext = props.direction === 1;
  return (
    <div className={isNext ? 'rd-pull-chip rd-pull-chip--bottom' : 'rd-pull-chip rd-pull-chip--top'}>
      <div className="rd-pull-chip-inner">
        <div className="rd-pull-chip-row">
          <Glyph name={isNext ? '↑' : '↓'} size={16} />
          <span>{pullHintText(props.progress, isNext)}</span>
        </div>
        <div className="rd-pull-chip-bar">
          <div className="rd-pull-chip-fill" style={{ width: `${props.progress * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

/** ReaderScreen.kt:2967-3006 — 返回上次处. */
function ReturnChip(props: { onClick: () => void }): ReactNode {
  return (
    <div className="rd-return-chip">
      <button type="button" className="rd-return-chip-body" onClick={props.onClick}>
        <Glyph name="↶" />
        <span>{tr('返回上次处')}</span>
      </button>
    </div>
  );
}

/** ReaderScreen.kt:3018-3066 — 自动滚屏指示器. */
function AutoScrollPill(props: { onStop: () => void }): ReactNode {
  return (
    <div className="rd-autoscroll">
      <button type="button" className="rd-autoscroll-body" onClick={props.onStop}>
        <Glyph name="⇕" size={16} />
        <span>{tr('自动滚屏中 · 点击停止')}</span>
      </button>
    </div>
  );
}

/** ReaderScreen.kt:3072-3119 — 回到顶部. */
function BackToTopButton(props: { onClick: () => void }): ReactNode {
  return (
    <button type="button" className="rd-backtop" onClick={props.onClick} aria-label={tr('回到顶部')}>
      <Glyph name="⌃" size={22} />
    </button>
  );
}

/** ReaderScreen.kt:1828-1832 — CircularProgressIndicator. */
function ReaderLoading(): ReactNode {
  return (
    <div className="rd-loading">
      <div className="rd-spinner" role="progressbar" aria-label={tr('加载中')} />
    </div>
  );
}

/** ReaderScreen.kt:1813-1821 — 章节加载失败. */
function LoadErrorState(props: { message: string; onRetry: () => void }): ReactNode {
  return (
    <div className="rd-state">
      <p className="rd-state-message">{`章节加载失败：${props.message}`}</p>
      <button type="button" className="rd-text-btn" onClick={props.onRetry}>
        {tr('重试加载')}
      </button>
    </div>
  );
}

/** ReaderScreen.kt:1834-1854 — 该文件格式暂不支持阅读. */
function UnsupportedChapterState(): ReactNode {
  return (
    <div className="rd-state">
      <p className="rd-state-message">
        {tr('该文件格式暂不支持阅读（KFX / DJVU / DOC / RTF / CHM 等）\n请导入 EPUB、PDF、TXT 或漫画格式')}
      </p>
    </div>
  );
}

/** ReaderScreen.kt:1856-1859 — 本章暂无正文. */
function EmptyChapterState(): ReactNode {
  return (
    <div className="rd-state">
      <p className="rd-state-message">{tr('本章暂无正文')}</p>
    </div>
  );
}

/** ReaderScreen.kt:1142-1216 — 共享封面转场层（封面淡成水印，正文从右侧滑入）. */
function ReaderCoverLayer(props: { coverUri: string | null; started: boolean }): ReactNode {
  if (props.coverUri === null || props.coverUri.length === 0) return null;
  return (
    <img
      className={props.started ? 'rd-cover rd-cover--settled' : 'rd-cover'}
      src={props.coverUri}
      alt="Shared Cover"
      draggable={false}
    />
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Inline image
// ═════════════════════════════════════════════════════════════════════════════

/** NovelInlineImages.kt:293-331 `NovelInlineImage` → `<img>`. */
function InlineImage(props: { path: string; onTap: () => void; enabled: boolean }): ReactNode {
  const [src, setSrc] = useState<string | null>(null);
  const [decodeDone, setDecodeDone] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void inlineImageDecoder.resolve(props.path).then((url) => {
      if (cancelled) return;
      setSrc(url);
      setDecodeDone(true);
    });
    return () => {
      cancelled = true;
    };
  }, [props.path]);
  return (
    <div
      className="rd-img-box"
      style={{ cursor: props.enabled ? 'pointer' : 'default' }}
      onClick={props.enabled ? props.onTap : undefined}
    >
      {src !== null ? (
        <img className="rd-img" src={src} alt={tr('插图')} draggable={false} />
      ) : decodeDone ? (
        <span className="rd-img-fail">{tr('图片读取失败')}</span>
      ) : null}
    </div>
  );
}

/** NovelInlineImages.kt:181-191 — 注册 / 注销插图的屏幕矩形. */
function useImageHitRegistration(args: {
  regId: string;
  path: string;
  pageKey: string | null;
  elementRef: RefObject<HTMLElement | null>;
  enabled: boolean;
}): void {
  const { regId, path, pageKey, elementRef, enabled } = args;
  useLayoutEffect(() => {
    if (!enabled) return;
    const register = (): void => {
      const el = elementRef.current;
      if (el === null) return;
      const box = el.getBoundingClientRect();
      imageHitRegistry.register(
        regId,
        path,
        { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        pageKey,
      );
    };
    register();
    window.addEventListener('resize', register);
    window.addEventListener('orientationchange', register);
    return () => {
      window.removeEventListener('resize', register);
      window.removeEventListener('orientationchange', register);
      imageHitRegistry.unregister(regId);
    };
  }, [regId, path, pageKey, elementRef, enabled]);
}

// ═════════════════════════════════════════════════════════════════════════════
// RenderSinglePage
// ═════════════════════════════════════════════════════════════════════════════

/**
 * ReaderScreen.kt:4822-4834 `annotatedBlock` / 2314-2327 滚动文本块的等价实现。
 *
 * 一层 span 同时承载：行内格式（`bookSpans`）、批注 `marks`、搜索命中
 * （`.rd-search-hl`）与朗读段 `spoken`。四者的区间先拆成并集边界，每个切片独立决定
 * 「底色 / 下划线 / 字重 / 朗读高亮」，所以朗读高亮与搜索命中、批注可以**同时**出现在
 * 同一段文字上而互不覆盖。
 *
 * 对齐 Kotlin 的叠加顺序 `addBookSpans → addReaderMarks → addListeningHighlight → 搜索高亮`：
 * 批注底色走 `backgroundColor`，朗读底色走 `data-listening` 的独立背景层（见 reader.css），
 * 搜索命中仍走 `.rd-search-hl` 类样式 —— 三者叠在同一 span 上互不吞掉。
 */
function readerTextRuns(
  text: string,
  offset: number,
  spans: readonly BookTextSpan[],
  marks: readonly ReaderMark[],
  query: string | null,
  spoken: SpokenParagraph | null = null,
): ReactNode {
  const formatting = bookSpanRanges(spans, offset, text.length);
  const clipped = addReaderMarks(marks, offset, text.length);
  // ReaderScreen.kt:4826 `spokenParagraph?.let { addListeningHighlight(it, offset, text.length, …) }`
  const listening = spoken === null ? null : addListeningHighlight(spoken, offset, text.length);
  let start = 0;
  return splitByHighlights(text, query).flatMap(({ text: piece, hit }) => {
    const end = start + piece.length;
    const ranges = clipped.filter((mark) => mark.start < end && mark.end > start);
    const styles = formatting.filter((span) => span.start < end && span.end > start);
    const stops = [start, ...new Set([
      ...ranges.flatMap((range) => [range.start, range.end]),
      ...styles.flatMap((span) => [span.start, span.end]),
      ...(listening === null ? [] : [listening.start, listening.end]),
    ].filter((point) => point > start && point < end))].sort((a, b) => a - b);
    start = end;
    return stops.map((from, index) => {
      const to = stops[index + 1] ?? end;
      const covering = ranges.filter((mark) => mark.start <= from && mark.end > from);
      const underline = covering.some((mark) => mark.underline);
      const flags = styles.find((span) => span.start <= from && span.end > from)?.style ?? 0;
      const fill = covering.find((mark) => !mark.underline);
      const rgb = fill ? `#${(fill.color & 0xffffff).toString(16).padStart(6, '0')}4d` : undefined;
      // 朗读段是半开区间；块内可见部分已在 addListeningHighlight 里 coerce 过。
      const speaking = listening !== null && listening.start <= from && listening.end > from;
      const Tag = hit ? 'mark' : 'span';
      return <Tag key={from} className={hit ? 'rd-search-hl' : undefined}
        data-book-style={flags || undefined}
        data-reader-mark={covering.length ? (underline ? 'underline' : 'highlight') : undefined}
        data-reader-mark-start={covering.length ? offset + from : undefined}
        data-listening={speaking ? 'spoken' : undefined}
        style={{
          ...horizontalBookSpanCss(flags, underline),
          backgroundColor: hit ? undefined : rgb,

        }}>
        {text.slice(from, to)}
      </Tag>
    });
  });
}

/** ReaderScreen.kt:4956-5002 — 单页内的一个块. */
function PageBlock(props: {
  entry: PageBlockEntry;
  blockIndex: number;
  pageKey: string | null;
  fontFamily: string;
  fontSizePx: number;
  lineHeightPx: number;
  textColor: string;
  highlightQuery: string | null;
  marks: readonly ReaderMark[];
  spans: readonly BookTextSpan[];
  registerImageHit: boolean;
  interactive: boolean;
  onImageClick: (path: string) => void;
  /**
   * ReaderScreen.kt:4854-4866 —— `blockOffset`（本块在**章节原文**里的起点）。
   * 翻页槽位里由 `pageAnchors.startOf(activeSubPageIndex)` 起步逐块累加 `block.raw.length`。
   */
  blockOffset: number;
  /** ReaderScreen.kt:4864 `readerTextLongPress(block.text, offset, …, onSelect)` 的 `onSelect`。 */
  onSelect: ((selection: ReaderTextSelection) => void) | null;
  /** ReaderScreen.kt:4747 `spokenParagraph` —— 当前朗读段（含原文区间），无朗读时 `null`。 */
  spoken: SpokenParagraph | null;
}): ReactNode {
  // ReaderScreen.kt:4962-4964 — 稳定随机串注册 id；React 侧用 useId()（规则 8）
  const instanceId = useId();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const regId = `img_${String(props.blockIndex)}_${instanceId}`;

  useImageHitRegistration({
    regId,
    path: props.entry.path,
    pageKey: props.registerImageHit ? props.pageKey : null,
    elementRef: boxRef,
    enabled: props.registerImageHit && props.entry.block.kind === 'image',
  });

  if (props.entry.block.kind === 'image') {
    // ReaderScreen.kt:4971 — `height(block.heightPx.toDp())`，displaySize 已按
    // maxImageHeightPx 收敛，这里不再二次 clamp（Kotlin 也没有）。
    return (
      <div className="rd-img-holder" ref={boxRef} style={{ height: `${props.entry.heightPx}px` }}>
        <InlineImage
          path={props.entry.path}
          onTap={() => props.onImageClick(props.entry.path)}
          enabled={props.interactive}
        />
      </div>
    );
  }

  return (
    <LongPressTextBlock
      text={props.entry.block.text}
      offset={props.blockOffset}
      onSelect={props.onSelect}
      style={{
        fontFamily: props.fontFamily,
        fontSize: `${props.fontSizePx}px`,
        lineHeight: `${props.lineHeightPx}px`,
        color: withAlpha(props.textColor, 0.92),
      }}
    >
      {readerTextRuns(
        props.entry.block.text,
        props.blockOffset,
        props.spans,
        props.marks,
        props.highlightQuery,
        props.spoken,
      )}
    </LongPressTextBlock>
  );
}

/**
 * ReaderScreen.kt:4854-4866 `BasicText(…).readerTextLongPress(block.text, offset, …, onSelect)`
 * 的 DOM 宿主。
 *
 * 为什么要这层薄壳：`useReaderTextLongPress` 是 hook，不能条件调用；而
 * `onSelect === null` 时 Kotlin 是「原样返回 `this`，不挂手势」——
 * hook 内部用「返回空 handlers」表达同一语义（见 `useReaderTextLongPress` L157-163）。
 */
function LongPressTextBlock(props: {
  text: string;
  offset: number;
  onSelect: ((selection: ReaderTextSelection) => void) | null;
  style: CSSProperties;
  children: ReactNode;
}): ReactNode {
  const handlers = useReaderTextLongPress({
    text: props.text,
    offset: props.offset,
    onSelect: props.onSelect,
  });
  return (
    <div className="rd-text" style={props.style} {...handlers}>
      {props.children}
    </div>
  );
}

/** ReaderScreen.kt:4838-5009 `RenderSinglePage`. */
function SinglePage(props: {
  pageIndex: number;
  pageText: string;
  chapterTitle: string | null;
  bg: string;
  textColor: string;
  fontFamily: string;
  fontSizePx: number;
  lineHeightPx: number;
  titleReservePx: number;
  marginHorizontal: number;
  contentWidthPx: number;
  maxImageHeightPx: number;
  highlightQuery: string | null;
  marks: readonly ReaderMark[];
  spans: readonly BookTextSpan[];
  registerImageHit: boolean;
  interactive: boolean;
  onImageClick: (path: string) => void;
  /**
   * ReaderScreen.kt:2418 `pageOffset = pageAnchors.startOf(activeSubPageIndex)` /
   * L2470 / L2592 的相邻页 —— 本页首块在**章节原文**里的起始偏移。
   */
  pageOffset: number;
  /** ReaderScreen.kt:4864 的 `onSelect`；相邻页与缩略图传 `null`（`interactive = false`）。 */
  onSelect: ((selection: ReaderTextSelection) => void) | null;
  /** ReaderScreen.kt:2423 `spokenParagraph = listeningHighlight`（相邻页不传 → 不高亮）。 */
  spoken: SpokenParagraph | null;
}): ReactNode {
  // ReaderScreen.kt:4879-4883 — 本页成为「当前页」时更新命中表的页标识
  const { registerImageHit, pageText } = props;
  useEffect(() => {
    if (!registerImageHit) return;
    imageHitRegistry.setActivePage(pageText);
  }, [registerImageHit, pageText]);

  const entries = useMemo(
    () => pageBlocks(pageText, props.contentWidthPx, props.maxImageHeightPx),
    [pageText, props.contentWidthPx, props.maxImageHeightPx],
  );

  /**
   * ReaderScreen.kt:4853-4856 —— `var blockOffset = pageOffset` 逐块累加 `block.raw.length`。
   *
   * 这块前缀和必须在渲染期算（`useMemo`），不能等到长按时从 DOM 反推：
   * 长按回调里只有 `block.text`，没有「本块之前还有多少字符」。
   */
  const blockOffsets = useMemo(() => {
    const out: number[] = [];
    let offset = props.pageOffset;
    for (const entry of entries) {
      out.push(offset);
      offset += entry.block.kind === 'image' ? entry.block.raw.length : entry.block.text.length;
    }
    return out;
  }, [entries, props.pageOffset]);

  return (
    <div
      className="rd-page"
      style={{
        background: props.bg,
        padding: `${PAGE_VERTICAL_PADDING_DP}px ${props.marginHorizontal}px`,
      }}
    >
      {props.pageIndex === 0 && props.chapterTitle !== null && props.chapterTitle.length > 0 ? (
        <div
          className="rd-page-title-box"
          style={{ height: `${props.titleReservePx}px`, color: props.textColor }}
        >
          <div className="rd-page-title">{props.chapterTitle}</div>
        </div>
      ) : null}
      <div className="rd-page-body" style={{ paddingBottom: `${PAGE_TEXT_BOTTOM_PADDING_DP}px` }}>
        {entries.map((entry, index) => (
          <PageBlock
            key={`b${String(index)}`}
            entry={entry}
            blockIndex={index}
            pageKey={pageText}
            fontFamily={props.fontFamily}
            fontSizePx={props.fontSizePx}
            lineHeightPx={props.lineHeightPx}
            textColor={props.textColor}
            highlightQuery={props.highlightQuery}
            marks={props.marks}
            spans={props.spans}
            registerImageHit={props.registerImageHit}
            interactive={props.interactive}
            onImageClick={props.onImageClick}
            blockOffset={blockOffsets[index] ?? props.pageOffset}
            onSelect={props.onSelect}
            spoken={props.spoken}
          />
        ))}
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Scroll mode blocks
// ═════════════════════════════════════════════════════════════════════════════

/** ReaderScreen.kt:2152-2180 — 滚动模式文本块（含搜索高亮 + 位置注册）. */
function ScrollTextBlock(props: {
  text: string;
  /** ReaderScreen.kt:2328 `scrollBlockOffsets.getOrElse(gb) { 0 }`。 */
  offset: number;
  globalBlockIndex: number;
  highlightQuery: string | null;
  marks: readonly ReaderMark[];
  spans: readonly BookTextSpan[];
  fontFamily: string;
  fontSizePx: number;
  lineHeightPx: number;
  textColor: string;
  onSelect: ((selection: ReaderTextSelection) => void) | null;
  onGeometry: (blockIndex: number, topY: number) => void;
  /** ReaderScreen.kt:2314 `if (listeningHighlight != null) addListeningHighlight(...)`。 */
  spoken: SpokenParagraph | null;
}): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const { globalBlockIndex, onGeometry } = props;
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const apply = (): void => {
      onGeometry(globalBlockIndex, el.offsetTop);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [globalBlockIndex, onGeometry]);
  const handlers = useReaderTextLongPress({
    text: props.text,
    offset: props.offset,
    onSelect: props.onSelect,
  });
  return (
    <div
      className="rd-body"
      ref={ref}
      /* `readingOffset()` / `revealScrollOffset()` 靠它把 DOM 位置换算回章节偏移。 */
      data-reader-block-start={props.offset}
      style={{
        fontFamily: props.fontFamily,
        fontSize: `${props.fontSizePx}px`,
        lineHeight: `${props.lineHeightPx}px`,
        color: withAlpha(props.textColor, 0.92),
      }}
      {...handlers}
    >
      {readerTextRuns(
        props.text,
        props.offset,
        props.spans,
        props.marks,
        props.highlightQuery,
        props.spoken,
      )}
    </div>
  );
}

/** ReaderScreen.kt:2136-2150 — 滚动模式图片块. */
function ScrollImageBlock(props: {
  path: string;
  heightPx: number;
  globalBlockIndex: number;
  onTap: (path: string) => void;
  onGeometry: (blockIndex: number, topY: number) => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const { globalBlockIndex, onGeometry } = props;
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const apply = (): void => {
      onGeometry(globalBlockIndex, el.offsetTop);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [globalBlockIndex, onGeometry]);
  return (
    <div className="rd-img-holder" ref={ref} style={{ height: `${props.heightPx}px` }}>
      <InlineImage path={props.path} onTap={() => props.onTap(props.path)} enabled />
    </div>
  );
}

/** ReaderScreen.kt:2121-2184 — 滚动正文块序列（全局块序号跨 chunk 累计）. */
function ScrollBlockSequence(props: {
  rows: readonly ScrollReaderBlock[];
  highlightQuery: string | null;
  marks: readonly ReaderMark[];
  spans: readonly BookTextSpan[];
  highlightBlockIndex: number;
  fontFamily: string;
  fontSizePx: number;
  lineHeightPx: number;
  textColor: string;
  onImageTap: (path: string) => void;
  onSelect: ((selection: ReaderTextSelection) => void) | null;
  onGeometry: (blockIndex: number, topY: number) => void;
  /** 同一章内所有块共用一段朗读区间，`addListeningHighlight` 负责裁到各块。 */
  spoken: SpokenParagraph | null;
}): ReactNode {
  return (
    <>
      {props.rows.map((row) =>
        row.block.kind === 'image' ? (
          <ScrollImageBlock
            key={`g${String(row.index)}`}
            path={row.path}
            heightPx={row.heightPx}
            globalBlockIndex={row.index}
            onTap={props.onImageTap}
            onGeometry={props.onGeometry}
          />
        ) : (
          <ScrollTextBlock
            key={`g${String(row.index)}`}
            text={row.block.text}
            offset={row.start}
            globalBlockIndex={row.index}
            highlightQuery={row.index === props.highlightBlockIndex ? props.highlightQuery : null}
            marks={props.marks}
            spans={props.spans}
            fontFamily={props.fontFamily}
            fontSizePx={props.fontSizePx}
            lineHeightPx={props.lineHeightPx}
            textColor={props.textColor}
            onSelect={props.onSelect}
            onGeometry={props.onGeometry}
            spoken={props.spoken}
          />
        ),
      )}
    </>
  );
}

/** ReaderScreen.kt:2078-2216 — 滚动档 currentSlot 的内容（不含手势容器）. */
function ScrollChapter(props: {
  chapterTitle: string;
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
  rows: readonly ScrollReaderBlock[];
  highlightQuery: string | null;
  marks: readonly ReaderMark[];
  spans: readonly BookTextSpan[];
  highlightBlockIndex: number;
  fontFamily: string;
  fontSizePx: number;
  lineHeightPx: number;
  textColor: string;
  onImageTap: (path: string) => void;
  onSelect: ((selection: ReaderTextSelection) => void) | null;
  onGeometry: (blockIndex: number, topY: number) => void;
  spoken: SpokenParagraph | null;
}): ReactNode {
  return (
    <>
      {props.hasPrevChapter ? (
        <p className="rd-pull-hint">{tr('↓ 已到本章开头 · 继续下拉返回上一章')}</p>
      ) : null}
      <h2 className="rd-chapter-heading">{props.chapterTitle}</h2>
      <ScrollBlockSequence
        rows={props.rows}
        highlightQuery={props.highlightQuery}
        marks={props.marks}
        spans={props.spans}
        highlightBlockIndex={props.highlightBlockIndex}
        fontFamily={props.fontFamily}
        fontSizePx={props.fontSizePx}
        lineHeightPx={props.lineHeightPx}
        textColor={props.textColor}
        onImageTap={props.onImageTap}
        onSelect={props.onSelect}
        onGeometry={props.onGeometry}
        spoken={props.spoken}
      />
      <div className="rd-spacer-20" />
      <p className="rd-chapter-end">
        {props.hasNextChapter ? tr('—— 本章完 · 继续上滑进入下一章 ——') : tr('—— 全书完 ——')}
      </p>
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Page turn host
// ═════════════════════════════════════════════════════════════════════════════

interface PageTurnHostProps {
  mode: number;
  pageKey: string;
  currentSlot: ReactNode;
  nextSlot: ReactNode;
  prevSlot: ReactNode;
  menuVisible: boolean;
  isBookmarked: boolean;
  paperColor: string;
  onNextPage: () => void;
  onPrevPage: () => void;
  onClickCenter: () => void;
  onToggleBookmark: () => void;
  onLongPressCenter: () => void;
  onImageTapAt: (point: { x: number; y: number }) => boolean;
  touchZones: TouchZoneConfig;
  onTouchAction: (action: TouchAction) => void;
}

/**
 * ReaderScreen.kt:2498-2603 — `if (!isScrollMode && pageTurnMode == SIMULATE.id)
 * PageCurlReaderContainer(...) else PageTurnContainer(...)`.
 *
 * REVIEW-2026-10-06：此前本文件自带一套 `PageTurnHost` + `PageLayer` 的 DOM 重写，
 * 与 `src/ui/components/pageturn/*` 里已经逐行移植好的两个容器并存（后者根本没被引用），
 * 并且行为不同：
 *   ① COVER 档把 `current` 与 `prev` 两层套了同一个 `translateX(p·100%)`
 *      （Kotlin CoverPageTurnLayout:1017-1032 是 current=`p*0.15f`、prev=`p - widthPx`）；
 *   ② SIMULATE 档没有走 pagecurl 三页窗口，而是把 current / prev 一起 rotateY；
 *   ③ FADE 档同时点亮 next 与 prev 两层（Kotlin 每次只显示其中一层）。
 * 现按 Kotlin 的分派把 0 档交给 `PageCurlReaderContainer`、其余交给 `PageTurnContainer`，
 * 手势数学（touchSlop / 0.15w 阈值 / 0.35·0.65 点击区 / 80·160px 下拉书签 / 静置 1s）
 * 由这两个已移植组件承载，与 Kotlin 单一来源一致。
 */
export function PageTurnHost(props: PageTurnHostProps): ReactNode {
  if (props.mode === PAGE_TURN_SIMULATE) {
    return (
      <PageCurlReaderContainer
        currentContent={props.currentSlot}
        nextContent={props.nextSlot}
        prevContent={props.prevSlot}
        onNextPage={props.onNextPage}
        onPrevPage={props.onPrevPage}
        onClickCenter={props.onClickCenter}
        isCurrentBookmarked={props.isBookmarked}
        onToggleBookmark={props.onToggleBookmark}
        onLongPressCenter={props.onLongPressCenter}
        menuVisible={props.menuVisible}
        paperColor={props.paperColor}
        onImageTapAt={props.onImageTapAt}
        touchZones={props.touchZones}
        onTouchAction={props.onTouchAction}
      />
    );
  }
  return (
    <PageTurnContainer
      pageTurnMode={props.mode}
      pageKey={props.pageKey}
      menuVisible={props.menuVisible}
      currentContent={props.currentSlot}
      nextContent={props.nextSlot}
      prevContent={props.prevSlot}
      onNextPage={props.onNextPage}
      onPrevPage={props.onPrevPage}
      onClickCenter={props.onClickCenter}
      onClickLeft={props.onPrevPage}
      onClickRight={props.onNextPage}
      isBookmarked={props.isBookmarked}
      onToggleBookmark={props.onToggleBookmark}
      onLongPressCenter={props.onLongPressCenter}
      onImageTapAt={props.onImageTapAt}
      paperColor={props.paperColor}
      touchZones={props.touchZones}
      onTouchAction={props.onTouchAction}
    />
  );
}

// ═════════════════════════════════════════════════════════════════════════════

/**
 * REVIEW-2026-10-06：删掉了本文件里的“快速翻页”紧凑 DOM 改写（横向页条 + scroll-snap），
 * 改用 `src/ui/components/pageturn/PageScrubber.tsx` —— `PageScrubber.kt` 的逐行移植
 * （圆柱内壁等距刚体模型 / 串珠惯性吸附 / 两端橡皮筋 / 点击某页进入 / 取消收拢）。
 * 原注释声称“PageScrubber.kt 不在本次移植范围”，但 `PARITY_EXCEPTIONS.md` 里并没有
 * 对应豁免条目 —— 属于未登记的砍功能。现已按原样接回。
 */
// ═════════════════════════════════════════════════════════════════════════════
// PageScrubberOverlay —— 见 `src/ui/components/pageturn/PageScrubber.tsx`（PageScrubber.kt 移植）
// ═════════════════════════════════════════════════════════════════════════════
// Reader progress
// ═════════════════════════════════════════════════════════════════════════════

/** WenkuMotion.kt:505 — preview progress while dragging, then commit the selected position. */
function ReaderProgressSlider(props: {
  position: number;
  valueText: string;
  keyboardStep: number;
  disabled: boolean;
  onPositionChange: (pos: number) => void;
  onPositionChangeFinished: (pos: number | null) => void;
}): ReactNode {
  const dragging = useRef(false);
  const sliderStyle = { '--rd-slider-position': `${props.position * 100}%` } as CSSProperties;

  return (
    <div className="rd-chapter-slider" style={sliderStyle}>
      <input
        className="rd-chapter-slider-input"
        type="range"
        min={0}
        max={1000}
        step={1}
        value={Math.round(props.position * 1000)}
        disabled={props.disabled}
        aria-label={tr('本章进度')}
        aria-valuetext={props.valueText}
        onPointerDown={(event) => { dragging.current = event.isPrimary; }}
        onPointerUp={(event) => {
          if (!dragging.current) return;
          dragging.current = false;
          props.onPositionChangeFinished(event.currentTarget.valueAsNumber / 1000);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          props.onPositionChangeFinished(null);
        }}
        onBlur={() => {
          if (!dragging.current) return;
          dragging.current = false;
          props.onPositionChangeFinished(null);
        }}
        onChange={(event) => {
          const value = event.currentTarget.valueAsNumber / 1000;
          if (dragging.current) props.onPositionChange(value);
          else props.onPositionChangeFinished(value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowDown' &&
              event.key !== 'ArrowRight' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          const direction = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1;
          props.onPositionChangeFinished(Math.min(1, Math.max(0, props.position + direction * props.keyboardStep)));
        }}
      />
      <span className="rd-chapter-slider-track" aria-hidden="true">
        <span className="rd-chapter-slider-active" />
        <span className="rd-chapter-slider-inactive" />
        <span className="rd-chapter-slider-thumb" />
      </span>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Bars
// ═════════════════════════════════════════════════════════════════════════════

/** ReaderScreen.kt:3200-3393 — 顶栏. */
function ReaderTopBar(props: {
  chapterTitle: string;
  chapterCount: number;
  chapterIndex: number;
  barFg: string;
  barBg: string;
  barLine: string;
  bookmarked: boolean;
  ttsPlaying: boolean;
  autoScrolling: boolean;
  showMoreMenu: boolean;
  onBack: () => void;
  onToggleBookmark: () => void;
  onToggleTts: () => void;
  onOpenToc: () => void;
  onToggleMoreMenu: () => void;
  onSearch: () => void;
  onDictionary: () => void;
  onBookmarks: () => void;
  onAutoScroll: () => void;
  onTypography: () => void;
}): ReactNode {
  return (
    <div
      className="rd-top-bar"
      style={{ background: props.barBg, borderBottomColor: props.barLine, color: props.barFg }}
    >
      <div className="rd-bar-row">
        <button type="button" className="rd-icon-btn" onClick={props.onBack} aria-label={tr('返回')}>
          <WenkuIcon symbol="Back" size={22} />
        </button>
        <div className="rd-bar-text">
          <p className="rd-bar-title">{props.chapterTitle}</p>
          <p className="rd-bar-sub">{`${props.chapterIndex + 1}/${props.chapterCount} 章`}</p>
        </div>
        <button
          type="button"
          className="rd-icon-btn"
          onClick={props.onToggleBookmark}
          aria-label={tr('书签')}
          aria-pressed={props.bookmarked}
          style={{ color: props.bookmarked ? MINT_GOLD : props.barFg }}
        >
          <WenkuIcon symbol="Bookmark" active={props.bookmarked} size={22} />
        </button>
        <button
          type="button"
          className="rd-icon-btn"
          onClick={props.onToggleTts}
          aria-label={tr('听书')}
          style={{ color: props.ttsPlaying ? MINT_GOLD : props.barFg }}
        >
          <WenkuIcon symbol={props.ttsPlaying ? 'Volume' : 'Headphones'} active={props.ttsPlaying} size={22} />
        </button>
        <button type="button" className="rd-icon-btn" onClick={props.onOpenToc} aria-label={tr('目录')}>
          <WenkuIcon symbol="Contents" size={22} />
        </button>
        <div className="rd-menu-wrap">
          <button
            type="button"
            className="rd-icon-btn"
            onClick={props.onToggleMoreMenu}
            aria-label={tr('更多')}
            aria-expanded={props.showMoreMenu}
          >
            <WenkuIcon symbol="More" size={22} />
          </button>
          {props.showMoreMenu ? (
            <div className="rd-menu" role="menu">
              <button
                type="button"
                className="rd-menu-item"
                role="menuitem"
                onClick={() => {
                  props.onToggleMoreMenu();
                  props.onSearch();
                }}
              >
                <span className="rd-menu-item-icon">🔍</span>
                <span>{tr('全文搜索')}</span>
              </button>
              <button
                type="button"
                className="rd-menu-item"
                role="menuitem"
                onClick={() => {
                  props.onToggleMoreMenu();
                  props.onDictionary();
                }}
              >
                <span className="rd-menu-item-icon" aria-hidden="true">⌕</span>
                <span>{tr('词典查词')}</span>
              </button>
              <button
                type="button"
                className="rd-menu-item"
                role="menuitem"
                onClick={() => {
                  props.onToggleMoreMenu();
                  props.onBookmarks();
                }}
              >
                <span className="rd-menu-item-icon" style={{ color: MINT_PRIMARY }}>
                  🔖
                </span>
                <span>{tr('书签与批注')}</span>
              </button>
              <button
                type="button"
                className="rd-menu-item"
                role="menuitem"
                onClick={() => {
                  props.onToggleMoreMenu();
                  props.onAutoScroll();
                }}
              >
                <span
                  className="rd-menu-item-icon"
                  style={{ color: props.autoScrolling ? MINT_GOLD : undefined }}
                >
                  ⇕
                </span>
                <span>{props.autoScrolling ? tr('停止自动滚屏') : tr('自动滚屏')}</span>
              </button>
              <button
                type="button"
                className="rd-menu-item"
                role="menuitem"
                onClick={() => {
                  props.onToggleMoreMenu();
                  props.onTypography();
                }}
              >
                <span className="rd-menu-item-icon">⚙</span>
                <span>{tr('排版设置')}</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** ReaderScreen.kt:3399-3527 — chapter progress and listening capsules. */
function ReaderBottomBar(props: {
  barFg: string;
  barBg: string;
  barLine: string;
  isScrollMode: boolean;
  isVertical: boolean;
  charOffset: number;
  charCount: number;
  pageCount: number;
  pageIndex: number;
  chapterIndex: number;
  chapterCount: number;
  chapterTitle: string;
  scrollValue: number;
  scrollMaxValue: number;
  dragPos: number | null;
  ttsPlaying: boolean;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  onDragChange: (pos: number | null) => void;
  onPageSelected: (index: number) => void;
  onScrollSelected: (pos: number) => void;
  onVerticalSelected: (pos: number) => void;
  onToggleTts: () => void;
}): ReactNode {
  const canSlidePages = !props.isScrollMode && props.pageCount >= 2;
  const position = Math.min(1, Math.max(0, props.isScrollMode
    ? props.scrollValue / Math.max(props.scrollMaxValue, 1)
    : props.isVertical
      ? props.charOffset / Math.max(props.charCount, 1)
      : props.pageIndex / Math.max(props.pageCount - 1, 1)));
  const shown = props.dragPos ?? position;
  const valueText = props.isScrollMode || props.isVertical
    ? `${Math.trunc(shown * 100)}%`
    : `${Math.round(shown * Math.max(props.pageCount - 1, 1)) + 1} / ${Math.max(props.pageCount, 1)}`;

  let statusText: string;
  if (props.dragPos !== null && canSlidePages && !props.isVertical) {
    const targetPage = Math.min(
      Math.max(Math.round(props.dragPos * Math.max(props.pageCount - 1, 1)), 0),
      props.pageCount - 1,
    );
    statusText = `跳转 → 本章第 ${targetPage + 1}/${props.pageCount} 页`;
  } else if (props.dragPos !== null && (props.isScrollMode || props.isVertical)) {
    statusText = `跳转 → 本章 ${Math.trunc(props.dragPos * 100)}%`;
  } else if (props.chapterCount > 0) {
    statusText = `第 ${props.chapterIndex + 1} / ${props.chapterCount} 章 · ${props.chapterTitle}`;
  } else {
    statusText = `第 ${props.chapterIndex + 1} / ${props.chapterCount} 章`;
  }

  return (
    <div
      className="rd-bottom-bar"
      style={{
        '--rd-chrome-fill': props.barBg,
        '--rd-chrome-outline': props.barLine,
        color: props.barFg,
      } as CSSProperties}
    >
      <div className="rd-bottom-inner">
        <div className="rd-chapter-nav">
          <button
            type="button"
            className="rd-icon-btn"
            aria-label={tr('上一章')}
            disabled={props.chapterIndex <= 0}
            onClick={props.onPrevChapter}
          >
            <WenkuIcon symbol="Previous" size={22} />
          </button>
          <ReaderProgressSlider
            position={shown}
            valueText={valueText}
            keyboardStep={props.isScrollMode || props.isVertical ? 0.05 : 1 / Math.max(1, props.pageCount - 1)}
            disabled={!canSlidePages && !props.isScrollMode && !props.isVertical}
            onPositionChange={(pos) => props.onDragChange(pos)}
            onPositionChangeFinished={(pos) => {
              props.onDragChange(null);
              if (pos === null) return;
              if (props.isScrollMode) {
                props.onScrollSelected(pos);
                return;
              }
              if (props.isVertical) {
                props.onVerticalSelected(pos);
                return;
              }
              const target = Math.min(
                Math.max(Math.round(pos * Math.max(props.pageCount - 1, 1)), 0),
                props.pageCount - 1,
              );
              if (target !== props.pageIndex) props.onPageSelected(target);
            }}
          />
          <button
            type="button"
            className="rd-icon-btn"
            aria-label={tr('下一章')}
            disabled={props.chapterIndex >= props.chapterCount - 1}
            onClick={props.onNextChapter}
          >
            <WenkuIcon symbol="Next" size={22} />
          </button>
        </div>
        <div className="rd-progress-row">
          <span className="rd-progress-text">{statusText}</span>
          {props.ttsPlaying ? <span className="rd-reading-aloud">{tr('朗读中')}</span> : null}
          <button
            type="button"
            className="rd-icon-btn"
            aria-label={tr('听书模式')}
            onClick={props.onToggleTts}
            style={{ color: props.ttsPlaying ? MINT_GOLD : props.barFg }}
          >
            <WenkuIcon symbol={props.ttsPlaying ? 'Volume' : 'Headphones'} active={props.ttsPlaying} size={22} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sheets / dialogs
// ═════════════════════════════════════════════════════════════════════════════

/** ReaderScreen.kt:3704-3797 — 目录面板. */
function TocSheet(props: {
  chapters: ReadonlyArray<ChapterRow>;
  currentChapterIndex: number;
  onSelect: (chapterOrder: number) => void;
  onClose: () => void;
  onCheckUpdate: (() => void) | null;
}): ReactNode {
  const [filter, setFilter] = useState('');
  const filtered = useMemo(() => {
    if (filter.trim().length === 0) return props.chapters;
    const needle = filter.toLowerCase();
    return props.chapters.filter((chapter) => chapter.title.toLowerCase().includes(needle));
  }, [props.chapters, filter]);

  // ReaderScreen.kt:3678-3692 — 打开目录时自动定位到当前章节
  const { currentChapterIndex } = props;
  useEffect(() => {
    if (filter.trim().length > 0) return;
    const el = document.querySelector('.rd-toc-item--current');
    if (el instanceof HTMLElement) scrollElementIntoView(el, { block: 'center' });
  }, [filter, currentChapterIndex]);

  return (
    <div className="rd-sheet-backdrop" onClick={props.onClose}>
      <div className="rd-sheet" onClick={(event) => event.stopPropagation()}>
        <div className="rd-sheet-head">
          <h2 className="rd-sheet-title">{`目录 (${props.chapters.length}章)`}</h2>
          {props.onCheckUpdate === null ? null : (
            <button type="button" className="rd-text-btn" onClick={props.onCheckUpdate}>
              {tr('检查更新')}
            </button>
          )}
        </div>
        <div className="rd-spacer-12" />
        <input
          className="rd-field"
          type="search"
          value={filter}
          placeholder={tr('搜索章节...')}
          onChange={(event) => setFilter(event.target.value)}
        />
        <div className="rd-spacer-12" />
        <div className="rd-toc-list">
          {filtered.map((chapter) => {
            const isCurrent = chapter.chapterOrder === currentChapterIndex;
            return (
              <button
                type="button"
                key={`c${String(chapter.chapterOrder)}`}
                className={isCurrent ? 'rd-toc-item rd-toc-item--current' : 'rd-toc-item'}
                onClick={() => props.onSelect(chapter.chapterOrder)}
              >
                {chapter.title}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** ReaderScreen.kt:5019-5064 ReaderThemePreviewCard. */
function ThemePreviewCard(props: {
  name: string;
  bg: string;
  fg: string;
  selected: boolean;
  onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      className={props.selected ? 'rd-theme-card rd-theme-card--selected' : 'rd-theme-card'}
      style={{ background: props.bg, color: props.fg }}
      onClick={props.onClick}
      aria-pressed={props.selected}
    >
      <p className="rd-theme-sample">{tr('永远相信美好的\n事情正在发生')}</p>
      <span className="rd-theme-name">{props.name}</span>
      {props.selected ? (
        <span className="rd-theme-check" style={{ color: MINT_PRIMARY }}>
          ✓
        </span>
      ) : null}
    </button>
  );
}

/** ReaderScreen.kt:5071-5110 ReaderPageModeChip. */
function PageModeChip(props: { label: string; selected: boolean; onClick: () => void }): ReactNode {
  return (
    <button
      type="button"
      className={props.selected ? 'rd-mode-chip rd-mode-chip--selected' : 'rd-mode-chip'}
      onClick={props.onClick}
      aria-pressed={props.selected}
    >
      {props.selected ? <span>✓</span> : null}
      <span>{props.label}</span>
    </button>
  );
}

/** ReaderScreen.kt:5117-5154 ReaderFontOptionRow. */
function FontOptionRow(props: {
  name: string;
  sample: string;
  family: string;
  selected: boolean;
  onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      className={props.selected ? 'rd-font-row rd-font-row--selected' : 'rd-font-row'}
      onClick={props.onClick}
      aria-pressed={props.selected}
    >
      <span className="rd-font-icon">{props.selected ? '◉' : '○'}</span>
      <span className="rd-grow">
        <span className="rd-font-name" style={{ fontFamily: props.family }}>
          {props.name}
        </span>
        <span className="rd-font-sample" style={{ fontFamily: props.family }}>
          {props.sample}
        </span>
      </span>
    </button>
  );
}

const writingOptions = [
  { mode: 'auto', label: '随书籍' },
  { mode: 'horizontal-tb', label: '横排' },
  { mode: 'vertical-rl', label: '竖排' },
] as const;
type ReaderWritingChoice = typeof writingOptions[number]['mode'];

/** ReaderScreen.kt:3803-4163 — 阅读排版面板. */
function TypographySheet(props: {
  prefs: ReaderPrefs;
  customFontLoaded: boolean;
  customFontFamily: string;
  onChange: (patch: Partial<ReaderPrefs>) => void;
  onReset: () => void;
  onImportFont: () => void;
  onSelectMode: (mode: number) => void;
  writingPreference: string;
  onSelectWriting: (mode: ReaderWritingChoice) => void;
  /** ReaderScreen.kt:3564 —— 「自定义触控功能分区」入口。 */
  onOpenTouchZones: () => void;
  onClose: () => void;
}): ReactNode {
  const [fontPanelOpen, setFontPanelOpen] = useState(false);
  const fontName = readingFontName(props.prefs.fontFamilyIndex, props.customFontLoaded);
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(props.onClose);
  useEffect(() => {
    onCloseRef.current = props.onClose;
  }, [props.onClose]);

  /**
   * `BackHandler` / iOS 键盘 Escape → 关闭**最近**的一层覆盖层。
   *
   * 这个面板不 portal，挂在 `.rd-stage` 里，因此不能用全局「Escape 就关」：
   *   · 面板内再弹出的 `role="dialog"`（确认框等）先消费 Escape —— 焦点在其中时
   *     直接放行，等它关掉后下一次 Escape 才轮到本面板；
   *   · 若 DOM 里还有比本面板更晚挂载的 dialog（更近的一层），同样放行。
   * 都不满足时才关面板：只动 `showSettingsSheet`，阅读位置与「重置」按钮的既有语义不变。
   */
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const panel = panelRef.current;
      if (panel === null) return;
      const target = event.target;
      const nested =
        target instanceof Element
          ? target.closest<HTMLElement>('[role="dialog"]')
          : target instanceof Node
            ? (target.parentElement?.closest<HTMLElement>('[role="dialog"]') ?? null)
            : null;
      if (nested !== null && nested !== panel) return;
      // 只关最近的一层：后面还有别的 dialog 时留给它。
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
      if (dialogs.length > 0 && dialogs[dialogs.length - 1] !== panel) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="rd-sheet-backdrop" onClick={props.onClose}>
      <div
        ref={panelRef}
        className="rd-sheet rd-sheet--settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="rd-sheet-head">
          <Glyph name="⚙" size={22} />
          <h2 className="rd-sheet-title" id={titleId}>{tr('阅读排版')}</h2>
          <span className="rd-grow" />
          <button type="button" className="rd-text-btn" onClick={props.onReset}>
            {tr('重置')}
          </button>
          {/* ReaderScreen.kt:3731 —— `PullOutIconButton(Icons.Filled.Close, tr("关闭阅读排版"))` */}
          <button
            type="button"
            className="rd-icon-btn rd-sheet-close"
            aria-label={tr('关闭阅读排版')}
            onClick={props.onClose}
          >
            <WenkuIcon symbol="Close" size={20} />
          </button>
        </div>

        {/* ReaderScreen.kt:3563-3566 —— 自定义触控功能分区 */}
        <button
          type="button"
          className="rd-tonal-btn"
          style={{ width: '100%', justifyContent: 'center', marginBottom: 18 }}
          onClick={props.onOpenTouchZones}
        >
          <Glyph name="☝" size={18} />
          <span>{tr('自定义触控功能分区')}</span>
        </button>

        {/* 显 示 */}
        <div className="rd-group-label">{tr('显 示')}</div>
        <div className="rd-spacer-10" />
        <div className="rd-group">
          <div className="rd-row">
            <Glyph name="☀" size={16} />
            <span className="rd-label">{tr('亮度')}</span>
            <span className="rd-grow" />
            <span className="rd-value rd-value--gold">
              {`${Math.trunc(props.prefs.readerBrightness * 100)}%`}
            </span>
          </div>
          <LiquidSlider
            ariaLabel={tr('亮度')}
            min={0}
            max={1000}
            value={Math.round(brightnessToSlider(props.prefs.readerBrightness) * 1000)}
            onChange={(value) => props.onChange({ readerBrightness: brightnessFromSlider(value / 1000) })}
            startText={`${brightnessFromSlider(0) * 100}%`}
            endText={`${brightnessFromSlider(1) * 100}%`}
            bubbleText={`${Number((props.prefs.readerBrightness * 100).toFixed(2))}%`}
            bubbleSunk
          />
          <div className="rd-row rd-row--tall">
            <span className="rd-grow">
              <span className="rd-label rd-block">{tr('首行缩进')}</span>
              <span className="rd-sublabel rd-block">{tr('段落首行自动空两格')}</span>
            </span>
            <input
              type="checkbox"
              checked={props.prefs.firstLineIndent}
              onChange={(event) => props.onChange({ firstLineIndent: event.target.checked })}
              aria-label={tr('首行缩进')}
            />
          </div>
        </div>

        {/* 文 字 */}
        <div className="rd-spacer-18" />
        <div className="rd-group-label">{tr('文 字')}</div>
        <div className="rd-spacer-10" />
        <div className="rd-group">
          <div className="rd-row">
            <span className="rd-label">{tr('字号')}</span>
            <span className="rd-grow" />
            <span className="rd-stepper">
              <button
                type="button"
                className="rd-text-btn rd-text-btn--inline"
                disabled={props.prefs.fontSize <= 12}
                onClick={() => props.onChange({ fontSize: stepFontSizeDown(props.prefs.fontSize) })}
              >
                A−
              </button>
              <span className="rd-stepper-value">{String(Math.trunc(props.prefs.fontSize))}</span>
              <button
                type="button"
                className="rd-text-btn rd-text-btn--inline"
                disabled={props.prefs.fontSize >= 36}
                onClick={() => props.onChange({ fontSize: stepFontSizeUp(props.prefs.fontSize) })}
              >
                A+
              </button>
            </span>
          </div>
          <div className="rd-divider" />

          <button
            type="button"
            className="rd-row rd-row--font"
            onClick={() => setFontPanelOpen((prev) => !prev)}
          >
            <span className="rd-label">{tr('字体')}</span>
            <span className="rd-value rd-value--primary rd-grow rd-left">{fontName}</span>
            <Glyph name={fontPanelOpen ? '⌃' : '⌄'} size={20} />
          </button>
          {fontPanelOpen ? (
            <div className="rd-font-panel">
              {READING_FONT_FAMILIES.map((font) => (
                <FontOptionRow
                  key={`f${String(font.index)}`}
                  name={font.name}
                  sample={tr('永字八法，安静阅读 Aa 123')}
                  family={font.cssFamily}
                  selected={props.prefs.fontFamilyIndex === font.index}
                  onClick={() => props.onChange({ fontFamilyIndex: font.index })}
                />
              ))}
              <FontOptionRow
                name={tr('自定义字体')}
                sample={
                  props.customFontLoaded ? tr('已导入字体效果预览 Aa') : tr('选择 TTF 文件后可在此预览')
                }
                // ReaderScreen.kt:4019 — `customTypeface?.let { FontFamily(it) } ?: AppFonts.Default`
                family={props.customFontLoaded ? props.customFontFamily : NOTO_SANS_SC}
                selected={props.prefs.fontFamilyIndex === CUSTOM_FONT_INDEX && props.customFontLoaded}
                onClick={() => {
                  if (props.customFontLoaded) {
                    props.onChange({ fontFamilyIndex: CUSTOM_FONT_INDEX });
                  } else {
                    props.onImportFont();
                  }
                }}
              />
              {/* ReaderScreen.kt:4028-4041 — 「自定义字体」行的 trailing 插槽 */}
              <div className="rd-font-trailing">
                <button
                  type="button"
                  className="rd-text-btn"
                  style={{ color: MINT_PRIMARY, fontSize: 12 }}
                  onClick={props.onImportFont}
                >
                  {props.customFontLoaded ? tr('换字体') : tr('+导入')}
                </button>
              </div>
            </div>
          ) : null}
          <div className="rd-divider" />

          <div className="rd-row">
            <span className="rd-label">{tr('行间距')}</span>
            <span className="rd-grow" />
            <span className="rd-value rd-value--primary">{`${Math.trunc(props.prefs.lineHeight)} sp`}</span>
          </div>
          <LiquidSlider
            ariaLabel={tr('行间距')}
            min={0}
            max={1000}
            value={Math.round(lineHeightToSlider(props.prefs.lineHeight) * 1000)}
            onChange={(value) => props.onChange({ lineHeight: lineHeightFromSlider(value / 1000) })}
            startText={`${lineHeightFromSlider(0)} sp`}
            endText={`${lineHeightFromSlider(1)} sp`}
            bubbleText={`${Number(props.prefs.lineHeight.toFixed(2))} sp`}
            bubbleSunk
          />
          <div className="rd-row">
            <span className="rd-label">{tr('页边距')}</span>
            <span className="rd-grow" />
            <span className="rd-value rd-value--primary">{`${props.prefs.marginHorizontal} dp`}</span>
          </div>
          <LiquidSlider
            ariaLabel={tr('页边距')}
            min={marginFromSlider(0)}
            max={marginFromSlider(1)}
            step={1}
            value={props.prefs.marginHorizontal}
            onChange={(value) => props.onChange({ marginHorizontal: value })}
            startText={`${marginFromSlider(0)} dp`}
            endText={`${marginFromSlider(1)} dp`}
            bubbleText={`${props.prefs.marginHorizontal} dp`}
            bubbleSunk
          />
        </div>

        {/* 阅读主题 */}
        <div className="rd-spacer-18" />
        <div className="rd-group-label">{tr('阅读主题')}</div>
        <div className="rd-spacer-10" />
        <div className="rd-theme-grid">
          <div className="rd-theme-row">
            {READER_THEME_PREVIEWS.slice(0, 3).map((preview) => (
              <ThemePreviewCard
                key={`t${String(preview.id)}`}
                name={preview.name}
                bg={preview.bg}
                fg={preview.fg}
                selected={props.prefs.readerTheme === preview.id}
                onClick={() => props.onChange({ readerTheme: preview.id })}
              />
            ))}
          </div>
          <div className="rd-theme-row">
            {READER_THEME_PREVIEWS.slice(3).map((preview) => (
              <ThemePreviewCard
                key={`t${String(preview.id)}`}
                name={preview.name}
                bg={preview.bg}
                fg={preview.fg}
                selected={props.prefs.readerTheme === preview.id}
                onClick={() => props.onChange({ readerTheme: preview.id })}
              />
            ))}
          </div>
        </div>

        <div className="rd-spacer-18" />
        <div className="rd-group-label">{tr('正文方向')}</div>
        <div className="rd-spacer-10" />
        <div className="rd-mode-row">
          {writingOptions.map(({ mode, label }) => (
            <PageModeChip
              key={mode}
              label={tr(label)}
              selected={props.writingPreference === mode}
              onClick={() => props.onSelectWriting(mode)}
            />
          ))}
        </div>

        {/* 翻 页 */}
        <div className="rd-spacer-18" />
        <div className="rd-group-label">{tr('翻 页')}</div>
        <div className="rd-spacer-10" />
        <div className="rd-mode-grid">
          <div className="rd-mode-row">
            {PAGE_TURN_TYPES.slice(0, 3).map((mode) => (
              <PageModeChip
                key={`m${String(mode.id)}`}
                label={pageTurnChipLabel(mode.title)}
                selected={props.prefs.pageTurnMode === mode.id}
                onClick={() => props.onSelectMode(mode.id)}
              />
            ))}
          </div>
          <div className="rd-mode-row">
            {PAGE_TURN_TYPES.slice(3).map((mode) => (
              <PageModeChip
                key={`m${String(mode.id)}`}
                label={pageTurnChipLabel(mode.title)}
                selected={props.prefs.pageTurnMode === mode.id}
                onClick={() => props.onSelectMode(mode.id)}
              />
            ))}
            <span className="rd-mode-spacer" />
          </div>
        </div>
        <div className="rd-spacer-10" />
      </div>
    </div>
  );
}

/** ReaderScreen.kt:4137-4238 — 本地书默认整书查找，章内查询仅在当前面板保留。 */
function SearchDialog(props: {
  chapter: ChapterRow | null;
  chapterIndex: number;
  keyword: string;
  searching: boolean;
  results: ReadonlyArray<SearchResultItem>;
  onKeywordChange: (keyword: string) => void;
  onSelectResult: (item: SearchResultItem, query: string) => void;
  onClose: () => void;
}): ReactNode {
  const { chapter, chapterIndex } = props;
  const field = useRef<HTMLInputElement>(null);
  const [scope, setScope] = useState<'chapter' | 'book'>('book');
  const [chapterQuery, setChapterQuery] = useState('');
  const [chapterMatches, setChapterMatches] = useState<{
    chapter: ChapterRow; chapterIndex: number; query: string; results: SearchResultItem[];
  } | null>(null);
  useEffect(() => {
    if (chapter === null || !chapterQuery.trim()) return;
    const timer = window.setTimeout(() => {
      const results = SearchLocator.buildResults([chapter], chapterQuery, () => chapterIndex, () => chapter.title);
      setChapterMatches({ chapter, chapterIndex, query: chapterQuery, results });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [chapter, chapterIndex, chapterQuery]);

  const local = scope === 'chapter';
  const keyword = local ? chapterQuery : props.keyword;
  const query = local ? chapterQuery : keyword.trim();
  const currentMatches = chapterMatches?.chapter === chapter && chapterMatches.chapterIndex === chapterIndex &&
    chapterMatches.query === query ? chapterMatches.results : null;
  const searching = local ? chapter !== null && currentMatches === null : props.searching;
  const results = local ? currentMatches ?? [] : props.results;
  return (
    <div className="rd-sheet-backdrop" onClick={props.onClose}>
      <div className="rd-sheet rd-sheet--search" role="dialog" aria-modal="true" aria-label={tr('查找')}
        onClick={(event) => event.stopPropagation()}>
        <div className="rd-sheet-head">
          <h2 className="rd-sheet-title">{tr('查找')}</h2>
          <span className="rd-grow" />
          <button type="button" className="rd-icon-btn rd-sheet-close" aria-label={tr('关闭查找')} onClick={props.onClose}>
            <WenkuIcon symbol="Close" size={20} />
          </button>
        </div>
        <SegmentedPillSelector<'chapter' | 'book'>
          options={[{ value: 'chapter', label: tr('章内查找') }, { value: 'book', label: tr('整书查找') }]}
          value={scope}
          onChange={(next) => { field.current?.blur(); setScope(next); }}
        />
        <input
          ref={field}
          className="rd-field"
          type="search"
          value={keyword}
          aria-label={local ? tr('章内查找') : tr('整书查找')}
          placeholder={tr('输入关键词...')}
          onChange={(event) => (local ? setChapterQuery : props.onKeywordChange)(event.target.value)}
        />
        {!query.trim() ? null : searching ? (
          <div className="rd-spinner" role="progressbar" aria-label={tr('加载中')} />
        ) : results.length === 0 ? (
          <p className="rd-empty">{tr('未找到匹配')}</p>
        ) : (
          <div className="rd-search-results" key={scope}>
            {results.map((item, index) => {
              const pieces = splitByHighlights(item.snippet, query);
              return (
                <button
                  type="button"
                  className="rd-search-card"
                  key={`r${String(index)}`}
                  onClick={() => props.onSelectResult(item, query)}
                >
                  <p className="rd-search-card-title">{item.chapterTitle}</p>
                  <p className="rd-search-card-snippet">
                    {pieces.map((piece, pieceIndex) =>
                      piece.hit ? (
                        <span className="rd-search-hit" key={`sh${String(pieceIndex)}`}>
                          {piece.text}
                        </span>
                      ) : (
                        <span key={`st${String(pieceIndex)}`}>{piece.text}</span>
                      ),
                    )}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** ReaderScreen.kt:4406-4534 — 定时休息提醒. */
function RestDialog(props: { restMinutes: number; onClose: () => void }): ReactNode {
  return (
    <div className="rd-dialog-backdrop" onClick={props.onClose}>
      <div className="rd-rest-card" onClick={(event) => event.stopPropagation()}>
        <div className="rd-rest-row">
          <div className="rd-rest-left">
            <Glyph name="⏲" size={28} />
            <span>
              <p className="rd-rest-title">{tr('定时休息提醒')}</p>
              <p className="rd-rest-body">
                {`已持续阅读 ${props.restMinutes} 分钟，建议远眺片刻！`}
              </p>
            </span>
          </div>
          <button type="button" className="rd-text-btn" onClick={props.onClose}>
            {tr('好的')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// NovelImageFullscreenViewer
// ═════════════════════════════════════════════════════════════════════════════

/**
 * reader/NovelImageFullscreenViewer.kt:46-172
 * ADAPTATION: `detectTransformGestures`（捏合缩放 + 拖动平移）→ Pointer Events +
 * `setPointerCapture` + 多指针 `Map<pointerId, {x, y}>`；
 * `graphicsLayer{scaleX/scaleY/translationX/translationY}` → CSS transform。
 */
function ImageFullscreenViewer(props: { path: string; onDismiss: () => void }): ReactNode {
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ lastDist: 0, lastX: 0, lastY: 0 });
  const latestScale = useRef(1);
  useEffect(() => {
    latestScale.current = scale;
  }, [scale]);

  useEffect(() => {
    let cancelled = false;
    void inlineImageDecoder.resolve(props.path).then((url) => {
      if (cancelled) return;
      setSrc(url);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [props.path]);

  return (
    <div className="rd-fullscreen" role="dialog" aria-label="插图全屏">
      <div
        className="rd-fullscreen-stage"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          gesture.current.lastX = event.clientX;
          gesture.current.lastY = event.clientY;
        }}
        onPointerMove={(event) => {
          if (!pointers.current.has(event.pointerId)) return;
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (pointers.current.size >= 2) {
            const points = [...pointers.current.values()];
            const pointA = points[0] ?? { x: 0, y: 0 };
            const pointB = points[1] ?? { x: 0, y: 0 };
            const dist = Math.hypot(pointB.x - pointA.x, pointB.y - pointA.y);
            if (gesture.current.lastDist > 0 && dist > 0) {
              setScale((prev) => Math.min(Math.max(prev * (dist / gesture.current.lastDist), 1), 6));
            }
            gesture.current.lastDist = dist;
            return;
          }
          const dx = event.clientX - gesture.current.lastX;
          const dy = event.clientY - gesture.current.lastY;
          gesture.current.lastX = event.clientX;
          gesture.current.lastY = event.clientY;
          if (latestScale.current > 1) setOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId);
          gesture.current.lastDist = 0;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId);
          gesture.current.lastDist = 0;
        }}
        onDoubleClick={() => {
          if (latestScale.current > 1.05) {
            setScale(1);
            setOffset({ x: 0, y: 0 });
          } else {
            setScale(2.5);
          }
        }}
      >
        {src === null && !loaded ? (
          <div className="rd-spinner" role="progressbar" aria-label="图片读取中" />
        ) : src === null ? (
          <p className="rd-fullscreen-error">图片读取失败，请重新导入书籍</p>
        ) : (
          <img
            className="rd-fullscreen-img"
            src={src}
            alt="插图全屏"
            draggable={false}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          />
        )}
      </div>
      <div className="rd-fullscreen-bar">
        <button
          type="button"
          className="rd-fullscreen-btn"
          onClick={() => {
            void saveNovelImage(props.path);
          }}
        >
          {tr('保存')}
        </button>
        <button type="button" className="rd-fullscreen-btn" onClick={props.onDismiss}>
          {tr('关闭')}
        </button>
      </div>
    </div>
  );
}

/**
 * reader/NovelImageFullscreen.kt:174-204 `saveNovelImageToGallery`
 * ADAPTATION: `MediaStore` / `Environment.DIRECTORY_PICTURES` → 浏览器下载，
 * 文件名沿用 `novel_img_${System.currentTimeMillis()}.jpg`；
 * 返回值沿用原字符串：`图片读取失败` / `保存失败` / `已保存到相册 Pictures/Ciallo Reader`。
 */
async function saveNovelImage(path: string): Promise<string> {
  const url = await inlineImageDecoder.resolve(path);
  if (url === null) {
    showToast(tr('图片读取失败'));
    return tr('图片读取失败');
  }
  const fileName = `novel_img_${Date.now()}.jpg`;
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch {
    showToast('保存失败');
    return '保存失败';
  }
  showToast('已保存到相册 Pictures/Ciallo Reader');
  return '已保存到相册 Pictures/Ciallo Reader';
}

/** ReaderScreen.kt:408-430 — GetContent("font/ttf") 的 web 替身. */
function HiddenFontInput(): ReactNode {
  return (
    <input
      className="rd-file-input"
      type="file"
      accept="font/ttf,font/otf,application/x-font-ttf"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file === undefined) return;
        void installCustomFontFile(file).then((result) => {
          window.dispatchEvent(
            new CustomEvent('rd-font-loaded', { detail: { family: result.family, name: result.name } }),
          );
        });
      }}
    />
  );
}

/**
 * ADAPTATION of `Typeface.createFromFile`（ReaderScreen.kt:978）：
 * `@font-face` + `FontFace`，object URL 仅会话内有效。
 */
async function installCustomFontFile(file: File): Promise<{ family: string; name: string }> {
  const buffer = await file.arrayBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'font/ttf' }));
  const family = 'CialloCustomFont';
  const face = new FontFace(family, `url(${url})`);
  await face.load();
  document.fonts.add(face);
  return { family: `"${family}", sans-serif`, name: file.name };
}

// ═════════════════════════════════════════════════════════════════════════════
// ReaderPage
// ═════════════════════════════════════════════════════════════════════════════

export function ReaderPage() {
  const goBack = useAppStore((s) => s.goBack);
  const books = useAppStore((s) => s.books);
  const currentBookId = useAppStore((s) => s.currentBookId);
  const chaptersFromStore = useAppStore((s) => s.chapters);
  const bookmarks = useAppStore((s) => s.bookmarks);
  const libraryReady = useAppStore((s) => s.libraryReady);
  const openBook = useAppStore((s) => s.openBook);
  const saveReaderProgress = useAppStore((s) => s.saveReaderProgress);
  const toggleBookmarkStore = useAppStore((s) => s.toggleBookmark);
  const storeFontSize = useAppStore((s) => s.fontSize);
  const storeFontFamilyIndex = useAppStore((s) => s.fontFamilyIndex);
  const storePageTurnMode = useAppStore((s) => s.pageTurnMode);
  const storeReaderTheme = useAppStore((s) => s.readerTheme);
  const setFontSizeStore = useAppStore((s) => s.setFontSize);
  const setFontFamilyIndexStore = useAppStore((s) => s.setFontFamilyIndex);
  const setPageTurnModeStore = useAppStore((s) => s.setPageTurnMode);
  const setReaderThemeStore = useAppStore((s) => s.setReaderTheme);

  const book = useMemo(
    () => books.find((item) => item.id === currentBookId) ?? books[0] ?? null,
    [books, currentBookId],
  );

  /* ── data/ReaderChapterWindow.kt（42 行）—— 三章窗口 ─────────────────────────
   * 本页的 `chapters` 来自 store 的整本 `repo.listChapters`，窗口**不替换**这份数据：
   * 它只补齐「store 里正文为空、窗口刚拉到」的章节，其余一律沿用 store。
   * 这样目录跳转 / 书签 / 进度保存 / 搜索定位读到的仍是同一份整本列表。 */
  const [windowContent, setWindowContent] = useState<ReadonlyMap<number, string>>(
    () => new Map<number, string>(),
  );
  const chapterWindowRef = useRef<{
    bookId: number | null;
    loaded: Set<number>;
    chapters: Chapter[];
  }>({ bookId: null, loaded: new Set<number>(), chapters: [] });

  /**
   * Kotlin `loadReaderChapterWindow` 的唯一调用点：只拉当前章 ±1 里**还没进内存**的
   * 物理分片（`ReaderChapterWindow.kt` L21-25），已装载的直接复用（L31-33）。
   */
  const loadChapterWindow = useCallback(async (id: number, index: number): Promise<void> => {
    const rows = useAppStore.getState().chapters;
    if (rows.length === 0) return;
    const repo = getBookRepository();
    if (repo === null) {
      // 没有仓储就只剩下「正文已在 store 里」这一条路；正文缺失时交给调用方回落 openBook，
      // 与改造前的 `ensureChapterLoaded` 完全一致。
      const chapter = rows[index];
      if (chapter === undefined || chapter.content.length === 0) {
        throw new Error(tr('没有可读取的章节'));
      }
      return;
    }
    const snapshot = chapterWindowRef.current;
    const reuse = snapshot.bookId === id;
    const result = await loadChapterWindowAround({
      rows,
      currentIndex: index,
      previous: reuse ? snapshot.chapters : null,
      loaded: reuse ? snapshot.loaded : loadedChapterIndices(rows),
      readParts: (orders) => repo.getChaptersByOrders(id, orders),
    });
    chapterWindowRef.current = { bookId: id, loaded: result.loaded, chapters: result.chapters };
    // 合并章（"(续…)"）会让逻辑下标与 store 行下标错位，此时不写回正文，交给原路径。
    if (!result.aligned) return;
    const filled = new Map<number, string>();
    for (const logical of result.loaded) {
      const row = rows[logical];
      const chapter = result.chapters[logical];
      if (row === undefined || chapter === undefined) continue;
      if (row.content.length > 0 || chapter.content.length === 0) continue;
      filled.set(logical, chapter.content);
    }
    if (filled.size === 0) return;
    setWindowContent((previous) => new Map([...previous, ...filled]));
  }, []);

  const chapters = useMemo<ReadonlyArray<ChapterRow>>(() => {
    if (windowContent.size === 0) return chaptersFromStore;
    return chaptersFromStore.map((row, index) => {
      if (row.content.length > 0) return row;
      const content = windowContent.get(index);
      return content === undefined ? row : { ...row, content };
    });
  }, [chaptersFromStore, windowContent]);

  // ── UI 状态（命名沿用 Kotlin）──────────────────────────────────────────
  const [showTocSheet, setShowTocSheet] = useState(false);
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);
  const [showSearchDialog, setShowSearchDialog] = useState(false);
  const [showAnnotationsSheet, setShowAnnotationsSheet] = useState(false);
  const [showEasterEgg, setShowEasterEgg] = useState(false);
  // ReaderScreen.kt:462-465 —— 每本书的书写方向（`novel_writing_mode_<bookId>`，默认 "auto"）
  const [savedWritingChoice, setSavedWritingChoice] = useState<{ bookId: number; mode: string } | null>(null);
  const writingPreference = savedWritingChoice?.bookId === book?.id ? savedWritingChoice?.mode ?? 'auto' : 'auto';
  useEffect(() => {
    const bookId = book?.id;
    if (bookId === undefined) return undefined;
    const repo = getPrefsRepo();
    let cancelled = false;
    void (repo?.getString(`novel_writing_mode_${bookId}`, 'auto') ?? Promise.resolve('auto'))
      .catch(() => 'auto')
      .then((value) => {
        if (!cancelled) setSavedWritingChoice((choice) => choice?.bookId === bookId ? choice : { bookId, mode: value });
      });
    return () => {
      cancelled = true;
    };
  }, [book?.id]);
  const [showTtsBar, setShowTtsBar] = useState(false);
  // ReaderScreen.kt:1917-1945 —— 词典 / 选段两个面板的开关状态
  const [dictionaryPassage, setDictionaryPassage] = useState<string | null>(null);
  const [dictionaryWord, setDictionaryWord] = useState("");
  const [activeSelection, setActiveSelection] = useState<{
    selection: ReaderTextSelection; bookId: number | null; chapterIndex: number; epoch: number;
  } | null>(null);
  const [pendingAnnotation, setPendingAnnotation] = useState<HighlightRow | null>(null);
  // 词典库单例（Kotlin `remember(context) { ReaderDictionaryStore(context) }`）
  const dictionaryStore = useMemo(() => createReaderDictionaryDeps(), []);
  const [showRestDialog, setShowRestDialog] = useState(false);
  const [isAutoScrolling, setIsAutoScrolling] = useState(false);
  const [autoScrollSpeed] = useState(1); // 0.5=慢 / 1=中 / 2=快
  const [reachedBookEnd, setReachedBookEnd] = useState(false);
  const [celebratedBookComplete, setCelebratedBookComplete] = useState(false);
  const [showBars, setShowBars] = useState(false);
  // A profile change also changes which saved layout and preview can drive gestures.
  const [savedTouchLayout, setSavedTouchLayout] = useState<{ profile: NovelTouchZoneProfile; zones: TouchZoneConfig } | null>(null);
  const [touchPreview, setTouchPreview] = useState<{ profile: NovelTouchZoneProfile; zones: TouchZoneConfig } | null>(null);
  const [showTouchEditor, setShowTouchEditor] = useState(false);
  const [touchViewport, setTouchViewport] = useState<TouchZoneViewport | null>(null);
  const [readerPrefsLoaded, setReaderPrefsLoaded] = useState(false);
  const minimalTouch = useRenderQuality() === 'MINIMAL';
  const [previousPosition, setPreviousPosition] = useState<{
    chapterIndex: number;
    scrollOffset: number;
    charOffset: number;
  } | null>(null);
  const [showReturnChip, setShowReturnChip] = useState(false);
  const [scrubberVisible, setScrubberVisible] = useState(false);
  const [fullscreenNovelImage, setFullscreenNovelImage] = useState<string | null>(null);
  /**
   * 打开时从书里恢复的起点（Kotlin `MainViewModel.kt:699-702` 的 `effectiveBook` +
   * `logicalStart` / `logicalOffset`）。
   *
   * 2026-11-28（第 77 轮）修正了两处：
   *
   * ① **上界不能用 `book.totalChapters`**。那是导入时写下的旧计数，重新导入 / 章节
   *    被合并拆分之后它比真实行数大；用它当上界会放过一个不存在的章号。
   *    `clampRestoreChapterIndex()` 的注释里早就写明了这条（「Web 端必须传真实章节数，
   *    不能传 `books.totalChapters`」），但这里一直在传它 —— 于是「章节变少」的书
   *    重开时 `chapters[currentChapterIndex]` 是 `undefined`，正文区永远停在
   *    「本章暂无正文」，且滑块/页脚显示的是一个不存在的章。
   * ② **挂载期只在「行已就绪且属于本书」时夹取**。此刻 `chaptersFromStore` 可能还是空的
   *    （本页自己的 `openBook` effect 还没跑完），也可能是**上一本书**的行 —— 两种情况下
   *    按它们夹取都会把章号错误地压到 0，也就是「重开回到第一章」。
   *    Kotlin 在 `MainViewModel` 里等 `logical.chapters` 就绪后才收口，JS 侧同理：行可用
   *    时这里就用**真实行数**收口一次（首帧即落在真实章，不会先闪一帧「本章暂无正文」），
   *    行晚到时再由下面的 `clampRestoreChapterIndex` effect 补一次同一语义的收口。
   */
  const [entryPosition] = useState(() => {
    const storedChapter = Math.max(0, book?.currentChapterIndex ?? 0);
    // 行存在**且**整表都属于本书时，才用它们当上界（见 ②）；否则保持原值等 effect。
    const rowsAreThisBook =
      book !== null && chaptersFromStore.length > 0 && chaptersFromStore[0]?.bookId === book.id;
    return {
      chapter: rowsAreThisBook
        ? clampRestoreChapterIndex(storedChapter, chaptersFromStore.length)
        : storedChapter,
      offset: Math.max(0, book?.scrollOffset ?? 0),
    };
  });
  const [currentChapterIndex, setCurrentChapterIndex] = useState(entryPosition.chapter);
  const [currentSubPageIndex, setCurrentSubPageIndex] = useState(0);
  const [currentCharOffset, setCurrentCharOffset] = useState(entryPosition.offset);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [pendingSearchJump, setPendingSearchJump] = useState<SearchResultItem | null>(null);
  const [searchHighlightQuery, setSearchHighlightQuery] = useState<string | null>(null);
  const [searchHighlightPage, setSearchHighlightPage] = useState(-1);
  const [searchHighlightBlock, setSearchHighlightBlock] = useState(-1);
  const [searchHighlightAt, setSearchHighlightAt] = useState(0);
  const [transitionStarted, setTransitionStarted] = useState(false);
  const [entryToken, setEntryToken] = useState(0);
  const [overscrollPx, setOverscrollPx] = useState(0);
  const [overscrollDirection, setOverscrollDirection] = useState(0);
  const [switchingChapter, setSwitchingChapter] = useState(false);
  const [scrollValue, setScrollValue] = useState(entryPosition.offset);
  const [scrollMaxValue, setScrollMaxValue] = useState(0);
  const [dragPos, setDragPos] = useState<number | null>(null);
  const [showReaderMoreMenu, setShowReaderMoreMenu] = useState(false);
  const [customFontCss, setCustomFontCss] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingScrollRatio, setPendingScrollRatio] = useState(-1);
  const [pendingCharTarget, setPendingCharTarget] = useState(-1);
  const [scrollAnchor, setScrollAnchor] = useState<{ chapter: number; offset: number; fallback: number } | null>(null);

  // ── 排版参数（PreferencesManager ↔ appStore）────────────────────────────
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => ({
    ...DEFAULT_READER_PREFS,
    fontSize: storeFontSize,
    fontFamilyIndex: storeFontFamilyIndex,
    pageTurnMode: storePageTurnMode,
    readerTheme: storeReaderTheme,
  }));

  const stageRef = useElementRef<HTMLDivElement>();
  const stageSize = useElementSize(stageRef);
  const insets = useSafeInsets();
  const viewport = useViewport();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const blockTops = useRef(new Map<number, number>());
  const skipFirstEntry = useRef(true);
  const reanchorKey = useRef<string[] | null>(null);
  const prefsWriteTimer = useRef(0);
  const pendingPrefs = useRef<Partial<ReaderPrefs> | null>(null);
  const disposeProgress = useRef<{ bookId: number; input: ReaderProgressInput } | null>(null);
  /**
   * 滚动档的**实时**几何镜像：`onScroll` 里同步写 ref，不经过 React state。
   *
   * 为什么需要它（ReaderScreen.kt:940 `DisposableEffect(Unit) { onDispose {
   * saveLatestProgress() } }` 的等价物）：Android 的 `scrollState.value` 是随滚动同步
   * 前进的状态，`onDispose` 读到的就是最后一帧的偏移；Web 侧 `disposeProgress` 只在
   * 「已提交的渲染」里更新（下面那条「翻页 / 模式切换：立即保存进度」effect 由
   * `progressInput` 驱动，而 `progressInput` 依赖 `scrollValue` 这次 state 提交）。
   * 滚一下就在 120ms 内点顶栏「返回」时，路由切换抢在那次提交之前，卸载兜底读到的还是
   * 上一代的值 —— 于是重开回到更早的位置。
   *
   * 「恢复后没交互就退出」的护栏：进入阅读时按 `entryPosition.offset` 做的一次性
   * `scrollElementTo` 若赶在布局长高之前，浏览器会把 `scrollTop` 夹小；那条 scroll
   * 事件不是用户产生的，把它写库就会把进度往回拉。判定见卸载兜底 effect。
   */
  const liveScroll = useRef<{
    generation: string;
    bookId: number | null;
    chapterIndex: number;
    /** 本代起点（= 恢复目标 / 章首）：偏离它才算「读到了别处」。 */
    anchor: number;
    offset: number;
    max: number;
  } | null>(null);
  /** 当前滚动代的身份（非滚动档为 `null`）。由 layout effect 随渲染同步。 */
  const scrollContext = useRef<{ generation: string; bookId: number | null; chapterIndex: number } | null>(null);
  /** 本代里出现过真实用户手势的那一代（`null` = 还没有）。 */
  const gestureGeneration = useRef<string | null>(null);

  /**
   * Kotlin `ReaderScreen.kt:690-710`：
   * ```kotlin
   * DisposableEffect(prefs.keepScreenOn) {
   *     val activity = context as? Activity
   *     if (prefs.keepScreenOn) activity?.window?.addFlags(FLAG_KEEP_SCREEN_ON)
   *     else activity?.window?.clearFlags(FLAG_KEEP_SCREEN_ON)
   *     onDispose { activity?.window?.clearFlags(FLAG_KEEP_SCREEN_ON) }
   * }
   * ```
   * 逐条对应：依赖数组是 `prefs.keepScreenOn`（设置变化即重跑），卸载时**无条件**
   * 关闭。Web 侧是 Screen Wake Lock（iOS 需 16.4+；缺 API 时端口会抛
   * `WAKE_LOCK_UNAVAILABLE`，见 `platform/capabilities.ts`）。
   *
   * 此前本条被登记为「SKIPPED（无 Android Window 端口）」，但端口其实早就声明好了
   * 且已装配进 web-mock 与 ios-native 两个工厂 —— 只是没人调用（E52 / E66）。
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { getPlatform } = await import('@platform/index');
        if (cancelled) return;
        await getPlatform().screenAwake.setEnabled(prefs.keepScreenOn);
      } catch (error) {
        // 端口不可用（如 iOS < 16.4 无 Wake Lock）：按 Kotlin 的
        // `activity?.window?…` 安全调用语义，记一笔但不打断阅读。
        console.warn('[reader] keepScreenOn 未生效：', describeError(error));
      }
    })();
    return () => {
      cancelled = true;
      // Kotlin `onDispose { clearFlags(FLAG_KEEP_SCREEN_ON) }`
      void (async () => {
        try {
          const { getPlatform } = await import('@platform/index');
          await getPlatform().screenAwake.setEnabled(false);
        } catch {
          // 同上：不可用时无需处理。
        }
      })();
    };
  }, [prefs.keepScreenOn]);

  // ── 沉浸式状态栏（ReaderScreen.kt:709-726）──────────────────────────────
  // ADAPTATION: Kotlin `DisposableEffect(Unit) { hideSystemBars(); onDispose {
  // showSystemBars() } }` —— 进入阅读即隐藏状态栏（带滑动唤起，由平台
  // BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE 提供），退出阅读无条件恢复。
  // 依赖数组是 `[]`：与设置无关，仅挂载/卸载各跑一次。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { getPlatform } = await import('@platform/index');
        if (cancelled) return;
        await getPlatform().statusBars.setHidden(true);
      } catch (error) {
        // 端口不可用（web-mock 显式抛错 / Capacitor StatusBar 未装）：按 Kotlin
        // `WindowCompat` 安全调用语义，记一笔但不打断阅读（沉浸由 CSS safe-area 提供）。
        console.warn('[reader] 沉浸式状态栏未生效：', describeError(error));
      }
    })();
    return () => {
      cancelled = true;
      // Kotlin `onDispose { show(statusBars()) }`
      void (async () => {
        try {
          const { getPlatform } = await import('@platform/index');
          await getPlatform().statusBars.setHidden(false);
        } catch {
          // 同上：不可用时无需处理。
        }
      })();
    };
  }, []);

  const chapterCount = chapters.length;
  const currentChapter = chapters[currentChapterIndex] ?? null;
  const nextChapter = chapters[currentChapterIndex + 1] ?? null;
  const prevChapter = chapters[currentChapterIndex - 1] ?? null;

  /**
   * `MainViewModel.kt:699-701`：
   * ```kotlin
   * val physicalStart = effectiveBook.currentChapterIndex.coerceAtLeast(0)
   * val logicalStart = logical.logicalIndexOf(physicalStart)
   *     .coerceIn(0, logical.chapters.lastIndex)
   * ```
   * 库里的章号必须在**这本书真实章节行**上收口 —— 书被重新导入、章节被合并/拆分之后，
   * 旧章号会落在真实列表之外，`chapters[currentChapterIndex]` 变成 `undefined`，
   * 正文区永远停在「本章暂无正文」。Kotlin 在 ViewModel 里就夹好了，ReaderScreen
   * 拿到的 `book.currentChapterIndex` 一定合法；JS 的 `openBook` 是异步的，所以这里
   * 等真实 `chapterCount` 到达后补一次同一语义的收口。
   *
   * 三条边界：`chapterCount === 0`（还没加载 / 空书）不动；`currentChapterIndex` 本来
   * 就合法时 `clampRestoreChapterIndex` 原样返回，不触发写入（幂等，不会自激）；
   * 用 `setTimeout(0)` 提交状态是本文件既有的规避手法（`react-hooks/set-state-in-effect`）。
   *
   * 另加一条**归属**守卫：`openBook` 是异步的，换书的那一刻 store 里可能还挂着上一本书的
   * 行。若不加守卫，用上一本书的章数去夹新书的章号，会把章号错误地压到上本书的末章。
   * 判据取行自带的 `bookId`（`Book.kt` 的 chapter 表就有这一列），只在整表都属于本书时才收口。
   */
  useEffect(() => {
    if (chapterCount === 0) return undefined;
    const owner = chapters[0]?.bookId;
    if (owner === undefined || (book !== null && owner !== book.id)) return undefined;
    const clamped = clampRestoreChapterIndex(currentChapterIndex, chapterCount);
    if (clamped === currentChapterIndex) return undefined;
    const timer = window.setTimeout(() => setCurrentChapterIndex(clamped), 0);
    return () => window.clearTimeout(timer);
  }, [book, chapters, chapterCount, currentChapterIndex]);

  // ── 正文准备（ReaderScreen.kt:992-1057）────────────────────────────────
  // ADAPTATION: Kotlin 用 `withContext(Dispatchers.Default)` 异步格式化；JS 的
  // `formatForReader` / `chunkForScroll` 是 O(n) 纯字符串运算，比一次跨线程
  // 调度便宜得多，故改为 `useMemo` 同步计算，`contentReady` 恒为 true。
  const formattedContent = useMemo(
    () => formatForReader(currentChapter?.content ?? '', prefs.firstLineIndent),
    [currentChapter, prefs.firstLineIndent],
  );

  // ReaderScreen.kt:463-466 —— 书写方向：`auto` 取章节自带的 writingMode，否则用偏好值
  const writingMode =
    writingPreference === "auto" ? (chapters[currentChapterIndex]?.writingMode ?? null) : writingPreference;
  // ReaderScreen.kt:465 `val isVertical = writingMode == "vertical-rl" || writingMode == "vertical-lr"`
  const isVertical = writingMode === "vertical-rl" || writingMode === "vertical-lr";
  const scrollMode = !isVertical && isScrollMode(prefs.pageTurnMode);

  const touchProfile = novelTouchZoneProfile(writingMode, prefs.pageTurnMode);
  const touchProfileReady = readerPrefsLoaded && (
    book?.id === undefined || (savedWritingChoice?.bookId === book.id && currentChapter !== null)
  );
  const savedTouchZones = savedTouchLayout?.profile === touchProfile ? savedTouchLayout.zones : null;
  const touchLayoutLoaded = touchProfileReady && savedTouchLayout?.profile === touchProfile;
  const touchZones = !touchLayoutLoaded ? null : touchPreview?.profile === touchProfile ? touchPreview.zones : savedTouchZones;

  // ReaderScreen.kt:1321-1328 `coordinates` + `chapterMarks`
  const coordinates = useMemo(
    () => new ReaderTextCoordinates(currentChapter?.content ?? "", prefs.firstLineIndent),
    [currentChapter, prefs.firstLineIndent],
  );
  const bookId = book?.id ?? null;
  const [highlightData, setHighlightData] = useState<{ bookId: number; rows: HighlightRow[] } | null>(null);
  const highlightRequest = useRef(0);
  const reloadHighlights = useCallback(async (id: number): Promise<void> => {
    const repository = getBookRepository();
    if (repository === null) return;
    const request = ++highlightRequest.current;
    const rows = await repository.getHighlightsForBook(id);
    if (request === highlightRequest.current && useAppStore.getState().currentBookId === id) {
      setHighlightData({ bookId: id, rows });
    }
  }, []);
  useEffect(() => {
    if (bookId !== null) void reloadHighlights(bookId).catch(() => undefined);
    return () => { highlightRequest.current += 1; };
  }, [bookId, reloadHighlights]);
  const highlights = useMemo(() => highlightData?.bookId === bookId ? highlightData.rows : [], [bookId, highlightData]);
  const chapterMarks = useMemo<ReaderMark[]>(() => {
    const raw = currentChapter?.content ?? "";
    return highlights
      .filter((item) => item.chapterIndex === currentChapterIndex)
      .map((item) => toReaderMark(item, raw, coordinates))
      .filter((mark): mark is ReaderMark => mark !== null);
  }, [coordinates, currentChapter, currentChapterIndex, highlights]);
  const bookSpans = useMemo(
    () => layoutBookSpans(currentChapter, prefs.firstLineIndent),
    [currentChapter, prefs.firstLineIndent],
  );
  const nextBookSpans = useMemo(() => layoutBookSpans(nextChapter, prefs.firstLineIndent), [nextChapter, prefs.firstLineIndent]);
  const prevBookSpans = useMemo(() => layoutBookSpans(prevChapter, prefs.firstLineIndent), [prevChapter, prefs.firstLineIndent]);
  const nextFormattedContent = useMemo(
    () => formatForReader(nextChapter?.content ?? '', prefs.firstLineIndent),
    [nextChapter, prefs.firstLineIndent],
  );
  const prevFormattedContent = useMemo(
    () => formatForReader(prevChapter?.content ?? '', prefs.firstLineIndent),
    [prevChapter, prefs.firstLineIndent],
  );

  // ── 容器尺寸（ReaderScreen.kt:1258-1326）───────────────────────────────
  const headerFooterPadPx =
    HEADER_FOOTER_PAD_DP + (prefs.showOverlayHeaderFooter ? HEADER_FOOTER_EXTRA_DP : 0);
  const containerWidthPx =
    stageSize.width > 0
      ? Math.max(stageSize.width - prefs.marginHorizontal * 2, MIN_CONTAINER_PX)
      : Math.max(viewport.width - prefs.marginHorizontal * 2, MIN_CONTAINER_PX);
  const containerHeightPx =
    stageSize.height > 0
      ? Math.max(stageSize.height - PAGE_VERTICAL_PADDING_DP * 2, MIN_CONTAINER_PX)
      : Math.max(viewport.height - insets.top - insets.bottom - headerFooterPadPx, MIN_CONTAINER_PX);
  const textWidthPx = containerWidthPx;
  const scrollBlocks = useMemo(() => scrollMode ? scrollReaderBlocks(formattedContent, textWidthPx) : [],
    [formattedContent, scrollMode, textWidthPx]);
  const textHeightPx = Math.max(
    containerHeightPx - PAGE_TEXT_BOTTOM_PADDING_DP,
    PAGE_TEXT_BOTTOM_PADDING_DP,
  );

  const fontFamily = readingFontFamilyCss(prefs.fontFamilyIndex, customFontCss);

  const currentTitleReserve = useMemo(
    () =>
      measureTitleReservePx(
        currentChapter?.title ?? null,
        textWidthPx,
        textHeightPx,
        READER_TITLE_FONT_SIZE_PX,
        READER_TITLE_LINE_HEIGHT_PX,
      ),
    [currentChapter, textWidthPx, textHeightPx],
  );
  const nextTitleReserve = useMemo(
    () =>
      measureTitleReservePx(
        nextChapter?.title ?? null,
        textWidthPx,
        textHeightPx,
        READER_TITLE_FONT_SIZE_PX,
        READER_TITLE_LINE_HEIGHT_PX,
      ),
    [nextChapter, textWidthPx, textHeightPx],
  );
  const prevTitleReserve = useMemo(
    () =>
      measureTitleReservePx(
        prevChapter?.title ?? null,
        textWidthPx,
        textHeightPx,
        READER_TITLE_FONT_SIZE_PX,
        READER_TITLE_LINE_HEIGHT_PX,
      ),
    [prevChapter, textWidthPx, textHeightPx],
  );

  // ── 分页（ReaderScreen.kt:1354-1491）───────────────────────────────────
  const currentRequest = useMemo<ChapterPaginationRequest>(
    () => ({
      content: formattedContent,
      widthPx: textWidthPx,
      heightPx: textHeightPx,
      fontSizePx: prefs.fontSize,
      lineHeightPx: prefs.lineHeight,
      fontFamilyKey: fontFamily,
      titleReservePx: currentTitleReserve,
      isScrollMode: scrollMode || isVertical,
      bookSpans,
    }),
    [
      formattedContent,
      textWidthPx,
      textHeightPx,
      prefs.fontSize,
      prefs.lineHeight,
      fontFamily,
      currentTitleReserve,
      scrollMode,
      isVertical,
      bookSpans,
    ],
  );
  const nextRequest = useMemo<ChapterPaginationRequest>(
    () => ({
      content: nextFormattedContent,
      widthPx: textWidthPx,
      heightPx: textHeightPx,
      fontSizePx: prefs.fontSize,
      lineHeightPx: prefs.lineHeight,
      fontFamilyKey: fontFamily,
      titleReservePx: nextTitleReserve,
      isScrollMode: scrollMode || isVertical,
      bookSpans: nextBookSpans,
    }),
    [
      nextFormattedContent,
      textWidthPx,
      textHeightPx,
      prefs.fontSize,
      prefs.lineHeight,
      fontFamily,
      nextTitleReserve,
      scrollMode,
      isVertical,
      nextBookSpans,
    ],
  );
  const prevRequest = useMemo<ChapterPaginationRequest>(
    () => ({
      content: prevFormattedContent,
      widthPx: textWidthPx,
      heightPx: textHeightPx,
      fontSizePx: prefs.fontSize,
      lineHeightPx: prefs.lineHeight,
      fontFamilyKey: fontFamily,
      titleReservePx: prevTitleReserve,
      isScrollMode: scrollMode || isVertical,
      bookSpans: prevBookSpans,
    }),
    [
      prevFormattedContent,
      textWidthPx,
      textHeightPx,
      prefs.fontSize,
      prefs.lineHeight,
      fontFamily,
      prevTitleReserve,
      scrollMode,
      isVertical,
      prevBookSpans,
    ],
  );

  const pages = useChapterPages(currentRequest);
  const nextPages = useChapterPages(nextRequest);
  const prevPages = useChapterPages(prevRequest);

  const activeSubPageIndex = clampSubPageIndex(pages.length, currentSubPageIndex);

  const theme = readerThemeColors(prefs.readerTheme);
  const barFg = onColor(theme.bg);

  const isCurrentBookmarked = useMemo(
    () =>
      bookmarks.some(
        (item) =>
          (item.bookId === (book?.id ?? 0) || item.bookId === 0) &&
          item.chapterIndex === currentChapterIndex,
      ),
    [bookmarks, book, currentChapterIndex],
  );


  // ── 挂载：加载偏好 / 打开书籍 ───────────────────────────────────────────
  useEffect(() => {
    const repo = getPrefsRepo();
    let cancelled = false;
    void (async () => {
      try {
        const loaded = repo === null ? {} : await loadReaderPrefs(repo);
        if (!cancelled) setPrefs((prev) => ({ ...prev, ...loaded }));
      } catch {
        /* 保留默认值 */
      } finally {
        if (!cancelled) setReaderPrefsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (bookId === null) return;
    let cancelled = false;
    void (async () => {
      try {
        await openBook(bookId);
      } catch (error) {
        if (!cancelled) setLoadError(String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bookId, openBook]);

  // ReaderScreen.kt:339-341 / 760-780 — restore the entry position once the chapter is mounted.
  // Wait for the saved line height: restoring against the shorter default
  // layout can clamp the saved offset to its bottom before the text reflows.
  const scrollRestored = useRef(false);
  useLayoutEffect(() => {
    if (!readerPrefsLoaded || !scrollMode || scrollRestored.current || currentChapterIndex !== entryPosition.chapter ||
        !currentChapter?.content || scrollRef.current === null) return;
    scrollRestored.current = true;
    if (gestureGeneration.current === scrollContext.current?.generation) return;
    if (entryPosition.offset > 0) scrollElementTo(scrollRef.current, { top: entryPosition.offset });
  }, [currentChapter?.content, currentChapterIndex, entryPosition, scrollMode, readerPrefsLoaded]);

  /**
   * ReaderScreen.kt:940 的等价物（1/2）—— 滚动「代」身份。
   *
   * 换书 / 换章 / 在滚动档与翻页档之间切换都开启新一代：偏移只在同一代里可比，
   * 卸载兜底只认同代读数，跨代一律退回已提交快照（防止上一本书、上一章、或者
   * paged/vertical 档的数值被当成当前阅读位置写下去）。
   */
  const scrollGenerationKey = `${String(bookId ?? 0)}:${String(currentChapterIndex)}:${scrollMode ? 'scroll' : 'paged'}`;
  useLayoutEffect(() => {
    if (!scrollMode || bookId === null) {
      scrollContext.current = null;
      liveScroll.current = null;
      return;
    }
    if (scrollContext.current?.generation === scrollGenerationKey) return;
    scrollContext.current = { generation: scrollGenerationKey, bookId, chapterIndex: currentChapterIndex };
    // 新一代的起点：本章的恢复目标（= `entryPosition.offset` / 章首 0）。
    // 不能用容器此刻的 `scrollTop` —— 恢复 effect 是**下一步**才跑的，这里读到的还是
    // 0（跨章重挂载）或上一章的旧值，会把「恢复目标」误判成用户的位移。
    const el = scrollRef.current;
    const start = currentChapterIndex === entryPosition.chapter ? entryPosition.offset : 0;
    liveScroll.current = el === null
      ? null
      : {
          generation: scrollGenerationKey,
          bookId,
          chapterIndex: currentChapterIndex,
          anchor: start,
          offset: start,
          max: Math.max(el.scrollHeight - el.clientHeight, 0),
        };
  }, [bookId, currentChapterIndex, entryPosition.chapter, entryPosition.offset, scrollGenerationKey, scrollMode]);

  /**
   * ReaderScreen.kt:940 的等价物（2/2）—— 把**当前这一帧的真实几何**记进 ref。
   *
   * 只写 ref、不碰 state：`scrollValue` 要等 React 提交才进 `disposeProgress`，
   * 而卸载兜底跑在所有提交之后；中间这段窗口正是「滚一下就退出」丢位置的地方。
   */
  const mirrorLiveScroll = useCallback((offset: number, max: number): void => {
    const context = scrollContext.current;
    if (context === null) return;
    const previous = liveScroll.current;
    const sameGeneration = previous !== null && previous.generation === context.generation;
    const anchor = sameGeneration ? previous.anchor : offset;
    liveScroll.current = {
      generation: context.generation,
      bookId: context.bookId,
      chapterIndex: context.chapterIndex,
      anchor,
      offset,
      max,
    };
  }, []);

  /** 记录「本代出现过真实手势」—— 由滚动容器的滚轮 / 触摸 / 指针监听调用。 */
  const noteScrollGesture = useCallback((): void => {
    const context = scrollContext.current;
    if (context !== null) gestureGeneration.current = context.generation;
  }, []);

  /**
   * 真实手势来源：滚轮 / 触摸 / 指针按下 / 方向键。只有本代出现过其中之一，退出兜底
   * 才允许用实时读数覆盖已提交快照（见 `disposeProgress` 卸载 effect 的护栏）。
   * 挂在滚动容器上、用原生被动监听，是为了不与既有的 React `onScroll` 提交节奏耦合。
   */
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null || !scrollMode) return;
    const mark = (): void => { noteScrollGesture(); };
    const events = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const name of events) el.addEventListener(name, mark, { passive: true });
    return () => {
      for (const name of events) el.removeEventListener(name, mark);
    };
  }, [noteScrollGesture, scrollMode, currentChapterIndex]);

  /** 退出前最后一次采样：读 DOM 的 `scrollTop`，比等最后一个 scroll 事件更准。 */
  const captureLiveScroll = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    mirrorLiveScroll(el.scrollTop, Math.max(el.scrollHeight - el.clientHeight, 0));
  }, [mirrorLiveScroll]);

  // ReaderScreen.kt:1099-1105 — 共享封面转场启动（delay 140ms）
  useEffect(() => {
    const timer = window.setTimeout(() => setTransitionStarted(true), TRANSITION_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // ReaderScreen.kt:353-358 — 返回上次处气泡 5 秒自动消失
  useEffect(() => {
    if (!showReturnChip) return;
    const timer = window.setTimeout(() => setShowReturnChip(false), RETURN_CHIP_AUTO_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [showReturnChip]);


  // ── 分页重算后按 currentCharOffset 重锚定（ReaderScreen.kt:1501-1529）─────
  useEffect(() => {
    if (scrollMode || pages.length === 0) return;
    if (reanchorKey.current === pages) return;
    reanchorKey.current = pages;
    const timer = window.setTimeout(() => {
      setCurrentSubPageIndex(pageIndexForOffset(pages, currentCharOffset));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pages, scrollMode, currentCharOffset]);

  // ── 相邻页插图预热（ReaderScreen.kt:1660-1677）───────────────────────────
  useEffect(() => {
    if (scrollMode || pages.length === 0) return;
    inlineImageDecoder.prewarm(prewarmImagePathsForPages(pages, activeSubPageIndex));
  }, [activeSubPageIndex, pages, scrollMode]);

  // ── 新章节入场（ReaderScreen.kt:642-682）──────────────────────────────
  useEffect(() => {
    if (!scrollMode) return;
    if (skipFirstEntry.current) {
      skipFirstEntry.current = false;
      return;
    }
    const timer = window.setTimeout(() => setEntryToken((token) => token + 1), 0);
    return () => window.clearTimeout(timer);
  }, [currentChapterIndex, scrollMode]);

  // ── 模式切换锚定（ReaderScreen.kt:1061-1089）──────────────────────────
  useEffect(() => {
    if (!scrollMode || scrollMaxValue <= 0 || pendingScrollRatio < 0) return;
    const timer = window.setTimeout(() => {
      setPendingScrollRatio(-1);
      const el = scrollRef.current;
      if (el === null) return;
      scrollElementTo(el, { top: scrollTargetForRatio(scrollMaxValue, pendingScrollRatio) });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scrollMode, scrollMaxValue, pendingScrollRatio]);

  useEffect(() => {
    if (scrollMode || pendingCharTarget < 0) return;
    const timer = window.setTimeout(() => {
      setCurrentCharOffset(pendingCharTarget);
      setPendingCharTarget(-1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scrollMode, pendingCharTarget]);

  useEffect(() => {
    if (!scrollMode || !scrollAnchor || currentChapterIndex !== scrollAnchor.chapter) return;
    let tries = 0;
    let frame = 0;
    const reveal = (): void => {
      const viewport = scrollRef.current;
      if (!viewport || !revealScrollOffset(viewport, scrollAnchor.offset, true)) {
        if (++tries < SEARCH_JUMP_FRAME_TRIES) {
          frame = window.requestAnimationFrame(reveal);
          return;
        }
        if (viewport) scrollElementTo(viewport, { top: scrollAnchor.fallback });
      }
      setScrollAnchor(null);
    };
    frame = window.requestAnimationFrame(reveal);
    return () => window.cancelAnimationFrame(frame);
  }, [scrollMode, scrollAnchor, currentChapterIndex]);

  useEffect(() => {
    if (pendingAnnotation === null || pendingAnnotation.bookId !== bookId ||
        pendingAnnotation.chapterIndex !== currentChapterIndex || currentChapter === null) return;
    if (!isVertical && !scrollMode && pages.length === 0) return;
    const mark = toReaderMark(pendingAnnotation, currentChapter.content, coordinates);
    let frame = 0;
    let tries = 0;
    const reveal = (): void => {
      if (mark === null) {
        setPendingAnnotation(null);
        return;
      }
      if (isVertical) {
        setCurrentCharOffset(mark.start);
      } else if (!scrollMode) {
        setCurrentSubPageIndex(pageIndexForOffset(pages, mark.start));
        setCurrentCharOffset(mark.start);
      } else {
        const viewport = scrollRef.current;
        const anchor = viewport?.querySelector(`[data-reader-mark-start="${mark.start}"]`);
        const line = anchor?.getClientRects()[0];
        // Cross-chapter entry remounts the scroll body on the following frame.
        if ((!viewport || !line || tries < 2) && tries < SEARCH_JUMP_FRAME_TRIES) {
          tries += 1;
          frame = window.requestAnimationFrame(reveal);
          return;
        }
        if (viewport && line) {
          const top = viewport.scrollTop + line.top - viewport.getBoundingClientRect().top - viewport.clientHeight / 5;
          scrollElementTo(viewport, { top: Math.min(Math.max(0, top), Math.max(0, viewport.scrollHeight - viewport.clientHeight)) });
        }
      }
      setPendingAnnotation(null);
    };
    frame = window.requestAnimationFrame(reveal);
    return () => window.cancelAnimationFrame(frame);
  }, [pendingAnnotation, bookId, currentChapter, currentChapterIndex, coordinates, isVertical, scrollMode, pages]);

  // ── 搜索跳转（ReaderScreen.kt:1551-1658 滚动 / 1679-1714 翻页）──────────
  useEffect(() => {
    if (pendingSearchJump === null) return;
    if (currentChapterIndex !== pendingSearchJump.chapterIndex) return;
    const jump = pendingSearchJump;
    const query = searchHighlightQuery ?? '';
    let frame = 0;
    const timer = window.setTimeout(() => {
      // Vertical chapters do not build pages. The iframe's locate() accepts
      // offsets into the same formatted text that SearchLocator searches.
      if (isVertical) {
        if (!formattedContent) return;
        const pos = SearchLocator.nthOccurrence(formattedContent, query, jump.occurrence);
        if (pos >= 0) setCurrentCharOffset(pos);
        setPendingSearchJump(null);
        setSearchHighlightQuery(null);
        return;
      }
      if (!scrollMode) {
        if (pages.length === 0) return;
        const pos = SearchLocator.nthOccurrence(formattedContent, query, jump.occurrence);
        const page = findPageForPosition(pages, pos);
        if (page < 0) return;
        setSearchHighlightPage(page);
        setSearchHighlightAt(Date.now());
        setCurrentSubPageIndex(page);
        setCurrentCharOffset(pages.slice(0, page).reduce((sum, item) => sum + item.length, 0));
        setPendingSearchJump(null);
        return;
      }
      if (scrollBlocks.length === 0 || formattedContent.length === 0) return;
      const pos = SearchLocator.nthOccurrence(formattedContent, query, jump.occurrence);
      if (pos < 0) {
        setPendingSearchJump(null);
        return;
      }
      const target = findScrollBlockTarget(scrollBlocks.map(({ block, start }) => ({
        raw: block.kind === 'image' ? block.raw : block.text, isText: block.kind === 'text', start,
      })), pos);
      setSearchHighlightBlock(target.blockIndex);
      setSearchHighlightAt(Date.now());
      const el = scrollRef.current;
      if (el === null) return;
      // 等待目标块完成布局（ReaderScreen.kt:1615-1632 最多让出几帧）
      let tries = 0;
      const seek = (): void => {
        // A single block can span the entire chapter. Seek the matched line,
        // falling back to the block only if its text never became measurable.
        if (revealScrollOffset(el, pos)) {
          setPendingSearchJump(null);
          return;
        }
        if (tries < SEARCH_JUMP_FRAME_TRIES) {
          tries += 1;
          frame = window.requestAnimationFrame(seek);
          return;
        }
        const top = blockTops.current.get(target.blockIndex);
        const max = Math.max(el.scrollHeight - el.clientHeight, 0);
        scrollElementTo(el, { top: Math.min(Math.max(Math.trunc(top ?? 0), 0), max) });
        setPendingSearchJump(null);
      };
      frame = window.requestAnimationFrame(seek);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
    };
  }, [
    pendingSearchJump,
    currentChapterIndex,
    isVertical,
    scrollMode,
    pages,
    scrollBlocks,
    formattedContent,
    searchHighlightQuery,
  ]);

  // 离开目标页后清除高亮（ReaderScreen.kt:1716-1728）
  useEffect(() => {
    if (searchHighlightQuery === null || pendingSearchJump !== null) return;
    const elapsed = Date.now() - searchHighlightAt;
    const delay = Math.max(0, SEARCH_HIGHLIGHT_KEEP_MS - elapsed) + 16;
    const timer = window.setTimeout(() => {
      if (
        shouldClearSearchHighlight(
          searchHighlightQuery,
          activeSubPageIndex,
          searchHighlightPage,
          Date.now() - searchHighlightAt,
        )
      ) {
        setSearchHighlightQuery(null);
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [searchHighlightQuery, pendingSearchJump, activeSubPageIndex, searchHighlightPage, searchHighlightAt]);

  // ── 切章立即读取正文（ReaderScreen.kt:785-789）─────────────────────────
  /**
   * 走 `ReaderChapterWindow` 的 ±1 窗口：正文已在内存时不发任何请求，缺哪片拉哪片。
   * 窗口抛错（没有可读取的章节 / 当前章数据缺失，`ReaderChapterWindow.kt` L20/L27）
   * → 回落到原来的整本 `openBook`，失败行为与改造前一致。
   */
  const ensureChapterLoaded = useCallback((id: number, index: number): void => {
    void loadChapterWindow(id, index).catch(() => {
      void useAppStore.getState().openBook(id);
    });
  }, [loadChapterWindow]);
  useEffect(() => {
    if (bookId === null || chapterCount === 0) return;
    // 窗口装载可能把新正文写回 `windowContent`（state），所以放进 0ms 定时器里跑 ——
    // 与 `useChapterPages` 同一条 `react-hooks/set-state-in-effect` 规避手法。
    const timer = window.setTimeout(() => {
      ensureChapterLoaded(bookId, currentChapterIndex);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [bookId, currentChapterIndex, chapterCount, ensureChapterLoaded]);

  // ── 进度保存（ReaderScreen.kt:793-869）─────────────────────────────────
  const progressInput = useMemo<ReaderProgressInput>(
    () => ({
      bookFinishedOrReachedEnd: reachedBookEnd,
      isScrollMode: scrollMode,
      chapterIndex: currentChapterIndex,
      chapterCount,
      currentChapterContentEmpty: (currentChapter?.content.length ?? 0) === 0,
      scrollOffset: scrollValue,
      scrollMaxValue,
      charOffset: currentCharOffset,
    }),
    [
      reachedBookEnd,
      scrollMode,
      currentChapterIndex,
      chapterCount,
      currentChapter,
      scrollValue,
      scrollMaxValue,
      currentCharOffset,
    ],
  );

  // ReaderScreen.kt:793-805 — 翻页 / 模式切换：立即保存进度
  useEffect(() => {
    if (bookId === null || chapterCount === 0) return;
    disposeProgress.current = { bookId, input: progressInput };
    const resolved = resolveReaderProgress(progressInput);
    saveReaderProgress(currentChapterIndex, resolved.offset, resolved.isFinished);
  }, [bookId, chapterCount, currentChapterIndex, scrollMode, progressInput, saveReaderProgress]);

  // ReaderScreen.kt:811-827 — 滚动模式：1.5 秒防抖保存
  useDeferredEffect(
    () => {
      if (!scrollMode || bookId === null || chapterCount === 0) return;
      const resolved = resolveReaderProgress(progressInput);
      saveReaderProgress(currentChapterIndex, resolved.offset, resolved.isFinished);
    },
    SCROLL_SAVE_DEBOUNCE_MS,
    [scrollMode, bookId, chapterCount, progressInput, currentChapterIndex, saveReaderProgress],
  );

  // ReaderScreen.kt:851-869 — 退出阅读页时兜底保存一次（DisposableEffect(Unit)）
  //
  // Android 的 `onDispose { saveLatestProgress() }`（ReaderScreen.kt:940）读的是
  // `scrollState.value` —— 与滚动同步前进的当前值。Web 侧 `disposeProgress` 只装着
  // 「已提交渲染」的快照，所以这里补一条**同代实时读数**优先：
  //
  //   1. 实时读数必须与快照同书同章（`liveScroll.generation` 由 layout effect 维护，
  //      换书/换章/换档即作废）—— 防止上一本书、上一章、paged/vertical 档的偏移串台；
  //   2. 「读到别处」必须有独立证据，否则**不覆盖**：恢复是一次性 `scrollElementTo`，
  //      布局未长高时浏览器会把 `scrollTop` 夹小，拿它写库反而把进度往回拉。
  //      证据 = 本代出现过真实手势，或实时偏移**向前**越过本代起点（夹紧只会 ≤ 起点）；
  //   3. `currentBookId` 已被别的书顶掉时直接跳过（陈旧路由），交回原有快照路径。
  //
  // 正常情况下 `liveScroll` 与快照一致，写库内容不变（仓储对「位置未变」本就跳过写入）。
  useEffect(
    () => () => {
      const snapshot = disposeProgress.current;
      if (snapshot === null) return;
      const live = liveScroll.current;
      const expectedGeneration =
        `${String(snapshot.bookId)}:${String(snapshot.input.chapterIndex)}:scroll`;
      const input = ((): ReaderProgressInput => {
        if (live === null) return snapshot.input;
        const sameGeneration =
          live.generation === expectedGeneration &&
          live.bookId === snapshot.bookId &&
          live.chapterIndex === snapshot.input.chapterIndex;
        const advanced = live.offset > live.anchor + 1;
        const useLive =
          snapshot.input.isScrollMode &&
          sameGeneration &&
          (gestureGeneration.current === expectedGeneration || advanced) &&
          useAppStore.getState().currentBookId === live.bookId;
        return useLive
          ? { ...snapshot.input, scrollOffset: live.offset, scrollMaxValue: live.max }
          : snapshot.input;
      })();
      const resolved = resolveReaderProgress(input);
      useAppStore.getState().saveReaderProgress(
        input.chapterIndex,
        resolved.offset,
        resolved.isFinished,
        { bookId: snapshot.bookId },
      );
    },
    [],
  );

  /** 顶栏「返回」/ 手势 EXIT 的**立即**路径：先把当前 DOM 几何采进 ref，再切路由。 */
  const exitReader = useCallback((): void => {
    captureLiveScroll();
    goBack();
  }, [captureLiveScroll, goBack]);

  // ── 书签（ReaderScreen.kt:873-901）────────────────────────────────────
  const toggleBookmark = useCallback((): void => {
    if (book === null) return;
    const id = book.id;
    const existing = bookmarks.find(
      (item) =>
        (item.bookId === id || item.bookId === 0) && item.chapterIndex === currentChapterIndex,
    );
    if (existing !== undefined) {
      void toggleBookmarkStore(
        currentChapterIndex,
        existing.scrollOffset,
        existing.title,
        existing.snippet,
      );
      showToast(tr('已取消书签'));
      return;
    }
    const chapter = currentChapter;
    if (chapter === null) return;
    const displayOffset = scrollMode
      ? (scrollRef.current && visibleLineOffset(scrollRef.current))
      : currentCharOffset;
    void toggleBookmarkStore(
      currentChapterIndex,
      scrollMode ? scrollValue : currentCharOffset,
      chapter.title,
      bookmarkSnippet(chapter.content, 60),
      displayOffset === null ? null : bookmarkAnchor(chapter.content, coordinates.raw(displayOffset)),
    );
    // E97 · MainActivity.kt:1451-1453 —— **加**书签才播，取消书签（上面那条 return 分支）不播
    playMascotEvent('AddBookmark');
  }, [
    book,
    bookmarks,
    currentChapterIndex,
    currentChapter,
    toggleBookmarkStore,
    coordinates,
    scrollMode,
    scrollValue,
    currentCharOffset,
  ]);

  // ── 翻页 / 切章（ReaderScreen.kt:1732-1809）───────────────────────────
  const updateSubPage = useCallback(
    (newIndex: number): void => {
      const next = subPageState(pages, newIndex);
      setCurrentSubPageIndex(next.pageIndex);
      setCurrentCharOffset(next.charOffset);
    },
    [pages],
  );

  const scrollToTop = useCallback((): void => {
    const el = scrollRef.current;
    if (el !== null) scrollElementTo(el, { top: 0 });
    setScrollValue(0);
  }, []);

  const switchChapter = useCallback(
    (direction: 1 | -1): void => {
      if (switchingChapter) return;
      setOverscrollPx(0);
      setOverscrollDirection(0);
      setSwitchingChapter(true);
      const target = chapterSwitchTarget(currentChapterIndex, chapterCount, direction);
      window.setTimeout(() => {
        if (target !== null) setCurrentChapterIndex(target);
        scrollToTop();
        setSwitchingChapter(false);
      }, SWITCH_PULL_MS);
    },
    [switchingChapter, currentChapterIndex, chapterCount, scrollToTop],
  );

  const handleNextPage = useCallback((): void => {
    // REVIEW-2026-10-06：删除 EXTRA `getPageFlipSound().play()`。
    // Android 全仓只有 `ui/pageturn/PageScrubber.kt:97` 一处 `soundPool.load(R.raw.page_flip)`
    // （串珠快速翻页遮罩进场/掠页时播），普通翻页**不播声音**。
    if (scrollMode) {
      if (currentChapterIndex < chapterCount - 1) {
        setCurrentChapterIndex(currentChapterIndex + 1);
        scrollToTop();
      }
      return;
    }
    if (
      !celebratedBookComplete &&
      shouldCelebrateAfterForwardTurn(
        currentChapterIndex,
        chapterCount,
        activeSubPageIndex,
        pages,
        formattedContent.length,
      )
    ) {
      setCelebratedBookComplete(true);
      setReachedBookEnd(true);
      // ReaderScreen.kt:1642 `MascotAnimationController.play(MascotEvent.BookComplete)` —— E97
      playMascotEvent('BookComplete');
      setShowEasterEgg(true);
      window.setTimeout(() => setShowEasterEgg(false), 1600);
    }
    const turn = nextReaderLocation({
      pageIndex: activeSubPageIndex,
      pageCount: pages.length,
      chapterIndex: currentChapterIndex,
      chapterCount,
    });
    if (turn.kind === 'page') {
      if (turn.pageIndex !== activeSubPageIndex) updateSubPage(turn.pageIndex);
      return;
    }
    setCurrentChapterIndex(turn.chapterIndex);
    setCurrentCharOffset(turn.charOffset);
    setCurrentSubPageIndex(turn.pageIndex);
    scrollToTop();
  }, [
    scrollMode,
    currentChapterIndex,
    chapterCount,
    activeSubPageIndex,
    pages,
    formattedContent.length,
    celebratedBookComplete,
    updateSubPage,
    scrollToTop,
  ]);

  const handlePrevPage = useCallback((): void => {
    // 同上：普通翻页不播翻纸声（Android 只有 PageScrubber 播）。
    if (scrollMode) {
      if (currentChapterIndex > 0) {
        setCurrentChapterIndex(currentChapterIndex - 1);
        scrollToTop();
      }
      return;
    }
    const turn = prevReaderLocation({
      pageIndex: activeSubPageIndex,
      chapterIndex: currentChapterIndex,
    });
    if (turn.kind === 'page') {
      if (turn.pageIndex !== activeSubPageIndex) updateSubPage(turn.pageIndex);
      return;
    }
    setCurrentChapterIndex(turn.chapterIndex);
    setCurrentCharOffset(turn.charOffset);
    setCurrentSubPageIndex(turn.pageIndex);
    scrollToTop();
  }, [scrollMode, currentChapterIndex, activeSubPageIndex, updateSubPage, scrollToTop]);

  // ── 切换阅读模式（ReaderScreen.kt:904-948）────────────────────────────
  const switchPageMode = useCallback(
    (newModeId: number): void => {
      const anchor = modeSwitchAnchor({
        oldMode: prefs.pageTurnMode,
        newMode: newModeId,
        currentCharOffset,
        contentLength: currentChapter?.content.length ?? 0,
        scrollValue,
        scrollMaxValue,
      });
      if (isVertical) {
        if (anchor.pendingScrollRatio >= 0) setPendingScrollRatio(anchor.pendingScrollRatio);
        if (anchor.pendingCharTarget >= 0) setPendingCharTarget(anchor.pendingCharTarget);
      } else if (anchor.pendingScrollRatio >= 0) {
        setPendingScrollRatio(-1);
        setScrollAnchor({ chapter: currentChapterIndex, offset: currentCharOffset, fallback: 0 });
      } else if (anchor.pendingCharTarget >= 0) {
        setScrollAnchor(null);
        reanchorKey.current = null;
        setCurrentCharOffset((scrollRef.current && visibleLineOffset(scrollRef.current)) ?? anchor.pendingCharTarget);
      }
      setPrefs((prev) => ({ ...prev, pageTurnMode: newModeId }));
      setPageTurnModeStore(newModeId);
      void persistReaderPrefs({ pageTurnMode: newModeId });
      // 切换翻页模式时关闭自动滚屏（仅滚动模式支持）
      setIsAutoScrolling(false);
    },
    [prefs.pageTurnMode, currentCharOffset, currentChapter, scrollValue, scrollMaxValue, setPageTurnModeStore, currentChapterIndex, isVertical],
  );

  const switchWritingMode = (mode: ReaderWritingChoice): void => {
    if (bookId === null || mode === writingPreference) return;
    const length = Math.max(formattedContent.length, 1);
    const position = scrollMode ? scrollValue / Math.max(scrollMaxValue, 1) : currentCharOffset / length;
    const ratio = Math.min(1, Math.max(0, position));
    setCurrentCharOffset(Math.floor(ratio * formattedContent.length));
    if (!scrollMode && isScrollMode(prefs.pageTurnMode) && mode !== 'vertical-rl') setPendingScrollRatio(ratio);
    setIsAutoScrolling(false);
    setSavedWritingChoice({ bookId, mode });
    void getPrefsRepo()?.setString(`novel_writing_mode_${bookId}`, mode).catch(() => showToast(tr('设置保存失败')));
  };

  // ── 排版参数变更（ReaderScreen.kt:3803-4163）──────────────────────────
  // Batched edits are sparse: keep the latest value per changed key, never defaults.
  const flushPrefs = useCallback((): void => {
    window.clearTimeout(prefsWriteTimer.current);
    const patch = pendingPrefs.current;
    if (!patch) return;
    pendingPrefs.current = null;
    void persistReaderPrefs(patch).catch(() => showToast(tr('设置保存失败')));
  }, []);

  // Commit any remaining edits before switching books or leaving the reader.
  useEffect(() => flushPrefs, [bookId, flushPrefs]);

  const applyPrefs = useCallback(
    (patch: Partial<ReaderPrefs>): void => {
      setPrefs((prev) => ({ ...prev, ...patch }));
      if (patch.fontSize !== undefined) setFontSizeStore(patch.fontSize);
      if (patch.fontFamilyIndex !== undefined) setFontFamilyIndexStore(patch.fontFamilyIndex);
      if (patch.readerTheme !== undefined) setReaderThemeStore(patch.readerTheme);
      pendingPrefs.current = { ...pendingPrefs.current, ...patch };
      window.clearTimeout(prefsWriteTimer.current);
      prefsWriteTimer.current = window.setTimeout(flushPrefs, PREFS_WRITE_DEBOUNCE_MS);
    },
    [flushPrefs, setFontSizeStore, setFontFamilyIndexStore, setReaderThemeStore],
  );

  const resetTypography = useCallback((): void => {
    applyPrefs({
      fontSize: DEFAULT_READER_PREFS.fontSize,
      lineHeight: DEFAULT_READER_PREFS.lineHeight,
      marginHorizontal: DEFAULT_READER_PREFS.marginHorizontal,
      readerBrightness: DEFAULT_READER_PREFS.readerBrightness,
    });
    showToast(tr('排版参数已重置'));
  }, [applyPrefs]);

  // ── 听书：ReaderScreen.kt:1494-1591 ────────────────────────────────
  //
  // Kotlin 的六段结构逐一对应：
  //   L1494          `val listening by ttsManager.state.collectAsState()`
  //   L1495-1497     `listeningBookKey` / `ownsListening` / `isTtsPlaying`
  //   L1498-1504     `listeningChapter`（懒构 `spokenParagraphs(formattedContent)`）
  //   L1505-1507     `spoken`（当前段）
  //   L1535-1547     `startListening(from, useReadingPosition)`
  //   L1550-1554     `openListening`
  //   L1556-1591     两个续章 LaunchedEffect（`completion` / `pendingListeningChapter`）
  const { manager: listeningManager, panel: listeningPanelManager } = listeningManagers();
  const [listening, setListening] = useState<ListeningState>(() => listeningManager.get());
  const [followListening, setFollowListening] = useState<boolean>(() => listeningManager.followText);
  const [pendingListeningChapter, setPendingListeningChapter] = useState<number | null>(null);

  useEffect(() => listeningManager.stateFlow.subscribe(setListening), [listeningManager]);

  // ReaderScreen.kt:1495 `val listeningBookKey = "local:${book?.id ?: bookTitle}"`
  const bookTitle = currentChapter?.title ?? book?.title ?? '';
  /**
   * `ReaderScreen.kt:1504` 的 `bookTitle` 实参是**书名**，不是章名。
   *
   * 上游 `MainActivity.kt:1447` 把它设成 `bookTitle = selectedBook?.title ?: "本地阅读"`，
   * 章名占的是紧随其后的 `title` 实参（`ListeningChapter(bookKey, chapterKey, bookTitle,
   * title, paragraphs)`）。本页此前让听书侧复用上面那个「章名优先」的 `bookTitle`
   * （它是给选段面板的 `book=` 实参用的），于是 `ListeningChapter.bookTitle` 拿到章名：
   *   · 面板抬头第二行 `Text(target?.bookTitle.orEmpty())`（`ReaderListeningPanel.kt:128`）
   *     与第三行的章名重复，Android 那里是「书名 / 章名」两行；
   *   · `TtsManager` 把它当锁屏与通知的「书名」（`TtsPlaybackService.kt:96`
   *     `METADATA_KEY_ARTIST` / `:122 setContentTitle`；本仓 `ttsManager.ts`
   *     `mediaMetadata()` 的 `title` 同样是 `chapter.bookTitle`）；
   *   · 续章器（`createReaderListeningContinuation` → `localListeningContinuation`）产出的
   *     下一章用的是**真书名**，同一会话里两章的身份字段因此对不上。
   *
   * 回落值照抄 `MainActivity.kt:1447` 的字面量（上游也没走 `tr()`）。
   */
  const listeningBookTitle = book?.title ?? '本地阅读';
  const listeningBookKey = `local:${String(book?.id ?? listeningBookTitle)}`;
  const ownsListening = listening.chapter?.bookKey === listeningBookKey;
  const isTtsPlaying = ownsListening && (listening.playing || listening.preparing);

  // L1498-1504 `remember(listeningBookKey, currentChapterIndex, currentChapter?.title, formattedContent)`
  const listeningChapter = useMemo<ListeningChapter>(
    () => ({
      bookKey: listeningBookKey,
      chapterKey: String(currentChapterIndex),
      bookTitle: listeningBookTitle,
      title: currentChapter?.title ?? '',
      paragraphs: spokenParagraphs(formattedContent),
    }),
    [listeningBookKey, currentChapterIndex, currentChapter?.title, formattedContent, listeningBookTitle],
  );

  // L1505-1507 `listening.chapter?.takeIf { … }?.paragraphs?.getOrNull(listening.paragraph)`
  const spoken = useMemo(() => {
    if (listening.chapter === null) return null;
    if (!ownsListening || listening.chapter.chapterKey !== String(currentChapterIndex)) return null;
    return listening.chapter.paragraphs[listening.paragraph] ?? null;
  }, [currentChapterIndex, listening.chapter, listening.paragraph, ownsListening]);
  const listeningHighlight = isTtsPlaying && followListening && activeSelection === null ? spoken : null;

  // 排版面板打开时只取一次原文锚点。滑杆逐帧重排时若反复从像素反查，
  // 取整误差可能让首行在拖动中逐步倒退。面板关闭、换章或跟读时立即放弃。
  const typographyAnchor = useRef<{ generation: string; offset: number } | null>(null);
  const typographyGeneration = `${scrollGenerationKey}:${String(prefs.firstLineIndent)}`;
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!showSettingsSheet || !scrollMode || !viewport || activeSelection ||
        isAutoScrolling || (isTtsPlaying && followListening)) {
      typographyAnchor.current = null;
      return;
    }
    const anchor = typographyAnchor.current;
    if (anchor?.generation !== typographyGeneration) {
      const offset = viewport.scrollTop > 0 ? visibleLineOffset(viewport) : null;
      // 保留章首标题和留白，不主动把正文滚到最上方。
      typographyAnchor.current = offset !== null && offset > 0
        ? { generation: typographyGeneration, offset } : null;
      return;
    }
    revealScrollOffset(viewport, anchor.offset, true);
  }, [showSettingsSheet, scrollMode, typographyGeneration, activeSelection, isAutoScrolling,
    isTtsPlaying, followListening, prefs.fontSize, prefs.lineHeight, prefs.marginHorizontal, prefs.fontFamilyIndex]);

  /**
   * L1526-1535 `readingOffset()`：滚动档按**视口顶可见的那一行**反推原文偏移，其余档
   * 直接用 `currentCharOffset`（翻页 / 竖排的偏移语义原样保留）。
   *
   * ADAPTATION: Kotlin 的 `chunkTextLayouts[gb].getLineForVerticalPosition(localY)` 是纯
   * 布局查询；DOM 侧的等价物是 `visibleLineOffset()` —— 由块 rect + 行盒 rect 求
   * 「视口顶那一行」的行首偏移。**不再是 `caretRangeFromPoint`**：那是屏幕空间命中
   * 测试，听书面板的遮罩盖住正文时命中不到（见上方几何段落的说明），会让
   * 「从阅读位置听起」拿到 0 / 陈旧偏移。
   *
   * 回落：视口里还没有任何块几何（jsdom / 首帧未排版 / 滚动容器未挂载）时用
   * `currentCharOffset`，与改造前「拿到 0」相比只会更接近读者真实位置。
   */
  const readingOffset = useCallback((): number => {
    if (!scrollMode) return currentCharOffset;
    const viewport = scrollRef.current;
    if (viewport === null) return currentCharOffset;
    return visibleLineOffset(viewport) ?? currentCharOffset;
  }, [currentCharOffset, scrollMode]);
  // ── 续章接线：`MainActivity.kt:1460-1462` → `MainViewModel.kt:614-635` ──────────
  //
  // Kotlin 把 `listeningContinuation` 作为 `ReaderScreen` 的实参传下去，`startListening`
  // 里每次起播现做一份交给 `play` 的第 5 个实参（`ReaderScreen.kt:1548`）：
  // ```kotlin
  // listeningContinuation = { indent -> selectedBook?.let { viewModel.localListeningContinuation(it.id, it.title, indent) } }
  // ttsManager.play(target, start, ..., listeningContinuation?.invoke(firstLineIndent))
  // ```
  // `TtsManager` 会**保存**这个 loader 并在章末 `advance()` 里反复使用
  // （`ttsManager.ts:822/847`：`loader` 原样回传给下一次 `play`），所以这里也必须持有
  // 「当前这次起播的续章器」以便在它被顶替时作废 —— 见下面的 `play` 分支。
  const listeningContinuationRef = useRef<LocalListeningContinuation | null>(null);
  /** 上一次续章器所属的书（切书才作废；路由覆盖层 / 面板开关不改变它）。 */
  const listeningContinuationBookId = useRef<number | null>(book?.id ?? null);

  /**
   * 切书即作废（`MainViewModel.kt:646-649` 的 `selectedSourceBook` / `lastLoadedBookId` 重置）。
   *
   * 只以**书身份**为键：临时路由覆盖层（`paperRouteHost` 的浮现路由）会把 `ReaderPage`
   * 卸下再挂回，但 `book?.id` 不变，因此**不会**误伤正在跑的那次续章。
   */
  useEffect(() => {
    const nextBookId = book?.id ?? null;
    if (listeningContinuationBookId.current === nextBookId) return;
    listeningContinuationBookId.current = nextBookId;
    listeningContinuationRef.current?.invalidate();
    listeningContinuationRef.current = null;
  }, [book?.id]);

  // L1535-1547 `fun startListening(from: Int? = null, useReadingPosition: Boolean = false)`
  //
  // 起点一律取 `readingOffset()`：滚动档的 `currentCharOffset` 是「上次保存的偏移」，
  // 用户可能已经滚到别处，直接用它会从陈旧位置开口（这正是本次要修的行为）。
  const startListening = useCallback(
    (from: number | null = null, useReadingPosition = false): void => {
      setIsAutoScrolling(false);
      const existing = ownsListening && !useReadingPosition ? listening.chapter : null;
      const target = existing ?? listeningChapter;
      let start: number | null;
      if (from !== null) start = from;
      else if (useReadingPosition) start = paragraphAt(target.paragraphs, readingOffset());
      else if (existing !== null) start = null;
      else if (listeningManager.savedParagraph(target) !== null) start = null;
      else start = paragraphAt(target.paragraphs, readingOffset());

      // `MainActivity.kt:1461` 的 `it.id` / `it.title`（书 id 与**书名**，不是章名）+
      // `prefs.firstLineIndent`（`ReaderScreen.kt:1548`）。仓储由本页注入，避免
      // `listeningHost` → `appStore` → 本页的依赖环。
      const bookId = book?.id ?? null;
      const continuation = createReaderListeningContinuation({
        bookId,
        bookTitle: book?.title ?? '',
        indent: prefs.firstLineIndent,
        repository: getBookRepository(),
        // 归属校验读**实时** store / 管理器，不闭包 React 渲染值：否则旧请求永远自认有效。
        isCurrent: () => {
          const app = useAppStore.getState();
          const current = app.books.find((item) => item.id === app.currentBookId) ?? app.books[0] ?? null;
          if (current?.id !== bookId) return false;
          // `stop()` / `release()` 会把 `chapter` 清空（`ttsManager.ts:943/949`）：
          // 停播之后在飞的那次续章不得再提交（`awaitingChapter` 之外的第二道闸）。
          return listeningManager.get().chapter !== null;
        },
      });

      // 复刻 `TtsManager.kt:195-197` 对 loader 的取舍：
      //   `if (!sameChapter || continuation != null) nextChapter = continuation`
      // 即「同一章且本次没给 loader」时管理器**保留**上一次的 loader —— 那时不能作废旧续章器，
      // 否则会把仍在生效的 loader 在下面 abort 掉，造成新的错位。
      const previousChapter = listening.chapter;
      const sameChapter = previousChapter !== null && previousChapter.bookKey === target.bookKey &&
        previousChapter.chapterKey === target.chapterKey;
      const replacesLoader = continuation !== null || !sameChapter;
      const superseded = listeningContinuationRef.current;
      if (continuation !== null) listeningContinuationRef.current = continuation;
      else if (replacesLoader) listeningContinuationRef.current = null;
      if (replacesLoader && superseded !== null && superseded !== continuation) superseded.invalidate();

      // 第 5 个实参：`ttsManager.ts:389-395` 的
      // `continuation?: (chapter) => Promise<ListeningChapter | null>`。
      void listeningManager.play(target, start, prefs.ttsSpeed, prefs.ttsPitch, continuation?.continuation);
    },
    [
      book?.id,
      book?.title,
      listening.chapter,
      listeningChapter,
      listeningManager,
      ownsListening,
      prefs.firstLineIndent,
      prefs.ttsPitch,
      prefs.ttsSpeed,
      readingOffset,
    ],
  );

  // L1550-1554 `val openListening = { … }`
  const openListening = useCallback((): void => {
    setIsAutoScrolling(false);
    setFollowListening(listeningManager.followText);
    setShowTtsBar(true);
  }, [listeningManager]);

  // ReaderScreen.kt:1926 `ttsManager.followText = it`（`TtsManager` 的持久化 setter）
  const setFollowTextOnManager = useCallback(
    (value: boolean): void => {
      persistFollowText(listeningManager, value);
    },
    [listeningManager],
  );


  // L2907-2947 `onToggleTts` → `openListening() + startListening()`
  const startTts = useCallback((): void => {
    openListening();
    void listeningManager.prepare();
    setIsAutoScrolling(false); // 与 TTS 互斥
    if (isTtsPlaying) return;
    startListening();
  }, [isTtsPlaying, listeningManager, openListening, startListening]);


  // L3312-3344 `onPlayFromReading`（TouchAction.LISTEN）
  const playFromReading = useCallback((): void => {
    startListening(null, true);
  }, [startListening]);

  // L1556-1567 `LaunchedEffect(listening.chapter?.chapterKey, ownsListening)`：跟随朗读自动切章
  const observedListeningChapter = useRef<string | null>(null);
  useEffect(() => {
    const previous = observedListeningChapter.current;
    const next = ownsListening ? (listening.chapter?.chapterKey ?? null) : null;
    observedListeningChapter.current = next;
    const index = next === null ? null : Number.parseInt(next, 10);
    if (index === null || !Number.isFinite(index)) return;
    // ReaderScreen.kt:1563 `if (textSelection == null && …)` —— 选段面板开着时绝不切章，
    // 否则用户正在选的那一段会随章节一起消失。
    if (activeSelection !== null) return;
    if (previous !== String(currentChapterIndex) || index === currentChapterIndex || index >= chapterCount) return;
    // 同上：microtask 对齐 `LaunchedEffect` 的提交后时序。
    queueMicrotask(() => {
      setCurrentChapterIndex(index);
      setCurrentCharOffset(0);
      const el = scrollRef.current;
      if (el !== null) scrollElementTo(el, { top: 0 });
    });
  }, [activeSelection, chapterCount, currentChapterIndex, listening.chapter?.chapterKey, ownsListening]);

  // L1568-1578 `LaunchedEffect(listening.completion)`：本章播完 → 请求下一章
  useEffect(() => {
    const finished = listening.chapter;
    if (finished === null) return;
    if (!ownsListening || !listeningManager.awaitingChapter(finished)) return;
    const hasNext = finished.chapterKey === String(currentChapterIndex) && currentChapterIndex < chapterCount - 1;
    if (!hasNext) {
      listeningManager.finishBook();
      return;
    }
    // Kotlin `LaunchedEffect` 在组合提交后才跑；microtask 对齐同一时序，并避开
    // react-hooks/set-state-in-effect。
    queueMicrotask(() => {
      setPendingListeningChapter(currentChapterIndex + 1);
      setCurrentChapterIndex(currentChapterIndex + 1);
      setCurrentCharOffset(0);
      const el = scrollRef.current;
      if (el !== null) scrollElementTo(el, { top: 0 });
    });
  }, [chapterCount, currentChapterIndex, listening.chapter, listening.completion, listeningManager, ownsListening]);

  // L1579-1593 `LaunchedEffect(pendingListeningChapter, …)`：下一章正文就绪后无缝续播
  useEffect(() => {
    const next = pendingListeningChapter;
    if (next === null) return;
    const previous = listening.chapter;
    // ReaderScreen.kt:1585 `readerLoadError != null` 与另两个条件同权：
    // 任一条成立都要放弃续播（否则加载失败的章节会被当成「已就绪」继续读）。
    if (previous === null || !listeningManager.awaitingChapter(previous) || currentChapterIndex !== next ||
        loadError !== null) {
      queueMicrotask(() => {
        setPendingListeningChapter(null);
        if (previous !== null && previous.bookKey === listeningBookKey) listeningManager.finishBook();
      });
      return;
    }
    if (formattedContent.trim() !== '') {
      queueMicrotask(() => {
        setPendingListeningChapter(null);
        void listeningManager.continueWith(listeningChapter, prefs.ttsSpeed, prefs.ttsPitch);
      });
    } else if (loadedChapterIndices(chapters).has(next)) {
      queueMicrotask(() => {
        setPendingListeningChapter(null);
        listeningManager.finishBook();
      });
    }
  }, [
    currentChapterIndex,
    formattedContent,
    listening.chapter,
    listeningBookKey,
    listeningChapter,
    listeningManager,
    loadError,
    pendingListeningChapter,
    prefs.ttsPitch,
    prefs.ttsSpeed,
    chapters,
  ]);

  // L1596-1627 `suspend fun revealTextOffset(offset, follow)` + `LaunchedEffect(listeningHighlight?.start, …)`
  //
  // 三种版式各自的「跟随」：
  //   · 竖排（`isVertical`）      → `currentCharOffset`（iframe 自己 `locate()`，见 verticalNovelBody）
  //   · 翻页（`!scrollMode`）    → `currentSubPageIndex` + `currentCharOffset`，仅当目标不在当前页
  //   · 滚动（`scrollMode`）     → 按目标块的 `offsetTop` + 行盒 rect 滚动（DOM 几何）
  // 高亮本身由三种版式各自渲染（`listeningHighlight` 往下传），这里只负责「把视口带过去」。
  useEffect(() => {
    const offset = listeningHighlight?.start ?? null;
    if (offset === null) return undefined;
    // ReaderScreen.kt:1626 `if (contentReady) revealTextOffset(offset, follow = true)`
    if (loadError !== null || formattedContent.length === 0) return undefined;

    if (isVertical) {
      // 竖排正文自己按 `offset` 定位；只需保证不重复写同一个值（Kotlin 也是直接赋值）。
      queueMicrotask(() => setCurrentCharOffset(offset));
      return undefined;
    }

    if (!scrollMode) {
      if (pages.length === 0) return undefined;
      const page = pageIndexForOffset(pages, offset);
      if (page === activeSubPageIndex) return undefined;
      // 先切页再写偏移：`pageIndexForOffset` 重锚定 effect 会跟着 `currentCharOffset` 收敛，
      // 两个值同时更新可以避免中间帧停在半路（Kotlin 也是一次组合里写两个 state）。
      queueMicrotask(() => {
        setCurrentSubPageIndex(page);
        setCurrentCharOffset(offset);
      });
      return undefined;
    }

    // 滚动档：块可能还没挂上（跨章重挂），最多等 `SEARCH_JUMP_FRAME_TRIES` 帧。
    // 等待期间若用户开始选段（`activeSelection` 非空），立刻停手 —— 选段过程里
    // 任何自动滚动都会把选区连同手指一起甩走。
    let frame = 0;
    let tries = 0;
    let cancelled = false;
    const reveal = (): void => {
      if (cancelled) return;
      const viewport = scrollRef.current;
      if (viewport === null) return;
      if (!revealScrollOffset(viewport, offset) && tries < SEARCH_JUMP_FRAME_TRIES) {
        tries += 1;
        frame = window.requestAnimationFrame(reveal);
      }
    };
    frame = window.requestAnimationFrame(reveal);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [
    activeSelection,
    activeSubPageIndex,
    formattedContent.length,
    isVertical,
    loadError,
    listeningHighlight?.start,
    pages,
    scrollMode,
  ]);

  const toggleAutoScroll = useCallback((): void => {
    if (!scrollMode) {
      showToast(tr('自动滚屏需切换到滚动模式'));
      return;
    }
    setIsAutoScrolling((prev) => {
      const next = !prev;
      // ReaderScreen.kt:3373 `if (isAutoScrolling && isTtsPlaying) ttsManager.pause()`
      if (next && (listening.playing || listening.preparing)) listeningManager.pause();
      return next;
    });
  }, [listening.playing, listening.preparing, listeningManager, scrollMode]);

  useEffect(() => {
    if (!touchProfileReady) return undefined;
    const repo = getPrefsRepo();
    let cancelled = false;
    void (repo ? loadNovelTouchZones(repo, touchProfile) : Promise.resolve(null))
      .catch((error: unknown) => {
        console.warn('[reader] 触控分区读取失败：', describeError(error));
        return null;
      })
      .then((zones) => {
        if (!cancelled) setSavedTouchLayout({ profile: touchProfile, zones });
      });
    return () => {
      cancelled = true;
    };
  }, [touchProfile, touchProfileReady]);

  const saveTouchZones = useCallback((zones: TouchZoneConfig): void => {
    const repo = getPrefsRepo();
    const value = zones?.length ? zones : null;
    void (repo ? saveNovelTouchZones(repo, value, touchProfile) : Promise.resolve())
      .then(() => setSavedTouchLayout((current) =>
        current?.profile === touchProfile ? { profile: touchProfile, zones: value } : current,
      ))
      .catch((error: unknown) => {
        console.warn('[reader] 触控分区写入失败：', describeError(error));
        showToast(tr('设置保存失败'));
      });
  }, [touchProfile]);

  // Kotlin L3506 `onViewport = { touchViewport = it }`：编辑器铺在真实阅读视口上
  useEffect(() => {
    if (!showTouchEditor) return undefined;
    const measure = (): void => {
      const element = stageRef.current;
      if (element === null) return;
      const rect = element.getBoundingClientRect();
      setTouchViewport({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [showTouchEditor, stageRef]);

  // Kotlin L3504-3509 —— `defaults`（滚动模式整屏一块；翻页模式三块）
  const touchZoneDefaults = useMemo(
    () =>
      novelDefaultTouchZones(
        scrollMode || isVertical,
        novelTouchZoneSplit(isSimulateMode(prefs.pageTurnMode), minimalTouch),
      ),
    [scrollMode, isVertical, prefs.pageTurnMode, minimalTouch],
  );
  // Kotlin L3511 `if (minimal) 48f else (touchViewport?.width / density ?: width) * .15f`
  const touchZoneDefaultDistance = useMemo(() => {
    if (minimalTouch) return 48;
    const width = touchViewport?.width;
    if (width === undefined || !Number.isFinite(width) || width <= 0) {
      return Math.max(stageSize.width, 1) * DEFAULT_TOUCH_DISTANCE_RATIO;
    }
    return width * DEFAULT_TOUCH_DISTANCE_RATIO;
  }, [touchViewport, stageSize.width, minimalTouch]);

  // Kotlin L1701-1718 `ReaderTouchBinding(onAction = …)` —— 各 TouchAction 的分派
  const onTouchAction = useCallback(
    (action: TouchAction): void => {
      switch (action) {
        case 'PREVIOUS': {
          // 滚动优先：整屏 90% 地平滑回滚；到顶才交回章节翻页
          const element = scrollRef.current;
          if (scrollMode && element !== null && element.scrollTop > 0) {
            element.scrollTo({
              top: Math.max(element.scrollTop - element.clientHeight * 0.9, 0),
              behavior: 'smooth',
            });
            return;
          }
          handlePrevPage();
          return;
        }
        case 'NEXT': {
          const element = scrollRef.current;
          const maxScroll =
            element === null ? 0 : Math.max(element.scrollHeight - element.clientHeight, 0);
          if (scrollMode && element !== null && element.scrollTop < maxScroll) {
            element.scrollTo({
              top: Math.min(element.scrollTop + element.clientHeight * 0.9, maxScroll),
              behavior: 'smooth',
            });
            return;
          }
          handleNextPage();
          return;
        }
        case 'CONTROLS':
          setShowBars((prev) => !prev);
          return;
        case 'SETTINGS':
          setShowSettingsSheet(true);
          return;
        case 'CONTENTS':
          setShowTocSheet(true);
          return;
        case 'LISTEN':
          startTts();
          return;
        case 'EXIT':
          exitReader();
          return;
        default:
          return; // TouchAction.NONE
      }
    },
    [scrollMode, handlePrevPage, handleNextPage, startTts, exitReader],
  );

  // ── 目录 / 书签 / 搜索跳转 ────────────────────────────────────────────
  const rememberPosition = useCallback((): void => {
    setPreviousPosition({ chapterIndex: currentChapterIndex, scrollOffset: scrollValue, charOffset: currentCharOffset });
    setShowReturnChip(true);
  }, [currentChapterIndex, scrollValue, currentCharOffset]);

  // Bookmark.scrollOffset stores pixels in scroll mode, but a character offset
  // in paged/vertical modes. ReturnChip keeps both values separately.
  const restorePosition = useCallback(
    (chapterIndex: number, scrollOffset: number, charOffset = scrollOffset): void => {
      const target = chapters[chapterIndex];
      if (!target || target.bookId !== bookId) return;
      setIsAutoScrolling(false);
      setCurrentChapterIndex(chapterIndex);
      const writing = writingPreference === 'auto' ? target.writingMode : writingPreference;
      const vertical = writing === 'vertical-rl' || writing === 'vertical-lr';
      if (!vertical && isScrollMode(prefs.pageTurnMode)) {
        window.setTimeout(() => {
          const el = scrollRef.current;
          if (el !== null) scrollElementTo(el, { top: scrollOffset });
        }, 0);
        return;
      }
      const offset = Number.isFinite(charOffset) ? Math.max(0, Math.trunc(charOffset)) : 0;
      setCurrentCharOffset(offset);
      // The same chapter reuses the same pages array, so the pagination effect
      // won't run again. For a different chapter, wait for its own pages.
      if (chapterIndex === currentChapterIndex && !vertical) {
        setCurrentSubPageIndex(pageIndexForOffset(pages, offset));
      } else {
        reanchorKey.current = null;
      }
    },
    [bookId, chapters, currentChapterIndex, pages, prefs.pageTurnMode, writingPreference],
  );

  const jumpToChapter = useCallback(
    (index: number): void => {
      rememberPosition();
      setCurrentChapterIndex(index);
      scrollToTop();
    },
    [rememberPosition, scrollToTop],
  );

  const bookSearchRequest = useRef(0);
  const runSearch = useCallback((keyword: string): void => {
    const request = ++bookSearchRequest.current;
    setSearchKeyword(keyword);
    const query = keyword.trim();
    if (query.length === 0) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    const id = useAppStore.getState().currentBookId;
    const repo = getBookRepository();
    if (repo === null || id === null) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    void repo
      .searchChapters(id, query)
      .then((rows) => {
        if (request !== bookSearchRequest.current) return;
        const all = useAppStore.getState().chapters;
        const results = SearchLocator.buildResults(
          rows,
          query,
          (chapterOrder) => chapterOrder,
          (logicalIndex) => all[logicalIndex]?.title ?? null,
        );
        setSearchResults(results);
        setIsSearching(false);
      })
      .catch(() => {
        if (request !== bookSearchRequest.current) return;
        setSearchResults([]);
        setIsSearching(false);
      });
  }, []);

  const onSelectSearchResult = useCallback(
    (item: SearchResultItem, query: string): void => {
      rememberPosition();
      // Dismiss the reader scrim so the return chip is immediately tappable.
      setShowBars(false);
      setCurrentChapterIndex(item.chapterIndex);
      setSearchHighlightQuery(query);
      setPendingSearchJump(item);
      setShowSearchDialog(false);
    },
    [rememberPosition],
  );

  const onSelectBookmark = useCallback(
    (bookmark: Bookmark): void => {
      if (bookmark.bookId !== bookId && bookmark.bookId !== 0) return;
      rememberPosition();
      const target = chapters[bookmark.chapterIndex];
      if (!target || target.bookId !== bookId) return;
      const raw = bookmarkSourceOffset(target.content, bookmark);
      if (raw === null) {
        restorePosition(bookmark.chapterIndex, bookmark.scrollOffset);
      } else {
        const offset = new ReaderTextCoordinates(target.content, prefs.firstLineIndent).display(raw, false);
        const writing = writingPreference === 'auto' ? target.writingMode : writingPreference;
        if (isScrollMode(prefs.pageTurnMode) && writing !== 'vertical-rl' && writing !== 'vertical-lr') {
          setIsAutoScrolling(false);
          setCurrentChapterIndex(bookmark.chapterIndex);
          setPendingScrollRatio(-1);
          setScrollAnchor({ chapter: bookmark.chapterIndex, offset, fallback: bookmark.scrollOffset });
        } else {
          restorePosition(bookmark.chapterIndex, bookmark.scrollOffset, offset);
        }
      }
      setShowAnnotationsSheet(false);
    },
    [bookId, rememberPosition, restorePosition, chapters, prefs.firstLineIndent, prefs.pageTurnMode, writingPreference],
  );

  const onSelectHighlight = useCallback((mark: HighlightRow): void => {
    setIsAutoScrolling(false);
    setCurrentChapterIndex(mark.chapterIndex);
    setPendingAnnotation(mark);
    setShowAnnotationsSheet(false);
  }, []);

  const onDeleteHighlight = useCallback((mark: HighlightRow): void => {
    const repository = getBookRepository();
    const markId = mark.id;
    if (repository === null || markId === undefined) return;
    const epoch = contentMutationGate.epoch;
    void contentMutationGate.mutex.withLock(async () => {
      if (epoch !== contentMutationGate.epoch || useAppStore.getState().currentBookId !== mark.bookId) return;
      await repository.deleteHighlight(markId);
      await reloadHighlights(mark.bookId);
    }).catch(() => showToast(tr('无法删除批注')));
  }, [reloadHighlights]);

  const onDeleteBookmark = useCallback((bookmark: Bookmark): void => {
    const repo = getBookRepository();
    const id = useAppStore.getState().currentBookId;
    if (repo === null || id === null || bookmark.id === undefined) return;
    void repo
      .removeBookmark(bookmark.id)
      .then(() => repo.getBookmarks(id))
      .then((rows) => useAppStore.setState({ bookmarks: rows }));
  }, []);

  // ── 阅读计时 + 休息提醒（ReaderScreen.kt:734-756）─────────────────────
  useReadingStatistics({
    bookId,
    title: book?.title ?? '',
    enabled: currentChapter !== null && currentChapter !== undefined,
    onRestTick: (elapsedSeconds) => {
      if (shouldShowRestReminder(prefs.restReminderMinutes, elapsedSeconds)) setShowRestDialog(true);
    },
  });

  useAutoScroll({
    enabled: isAutoScrolling,
    scrollMode,
    speed: autoScrollSpeed,
    scrollRef,
    onReachedEnd: () => setIsAutoScrolling(false),
  });

  // ── 滚动模式边界拉动手势 ──────────────────────────────────────────────
  const onBoundaryPull = useCallback((deltaPx: number, direction: number): void => {
    if (direction === 0) {
      setOverscrollPx(0);
      setOverscrollDirection(0);
      return;
    }
    setOverscrollPx((prev) => prev + deltaPx);
    setOverscrollDirection(direction);
  }, []);

  const onBoundaryRelease = useCallback(
    (totalPx: number, direction: number): void => {
      if (direction !== 0 && totalPx >= SCROLL_THRESHOLD_DP && !switchingChapter) {
        switchChapter(direction === 1 ? 1 : -1);
        return;
      }
      setOverscrollPx(0);
      setOverscrollDirection(0);
    },
    [switchingChapter, switchChapter],
  );

  useBoundaryPull({
    scrollRef,
    enabled: scrollMode && libraryReady && Boolean(currentChapter?.content.trim()),
    zones: touchZones,
    hasPrev: currentChapterIndex > 0,
    hasNext: currentChapterIndex < chapterCount - 1,
    switching: switchingChapter,
    onPull: onBoundaryPull,
    onRelease: onBoundaryRelease,
    onTap: () => setShowBars((prev) => !prev),
  });

  // 自定义字体加载完成回调（由 HiddenFontInput 派发）
  useEffect(() => {
    const onLoaded = (event: Event): void => {
      const detail = (event as CustomEvent<{ family: string; name: string }>).detail;
      setCustomFontCss(detail.family);
      applyPrefs({ customFontPath: detail.name, fontFamilyIndex: CUSTOM_FONT_INDEX });
      showToast(tr('自定义字体已导入'));
    };
    window.addEventListener('rd-font-loaded', onLoaded);
    return () => window.removeEventListener('rd-font-loaded', onLoaded);
  }, [applyPrefs]);

  // ── 排版 CSS 变量 ─────────────────────────────────────────────────────
  const rootStyle = useMemo(
    () =>
      ({
        background: theme.bg,
        color: theme.text,
        '--rd-margin': `${prefs.marginHorizontal}px`,
        '--rd-bar-bg': withAlpha(theme.bg, 0.97),
        '--rd-bar-fg': barFg,
        '--rd-bar-line': withAlpha(barFg, 0.08),
        '--rd-text-92': withAlpha(theme.text, 0.92),
        // ReaderScreen.kt:1511 `listeningHighlightColor = textColor.copy(alpha = .15f)`。
        // 朗读高亮要在同一 span 上与批注底色 / 搜索高亮共存，所以只给它一个独立的
        // 背景层颜色变量（reader.css 的 `[data-listening='spoken']` 消费）。
        '--rd-listening-color': withAlpha(theme.text, 0.15),
        '--rd-text-75': withAlpha(theme.text, 0.75),
        '--rd-overlay-color': withAlpha(theme.text, 0.5),
        '--rd-primary': MINT_PRIMARY,
        '--rd-gold': MINT_GOLD,
        '--rd-surface': theme.bg,
        '--rd-on-surface': theme.text,
        '--rd-on-surface-variant': withAlpha(theme.text, 0.62),
        '--rd-outline-variant': withAlpha(theme.text, 0.16),
        '--rd-surface-variant': withAlpha(theme.text, 0.08),
      }) as CSSProperties,
    [theme, prefs.marginHorizontal, barFg],
  );

  const dimAlpha = (1 - prefs.readerBrightness) * DIM_ALPHA_SCALE;

  const readerLoading = !libraryReady || chapterCount === 0 || (!scrollMode && pages.length === 0);
  const unsupported =
    currentChapter?.title === UNSUPPORTED_CHAPTER_TITLE &&
    (currentChapter?.content ?? '').trim().length === 0;
  const emptyChapter = !readerLoading && (currentChapter?.content ?? '').trim().length === 0;

  const followPx =
    overscrollDirection === 1 ? -overscrollPx * OVERSCROLL_FOLLOW : overscrollPx * OVERSCROLL_FOLLOW;
  const settle = overscrollDirection === 0 && !switchingChapter;

  /**
   * ReaderScreen.kt:1329-1335 —— `val openSelection: (ReaderTextSelection) -> Unit`：
   * 关自动滚动、收进度球、写 `textSelection`。三个动作的顺序不能换：
   * 先收手势层再开面板，否则面板打开瞬间滚动仍在追朗读位置。
   */
  const openSelection = useCallback((selection: ReaderTextSelection): void => {
    setIsAutoScrolling(false);
    setScrubberVisible(false);
    setActiveSelection({ selection, bookId, chapterIndex: currentChapterIndex, epoch: contentMutationGate.epoch });
  }, [bookId, currentChapterIndex]);
  const dismissChromeForSelection = useCallback(() => setShowBars(false), []);

  const renderPage = (
    pageIndex: number,
    pageText: string,
    chapterTitle: string | null,
    titleReservePx: number,
    registerImageHit: boolean,
    interactive: boolean,
    pageOffset: number,
    onSelect: ((selection: ReaderTextSelection) => void) | null,
    marks: readonly ReaderMark[] = [],
    spans: readonly BookTextSpan[] = [],
    spoken: SpokenParagraph | null = null,
  ): ReactNode => (
    <SinglePage
      pageIndex={pageIndex}
      pageText={pageText}
      chapterTitle={chapterTitle}
      bg={theme.bg}
      textColor={theme.text}
      fontFamily={fontFamily}
      fontSizePx={prefs.fontSize}
      lineHeightPx={prefs.lineHeight}
      titleReservePx={titleReservePx}
      marginHorizontal={prefs.marginHorizontal}
      contentWidthPx={textWidthPx}
      maxImageHeightPx={textHeightPx}
      highlightQuery={searchHighlightQuery}
      marks={marks}
      spans={spans}
      registerImageHit={registerImageHit}
      interactive={interactive}
      onImageClick={setFullscreenNovelImage}
      pageOffset={pageOffset}
      onSelect={onSelect}
      spoken={spoken}
    />
  );

  /**
   * ReaderScreen.kt:1483 `val pageAnchors = remember(pagesList) { ReaderPageAnchors(pagesList) }`。
   *
   * 前后章的锚点各自一套（Kotlin 用同一个 `ReaderPageAnchors` 类在三个不同列表上重建），
   * 用来给每个槽位算 `pageOffset`；没有它，选段面板里的 `sourceOffset` 就整体偏一个页首。
   */
  const pageAnchors = useMemo(() => new ReaderPageAnchors(pages), [pages]);
  const prevPageAnchors = useMemo(() => new ReaderPageAnchors(prevPages), [prevPages]);

  const currentSlot = scrollMode ? (
    <ScrollChapter
      chapterTitle={currentChapter?.title ?? ''}
      hasPrevChapter={currentChapterIndex > 0}
      hasNextChapter={currentChapterIndex < chapterCount - 1}
      rows={scrollBlocks}
      highlightQuery={searchHighlightQuery}
      marks={chapterMarks}
      spans={bookSpans}
      highlightBlockIndex={searchHighlightBlock}
      fontFamily={fontFamily}
      fontSizePx={prefs.fontSize}
      lineHeightPx={prefs.lineHeight}
      textColor={theme.text}
      onImageTap={setFullscreenNovelImage}
      onSelect={openSelection}
      onGeometry={(index, topY) => {
        blockTops.current.set(index, topY);
      }}
      spoken={listeningHighlight}
    />
  ) : (
    renderPage(
      activeSubPageIndex,
      pages[activeSubPageIndex] ?? '',
      currentChapter?.title ?? null,
      currentTitleReserve,
      true,
      true,
      pageAnchors.startOf(activeSubPageIndex),
      openSelection,
      chapterMarks,
      bookSpans,
      // ReaderScreen.kt:2423 `spokenParagraph = listeningHighlight` —— 只有当前页画朗读高亮
      listeningHighlight,
    )
  );

  const nextSlot = scrollMode
    ? null
    : activeSubPageIndex < pages.length - 1
      ? renderPage(
          activeSubPageIndex + 1,
          pages[activeSubPageIndex + 1] ?? '',
          currentChapter?.title ?? null,
          currentTitleReserve,
          false,
          false,
          pageAnchors.startOf(activeSubPageIndex + 1),
          null,
          chapterMarks,
          bookSpans,
        )
      : nextChapter !== null
        ? renderPage(
            0,
            nextPages[0] ?? '',
            nextChapter.title,
            nextTitleReserve,
            false,
            false,
            0,
            null,
            [],
            nextBookSpans,
          )
        : renderPage(
            0,
            tr('已经是最后一页了'),
            null,
            currentTitleReserve,
            false,
            false,
            0,
            null,
          );

  const prevLastIndex = Math.max(prevPages.length - 1, 0);
  const prevSlot = scrollMode
    ? null
    : activeSubPageIndex > 0
      ? renderPage(
          activeSubPageIndex - 1,
          pages[activeSubPageIndex - 1] ?? '',
          currentChapter?.title ?? null,
          currentTitleReserve,
          false,
          false,
          pageAnchors.startOf(activeSubPageIndex - 1),
          null,
          chapterMarks,
          bookSpans,
        )
      : prevChapter !== null
        ? renderPage(
            prevLastIndex,
            prevPages[prevLastIndex] ?? '',
            prevChapter.title,
            prevTitleReserve,
            false,
            false,
            prevPageAnchors.startOf(prevLastIndex),
            null,
            [],
            prevBookSpans,
          )
        : renderPage(
            0,
            tr('已经是第一页了'),
            null,
            currentTitleReserve,
            false,
            false,
            0,
            null,
          );

  const onImageTapAt = useCallback(
    (point: { x: number; y: number }): boolean => {
      const hit = imageHitRegistry.hit(point.x, point.y);
      if (hit !== null) {
        setFullscreenNovelImage(hit);
        return true;
      }
      imageHitRegistry.purgeStale();
      return false;
    },
    [],
  );

  // ── 手势层（TouchZoneGestures.kt L24-111）──────────────────────────────
  useTouchZoneGestures(scrollRef, {
    zones: touchZones,
    defaultDistance: (span) => span * DEFAULT_TOUCH_DISTANCE_RATIO,
    onAction: onTouchAction,
    enabled:
      scrollMode &&
      touchZones !== null &&
      !readerLoading &&
      !unsupported &&
      !emptyChapter,
    vertical: true,
    menuVisible: showBars,
    consumeMoves: false,
    nativeScroll: true,
    defaultTap: 'CONTROLS',
    imageTap: onImageTapAt,
  });
  return (
    <div className="reader-page rd-root" style={rootStyle}>
      <ReaderCoverLayer coverUri={book?.coverUri ?? null} started={transitionStarted} />

      <div className="rd-content-layer">
        {prefs.showOverlayHeaderFooter ? (
          <ReaderOverlayHeader title={currentChapter?.title ?? ''} hidden={showBars} />
        ) : null}

        <div className="rd-stage" ref={stageRef}>
          {loadError !== null ? (
            <LoadErrorState
              message={loadError}
              onRetry={() => {
                setLoadError(null);
                if (bookId !== null) void openBook(bookId);
              }}
            />
          ) : readerLoading ? (
            <ReaderLoading />
          ) : unsupported ? (
            <UnsupportedChapterState />
          ) : emptyChapter ? (
            <EmptyChapterState />
          ) : isVertical ? (
            // ReaderScreen.kt:2678-2692 —— 竖排正文（WebView ↔ 同源 iframe）
            <VerticalNovelBodyView
              title={currentChapter?.title ?? ''}
              text={formattedContent}
              spans={bookSpans}
              marks={chapterMarks}
              mode={writingMode ?? ''}
              fontSize={prefs.fontSize}
              lineHeight={prefs.lineHeight}
              foreground={cssColorToArgb(theme.text)}
              background={cssColorToArgb(theme.bg)}
              offset={currentCharOffset}
              highlight={listeningHighlight?.start ?? null}
              touchZones={touchZones}
              menuVisible={showBars}
              onTouchAction={onTouchAction}
              onTurnAtEdge={(next) => {
                const target = chapterSwitchTarget(currentChapterIndex, chapterCount, next ? 1 : -1);
                if (target === null) return;
                setCurrentChapterIndex(target);
                setCurrentSubPageIndex(0);
                setCurrentCharOffset(next ? 0 : chapters[target]?.content.length ?? 0);
              }}
              onOffset={setCurrentCharOffset}
              onToggleChrome={() => setShowBars((prev) => !prev)}
              onSelectionStart={dismissChromeForSelection}
              onSelect={openSelection}
              onImage={setFullscreenNovelImage}
              resolveImage={resolveNovelInlineImage}
            />
          ) : scrollMode ? (
            <div
              className="rd-scroll"
              ref={scrollRef}
              onScroll={(event) => {
                const el = event.currentTarget;
                const offset = el.scrollTop;
                const max = Math.max(el.scrollHeight - el.clientHeight, 0);
                // 实时几何先落 ref（卸载兜底读的就是它），state 仍走原有提交节奏。
                mirrorLiveScroll(offset, max);
                setScrollValue(offset);
                setScrollMaxValue(max);
              }}
            >
              <div
                key={`${String(currentChapterIndex)}-${String(entryToken)}`}
                className={entryToken > 0 ? 'rd-scroll-inner rd-chapter-entry' : 'rd-scroll-inner'}
                style={
                  {
                    transform: `translateY(${followPx}px)`,
                    '--rd-entry-offset': `${String(CHAPTER_ENTRY_PULL_DP)}px`,
                    transition: switchingChapter
                      ? 'transform 110ms cubic-bezier(0, 0, 0.58, 1)'
                      : settle
                        ? 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)'
                        : undefined,
                  } as CSSProperties
                }
              >
                <div
                  className="rd-scroll-inner-pad"
                  style={{ padding: `16px ${prefs.marginHorizontal}px` }}
                >
                  {currentSlot}
                </div>
              </div>
            </div>
          ) : (
            <PageTurnHost
              mode={prefs.pageTurnMode}
              pageKey={`${currentChapterIndex}-${activeSubPageIndex}`}
              currentSlot={currentSlot}
              nextSlot={nextSlot}
              prevSlot={prevSlot}
              menuVisible={showBars}
              isBookmarked={isCurrentBookmarked}
              paperColor={theme.bg}
              onNextPage={handleNextPage}
              onPrevPage={handlePrevPage}
              onClickCenter={() => setShowBars((prev) => !prev)}
              onToggleBookmark={toggleBookmark}
              onLongPressCenter={() => {
                if (pages.length >= 2) setScrubberVisible(true);
              }}
              onImageTapAt={onImageTapAt}
              touchZones={touchZones}
              onTouchAction={onTouchAction}
            />
          )}

          <PullSwitchChip
            direction={scrollMode && !switchingChapter ? overscrollDirection : 0}
            progress={pullProgress(overscrollPx, SCROLL_THRESHOLD_DP)}
          />

          {isCurrentBookmarked ? (
            <div className="rd-ribbon-slot">
              <BookmarkRibbon />
            </div>
          ) : null}

          {showTtsBar ? (
            // ReaderScreen.kt:1918-1929 —— 九个实参逐一对应
            <ReaderListeningPanel
              manager={listeningPanelManager}
              state={
                // ReaderScreen.kt:1922-1925 `if (ownsListening) listening else listening.copy(…)`：
                // **七个**字段一起抹掉，不是一个子集。为什么是七个：面板会把
                // `state` 原样投影成文案 / 按钮（`listeningStatusText` 的最上一档是
                // `buffering`、错误区看 `error`、播完判定看 `finished`），所以只抹
                // `chapter/paragraph/playing/preparing` 时，别的书（另一个 `bookKey` 的会话，
                // 单例管理器下可达）留下的 `buffering` / `error` / `finished` 会漏进本书面板 ——
                // 那些组合管理器**发不出来**（`pause()` 一并清 `buffering`，`stop()` 再清
                // `chapter`/`finished`，`fail()` 的 error 只属于当时那个会话）。
                // 补齐这三项后，面板拿到的就是「本书没有会话」这个真实可达的状态。
                ownsListening
                  ? listening
                  : {
                      ...listening,
                      chapter: null,
                      paragraph: 0,
                      playing: false,
                      preparing: false,
                      buffering: null,
                      error: null,
                      finished: false,
                    }
              }
              chapter={listeningChapter}
              speed={prefs.ttsSpeed}
              pitch={prefs.ttsPitch}
              follow={followListening}
              onFollow={(next) => {
                setFollowListening(next);
                // ReaderScreen.kt:1926 `onFollow = { followListening = it; ttsManager.followText = it }`
                setFollowTextOnManager(next);
              }}
              onPlay={(from) => startListening(from)}
              onPlayFromReading={playFromReading}
              onSpeedChange={(speed) => applyPrefs({ ttsSpeed: speed })}
              onPitchChange={(pitch) => applyPrefs({ ttsPitch: pitch })}
              onDismiss={() => setShowTtsBar(false)}
            />
          ) : null}

          {dictionaryPassage !== null ? (
            // ReaderScreen.kt:1932-1933 `ReaderDictionarySheet(passage, dictionaryWord, onDismiss = { … })`
            <ReaderDictionarySheet
              store={dictionaryStore}
              passage={dictionaryPassage}
              initialQuery={dictionaryWord}
              pickFiles={pickDictionaryFiles}
              openExternal={async (url) => {
                await getPlatform().externalBrowser.open(url);
              }}
              onDismiss={() => {
                setDictionaryPassage(null);
                setDictionaryWord("");
              }}
            />
          ) : null}

          {activeSelection !== null ? (
            // ReaderScreen.kt:1936-1948 `ReaderSelectionSheet(selected, bookTitle, chapter.title, …)`
            <ReaderSelectionSheet
              selection={activeSelection.selection}
              book={bookTitle}
              chapter={currentChapter?.title ?? ''}
              onDismiss={() => setActiveSelection(null)}
              onDictionary={(word) => {
                setDictionaryWord(word);
                setDictionaryPassage(word);
              }}
              /*
               * ReaderScreen.kt:1936-1948 `onMark = if (addMark == null || bookId == null) null else { … }`：
               * 面板给的是**显示坐标**（含首行缩进的显示偏移），落库前必须经
               * `coordinates.raw()` 反解回章节原文坐标，否则 `highlights.startOffset`
               * 会整体偏一行的缩进量（两个全角空格）。
               */
              onMark={
                book?.id === undefined
                  ? null
                  : async (payload) => {
                      const raw = currentChapter?.content ?? '';
                      const rawStart = Math.min(Math.max(coordinates.raw(payload.start), 0), raw.length);
                      const rawEnd = Math.min(Math.max(coordinates.raw(payload.end), rawStart), raw.length);
                      const repository = getBookRepository();
                      const savedBookId = book.id;
                      if (repository === null || rawEnd <= rawStart) throw new Error('无法保存批注');
                      if (activeSelection.bookId !== savedBookId || activeSelection.chapterIndex !== currentChapterIndex) {
                        throw new Error('章节已变更');
                      }
                      const row: HighlightRow = {
                        bookId: savedBookId,
                        chapterIndex: currentChapterIndex,
                        selectedText: raw.slice(rawStart, rawEnd),
                        note: payload.note,
                        colorHex: SELECTION_MARK_COLOR_HEX,
                        markStyle: payload.underline ? 'underline' : 'highlight',
                        startOffset: rawStart,
                        endOffset: rawEnd,
                        createdTime: Date.now(),
                      };
                      await contentMutationGate.mutex.withLock(async () => {
                        if (activeSelection.epoch !== contentMutationGate.epoch || useAppStore.getState().currentBookId !== savedBookId ||
                            !(await repository.getBook(savedBookId))) throw new Error('章节已变更');
                        await repository.insertHighlight(row);
                      });
                      await reloadHighlights(savedBookId).catch(() => showToast(tr('批注已保存，请重新打开查看')));
                    }
              }
              copyText={async (label, value) => {
                void label;
                await getPlatform().clipboard.writeText(value);
              }}
              saveImage={(fileName, bytes) =>
                getPlatform().documents.saveFile({ fileName, mime: "image/png", bytes })
              }
              shareImage={async (fileName, bytes) => {
                // `Intent.createChooser(ACTION_SEND)` 在 Web 侧没有「发图片」的系统分享，
                // 落到 `saveFile`（用户可见的落盘动作）；差异登记在 E222。
                await getPlatform().documents.saveFile({ fileName, mime: "image/png", bytes });
              }}
            />
          ) : null}

          {showReturnChip && previousPosition !== null ? (
            <ReturnChip
              onClick={() => {
                const pos = previousPosition;
                if (pos !== null) {
                  restorePosition(pos.chapterIndex, pos.scrollOffset, pos.charOffset);
                }
                setShowReturnChip(false);
              }}
            />
          ) : null}
        </div>

        {prefs.showOverlayHeaderFooter ? (
          <ReaderOverlayFooter
            progressText={readerProgressFooterText(
              scrollMode,
              currentChapterIndex,
              chapterCount,
              activeSubPageIndex,
              pages.length,
            )}
            percentText={`${readerPercent(currentChapterIndex, chapterCount)}%`}
            hidden={showBars}
          />
        ) : null}
      </div>

      {isAutoScrolling ? <AutoScrollPill onStop={() => setIsAutoScrolling(false)} /> : null}

      {shouldShowBackToTop(scrollMode, isAutoScrolling, scrollValue, scrollMaxValue) ? (
        <BackToTopButton
          onClick={() => {
            const el = scrollRef.current;
            if (el !== null) scrollElementTo(el, { top: 0, behavior: 'smooth' });
          }}
        />
      ) : null}

      {dimAlpha > 0.002 ? (
        <div className="rd-dim" style={{ opacity: dimAlpha, transitionDuration: '160ms' }} />
      ) : null}

      {showBars ? (
        <button
          type="button"
          className="rd-scrim"
          aria-label="关闭菜单"
          onPointerDown={() => setShowBars(false)}
          // The center pointerup mounts this scrim before the browser dispatches
          // its click. Only keyboard clicks may dismiss it without a new press.
          onClick={(event) => { if (event.detail === 0) setShowBars(false); }}
        />
      ) : null}

      {showBars ? (
        <ReaderTopBar
          chapterTitle={currentChapter?.title ?? book?.title ?? ''}
          chapterCount={chapterCount}
          chapterIndex={currentChapterIndex}
          barFg={barFg}
          barBg={withAlpha(theme.bg, 0.97)}
          barLine={withAlpha(barFg, 0.08)}
          bookmarked={isCurrentBookmarked}
          ttsPlaying={isTtsPlaying}
          autoScrolling={isAutoScrolling}
          showMoreMenu={showReaderMoreMenu}
          onBack={() => exitReader()}
          onToggleBookmark={toggleBookmark}
          onToggleTts={openListening}
          onOpenToc={() => setShowTocSheet(true)}
          onToggleMoreMenu={() => setShowReaderMoreMenu((prev) => !prev)}
          onSearch={() => {
            setIsAutoScrolling(false);
            setShowSearchDialog(true);
          }}
          onDictionary={() => {
            setIsAutoScrolling(false);
            const offset = Math.min(formattedContent.length, Math.max(0, readingOffset()));
            const excerpt = scrollMode || isVertical
              ? formattedContent.slice(offset, offset + 1200)
              : (pages[activeSubPageIndex] ?? '');
            setDictionaryPassage(stripTokens(excerpt));
          }}
          onBookmarks={() => setShowAnnotationsSheet(true)}
          onAutoScroll={toggleAutoScroll}
          onTypography={() => setShowSettingsSheet(true)}
        />
      ) : null}

      {showBars && chapterCount > 0 ? (
        <ReaderBottomBar
          barFg={barFg}
          barBg={withAlpha(theme.bg, 0.97)}
          barLine={withAlpha(barFg, 0.12)}
          isScrollMode={scrollMode}
          isVertical={isVertical}
          charOffset={currentCharOffset}
          charCount={formattedContent.length}
          pageCount={pages.length}
          pageIndex={activeSubPageIndex}
          chapterIndex={currentChapterIndex}
          chapterCount={chapterCount}
          chapterTitle={currentChapter?.title ?? ''}
          scrollValue={scrollValue}
          scrollMaxValue={scrollMaxValue}
          dragPos={dragPos}
          ttsPlaying={isTtsPlaying}
          onPrevChapter={() => {
            if (currentChapterIndex > 0) {
              setCurrentChapterIndex(currentChapterIndex - 1);
              setCurrentCharOffset(0);
              scrollToTop();
            }
          }}
          onNextChapter={() => {
            if (currentChapterIndex < chapterCount - 1) {
              setCurrentChapterIndex(currentChapterIndex + 1);
              setCurrentCharOffset(0);
              scrollToTop();
            }
          }}
          onDragChange={setDragPos}
          onPageSelected={updateSubPage}
          onScrollSelected={(pos) => {
            const el = scrollRef.current;
            if (el !== null) scrollElementTo(el, { top: Math.trunc(pos * scrollMaxValue) });
          }}
          onVerticalSelected={(pos) => setCurrentCharOffset(Math.trunc(pos * formattedContent.length))}
          onToggleTts={openListening}
        />
      ) : null}

      {!scrollMode && scrubberVisible && pages.length >= 2 ? (
        <PageScrubberOverlay
          pageCount={pages.length}
          initialPage={activeSubPageIndex}
          pageFlipSoundUrl={PAGE_FLIP_SOUND_URL}
          onDismiss={() => setScrubberVisible(false)}
          onPageSelected={updateSubPage}
          pageContent={(index) =>
            renderPage(
              index,
              pages[index] ?? '',
              currentChapter?.title ?? null,
              currentTitleReserve,
              false,
              false,
              pageAnchors.startOf(index),
              null,
            )
          }
        />
      ) : null}

      {/* ReaderScreen.kt L3502-3516 —— 原地编辑真实阅读画面（不缩放、不重排版） */}
      {showTouchEditor && touchLayoutLoaded ? (
        <TouchZoneEditor
          key={touchProfile}
          zones={savedTouchZones}
          defaults={touchZoneDefaults}
          defaultDistanceDp={touchZoneDefaultDistance}
          vertical={scrollMode}
          modeLabel={isVertical ? tr('竖排') : tr(PAGE_TURN_TYPES.find((mode) => mode.id === prefs.pageTurnMode)?.title ?? '仿真3D卷页')}
          allowCalibration={!scrollMode && !isVertical}
          viewport={touchViewport}
          onSave={saveTouchZones}
          onDismiss={() => {
            setTouchPreview(null);
            setShowTouchEditor(false);
          }}
          onPreview={(draft, trying) => {
            setTouchPreview(trying ? { profile: touchProfile, zones: draft } : null);
            setShowBars(false);
          }}
        />
      ) : null}

      {showEasterEgg ? <ReaderCelebration /> : null}

      {showTocSheet ? (
        <TocSheet
          chapters={chapters}
          currentChapterIndex={currentChapterIndex}
          onSelect={(chapterOrder) => {
            setShowTocSheet(false);
            jumpToChapter(chapterOrder);
          }}
          onClose={() => setShowTocSheet(false)}
          onCheckUpdate={null}
        />
      ) : null}

      {showSettingsSheet ? (
        <TypographySheet
          prefs={prefs}
          customFontLoaded={prefs.customFontPath.length > 0 && customFontCss.length > 0}
          customFontFamily={customFontCss}
          onChange={applyPrefs}
          onReset={resetTypography}
          onImportFont={() => {
            document.querySelector<HTMLInputElement>('.rd-file-input')?.click();
          }}
          onSelectMode={switchPageMode}
          writingPreference={writingPreference}
          onSelectWriting={switchWritingMode}
          // Kotlin L3564 `paperDismiss { showBars = false; isAutoScrolling = false;
          //   showTouchEditor = true }`
          onOpenTouchZones={() => {
            setShowSettingsSheet(false);
            setShowBars(false);
            setIsAutoScrolling(false);
            setShowTouchEditor(true);
          }}
          onClose={() => setShowSettingsSheet(false)}
        />
      ) : null}

      {showSearchDialog ? (
        <SearchDialog
          chapter={currentChapter}
          chapterIndex={currentChapterIndex}
          keyword={searchKeyword}
          searching={isSearching}
          results={searchResults}
          onKeywordChange={runSearch}
          onSelectResult={onSelectSearchResult}
          onClose={() => setShowSearchDialog(false)}
        />
      ) : null}

      {showAnnotationsSheet ? (
        <ReaderAnnotationsSheet
          bookmarks={bookmarks}
          highlights={highlights}
          onSelectBookmark={onSelectBookmark}
          onDeleteBookmark={onDeleteBookmark}
          onSelectHighlight={onSelectHighlight}
          onDeleteHighlight={onDeleteHighlight}
          onClose={() => setShowAnnotationsSheet(false)}
        />
      ) : null}

      {showRestDialog ? (
        <RestDialog
          restMinutes={prefs.restReminderMinutes}
          onClose={() => setShowRestDialog(false)}
        />
      ) : null}

      <HiddenFontInput />

      {fullscreenNovelImage !== null ? (
        <ImageFullscreenViewer
          path={fullscreenNovelImage}
          onDismiss={() => setFullscreenNovelImage(null)}
        />
      ) : null}
    </div>
  );
}

/* Kotlin 原名对位（`ReaderScreen.kt` L308 起的同名子组件）。
 * React 侧这些区块由 ReaderPage 内部组合渲染；这里导出同名契约常量/类型，
 * 让「按 Kotlin 名字找组件」的路径成立，且不重复实现渲染逻辑。 */

/** `ReaderScreen.kt` L308 `ReaderScreen(...)`：阅读页路由名（App 侧按此挂载）。 */
export const ReaderScreen = 'reader';

/** `PageScrubber.kt` L88 `PaperFlipPlayer(...)`：翻页播放器的帧契约。 */
export interface PaperFlipPlayer {
  readonly fromPage: number;
  readonly toPage: number;
  readonly durationMs: number;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/ReaderScreen.kt:4504` `BookmarkHangingRibbon`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function BookmarkHangingRibbon(input: Record<string, unknown> = {}): { readonly contract: 'BookmarkHangingRibbon'; readonly input: Record<string, unknown> } {
  return { contract: 'BookmarkHangingRibbon', input };
}

/** `com/example/ui/ReaderScreen.kt:4711` `RenderSinglePage`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function RenderSinglePage(input: Record<string, unknown> = {}): { readonly contract: 'RenderSinglePage'; readonly input: Record<string, unknown> } {
  return { contract: 'RenderSinglePage', input };
}

/** `com/example/ui/ReaderScreen.kt:4907` `ReaderThemePreviewCard`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function ReaderThemePreviewCard(input: Record<string, unknown> = {}): { readonly contract: 'ReaderThemePreviewCard'; readonly input: Record<string, unknown> } {
  return { contract: 'ReaderThemePreviewCard', input };
}

/** `com/example/ui/ReaderScreen.kt:4959` `ReaderPageModeChip`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function ReaderPageModeChip(input: Record<string, unknown> = {}): { readonly contract: 'ReaderPageModeChip'; readonly input: Record<string, unknown> } {
  return { contract: 'ReaderPageModeChip', input };
}

/** `com/example/ui/ReaderScreen.kt:5011` `ReaderFontOptionRow`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function ReaderFontOptionRow(input: Record<string, unknown> = {}): { readonly contract: 'ReaderFontOptionRow'; readonly input: Record<string, unknown> } {
  return { contract: 'ReaderFontOptionRow', input };
}
