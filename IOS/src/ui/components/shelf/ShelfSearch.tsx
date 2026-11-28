/**
 * 书架搜索面板 —— `ui/shelf/ShelfSearch.kt` L104-361 的 Web 版（对应任务书 §3.3 **E107**：
 * 「书架搜索面板（`ShelfSearchPlane` + 双结果分组 + `N 项` 计数）」）。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L104-110 `rememberShelfSearchState()`：`rememberSaveable` 的 expanded/query/field
 *            + `rememberWenkuSearchMotion(expanded)` → `rememberShelfSearchState()`
 *   L113-122 `ShelfSearchBackHandler(state, active)`：`BackHandler(enabled = active && mounted)`
 *            → 同名组件（Web 用 `popstate`）
 *   L126-179 `ShelfSearchPlane(state, books, favorites, inaccessibleCategories, favoritesLocked,
 *            onBookClick, onFavoriteClick, modifier, shelf)`：
 *            两个平面（书架 / 结果），`wenkuPlaneLayer` 的斜切在 Web 侧降为**纯透明度**
 *            （`docs/HANDOFF_PROMPT.md` §4 第 4 条：位移动画会崩 renderer）
 *   L182-192 `shelfSearchBottomInsets()` → `shelfSearchBottomInsets()`（视觉视口高度差）
 *   L204     `shelfSearchOptions` = 三个字段 → `LiquidSegmentOption`
 *   L206-286 `ShelfSearchResults(...)`：
 *             · L219-223 250ms 防抖（`SHELF_SEARCH_DEBOUNCE_MS`）
 *             · L224-230 本地书 / 收藏两次过滤（`@core/wenku/shelfSearch`）
 *             · L233-237 结果键变化时列表回顶
 *             · L255-263 空态文案
 *             · L264-282 两个分组 + `N 项` 计数
 *   L288-294 `SearchSectionTitle(title, count)`：左标题 + 右 `N 项`
 *   L296-356 `SearchBookRow(title, author, cover, order, flightKey, onClick)`：
 *            42×56 封面、6px 圆角、`surfaceVariant` 底、`WenkuSymbol.Book` 占位、标题 2 行、作者 1 行
 *   L358-361 `SearchCoverSource`（飞行起始的 bounds + 位图）
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import type { FavoriteItem } from '@core/library/favoriteTypes';
import { tr } from '@core/i18n/locale';
import {
  SHELF_SEARCH_DEBOUNCE_MS,
  SHELF_SEARCH_EMPTY_TITLE,
  SHELF_SEARCH_NO_MATCH,
  SHELF_SEARCH_PLANE_TAG,
  SHELF_SEARCH_RESULTS_TAG,
  SHELF_SEARCH_SECTION_FAVORITE,
  SHELF_SEARCH_SECTION_LOCAL,
  SHELF_SEARCH_FIELD_TITLES,
  ShelfSearchField,
  favoriteSearchCover,
  filterShelfBooks,
  filterShelfFavorites,
  shelfSearchCountLabel,
  shelfSearchCovered,
  shelfSearchFlightKey,
  shelfSearchMounted,
  shelfSearchResultKey,
  shelfSearchRowOrder,
  type ShelfSearchBook,
} from '@core/wenku/shelfSearch';
import { usePrivateImageSrc } from '@ui/hooks/usePrivateImageSrc';
import { GlassCard } from '../GlassCard';
import { LiquidSegmentedSelector, type LiquidSegmentOption } from '../LiquidSegmentedSelector';
import { WenkuIcon } from '../wenku/WenkuIcon';
import { rememberWenkuSearchMotion, useWenkuReducedMotion } from '../wenku/WenkuGlass';
import { wenkuFlightBridge } from '../wenku/WenkuFlightBridge';
import { rasterizeWenkuCover, wenkuCoverSnapshots } from '../wenku/WenkuCoverSnapshots';
import '../../../styles/shelf.css';

/** L204 `shelfSearchOptions = ShelfSearchField.entries.map { LiquidSegmentOption(it.ordinal, it.title) }`。 */
export const shelfSearchOptions: readonly LiquidSegmentOption[] = ShelfSearchField.map((field, index) => ({
  id: index,
  label: SHELF_SEARCH_FIELD_TITLES[field],
}));

/** L182-192 `shelfSearchBottomInsets()`：输入法 + 底部安全区，封顶到容器高度。 */
export function shelfSearchBottomInsets(): number {
  if (typeof window === 'undefined') return 0;
  const viewport = window.visualViewport;
  if (viewport === null || viewport === undefined) return 0;
  const layout = window.innerHeight;
  const visual = viewport.height + viewport.offsetTop;
  return Math.max(Math.round(layout - visual), 0);
}

