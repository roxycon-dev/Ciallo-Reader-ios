// @vitest-environment jsdom
/**
 * 书架搜索面板 —— 挂**真实组件**（jsdom + createRoot + act），断言用户看到的那一层：
 * 分组顺序、`N 项` 计数、每字段的收窄、250ms 去抖、空态文案、隐私两项。
 *
 * 对照 `ui/shelf/ShelfSearch.kt`
 * ─────────────────────────────
 *   L219–223  `LaunchedEffect(query) { if (query.isNotBlank()) delay(250); searchTerm = query.trim() }`
 *             → 关键词**变更**后有 250 ms 窗口，窗口内结果不动；清空立即回落。
 *   L224–230  两次过滤：本地书先看 `category !in inaccessibleCategories`，
 *             收藏先看 `favoritesLocked`（一票否决）。
 *   L255–263  空态两支：`searchTerm.isEmpty()` → 「暂无可搜索的书籍」，否则「没有找到匹配的书籍」。
 *   L264–282  两个分组：**本地在前**、收藏在后；每组标题右侧 `N 项`；结果为空时不渲染分组。
 *   L270      `flightKey = book.id.toString().takeUnless { book.isComic }` → 漫画没有 flightKey。
 *   L194–202  `field.matches`：Any 两项都查 / Title 只查书名 / Author 只查作者，一律 ignoreCase。
 *
 * 为什么不只是读源码字符串
 * ────────────────────────
 * 「两个分组谁在前」「计数是 `1 项` 还是 `1项`」这类问题，源码里那句注释和实际渲染顺序
 * 完全可以对不上。所以这里用真实 DOM 查 `.shelf-search__section-title` 的**顺序**。
 *
 * ⚠️ 已知差异（Kotlin L219 的初值，刻意未修）
 * ────────────────────────────────────────────
 * Kotlin 的 `remember { mutableStateOf(query.trim()) }` 让**首帧**就是过滤后的结果；
 * 本移植首帧 `searchTerm === ''`（全量）。原因见 `ShelfSearch.tsx` 里那段
 * 「已知差异」注释：改它会让 `tests/parity/shelfSearchParity.test.ts:187` 失败，
 * 而那条 parity 用例不在本轮 ownership 内。本文件因此统一用
 * `mountSettled()`（先渲染空查询、再输入关键词并跨过去抖窗口），
 * 不把首帧行为当成契约 —— 首帧差异单独有一条用例显式钉住现状。
 */
import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteItem } from '@core/library/favoriteTypes';
import {
  SHELF_SEARCH_DEBOUNCE_MS,
  type ShelfSearchBook,
  type ShelfSearchField,
} from '@core/wenku/shelfSearch';
import { ShelfSearchResults } from '@ui/components/shelf/ShelfSearch';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; host: HTMLDivElement }[] = [];

beforeEach(() => {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => {
      root.unmount();
    });
    host.remove();
  }
});

function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => {
    root.render(node);
  });
  return host;
}

/** 在同一个容器上换 props（模拟 query 逐字输入过程中的一次重渲染）。 */
function render(host: HTMLDivElement, node: ReactNode): void {
  const entry = mounted.find((item) => item.host === host);
  if (entry === undefined) throw new Error('host is not mounted');
  act(() => {
    entry.root.render(node);
  });
}

function favoriteOf(sourceId: string, comicId: string, title: string, author: string): FavoriteItem {
  return {
    favorite: {
      sourceId,
      comicId,
      title,
      author,
      coverUrl: null,
      localThumbPath: null,
      categoryName: '默认',
    },
    progress: null,
    downloadedChapters: 0,
  } as unknown as FavoriteItem;
}

const BOOKS: ShelfSearchBook[] = [
  { id: 1, title: '旅行甲', author: '未知作者', category: '旅行', coverUri: null },
  { id: 2, title: '旅行乙', author: '未知作者', category: '旅行', coverUri: null },
  { id: 3, title: '整卷飞行验收', author: 'Ciallo 对拍工坊', category: '默认', coverUri: null },
];

const FAVORITES: FavoriteItem[] = [
  favoriteOf('src', 'c1', '收藏搜索验收', '某作者'),
  favoriteOf('src', 'c2', '热血收藏', '别的作者'),
];

interface ResultsProps {
  query: string;
  field?: ShelfSearchField;
  books?: ShelfSearchBook[];
  favorites?: FavoriteItem[];
  inaccessibleCategories?: ReadonlySet<string>;
  favoritesLocked?: boolean;
  onFieldChange?: (next: ShelfSearchField) => void;
  onBookClick?: (book: ShelfSearchBook) => void;
  onFavoriteClick?: (item: FavoriteItem) => void;
}

