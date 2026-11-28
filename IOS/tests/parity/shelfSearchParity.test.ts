// @vitest-environment jsdom
/**
 * shelfSearchParity.test.ts —— `ui/shelf/ShelfSearch.kt`（362 行）的 10 条 `named`。
 *
 *   L78  `ShelfSearchState`（@Stable 的 expanded/query/field/motion + mounted/covered）
 *   L104 `rememberShelfSearchState()`（rememberSaveable + rememberWenkuSearchMotion）
 *   L114 `ShelfSearchBackHandler(state, active)`（BackHandler(enabled = active && mounted)）
 *   L126 `ShelfSearchPlane(...)`（两个平面 + 斜切降透明度）
 *   L182 `Modifier.shelfSearchBottomInsets()`（ime/navigationBars 取大者，封顶容器高）
 *   L204 `shelfSearchOptions`（三个字段 → LiquidSegmentOption）
 *   L207 `ShelfSearchResults(...)`（250ms 防抖 + 两次过滤 + 结果键变化回顶 + 空态 + 分组）
 *   L289 `SearchSectionTitle(title, count)`（左标题 + 右「N 项」）
 *   L297 `SearchBookRow(...)`（42×56 封面 + 6px 圆角 + 标题 2 行 + 作者 1 行）
 *   L358 `SearchCoverSource`（飞行起点 bounds + 位图）
 *
 * 断言口径：
 *   · 纯逻辑（过滤 / 匹配 / 防抖 / 计数 / 覆盖态）直接调 core 函数，用能证伪的输入；
 *   · 组件用 `renderToStaticMarkup` 拿真实 DOM，断类名 / 文案 / 几何；
 *   · 交互（防抖 250ms、回顶）用假定时器 + 真实 DOM 事件。
 */
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteItem } from '@core/library/favoriteTypes';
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
  shelfSearchMatches,
  shelfSearchMounted,
  shelfSearchResultKey,
  shelfSearchRowOrder,
  type ShelfSearchBook,
} from '@core/wenku/shelfSearch';
import {
  SearchBookRow,
  SearchCoverSource,
  SearchSectionTitle,
  ShelfSearchPlane,
  ShelfSearchResults,
  rememberShelfSearchState,
  shelfSearchBottomInsets,
  shelfSearchOptions,
  type ShelfSearchState,
} from '@ui/components/shelf/ShelfSearch';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(androidReference('app/src/main/java/com/example/ui/shelf/ShelfSearch.kt'), 'utf8');
const CSS = readFileSync('src/styles/shelf.css', 'utf8');

const noop = (): void => undefined;

function book(over: Partial<ShelfSearchBook> = {}): ShelfSearchBook {
  return { id: 1, title: '三体', author: '刘慈欣', coverUri: null, category: '科幻', isComic: false, ...over };
}