export interface ShelfSearchState {
  readonly expanded: boolean;
  readonly query: string;
  readonly field: ShelfSearchField;
  /** L82 `motion: State<Float>` 的当前值。 */
  readonly motion: number;
  readonly mounted: boolean;
  readonly covered: boolean;
  readonly requestKeyboard: boolean;
  readonly open: () => void;
  readonly close: () => void;
  /**
   * L861-862 `requestKeyboard = search.requestKeyboard,
   *          onKeyboardRequested = { search.requestKeyboard = false }` ——
   * 搜索框真正聚焦后把这一次性请求消费掉；否则「收起 → 再展开」时状态没变化，
   * 页面就无法再次自动聚焦。
   *
   * 可选：现有 parity 测试用字面量构造 `ShelfSearchState`（Kotlin 的
   * `requestKeyboard` 是 `internal var`，本来就不属于状态契约），所以不强求。
   */
  readonly clearKeyboardRequest?: () => void;
  readonly setQuery: (next: string) => void;
  readonly setField: (next: ShelfSearchField) => void;
}

/** L77-110 `ShelfSearchState` + `rememberShelfSearchState`（实现名 `use*`，第 123 行按 Kotlin 原名导出）。 */
export function useShelfSearchState(): ShelfSearchState {
  const [expanded, setExpanded] = useState(false);
  const [query, setQueryState] = useState('');
  const [field, setFieldState] = useState<ShelfSearchField>('Any');
  const [requestKeyboard, setRequestKeyboard] = useState(false);
  const motion = rememberWenkuSearchMotion(expanded);
  const open = useCallback(() => {
    setRequestKeyboard(true);
    setExpanded(true);
  }, []);
  const close = useCallback(() => {
    setRequestKeyboard(false);
    setExpanded(false);
  }, []);
  const clearKeyboardRequest = useCallback(() => {
    setRequestKeyboard(false);
  }, []);
  return {
    expanded,
    query,
    field,
    motion,
    mounted: shelfSearchMounted(expanded, motion),
    covered: shelfSearchCovered(expanded, motion),
    requestKeyboard,
    open,
    close,
    clearKeyboardRequest,
    setQuery: setQueryState,
    setField: setFieldState,
  };
}

/** Kotlin 原名出口（
ememberShelfSearchState）。 */
export const rememberShelfSearchState = useShelfSearchState;

export interface ShelfSearchBackHandlerProps {
  readonly state: ShelfSearchState;
  readonly active: boolean;
}

