import { rememberStrings, tr } from '@core/i18n';
import { PrivacyPinOverlay as ActualPinOverlay } from '@ui/components/privacy/PrivacyWindows';
import { getPrivacyService } from '@platform/privacyRuntime';
import { CategoryProtectionRemovalOverlay, protectCategory, protectionRequiredMessage } from '@ui/components/privacy/CategoryProtection';
import { flushReadingStatistics } from '@platform/readingStatisticsRuntime';
/**
 * HomePage.tsx — line-by-line port of Android
 * `app/src/main/java/com/example/ui/HomeScreen.kt` (2858 lines).
 *
 * ROUTE / TAB
 * -----------
 * Android `MainActivity.kt:679` renders `HomeScreen(...)` for `when (tab) { 1 -> … }`
 * with `tabItems` (MainActivity.kt:500–507) =
 *   0 书库 / 1 书架 / 2 统计 / 3 设置.
 * ⇒ HomeScreen is Android **tab index 1「书架」**, which in this TS project is
 * `useAppStore.activeTab === 'bookshelf'`. `LibraryPage.tsx` is the port of
 * Android `LibraryScreen` (tab 0「书库」).
 *
 * The Kotlin→TS mapping of every state/derived value lives in
 * `src/core/home/homeViewModel.ts` (pure). This file is the view layer:
 * store/platform wiring, hooks, and markup.
 *
 * KOTLIN → TS LINE MAP (all ranges refer to HomeScreen.kt)
 * -------------------------------------------------------
 *   118–183  @Composable HomeScreen(params)        → `HomePage()`
 *   184–195  currentlyReading                      → homeViewModel.currentlyReading
 *   197–221  searchQuery/debounce/category fallback → useState + useEffect(300 ms)
 *   222–250  dialog/sheet/selection state          → useState + homeViewModel
 *   255–271  favorite update probe + drag hint     → useEffect (1500 ms / ≤3)
 *   281–294  pending new-category move             → useEffect + splitShelfKeys
 *   299–305  selectedCategoryLocked                → homeViewModel
 *   314–357  filter/sort shelf + favorites         → homeViewModel
 *   360–398  AlertDialog 删除分类                  → `<CategoryDeleteDialog>`
 *   402–445  CategoryPickerSheet                   → `<CategoryPickerSheet>`
 *   448–464  MoreActionSheet                       → `<MoreActionSheet>`
 *   467–501  AcrylicDialog 选择目标分类             → `<MoveBookDialog>`
 *   504–530  AcrylicDialog 移出此书                 → `<DeleteBookDialog>`
 *   533–547  NewCategoryDialog (shelf)             → `<NewCategoryDialog>`
 *   551–564  NewCategoryDialog (favorite)          → `<NewCategoryDialog>`
 *   567–582  fav category sheet                    → `<MoreActionSheet>`
 *   584–627  rename favorite category              → `<RenameCategoryDialog>`
 *   629–658  delete favorite category              → `<DeleteFavCategoryDialog>`
 *   661–675  PrivacyPinOverlay (favorites)         → `<PrivacyPinOverlay>`
 *   687–695  ShelfHeal orphan rescue               → useEffect + orphanBooks
 *   705–710  shelfAliveKeys                        → homeViewModel
 *   742–764  breathing clock                       → CSS `.hp-book-card__body--breathing`
 *   766      StarryNightBackground                 → SKIPPED (read-only ui/adaptive / ui/glasskit)
 *   767–887  ShelfSelectionHost callbacks           → `ShelfSelectionLayer` + `plan*` helpers  [PORTED]
 *   895–905  favScope / favKeys / allSelected       → homeViewModel
 *   906–967  Column + TabScreenHeader + search     → `<TabScreenHeader>` + `.hp-search`
 *   974–1017 whole-page empty state                → `<EmptyShelf>`
 *   1027–1034 heroCategoryLocked                   → homeViewModel
 *   1048–1067 LazyVerticalGrid                     → `.hp-grid`
 *   1068–1254 hero section                         → `<HeroSection>`
 *   1258–1357 bookshelf header + category pills    → `<ShelfHeader>` / `<CategoryDropRow>`
 *   1360–1433 empty/locked shelf state             → `<ShelfEmptyState>` / `<CategoryLockedRow>`
 *   1435–1752 book card                            → `<ShelfBookCard>`
 *   1759–1843 fav section header                   → `<FavSectionHeader>` / `<FavCategoryRow>`
 *   1846–1897 fav locked / empty                   → `<FavoritesLockedRow>` / `<FavEmptyState>`
 *   1899–1926 FavoriteCard                         → `<FavoriteGridCard>`
 *   1928–1989 bottom stats card                    → `<ReadingStatsCard>`
 *   1994–2089 MultiSelectActionBar                 → `<MultiSelectActionBar>`
 *   2100–2144 MultiSelectTopBar                    → `<MultiSelectTopBar>`
 *   2149–2166 BookActionSheet                      → `<BookActionSheet>`
 *   2168–2188 CategoryActionSheet                  → `<CategoryActionSheet>`
 *   2190–2204 PrivacyPinOverlay (category)         → `<PrivacyPinOverlay>`
 *   2207–2277 ShelfDragCover                       → `<ShelfDragCover>`
 *   2286–2298 shareTitles                          → navigator.share + shareTitlesText
 *   2360–2363 todayReadMinutes                     → homeViewModel
 *   2372–2420 HomeActionChip                       → `<ActionChip>` (ui/components/Chips.tsx)
 *   2422–2475 HomeCategoryChip                     → SKIPPED: dead code, never referenced in HomeScreen.kt
 *   2477–2634 CategoryActionSheet composable       → `<CategoryActionSheet>`
 *   2636–2857 BookActionSheet composable           → `<BookActionSheet>`
 *
 * PAGE-LEVEL CONSOLIDATION (this review round)
 * -------------------------------------------
 *   `pages/BookshelfPage.tsx` (1058 lines) was a **second, hand-written, half-finished**
 *   bookshelf page that `App.tsx` never routed to. Verified line by line: every
 *   behaviour it had that HomeScreen.kt does not have is either (a) Kotlin code that is
 *   itself dead (`FavoritesPanel` / `ShelfSegmentedTabs` / `AddCategoryPill` are never
 *   called from anywhere in the Android app) or (b) a divergence from HomeScreen.kt
 *   (invented strings, wrong subtitle, wrong action list, `window.prompt` categories,
 *   invented 今日阅读时长/连续天数 formulas, no privacy/PIN, no ShelfHeal, comics always
 *   routed to the novel reader …). Nothing needed porting, so the duplicate was
 *   deleted and `App.tsx` keeps this page as the single 书架 route.
 *
 * THIS-ROUND FIXES (line-by-line review, module = home + shelf + favorite)
 * ---------------------------------------------------------------------
 *   Kotlin → TS（BUG，已修）
 *     · L414 MultiSelectTopBar 单位 `本` → 之前写成 `项`
 *     · L402–445 + L567–582 MoreActionSheet 标题恒为「更多操作」（Kotlin 签名里
 *       没有 title 参数），之前把收藏分类名当成了面板标题
 *     · L608 CategoryPickerSheet 的「＋新建分类」（全角 ＋）与「创建并放入」
 *       按钮文案；`creating` 也只能置 true（Kotlin 是 `creating = true`）
 *     · L1011–1016 整页空态的**顺序**：先 MascotEmptyState（立即前往在线书库），
 *       再「或者 导入本地 TXT / EPUB / Comic 文件」；并补上 testTag
 *       `empty_bookshelf_import_button`
 *     · L742–764 呼吸动画的第三个冻结条件「列表不在滚动」
 *     · L550–554 撤销窗口 `SnackbarDuration.Long` = 10000ms（之前 6000ms）
 *     · L601–628 + L561–563 长按的两步语义：浏览态 350ms 只**进入多选**，
 *       多选态 250ms（PICK_UP_MS）才拿起；之前一步到位直接开始拖
 *     · L802–810 + L782–786 落到 ＋新建 / 分类 / 收藏分类后必须 exitSelection()
 *     · L769–776 落到 ♡ 时保持多选、卡片在归位飞行期间藏进 flyingHome
 *     · L828–848 `onDropToFavoriteCategory` 对「书架的书」执行的是**加入收藏并
 *       归入该收藏分类**（`onFavoriteSelectedBooksToCategory`），之前错误地把它
 *       的书架分类改成了同名分类名 —— 会真的把书弄丢
 *     · L812–817 `onDropToFavorite` 之前只弹提示、**没有真正加入收藏**
 *   Kotlin → TS（MISSING，已修）
 *     · L1335–1353 分类胶囊的 `dropHighlight`（悬停 = 主色填充 + 1.08 放大）
 *     · L1341–1346 受保护分类**可点**（点击 = PIN 验证）；之前用的简化胶囊对
 *       `locked` 直接 disabled，PIN 入口不可达
 *     · L1312 / L1814 拖拽期间关掉分类栏的横向滚动
 *     · L1339 / L1834 胶囊的 count 角标与「已加密」锁标记（改用 ShelfChips 移植件）
 *   Kotlin → TS（EXTRA，已删）
 *     · 书卡与收藏卡上的 `onContextMenu` → onTapItem：Android 没有这个处理器，
 *       而 iOS 的长按会同时触发 contextmenu 与 350ms 定时器，互相打架
 *   等价但写法不同（保留）
 *     · `booksGridRoot` / `booksFallbackHit` 的 Compose 陈旧网格兜底 → DOM
 *       `getBoundingClientRect` 天然精确（已豁免）
 *     · `showDragHint` 在 Kotlin 里也从未被读（死 UI）
 *     · PIN 校验是 6 位占位（真实 `PinStore` 未接线）→ 见 E 条目
 *     · 拖拽落点 Dock（♡ / ＋新建分类）Android 已整块移除但两个 target id 仍留在
 *       `aliveTargets` 与四支 `onDropTo*` 分派里 → 保留最小 Dock，见 E 条目
 *
 * REACT 19 LINT RULES HONOURED
 * -----------------------------
 *   • No `ref.current` read during render — refs are read only inside effects
 *     and event handlers.
 *   • No `Math.random()` / `Date.now()` during render — the only clock reads
 *     live in `useEffect` bodies / event handlers; the animation phase comes
 *     from the pure `bookBreathPhase(id)`.
 *   • No `setState` in `useEffect` for derived data — every derived value is a
 *     `useMemo`; effects only perform async I/O or mirror Android's
 *     `LaunchedEffect` writes.
 *   • NO HOOKS INSIDE `.map()` — every repeated element is its own component
 *     (`<ShelfBookCard>`, `<FavoriteGridCard>`, `<CategoryDropPill>`, …).
 *   • No conditional hooks — hooks run unconditionally at the top of components.
 *
 * THEME
 * -----
 * Light, matching Android's light branch and `src/styles/theme.css`:
 * white `#FFFFFF` page, `#18191C` ink, `#61666D` secondary, primary `#059669`,
 * gold `#E8C97A` for progress/streak only.
 */

import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createFavoriteRepository } from '@core/library/favoriteRepository';
import { FavoriteDao } from '@core/library/favoriteDao';
import { DEFAULT_CATEGORY, type BookRow } from '@core/library/bookTypes';
import {
  favoriteKey,
  type FavoriteItem,
} from '@core/library/favoriteTypes';
import {
  type PreferencesManager,
  SettingsRepository,
  createPreferencesManager,
} from '@core/settings/settingsRepository';
import {
  ALL_FAV_CATEGORY,
  CATEGORY_EMPTY_ACTION,
  CATEGORY_EMPTY_TEST_TAG,
  CATEGORY_LOCKED_ACTION,
  CATEGORY_LOCKED_SUBTITLE,
  DEFAULT_CATEGORY_DELETE_TOAST,
  DROP_PREFIX_CATEGORY,
  DROP_PREFIX_FAV_CATEGORY,
  DROP_TARGET_FAVORITE,
  DROP_TARGET_NEW,
  DRAG_HINT_MAX_SHOWS,
  EMPTY_FAVORITES_ACTION,
  EMPTY_FAVORITES_DESCRIPTION,
  EMPTY_FAVORITES_TEST_TAG,
  EMPTY_FAVORITES_TITLE,
  EMPTY_SHELF_ACTION,
  EMPTY_SHELF_DESCRIPTION,
  EMPTY_SHELF_IMPORT_LABEL,
  EMPTY_SHELF_TEST_TAG,
  EMPTY_SHELF_TITLE,
  FAV_CATEGORY_DIALOG_DESCRIPTION,
  FAV_CATEGORY_DIALOG_TITLE,
  FAVORITES_LOCKED_TITLE,
  FavoriteSort,
  LONG_PRESS_MS,
  PICK_UP_MS,
  SHELF_CATEGORY_DIALOG_DESCRIPTION,
  SHELF_CATEGORY_DIALOG_TITLE,
  SHELF_HEAL_LOG_TAG,
  SHELF_KEY_FAV_PREFIX,
  type HomeBook,
  type ComicArchiveGroup,
  type HomeCategory,
  type Rect,
  type ShelfSelectionState,
  assembleFavoriteItems,
  bookActionsSpec,
  bookBreathPhase,
  bookCardProgressFraction,
  bookCardShowsProgress,
  bookCardVisual,
  categoryCreatedToast,
  categoryDeleteCopy,
  categoryEmptyDescription,
  categoryEmptyTitle,
  categoryLockedTitle,
  coverFilePath,
  createShelfSelection,
  favKeyOfBook,
  currentlyReading,
  dropBranchOf,
  dropExitsSelection,
  dropTargetOfCategory,
  dropTargetOfFavoriteCategory,
  endDrag,
  exitSelection,
  favoriteActionsSpec,
  favoriteCoverSrc,
  favCardMeta,
  favCustomCategories,
  favLockedRowText,
  favoritesLocked,
  filterFavoriteItems,
  filterShelfBooks,
  gridColumns,
  heroCategoryLocked,
  heroProgressPercent,
  homeBookFromRow,
  homeCategoryFromRow,
  isAllSelected,
  isFavShelfKey,
  isRecentAutoSelect,
  longPressAction,
  markedFinishedBooks,
  nextDragHintShown,
  orphanBooks,
  pickDropTarget,
  planDropToCategory,
  planDropToFavorite,
  planDropToFavoriteCategory,
  projectComicArchive,
  pruneSelection,
  resolveCoverSrc,
  resolveShelfCategory,
  selectAllKeys,
  selectableKeys,
  shelfAliveKeys,
  shelfHealLogMessage,
  sortFavoriteItems,
  sortShelfBooks,
  splitShelfKeys,
  streakDaysText,
  todayReadMinutes,
  toggleKey,
} from '@core/home/homeViewModel';
import { getPlatform } from '@platform/index';
import { createSearchBook } from '@core/library/comicSourceTypes';
import {
  ShelfSearchBackHandler,
  ShelfSearchPlane,
  useShelfSearchState,
} from '@ui/components/shelf/ShelfSearch';
import { useShelfDockVisibility } from '@ui/components/shelf/shelfChrome';
import { useMotion } from '@ui/components/feedback/Motion';
import type { ShelfSearchBook, ShelfSearchField } from '@core/wenku/shelfSearch';
import { ActionChip } from '@ui/components/Chips';
import { ArchiveShelf, defaultShelfMenuEntries, type ArchiveShelfBook } from '@ui/components/wenku/ArchiveShelf';
import { WenkuIcon } from '@ui/components/wenku/WenkuIcon';
import { WenkuPillButton, WenkuTextButton } from '@ui/components/wenku/WenkuGlass';
import { WenkuCountUp } from '@ui/components/wenku/WenkuTextMotion';
import { WenkuCoverSnapshot, type WenkuCoverImageSource } from '@ui/components/wenku/WenkuCoverSnapshots';
import { wenkuFlightBridge } from '@ui/components/wenku/WenkuFlightBridge';
import { wenkuVolumeFlightBridge } from '@ui/components/wenku/WenkuVolumeFlightBridge';
import { wenkuCoverSnapshots } from '@ui/components/wenku/WenkuCoverSnapshots';

/* ═══════════════════════════════════════════════════════════════════
   封面元素登记表（`WenkuCoverSnapshot` 的光栅化来源）

   Kotlin 的 `coverPainter` 是 `rememberAsyncImagePainter(model = imageRequest)` 的产物 ——
   它本身就是「已解码的图」，直接交给 `WenkuCoverSnapshot` 光栅化。
   Web 侧没有 painter 这种东西，实际的像素在 `<img>` 元素里，所以这里按 book id
   维护一张 `HTMLImageElement` 登记表：封面挂载时写入、卸载时删除。

   为什么不做成 React state：这张表只在「光栅化」与「点击起飞」两个时刻被读，
   写 state 会让每张封面多一次重渲染（书架一次铺 30+ 张卡），而它不驱动任何渲染。
   ═══════════════════════════════════════════════════════════════════ */
/** Kotlin `shelfCardRadius`（书架卡片封面圆角；`WenkuFlightBridge.begin(radius = …)` 的入参）。 */
const SHELF_CARD_RADIUS_PX = 12;

/**
 * `AppMotion.RETURN_MS = 560` —— 归位飞行时长。幽灵卡与真实卡片完全重合的**那一刻**
 * 才能交班（`endReturnFlight`），提前交班就会出现「原位已经站好的书 + 还在半空飞的书」。
 */
const RETURN_FLIGHT_MS = 560;

/**
 * `ViewConfiguration.touchSlop` 的 web 等价物（`ShelfSelectionHost` 侧同为 8px）。
 * `ShelfMultiSelect.kt L565–581 gestureMove`：移动超过它就是滚动，长按必须作废 ——
 * 否则「手指按下去滑一下列表」也会被判成长按、直接进多选。
 */
const TOUCH_SLOP_PX = 8;

const coverElements = new Map<number, HTMLImageElement>();

function registerCoverElement(bookId: number, element: HTMLImageElement | null): void {
  if (element === null) coverElements.delete(bookId);
  else coverElements.set(bookId, element);
}

/** 交给 `WenkuCoverSnapshot` 的图像来源；元素还没挂上时返回 `null`（= Kotlin 的 State 非 Success）。 */
function coverImageSource(bookId: number): WenkuCoverImageSource | null {
  const element = coverElements.get(bookId);
  if (element === undefined || element.complete !== true || element.naturalWidth <= 0) return null;
  return { kind: 'element', element };
}

import {
  CategoryPill as ShelfCategoryPill,
  ShelfSelectBadge,
} from '@ui/components/shelf/CategoryPill';
import { ShelfRegionHeading } from '@ui/components/shelf/ShelfRegionHeading';
import { MascotEmptyState } from '@ui/components/MascotEmptyState';
import { MascotAssetMap, mascotAssetUrl } from '@core/mascot/mascotSpriteSheet';
import { useCardTweaks } from '@ui/components/CardTweaks';
import { GlassCard } from '@ui/components/GlassCard';
import { useRenderQuality } from '@ui/components/GlassQuality';
import { ScrollTiltHost, scrollTiltSampleOf, useScrollTiltSource } from '@ui/components/ScrollTilt';
import { TabScreenHeader } from '@ui/components/TabScreenHeader';
import { dateStrOf } from '@ui/lib/readingStats';
import { showToast } from '@ui/toast';
import { bootstrapLibrary, getBookRepository, useAppStore } from '@ui/state/appStore';
import { getLibraryRuntime } from '@core/library/libraryRuntime';
import { usePrivateImageSrc } from '@ui/hooks/usePrivateImageSrc';
import { FavoriteCover } from '@ui/components/favorite/FavoriteCover';
import { openOnlineBook } from '@ui/lib/openOnlineBook';
import { createSearchBook as createSourceSearchBook } from '@core/source/searchBook';
import { StarryNightBackground } from '@ui/components/StarryNightBackground';
import { playMascotEvent } from '@ui/components/mascot/MascotAnimationController';
import { DeletionUndoWindow } from '@core/app/mainViewModel';
import { formatShelfBytes } from '@core/app/navigation';
import '../../styles/homePage.css';

/* ═══════════════════════════════════════════════════════════════════
   Material icon SVG (HomeScreen.kt imports 24–43)
   ═══════════════════════════════════════════════════════════════════ */

function AddIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
    </svg>
  );
}

function CategoryIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M12 2l-5.5 9h11L12 2zm0 3.84L13.93 9h-3.87L12 5.84zM17.5 13c-2.49 0-4.5 2.01-4.5 4.5s2.01 4.5 4.5 4.5 4.5-2.01 4.5-4.5-2.01-4.5-4.5-4.5zm0 7c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5zM3 21.5h8v-1H3v1zm0-5h8v-1H3v1z" />
    </svg>
  );
}

function AutoAwesomeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z" />
    </svg>
  );
}

function MenuBookIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z" />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
    </svg>
  );
}

function LockIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5.5" y="10.5" width="13" height="9" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-8 8s3.58 8 8 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
    </svg>
  );
}

function FavoriteIcon({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
    </svg>
  );
}

function FolderIcon({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.27 2.91 2.88 2.91s2.88-1.3 2.88-2.91-1.27-2.9-2.88-2.9z" />
    </svg>
  );
}

function DeleteIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

function MoreVertIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
      <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
    </svg>
  );
}

function SelectAllIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M3 5h2V3H1v4h2V5zm0 16H1v-4h2v2h2v-2h14v2h2v-4h-2v2h-2v-2H5v2H3v-2zm0-8h2v-2h14v2h2V9H5v2H3v2zm4-4h14V7h2V5H5v2h2zm0 12h14v-2H7v2zM9 7h2v2h2V7h4V5h-8v2zm0 8h2v-2H9v2zm8-2v2h2v-2h-2z" />
    </svg>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   2212–2277 ShelfDragCover
   ═══════════════════════════════════════════════════════════════════ */

function ShelfDragCover(props: { itemKey: string; books: HomeBook[]; favSorted: FavoriteItem[] }) {
  let src: string | null = null;
  if (isFavShelfKey(props.itemKey)) {
    const raw = props.favSorted.find(
      (it) => `${SHELF_KEY_FAV_PREFIX}${it.favorite.sourceId}::${it.favorite.comicId}` === props.itemKey,
    );
    if (raw) return <FavoriteCover favorite={raw.favorite} className="hp-drag-ghost__cover" alt="" />;
  } else {
    const book = props.books.find((b) => String(b.id) === props.itemKey);
    src = book === undefined ? null : resolveCoverSrc(book.coverUri, book.isCoverValid);
  }
  return <ShelfDragImage path={src} favorite={isFavShelfKey(props.itemKey)} />;
}

