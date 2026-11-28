// @vitest-environment jsdom
/**
 * shelfSearchPanelParity.test.ts —— `ui/shelf/ShelfSearch.kt`（361 行）的 10 条 named 声明。
 *
 * Declarations → iOS
 * ──────────────────
 *   L78  `class ShelfSearchState(expansion, text, searchField, motion)` → `ShelfSearchState`（`ShelfSearch.tsx:76`）
 *   L104 `rememberShelfSearchState()`        → `rememberShelfSearchState`（别名 `useShelfSearchState`）
 *   L114 `ShelfSearchBackHandler(state, active)` → 同名组件（Web 用 `popstate`）
 *   L126 `ShelfSearchPlane(...)`             → 同名组件
 *   L182 `shelfSearchBottomInsets()`         → 同名函数（视觉视口高度差）
 *   L204 `shelfSearchOptions`                → 同名常量（三个字段 → `LiquidSegmentOption`）
 *   L207 `ShelfSearchResults(...)`           → 同名组件（250ms 去抖 + 两次过滤）
 *   L289 `SearchSectionTitle(title, count)`  → 同名组件（`N 项`）
 *   L297 `SearchBookRow(title, author, cover, order, flightKey, onClick)` → 同名组件
 *   L358 `class SearchCoverSource { bounds; image }` → 同名 class
 *
 * 断言口径（每条都先读 Kotlin 原文）：
 *   · `mounted = expanded || motion > 0`、`covered = expanded && motion >= 1`（**>= 1**，不是 > 1）；
 *   · `open()` 先置 `requestKeyboard = true` 再 `expanded = true`，`close()` 两者都 false；
 *   · 去抖只在 `query.isNotBlank()` 时排 250ms，空查询**立刻**用 `""`（不是拿旧值）；
 *   · 空态文案分两支：`searchTerm.isEmpty()` → 无 `tr()` 的原文，否则走 `tr()`；
 *   · 收藏结果为空时 `favoritesLocked` 一票否决（`if (favoritesLocked) emptyList()`）；
 *   · 收藏行的 `order` 顺延本地结果条数（`index + localResults.size`）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  SHELF_SEARCH_DEBOUNCE_MS,
  SHELF_SEARCH_EMPTY_TITLE,
  SHELF_SEARCH_FIELD_TITLES,
  SHELF_SEARCH_NO_MATCH,
  SHELF_SEARCH_PLANE_TAG,
  SHELF_SEARCH_RESULTS_TAG,
  SHELF_SEARCH_SECTION_FAVORITE,
  SHELF_SEARCH_SECTION_LOCAL,
  ShelfSearchField,
  closeShelfSearch,
  favoriteSearchCover,
  filterShelfBooks,
  filterShelfFavorites,
  openShelfSearch,
  shelfSearchCountLabel,
  shelfSearchCovered,
  shelfSearchFlightKey,
  shelfSearchMounted,
  shelfSearchResultKey,
  shelfSearchRowOrder,
  type ShelfSearchBook,
} from '@core/wenku/shelfSearch';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/shelf/ShelfSearch.kt'),
  'utf8',
);
const TSX = readFileSync('src/ui/components/shelf/ShelfSearch.tsx', 'utf8');

describe('ShelfSearch.kt L78-101：ShelfSearchState 的派生量与开关', () => {
  it('Kotlin 逐字：mounted / covered 都是 derivedStateOf', () => {
    expect(KT).toContain('internal val mounted by derivedStateOf { expanded || motion.value > 0f }');
    expect(KT).toContain('internal val covered by derivedStateOf { expanded && motion.value >= 1f }');
  });

  it('mounted = expanded || motion > 0（motion 恰好 0 且未展开 → false）', () => {
    expect(shelfSearchMounted(false, 0)).toBe(false);
    expect(shelfSearchMounted(false, 0.001)).toBe(true);
    expect(shelfSearchMounted(true, 0)).toBe(true);
  });

  it('covered 的阈值是 >= 1，跨过 1 才算完全覆盖', () => {
    expect(shelfSearchCovered(true, 0.999)).toBe(false);
    expect(shelfSearchCovered(true, 1)).toBe(true);
    expect(shelfSearchCovered(false, 1)).toBe(false);
  });

  it('open() / close() 的赋值顺序与 Kotlin 一致', () => {
    expect(KT).toContain('    internal fun open() {');
    expect(KT).toContain('        requestKeyboard = true');
    expect(KT).toContain('    internal fun close() {');
    expect(openShelfSearch()).toEqual({ expanded: true, requestKeyboard: true });
    expect(closeShelfSearch()).toEqual({ expanded: false, requestKeyboard: false });
  });

  it('iOS 的 ShelfSearchState 十个成员（六值 + 四个 setter + open/close）齐备', () => {
    expect(TSX).toContain('export interface ShelfSearchState {');
    for (const member of [
      'readonly expanded: boolean;',
      'readonly query: string;',
      'readonly field: ShelfSearchField;',
      'readonly motion: number;',
      'readonly mounted: boolean;',
      'readonly covered: boolean;',
      'readonly requestKeyboard: boolean;',
      'readonly open: () => void;',
      'readonly close: () => void;',
      'readonly setQuery: (next: string) => void;',
      'readonly setField: (next: ShelfSearchField) => void;',
    ]) {
      expect(TSX).toContain(member);
    }
    // Kotlin 的默认值：expanded=false、query=""、field=ShelfSearchField.Any
    expect(TSX).toContain("const [expanded, setExpanded] = useState(false);");
    expect(TSX).toContain("const [query, setQueryState] = useState('');");
    expect(TSX).toContain("const [field, setFieldState] = useState<ShelfSearchField>('Any');");
  });
});

describe('ShelfSearch.kt L104-110 / L114-122：remember 与返回键', () => {
  it('remember 的三个 rememberSaveable 默认值', () => {
    expect(KT).toContain('val expanded = rememberSaveable { mutableStateOf(false) }');
    expect(KT).toContain('val query = rememberSaveable { mutableStateOf("") }');
    expect(KT).toContain('val field = rememberSaveable { mutableStateOf(ShelfSearchField.Any) }');
    expect(KT).toContain('val motion = rememberWenkuSearchMotion(expanded.value)');
  });

  it('BackHandler 只有在 active && mounted 时启用', () => {
    expect(KT).toContain('BackHandler(enabled = active && state.mounted) {');
    expect(KT).toContain('        state.close()');
    expect(KT).toContain('        focus.clearFocus()');
    expect(KT).toContain('        keyboard?.hide()');
    // iOS 侧同一条件
    expect(TSX).toContain('if (!active || !mounted) return undefined;');
    expect(TSX).toContain('window.addEventListener(\'popstate\', onPop);');
  });
});

describe('ShelfSearch.kt L126-192：ShelfSearchPlane 与底部内边距', () => {
  it('Kotlin：mounted 时书架平面被清语义 + 阻断指针', () => {
    expect(KT).toContain('val mounted = state.mounted');
    expect(KT).toContain('.clearAndSetSemantics { }');
    expect(KT).toContain('.wenkuBlockPointer()');
    expect(KT).toContain('.wenkuPlaneLayer({ state.motion.value }, incoming = true)');
    // 只有 expanded 才放行指针
    expect(KT).toContain('.then(if (state.expanded) Modifier else Modifier');
  });

  it('底部内边距取 ime 与 navigationBars 的较大者，并封顶到容器高度', () => {
    expect(KT).toContain('val bottom = maxOf(ime.getBottom(this), navigation.getBottom(this)).coerceAtMost(constraints.maxHeight)');
    expect(KT).toContain('layout(content.width, content.height + bottom) { content.placeRelative(0, 0) }');
    // iOS：视觉视口差（layout - visual），负值夹到 0
    expect(TSX).toContain('const visual = viewport.height + viewport.offsetTop;');
    expect(TSX).toContain('return Math.max(Math.round(layout - visual), 0);');
  });

  it('测试 tag 逐字（Kotlin testTag 与 iOS data-testid 同值）', () => {
    expect(KT).toContain('testTag("shelf_search_plane")');
    expect(KT).toContain('testTag("shelf_search_results")');
    expect(SHELF_SEARCH_PLANE_TAG).toBe('shelf_search_plane');
    expect(SHELF_SEARCH_RESULTS_TAG).toBe('shelf_search_results');
    expect(TSX).toContain('data-testid={SHELF_SEARCH_PLANE_TAG}');
    expect(TSX).toContain('data-testid={SHELF_SEARCH_RESULTS_TAG}');
  });
});

describe('ShelfSearch.kt L194-204：ShelfSearchField 与 shelfSearchOptions', () => {
  it('Kotlin 三项与 rawTitle 逐字', () => {
    expect(KT).toContain('internal enum class ShelfSearchField(private val rawTitle: String) {');
    expect(KT).toContain('    Any("全部"), Title("书名"), Author("作者");');
    expect(KT).toContain('    fun matches(query: String, title: String, author: String): Boolean =');
    expect(KT).toContain('        (this != Author && title.contains(query, ignoreCase = true)) ||');
    expect(KT).toContain('            (this != Title && author.contains(query, ignoreCase = true))');

    expect([...ShelfSearchField]).toEqual(['Any', 'Title', 'Author']);
    expect(SHELF_SEARCH_FIELD_TITLES).toEqual({ Any: '全部', Title: '书名', Author: '作者' });
  });

  it('matches 的分支：Any 两项都查、Title 只查书名、Author 只查作者（忽略大小写）', () => {
    // Title 不看作者：作者命中也不算
    expect(filterShelfBooks([{ id: 1, title: '甲', author: '乙' }], new Set(), 'Title', '乙')).toEqual([]);
    expect(filterShelfBooks([{ id: 1, title: '甲', author: '乙' }], new Set(), 'Title', '甲')).toHaveLength(1);
    // Author 不看书名
    expect(filterShelfBooks([{ id: 1, title: '甲', author: '乙' }], new Set(), 'Author', '甲')).toEqual([]);
    // Any 两项都查
    expect(filterShelfBooks([{ id: 1, title: '甲', author: '乙' }], new Set(), 'Any', '乙')).toHaveLength(1);
    // ignoreCase
    expect(filterShelfBooks([{ id: 1, title: 'Alpha', author: '' }], new Set(), 'Title', 'aLPHa')).toHaveLength(1);
  });

  it('shelfSearchOptions = ShelfSearchField.entries.map { LiquidSegmentOption(ordinal, title) }', () => {
    expect(KT).toContain('private val shelfSearchOptions = ShelfSearchField.entries.map { LiquidSegmentOption(it.ordinal, it.title) }');
    // iOS 侧同一个 map：id = 序号、label = 原始 title
    expect(TSX).toContain('ShelfSearchField.map((field, index) => ({');
    expect(TSX).toContain('id: index,');
    expect(TSX).toContain('label: SHELF_SEARCH_FIELD_TITLES[field],');
  });

  it('分类不可访问的书被直接排除（先看分类再看匹配）', () => {
    expect(KT).toContain('books.filter { it.category !in inaccessibleCategories && field.matches(searchTerm, it.title, it.author) }');
    const books: ShelfSearchBook[] = [
      { id: 1, title: '甲', author: 'a', category: '锁' },
      { id: 2, title: '甲', author: 'a', category: '' },
    ];
    expect(filterShelfBooks(books, new Set(['锁']), 'Any', '甲').map((b) => b.id)).toEqual([2]);
    // 未登记的分类不拦
    expect(filterShelfBooks(books, new Set(['别的']), 'Any', '甲').map((b) => b.id)).toEqual([1, 2]);
  });
});

describe('ShelfSearch.kt L206-286：ShelfSearchResults 的去抖与两次过滤', () => {
  it('去抖 250ms，且只在 query.isNotBlank() 时排队', () => {
    expect(KT).toContain('LaunchedEffect(query) {');
    expect(KT).toContain('if (query.isNotBlank()) delay(250)');
    expect(KT).toContain('searchTerm = query.trim()');
    expect(SHELF_SEARCH_DEBOUNCE_MS).toBe(250);
    // iOS：空查询直接返回 undefined（不排 timer），非空才 250ms
    expect(TSX).toContain('const id = setTimeout(() => setDebounced(trimmed), SHELF_SEARCH_DEBOUNCE_MS);');
    expect(TSX).toContain("if (trimmed === '') return undefined;");
    expect(TSX).toContain("const searchTerm = props.query.trim() === '' ? '' : debounced;");
  });

  it('favoritesLocked 一票否决收藏结果', () => {
    expect(KT).toContain('if (favoritesLocked) emptyList()');
    expect(KT).toContain('else favorites.filter { field.matches(searchTerm, it.favorite.title, it.favorite.author) }');
    expect(filterShelfFavorites([], true, 'Any', '甲')).toEqual([]);
  });

  it('结果键变化时列表回顶：`${field.ordinal}:${searchTerm}`', () => {
    expect(KT).toContain('val next = "${field.ordinal}:${searchTerm}"');
    expect(KT).toContain('if (resultKey.isNotEmpty() && resultKey != next) list.scrollToItem(0)');
    expect(shelfSearchResultKey('Any', '')).toBe('0:');
    expect(shelfSearchResultKey('Title', '甲')).toBe('1:甲');
    expect(shelfSearchResultKey('Author', '乙')).toBe('2:乙');
  });

  it('空态文案两支：searchTerm 为空用原文，否则走 tr()', () => {
    expect(KT).toContain('if (searchTerm.isEmpty()) "暂无可搜索的书籍" else tr("没有找到匹配的书籍")');
    expect(SHELF_SEARCH_EMPTY_TITLE).toBe('暂无可搜索的书籍');
    expect(SHELF_SEARCH_NO_MATCH).toBe('没有找到匹配的书籍');
    expect(TSX).toContain("{searchTerm === '' ? SHELF_SEARCH_EMPTY_TITLE : tr(SHELF_SEARCH_NO_MATCH)}");
  });

  it('两个分组标题与各项计数', () => {
    expect(KT).toContain('item(key = "local_title") { SearchSectionTitle("我的书架", localResults.size) }');
    expect(KT).toContain('item(key = "favorite_title") { SearchSectionTitle("我喜欢的", favoriteResults.size) }');
    expect(SHELF_SEARCH_SECTION_LOCAL).toBe('我的书架');
    expect(SHELF_SEARCH_SECTION_FAVORITE).toBe('我喜欢的');
    expect(TSX).toContain('title={SHELF_SEARCH_SECTION_LOCAL}');
    expect(TSX).toContain('title={SHELF_SEARCH_SECTION_FAVORITE}');
  });

  it('列表项 key 前缀：`book-` 与 `favorite-`', () => {
    expect(KT).toContain('itemsIndexed(localResults, key = { _, book -> "book-${book.id}" })');
    expect(KT).toContain('itemsIndexed(favoriteResults, key = { _, item -> "favorite-${item.key}" })');
    expect(TSX).toContain('key={`book-${String(book.id)}`}');
    expect(TSX).toContain('key={`favorite-${item.favorite.sourceId}::${item.favorite.comicId}`}');
  });
});

describe('ShelfSearch.kt L288-294 / L297-356：标题行与结果行', () => {
  it('SearchSectionTitle 的 `N 项` 后缀（中文 + 空格）', () => {
    expect(KT).toContain('Text("${count} 项", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)');
    expect(shelfSearchCountLabel(0)).toBe('0 项');
    expect(shelfSearchCountLabel(12)).toBe('12 项');
    expect(TSX).toContain('{shelfSearchCountLabel(props.count)}');
  });

  it('SearchBookRow 的封面尺寸 42×56、圆角 6dp、正文两行 / 作者一行', () => {
    expect(KT).toContain('Modifier.size(width = 42.dp, height = 56.dp)');
    expect(KT).toContain('.clip(RoundedCornerShape(6.dp)).background(MaterialTheme.colorScheme.surfaceVariant)');
    expect(KT).toContain('Text(title, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)');
    expect(KT).toContain('if (author.isNotBlank()) {');
    expect(KT).toContain('Text(author, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)');
  });

  it('空封面 / 空白作者不渲染（isNullOrBlank 与 isNotBlank 的对偶）', () => {
    expect(KT).toContain('cover.isNullOrBlank() -> null');
    expect(KT).toContain('val fly = flightKey != null && !LocalReduceMotion.current');
    // iOS 侧同一判定（trim 后为空的封面当没有）
    expect(TSX).toContain("const cover = props.cover !== null && props.cover.trim() !== '' ? props.cover : null;");
    expect(TSX).toContain("{props.author.trim() === '' ? null :");
  });

  it('flightKey 只对非漫画书给（`takeUnless { book.isComic }`）', () => {
    expect(KT).toContain('flightKey = book.id.toString().takeUnless { book.isComic }');
    expect(shelfSearchFlightKey({ id: 7, title: '甲' })).toBe('7');
    expect(shelfSearchFlightKey({ id: 7, title: '甲', isComic: true })).toBeNull();
  });

  it('收藏行 order 顺延本地结果条数', () => {
    expect(KT).toContain('index + localResults.size');
    expect(shelfSearchRowOrder(0, 0)).toBe(0);
    expect(shelfSearchRowOrder(3, 0)).toBe(3);
    expect(shelfSearchRowOrder(3, 2)).toBe(5);
  });

  it('收藏封面取 localThumbPath ?: coverUrl', () => {
    expect(KT).toContain('favorite.localThumbPath ?: favorite.coverUrl');
    // 空壳只验对偶语义：两者都缺 → null
    expect(favoriteSearchCover({ favorite: {} } as never)).toBeNull();
  });
});

describe('ShelfSearch.kt L358-361：SearchCoverSource 的两个可变字段', () => {
  it('Kotlin 逐字：bounds: Rect? / image: ImageBitmap?', () => {
    expect(KT).toContain('private class SearchCoverSource {');
    expect(KT).toContain('    var bounds: Rect? = null');
    expect(KT).toContain('    var image: ImageBitmap? = null');
  });

  it('iOS 侧同名 class，初值都为 null', () => {
    expect(TSX).toContain('export class SearchCoverSource {');
    expect(TSX).toContain('bounds: { x: number; y: number; width: number; height: number } | null = null;');
    expect(TSX).toContain('imageUrl: string | null = null;');
  });
});