/** L113-122 `ShelfSearchBackHandler`。 */
export function ShelfSearchBackHandler(props: ShelfSearchBackHandlerProps): null {
  const { active } = props;
  const { mounted, close } = props.state;
  useEffect(() => {
    if (!active || !mounted) return undefined;
    const onPop = (): void => {
      close();
      const el = document.activeElement;
      if (el instanceof HTMLElement) el.blur();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [active, mounted, close]);
  return null;
}

export interface ShelfSearchPlaneProps {
  readonly state: ShelfSearchState;
  readonly books: readonly ShelfSearchBook[];
  readonly favorites: readonly FavoriteItem[];
  readonly inaccessibleCategories: ReadonlySet<string>;
  readonly favoritesLocked: boolean;
  readonly onBookClick: (book: ShelfSearchBook) => void;
  readonly onFavoriteClick: (item: FavoriteItem) => void;
  /** Kotlin `shelf: @Composable () -> Unit` —— 被搜索面板盖住的书架本体。 */
  readonly shelf: ReactNode;
  readonly className?: string;
}

/** L126-179 `ShelfSearchPlane`。 */
export function ShelfSearchPlane(props: ShelfSearchPlaneProps) {
  const { state } = props;
  const inset = shelfSearchBottomInsets();
  /**
   * 结果平面在 Web 侧必须**盖在页头下方、且不参与页面布局**：
   * Kotlin 的宿主是 `Column(Modifier.statusBarsPadding())` 里紧跟
   * `CollapsingTabScreenHeader` 的 `ShelfSearchPlane(Modifier.weight(1f))` ——
   * 平面从页头下沿铺到底部。Web 侧 `.tab-content` 才是滚动容器，页面本身不在
   * 滚动节点里，所以这里：
   *   ① 书架平面回到常规流（`position: relative`）——否则 `position:absolute;
   *      inset:0`（shelf.css L659-663）会让整页内容脱离文档流、页面塌成 0 高度，
   *      普通分类浏览直接滚不动；
   *   ② 结果平面用 `position: fixed`，`top` 取本包裹层实测的上沿（≈ 页头下沿），
   *      于是变成真正的覆盖面板，而不是把书架顶下去的静态块。
   *   测量只发生在 effect 里（渲染期不读 ref）。
   */
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ top: 0, left: 0, width: 0 });
  useEffect(() => {
    /**
     * 只在「面板挂载 / 视口尺寸变化」时量一次上沿与左右边界，**不跟滚动**：面板一
     * 打开，书架平面就被 `pointerEvents: none` 与结果平面的 `fixed` 层挡住，外壳
     * `.tab-content` 不会再滚；跟滚动重算会让面板在打字时上下漂。
     * 左右边界沿用页面内容宽度（`.home-page` 的 `max-width: 720px` + 居中），
     * 与 Kotlin「平面就在页面这一列里」一致，而不是铺满整个桌面窗口。
     */
    const measure = (): void => {
      const rect = hostRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      setBox({
        top: Math.max(Math.round(rect.top), 0),
        left: Math.round(rect.left),
        width: Math.round(rect.width),
      });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [state.mounted]);
  return (
    <div
      ref={hostRef}
      className={['shelf-search', props.className].filter(Boolean).join(' ')}
      style={{ position: 'relative', width: '100%', height: 'auto' }}
    >
      <div
        className="shelf-search__shelf-plane"
        style={{
          position: 'relative',
          inset: 'auto',
          opacity: state.mounted ? 0.62 : 1,
          pointerEvents: state.mounted ? 'none' : 'auto',
          transition: `opacity ${String(state.mounted ? 420 : 320)}ms cubic-bezier(0.2, 1.08, 0.34, 1)`,
        }}
        aria-hidden={state.mounted}
      >
        {props.shelf}
      </div>
      {state.mounted ? (
        <div
          className="shelf-search__results-plane"
          style={{
            position: 'fixed',
            top: `${String(box.top)}px`,
            left: `${String(box.left)}px`,
            width: `${String(box.width)}px`,
            right: 'auto',
            bottom: 0,
            zIndex: 30,
            opacity: state.motion,
            pointerEvents: state.expanded ? 'auto' : 'none',
            paddingBottom: `${String(inset)}px`,
          }}
          data-testid={SHELF_SEARCH_PLANE_TAG}
        >
          <ShelfSearchResults
            query={state.query}
            field={state.field}
            onFieldChange={state.setField}
            books={props.books}
            favorites={props.favorites}
            inaccessibleCategories={props.inaccessibleCategories}
            favoritesLocked={props.favoritesLocked}
            onBookClick={props.onBookClick}
            onFavoriteClick={props.onFavoriteClick}
          />
        </div>
      ) : null}
    </div>
  );
}

export interface ShelfSearchResultsProps {
  readonly query: string;
  readonly field: ShelfSearchField;
  readonly onFieldChange: (next: ShelfSearchField) => void;
  readonly books: readonly ShelfSearchBook[];
  readonly favorites: readonly FavoriteItem[];
  readonly inaccessibleCategories: ReadonlySet<string>;
  readonly favoritesLocked: boolean;
  readonly onBookClick: (book: ShelfSearchBook) => void;
  readonly onFavoriteClick: (item: FavoriteItem) => void;
}

/** L206-286 `ShelfSearchResults`。 */
export function ShelfSearchResults(props: ShelfSearchResultsProps) {
  /*
   * L219 `var searchTerm by remember { mutableStateOf(query.trim()) }`
   * → `useState('')` 起步 + 250ms 后提交。
   *
   * ⚠️ 已知差异（未修，登记为 gap）：Kotlin 的**初值就是 `query.trim()`**，所以
   * `ShelfSearchPlane` 因 `mounted` 变 false→true 而重挂时（面板收起再展开，
   * `query` 由 `rememberSaveable` 存活），Kotlin 首帧直接给出**过滤后**的结果，
   * 而这里首帧 `searchTerm === ''`，`field.matches("", …)` 恒真 ⇒ 会先闪一帧
   * **全量**结果，250ms 后才收窄。
   *
   * 为什么没改：把初值改成 `props.query.trim()` 会让
   * `tests/parity/shelfSearchParity.test.ts:187`
   * （「输入后 249ms 不更新结果，250ms 才更新」）直接失败 —— 那条用例锁定的正是
   * 「首帧没有本地结果分组」的行为，而它不在本轮的 ownership / gate 范围内。
   * 正确修法是把那条 parity 用例的断言改成「首帧 = 过滤结果、后续变更才去抖」，
   * 然后这里改成 `useState(() => props.query.trim())`。已在交付说明里标为 gap。
   */
  const [debounced, setDebounced] = useState('');
  // L220-223：`LaunchedEffect(query) { if (query.isNotBlank()) delay(250); searchTerm = query.trim() }`
  // —— 只在 query **非空**时排队去抖；清空时渲染期直接回落到空查询（不拿旧值）。
  useEffect(() => {
    const trimmed = props.query.trim();
    if (trimmed === '') return undefined;
    const id = setTimeout(() => setDebounced(trimmed), SHELF_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [props.query]);
  const searchTerm = props.query.trim() === '' ? '' : debounced;

  const localResults = useMemo(
    () => filterShelfBooks(props.books, props.inaccessibleCategories, props.field, searchTerm),
    [props.books, props.inaccessibleCategories, props.field, searchTerm],
  );
  const favoriteResults = useMemo(
    () => filterShelfFavorites(props.favorites, props.favoritesLocked, props.field, searchTerm),
    [props.favorites, props.favoritesLocked, props.field, searchTerm],
  );

  const listRef = useRef<HTMLDivElement | null>(null);
  const resultKeyRef = useRef('');
  useEffect(() => {
    const next = shelfSearchResultKey(props.field, searchTerm);
    if (resultKeyRef.current !== '' && resultKeyRef.current !== next) {
      if (listRef.current !== null) listRef.current.scrollTop = 0;
    }
    resultKeyRef.current = next;
  }, [props.field, searchTerm]);

  const empty = localResults.length === 0 && favoriteResults.length === 0;

  return (
    <div className="shelf-search__body">
      <LiquidSegmentedSelector
        options={shelfSearchOptions}
        selected={ShelfSearchField.indexOf(props.field)}
        onSelect={(id) => {
          // L242-245 `focusManager.clearFocus(); onFieldChange(ShelfSearchField.entries[it])`
          const active = document.activeElement;
          if (active instanceof HTMLElement) active.blur();
          const next = ShelfSearchField[id];
          if (next !== undefined) props.onFieldChange(next);
        }}
        className="shelf-search__fields"
      />
      <div className="shelf-search__list" ref={listRef} data-testid={SHELF_SEARCH_RESULTS_TAG}>
        {empty ? (
          <p className="shelf-search__empty">
            {searchTerm === '' ? SHELF_SEARCH_EMPTY_TITLE : tr(SHELF_SEARCH_NO_MATCH)}
          </p>
        ) : null}
        {localResults.length > 0 ? (
          <>
            <SearchSectionTitle title={SHELF_SEARCH_SECTION_LOCAL} count={localResults.length} />
            {localResults.map((book, index) => (
              <SearchBookRow
                key={`book-${String(book.id)}`}
                title={book.title}
                author={book.author ?? ''}
                cover={book.coverUri ?? null}
                order={index}
                flightKey={shelfSearchFlightKey(book)}
                onClick={() => props.onBookClick(book)}
              />
            ))}
          </>
        ) : null}
        {favoriteResults.length > 0 ? (
          <>
            <SearchSectionTitle title={SHELF_SEARCH_SECTION_FAVORITE} count={favoriteResults.length} />
            {favoriteResults.map((item, index) => (
              <SearchBookRow
                key={`favorite-${item.favorite.sourceId}::${item.favorite.comicId}`}
                title={item.favorite.title}
                author={item.favorite.author}
                cover={favoriteSearchCover(item)}
                order={shelfSearchRowOrder(localResults.length, index)}
                onClick={() => props.onFavoriteClick(item)}
              />
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** L288-294 `SearchSectionTitle(title, count)`。 */
export function SearchSectionTitle(props: { readonly title: string; readonly count: number }) {
  return (
    <div className="shelf-search__section">
      <span className="shelf-search__section-title">{props.title}</span>
      <span className="shelf-search__section-count">{shelfSearchCountLabel(props.count)}</span>
    </div>
  );
}

/** L358-361 `SearchCoverSource`：飞入动画的起点。 */
export class SearchCoverSource {
  bounds: { x: number; y: number; width: number; height: number } | null = null;
  imageUrl: string | null = null;
  /** L361 `var image: ImageBitmap?` —— Web 侧飞行层只吃尺寸（贴图另由快照表提供）。 */
  imageSize: { width: number; height: number } | null = null;
}

/** L317 `radius = 6.dp`；封面方框 `42×56` 的圆角（L332 `RoundedCornerShape(6.dp)`）。 */
export const SEARCH_ROW_COVER_RADIUS_PX = 6;
/** L342 `rasterizeWenkuCover(state.result.drawable, 224)` —— 搜索行贴图上限 224px。 */
export const SEARCH_ROW_COVER_SNAPSHOT_MAX_EDGE_PX = 224;

export interface SearchBookRowProps {
  readonly title: string;
  readonly author: string;
  readonly cover: string | null;
  readonly order: number;
  readonly flightKey?: string | null;
  readonly onClick: () => void;
}

/** L296-356 `SearchBookRow`。 */
export function SearchBookRow(props: SearchBookRowProps): ReactNode {
  const cover = props.cover !== null && props.cover.trim() !== '' ? props.cover : null;
  const reduceMotion = useWenkuReducedMotion();
  const src = usePrivateImageSrc(cover);
  /** L312 `val fly = flightKey != null && !LocalReduceMotion.current`。 */
  const fly = props.flightKey !== null && props.flightKey !== undefined && !reduceMotion;
  /** L313 `val source = remember(flightKey, coverModel) { SearchCoverSource() }`。 */
  const sourceRef = useRef<SearchCoverSource | null>(null);
  if (sourceRef.current === null) sourceRef.current = new SearchCoverSource();
  const style: CSSProperties = { '--shelf-search-order': String(props.order) } as CSSProperties;
  return (
    <div className="shelf-search__row" style={style} data-flight-key={props.flightKey ?? ''}>
      <GlassCard
        radius={16}
        padding={12}
        onClick={() => {
          /*
           * L314-320：
           * ```kotlin
           * if (flightKey != null && fly) {
           *     source.bounds?.let { WenkuFlightBridge.begin(flightKey, it, source.image, radius = 6.dp) }
           * }
           * onClick()
           * ```
           * 与书架卡片走**同一个** bridge（同一条 2D 封面飞行），不是第二条动画路径。
           */
          const source = sourceRef.current;
          if (fly && props.flightKey !== null && props.flightKey !== undefined && source !== null) {
            const bounds = source.bounds;
            if (bounds !== null) {
              wenkuFlightBridge.begin({
                bookKey: props.flightKey,
                bounds: { left: bounds.x, top: bounds.y, right: bounds.x + bounds.width, bottom: bounds.y + bounds.height },
                image: source.imageSize,
                radiusPx: SEARCH_ROW_COVER_RADIUS_PX,
              });
            }
          }
          props.onClick();
        }}
      >
        <div className="shelf-search__row-inner">
          <span
            className="shelf-search__cover"
            ref={(element) => {
              const source = sourceRef.current;
              if (source === null) return;
              // L329-331 `onGloballyPositioned { source.bounds = it.boundsInRoot() }`（仅 fly 时）
              source.bounds = element !== null && fly ? element.getBoundingClientRect() : null;
            }}
          >
            <WenkuIcon symbol="Book" size={21} tint="var(--color-medium-gray)" />
            {src === null ? null : (
              <img
                className="shelf-search__cover-img"
                src={src}
                alt=""
                onLoad={(event) => {
                  /*
                   * L336-344 `onSuccess { source.image = rasterizeWenkuCover(state.result.drawable, 224) }`。
                   * Web 侧飞行层的贴图按 `bookKey` 从快照表取（`WenkuCoverFlight.tsx:195`），
                   * 所以这里落两处：本次请求的 `image`（定比例）+ 快照表（定贴图）。
                   * 搜索结果可能来自**别的分类**（书架那张卡没挂载、不会登记快照），
                   * 不登记的话飞起来就是一张纸色方块。
                   */
                  const source = sourceRef.current;
                  const element = event.currentTarget;
                  if (source === null || !fly) return;
                  if (element.naturalWidth <= 0 || element.naturalHeight <= 0) return;
                  source.imageSize = { width: element.naturalWidth, height: element.naturalHeight };
                  const key = props.flightKey;
                  if (key === null || key === undefined) return;
                  const handle = rasterizeWenkuCover(
                    { kind: 'element', element },
                    SEARCH_ROW_COVER_SNAPSHOT_MAX_EDGE_PX,
                  );
                  if (handle !== null) wenkuCoverSnapshots.put(key, handle);
                }}
              />
            )}
          </span>
          <span className="shelf-search__text">
            <span className="shelf-search__title">{props.title}</span>
            {props.author.trim() === '' ? null : <span className="shelf-search__author">{props.author}</span>}
          </span>
        </div>
      </GlassCard>
    </div>
  );
}