function ShelfDragImage({ path, favorite }: { path: string | null; favorite: boolean }) {
  const src = usePrivateImageSrc(path);
  if (src !== null) {
    return <img className="hp-drag-ghost__cover" src={src} alt="" />;
  }
  return (
    <span className="hp-drag-ghost__fallback">
      {favorite ? <FavoriteIcon size={28} /> : <MenuBookIcon size={28} />}
    </span>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   2100–2144 MultiSelectTopBar
   ═══════════════════════════════════════════════════════════════════ */

function MultiSelectTopBar(props: {
  count: number;
  allSelected: boolean;
  onClose: () => void;
  onToggleAll: () => void;
}) {
  return (
    <div className="hp-multiselect-topbar" role="toolbar" aria-label="多选操作">
      <div className="hp-multiselect-bar">
        <button
          type="button"
          className="hp-multiselect-bar__close"
          aria-label={tr('退出多选')}
          onClick={props.onClose}
        >
          <CloseIcon />
        </button>
        <span className="hp-multiselect-bar__label">{tr('已选择')}</span>
        <span className="hp-multiselect-bar__count">{props.count}</span>
        <span className="hp-multiselect-bar__label">{tr('本')}</span>
        <button
          type="button"
          className={props.allSelected ? 'hp-ms-pill hp-ms-pill--active' : 'hp-ms-pill'}
          onClick={props.onToggleAll}
        >
          {props.allSelected ? <CloseIcon /> : <SelectAllIcon />}
          {props.allSelected ? tr('取消全选') : tr('全选')}
        </button>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1994–2089 MultiSelectActionBar
   ═══════════════════════════════════════════════════════════════════ */

function actionIcon(label: string): ReactElement {
  switch (label) {
    case '打开':
      return <MenuBookIcon size={20} />;
    case '移动':
      return <FolderIcon />;
    case '分享':
      return <ShareIcon />;
    case '取消喜欢':
      return <FavoriteIcon />;
    case '删除下载':
      return <DeleteIcon />;
    default:
      return <MoreVertIcon />;
  }
}

function MultiSelectActionBar(props: {
  actions: readonly { label: string; destructive: boolean; enabled: boolean }[];
  onPick: (label: string) => void;
}) {
  return (
    <div className="hp-actionbar">
      <div className="hp-actionbar__inner">
        {props.actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={
              action.destructive
                ? 'hp-actionbar__item hp-actionbar__item--destructive'
                : 'hp-actionbar__item'
            }
            disabled={!action.enabled}
            onClick={() => {
              if (action.enabled) props.onPick(action.label);
            }}
          >
            <span className="hp-actionbar__icon">{actionIcon(action.label)}</span>
            {tr(action.label)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   448–464 / 567–582 MoreActionSheet
   ⚠️ ShelfSelectionHost.kt L543–565 的签名里**没有 title 参数**，面板标题恒为
   「更多操作」。之前这个组件多了一个 title prop，收藏分类的长按面板就把分类名
   当成了面板标题 —— 凭空加的 UI 参数，已删除。
   ═══════════════════════════════════════════════════════════════════ */

function MoreActionSheet(props: {
  titles: readonly string[];
  onPick: (title: string) => void;
  onDismiss: () => void;
}) {
  return (
    <div className="hp-sheet-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-sheet"
        role="dialog"
        aria-label={tr('更多操作')}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="hp-sheet__title">{tr('更多操作')}</p>
        {props.titles.map((title) => (
          <button
            key={title}
            type="button"
            className="hp-sheet__row"
            onClick={() => props.onPick(title)}
          >
            {tr(title)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   402–445 CategoryPickerSheet
   ═══════════════════════════════════════════════════════════════════ */

function CategoryPickerSheet(props: {
  categories: readonly string[];
  title: string;
  onPick: (name: string) => void;
  onCreate: (name: string) => void;
  onDismiss: () => void;
}) {
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  return (
    <div className="hp-sheet-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-sheet"
        role="dialog"
        aria-label={props.title}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="hp-sheet__title">{props.title}</p>
        {props.categories.map((name) => (
          <button
            key={name}
            type="button"
            className="hp-sheet__row"
            onClick={() => props.onPick(name)}
          >
            <span className="hp-sheet__row-name">{name}</span>
            <span className="hp-sheet__primary">
              <CheckIcon />
            </span>
          </button>
        ))}
        <button type="button" className="hp-sheet__row" onClick={() => setCreating(true)}>
          <span className="hp-sheet__primary">
            <AddIcon />
          </span>
          <span className="hp-sheet__primary">＋新建分类</span>
        </button>
        {creating ? (
          <>
            <input
              className="hp-field"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={tr('分类名称')}
              aria-label={tr('分类名称')}
            />
            <button
              type="button"
              className="hp-btn-continue"
              style={{ width: '100%', marginTop: 8 }}
              disabled={newName.trim() === ''}
              onClick={() => {
                if (newName.trim() !== '') {
                  props.onCreate(newName.trim());
                  setCreating(false);
                  setNewName('');
                }
              }}
            >
              创建并放入
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   2315–2358 NewCategoryDialog
   ═══════════════════════════════════════════════════════════════════ */

function NewCategoryDialog(props: {
  title: string;
  description: string;
  onCreate: (name: string) => void;
  onDismiss: () => void;
}) {
  const [name, setName] = useState('');
  return (
    <div className="hp-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="hp-dialog__title">{props.title}</h3>
        <p className="hp-dialog__desc">{props.description}</p>
        <input
          className="hp-field"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tr('名称')}
          aria-label={tr('名称')}
        />
        <div className="hp-dialog__actions">
          <button type="button" className="hp-dialog__btn" onClick={props.onDismiss}>
            {tr('取消')}
          </button>
          <button
            type="button"
            className="hp-dialog__btn hp-dialog__btn--primary"
            disabled={name.trim() === ''}
            onClick={() => props.onCreate(name.trim())}
          >
            {tr('新建')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   360–398 CategoryDeleteDialog
   ═══════════════════════════════════════════════════════════════════ */

function CategoryDeleteDialog(props: {
  categoryName: string;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const copy = categoryDeleteCopy(props.categoryName);
  return (
    <div className="hp-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="hp-dialog__title">{copy.title}</h3>
        <p className="hp-dialog__text">{copy.text}</p>
        <div className="hp-dialog__actions">
          {copy.dismissLabel !== null ? (
            <button type="button" className="hp-dialog__btn" onClick={props.onDismiss}>
              {copy.dismissLabel}
            </button>
          ) : null}
          <button
            type="button"
            className={
              copy.isDefaultCategory
                ? 'hp-dialog__btn hp-dialog__btn--primary'
                : 'hp-dialog__btn hp-dialog__btn--danger'
            }
            onClick={copy.isDefaultCategory ? props.onDismiss : props.onConfirm}
          >
            {copy.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   467–501 MoveBookDialog
   ═══════════════════════════════════════════════════════════════════ */

function MoveBookDialog(props: {
  book: HomeBook;
  categories: readonly HomeCategory[];
  onPick: (name: string) => void;
  onDismiss: () => void;
}) {
  const available = props.categories.filter((c) => c.name !== props.book.category);
  return (
    <div className="hp-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="选择目标分类"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="hp-dialog__title">选择目标分类</h3>
        {available.length === 0 ? (
          <p className="hp-dialog__text">没有其他可用的分类。</p>
        ) : (
          available.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className="hp-sheet__row"
              onClick={() => props.onPick(cat.name)}
            >
              <span className="hp-sheet__row-name">{cat.name}</span>
            </button>
          ))
        )}
        <div className="hp-dialog__actions">
          <button type="button" className="hp-dialog__btn" onClick={props.onDismiss}>
            {tr('取消')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   504–530 DeleteBookDialog
   ═══════════════════════════════════════════════════════════════════ */

function DeleteBookDialog(props: {
  title: string;
  chapter?: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const heading = props.chapter ? (rememberStrings().isEnglish ? 'Remove chapter download' : '删除本章下载') : '移出此书';
  return (
    <div className="hp-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        onKeyDown={(event) => { if (event.key === 'Escape') props.onDismiss(); }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="hp-dialog__title">{heading}</h3>
        <p className="hp-dialog__text">{props.chapter ? props.title : `确认要将《${props.title}》从书架中移出吗？`}</p>
        <div className="hp-dialog__actions">
          <button type="button" className="hp-dialog__btn" autoFocus={props.chapter} onClick={props.onDismiss}>
            {tr('取消')}
          </button>
          <button
            type="button"
            className="hp-dialog__btn hp-dialog__btn--danger"
            onClick={props.onConfirm}
          >
            {props.chapter ? tr('删除下载') : '确认移出'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   584–627 RenameFavoriteCategoryDialog
   ═══════════════════════════════════════════════════════════════════ */

function RenameCategoryDialog(props: {
  initial: string;
  onSave: (next: string) => void;
  onDismiss: () => void;
}) {
  const [text, setText] = useState(props.initial);
  return (
    <div className="hp-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr('重命名分类')}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="hp-dialog__title">{tr('重命名分类')}</h3>
        <input
          className="hp-field"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={tr('名称')}
          aria-label={tr('名称')}
        />
        <div className="hp-dialog__actions">
          <button type="button" className="hp-dialog__btn" onClick={props.onDismiss}>
            {tr('取消')}
          </button>
          <button
            type="button"
            className="hp-dialog__btn hp-dialog__btn--primary"
            onClick={() => props.onSave(text.trim())}
          >
            {tr('保存')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   629–658 DeleteFavCategoryDialog
   ═══════════════════════════════════════════════════════════════════ */

function DeleteFavCategoryDialog(props: { onConfirm: () => void; onDismiss: () => void }) {
  return (
    <div className="hp-dialog-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={tr('删除收藏分类')}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="hp-dialog__title">{tr('删除收藏分类')}</h3>
        <p className="hp-dialog__desc">
          删除后，该分类里的收藏会移到「默认」，收藏本身不会被删除。书架分类不受影响。
        </p>
        <div className="hp-dialog__actions">
          <button type="button" className="hp-dialog__btn" onClick={props.onDismiss}>
            {tr('取消')}
          </button>
          <button
            type="button"
            className="hp-dialog__btn hp-dialog__btn--danger"
            onClick={props.onConfirm}
          >
            {tr('删除')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   661–675 / 2190–2204 PrivacyPinOverlay (VERIFY)
   ═══════════════════════════════════════════════════════════════════ */

function PrivacyPinOverlay(props: { onPinVerified(pin: string): Promise<boolean> | boolean; onDismiss(): void }) {
  return <ActualPinOverlay mode="VERIFY" onPinSet={() => {}} onPinVerified={props.onPinVerified} onDismiss={props.onDismiss} />;
}

/* ═══════════════════════════════════════════════════════════════════
   2477–2634 CategoryActionSheet
   ═══════════════════════════════════════════════════════════════════ */

function CategoryActionSheet(props: {
  category: HomeCategory;
  privacyModeEnabled: boolean;
  onToggleProtected: (next: boolean) => void;
  onDeleteRequest: () => void;
  onGoToSettings: () => void;
  onDismiss: () => void;
}) {
  const isDefault = props.category.name === DEFAULT_CATEGORY;
  const deleteBlocked = isDefault || (props.privacyModeEnabled && props.category.isProtected);
  return (
    <div className="hp-sheet-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-sheet"
        role="dialog"
        aria-label={props.category.name}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hp-sheet__row hp-sheet__row--strong">
          <span className="hp-lock-icon">
            {props.category.isProtected ? <LockIcon size={17} /> : <FolderIcon size={17} />}
          </span>
          {props.category.name}
        </div>
        {props.privacyModeEnabled ? (
          <div className="hp-sheet__row" style={{ cursor: 'default' }}>
            <span className="hp-sheet__row-name">
              <span style={{ fontSize: 13, display: 'block' }}>{tr('密码保护')}</span>
              <span style={{ fontSize: 10, color: 'rgba(24,25,28,0.45)', display: 'block' }}>
                进入此分类需要验证密码 · 无痕阅读
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={props.category.isProtected}
              aria-label={tr('密码保护')}
              className={props.category.isProtected ? 'hp-switch hp-switch--on' : 'hp-switch'}
              onClick={() => props.onToggleProtected(!props.category.isProtected)}
            />
          </div>
        ) : (
          <button
            type="button"
            className="hp-sheet__row"
            onClick={() => {
              props.onDismiss();
              props.onGoToSettings();
            }}
          >
            <span className="hp-sheet__row-name">{tr('设置密码保护')}</span>
            <span className="hp-sheet__primary">需先开启隐私模式 ›</span>
          </button>
        )}
        <button
          type="button"
          className={deleteBlocked ? 'hp-sheet__row hp-sheet__row--muted' : 'hp-sheet__row hp-sheet__row--danger'}
          disabled={deleteBlocked}
          onClick={() => {
            if (!deleteBlocked) props.onDeleteRequest();
          }}
        >
          <span className="hp-sheet__row-name">
            {isDefault ? '删除分类（默认分类不可删除）' : deleteBlocked ? protectionRequiredMessage() : tr('删除分类')}
          </span>
        </button>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   2636–2857 BookActionSheet
   ═══════════════════════════════════════════════════════════════════ */

function BookActionSheet(props: {
  book: HomeBook;
  onOpenDetail: () => void;
  onMove: () => void;
  onShare: () => void;
  onDelete: () => void;
  onDismiss: () => void;
}) {
  const coverSrc = usePrivateImageSrc(resolveCoverSrc(props.book.coverUri, props.book.isCoverValid));
  return (
    <div className="hp-sheet-scrim" role="presentation" onClick={props.onDismiss}>
      <div
        className="hp-sheet"
        role="dialog"
        aria-label={props.book.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', gap: 14, padding: '0 4px 12px' }}>
          <span className="hp-sheet__cover">
            {coverSrc !== null ? <img src={coverSrc} alt={props.book.title} /> : null}
          </span>
          <span style={{ flex: '1 1 auto', minWidth: 0 }}>
            <p className="hp-sheet__book-title">{props.book.title}</p>
            <p className="hp-sheet__book-author">{props.book.author}</p>
          </span>
        </div>
        <hr className="hp-sheet__divider" />
        <button type="button" className="hp-sheet__row" onClick={props.onOpenDetail}>
          <span className="hp-sheet__primary">
            <MenuBookIcon size={22} />
          </span>
          <span className="hp-sheet__row-name">打开详情</span>
        </button>
        <button type="button" className="hp-sheet__row" onClick={props.onMove}>
          <span className="hp-sheet__primary">
            <FolderIcon size={22} />
          </span>
          <span className="hp-sheet__row-name">移动到其他书架</span>
        </button>
        <button type="button" className="hp-sheet__row" onClick={props.onShare}>
          <span className="hp-sheet__primary">
            <ShareIcon />
          </span>
          <span className="hp-sheet__row-name">分享图书</span>
        </button>
        <button
          type="button"
          className="hp-sheet__row hp-sheet__row--danger"
          onClick={props.onDelete}
        >
          <span className="hp-sheet__row-name" style={{ color: '#dc2626' }}>
            删除图书
          </span>
        </button>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1362–1422 CategoryLockedRow
   ═══════════════════════════════════════════════════════════════════ */

function CategoryLockedRow(props: { categoryName: string; onVerify: () => void }) {
  return (
    <div className="hp-lock-row">
      <span className="hp-lock-icon">
        <LockIcon size={18} />
      </span>
      <span className="hp-lock-copy">
        <p className="hp-lock-title">{categoryLockedTitle(props.categoryName)}</p>
        <p className="hp-lock-sub">{tr(CATEGORY_LOCKED_SUBTITLE)}</p>
      </span>
      <button type="button" className="hp-lock-verify" onClick={props.onVerify}>
        {tr(CATEGORY_LOCKED_ACTION)}
      </button>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1846–1886 FavoritesLockedRow
   ═══════════════════════════════════════════════════════════════════ */

function FavoritesLockedRow(props: { onVerify: () => void }) {
  return (
    <button type="button" className="hp-lock-row hp-lock-row--button" onClick={props.onVerify}>
      <span className="hp-lock-icon">
        <LockIcon size={18} />
      </span>
      <span className="hp-lock-copy">
        <p className="hp-lock-title">{tr(FAVORITES_LOCKED_TITLE)}</p>
        <p className="hp-lock-sub">{favLockedRowText()}</p>
      </span>
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1068–1254 hero_section
   ═══════════════════════════════════════════════════════════════════ */

function HeroCover(props: { book: HomeBook }) {
  const [failed, setFailed] = useState(false);
  const src = usePrivateImageSrc(failed ? null : resolveCoverSrc(props.book.coverUri, props.book.isCoverValid));
  if (src === null) {
    return (
      <div className="home-hero__cover">
        <div className="home-hero__cover-fallback">
          <span className="home-hero__cover-fallback-icon">
            <AutoAwesomeIcon />
          </span>
          <p className="home-hero__cover-fallback-title">{props.book.title}</p>
        </div>
        <span className="home-hero__spine" aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className="home-hero__cover">
      <img
        className="home-hero__cover-img"
        src={src}
        alt={props.book.title}
        onError={() => setFailed(true)}
      />
      <span className="home-hero__spine" aria-hidden="true" />
    </div>
  );
}

function HeroSection(props: { book: HomeBook; onOpen: (book: HomeBook) => void }) {
  const progress = heroProgressPercent(props.book);
  const strings = rememberStrings();
  return (
    <section className="home-hero">
      <h2 className="home-section-title home-hero__title">{tr('正在阅读')}</h2>
      <GlassCard radius={20} padding={16} className="home-hero__card">
        <div className="home-hero__row">
          <HeroCover book={props.book} />
          <div className="home-hero__meta">
            <p className="home-hero__book-title">{props.book.title}</p>
            <p className="home-hero__author">{strings.byAuthor(props.book.author)}</p>
            <div className="home-hero__progress-row">
              <div
                className="home-progress"
                role="progressbar"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="home-progress__fill" style={{ width: `${String(progress)}%` }} />
              </div>
              <span className="home-hero__progress-label">{tr('已读')} {String(progress)}%</span>
            </div>
            <div className="home-hero__actions">
              <WenkuPillButton
                text={tr('继续阅读')}
                onClick={() => props.onOpen(props.book)}
              />
            </div>
          </div>
        </div>
      </GlassCard>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1435–1752 book card
   ═══════════════════════════════════════════════════════════════════ */

function BookCoverInner(props: { book: HomeBook }) {
  const book = props.book;
  const [failed, setFailed] = useState(false);
  const src = usePrivateImageSrc(failed ? null : resolveCoverSrc(book.coverUri, book.isCoverValid));
  const isComic = book.contentType === 'COMIC';
  if (src === null) {
    return (
      <div className="hp-book-card__fallback">
        <span className="hp-book-card__fallback-icon">
          <MenuBookIcon />
        </span>
        <p className="hp-book-card__fallback-title">{book.title}</p>
        <p
          className={
            isComic
              ? 'hp-book-card__fallback-type hp-book-card__fallback-type--comic'
              : 'hp-book-card__fallback-type'
          }
        >
          {isComic ? tr('漫画') : 'TXT'}
        </p>
      </div>
    );
  }
  return (
    <>
      <img
        className="hp-book-card__cover-img"
        src={src}
        alt={book.title}
        ref={(element) => {
          // Kotlin 侧 `coverPainter` 就是这张已解码的图（Coil `AsyncImagePainter`）；
          // Web 侧由 `<img>` 元素自己承担，挂载/卸载时登记，供 `WenkuCoverSnapshot` 光栅化。
          registerCoverElement(book.id, element);
        }}
        onError={() => setFailed(true)}
      />
      <span className="hp-book-card__cover-sheen" aria-hidden="true" />
    </>
  );
}

/* 1680–1688 ShelfSelectBadge —— ShelfSelectionHost.kt L183–223
 * ⚠️ 之前在本文件里另写了一个 aria-hidden 的简化版（没有 contentDescription、
 * 没有 0.7 的未选中缩放）。Kotlin 的语义是 `已选中` / `未选中`，且未选中时
 * scale 0.7 —— 改用 ui/components/shelf 的逐行移植件。 */

interface CardPointerHandlers {
  /**
   * 按下。**必须带上那个 DOM 事件**：`ShelfSelectionHost` 的 `onPointerDown` 里有一条
   * `ev.currentTarget.setPointerCapture(ev.pointerId)`（Kotlin 侧宿主是
   * `Box(fillMaxSize)` 上的 `Modifier.pointerInput`，整屏都是它的命中区，天然不会丢事件）。
   * 移植版把手势挂在**卡片**上，不 capture 的话：手指（尤其是鼠标）一离开这张卡，
   * pointermove / pointerup 就再也收不到 ⇒ 拖起来之后再也不能移动、抬手也没有落点判定。
   */
  onPointerDown: (key: string, event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (x: number, y: number) => void;
  onPointerUp: () => void;
}

function ShelfBookCard(props: {
  book: HomeBook;
  selected: boolean;
  hidden: boolean;
  alpha: number;
  scale: number;
  showSelectBadge: boolean;
  favKeyed: boolean;
  breathing: boolean;
  breathDelayMs: number;
  onOpen: (book: HomeBook, top: number) => void;
  onTapItem: (book: HomeBook, top: number) => void;
  handlers: CardPointerHandlers;
}) {
  const book = props.book;
  const key = String(book.id);
  const progress = bookCardProgressFraction(book);
  return (
    <div
      className="hp-book-card"
      role="button"
      tabIndex={0}
      hidden={props.hidden}
      aria-label={book.title}
      aria-pressed={props.selected}
      onPointerDown={(e) => props.handlers.onPointerDown(key, e)}
      onPointerMove={(e) => props.handlers.onPointerMove(e.clientX, e.clientY)}
      onPointerUp={props.handlers.onPointerUp}
      onPointerCancel={props.handlers.onPointerUp}
      onClick={(e) => props.onTapItem(book, e.currentTarget.getBoundingClientRect().top)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          props.onOpen(book, e.currentTarget.getBoundingClientRect().top);
        }
      }}
    >
      <div
        className={
          props.breathing ? 'hp-book-card__body hp-book-card__body--breathing' : 'hp-book-card__body'
        }
        style={{
          opacity: props.alpha,
          /* ⚠️ 必须用独立的 `scale` 长属性而不是 `transform: scale()`：
           * 呼吸动画的 @keyframes hp-shelf-breathe 也写 `transform: translateY(±3px)`，
           * 而 CSS 动画的优先级高于内联样式 —— 两者会互相覆盖，浏览态下按压缩放
           * 会被呼吸关键帧吃掉。独立长属性可以和 transform 叠加。 */
          scale: String(props.scale),
          animationDelay: `${String(props.breathDelayMs)}ms`,
        }}
      >
        <div className="hp-book-card__cover" data-cover-key={'${String(book.id)}'}>
          <BookCoverInner book={book} />
          {/* HomeScreen.kt:1535-1538 `com.example.ui.wenku.WenkuCoverSnapshot(key = book.id.toString(), painter = coverPainter)`
              —— 把这张已解码封面登记成飞行贴图（一次光栅化）。点击时
              `WenkuFlightBridge.begin` 直接取用，不在点击路径上解码。
              副作用组件，不产出 DOM。 */}
          <WenkuCoverSnapshot coverKey={String(book.id)} source={coverImageSource(book.id)} />
          <span className="hp-book-card__spine" aria-hidden="true" />
          {props.favKeyed ? (
            <span className="hp-book-card__fav" role="img" aria-label={tr('已加入我喜欢的')}>
              <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                <defs>
                  <linearGradient id="hp-heart-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FF9AAB" />
                    <stop offset="50%" stopColor="#FF4D6D" />
                    <stop offset="100%" stopColor="#DC1B52" />
                  </linearGradient>
                </defs>
                <path
                  fill="url(#hp-heart-grad)"
                  d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                />
              </svg>
            </span>
          ) : null}
          {props.showSelectBadge ? <ShelfSelectBadge selected={props.selected} /> : null}
        </div>
        <p className="hp-book-card__title">{book.title}</p>
        {book.isFinished ? (
          <span className="hp-book-card__finished">
            <CheckCircleIcon />
            {tr('已读完')}
          </span>
        ) : null}
        {bookCardShowsProgress(book) ? (
          <>
            <div className="hp-book-card__progress" aria-hidden="true">
              <div
                className="hp-book-card__progress-fill"
                style={{ width: `${String(progress * 100)}%` }}
              />
            </div>
            <p className="hp-book-card__progress-label">
              {String(book.currentChapterIndex)}/{String(book.totalChapters)} 章
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1899–1926 FavoriteCard
   ═══════════════════════════════════════════════════════════════════ */

function FavoriteGridCard(props: {
  item: FavoriteItem;
  shelfKey: string;
  selected: boolean;
  hidden: boolean;
  dimmed: boolean;
  multiSelecting: boolean;
  onOpen: (item: FavoriteItem) => void;
  onTapItem: (key: string) => void;
  handlers: CardPointerHandlers;
}) {
  const item = props.item;
  const fav = item.favorite;
  const meta = favCardMeta(item);
  const sourceName = getLibraryRuntime()?.sourceManager?.getSource(fav.sourceId)?.name ?? fav.sourceId;
  const classes = [
    'hp-fav-card',
    props.dimmed ? 'hp-fav-card--dimmed' : '',
    props.selected ? 'hp-fav-card--selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={classes}
      role="button"
      tabIndex={0}
      hidden={props.hidden}
      aria-label={fav.title}
      aria-pressed={props.selected}
      /* FavoritesPanel.kt L296–300 `pressAnim = if (pressed) 0.97f else 1f` ——
       * Web 侧由 homePage.css 的 `.hp-fav-card:active { transform: scale(0.97) }`
       * 承担（同一个 0.97）。这里不再叠一层内联缩放，否则会平方成 0.9409。 */
      onPointerDown={(e) => props.handlers.onPointerDown(props.shelfKey, e)}
      onPointerMove={(e) => props.handlers.onPointerMove(e.clientX, e.clientY)}
      onPointerUp={props.handlers.onPointerUp}
      onPointerCancel={props.handlers.onPointerUp}
      onClick={() => props.onTapItem(props.shelfKey)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          props.onOpen(item);
        }
      }}
    >
      <div className="hp-fav-card__cover">
        <FavoriteCover favorite={fav} className="hp-fav-card__cover-img" alt={fav.title} />
        {meta.hasUpdate ? <span className="hp-fav-card__tag hp-fav-card__tag--update">{tr('更新')}</span> : null}
        {meta.unread > 0 ? (
          <span className="hp-fav-card__tag hp-fav-card__tag--unread">{tr('未读')} {String(meta.unread)} 话</span>
        ) : null}
        <span className="hp-fav-card__tag hp-fav-card__tag--source">{sourceName}</span>
        {item.downloadedChapters > 0 ? (
          <span className="hp-fav-card__tag hp-fav-card__tag--downloaded">
            {tr('已下载')} {String(item.downloadedChapters)} 话
          </span>
        ) : null}
        {props.multiSelecting ? <ShelfSelectBadge selected={props.selected} /> : null}
        {meta.dead ? (
          <span className="hp-fav-card__dead" role="img" aria-label={tr('来源失效')}>
            <WarningIcon />
          </span>
        ) : null}
      </div>
      <p className="hp-fav-card__title">{fav.title}</p>
      <p className="hp-fav-card__subtitle">{meta.subtitle}</p>
      {meta.ratio !== null ? (
        <div className="hp-fav-card__progress" aria-hidden="true">
          <div
            className="hp-fav-card__progress-fill"
            style={{ width: `${String(meta.ratio * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   1307–1355 分类胶囊（落点目标）
   ⚠️ 之前用的是 @ui/components/Chips 的简化胶囊：它没有 dropHighlight，
   而且对 `locked` 直接 `disabled` —— Android 侧受保护分类**照样可点**，
   点击走 PIN 验证（L1341–1346 `locked -> pinVerifyFor = cat`）。改用
   ui/components/shelf/CategoryPill（ShelfChips.kt L61–184 的逐行移植件）。
   ═══════════════════════════════════════════════════════════════════ */

function CategoryDropPill(props: {
  cat: HomeCategory;
  count: number;
  selected: boolean;
  locked: boolean;
  dropId: string | null;
  dropHighlight: boolean;
  registerTarget: (id: string, el: HTMLElement | null) => void;
  onClick: () => void;
  onLongClick: () => void;
}) {
  return (
    <span
      className={
        props.dropId !== null
          ? 'hp-cat-pill-wrap hp-cat-pill-wrap--drop'
          : 'hp-cat-pill-wrap'
      }
      ref={(el) => {
        if (props.dropId !== null) props.registerTarget(props.dropId, el);
      }}
    >
      <ShelfCategoryPill
        name={props.cat.name}
        selected={props.selected}
        locked={props.locked}
        count={props.count}
        dropHighlight={props.dropHighlight}
        onClick={props.onClick}
        onLongClick={props.onLongClick}
      />
    </span>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   974–1017 whole-page empty state / 1360–1433 shelf empty / 1887–1897 fav empty
   / 1928–1989 bottom stats — 模块级组件（不得在渲染期创建组件）
   ═══════════════════════════════════════════════════════════════════ */

/* 974–1017 whole-page empty state
 * ⚠️ 顺序按 HomeScreen.kt：先 MascotEmptyState（actionLabel = 立即前往在线书库），
 *    再 Spacer(8.dp)，最后才是 testTag="empty_bookshelf_import_button" 的
 *    「或者 导入本地 TXT / EPUB / Comic 文件」。之前把导入按钮排到了前面。 */
function EmptyShelf(props: { onImport: () => void; onGoLibrary: () => void }) {
  return (
    <div className="hp-empty">
      <MascotEmptyState
        testTagPrefix={EMPTY_SHELF_TEST_TAG}
        mascotSrc={mascotAssetUrl(MascotAssetMap.sad)}
        title={tr(EMPTY_SHELF_TITLE)}
        description={tr(EMPTY_SHELF_DESCRIPTION)}
        actionLabel={tr(EMPTY_SHELF_ACTION)}
        onActionClick={props.onGoLibrary}
      />
      <button
        type="button"
        className="hp-empty__import"
        data-testid="empty_bookshelf_import_button"
        onClick={props.onImport}
      >
        {tr(EMPTY_SHELF_IMPORT_LABEL)}
      </button>
    </div>
  );
}

function ShelfEmptyState(props: {
  categoryLocked: boolean;
  categoryName: string;
  onImport: () => void;
  onVerify: () => void;
}) {
  if (props.categoryLocked) {
    return <CategoryLockedRow categoryName={props.categoryName} onVerify={props.onVerify} />;
  }
  return (
    <MascotEmptyState
      testTagPrefix={CATEGORY_EMPTY_TEST_TAG}
      mascotSrc={mascotAssetUrl(MascotAssetMap.sad)}
      title={categoryEmptyTitle()}
      description={categoryEmptyDescription(props.categoryName)}
      actionLabel={tr(CATEGORY_EMPTY_ACTION)}
      onActionClick={props.onImport}
    />
  );
}

function FavEmptyState(props: { onGoLibrary: () => void }) {
  return (
    <MascotEmptyState
      testTagPrefix={EMPTY_FAVORITES_TEST_TAG}
      mascotSrc={mascotAssetUrl(MascotAssetMap.idle)}
      title={tr(EMPTY_FAVORITES_TITLE)}
      description={tr(EMPTY_FAVORITES_DESCRIPTION)}
      actionLabel={tr(EMPTY_FAVORITES_ACTION)}
      onActionClick={props.onGoLibrary}
    />
  );
}

function ReadingStatsCard(props: {
  todayReadSeconds: number;
  streakDays: number;
  onOpenStats: () => void;
}) {
  return (
    <section className="home-stats">
      <h2 className="home-section-title home-stats__title">{tr('阅读统计')}</h2>
      <GlassCard
        radius={16}
        padding={16}
        className="home-stats__card"
        onClick={props.onOpenStats}
      >
        <div className="home-stats__row">
          <div className="home-stats__copy">
            {/* HomeScreen.kt:2266-2274 —— `tr("今日已阅读 ") + WenkuCountUp(value = minutes.toFloat(),
                format = { v -> v.toInt().toString() }) + " 分钟"`。
                尾段 `" 分钟"` 在 Kotlin 原文里**没有** `tr(...)` 包裹（是裸字符串模板），
                所以这里也直写中文，不进 strings.ts 词表（词表 key 数必须与 Strings.kt 逐条相等）。 */}
            <p className="home-stats__today">
              {tr('今日已阅读 ')}
              {/* HomeScreen.kt:2266-2274 —— `WenkuCountUp(value = minutes.toFloat(), format = { v -> v.toInt().toString() })`
                  嵌在 `tr("今日已阅读 ") … " 分钟"` 中间，所以三段拼在同一个 `<p>` 里。
                  不能整段交给 `todayReadTimeText()`：那会把数字写死成静态文本，340ms settle 滚动就丢了。 */}
              <WenkuCountUp
                value={todayReadMinutes(props.todayReadSeconds)}
                format={(v) => String(Math.trunc(v))}
              />
              {' 分钟'}
            </p>
            <p className="home-stats__subtitle">{tr('保持阅读，遇见更好的自己。')}</p>
          </div>
          <div className="home-stats__streak">
            <span className="home-stats__streak-star" aria-hidden="true">
              ★
            </span>
            {streakDaysText(props.streakDays)}
          </div>
        </div>
      </GlassCard>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   HomeScreen.kt 118 — the composable
   ═══════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════
   E96 · 删除的 8 秒撤销窗口（令牌表活在模块作用域）
   ═══════════════════════════════════════════════════════════════════ */

/**
 * Kotlin `MainViewModel.kt:885-905` —— `deletionScope` + `pendingDeleteTokens`
 * 的等价物，直接复用 `@core/app/mainViewModel` 的 `DeletionUndoWindow`：
 *   - `schedule(token)` → Promise，**8 秒后** resolve；
 *     `true` = 令牌还在（没人点撤销）⇒ 该落库；`false` = 已被 `cancel` ⇒ 不许落库。
 *   - `cancel(token)` → `pendingDeleteTokens.remove(token)`。
 *
 * ⚠️ 为什么是模块级而不是 `useRef`：Kotlin 的注释（L882-884）说得很直白 ——
 *   「提交必须挂在 Activity 级作用域上：挂在 rememberCoroutineScope 上时，
 *    8 秒内离开该界面协程就被取消，删除被静默丢弃（界面显示已删、实际什么都没删）」。
 * 组件卸载会清掉 effect 里的定时器，所以窗口令牌表必须活在模块作用域：
 * 8 秒内切 tab / 进阅读器 / 卸载书架页都不会取消提交。
 */
const deletionUndoWindow = new DeletionUndoWindow();

/**
 * 每批一个独立 token（Kotlin `MainActivity.kt:1038` `UUID.randomUUID().toString()`）。
 * 语义要求只是「同一次运行内唯一、批与批不互相覆盖」，递增序号即可，
 * 且让测试不必解析随机值。
 */
let deletionTokenSeq = 0;
function nextDeletionToken(): string {
  deletionTokenSeq += 1;
  return `shelf-delete-${String(deletionTokenSeq)}`;
}

/** 一批等待落库的删除（MainActivity.kt:770-776 `pendingDeleteBooks`）。 */
interface PendingBookDeletion {
  readonly token: string;
  readonly ids: readonly number[];
}

// Recheck the actual volume, not the aggregate card. The row or PIN grant can
// change while the prompt is open, or before the undo period expires.
async function canDeleteDownloadedChapter(target: HomeBook, row: BookRow): Promise<boolean> {
  if (row.id !== target.id || row.contentType !== 'COMIC' || row.filePath !== target.filePath ||
      row.sourceId !== target.sourceId || row.comicId !== target.comicId ||
      (row.category ?? DEFAULT_CATEGORY) !== target.category) return false;
  const category = await getBookRepository()?.getCategoryByName(target.category);
  return !!category && getPrivacyService().canAccessCategory(homeCategoryFromRow(category));
}

export type ShelfReturnAnchor = { id: number; category: string; top: number };

export function HomePage({ shelfReturn }: { shelfReturn?: React.RefObject<ShelfReturnAnchor | null> } = {}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const pendingReturn = useRef<ShelfReturnAnchor | null>(null);
  useLayoutEffect(() => {
    pendingReturn.current = shelfReturn?.current ?? null;
  }, [shelfReturn]);

  /* ── Android: injected params (118–183) ── */
  const storeBooks = useAppStore((s) => s.books);
  const setRoute = useAppStore((s) => s.setRoute);
  const setTab = useAppStore((s) => s.setTab);
  const setCurrentBookId = useAppStore((s) => s.setCurrentBookId);
  const openBook = useAppStore((s) => s.openBook);
  const addCategory = useAppStore((s) => s.addCategory);

  const platform = useMemo(() => getPlatform(), []);
  const favorites = useMemo(
    () =>
      getLibraryRuntime()?.favorites ?? createFavoriteRepository({
        dao: new FavoriteDao(platform.db),
        // Android injects the ComicSource resolver from LibraryViewModel
        // (MainViewModel.kt 57–61). The TS build has no live source registry yet,
        // so update checks degrade to "mark stale" — same fallback shape as
        // Android when comicSourceProvider returns null.
        comicSourceOf: () => Promise.resolve(null),
      }),
    [platform],
  );
  const settings = useMemo(() => new SettingsRepository(platform.db), [platform]);
  const prefs = useMemo<PreferencesManager>(() => createPreferencesManager(platform.db), [platform]);

  /* ── Android: data (books / categories / favoriteItems / …) ── */
  const [allBooks, setAllBooks] = useState<HomeBook[]>([]);
  /**
   * Kotlin `MainActivity.kt:770-776` ——
   *   `pendingDeleteBooks`（软删除清单）+ `visibleBooks = books - pendingDeleteBooks`。
   * 删除先「藏」起来（卡片立刻消失、DB 一行不动），8 秒到期才真正落盘；
   * 撤销 = 把这一批从清单里摘掉，卡片自己回来。
   */
  const [pendingDeletions, setPendingDeletions] = useState<readonly PendingBookDeletion[]>([]);
  const pendingDeleteIds = useMemo(
    () => new Set(pendingDeletions.flatMap((batch) => batch.ids)),
    [pendingDeletions],
  );
  const books = useMemo(
    () => allBooks.filter((book) => !pendingDeleteIds.has(book.id)),
    [allBooks, pendingDeleteIds],
  );
  const [categories, setCategories] = useState<HomeCategory[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<FavoriteItem[]>([]);
  const [favoriteKeys, setFavoriteKeys] = useState<ReadonlySet<string>>(new Set<string>());
  const [favoriteCategories, setFavoriteCategories] = useState<string[]>([]);
  const [storeLoaded, setStoreLoaded] = useState(false);

  /* ── Android: 137 todayReadSecondsFlow / 186 streakDaysFlow ── */
  const [todayReadSeconds, setTodayReadSeconds] = useState(0);
  const [streakDays, setStreakDays] = useState(0);
  /* ── Android: 143 privacyModeEnabled / 176 favoritesProtected ── */
  const [privacyModeEnabled, setPrivacyModeEnabled] = useState(() => getPrivacyService().getSnapshot().enabled);
  const [favoritesProtected, setFavoritesProtected] = useState(true);
  const [unlockedCategoryIds, setUnlockedCategoryIds] = useState<ReadonlySet<number>>(
    new Set<number>(),
  );

  /* ── Android: 197–199 / 212 `search: ShelfSearchState = rememberShelfSearchState()` ──
     Kotlin 的搜索**不是**本页就地过滤，而是 `ShelfSearchPlane`（`ui/shelf/ShelfSearch.kt`
     L126-179）盖住书架的独立面板：`expanded / query / field / motion / mounted / covered`
     全部活在这份保留态里。之前这里只有 `searchQuery`/`debouncedQuery`/`isSearchExpanded`
     三个本页 useState，面板（`src/ui/components/shelf/ShelfSearch.tsx`）从未被挂载，
     于是「全部/书名/作者」字段、双分组（我的书架 / 我喜欢的）、`N 项` 计数、
     覆盖式面板与错峰入场全部不可达。现在直接用移植好的原语，
     `HomeScreen.kt:867-875` 的入参逐项照搬（见下方 `<ShelfSearchPlane>`）。 */
  const shelfSearch = useShelfSearchState();
  const isSearchExpanded = shelfSearch.expanded;

  /** `HomeScreen.kt:242-246 dismissSearchKeyboard()`：收起时清焦点（Web 的键盘就是焦点）。 */
  const dismissSearchKeyboard = useCallback((): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  }, []);

  /**
   * `WenkuExpandableSearch(requestKeyboard = search.requestKeyboard,
   *  onKeyboardRequested = { search.requestKeyboard = false })`（HomeScreen.kt:861-862）：
   * `open()` 把 `requestKeyboard` 置 true，展开后由搜索框请求一次焦点并立刻消费该标志。
   */
  const searchRequestKeyboard = shelfSearch.requestKeyboard;
  const clearSearchKeyboardRequest = shelfSearch.clearKeyboardRequest;
  useEffect(() => {
    if (!searchRequestKeyboard) return;
    searchInputRef.current?.focus();
    clearSearchKeyboardRequest?.();
  }, [searchRequestKeyboard, clearSearchKeyboardRequest]);
  /* ── Android: 209 selectedCategory (held by MainActivity in Kotlin) ──
     AMENDMENT: `var shelfCategory by rememberSaveable { mutableStateOf(DEFAULT_CATEGORY) }`
     lives at `MainActivity.kt:629`, i.e. **above** HomeScreen, precisely because
     opening a book navigates to another destination and HomeScreen leaves the
     composition. A page-local `useState` reset to 「默认」 on every tab switch /
     reader round-trip, so the selection now lives in `appStore` (app lifetime,
     same as the Activity-held Kotlin value; `rememberSaveable`'s process-death
     restore has no counterpart here, so no new persistence is introduced). */
  const shelfCategory = useAppStore((s) => s.shelfCategory);
  const setShelfCategory = useAppStore((s) => s.setShelfCategory);
  const reconcileShelfCategory = useAppStore((s) => s.reconcileShelfCategory);
  /* ── Android: 222–250 dialog / sheet / selection state ── */
  const [sortBy, setSortBy] = useState(0);
  const [selection, setSelection] = useState<ShelfSelectionState>(() => createShelfSelection());
  const { reduceMotion } = useMotion();
  const { pressStrength } = useCardTweaks();
  useShelfDockVisibility(selection.phase, reduceMotion);
  const [chapterToDelete, setChapterToDelete] = useState<HomeBook | null>(null);
  const checkingChapter = useRef<symbol | null>(null);
  const [pickedSeries, setPickedSeries] = useState<ComicArchiveGroup | null>(null);
  const [bookToDelete, setBookToDelete] = useState<HomeBook | null>(null);
  const [bookToMove, setBookToMove] = useState<HomeBook | null>(null);
  const [categoryToDelete, setCategoryToDelete] = useState<HomeCategory | null>(null);
  const [categorySheetFor, setCategorySheetFor] = useState<HomeCategory | null>(null);
  const [protectionRemovalId, setProtectionRemovalId] = useState<number | null>(null);
  const [pinVerifyFor, setPinVerifyFor] = useState<HomeCategory | null>(null);
  const [showAddCategoryDialog, setShowAddCategoryDialog] = useState(false);
  const [showAddFavoriteCategoryDialog, setShowAddFavoriteCategoryDialog] = useState(false);
  const [bulkCategoryTarget, setBulkCategoryTarget] = useState(-1);
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [favCategorySheetFor, setFavCategorySheetFor] = useState<string | null>(null);
  const [favCategoryRenameFor, setFavCategoryRenameFor] = useState<string | null>(null);
  const [favCategoryDeleteFor, setFavCategoryDeleteFor] = useState<string | null>(null);
  const [favoritesPinFor, setFavoritesPinFor] = useState(false);
  const [favoritesUnlocked, setFavoritesUnlocked] = useState(false);
  useEffect(() => {
    const service = getPrivacyService();
    const update = (): void => {
      const state = service.getSnapshot(); if (!state.loaded) return;
      setPrivacyModeEnabled(state.enabled); setFavoritesUnlocked(state.favoritesUnlocked); setUnlockedCategoryIds(new Set(state.unlockedCategoryIds));
    };
    const unsubscribe = service.subscribe(update);
    void service.ready().then(update).catch((error: unknown) => showToast(error instanceof Error ? error.message : '无法读取隐私保护状态'));
    return unsubscribe;
  }, []);
  const [pendingNewCategoryKeys, setPendingNewCategoryKeys] = useState<readonly string[]>([]);
  const [favoriteCategory, setFavoriteCategory] = useState(ALL_FAV_CATEGORY);
  const [favoriteSort] = useState(FavoriteSort.RECENT_FAVORITE);
  const [favoriteRefreshing, setFavoriteRefreshing] = useState(false);
  const [undo, setUndo] = useState<{ message: string; action: (() => void) | null } | null>(null);
  const [hoverTarget, setHoverTarget] = useState<string | null>(null);
  const [screenWidthDp, setScreenWidthDp] = useState(375);
  /**
   * Android 237–238 `var use3dShelf by remember(shelfPrefs) { mutableStateOf(shelfPrefs.shelfUses3dView) }`
   * / `use3dFavorites`。SharedPreferences 是同步读；Web 侧存储是异步的，所以先摆默认值
   * `true`（与 `PreferencesManager` 的默认值一致），挂载后按落库值覆盖（见下方 effect）。
   */
  const [use3dShelf, setUse3dShelf] = useState(true);
  const [use3dFavorites, setUse3dFavorites] = useState(true);
  /**
   * Android 224 `var longPressBook by remember { mutableStateOf<Book?>(null) }` —
   * 声明了但 HomeScreen.kt 里**没有任何一处**给它赋值（长按手势被拖拽宿主接管），
   * 因此 BookActionSheet 在 Kotlin 里其实是不可达 UI。这里逐字保留该语义。
   */
  const [longPressBook, setLongPressBook] = useState<HomeBook | null>(null);
  useEffect(() => platform.appLifecycle.subscribe((foreground) => {
    if (foreground) return;
    setProtectionRemovalId(null); setPinVerifyFor(null); setFavoritesPinFor(false);
    setCategorySheetFor(null); setCategoryToDelete(null); setBookToMove(null); setBookToDelete(null); setLongPressBook(null);
    setFavCategorySheetFor(null); setFavCategoryRenameFor(null); setFavCategoryDeleteFor(null); setShowMoreSheet(false);
    checkingChapter.current = null;
    setPickedSeries(null);
    setChapterToDelete(null);
    setSelection(createShelfSelection());
  }), [platform]);

  const aliveRef = useRef(true);
  const undoTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pointerKeyRef = useRef<string | null>(null);
  /** `WenkuExpandableSearch(focusRequester = searchFocusRequester)` 的 Web 等价物。 */
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const targetRectsRef = useRef(new Map<string, Rect>());
  const targetElsRef = useRef(new Map<string, HTMLElement>());
  const selectionRef = useRef(selection);
  const hoverRef = useRef<string | null>(null);
  /**
   * 长按手势的起点 + 「已滑走」标记（`ShelfMultiSelect.kt L565–581 gestureMove` 的
   * `aborted` / `moved`）。宿主把这两者放在手势记录对象里，页面没有那个对象，
   * 用两个 ref 承载同样的语义。
   */
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const gestureAbortedRef = useRef(false);
  /** 长按已经派发过 ⇒ 紧随其后的 `click` 不算一次点击（Kotlin 抬手分支只对短按调 onTapItem）。 */
  const longPressFiredRef = useRef(false);
  /** 一次长按之后紧跟的那个 click 必须被吞掉（否则拖完就"顺手打开"了那本书）。 */
  const suppressTapRef = useRef(false);
  /** 归位飞行的批次号（Kotlin `flightSeq`：只有**最新**那一批的 onDone 才能交班）。 */
  const returnFlightSeqRef = useRef(0);
  /** Android 264 `var dragHintShown by remember { mutableIntStateOf(prefs.shelfDragHintShown) }` */
  const dragHintShownRef = useRef(0);

  /* ── E98 滚动惯性倾斜（GlassCard.kt L384/L428 + MainActivity.kt L369-375）──
     Android 是 `LazyGridState.scrollTiltSource()`；web 侧书架页的滚动容器是
     外壳 `.tab-content`（页面自己不在滚动节点里）：
     ① ScrollTiltHost 只在 MAX 档挂载（Kotlin `if (renderQuality == MAX)` 同款
        门控），每帧把 `--glass-tilt-deg` 写到 `.home-page` 根；GlassCard 的
        transform 用 `var()` 延迟读取 → 滚动期间零 React 渲染；
     ② useScrollTiltSource 挂在书架 section 上，帧率级上报像素速度，跨界帧用
        item 真实高度做像素守恒（ScrollTilt.kt L220-231）；
     ③ 掉回 HIGH 立刻卸载并 reset（Kotlin 的 else 分支）。 */
  const scrollQuality = useRenderQuality();
  const { controller: scrollTilt, hostRef: scrollTiltHostRef } = ScrollTiltHost({
    enabled: scrollQuality === 'MAX',
  });
  const shelfTiltRef = useRef<HTMLElement | null>(null);
  const readScrollSample = useCallback(() => scrollTiltSampleOf(shelfTiltRef.current), []);
  useScrollTiltSource(scrollTilt, readScrollSample);

  /* Event handlers read the latest selection through a ref (never during render). */
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  /* ═══════════════ 209 selectedCategory = shelfCategory ═══════════════ */

  /**
   * 212–221 `LaunchedEffect(categories) { … onShelfCategoryChange(fallback) }`：
   * 分类列表**非空**才代表它已经到达、可以当权威（Kotlin 同样先 `names.isNotEmpty()`
   * 才回退），否则「还没加载完」会把用户选的分类误重置成默认。
   * 渲染期再解析一次只是为了避免「列表已变、store 还没写回」的那一帧闪到已删除分类；
   * 写 store 的动作放在下面的 effect（Android 也是 `onShelfCategoryChange` 回写）。
   */
  const selectedCategory = useMemo(() => {
    const names = categories.map((c) => c.name);
    return resolveShelfCategory(shelfCategory, names) ?? shelfCategory;
  }, [categories, shelfCategory]);

  useEffect(() => {
    if (categories.length === 0) return;
    reconcileShelfCategory(categories.map((c) => c.name));
  }, [categories, reconcileShelfCategory]);

  /* ═══════════════ data loading (Room Flow → async getter + listener) ═══════════════ */

  /** MainViewModel.kt 474–483 — isCoverValid 的文件存在性探测 */
  const probeCovers = useCallback(
    async (rows: readonly BookRow[]): Promise<Map<number, boolean>> => {
      const map = new Map<number, boolean>();
      for (const row of rows) {
        const id = row.id ?? 0;
        if (row.coverUri === null || row.coverUri === '') {
          map.set(id, false);
          continue;
        }
        map.set(id, /^(https?:|data:|blob:|capacitor:)/i.test(row.coverUri) || await platform.fs.exists(coverFilePath(row.coverUri)));
      }
      return map;
    },
    [platform],
  );

  const reloadShelf = useCallback(async (): Promise<void> => {
    const repo = getBookRepository();
    if (repo === null) return;
    const rows = await repo.getBookshelf();
    const valid = await probeCovers(rows);
    const catRows = await repo.listCategories();
    if (!aliveRef.current) return;
    setAllBooks(rows.map((row) => homeBookFromRow(row, valid.get(row.id ?? 0) ?? false)));
    setCategories(catRows.map(homeCategoryFromRow));
    setStoreLoaded(true);
  }, [probeCovers]);

  const reloadFavorites = useCallback(async (): Promise<void> => {
    const favs = await favorites.favorites();
    const [keys, progressMap, cats] = await Promise.all([
      favorites.favoriteKeys(),
      favorites.progressByKey(),
      favorites.favoriteCategories(),
    ]);
    if (!aliveRef.current) return;
    setFavoriteItems(
      // Android 的 favoriteItems 由 ViewModel 从仓储算，**不**过滤软删除清单
      // （只有书架视图吃 `visibleBooks`），所以这里用全量 allBooks。
      assembleFavoriteItems({ favorites: favs, progressByKey: progressMap, books: allBooks }),
    );
    setFavoriteKeys(keys);
    setFavoriteCategories(cats.map((c) => c.name));
  }, [favorites, allBooks]);

  const reloadStats = useCallback(async (): Promise<void> => {
    await flushReadingStatistics(getBookRepository());
    const [today, streak, privacy, favProt, hint] = await Promise.all([
      prefs.getDailyReadTime(dateStrOf(new Date())),
      prefs.calculateStreak(),
      getPrivacyService().ready().then((state) => state.enabled),
      prefs.favoritesProtected(),
      prefs.shelfDragHintShown(),
    ]);
    if (!aliveRef.current) return;
    setTodayReadSeconds(today);
    setStreakDays(streak);
    setPrivacyModeEnabled(privacy);
    setFavoritesProtected(favProt);
    dragHintShownRef.current = Math.min(hint, DRAG_HINT_MAX_SHOWS);
  }, [prefs]);

  /* ═══════════════ 237–238 3D 书架偏好的首读 ═══════════════
     Kotlin 是 `remember(shelfPrefs) { mutableStateOf(shelfPrefs.shelfUses3dView) }`，
     SharedPreferences 同步读、首帧就是落库值。Web 侧存储是异步的，只能在挂载后读：
     读到之前用默认值 `true`，**读取失败也保持 true**（与 `PreferencesManager` 的
     `getBoolean(key, true)` 兜底一致，不会把用户的书架意外降级成列表）。 */
  useEffect(() => {
    let alive = true;
    void prefs.shelfUses3dView().then(
      (on) => {
        if (alive) setUse3dShelf(on);
      },
      () => undefined,
    );
    void prefs.favoritesUse3dView().then(
      (on) => {
        if (alive) setUse3dFavorites(on);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [prefs]);

  /* ═══════════════ bootstrap ═══════════════ */
  useEffect(() => {
    aliveRef.current = true;
    void (async () => {
      await bootstrapLibrary();
      await reloadShelf();
      await reloadStats();
    })();
    return () => {
      aliveRef.current = false;
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    };
  }, [reloadShelf, reloadStats]);

  // Favorites depend on the current shelf snapshot. Updating them must not
  // trigger another shelf reload, which allocates a new books array each time.
  useEffect(() => { void reloadFavorites(); }, [reloadFavorites]);

  /* ═══════════════ store books listener (HomeScreen 119 `books`) ═══════════════ */
  useEffect(() => {
    if (!storeLoaded) return;
    void reloadShelf();
  }, [storeBooks, storeLoaded, reloadShelf]);

  /* ═══════════════ 201–205 search debounce 300 ms ═══════════════
     ⚠️ 已删除。Android 的搜索**不改**书架本体：`filteredBooks`（L347-350）只按
     `selectedCategory` 过滤，关键词过滤只发生在 `ShelfSearchResults` 内部（250 ms
     防抖，`ui/shelf/ShelfSearch.kt` L219-223）。这一页原本的 300 ms 就地过滤会
     把「面板结果」和「网格内容」混成同一份数据 —— 面板打开时点分类、点返回都会
     看到被关键词裁过的书架，与安卓不同。现由 `shelfSearch` 的保留态承担。 */

  /* ═══════════════ 255–260 favorite update probe (1500 ms) ═══════════════ */
  const favoriteProbeDoneRef = useRef(false);
  useEffect(() => {
    if (favoriteProbeDoneRef.current) return;
    favoriteProbeDoneRef.current = true;
    let timer = 0;
    void (async () => {
      setFavoriteRefreshing(true);
      await favorites.checkUpdates(false).catch(() => 0);
      timer = window.setTimeout(() => setFavoriteRefreshing(false), 1500);
      await reloadFavorites();
    })();
    return () => window.clearTimeout(timer);
  }, [favorites, reloadFavorites]);

  /* ═══════════════ 265–271 drag hint, max 3 shows ═══════════════
     Kotlin 把计数写在一个 LaunchedEffect(shelfSelection.phase) 里；这里改成在
     长按进入多选的事件回调里自增（ref + 持久化），语义相同且不触发
     setState-in-effect 级联渲染。`showDragHint` 在 Kotlin 里同样从未被读取，
     故不渲染提示条（见 dragHintShownRef 注释）。 */
  const bumpDragHint = useCallback((): void => {
    if (dragHintShownRef.current >= DRAG_HINT_MAX_SHOWS) return;
    const next = nextDragHintShown(dragHintShownRef.current);
    dragHintShownRef.current = next;
    void settings.setInt('shelf_drag_hint_shown', next);
  }, [settings]);

  /* ═══════════════ 687–695 ShelfHeal: rescue orphan-category books ═══════════════ */
  const healDoneRef = useRef(new Set<string>());
  useEffect(() => {
    if (categories.length === 0) return;
    const orphans = orphanBooks(books, categories);
    if (orphans.length === 0) return;
    const signature = orphans
      .map((b) => String(b.id))
      .sort()
      .join(',');
    if (healDoneRef.current.has(signature)) return;
    healDoneRef.current.add(signature);
    console.warn(SHELF_HEAL_LOG_TAG, shelfHealLogMessage(orphans.length));
    void (async () => {
      const repo = getBookRepository();
      if (repo === null) return;
      for (const book of orphans) {
        const row = await repo.getBook(book.id);
        if (row === null) continue;
        await repo.updateBook({ ...row, category: DEFAULT_CATEGORY });
      }
      await reloadShelf();
    })();
  }, [books, categories, reloadShelf]);

  /* ═══════════════ 281–294 pending new-category move ═══════════════ */
  useEffect(() => {
    if (pendingNewCategoryKeys.length === 0) return;
    const target = categories[categories.length - 1]?.name;
    if (target === undefined) return;
    const keys = pendingNewCategoryKeys;
    const { bookKeys, favKeys } = splitShelfKeys(keys);
    const bookSet = new Set(bookKeys);
    void (async () => {
      const repo = getBookRepository();
      if (repo !== null) {
        for (const book of books) {
          if (!bookSet.has(String(book.id))) continue;
          const row = await repo.getBook(book.id);
          if (row === null) continue;
          await repo.updateBook({ ...row, category: target });
        }
      }
      if (favKeys.length > 0) await favorites.moveToCategory(favKeys, target);
      // E97 · Kotlin HomeScreen.kt:383 新建分类后落到新分类 → `onMoveBook` → MoveBook
      if (bookKeys.length > 0) playMascotEvent('MoveBook');
      setPendingNewCategoryKeys([]);
      await reloadShelf();
      await reloadFavorites();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, pendingNewCategoryKeys]);

  /* ═══════════════ 1018–1023 adaptive column count ═══════════════ */
  useEffect(() => {
    const measure = () => setScreenWidthDp(Math.round(window.innerWidth));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  /* ═══════════════ derived values (all useMemo) ═══════════════ */

  /** 299–305 */
  const protectedCategoryNames = useMemo(
    () => new Set(categories.filter((c) => c.isProtected).map((c) => c.name)),
    [categories],
  );
  /**
   * `HomeScreen.kt:334-343` —— `inaccessibleCategories`：隐私模式开启时，
   * 「受保护分类」减去「本进程已用 PIN 解锁的分类」，正是搜索面板要排除的集合
   * （L871 `inaccessibleCategories = inaccessibleCategories`）。
   * Kotlin 的 `remember` 依赖里还带 `pinVerifyFor?.id`（正在验证的那个分类先算作
   * 已解锁，验证通过后才落进 `unlockedCategoryIds`）；iOS 的 PIN 覆盖层在
   * `unlockedCategoryIds` 写入后立即关闭，所以这里不需要那条额外依赖。
   */
  const inaccessibleCategories = useMemo<ReadonlySet<string>>(() => {
    if (!privacyModeEnabled) return new Set<string>();
    const unlockedNames = new Set(
      categories.filter((c) => unlockedCategoryIds.has(c.id)).map((c) => c.name),
    );
    return new Set([...protectedCategoryNames].filter((name) => !unlockedNames.has(name)));
  }, [privacyModeEnabled, protectedCategoryNames, unlockedCategoryIds, categories]);
  // JS `in` checks object property names, not category membership in a Set.
  const catLocked = inaccessibleCategories.has(selectedCategory);

  /** 188–195 */
  const hero = useMemo(() => currentlyReading(books), [books]);

  /** 1027–1034 */
  const heroLocked = useMemo(
    () =>
      heroCategoryLocked({
        bookCategory: hero.category,
        privacyModeEnabled,
        protectedCategoryNames,
        unlockedCategoryIds,
        categories,
      }),
    [hero.category, privacyModeEnabled, protectedCategoryNames, unlockedCategoryIds, categories],
  );

  /** 314–322 + 327–333 —— 只有分类过滤 + 排序；关键词过滤留在搜索面板内部（L347-350）。 */
  const sortedBooks = useMemo(
    () =>
      sortShelfBooks(
        filterShelfBooks({
          books,
          selectedCategory,
          selectedCategoryLocked: catLocked,
          debouncedQuery: '',
        }),
        sortBy,
      ),
    [books, selectedCategory, catLocked, sortBy],
  );

  /** 337–339 */
  const favCustom = useMemo(() => favCustomCategories(favoriteCategories), [favoriteCategories]);

  /** 340–357 */
  const favSorted = useMemo(
    () => sortFavoriteItems(filterFavoriteItems(favoriteItems, favoriteCategory), favoriteSort),
    [favoriteItems, favoriteCategory, favoriteSort],
  );

  /** 243 */
  const favsLocked = favoritesLocked(favoritesProtected, privacyModeEnabled, favoritesUnlocked);

  /**
   * `HomeScreen.kt:869 books = books` —— 面板拿的是**全部本地书**（所有可访问分类），
   * 不是当前分类的 `sortedBooks`，也不吃页头关键词：关键词与字段过滤只发生在
   * `ShelfSearchResults` 内部（`filterShelfBooks` L224-226）。
   * 受保护分类由 `inaccessibleCategories` 在面板内剔除（与安卓同一处判定）。
   */
  const searchBookRows = useMemo<ShelfSearchBook[]>(
    () =>
      books.map((book) => ({
        id: book.id,
        title: book.title,
        author: book.author,
        coverUri: book.coverUri,
        category: book.category,
        isComic: book.contentType === 'COMIC',
      })),
    [books],
  );

  /* ═══════════════ 1289–1299 / 1876–1884 —— 什么时候交给 3D 书架 ═══════════════
     书架（Kotlin L1289）：`sortedBooks.isNotEmpty() && !selectedCategoryLocked &&
       use3dShelf && shelfSelection.phase == BROWSE`
     收藏（Kotlin L1876）：`use3dFavorites && shelfSelection.phase == BROWSE &&
       favShelfBooks.isNotEmpty()`，且它在 `favoritesLocked` 之外 —— 锁定态只出锁行。
     `phase != BROWSE`（长按多选 / 拖拽）一律回落到原网格：多选与拖拽的手势全部
     挂在网格卡上，3D 书架没有这些命中区。 */
  const shelfUses3d =
    use3dShelf && !catLocked && selection.phase === 'BROWSE' && sortedBooks.length > 0;
  const favoritesUse3d =
    use3dFavorites && !favsLocked && selection.phase === 'BROWSE' && favSorted.length > 0;

  // 只投影当前可见分类的 3D 浏览卡。切分类、上锁、搜索或多选后立即弃用旧投影。
  const browseArchive = shelfUses3d && !isSearchExpanded;
  const [projection, setProjection] = useState<Awaited<ReturnType<typeof projectComicArchive>>>(null);
  useEffect(() => {
    const downloads = getLibraryRuntime()?.comicDownloads;
    if (!browseArchive || !downloads) return;
    let cancelled = false;
    void projectComicArchive(sortedBooks, downloads).then(
      (result) => { if (!cancelled) setProjection(result); },
      () => { if (!cancelled) setProjection(null); },
    );
    return () => { cancelled = true; };
  }, [browseArchive, sortedBooks]);
  const archive = browseArchive && projection?.source === sortedBooks ? projection : null;

  // Android HomeScreen.kt:349–357. Continue on the next real volume after a
  // finished chapter, even in grid mode or when browsing a different category.
  const heroInArchive = browseArchive && hero.category === selectedCategory;
  const [heroResume, setHeroResume] = useState<{ source: HomeBook; target: HomeBook } | null>(null);
  useEffect(() => {
    const downloads = getLibraryRuntime()?.comicDownloads;
    if (heroLocked || heroInArchive || !downloads || hero.contentType !== 'COMIC' || !hero.sourceId || !hero.comicId) return;
    const volumes = books.filter((book) => book.contentType === 'COMIC' && book.category === hero.category &&
      book.sourceId === hero.sourceId && book.comicId === hero.comicId);
    if (volumes.length < 2) return;
    let cancelled = false;
    void projectComicArchive(volumes, downloads).then((result) => {
      const target = volumes.find((book) => result?.series.has(book.id));
      if (!cancelled) setHeroResume(target ? { source: hero, target } : null);
    }, () => { if (!cancelled) setHeroResume(null); });
    return () => { cancelled = true; };
  }, [books, hero, heroInArchive, heroLocked]);
  const heroTarget = useMemo(() => {
    if (!heroInArchive) return heroResume?.source === hero && books.includes(heroResume.target) ? heroResume.target : hero;
    if (archive && hero.contentType === 'COMIC') {
      for (const series of archive.series.values()) {
        if (series.chapters.some(({ book }) => book.id === hero.id)) {
          return series.chapters.find(({ book }) => book.id === series.resumeId)?.book ?? hero;
        }
      }
    }
    return hero;
  }, [archive, books, hero, heroInArchive, heroResume]);

  const visibleSeries = pickedSeries && archive?.series.get(pickedSeries.resumeId) === pickedSeries ? pickedSeries : null;
  const pendingChapter = visibleSeries?.chapters.find(({ book }) => book === chapterToDelete);
  useEffect(() => () => { checkingChapter.current = null; }, [pendingChapter]);

  /** 书架卡 → `ArchiveShelfBook`（3D 书架只读这七个字段，映射逐字照抄 Book 取值）。 */
  const shelfArchiveBooks = useMemo<ArchiveShelfBook[]>(
    () =>
      (archive?.items ?? sortedBooks).map((book) => {
        const cover = resolveCoverSrc(book.coverUri, book.isCoverValid);
        return {
          id: book.id,
          title: archive?.series.has(book.id)
            ? `${book.title} · ${tr('已下载')} ${String(book.totalChapters)} 话`
            : book.title,
          author: book.author,
          ...(cover === null ? {} : { coverUrl: cover }),
          isComic: book.contentType === 'COMIC',
          totalChapters: book.totalChapters,
          currentChapterIndex: book.currentChapterIndex,
          lastReadTime: book.lastReadTime,
        };
      }),
    [archive, sortedBooks],
  );

  /**
   * 406–424 「我喜欢的」映射成书架条目：收藏不是 `Book`，id 用负的稳定 hash
   * （`-(abs(item.key.hashCode()) + 1)`，`item.key` = `sourceId::comicId`），
   * 避免和真实 book.id 撞；`favById` 负责点回去时找回收藏项（Kotlin L424）。
   * title/author/cover/`contentType = "COMIC"`/totalChapters = downloadedChapters/
   * lastReadTime = progress.lastReadAt ?: favoritedAt。
   */
  const favArchive = useMemo<{
    books: ArchiveShelfBook[];
    byId: Map<number, FavoriteItem>;
  }>(() => {
    const books: ArchiveShelfBook[] = [];
    const byId = new Map<number, FavoriteItem>();
    for (const item of favSorted) {
      const fav = item.favorite;
      const cover = favoriteCoverSrc(item);
      const id = -(Math.abs(javaStringHashCode(favoriteKey(fav.sourceId, fav.comicId))) + 1);
      books.push({
        id,
        title: fav.title,
        author: fav.author.trim() === '' ? tr('未知作者') : fav.author,
        ...(cover === null || cover.trim() === '' ? {} : { coverUrl: cover }),
        isComic: true,
        totalChapters: item.downloadedChapters,
        currentChapterIndex: 0,
        lastReadTime: item.progress?.lastReadAt ?? fav.favoritedAt,
      });
      byId.set(id, item);
    }
    return { books, byId };
  }, [favSorted]);

  /** 705–710 aliveKeys → pruneSelection（书被移走 / 收藏被移除后不再留在名单里） */
  const liveSelection = useMemo(
    () => pruneSelection(selection, shelfAliveKeys(sortedBooks, favSorted)),
    [selection, sortedBooks, favSorted],
  );

  /** 974 */
  const pageEmpty = books.length === 0 && favoriteItems.length === 0;

  /** 895–905 */
  const scope = liveSelection.scope;
  const selKeys = useMemo(
    () => selectableKeys(scope, sortedBooks, favSorted),
    [scope, sortedBooks, favSorted],
  );
  const allSelected = isAllSelected(selKeys, liveSelection.selected);

  /** 1994–2089 */
  const actions = useMemo(
    () =>
      scope === 'FAV'
        ? favoriteActionsSpec(liveSelection.selected.length)
        : bookActionsSpec(liveSelection.selected.length),
    [scope, liveSelection.selected.length],
  );

  const selectedBooks = useMemo(
    () => sortedBooks.filter((b) => liveSelection.selected.includes(String(b.id))),
    [sortedBooks, liveSelection.selected],
  );
  const selectedFavs = useMemo(
    () => favSorted.filter((it) => liveSelection.selected.includes(shelfKeyOf(it))),
    [favSorted, liveSelection.selected],
  );

  /** 742–764 呼吸动画的冻结条件：有书 + 不在滚动 + 处于浏览态
   *  ⚠️ Kotlin 的 `snapshotFlow { homeGridState.isScrollInProgress || phase != BROWSE }`
   * 里「滚动中」这一项之前没被移植，导致滚动时卡片还在上下浮动 —— 正是那段
   * 注释里说的「手指在动时视野里不该有别的东西也在动」。 */
  const [gridScrolling, setGridScrolling] = useState(false);
  useEffect(() => {
    let timer = 0;
    const onScroll = (): void => {
      setGridScrolling(true);
      if (timer !== 0) window.clearTimeout(timer);
      timer = window.setTimeout(() => setGridScrolling(false), 120);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer !== 0) window.clearTimeout(timer);
    };
  }, []);
  const breathing = books.length > 0 && selection.phase === 'BROWSE' && !gridScrolling;

  const rootStyle = useMemo(() => {
    return {
      '--hp-cols': String(gridColumns(screenWidthDp)),
    } as CSSProperties;
  }, [screenWidthDp]);

  /* ═══════════════ helpers ═══════════════ */

  /** 541–554 MainActivity.showUndo — message + 撤销动作
   *  ⚠️ `duration = SnackbarDuration.Long` ⇒ Material3 的 10000ms。之前写的是
   *  6000ms，撤销窗口比 Android 短 4 秒。 */
  const UNDO_WINDOW_MS = 10000;

  const showUndo = useCallback((message: string, action?: (() => void) | undefined): void => {
    setUndo({ message, action: action ?? null });
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => setUndo(null), UNDO_WINDOW_MS);
  }, []);

  /* ═══════════════ E96 · 删除 = 先隐藏 + 8 秒撤销窗口 → 到期才落库 ═══════════════ */

  /** Commit an expired deletion batch through the shelf repository. */
  const commitBookDeletion = useCallback(
    async (ids: readonly number[], token: string, chapter?: HomeBook): Promise<void> => {
      const repo = getBookRepository();
      let deleted = 0;
      let failed = 0;
      try {
        if (!repo) { failed = ids.length; return; }
        for (const id of ids) {
          try {
            const row = await repo.getBook(id);
            if (!row) continue;
            if (chapter && !await canDeleteDownloadedChapter(chapter, row)) { failed += 1; continue; }
            await repo.deleteBook(row, {});
            deleted += 1;
          } catch {
            failed += 1;
          }
        }
        if (deleted > 0) playMascotEvent('DeleteBook');
        if (aliveRef.current) await reloadShelf();
      } finally {
        setPendingDeletions((prev) => prev.filter((batch) => batch.token !== token));
        if (failed > 0 && aliveRef.current) {
          void showToast(tr(deleted > 0 ? '部分书籍删除失败，请重试' : '删除失败，请重试'));
        }
      }
    },
    [reloadShelf],
  );

  /** 删除按钮的可见时间与实际撤销令牌同步，磁盘统计只补充文案。 */
  const scheduleBookDeletion = useCallback(
    (targets: readonly HomeBook[], kind: 'book' | 'chapter' = 'book'): void => {
      if (targets.length === 0) return;
      const token = nextDeletionToken();
      const ids = targets.map((book) => book.id);
      const action = (): void => {
        if (!deletionUndoWindow.cancel(token)) return;
        setPendingDeletions((prev) => prev.filter((batch) => batch.token !== token));
      };
      setPendingDeletions((prev) => [...prev, { token, ids }]);
      const deletionMessage = (bytes?: number): string => {
        if (kind === 'chapter') {
          const label = rememberStrings().isEnglish ? 'Chapter download removed' : '已移除本章下载';
          return bytes ? label + ' · ' + formatShelfBytes(bytes) : label;
        }
        const size = bytes === undefined ? '' : '，释放 ' + formatShelfBytes(bytes);
        return '已删除 ' + String(ids.length) + ' 本' + size + '（阅读进度保留）';
      };
      showUndo(deletionMessage(), action);
      void deletionUndoWindow.schedule(token).then((shouldCommit) => {
        if (!shouldCommit) return;
        if (aliveRef.current) setUndo((current) => current?.action === action ? null : current);
        void commitBookDeletion(ids, token, kind === 'chapter' ? targets[0] : undefined);
      });
      void (async () => {
        const repo = getBookRepository();
        if (repo === null) return;
        const rows: BookRow[] = [];
        for (const id of ids) {
          const row = await repo.getBook(id);
          if (row !== null) rows.push(row);
        }
        const bytes = await repo.booksDiskBytesAsync(rows);
        if (!aliveRef.current || !deletionUndoWindow.has(token)) return;
        const message = deletionMessage(bytes);
        setUndo((current) => current?.action === action ? { message, action } : current);
      })().catch(() => { /* Keep the original undo banner if optional statistics fail. */ });
    },
    [commitBookDeletion, showUndo],
  );

  // Re-sorting by reading time can move the opened card. Wait for both the list
  // preference and the shelf rows, then restore the card's viewport position once.
  useLayoutEffect(() => {
    const anchor = pendingReturn.current;
    if (!anchor) return;
    if (selectedCategory !== anchor.category || protectedCategoryNames.has(selectedCategory)) {
      pendingReturn.current = null;
      return;
    }
    if (!storeLoaded) return;
    const index = sortedBooks.findIndex((book) => book.id === anchor.id);
    if (index >= 0 && shelfUses3d) return;
    pendingReturn.current = null;
    const card = index < 0 ? null : gridRef.current?.children.item(index);
    if (card) window.scrollBy({ top: card.getBoundingClientRect().top - anchor.top, behavior: 'instant' });
  }, [storeLoaded, shelfUses3d, selectedCategory, protectedCategoryNames, sortedBooks]);

  const openBookToReader = useCallback(
    async (book: HomeBook, from3dShelf = false, cardTop?: number): Promise<void> => {
      if (book.id < 0) return;
      const key = String(book.id);
      const volumeRequest = from3dShelf && wenkuVolumeFlightBridge.isOpening(key)
        ? wenkuVolumeFlightBridge.request : null;
      setCurrentBookId(book.id);
      try {
        await openBook(book.id);
      } catch {
        void showToast(tr('章节加载失败'));
        return;
      }
      const state = useAppStore.getState();
      if (state.currentBookId !== book.id) return;
      if (volumeRequest !== null && (state.route !== 'main' || state.activeTab !== 'bookshelf' ||
          wenkuVolumeFlightBridge.request !== volumeRequest)) return;
      if (shelfReturn && cardTop !== undefined && book.contentType !== 'COMIC' &&
          state.route === 'main' && state.activeTab === 'bookshelf' && !protectedCategoryNames.has(selectedCategory)) {
        shelfReturn.current = { id: book.id, category: selectedCategory, top: cardTop };
      }
      setRoute(
        book.contentType === 'COMIC' ? 'comicReader' : 'reader',
        volumeRequest === null ? undefined : { volumeShelfEntry: key },
      );
    },
    [openBook, setCurrentBookId, setRoute, shelfReturn, selectedCategory, protectedCategoryNames],
  );

  const openFavorite = useCallback((item: FavoriteItem): void => openOnlineBook(createSourceSearchBook({
    id: item.favorite.comicId, sourceId: item.favorite.sourceId, title: item.favorite.title,
    author: item.favorite.author, cover: item.favorite.coverUrl, format: 'comic',
  })), []);

  /** 3D 书架的点击回查：`ArchiveShelfBook` 只是 `HomeBook` 的渲染投影，打开的是原书。 */
  const openShelfArchiveBook = useCallback(
    (picked: ArchiveShelfBook): Promise<void> | undefined => {
      const series = archive?.series.get(picked.id);
      if (series) {
        setChapterToDelete(null);
        setPickedSeries(series);
        return undefined;
      }
      const target = sortedBooks.find((book) => book.id === picked.id);
      return target === undefined ? undefined : openBookToReader(target, true);
    },
    [archive, sortedBooks, openBookToReader],
  );

  const confirmChapterDeletion = async (): Promise<void> => {
    const target = pendingChapter?.book;
    if (!target || checkingChapter.current || target.category !== selectedCategory || catLocked) return;
    const request = Symbol();
    checkingChapter.current = request;
    const row = await getBookRepository()?.getBook(target.id).catch(() => null);
    const allowed = row && await canDeleteDownloadedChapter(target, row).catch(() => false);
    if (checkingChapter.current !== request) return;
    checkingChapter.current = null;
    setChapterToDelete(null);
    setPickedSeries(null);
    if (allowed) scheduleBookDeletion([target], 'chapter');
    else void showToast(tr('删除失败，请重试'));
  };

  const openDownloadedChapter = (id: number): void => {
    const chapter = visibleSeries?.chapters.find(({ book }) => book.id === id);
    setPickedSeries(null);
    if (!chapter || chapter.book.category !== selectedCategory || catLocked) return;
    const category = categories.find((cat) => cat.name === selectedCategory);
    if (category && !getPrivacyService().canAccessCategory(category)) return;
    void openBookToReader(chapter.book);
  };

  /** Kotlin L1880 `favById[picked.id]?.let(onOpenFavorite)` —— 负 id 回查收藏项。 */
  const openFavoriteFromShelf = useCallback(
    (picked: ArchiveShelfBook): void => {
      const item = favArchive.byId.get(picked.id);
      if (item !== undefined) openFavorite(item);
    },
    [favArchive, openFavorite],
  );

  /**
   * 1186–1187 / 1743–1744：切到 3D 之前把**挂起的手势**复位到安全值 —— 取消尚未
   * 触发的长按计时器、松开按压 key、丢掉缓存的落点矩形（下次按下会重新量）。
   *
   * ⚠️ 刻意**不动** `phase` / `selected` / `dragging`：Kotlin 的
   * `ShelfViewControl` 只翻 `use3dShelf`，多选名单原样保留；而 3D 分支自带
   * `phase == BROWSE` 前置条件，所以「多选中切到 3D」在两端都表现为「留在网格里」。
   * 如果这里顺手 exitSelection()，用户选了一半的书会在点一下按钮后凭空清空 ——
   * 那才是真的破坏多选。拖拽中的 `pointer` / `hoverTarget` 同理保持不动。
   */
  const resetShelfGestureState = useCallback((): void => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerKeyRef.current = null;
    targetElsRef.current.clear();
    targetRectsRef.current.clear();
    setSelection((prev) => (prev.pressedKey === null ? prev : { ...prev, pressedKey: null }));
  }, []);

  /** 2348–2355 `ShelfViewControl`：3D 态显示「切换列表」，列表态显示「切换 3D」。 */
  const toggleShelf3d = useCallback((): void => {
    const next = !use3dShelf;
    if (next) resetShelfGestureState();
    setUse3dShelf(next);
    void prefs.setShelfUses3dView(next).catch(() => undefined);
  }, [use3dShelf, prefs, resetShelfGestureState]);

  const toggleFavorites3d = useCallback((): void => {
    const next = !use3dFavorites;
    if (next) resetShelfGestureState();
    setUse3dFavorites(next);
    void prefs.setFavoritesUse3dView(next).catch(() => undefined);
  }, [use3dFavorites, prefs, resetShelfGestureState]);

  /**
   * `onImportClick = { category -> selectedCategoryForImport = category; fileLauncher.launch(…) }`
   * （MainActivity.kt:948-951）—— 导入落在**当前选中分类**下，不是默认分类。
   * 因此回调必须带上 `selectedCategory` 依赖：分类切换后旧闭包会把书导进上一个分类。
   */
  const handleImport = useCallback((): void => {
    void import('@ui/lib/pickAndImportBooks')
      .then(({ pickAndImportBooks }) => pickAndImportBooks(selectedCategory))
      .catch((error: unknown) => showToast(error instanceof Error ? error.message : '导入失败，请重试'));
  }, [selectedCategory]);

  const shareFavoriteWorks = useCallback((items: readonly FavoriteItem[]): void => {
    void import('@ui/lib/shareFavorites').then(({ shareFavorites }) => shareFavorites(items.map((item) => item.favorite)))
      .catch((error: unknown) => showToast(error instanceof Error ? error.message : '分享失败，请重试'));
  }, []);

  const shareBooks = useCallback((books: readonly HomeBook[]): void => {
    const helper = getLibraryRuntime()?.shareHelper;
    if (!helper) { showToast('文件分享服务尚未准备好，请重试'); return; }
    void helper.shareBooks([...books]).then((error) => { if (error) showToast(error); });
  }, []);

  /** 1277–1297 */
  const cycleSort = useCallback((): void => setSortBy((prev) => (prev + 1) % 3), []);

  /** 1319–1353 */
  const onCategoryClick = useCallback(
    (cat: HomeCategory): void => {
      const locked =
        privacyModeEnabled &&
        protectedCategoryNames.has(cat.name) &&
        !unlockedCategoryIds.has(cat.id);
      if (locked) {
        setPinVerifyFor(cat);
        return;
      }
      setShelfCategory(cat.name);
    },
    [privacyModeEnabled, protectedCategoryNames, unlockedCategoryIds, setShelfCategory],
  );

  /** 857–884 onTapItem */
  const onTapItem = useCallback(
    (key: string, cardTop?: number): void => {
      /* Kotlin 的抬手分支（`ShelfMultiSelect.kt L591–599` / 宿主 `onPointerUp`）只把
         **短按**当点击；长按（进多选 / 拿起拖拽）之后的那次 pointerup 绝不打开书。
         浏览器里 pointerup 之后还会补一个 click —— 不吞掉就会「拖到分类后顺手打开」。 */
      if (suppressTapRef.current) {
        suppressTapRef.current = false;
        return;
      }
      if (isRecentAutoSelect(selection, Date.now()) && selection.autoSelectKey === key) {
        setSelection((prev) => ({ ...prev, autoSelectKey: null }));
        return;
      }
      if (selection.phase !== 'BROWSE') {
        setSelection((prev) => toggleKey(prev, key));
        return;
      }
      if (isFavShelfKey(key)) {
        const item = favSorted.find((it) => shelfKeyOf(it) === key);
        if (item !== undefined) openFavorite(item);
        return;
      }
      const tapped = sortedBooks.find((b) => String(b.id) === key);
      if (tapped !== undefined) {
        /*
         * HomeScreen.kt:781-791：
         * ```kotlin
         * // R14：封面飞行入口（仅小说；漫画走 comic_reader，没有落点）。
         * // 几何直接读封面登记表，贴图读 WenkuCoverSnapshots 里已光栅化的那一张；
         * // 覆盖层等到阅读器 arrive() 之后才真正开画。
         * if (!tapped.isComic) {
         *     val cover = shelfSelection.coverRect(key)
         *     if (cover != null) {
         *         WenkuFlightBridge.begin(bookKey = key, bounds = cover,
         *             image = WenkuCoverSnapshots.get(key), radius = shelfCardRadius)
         *     }
         * }
         * ```
         * 漫画**不起飞**（没有落点），所以这里也按 `contentType === 'COMIC'` 挡掉。
         */
        if (tapped.contentType !== 'COMIC') {
          const element = coverElements.get(tapped.id);
          const cover = element === undefined ? null : element.getBoundingClientRect();
          if (cover !== null && cover.width > 0 && cover.height > 0) {
            const snapshot = wenkuCoverSnapshots.get(key);
            wenkuFlightBridge.begin({
              bookKey: key,
              bounds: { left: cover.left, top: cover.top, right: cover.right, bottom: cover.bottom },
              image: snapshot === null || snapshot === undefined
                ? null
                : { width: snapshot.width, height: snapshot.height },
              radiusPx: SHELF_CARD_RADIUS_PX,
            });
          }
        }
        openBookToReader(tapped, false, cardTop);
      }
    },
    [selection, favSorted, sortedBooks, openFavorite, openBookToReader],
  );

  /* ═══════════════ drop handlers (767–887) ═══════════════ */

  const dispatchDropToCategory = useCallback(
    (keys: readonly string[], targetName: string): void => {
      const plan = planDropToCategory({
        keys,
        books,
        favoriteItems,
        categories,
        targetName,
      });
      if (plan.blockedReason !== null) {
        showUndo(plan.blockedReason);
        return;
      }
      void (async () => {
        const repo = getBookRepository();
        if (repo !== null) {
          for (const book of plan.books) {
            const row = await repo.getBook(book.id);
            if (row === null) continue;
            await repo.updateBook({ ...row, category: targetName });
          }
        }
        if (plan.favKeys.length > 0) await favorites.moveToCategory(plan.favKeys, targetName);
        // E97 · Kotlin HomeScreen.kt:692 `list.forEach { onMoveBook(it, name) }`
        // → MainActivity.kt:964-966「移书 + 播 MoveBook」
        if (plan.books.length > 0) playMascotEvent('MoveBook');
        if (plan.message !== null) {
          showUndo(plan.message, () => {
            void (async () => {
              const r = getBookRepository();
              if (r !== null) {
                for (const book of plan.books) {
                  const row = await r.getBook(book.id);
                  if (row === null) continue;
                  await r.updateBook({ ...row, category: selectedCategory });
                }
              }
              for (const entry of plan.favUndo) {
                await favorites.moveToCategory([entry.key], entry.category);
              }
            })();
          });
        }
        await reloadShelf();
        await reloadFavorites();
      })();
    },
    [books, favoriteItems, categories, favorites, selectedCategory, showUndo, reloadShelf, reloadFavorites],
  );

  /* 812–817 onDropToFavorite
   * ⚠️ 之前只弹了文案、**没有真正加入收藏**（`onFavoriteSelectedBooks` 回调在
   * 本项目里恒返回 (0, 选中数)，被 `SKIPPED_HOME_PARAMS` 记为未接线）。
   * 现在直接落到 FavoriteRepository.add —— 与 Kotlin 的回调语义一致：
   * 返回 (成功本数, 因无来源被跳过本数)。 */
  const dispatchDropToFavorite = useCallback(
    (keys: readonly string[]): void => {
      const bookKeys = new Set(keys.filter((k) => !isFavShelfKey(k)));
      const list = books.filter((b) => bookKeys.has(String(b.id)));
      const plan = planDropToFavorite(list);
      showUndo(plan.message);
      void (async () => {
        for (const book of list) {
          const key = favKeyOfBook(book);
          if (key === null) continue;
          const [sourceId, comicId] = key.split('::');
          await favorites.add(
            createSearchBook({
              id: comicId ?? '',
              sourceId: sourceId ?? '',
              title: book.title,
              author: book.author,
              cover: book.coverUri,
            }),
          );
        }
        await reloadFavorites();
      })();
    },
    [books, favorites, showUndo, reloadFavorites],
  );

  /* 818–849 onDropToFavoriteCategory
   * ⚠️ 之前对「书架的书」执行的是 `updateBook({ category: name })` —— 把书搬到了
   * 一个**同名的书架分类**下。Android 的语义是 `onFavoriteSelectedBooksToCategory`
   * = **加入收藏并直接归入该收藏分类**，书本身留在原来的书架分类里不动。
   * 这是会真的把书弄丢/错位的行为，已改为走 FavoriteRepository.add。 */
  const dispatchDropToFavoriteCategory = useCallback(
    (keys: readonly string[], name: string): void => {
      const plan = planDropToFavoriteCategory({
        keys,
        books,
        favoriteItems,
        targetName: name,
      });
      showUndo(plan.message);
      void (async () => {
        for (const book of plan.books) {
          const key = favKeyOfBook(book);
          if (key === null) continue;
          const [sourceId, comicId] = key.split('::');
          await favorites.add(
            createSearchBook({
              id: comicId ?? '',
              sourceId: sourceId ?? '',
              title: book.title,
              author: book.author,
              cover: book.coverUri,
            }),
            name,
          );
        }
        /* 836：只有旧分类与目标不同时才真正改归属 */
        if (plan.favKeys.length > 0) {
          const moved = plan.favKeys.filter(
            (k) => plan.favUndo.find((u) => u.key === k)?.category !== name,
          );
          if (moved.length > 0) await favorites.moveToCategory(moved, name);
        }
        await reloadFavorites();
      })();
    },
    [books, favoriteItems, favorites, showUndo, reloadFavorites],
  );

  const dispatchCreateCategoryThenDrop = useCallback((keys: readonly string[]): void => {
    setPendingNewCategoryKeys(keys);
    setShowAddCategoryDialog(true);
  }, []);

  /* ═══════════════ pointer drag host (ShelfSelectionHost stand-in) ═══════════════
   *
   * 为什么仍然是 stand-in 而不是挂真的 `ShelfSelectionHost`：
   * --------------------------------------------
   * 宿主用的是 `@ui/components/shelf/ShelfSelectionState` 的**可变状态对象**
   * （`state.phase` / `state.selected` 直接赋值、宿主自己 `setPhase`），并且自己画
   * 整套覆盖层（DragStack 幽灵卡、PlaceholderBox、DragFlightLayer、HeartBurst），
   * 而本页的多选是 React state（`setSelection`）＋ 页面自己的覆盖层
   * （`MultiSelectTopBar` / `MultiSelectActionBar` / `hp-drag-dock` / `hp-drag-ghost`），
   * 两者是**两套状态模型 + 两套覆盖层**。整块换宿主等于把多选/拖拽/底部操作栏/
   * 拖拽提示/覆盖层一起重写（单文件 3900 行的页面里没有任何一处能小步替换），
   * 风险远大于收益。所以这里走"把宿主这一轮修好的语义逐条搬过来"：
   *
   *   ① 长按在**计时器到时**派发（不是 pointerup）＋ `gestureMove` 的 slop 作废
   *      → `onPointerDown` 的 setTimeout / `onPointerMove` 顶部的 TOUCH_SLOP_PX 判定；
   *   ② `flyingHome` 交班必须**认批次**（宿主 `launch()` 里那条 `pendingFlight` 坑）
   *      → `startReturnFlight` + `returnFlightSeqRef`；
   *   ③ 落点注册规则：几何表只写不删 ⇒ 按 `aliveTargets` 裁剪 + 命中当场过滤
   *      → `aliveDropTargets` + `pickDropTarget({ aliveTargets })`。
   *
   * 没有搬的只有 `gesturesEnabled`：宿主那个 prop 是为了「3D 书架接管手势时父级
   * pointerInput 让位」。本页的手势挂在**卡片**上，而 3D 分支（`shelfUses3d`）
   * 根本不渲染网格卡，没有"父级截获子级"的问题 —— 补一个恒为 true 的 prop 只会是
   * 死参数，所以只在 3D 切换时复位挂起的手势（`resetShelfGestureState`）。
   */

  const registerTarget = useCallback((id: string, el: HTMLElement | null): void => {
    if (el === null) {
      targetElsRef.current.delete(id);
      targetRectsRef.current.delete(id);
      return;
    }
    targetElsRef.current.set(id, el);
    const rect = el.getBoundingClientRect();
    targetRectsRef.current.set(id, {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
    });
  }, []);

  /** 重新量取所有落点（Android onGloballyPositioned 的等价物）。 */
  const measureTargets = useCallback((): void => {
    for (const [id, el] of targetElsRef.current) {
      const rect = el.getBoundingClientRect();
      targetRectsRef.current.set(id, {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
    }
  }, []);

  /* ── ShelfSelectionHost.kt L682–698：落点几何表按「真实存在的名单」裁剪 ──────
   * Kotlin 的 `aliveTargets` = 书架分类（**去掉当前分类**）+ 收藏自建分类
   * （**去掉伪分类「全部」**）+ {♡, ＋新建}。页面里那两颗芯片只在 DRAGGING 时渲染，
   * 所以它们只在拖拽期间算「存在」。
   *
   * ⚠️ 为什么必须有这一条：几何表是"只写不删"的。分类被删 / 改名之后旧矩形还留着，
   * 那块区域就是幽灵热区 —— 手指划过空白也命中一个已经不存在的分类，
   * 于是 `planDropToCategory` 收到一个非法名字（或者更糟：命中一个刚被删掉的行）。
   */
  const aliveDropTargets = useMemo<ReadonlySet<string>>(() => {
    const set = new Set<string>();
    for (const cat of categories) {
      if (cat.name !== selectedCategory) set.add(dropTargetOfCategory(cat.name));
    }
    for (const name of favCustom) set.add(dropTargetOfFavoriteCategory(name));
    if (selection.phase === 'DRAGGING') {
      set.add(DROP_TARGET_FAVORITE);
      set.add(DROP_TARGET_NEW);
    }
    return set;
  }, [categories, selectedCategory, favCustom, selection.phase]);

  /** `LaunchedEffect(aliveKeys, aliveTargets) { state.pruneGeometry(…) }` 的等价物。 */
  useEffect(() => {
    for (const id of [...targetElsRef.current.keys()]) {
      if (aliveDropTargets.has(id)) continue;
      targetElsRef.current.delete(id);
      targetRectsRef.current.delete(id);
    }
  }, [aliveDropTargets]);

  /**
   * 归位飞行 → [RETURN_FLIGHT_MS] 之后交班（Kotlin `DragFlightLayer` 的 `onDone`
   * → `endReturnFlight()`）。
   *
   * ⚠️ BUG FIXED（与宿主 `launch()` 里那条同一个坑）：以前是裸
   * `setTimeout(() => flyingHome = [])`。上一次飞行还没落位就又拖了一次时，
   * **旧**定时器会把**新**那一批的 flyingHome 抹掉 ⇒ 真实卡片提前显形，
   * 而它自己的幽灵卡还在半空（屏幕上两份不对齐的书）。宿主用 `flightSeq`
   * 只让最新那一批交班，这里补上同一个批次号。
   */
  const startReturnFlight = useCallback((keys: readonly string[]): void => {
    if (keys.length === 0) return;
    returnFlightSeqRef.current += 1;
    const seq = returnFlightSeqRef.current;
    window.setTimeout(() => {
      if (returnFlightSeqRef.current !== seq) return;
      setSelection((s) => (s.flyingHome.length === 0 ? s : { ...s, flyingHome: [] }));
    }, RETURN_FLIGHT_MS);
  }, []);

  /* 530–669 shelfGestures 的事件侧移植
   * ⚠️ ShelfMultiSelect.kt L561–563：`withTimeout(if (phase == SELECTING) PICK_UP_MS
   * else LONG_PRESS_MS)` —— 浏览态 350ms 进入多选，多选态 250ms 才拿起。之前这里
   * 无论什么 phase 都用 350ms，并且浏览态长按直接 `enterSelection + beginDrag`
   * （把"进入多选"和"拿起"两步并成了一步）。
   *
   * ⚠️ 长按在**计时器到时那一刻**派发（宿主的 `dispatchLongPress` 同一个顺序）：
   * 派发里含 `beginDrag()`（phase → DRAGGING），之后才有 move 喂给 moveDrag、
   * 抬手才有落点可言。放在 pointerup 里派发的话 DRAGGING 只存在于同一个 up 调用栈
   * 的一瞬间 —— 整条拖拽链路（hoverTarget / drop::cat:: / ♡ / ＋新建）全是死代码。
   */
  const onPointerDown = useCallback(
    (key: string, event: ReactPointerEvent<HTMLElement>): void => {
      const x = event.clientX;
      const y = event.clientY;
      pointerKeyRef.current = key;
      pointerStartRef.current = { x, y };
      gestureAbortedRef.current = false;
      const wasSelecting = selectionRef.current.phase === 'SELECTING';
      setSelection((prev) => ({ ...prev, pressedKey: key, pointer: { x, y } }));
      /* Kotlin 的宿主是整屏 `Box(fillMaxSize)` + `Modifier.pointerInput`，事件永远
         收得到；移植版把手势挂在**卡片**上，必须自己 capture —— 否则鼠标/触控笔一离开
         这张卡，pointermove / pointerup 就再也收不到（拖起来之后不能移动，抬手也没落点）。 */
      const element = event.currentTarget;
      if (typeof element.setPointerCapture === 'function') {
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          /* pointerId 已失效（合成事件）—— 不影响触摸端的隐式捕获 */
        }
      }
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = window.setTimeout(
        () => {
          longPressTimerRef.current = null;
          /* Kotlin L610 `if (!timedOut || aborted || key == null) return` */
          if (gestureAbortedRef.current) return;
          pointerKeyRef.current = null;
          longPressFiredRef.current = true;
          measureTargets();
          bumpDragHint();
          setSelection((prev) => longPressAction(prev, key, Date.now()).state);
        },
        wasSelecting ? PICK_UP_MS : LONG_PRESS_MS,
      );
    },
    [bumpDragHint, measureTargets],
  );

  const onPointerMove = useCallback(
    (x: number, y: number): void => {
      /* ShelfMultiSelect.kt L565–581 `gestureMove`：移动超过 touchSlop ⇒ 这次是滚动，
         长按作废（宿主里由 `gestureMove` 置 aborted/moved，这里用同样的判定）。
         不做这一步的话「按住列表往上滑」也会在 350ms 后进入多选。 */
      const start = pointerStartRef.current;
      if (start !== null && longPressTimerRef.current !== null) {
        if (Math.hypot(x - start.x, y - start.y) > TOUCH_SLOP_PX) {
          gestureAbortedRef.current = true;
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
          pointerKeyRef.current = null;
          setSelection((prev) => (prev.pressedKey === null ? prev : { ...prev, pressedKey: null }));
        }
      }
      if (selectionRef.current.phase !== 'DRAGGING') return;
      measureTargets();
      const hit = pickDropTarget({
        x,
        y,
        targetRects: targetRectsRef.current,
        lastHoverId: hoverRef.current,
        /* ShelfMultiSelect.kt L150–155 `pickTarget`：落点胶囊必须**完整可见**
           （top 不低于宿主顶、bottom 不超出宿主底）。Kotlin 的宿主是
           `Box(Modifier.fillMaxSize())`，铺满整屏 —— 这里用视口高度作为等价物，
           避免"分类栏滚到一半、只从顶部露出半截时手指停在空白处也命中"。 */
        hostTop: 0,
        hostBottom: window.innerHeight,
        /* 命中当场也要按名单过滤（Kotlin L695–698 的注释：后台裁剪要等下一帧） */
        aliveTargets: aliveDropTargets,
      });
      if (hit !== hoverRef.current) setHoverTarget(hit);
      hoverRef.current = hit;
      setSelection((prev) =>
        prev.phase === 'DRAGGING'
          ? { ...prev, pointer: { x, y }, hoverTarget: hit, lastHoverId: hit }
          : prev,
      );
    },
    [aliveDropTargets, measureTargets],
  );

  /* 739–801 ShelfSelectionHost 的 DropSink.onDrop 分派（⑤ 支前是 Kotlin 的 `when`）
   *
   * ⚠️ BUG FIXED this round：这里以前把「是否退出多选」判成
   * `target === null || target === DROP_TARGET_FAVORITE` 之外**任何命中都退出**，
   * 于是 ④b（落到**当前所处的分类**）被错判成 ④a —— 书弹回来了、多选却退掉了。
   * 现在与宿主/`homeViewModel.dropBranchOf` 共用同一份分支判定：
   *   ① 非放置区 / ② ♡ / ④b 当前分类 → 保持 SELECTING + 归位飞行
   *   ③ ＋新建 / ④a 其它分类 / ⑤ 收藏分类 → exitSelection + 派业务
   */
  const onPointerUp = useCallback((): void => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerKeyRef.current = null;
    pointerStartRef.current = null;
    /* 长按之后紧跟的 click 不算点击（见 onTapItem 顶部那条） */
    suppressTapRef.current = longPressFiredRef.current;
    longPressFiredRef.current = false;
    const cur = selectionRef.current;
    if (cur.phase !== 'DRAGGING') {
      setSelection((prev) => (prev.pressedKey === null ? prev : { ...prev, pressedKey: null }));
      return;
    }
    const target = hoverRef.current;
    const keys = cur.dragging;
    hoverRef.current = null;
    setHoverTarget(null);
    const branch = dropBranchOf(target, selectedCategory);
    /* endDrag = `ShelfMultiSelect.endDrag()` + 宿主 `when` 的终态：
       ③④a⑤ 直接 exitSelection（名单一起清空），①②④b 保持 SELECTING + flyingHome。 */
    setSelection(endDrag(cur, target, selectedCategory));
    if (!dropExitsSelection(branch)) {
      /* ①②④b：书没搬走（或只是飞回去）⇒ 归位飞行期间真实卡片继续藏着 */
      startReturnFlight(keys);
      if (branch === 'favorite') dispatchDropToFavorite(keys);
      return;
    }
    /* ③④a⑤：条目已经离开当前列表 —— 只剩派业务 */
    if (branch === 'newCategory') {
      dispatchCreateCategoryThenDrop(keys);
    } else if (target !== null && branch === 'favoriteCategory') {
      dispatchDropToFavoriteCategory(keys, target.substring(DROP_PREFIX_FAV_CATEGORY.length));
    } else if (target !== null && branch === 'category') {
      dispatchDropToCategory(keys, target.substring(DROP_PREFIX_CATEGORY.length));
    }
  }, [
    dispatchCreateCategoryThenDrop,
    dispatchDropToCategory,
    dispatchDropToFavorite,
    dispatchDropToFavoriteCategory,
    selectedCategory,
    startReturnFlight,
  ]);

  const pointerHandlers = useMemo<CardPointerHandlers>(
    () => ({ onPointerDown, onPointerMove, onPointerUp }),
    [onPointerDown, onPointerMove, onPointerUp],
  );

  /* ═══════════════ 402–445 bulk move ═══════════════ */
  const onBulkPick = useCallback(
    (name: string): void => {
      const picked = selection.selected;
      const forFavorites = bulkCategoryTarget === 1;
      if (forFavorites) {
        const { favKeys } = splitShelfKeys(picked);
        const old = favKeys
          .map((k) => {
            const found = favSorted.find(
              (it) => `${it.favorite.sourceId}::${it.favorite.comicId}` === k,
            );
            return found === undefined ? null : { key: k, category: found.favorite.categoryName };
          })
          .filter((v): v is { key: string; category: string } => v !== null);
        void favorites.moveToCategory(favKeys, name).then(() => reloadFavorites());
        showUndo(`已移动 ${String(favKeys.length)} 本到『${name}』`, () => {
          void Promise.all(old.map((o) => favorites.moveToCategory([o.key], o.category)));
        });
      } else {
        const { bookKeys, favKeys } = splitShelfKeys(picked);
        const bookSet = new Set(bookKeys);
        const list = books.filter((b) => bookSet.has(String(b.id)));
        void (async () => {
          const repo = getBookRepository();
          if (repo !== null) {
            for (const book of list) {
              const row = await repo.getBook(book.id);
              if (row === null) continue;
              await repo.updateBook({ ...row, category: name });
            }
          }
          if (favKeys.length > 0) await favorites.moveToCategory(favKeys, name);
          // E97 · Kotlin HomeScreen.kt:473/475 批量移动到分类 → `onMoveBook` → MoveBook
          if (list.length > 0) playMascotEvent('MoveBook');
          showUndo(`已移动 ${String(list.length + favKeys.length)} 本到『${name}』`, () => {
            void (async () => {
              const r = getBookRepository();
              if (r !== null) {
                for (const book of list) {
                  const row = await r.getBook(book.id);
                  if (row === null) continue;
                  await r.updateBook({ ...row, category: selectedCategory });
                }
              }
            })();
          });
          await reloadShelf();
          await reloadFavorites();
        })();
      }
      setSelection(exitSelection());
      setBulkCategoryTarget(-1);
    },
    [
      selection.selected,
      bulkCategoryTarget,
      favSorted,
      favorites,
      books,
      selectedCategory,
      showUndo,
      reloadShelf,
      reloadFavorites,
    ],
  );

  /* ═══════════════ 2130–2136 onToggleAll ═══════════════ */
  const onToggleAll = useCallback((): void => {
    if (allSelected) {
      setSelection(exitSelection());
      return;
    }
    setSelection((prev) => selectAllKeys(prev, selKeys));
  }, [allSelected, selKeys]);

  /* ═══════════════ 452–462 MoreActionSheet ═══════════════ */
  /* ⚠️ BUG FIXED：Kotlin 写的是
   *   `onMarkFinished = { book -> viewModel.updateProgress(book.id, book.totalChapters, 0, true) }`
   *   （MainActivity.kt L811–813），即 **currentChapterIndex 置为 totalChapters、
   *    scrollOffset 归零**，再打 isFinished。
   *   之前这里只写 `isFinished: 1`，currentChapterIndex 原封不动 ⇒
   *   「正在阅读」大卡的进度条与「已读 N%」停在原来的百分比（例如 30%），
   *   而安卓会跳到 100%。 */
  const onMorePick = useCallback(
    (label: string): void => {
      if (label === '标记为已读完') {
        const finished = markedFinishedBooks(sortedBooks, selection.selected);
        void (async () => {
          const repo = getBookRepository();
          if (repo !== null) {
            for (const book of finished) {
              const row = await repo.getBook(book.id);
              if (row === null) continue;
              await repo.updateBook({
                ...row,
                currentChapterIndex: row.totalChapters,
                scrollOffset: 0,
                isFinished: 1,
              });
            }
          }
          // E97 · 「书架标记已读完」也算读完一本书 → BookComplete
          //（Kotlin MainActivity.kt:1059-1061 只 updateProgress、没播动画，属任务要求的补充）
          if (finished.length > 0) playMascotEvent('BookComplete');
          await reloadShelf();
        })();
        setSelection(exitSelection());
      }
      if (label === '取消全选') setSelection(exitSelection());
      setShowMoreSheet(false);
    },
    [sortedBooks, selection.selected, reloadShelf],
  );

  /* ═══════════════ 504–530 delete book confirm ═══════════════ */
  const onConfirmDeleteBook = useCallback((): void => {
    if (bookToDelete === null) return;
    const target = bookToDelete;
    setBookToDelete(null);
    scheduleBookDeletion([target]);
  }, [bookToDelete, scheduleBookDeletion]);

  /* ═══════════════ 2197–2200 unlock category ═══════════════ */
  const onVerifyCategoryPin = useCallback(async (cat: HomeCategory, pin: string): Promise<boolean> => {
    const ok = await getPrivacyService().unlockCategory(cat.id, pin);
    if (ok) {
      setUnlockedCategoryIds((prev) => new Set([...prev, cat.id]));
      setShelfCategory(cat.name);
    }
    return ok;
  }, [setShelfCategory]);

  /* ═══════════════ 665–672 favorites PIN ═══════════════ */
  const onVerifyFavoritesPin = useCallback(async (pin: string): Promise<boolean> => {
    const ok = await getPrivacyService().unlockFavorites(pin);
    if (ok) {
      setFavoritesUnlocked(true);
      setFavoritesPinFor(false);
    }
    return ok;
  }, []);

  /* ═══════════════ 360–398 category delete ═══════════════ */
  const onConfirmCategoryDelete = useCallback((): void => {
    if (categoryToDelete === null) return;
    const target = categoryToDelete;
    setCategoryToDelete(null);
    void (async () => {
      const repo = getBookRepository();
      if (repo === null) return;
      const privacy = await getPrivacyService().ready();
      const deleted = await repo.deleteCategory({
        id: target.id,
        name: target.name,
        isProtected: target.isProtected ? 1 : 0,
      }, privacy.enabled);
      if (!deleted) {
        showToast(target.name === DEFAULT_CATEGORY ? tr(DEFAULT_CATEGORY_DELETE_TOAST) : protectionRequiredMessage());
      } else {
        await getPrivacyService().revokeCategoryAccess(target.id);
        if (selectedCategory === target.name) setShelfCategory(DEFAULT_CATEGORY);
      }
      await reloadShelf();
    })().catch(() => showToast('分类删除失败，请重试'));
  }, [categoryToDelete, selectedCategory, reloadShelf, setShelfCategory]);

  const onToggleCategoryProtected = useCallback(
    (next: boolean): void => {
      if (categorySheetFor === null) return;
      if (!next) {
        setProtectionRemovalId(categorySheetFor.id);
        return;
      }
      void protectCategory(categorySheetFor.id).then(reloadShelf)
        .catch(() => showToast('分类保护保存失败，请重试'));
    },
    [categorySheetFor, reloadShelf],
  );

  /** 第九轮修复②：面板取实时分类（Room Flow 驱动），不用长按瞬间的快照 */
  const latestSheetCat =
    categorySheetFor === null
      ? null
      : (categories.find((c) => c.id === categorySheetFor.id) ?? categorySheetFor);

  /* ═══════════════ 906–2145 markup ═══════════════ */
  /* `data-shelf-phase` = 宿主 `state.phase` 的 DOM 出口（BROWSE / SELECTING / DRAGGING）。
     页面自己的三块 UI 只"部分"体现它（顶栏 = 非 BROWSE、操作栏 = SELECTING、
     放置坞/幽灵卡 = DRAGGING），而且有一支关键差异没法从 DOM 反推：
     **④b 落到当前分类**与 ① 落到空白处都是「保持 SELECTING」，③④a⑤ 才是 BROWSE。
     测试与现场排查都需要一个权威读数，所以显式挂出来。 */
  return (
    <div
      ref={scrollTiltHostRef}
      className="home-page"
      data-shelf-phase={selection.phase}
      style={rootStyle}
    >
      {/* E103 · Kotlin HomeScreen.kt:666 `StarryNightBackground(showLamp = true)` ——
          整页的底层（绝对定位、z-index 0、pointer-events:none，不参与布局与滚动）。
          `backgroundActive`：`.home-page` 已经画了 `--home-bg`（Kotlin 侧同一位置的
          页面背景由 wallpaper/theme 承担），这里只叠星空 + 台灯径向渐变，避免用
          白色实心底把深色主题盖掉。 */}
      <StarryNightBackground
        showLamp
        backgroundActive
        className="home-page__starfield"
        style={{ pointerEvents: 'none' }}
      />
      {/* 921–967 TabScreenHeader + `WenkuExpandableSearch` 的等价入口。
          ⚠️ 这里刻意保留 `.hp-search*` 的既有 DOM（同一条输入框、同一个「搜索」/
          「Clear」语义），只把它的**数据源**换成 Kotlin 的保留态 `search`：
          `value = search.query`、`onOpen = search.open`、`onClose = search.close`、
          placeholder 按 `search.field` 三支（HomeScreen.kt:853-857）。
          于是「页头搜索框」与「覆盖式结果面板」共用同一份 expanded/query/field，
          不再是两个互不相干的状态。 */}
      <TabScreenHeader
        title={tr('书架')}
        subtitle="BOOKSHELF & READING"
        collapsed={false}
        titleVisible={!isSearchExpanded}
        trailing={
          isSearchExpanded ? (
            <div className="hp-search">
              {/* Kotlin `focusRequester.requestFocus()` 的等价物：requestKeyboard 为 true 时聚焦。
                  placeholder 按 `search.field` 三支（HomeScreen.kt:853-857）：
                  `Any → 输入书名或作者` / `Title → 输入书名` / `Author → 输入作者`。 */}
              <input
                ref={searchInputRef}
                className="hp-search__input"
                value={shelfSearch.query}
                onChange={(e) => shelfSearch.setQuery(e.target.value)}
                placeholder={tr(shelfSearchHint(shelfSearch.field))}
                aria-label={tr(shelfSearchHint(shelfSearch.field))}
              />
              <button
                type="button"
                className="hp-search__close"
                aria-label="Clear"
                onClick={() => {
                  shelfSearch.setQuery('');
                  shelfSearch.close();
                  dismissSearchKeyboard();
                }}
              >
                <CloseIcon />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="hp-search__expand"
              aria-label={tr('搜索')}
              onClick={() => shelfSearch.open()}
            >
              <SearchIcon />
            </button>
          )
        }
      />

      <div className="home-page__gap-12" />

      {/* `HomeScreen.kt:867-875` —— ShelfSearchPlane 盖住书架本体：
            `books = books`（**全部本地书**，不受当前分类或旧关键词限制）、
            `favorites = favoriteItems`、`inaccessibleCategories`（受保护且未解锁的分类）、
            `favoritesLocked`（收藏锁）、点书 / 点收藏先收键盘再导航。
          书架本体作为 `shelf` 子节点原样传入 —— 分类浏览、网格、3D 书架、多选与拖拽
          全部留在原位（面板未展开时它只是普通内容；展开后降透明度并阻断指针）。 */}
      <ShelfSearchBackHandler state={shelfSearch} active />
      <ShelfSearchPlane
        state={shelfSearch}
        books={searchBookRows}
        favorites={favoriteItems}
        inaccessibleCategories={inaccessibleCategories}
        favoritesLocked={favsLocked}
        onBookClick={(picked) => {
          dismissSearchKeyboard();
          const target = books.find((book) => book.id === picked.id);
          if (target !== undefined) openBookToReader(target);
        }}
        onFavoriteClick={(item) => {
          dismissSearchKeyboard();
          openFavorite(item);
        }}
        className="home-page__search-plane"
        shelf={
          pageEmpty ? (
            <EmptyShelf onImport={handleImport} onGoLibrary={() => setTab('library')} />
          ) : (
            <>
              {/* 1068 hero_section */}
              {!heroLocked && books.length > 0 ? (
                <HeroSection book={heroTarget} onOpen={(book) => {
                  const category = categories.find((cat) => cat.name === book.category);
                  if (!category || getPrivacyService().canAccessCategory(category)) void openBookToReader(book);
                }} />
              ) : null}

          {/* 1258 bookshelf_header + 1307 category pills */}
          <section className="home-shelf" ref={shelfTiltRef}>
            <div className="home-shelf-header">
              {/* 1180–1189 ShelfRegionHeading("01", "PERSONAL COLLECTION", 我的书架,
                  str.books(sortedBooks.size)) { ShelfViewControl } —— 玻璃卡与计数槽在
                  `ShelfRegionHeading` 里，调用点只给 index/code/title/count/actions。 */}
              <ShelfRegionHeading
                index="01"
                code="PERSONAL COLLECTION"
                title={tr('我的书架')}
                count={rememberStrings().books(shelfArchiveBooks.length)}
                actions={
                  <WenkuTextButton
                    compact
                    symbol={use3dShelf ? 'Grid' : 'Shelf'}
                    text={use3dShelf ? tr('切换列表') : tr('切换 3D')}
                    onClick={toggleShelf3d}
                  />
                }
              />

              <div className="home-shelf-header__actions">
                <WenkuTextButton
                  compact
                  symbol="Filter"
                  text={tr(sortBy === 1 ? '按字母' : sortBy === 2 ? '最近阅读' : '默认排序')}
                  selected={sortBy > 0}
                  onClick={cycleSort}
                />
                <WenkuTextButton
                  compact
                  symbol="ImportFile"
                  text={tr('导入新书')}
                  selected
                  onClick={handleImport}
                />
                <WenkuTextButton
                  compact
                  symbol="FolderAdd"
                  text={tr('新建分类')}
                  onClick={() => setShowAddCategoryDialog(true)}
                />
              </div>
            </div>
            {/* 1307–1315 Row(horizontalScroll(rememberScrollState(),
                enabled = phase != DRAGGING)) —— 拖拽期间手指在胶囊上左右挪动
                会把这排胶囊滑走、落点矩形跟着漂（"手指没对准分类却触发了放进分类"）。 */}
            <div
              className="hp-cat-row"
              style={selection.phase === 'DRAGGING' ? { overflowX: 'hidden' } : undefined}
            >
              {categories.map((cat) => {
                /* 1327–1333 当前所处的分类**不注册**为落点 */
                const isCurrent = cat.name === selectedCategory;
                const dropId = isCurrent ? null : dropTargetOfCategory(cat.name);
                return (
                  <CategoryDropPill
                    key={cat.id}
                    cat={cat}
                    count={books.filter((b) => b.category === cat.name).length}
                    selected={selectedCategory === cat.name}
                    locked={
                      privacyModeEnabled &&
                      protectedCategoryNames.has(cat.name) &&
                      !unlockedCategoryIds.has(cat.id)
                    }
                    dropId={dropId}
                    dropHighlight={dropId !== null && hoverTarget === dropId}
                    registerTarget={registerTarget}
                    onClick={() => onCategoryClick(cat)}
                    onLongClick={() => { if (getPrivacyService().canAccessCategory(cat)) setCategorySheetFor(cat); else setPinVerifyFor(cat); }}
                  />
                );
              })}
            </div>
          </section>

          {/* 1360–1752 grid / empty
              L1289–1299：3D 书架替代整块网格（Kotlin 用 `item(span = maxLineSpan)` 单行占满），
              其余情况（拖拽 / 多选 / 分类锁定 / 列表模式）保持原网格。 */}
          {sortedBooks.length === 0 ? (
            <ShelfEmptyState
              categoryLocked={catLocked}
              categoryName={selectedCategory}
              onImport={handleImport}
              onVerify={() => {
                const cat = categories.find((c) => c.name === selectedCategory);
                if (cat !== undefined) setPinVerifyFor(cat);
              }}
            />
          ) : shelfUses3d ? (
            <ArchiveShelf
              books={shelfArchiveBooks}
              onBookClick={openShelfArchiveBook}
              menuEntries={(book) => archive?.series.has(book.id) ? [
                { key: 'open', label: tr('打开'), icon: 'Book' },
                { key: 'list', label: tr('切换列表'), icon: 'Grid' },
              ] : defaultShelfMenuEntries(false)}
              onMenuAction={(action) => { if (action === 'list') toggleShelf3d(); }}
              scopeKey={`shelf:${selectedCategory}`}
              className="home-3d-shelf"
            />
          ) : (
            <div
              ref={gridRef}
              className={
                /* 1055–1056 拖拽中关掉网格自身的滚动 */
                selection.phase === 'DRAGGING' ? 'hp-grid hp-grid--drag-locked' : 'hp-grid'
              }
            >
              {sortedBooks.map((book) => {
                const key = String(book.id);
                const visual = bookCardVisual({
                  key,
                  phase: selection.phase,
                  selected: new Set(selection.selected),
                  dragging: selection.dragging,
                  flyingHome: new Set(selection.flyingHome),
                  pressed: selection.pressedKey === key,
                  pressStrength,
                });
                return (
                  <ShelfBookCard
                    key={key}
                    book={book}
                    selected={selection.selected.includes(key)}
                    hidden={visual.hidden}
                    alpha={visual.alpha}
                    scale={visual.scale}
                    /* 1680–1688 勾选框按**板块**判定 */
                    showSelectBadge={selection.scope === 'BOOK'}
                    favKeyed={favKeyedOf(book, favoriteKeys)}
                    breathing={breathing}
                    breathDelayMs={breathDelayMsOf(book.id)}
                    onOpen={(b, top) => openBookToReader(b, false, top)}
                    onTapItem={(b, top) => onTapItem(String(b.id), top)}
                    handlers={pointerHandlers}
                  />
                );
              })}
            </div>
          )}

          {/* 1735 fav_section_header */}
          <div className="hp-fav-header">
            {/* Kotlin `HomeScreen.kt:1735-1745` 收藏区同款区块头（编号 02）：
                count 在锁定态是 `str.t("已锁定")`，否则 `str.books(favSorted.size)`；
                trailing 的 actions 只有 3D ↔ 列表切换（且非锁定 + 收藏非空才出现）。 */}
            <ShelfRegionHeading
              index="02"
              code="FAVOURITE COLLECTION"
              title={tr('我喜欢的')}
              count={favsLocked ? tr('已锁定') : rememberStrings().books(favSorted.length)}
              actions={
                !favsLocked && favoriteItems.length > 0 ? (
                  <ActionChip
                    icon={<WenkuIcon symbol={use3dFavorites ? 'Grid' : 'Shelf'} size={14} />}
                    label={use3dFavorites ? tr('切换列表') : tr('切换 3D')}
                    emphasized={false}
                    onClick={toggleFavorites3d}
                  />
                ) : undefined
              }
            />
            {/* 1746–1779 FlowRow：锁定态只有一把锁（点了验证密码），
                未锁定态是「检查更新 / 新建分类」两枚 chip。 */}
            <div className="hp-fav-actions">
              {favsLocked ? (
                <ActionChip
                  icon={<LockIcon size={13} />}
                  label={tr('已锁定')}
                  emphasized
                  onClick={() => setFavoritesPinFor(true)}
                />
              ) : (
                <>
                  <ActionChip
                    icon={<RefreshIcon />}
                    label={favoriteRefreshing ? tr('检查中…') : tr('检查更新')}
                    emphasized={favoriteRefreshing}
                    onClick={() => {
                      if (favoriteRefreshing) return;
                      setFavoriteRefreshing(true);
                      void (async () => {
                        await favorites.checkUpdates(false).catch(() => 0);
                        window.setTimeout(() => setFavoriteRefreshing(false), 1500);
                        await reloadFavorites();
                      })();
                    }}
                  />
                  <ActionChip
                    icon={<CategoryIcon />}
                    label={tr('新建分类')}
                    emphasized={false}
                    onClick={() => setShowAddFavoriteCategoryDialog(true)}
                  />
                </>
              )}
            </div>
          </div>

          {/* 1808–1842 fav category row (只有自建分类时才出现)
              1821–1826「全部」是伪分类、不注册落点；1827–1840 只有自建分类注册。 */}
          {!favsLocked && favCustom.length > 0 ? (
            <div
              className="hp-cat-row"
              /* 1812–1816 同一套 horizontalScroll(enabled = phase != DRAGGING) */
              style={selection.phase === 'DRAGGING' ? { overflowX: 'hidden' } : undefined}
            >
              <span className="hp-cat-pill-wrap">
                <ShelfCategoryPill
                  name={ALL_FAV_CATEGORY}
                  selected={favoriteCategory === ALL_FAV_CATEGORY}
                  count={favoriteItems.length}
                  onClick={() => setFavoriteCategory(ALL_FAV_CATEGORY)}
                />
              </span>
              {favCustom.map((name) => {
                const favDropId = dropTargetOfFavoriteCategory(name);
                return (
                  <CategoryDropPill
                    key={name}
                    cat={{ id: -1, name, isProtected: false }}
                    count={favoriteItems.filter((it) => it.favorite.categoryName === name).length}
                    selected={favoriteCategory === name}
                    locked={false}
                    dropId={favDropId}
                    dropHighlight={hoverTarget === favDropId}
                    registerTarget={registerTarget}
                    onClick={() => setFavoriteCategory(name)}
                    onLongClick={() => setFavCategorySheetFor(name)}
                  />
                );
              })}
            </div>
          ) : null}

          {/* 1846–1926 fav body
              L1876–1884：与书架同构的 3D 分支，phase != BROWSE 时回落到原收藏网格。 */}
          {favsLocked ? (
            <FavoritesLockedRow onVerify={() => setFavoritesPinFor(true)} />
          ) : favSorted.length === 0 ? (
            <FavEmptyState onGoLibrary={() => setTab('library')} />
          ) : favoritesUse3d ? (
            <ArchiveShelf
              books={favArchive.books}
              favorites
              onBookClick={openFavoriteFromShelf}
              scopeKey="favorites"
              className="home-3d-shelf"
            />
          ) : (
            <div className="hp-grid">
              {favSorted.map((item) => {
                const key = shelfKeyOf(item);
                const selected = selection.selected.includes(key);
                return (
                  <FavoriteGridCard
                    key={key}
                    item={item}
                    shelfKey={key}
                    selected={selected}
                    hidden={selection.dragging.includes(key) || selection.flyingHome.includes(key)}
                    dimmed={selection.scope === 'FAV' && !selected}
                    multiSelecting={selection.scope === 'FAV'}
                    onOpen={openFavorite}
                    onTapItem={onTapItem}
                    handlers={pointerHandlers}
                  />
                );
              })}
            </div>
          )}

          {/* 1928 bottom_stats */}
          <ReadingStatsCard
            todayReadSeconds={todayReadSeconds}
            streakDays={streakDays}
            onOpenStats={() => setTab('stats')}
          />

          {/* 1994–2089 MultiSelectActionBar
              ⚠️ BUG FIXED：Kotlin 的外层是 `if (phase != BROWSE)`，但内层
              `MultiSelectActionBar(visible = phase == SELECTING)` ——
              AnimatedVisibility 在 **DRAGGING 时也是 false**，操作栏会滑出隐藏
              （拖拽期间由底部放置坞接手）。之前这里只看外层条件，于是拖起来时
              底部还挂着「移动/分享/删除下载/更多」，与安卓不同。 */}
          {selection.phase === 'SELECTING' ? (
            <MultiSelectActionBar
              actions={actions}
              onPick={(label) => {
                if (label === '打开') {
                  const item = selectedFavs[0];
                  if (item) openFavorite(item);
                  setSelection(exitSelection());
                  return;
                }
                if (label === '移动') {
                  setBulkCategoryTarget(scope === 'FAV' ? 1 : 0);
                  return;
                }
                if (label === '分享') {
                  if (scope === 'FAV') shareFavoriteWorks(selectedFavs);
                  else shareBooks(selectedBooks);
                  return;
                }
                if (label === '取消喜欢') {
                  const keys = selectedFavs.map(
                    (it) => `${it.favorite.sourceId}::${it.favorite.comicId}`,
                  );
                  void favorites.removeByKeys(keys).then(() => reloadFavorites());
                  showUndo(`已取消喜欢 ${String(keys.length)} 部`);
                  setSelection(exitSelection());
                  return;
                }
                if (label === '删除下载') {
                  // Kotlin MainActivity.kt:1037-1057 —— 一整批一个 token，走同一个 8 秒窗口
                  scheduleBookDeletion(selectedBooks);
                  setSelection(exitSelection());
                  return;
                }
                if (label === '更多') setShowMoreSheet(true);
              }}
            />
          ) : null}

          {/* 2094–2096 浏览态才有的 24.dp 收尾呼吸位 */}
          {selection.phase === 'BROWSE' ? <div className="home-tail-spacer" /> : null}
            </>
          )
        }
      />

      {/* 2100–2144 MultiSelectTopBar 浮层 */}
      {selection.phase !== 'BROWSE' ? (
        <MultiSelectTopBar
          count={selection.selected.length}
          allSelected={allSelected}
          onClose={() => {
            setHoverTarget(null);
            setSelection(exitSelection());
          }}
          onToggleAll={onToggleAll}
        />
      ) : null}

      {/* ⚠️ EXTRA vs HomeScreen.kt —— 已登记（docs/PARITY_EXCEPTIONS.md）。
          ShelfSelectionHost.kt L931–934 的注释写明「放置目标不再用底部悬浮 Dock
          （已整块移除）。用户明确要求：分类就是页面里那一排分类胶囊，不要另起一栏」，
          所以 Android 侧 `DROP_TARGET_FAVORITE` / `DROP_TARGET_NEW` 至今**没有注册
          任何矩形**（`aliveTargets` 里还留着 id，但没有任何 `dropTargetModifier`），
          `onDropToFavorite` / `onCreateCategoryThenDrop` 因此不可达。
          这两个落点 id 是 E 条目里唯一能让 `planDropToFavorite` /
          `planDropToFavoriteCategory` / 「已取消喜欢 N 部」之外的两条计划真正跑起来
          的入口，所以这里保留了最小放置坞：只放 ♡ 与 ＋新建分类两颗芯片，
          **分类落点一律走页面里那一排分类胶囊**（HomeScreen.kt L1335–1353）。 */}
      {selection.phase === 'DRAGGING' ? (
        <div className="hp-drag-dock">
          <span
            className={
              hoverTarget === DROP_TARGET_FAVORITE ? 'hp-drag-dock__chip hp-drag-dock__chip--on' : 'hp-drag-dock__chip'
            }
            ref={(el) => registerTarget(DROP_TARGET_FAVORITE, el)}
          >
            <FavoriteIcon size={16} />
            {tr('我喜欢的')}
          </span>
          <span
            className={
              hoverTarget === DROP_TARGET_NEW ? 'hp-drag-dock__chip hp-drag-dock__chip--on' : 'hp-drag-dock__chip'
            }
            ref={(el) => registerTarget(DROP_TARGET_NEW, el)}
          >
            <AddIcon />
            {tr('新建分类')}
          </span>
        </div>
      ) : null}

      {/* 2207–2277 ShelfDragCover */}
      {selection.phase === 'DRAGGING' && selection.pointer !== null ? (
        <div
          className="hp-drag-ghost"
          style={{ left: selection.pointer.x, top: selection.pointer.y }}
        >
          <ShelfDragCover itemKey={selection.dragging[0] ?? ''} books={books} favSorted={favSorted} />
        </div>
      ) : null}

      {visibleSeries && pendingChapter ? (
        <DeleteBookDialog
          chapter
          title={visibleSeries.title + ' · ' + pendingChapter.label}
          onConfirm={() => { void confirmChapterDeletion(); }}
          onDismiss={() => { checkingChapter.current = null; setChapterToDelete(null); }}
        />
      ) : visibleSeries ? (
        <div className="hp-sheet-scrim" role="presentation" onClick={() => setPickedSeries(null)}>
          <div className="hp-sheet" role="dialog" aria-modal="true" aria-label={visibleSeries.title}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => { if (event.key === 'Escape') setPickedSeries(null); }}>
            <p className="hp-sheet__title">{visibleSeries.title}</p>
            <button className="hp-sheet__row" type="button" autoFocus
              onClick={() => openDownloadedChapter(visibleSeries.resumeId)}>
              <strong className="hp-sheet__primary">{tr('继续阅读')}</strong>
              <span className="hp-sheet__row-name">
                {visibleSeries.chapters.find(({ book }) => book.id === visibleSeries.resumeId)?.label}
              </span>
            </button>
            {visibleSeries.chapters.map(({ book, label }) => (
              <div key={book.id} style={{ display: 'flex' }}>
                <button className="hp-sheet__row" style={{ minWidth: 0 }} type="button"
                  onClick={() => openDownloadedChapter(book.id)}>
                  <span className="hp-sheet__row-name" style={{ overflowWrap: 'anywhere' }}>{label}</span>
                  {book.isFinished ? <span className="hp-sheet__primary">{tr('已读完')}</span> : null}
                </button>
                <button className="hp-sheet__row hp-sheet__row--danger" type="button"
                  style={{ flex: '0 0 48px', justifyContent: 'center' }}
                  aria-label={tr('删除下载') + ' · ' + label}
                  onClick={() => setChapterToDelete(book)}>
                  <DeleteIcon />
                </button>
              </div>
            ))}
            <button className="hp-sheet__row" type="button" onClick={() => setPickedSeries(null)}>{tr('取消')}</button>
          </div>
        </div>
      ) : null}

      {/* 661–675 favorites PIN */}
      {favoritesPinFor ? (
        <PrivacyPinOverlay
          onPinVerified={onVerifyFavoritesPin}
          onDismiss={() => setFavoritesPinFor(false)}
        />
      ) : null}

      {/* 2190–2204 protected-category PIN */}
      {pinVerifyFor !== null ? (
        <PrivacyPinOverlay
          onPinVerified={(pin) => onVerifyCategoryPin(pinVerifyFor, pin)}
          onDismiss={() => setPinVerifyFor(null)}
        />
      ) : null}

      {/* 533–547 NewCategoryDialog (shelf) */}
      {showAddCategoryDialog ? (
        <NewCategoryDialog
          title={tr(SHELF_CATEGORY_DIALOG_TITLE)}
          description={tr(SHELF_CATEGORY_DIALOG_DESCRIPTION)}
          onCreate={(name) => {
            void (async () => {
              await addCategory(name);
              showToast(categoryCreatedToast(name));
              await reloadShelf();
            })();
            setShowAddCategoryDialog(false);
          }}
          onDismiss={() => setShowAddCategoryDialog(false)}
        />
      ) : null}

      {/* 551–564 NewCategoryDialog (favorite) */}
      {showAddFavoriteCategoryDialog ? (
        <NewCategoryDialog
          title={tr(FAV_CATEGORY_DIALOG_TITLE)}
          description={tr(FAV_CATEGORY_DIALOG_DESCRIPTION)}
          onCreate={(name) => {
            void (async () => {
              await favorites.addFavoriteCategory(name);
              await reloadFavorites();
            })();
            setShowAddFavoriteCategoryDialog(false);
          }}
          onDismiss={() => setShowAddFavoriteCategoryDialog(false)}
        />
      ) : null}

      {/* 567–582 fav category sheet */}
      {favCategorySheetFor !== null ? (
        <MoreActionSheet
          titles={['重命名分类', '删除分类']}
          onPick={(pick) => {
            const name = favCategorySheetFor;
            setFavCategorySheetFor(null);
            if (pick === '重命名分类') setFavCategoryRenameFor(name);
            if (pick === '删除分类') setFavCategoryDeleteFor(name);
          }}
          onDismiss={() => setFavCategorySheetFor(null)}
        />
      ) : null}

      {/* 584–627 rename favorite category */}
      {favCategoryRenameFor !== null ? (
        <RenameCategoryDialog
          initial={favCategoryRenameFor}
          onSave={(next) => {
            const old = favCategoryRenameFor;
            if (next !== '') {
              void (async () => {
                await favorites.renameFavoriteCategory(old, next);
                if (favoriteCategory === old) setFavoriteCategory(next);
                await reloadFavorites();
              })();
            }
            setFavCategoryRenameFor(null);
          }}
          onDismiss={() => setFavCategoryRenameFor(null)}
        />
      ) : null}

      {/* 629–658 delete favorite category */}
      {favCategoryDeleteFor !== null ? (
        <DeleteFavCategoryDialog
          onConfirm={() => {
            const name = favCategoryDeleteFor;
            void (async () => {
              await favorites.deleteFavoriteCategory(name);
              if (favoriteCategory === name) setFavoriteCategory(ALL_FAV_CATEGORY);
              await reloadFavorites();
            })();
            setFavCategoryDeleteFor(null);
          }}
          onDismiss={() => setFavCategoryDeleteFor(null)}
        />
      ) : null}

      {/* 402–445 bulk CategoryPickerSheet */}
      {bulkCategoryTarget >= 0 ? (
        <CategoryPickerSheet
          categories={bulkCategoryTarget === 1 ? favCustom : categories.map((c) => c.name)}
          title={tr('移动到分类')}
          onPick={onBulkPick}
          onCreate={(name) => {
            if (bulkCategoryTarget === 1) void favorites.addFavoriteCategory(name);
            else void addCategory(name);
            setPendingNewCategoryKeys(selection.selected);
            setBulkCategoryTarget(-1);
            void reloadShelf();
          }}
          onDismiss={() => setBulkCategoryTarget(-1)}
        />
      ) : null}

      {/* 448–464 MoreActionSheet */}
      {showMoreSheet ? (
        <MoreActionSheet
          titles={MORE_ACTION_TITLES}
          onPick={onMorePick}
          onDismiss={() => setShowMoreSheet(false)}
        />
      ) : null}

      {/* 360–398 category delete confirm */}
      {categoryToDelete !== null ? (
        <CategoryDeleteDialog
          categoryName={categoryToDelete.name}
          onConfirm={onConfirmCategoryDelete}
          onDismiss={() => setCategoryToDelete(null)}
        />
      ) : null}

      {/* 467–501 move book dialog */}
      {bookToMove !== null ? (
        <MoveBookDialog
          book={bookToMove}
          categories={categories}
          onPick={(name) => {
            const target = bookToMove;
            setBookToMove(null);
            void (async () => {
              const repo = getBookRepository();
              if (repo === null) return;
              const row = await repo.getBook(target.id);
              if (row === null) return;
              await repo.updateBook({ ...row, category: name });
              // E97 · Kotlin HomeScreen.kt:467-501 选择目标分类 → onMoveBook → MoveBook
              playMascotEvent('MoveBook');
              await reloadShelf();
            })();
          }}
          onDismiss={() => setBookToMove(null)}
        />
      ) : null}

      {/* 504–530 delete book dialog */}
      {bookToDelete !== null ? (
        <DeleteBookDialog
          title={bookToDelete.title}
          onConfirm={onConfirmDeleteBook}
          onDismiss={() => setBookToDelete(null)}
        />
      ) : null}

      {/* 2168–2188 CategoryActionSheet */}
      {protectionRemovalId !== null ? (
        <CategoryProtectionRemovalOverlay
          categoryId={protectionRemovalId}
          onRemoved={() => { void reloadShelf().catch(() => showToast('书架刷新失败，请重试')); }}
          onDismiss={() => setProtectionRemovalId(null)}
        />
      ) : latestSheetCat !== null ? (
        <CategoryActionSheet
          category={latestSheetCat}
          privacyModeEnabled={privacyModeEnabled}
          onToggleProtected={onToggleCategoryProtected}
          onDeleteRequest={() => {
            setCategorySheetFor(null);
            setCategoryToDelete(latestSheetCat);
          }}
          onGoToSettings={() => setTab('settings')}
          onDismiss={() => setCategorySheetFor(null)}
        />
      ) : null}

      {/* 541–554 MainActivity.showUndo → Web undo banner */}
      {undo !== null ? (
        <div className="hp-undo" role="status">
          <span className="hp-undo__message">{undo.message}</span>
          {undo.action !== null ? (
            <button
              type="button"
              className="hp-undo__action"
              onClick={() => {
                undo.action?.();
                setUndo(null);
              }}
            >
              {tr('撤销')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 2149–2166 BookActionSheet（Kotlin 里 longPressBook 从未被赋值 → 不可达 UI，
          逐字保留以便将来接线） */}
      {longPressBook !== null ? (
        <BookActionSheet
          book={longPressBook}
          onOpenDetail={() => {
            const target = longPressBook;
            setLongPressBook(null);
            openBookToReader(target);
          }}
          onMove={() => {
            setBookToMove(longPressBook);
            setLongPressBook(null);
          }}
          onShare={() => {
            shareBooks([longPressBook]);
            setLongPressBook(null);
          }}
          onDelete={() => {
            setBookToDelete(longPressBook);
            setLongPressBook(null);
          }}
          onDismiss={() => setLongPressBook(null)}
        />
      ) : null}

      {/* ⚠️ 705–710 shelfAliveKeys 已通过 pruneSelection 应用到 liveSelection：
          书被移走 / 收藏被移除后，名单里不再留幽灵热区。 */}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   small pure helpers
   ═══════════════════════════════════════════════════════════════════ */

/** `HomeScreen.kt 1902 — favShelfKey(item.key)` */
function shelfKeyOf(item: FavoriteItem): string {
  return `${SHELF_KEY_FAV_PREFIX}${item.favorite.sourceId}::${item.favorite.comicId}`;
}

/**
 * HomeScreen.kt:853-857 —— 页头搜索框的 placeholder 跟**字段**走：
 * ```kotlin
 * hint = when (search.field) {
 *     ShelfSearchField.Any -> str.t("输入书名或作者")
 *     ShelfSearchField.Title -> str.t("输入书名")
 *     ShelfSearchField.Author -> str.t("输入作者")
 * }
 * ```
 * 三个 key 都在 `Strings.kt` 词表里（`strings.ts:198-200`），故走 `tr()`。
 */
function shelfSearchHint(field: ShelfSearchField): string {
  if (field === 'Title') return '输入书名';
  if (field === 'Author') return '输入作者';
  return '输入书名或作者';
}

/**
 * `java.lang.String.hashCode()` —— 31 进制的 UTF-16 加权和，落回 int32
 * （`h = 31*h + c`，Kotlin `item.key.hashCode()` 就是它）。
 * HomePage 里唯一的用途是 L413 的 `-(abs(key.hashCode()) + 1)`：给收藏条目一个
 * 不会和真实 `book.id` 撞的稳定负 id。
 */
function javaStringHashCode(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (Math.imul(31, hash) + value.charCodeAt(i)) | 0;
  }
  return hash;
}

/** HomeScreen.kt 1513 + 742–764 — 呼吸相位换算成负的 animation-delay */
function breathDelayMsOf(bookId: number): number {
  return -Math.round((bookBreathPhase(bookId) / (2 * Math.PI)) * 4000);
}

/** HomeScreen.kt 1640–1644 — 书架卡右下角小心形判定 */function favKeyedOf(book: HomeBook, favoriteKeys: ReadonlySet<string>): boolean {
  const sourceId = book.sourceId ?? '';
  const comicId = book.comicId ?? '';
  if (sourceId.trim() === '' || comicId.trim() === '') return false;
  return favoriteKeys.has(`${sourceId}::${comicId}`);
}

const MORE_ACTION_TITLES = ['标记为已读完', '取消全选'] as const;