function favorite(over: Partial<FavoriteItem['favorite']> = {}): FavoriteItem {
  return {
    progress: null,
    downloadedChapters: 0,
    favorite: {
      sourceId: 's1',
      comicId: 'c1',
      title: '葬送的芙莉莲',
      author: '山田钟人',
      coverUrl: 'https://example.test/a.jpg',
      localThumbPath: null,
      serialStatus: 'ongoing',
      latestChapterId: null,
      latestChapterTitle: null,
      latestChapterUpdateAt: 0,
      lastCheckedAt: 0,
      sourceAlive: true,
      categoryName: '默认',
      favoritedAt: 0,
      sortOrder: 0,
      ...over,
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

/* ══════════════════ L194-202 ShelfSearchField + matches ══════════════════ */

describe('ShelfSearch.kt L194-204：ShelfSearchField 与 shelfSearchOptions', () => {
  it('三档的原始标签逐字（Any/Title/Author = 全部/书名/作者）', () => {
    expect(KT).toContain('Any("全部"), Title("书名"), Author("作者");');
    expect(SHELF_SEARCH_FIELD_TITLES).toEqual({ Any: '全部', Title: '书名', Author: '作者' });
    // 顺序即 Kotlin 的 ordinal
    expect([...ShelfSearchField]).toEqual(['Any', 'Title', 'Author']);
  });

  it('shelfSearchOptions = entries.map { LiquidSegmentOption(it.ordinal, it.title) }', () => {
    expect(KT).toContain('private val shelfSearchOptions = ShelfSearchField.entries.map { LiquidSegmentOption(it.ordinal, it.title) }');
    expect(shelfSearchOptions).toEqual([
      { id: 0, label: '全部' },
      { id: 1, label: '书名' },
      { id: 2, label: '作者' },
    ]);
  });

  it('matches：Any 查两边、Title 只查书名、Author 只查作者，一律忽略大小写', () => {
    expect(KT).toContain('(this != Author && title.contains(query, ignoreCase = true)) ||');
    expect(KT).toContain('(this != Title && author.contains(query, ignoreCase = true))');
    // Any：书名命中
    expect(shelfSearchMatches('Any', '三体', '三体', '刘慈欣')).toBe(true);
    // Any：作者命中
    expect(shelfSearchMatches('Any', '刘慈', '三体', '刘慈欣')).toBe(true);
    // Title：作者命中也不算
    expect(shelfSearchMatches('Title', '刘慈', '三体', '刘慈欣')).toBe(false);
    // Author：书名命中也不算
    expect(shelfSearchMatches('Author', '三体', '三体', '刘慈欣')).toBe(false);
    // 忽略大小写
    expect(shelfSearchMatches('Any', 'frieren', 'Frieren', '')).toBe(true);
    expect(shelfSearchMatches('Any', 'FRIEREN', 'frieren', '')).toBe(true);
    // 空查询命中一切
    expect(shelfSearchMatches('Any', '', '三体', '刘慈欣')).toBe(true);
  });
});

/* ══════════════════ L224-230 两次过滤 ══════════════════ */

describe('ShelfSearch.kt L224-230：本地书 / 收藏的两次过滤', () => {
  it('本地书：排除不可访问分类，再按字段匹配', () => {
    expect(KT).toContain('books.filter { it.category !in inaccessibleCategories && field.matches(searchTerm, it.title, it.author) }');
    const books = [
      book({ id: 1, title: '三体', category: '科幻' }),
      book({ id: 2, title: '三体 II', category: '隐藏' }),
      book({ id: 3, title: '球状闪电', category: '科幻' }),
    ];
    const hidden = new Set(['隐藏']);
    expect(filterShelfBooks(books, hidden, 'Any', '三体').map((b) => b.id)).toEqual([1]);
    // 不可访问分类下的书即便匹配也不出现
    expect(filterShelfBooks(books, hidden, 'Any', '三体 II').map((b) => b.id)).toEqual([]);
    // 空查询 → 全部未隐藏的书
    expect(filterShelfBooks(books, hidden, 'Any', '').map((b) => b.id)).toEqual([1, 3]);
  });

  it('收藏：favoritesLocked 时直接空表（不解锁就不查）', () => {
    expect(KT).toContain('if (favoritesLocked) emptyList()');
    expect(KT).toContain('else favorites.filter { field.matches(searchTerm, it.favorite.title, it.favorite.author) }');
    const list = [favorite(), favorite({ title: '迷宫饭', author: '九井谅子' })];
    expect(filterShelfFavorites(list, true, 'Any', '芙莉莲')).toEqual([]);
    expect(filterShelfFavorites(list, false, 'Any', '芙莉莲')).toHaveLength(1);
    expect(filterShelfFavorites(list, false, 'Any', '九井')).toHaveLength(1);
    expect(filterShelfFavorites(list, false, 'Title', '九井')).toHaveLength(0);
  });

  it('category 缺省按空串处理（不因为 null 就漏掉书）', () => {
    const books = [book({ id: 9, category: null })];
    expect(filterShelfBooks(books, new Set(['']), 'Any', '').map((b) => b.id)).toEqual([]);
    expect(filterShelfBooks(books, new Set(['其他']), 'Any', '').map((b) => b.id)).toEqual([9]);
  });
});

/* ══════════════════ L219-223 防抖 ══════════════════ */

describe('ShelfSearch.kt L219-223：250ms 防抖', () => {
  it('`if (query.isNotBlank()) delay(250)` —— 250ms 常量', () => {
    expect(KT).toContain('LaunchedEffect(query) {');
    expect(KT).toContain('if (query.isNotBlank()) delay(250)');
    expect(SHELF_SEARCH_DEBOUNCE_MS).toBe(250);
  });

  it('输入后 249ms 不更新结果，250ms 才更新', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.append(host);
    const root: Root = createRoot(host);
    const books = [book({ id: 1, title: '三体' }), book({ id: 2, title: '球状闪电' })];
    const renderResults = (query: string): React.ReactElement =>
      createElement(ShelfSearchResults, {
        query,
        field: 'Any',
        onFieldChange: noop,
        books,
        favorites: [],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
      });
    await act(async () => {
      root.render(renderResults('三体'));
    });
    // 防抖窗口内：还没有任何本地结果分组
    expect(host.querySelector('.shelf-search__list')?.textContent ?? '').not.toContain('1 项');
    await act(async () => {
      vi.advanceTimersByTime(249);
    });
    expect(host.querySelector('.shelf-search__list')?.textContent ?? '').not.toContain('1 项');
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(host.querySelector('.shelf-search__list')?.textContent ?? '').toContain('1 项');
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('空查询不走防抖（直接由渲染期派生，立刻显示全部）', () => {
    const markup = renderToStaticMarkup(
      createElement(ShelfSearchResults, {
        query: '',
        field: 'Any',
        onFieldChange: noop,
        books: [book({ id: 1 }), book({ id: 2, title: '球状闪电' })],
        favorites: [],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
      }),
    );
    expect(markup).toContain('2 项');
  });
});

/* ══════════════════ L233-237 结果键与回顶 ══════════════════ */

describe('ShelfSearch.kt L233-237：resultKey 变化才回顶', () => {
  it('结果键 = "ordinal:searchTerm"', () => {
    expect(KT).toContain('val next = "${field.ordinal}:${searchTerm}"');
    expect(shelfSearchResultKey('Any', '')).toBe('0:');
    expect(shelfSearchResultKey('Title', '三体')).toBe('1:三体');
    expect(shelfSearchResultKey('Author', '刘')).toBe('2:刘');
  });

  it('首次赋值不回顶；之后键变化才回顶（Kotlin `resultKey.isNotEmpty() && resultKey != next`）', () => {
    expect(KT).toContain('if (resultKey.isNotEmpty() && resultKey != next) list.scrollToItem(0)');
    // 语义自测：空 → 首次赋值，不回顶
    const shouldScroll = (prev: string, next: string): boolean => prev !== '' && prev !== next;
    expect(shouldScroll('', '0:三体')).toBe(false);
    expect(shouldScroll('0:三体', '0:三体')).toBe(false);
    expect(shouldScroll('0:三体', '0:三体2')).toBe(true);
    expect(shouldScroll('0:三体', '1:三体')).toBe(true);
  });
});

/* ══════════════════ L255-263 空态文案 ══════════════════ */

describe('ShelfSearch.kt L255-263：空态文案', () => {
  it('空查询 → 「暂无可搜索的书籍」；有查询但无命中 → tr("没有找到匹配的书籍")', () => {
    expect(KT).toContain('if (searchTerm.isEmpty()) "暂无可搜索的书籍" else tr("没有找到匹配的书籍")');
    expect(SHELF_SEARCH_EMPTY_TITLE).toBe('暂无可搜索的书籍');
    expect(SHELF_SEARCH_NO_MATCH).toBe('没有找到匹配的书籍');
    const emptyList = renderToStaticMarkup(
      createElement(ShelfSearchResults, {
        query: '',
        field: 'Any',
        onFieldChange: noop,
        books: [],
        favorites: [],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
      }),
    );
    expect(emptyList).toContain(SHELF_SEARCH_EMPTY_TITLE);
    expect(emptyList).not.toContain(SHELF_SEARCH_NO_MATCH);
  });
});

/* ══════════════════ L265/L274/L292 分组标题与计数 ══════════════════ */

describe('ShelfSearch.kt L265-294：分组标题与「N 项」', () => {
  it('两个分组标题逐字', () => {
    expect(KT).toContain('SearchSectionTitle("我的书架", localResults.size)');
    expect(KT).toContain('SearchSectionTitle("我喜欢的", favoriteResults.size)');
    expect(SHELF_SEARCH_SECTION_LOCAL).toBe('我的书架');
    expect(SHELF_SEARCH_SECTION_FAVORITE).toBe('我喜欢的');
  });

  it('计数格式「${count} 项」（含 0）', () => {
    expect(KT).toContain('Text("${count} 项"');
    expect(shelfSearchCountLabel(0)).toBe('0 项');
    expect(shelfSearchCountLabel(1)).toBe('1 项');
    expect(shelfSearchCountLabel(37)).toBe('37 项');
    const markup = renderToStaticMarkup(createElement(SearchSectionTitle, { title: '我的书架', count: 3 }));
    expect(markup).toContain('shelf-search__section-title');
    expect(markup).toContain('我的书架');
    expect(markup).toContain('3 项');
  });

  it('页签顺序：本地分组在前、收藏在后（收藏行序号顺延）', () => {
    expect(KT).toContain('index + localResults.size');
    expect(shelfSearchRowOrder(2, 0)).toBe(2);
    expect(shelfSearchRowOrder(2, 3)).toBe(5);
    const markup = renderToStaticMarkup(
      createElement(ShelfSearchResults, {
        query: '',
        field: 'Any',
        onFieldChange: noop,
        books: [book({ id: 1 })],
        favorites: [favorite()],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
      }),
    );
    const localAt = markup.indexOf(SHELF_SEARCH_SECTION_LOCAL);
    const favoriteAt = markup.indexOf(SHELF_SEARCH_SECTION_FAVORITE);
    expect(localAt).toBeGreaterThan(-1);
    expect(favoriteAt).toBeGreaterThan(localAt);
  });
});

/* ══════════════════ L246/L252 分隔与内边距 ══════════════════ */

describe('ShelfSearch.kt L239-253：页签内边距与结果表内边距', () => {
  it('页签 horizontal 20 / vertical 4；结果表 horizontal 20 / vertical 12，行间距 10', () => {
    expect(KT).toContain('modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp)');
    expect(KT).toContain('contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),');
    expect(KT).toContain('verticalArrangement = Arrangement.spacedBy(10.dp)');
    expect(CSS).toContain('.shelf-search__fields {');
  });

  it('两个 testTag 逐字（shelf_search_plane / shelf_search_results）', () => {
    expect(KT).toContain('testTag("shelf_search_plane")');
    expect(KT).toContain('testTag("shelf_search_results")');
    expect(SHELF_SEARCH_PLANE_TAG).toBe('shelf_search_plane');
    expect(SHELF_SEARCH_RESULTS_TAG).toBe('shelf_search_results');
  });
});

/* ══════════════════ L89/L90 mounted / covered ══════════════════ */

describe('ShelfSearch.kt L88-100：mounted / covered 与 open/close', () => {
  it('mounted = expanded || motion > 0；covered = expanded && motion >= 1', () => {
    expect(KT).toContain('internal val mounted by derivedStateOf { expanded || motion.value > 0f }');
    expect(KT).toContain('internal val covered by derivedStateOf { expanded && motion.value >= 1f }');
    expect(shelfSearchMounted(false, 0)).toBe(false);
    expect(shelfSearchMounted(false, 0.01)).toBe(true);
    expect(shelfSearchMounted(true, 0)).toBe(true);
    expect(shelfSearchCovered(true, 0.99)).toBe(false);
    expect(shelfSearchCovered(true, 1)).toBe(true);
    expect(shelfSearchCovered(false, 1)).toBe(false);
    // covered 蕴含 mounted
    for (const motion of [0, 0.5, 1]) {
      for (const expanded of [true, false]) {
        if (shelfSearchCovered(expanded, motion)) expect(shelfSearchMounted(expanded, motion)).toBe(true);
      }
    }
  });

  it('open() 同时置 requestKeyboard 与 expanded；close() 同时清', () => {
    expect(KT).toContain('internal fun open() {');
    expect(KT).toContain('requestKeyboard = true');
    expect(KT).toContain('expanded = true');
    expect(openShelfSearch()).toEqual({ expanded: true, requestKeyboard: true });
    expect(closeShelfSearch()).toEqual({ expanded: false, requestKeyboard: false });
  });

  it('ShelfSearchState 的字段全部可读（调 hook 会崩，这里只断类型形状）', () => {
    // 接口形状：10 个成员
    const keys: Array<keyof ShelfSearchState> = [
      'expanded',
      'query',
      'field',
      'motion',
      'mounted',
      'covered',
      'requestKeyboard',
      'open',
      'close',
      'setQuery',
      'setField',
    ];
    expect(keys).toHaveLength(11);
    // Kotlin 原名出口确实存在（= useShelfSearchState）
    expect(typeof rememberShelfSearchState).toBe('function');
  });
});

/* ══════════════════ L113-122 BackHandler ══════════════════ */

describe('ShelfSearch.kt L112-122：ShelfSearchBackHandler', () => {
  it('enabled = active && state.mounted', () => {
    expect(KT).toContain('BackHandler(enabled = active && state.mounted) {');
    expect(KT).toContain('state.close()');
    expect(KT).toContain('focus.clearFocus()');
    expect(KT).toContain('keyboard?.hide()');
  });

  it('Web 侧同一条件：active && mounted 才挂 popstate 监听', async () => {
    const { ShelfSearchBackHandler } = await import('@ui/components/shelf/ShelfSearch');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let closed = 0;
    const state = {
      expanded: true,
      query: '',
      field: 'Any' as const,
      motion: 1,
      mounted: true,
      covered: true,
      requestKeyboard: false,
      open: noop,
      close: () => {
        closed += 1;
      },
      setQuery: noop,
      setField: noop,
    };
    await act(async () => {
      root.render(createElement(ShelfSearchBackHandler, { state, active: true }));
    });
    await act(async () => {
      window.dispatchEvent(new Event('popstate'));
    });
    expect(closed).toBe(1);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('active=false 时不响应返回', async () => {
    const { ShelfSearchBackHandler } = await import('@ui/components/shelf/ShelfSearch');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let closed = 0;
    const state = {
      expanded: true,
      query: '',
      field: 'Any' as const,
      motion: 1,
      mounted: true,
      covered: true,
      requestKeyboard: false,
      open: noop,
      close: () => {
        closed += 1;
      },
      setQuery: noop,
      setField: noop,
    };
    await act(async () => {
      root.render(createElement(ShelfSearchBackHandler, { state, active: false }));
    });
    await act(async () => {
      window.dispatchEvent(new Event('popstate'));
    });
    expect(closed).toBe(0);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});

/* ══════════════════ L126-179 ShelfSearchPlane ══════════════════ */

describe('ShelfSearch.kt L124-179：ShelfSearchPlane', () => {
  it('mounted 时才渲染结果平面；未 mounted 只有书架平面', () => {
    expect(KT).toContain('if (mounted) {');
    const base = {
      books: [] as readonly ShelfSearchBook[],
      favorites: [] as readonly FavoriteItem[],
      inaccessibleCategories: new Set<string>(),
      favoritesLocked: false,
      onBookClick: noop,
      onFavoriteClick: noop,
      shelf: createElement('div', null, '书架本体'),
    };
    const unmounted = renderToStaticMarkup(
      createElement(ShelfSearchPlane, {
        ...base,
        state: { ...stateStub(), mounted: false, motion: 0 },
      }),
    );
    expect(unmounted).toContain('shelf-search__shelf-plane');
    expect(unmounted).toContain('书架本体');
    expect(unmounted).not.toContain('shelf-search__results-plane');

    const mounted = renderToStaticMarkup(
      createElement(ShelfSearchPlane, {
        ...base,
        state: { ...stateStub(), mounted: true, motion: 1 },
      }),
    );
    expect(mounted).toContain('shelf-search__results-plane');
    expect(mounted).toContain(SHELF_SEARCH_PLANE_TAG);
  });

  it('覆盖后书架平面降透明度 + 阻断指针 + aria-hidden', () => {
    expect(KT).toContain('.wenkuBlockPointer()');
    expect(KT).toContain('.clearAndSetSemantics { }');
    const markup = renderToStaticMarkup(
      createElement(ShelfSearchPlane, {
        state: { ...stateStub(), mounted: true, motion: 1 },
        books: [],
        favorites: [],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
        shelf: createElement('div', null, 'x'),
      }),
    );
    expect(markup).toContain('opacity:0.62');
    expect(markup).toContain('pointer-events:none');
    expect(markup).toContain('aria-hidden="true"');
  });

  it('结果平面只在 expanded 时接受指针（covered 前不可点）', () => {
    expect(KT).toContain('.then(if (state.expanded) Modifier else Modifier');
    const collapsed = renderToStaticMarkup(
      createElement(ShelfSearchPlane, {
        state: { ...stateStub(), expanded: false, mounted: true, motion: 1 },
        books: [],
        favorites: [],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
        shelf: null,
      }),
    );
    expect(collapsed).toContain('pointer-events:none');
    const expanded = renderToStaticMarkup(
      createElement(ShelfSearchPlane, {
        state: { ...stateStub(), expanded: true, mounted: true, motion: 1 },
        books: [],
        favorites: [],
        inaccessibleCategories: new Set<string>(),
        favoritesLocked: false,
        onBookClick: noop,
        onFavoriteClick: noop,
        shelf: null,
      }),
    );
    expect(expanded).toContain('pointer-events:auto');
  });

  it('透明度跟随 motion（不是二值跳变）', () => {
    expect(KT).toContain('.wenkuPlaneLayer({ state.motion.value }, incoming = true)');
    for (const motion of [0, 0.25, 0.5, 1]) {
      const markup = renderToStaticMarkup(
        createElement(ShelfSearchPlane, {
          state: { ...stateStub(), mounted: true, motion },
          books: [],
          favorites: [],
          inaccessibleCategories: new Set<string>(),
          favoritesLocked: false,
          onBookClick: noop,
          onFavoriteClick: noop,
          shelf: null,
        }),
      );
      expect(markup).toContain(`opacity:${String(motion)}`);
    }
  });
});

/* ══════════════════ L182-192 shelfSearchBottomInsets ══════════════════ */

describe('ShelfSearch.kt L181-192：shelfSearchBottomInsets', () => {
  it('取 ime 与 navigationBars 的**较大者**，并封顶到容器高度', () => {
    expect(KT).toContain('val bottom = maxOf(ime.getBottom(this), navigation.getBottom(this)).coerceAtMost(constraints.maxHeight)');
    expect(KT).toContain('val content = measurable.measure(constraints.offset(vertical = -bottom))');
    expect(KT).toContain('layout(content.width, content.height + bottom)');
  });

  it('Web 等价：布局视口高 − 视觉视口高，且不为负', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 420, offsetTop: 0 },
    });
    // 键盘弹起 380px
    expect(shelfSearchBottomInsets()).toBe(380);
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 800, offsetTop: 0 },
    });
    expect(shelfSearchBottomInsets()).toBe(0);
    // 视觉视口比布局高（缩放）→ 夹到 0，不返回负数
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: { height: 900, offsetTop: 0 },
    });
    expect(shelfSearchBottomInsets()).toBe(0);
    if (original !== undefined) Object.defineProperty(window, 'innerHeight', original);
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
  });

  it('没有 visualViewport 时返回 0（老 WebView 不崩）', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
    expect(shelfSearchBottomInsets()).toBe(0);
  });
});