function results(props: ResultsProps): ReactNode {
  return (
    <ShelfSearchResults
      query={props.query}
      field={props.field ?? 'Any'}
      books={props.books ?? BOOKS}
      favorites={props.favorites ?? FAVORITES}
      inaccessibleCategories={props.inaccessibleCategories ?? new Set<string>()}
      favoritesLocked={props.favoritesLocked ?? false}
      onBookClick={props.onBookClick ?? (() => undefined)}
      onFavoriteClick={props.onFavoriteClick ?? (() => undefined)}
      onFieldChange={props.onFieldChange ?? (() => undefined)}
    />
  );
}

/**
 * 挂载并**跨过去抖窗口**：先以空查询渲染（提交 `''`），再输入 `query`，
 * 然后推进 250ms 让关键词真正生效。于是断言的是「关键词已生效」的稳定态，
 * 与 Kotlin 首帧行为无关（首帧差异见文件头 ⚠️）。
 */
function mountSettled(props: ResultsProps): HTMLDivElement {
  const host = mount(results({ ...props, query: '' }));
  render(host, results(props));
  act(() => {
    vi.advanceTimersByTime(SHELF_SEARCH_DEBOUNCE_MS);
  });
  return host;
}

function sectionTitles(host: HTMLDivElement): string[] {
  return [...host.querySelectorAll('.shelf-search__section-title')].map(
    (el) => el.textContent ?? '',
  );
}

function sectionCounts(host: HTMLDivElement): string[] {
  return [...host.querySelectorAll('.shelf-search__section-count')].map(
    (el) => el.textContent ?? '',
  );
}

function rowTitles(host: HTMLDivElement): string[] {
  return [...host.querySelectorAll('.shelf-search__title')].map((el) => el.textContent ?? '');
}

const EMPTY = '暂无可搜索的书籍';
const NO_MATCH = '没有找到匹配的书籍';

describe('ShelfSearch.kt L264–282：两个分组的顺序与 `N 项` 计数', () => {
  it('只命中本地 → 只有「我的书架」一组，计数 `2 项`', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: '旅行' });
      expect(sectionTitles(host)).toEqual(['我的书架']);
      expect(sectionCounts(host)).toEqual(['2 项']);
      expect(rowTitles(host)).toEqual(['旅行甲', '旅行乙']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('两边都命中时，本地组先于收藏组（顺序即 Kotlin 的 item 顺序）', () => {
    vi.useFakeTimers();
    try {
      /*
       * 关键词「收藏」同时出现在本地书《收藏手册》与收藏《收藏搜索验收》里 ——
       * Kotlin 的两个 `if (…) { item(key = "local_title") … }` 在前、
       * `if (…) { item(key = "favorite_title") … }` 在后，所以渲染顺序必须是
       * 「我的书架」→「我喜欢的」，反过来就是分组被调换了。
       */
      const host = mountSettled({
        query: '收藏',
        books: [{ id: 9, title: '收藏手册', author: '', category: '默认' }],
        favorites: [favoriteOf('src', 'c9', '收藏搜索验收', '')],
      });
      expect(sectionTitles(host)).toEqual(['我的书架', '我喜欢的']);
      expect(sectionCounts(host)).toEqual(['1 项', '1 项']);
      expect(rowTitles(host)).toEqual(['收藏手册', '收藏搜索验收']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('只命中收藏 → 只有「我喜欢的」一组', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: '热血' });
      expect(sectionTitles(host)).toEqual(['我喜欢的']);
      expect(sectionCounts(host)).toEqual(['1 项']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('空结果不渲染分组（不是 `0 项`）', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: '不存在的词', field: 'Title' });
      expect(sectionTitles(host)).toEqual([]);
      expect(sectionCounts(host)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ShelfSearch.kt L219–223：250ms 去抖', () => {
  it('窗口内结果不动，250ms 才切换', () => {
    vi.useFakeTimers();
    try {
      const host = mount(results({ query: '' }));
      // 空关键词 = 全部（`matches("")` 恒真）
      expect(sectionCounts(host)).toEqual(['3 项', '2 项']);

      render(host, results({ query: '旅行' }));
      act(() => {
        vi.advanceTimersByTime(SHELF_SEARCH_DEBOUNCE_MS - 1);
      });
      expect(sectionCounts(host)).toEqual(['3 项', '2 项']);

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(sectionCounts(host)).toEqual(['2 项']);
      expect(rowTitles(host)).toEqual(['旅行甲', '旅行乙']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('连续输入只提交最后一次（去抖重置计时器）', () => {
    vi.useFakeTimers();
    try {
      const host = mount(results({ query: '' }));
      render(host, results({ query: '旅' }));
      act(() => {
        vi.advanceTimersByTime(200);
      });
      render(host, results({ query: '旅行' }));
      act(() => {
        vi.advanceTimersByTime(200);
      });
      // 第一次的 250ms 已被取消
      expect(sectionCounts(host)).toEqual(['3 项', '2 项']);
      act(() => {
        vi.advanceTimersByTime(SHELF_SEARCH_DEBOUNCE_MS - 200);
      });
      expect(sectionCounts(host)).toEqual(['2 项']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('清空查询立即回落（不等 250ms、不留旧关键词）', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: '旅行' });
      expect(rowTitles(host)).toEqual(['旅行甲', '旅行乙']);

      render(host, results({ query: '' }));
      expect(sectionTitles(host)).toEqual(['我的书架', '我喜欢的']);
      expect(sectionCounts(host)).toEqual(['3 项', '2 项']);
      expect(host.querySelector('.shelf-search__empty')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('⚠️ 已知差异：首帧 searchTerm 为 `""`（全量），Kotlin 是 `query.trim()`', () => {
    /*
     * 这条用例**钉住现状**而不是钉住 Kotlin —— 目的是让差异显式存在，不会在
     * 谁顺手改一下之后悄悄换向。修法与影响见 `ShelfSearch.tsx` 的「已知差异」注释。
     */
    const host = mount(results({ query: '旅行' }));
    expect(sectionCounts(host)).toEqual(['3 项', '2 项']);
  });
});

describe('ShelfSearch.kt L224–230：隐私两项', () => {
  it('favoritesLocked 一票否决收藏组（连分组标题都不出现）', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: '收藏搜索验收', favoritesLocked: true });
      expect(sectionTitles(host)).toEqual([]);
      expect(rowTitles(host)).toEqual([]);
      expect(host.querySelector('.shelf-search__empty')?.textContent).toBe(NO_MATCH);
    } finally {
      vi.useRealTimers();
    }
  });

  it('inaccessibleCategories 里的书整本消失', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: '旅行', inaccessibleCategories: new Set(['旅行']) });
      expect(sectionTitles(host)).toEqual([]);
      expect(host.querySelector('.shelf-search__empty')?.textContent).toBe(NO_MATCH);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ShelfSearch.kt L194–202：字段收窄', () => {
  it('Author 只查作者：搜书名 0 命中，搜作者命中', () => {
    vi.useFakeTimers();
    try {
      const miss = mountSettled({ query: '旅行', field: 'Author' });
      expect(miss.querySelector('.shelf-search__empty')?.textContent).toBe(NO_MATCH);

      const hit = mountSettled({ query: 'Ciallo', field: 'Author' });
      expect(rowTitles(hit)).toEqual(['整卷飞行验收']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Title 只查书名（作者命中不算）', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: 'Ciallo', field: 'Title' });
      expect(host.querySelector('.shelf-search__empty')?.textContent).toBe(NO_MATCH);
    } finally {
      vi.useRealTimers();
    }
  });

  it('忽略大小写（`contains(ignoreCase = true)`）', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: 'cIALLO', field: 'Author' });
      expect(rowTitles(host)).toEqual(['整卷飞行验收']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('三个字段的 radio 顺序与 Kotlin 的 ordinal 一致（全部 / 书名 / 作者）', () => {
    const host = mount(results({ query: '' }));
    const radios = [...host.querySelectorAll('[role="radio"]')].map((el) => el.textContent ?? '');
    expect(radios).toEqual(['全部', '书名', '作者']);
    expect(host.querySelector('[role="radiogroup"]')).not.toBeNull();
  });

  it('点字段 → onFieldChange 收到对应枚举值', () => {
    const seen: ShelfSearchField[] = [];
    const host = mount(results({ query: '', onFieldChange: (next) => seen.push(next) }));
    const radios = [...host.querySelectorAll('[role="radio"]')];
    const author = radios[2];
    expect(author).toBeDefined();
    act(() => {
      author?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(seen).toEqual(['Author']);
  });
});

describe('ShelfSearch.kt L255–263：空态两支文案', () => {
  it('无书可搜（searchTerm 空）→ 「暂无可搜索的书籍」', () => {
    const host = mount(results({ query: '', books: [], favorites: [] }));
    expect(host.querySelector('.shelf-search__empty')?.textContent).toBe(EMPTY);
  });

  it('有书但没命中 → 「没有找到匹配的书籍」', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({ query: 'zzz', field: 'Title' });
      expect(host.querySelector('.shelf-search__empty')?.textContent).toBe(NO_MATCH);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ShelfSearch.kt L270：flightKey 只给非漫画书', () => {
  it('本地书 data-flight-key = id；漫画为空串', () => {
    vi.useFakeTimers();
    try {
      const host = mountSettled({
        query: '旅行',
        books: [
          { id: 7, title: '旅行甲', author: '', category: '旅行' },
          { id: 8, title: '旅行乙（漫画）', author: '', category: '旅行', isComic: true },
        ],
      });
      const rows = [...host.querySelectorAll('.shelf-search__row')];
      expect(rows.map((el) => el.getAttribute('data-flight-key'))).toEqual(['7', '']);
    } finally {
      vi.useRealTimers();
    }
  });
});