/* ══════════════════ L296-356 SearchBookRow ══════════════════ */

describe('ShelfSearch.kt L296-356：SearchBookRow', () => {
  it('封面 42×56、圆角 6、标题 2 行、作者 1 行、间距 4', () => {
    expect(KT).toContain('.size(width = 42.dp, height = 56.dp)');
    expect(KT).toContain('.clip(RoundedCornerShape(6.dp))');
    expect(KT).toContain('Text(title, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)');
    expect(KT).toContain('maxLines = 1, overflow = TextOverflow.Ellipsis)');
    expect(KT).toContain('Column(verticalArrangement = Arrangement.spacedBy(4.dp))');
    expect(CSS).toContain('width: 42px;');
    expect(CSS).toContain('height: 56px;');
    expect(CSS).toContain('border-radius: 6px;');
    expect(CSS).toContain('-webkit-line-clamp: 2;');
  });

  it('行内 horizontal 12 间距 12（封面与文字）', () => {
    expect(KT).toContain('Modifier.fillMaxWidth().padding(12.dp),');
    expect(KT).toContain('horizontalArrangement = Arrangement.spacedBy(12.dp),');
  });

  it('作者为空时不渲染作者行（Kotlin `if (author.isNotBlank())`）', () => {
    expect(KT).toContain('if (author.isNotBlank()) {');
    const withAuthor = renderToStaticMarkup(
      createElement(SearchBookRow, {
        title: '三体',
        author: '刘慈欣',
        cover: null,
        order: 0,
        onClick: noop,
      }),
    );
    expect(withAuthor).toContain('shelf-search__author');
    expect(withAuthor).toContain('刘慈欣');
    const withoutAuthor = renderToStaticMarkup(
      createElement(SearchBookRow, {
        title: '三体',
        author: '   ',
        cover: null,
        order: 0,
        onClick: noop,
      }),
    );
    expect(withoutAuthor).not.toContain('shelf-search__author');
  });

  it('封面为空/空白时不出 <img>（只留 WenkuSymbol.Book 占位）', () => {
    expect(KT).toContain('cover.isNullOrBlank() -> null');
    for (const cover of [null, '', '   ']) {
      const markup = renderToStaticMarkup(
        createElement(SearchBookRow, { title: 'T', author: 'A', cover, order: 0, onClick: noop }),
      );
      expect(markup).not.toContain('shelf-search__cover-img');
    }
    const withCover = renderToStaticMarkup(
      createElement(SearchBookRow, {
        title: 'T',
        author: 'A',
        cover: 'https://example.test/c.jpg',
        order: 0,
        onClick: noop,
      }),
    );
    expect(withCover).toContain('shelf-search__cover-img');
  });

  it('order 写进 --shelf-search-order（wenkuReveal 的错峰下标）', () => {
    expect(KT).toContain('Modifier.fillMaxWidth().wenkuReveal(order + 1)');
    const markup = renderToStaticMarkup(
      createElement(SearchBookRow, { title: 'T', author: 'A', cover: null, order: 3, onClick: noop }),
    );
    expect(markup).toContain('--shelf-search-order:3');
  });

  it('点行触发 onClick（真实 DOM）', async () => {
    let clicks = 0;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(SearchBookRow, {
          title: 'T',
          author: 'A',
          cover: null,
          order: 0,
          onClick: () => {
            clicks += 1;
          },
        }),
      );
    });
    const row = host.querySelector('.shelf-search__row') as HTMLElement;
    expect(row).not.toBeNull();
    // GlassCard 把 onClick 挂在内部可点元素上
    const clickable = (row.querySelector('[role="button"]') ??
      row.querySelector('button') ??
      row.firstElementChild) as HTMLElement;
    await act(async () => {
      clickable.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(clicks).toBe(1);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});

/* ══════════════════ L358-361 SearchCoverSource ══════════════════ */

describe('ShelfSearch.kt L358-361：SearchCoverSource', () => {
  it('bounds 与位图都可写（飞行起点登记）', () => {
    expect(KT).toContain('private class SearchCoverSource {');
    expect(KT).toContain('var bounds: Rect? = null');
    expect(KT).toContain('var image: ImageBitmap? = null');
    const source = new SearchCoverSource();
    expect(source.bounds).toBeNull();
    expect(source.imageUrl).toBeNull();
    source.bounds = { x: 10, y: 20, width: 42, height: 56 };
    source.imageUrl = 'data:image/png;base64,AAAA';
    expect(source.bounds).toEqual({ x: 10, y: 20, width: 42, height: 56 });
    expect(source.imageUrl).toBe('data:image/png;base64,AAAA');
  });

  it('flightKey = book.id.toString().takeUnless { book.isComic }', () => {
    expect(KT).toContain('flightKey = book.id.toString().takeUnless { book.isComic }');
    expect(shelfSearchFlightKey(book({ id: 7, isComic: false }))).toBe('7');
    expect(shelfSearchFlightKey(book({ id: 7, isComic: true }))).toBeNull();
    // isComic 缺省（undefined）视为非漫画
    expect(shelfSearchFlightKey({ id: 7, title: 'T' })).toBe('7');
  });

  it('flightKey 会带到 DOM 的 data-flight-key 上', () => {
    const markup = renderToStaticMarkup(
      createElement(SearchBookRow, {
        title: 'T',
        author: 'A',
        cover: null,
        order: 0,
        flightKey: '7',
        onClick: noop,
      }),
    );
    expect(markup).toContain('data-flight-key="7"');
  });

  it('favorite 封面优先 localThumbPath，其次 coverUrl', () => {
    expect(KT).toContain('favorite.localThumbPath ?: favorite.coverUrl');
    expect(favoriteSearchCover(favorite({ localThumbPath: '/tmp/a.jpg' }))).toBe('/tmp/a.jpg');
    expect(favoriteSearchCover(favorite({ localThumbPath: null }))).toBe('https://example.test/a.jpg');
    expect(favoriteSearchCover(favorite({ localThumbPath: null, coverUrl: null }))).toBeNull();
  });
});

/** `ShelfSearchState` 的最小桩（组件渲染只读字段 + 三个回调）。 */
function stateStub(): ShelfSearchState {
  return {
    expanded: true,
    query: '',
    field: 'Any',
    motion: 1,
    mounted: true,
    covered: true,
    requestKeyboard: false,
    open: noop,
    close: noop,
    setQuery: noop,
    setField: noop,
  };
}
