/**
 * librarySearchNoticeStates.test.tsx — LibrarySearchNotice 挂载后的「搜索态」分支钉子。
 *
 * 对应 Android `library/LibraryScreen.kt`:
 *   L232-233 `isSearching = uiState is Searching ||
 *              (uiState as? SearchResults)?.let { it.loading && it.results.isEmpty() } == true`
 *   L934     `else if (isSearching || uiState is Error || searchResults.isEmpty())`
 *   L943-979 该分支内的 item：isSearching → 空/转圈；Error → `search_error_state`；
 *            其余 → `search_empty_state`
 *   L982-1034 有结果时走结果列表 —— 刷新（loading=true）已有行不能被空态/转圈顶掉。
 *
 * 这些状态是 ViewModel `uiStateState` 的**连续**取值，所以这里直接驱动真实
 * `LibraryViewModel` 的 StateFlow，再断言页面上实际挂载的 DOM；不 mock LibraryPage 内部。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getLibraryRuntime } from '@core/library/libraryRuntime';
import type { LibraryViewModel } from '@core/library/libraryViewModel';
import {
  libraryErrorState,
  librarySearchResults,
  LibraryErrorAuthenticationRequired,
  type LibraryUiState,
} from '@core/library/libraryTypes';
import { createSearchBook } from '@core/source/searchBook';
import { LibraryPage } from '@ui/pages/LibraryPage';
import { updateLibraryPageMemory } from '@ui/pages/librarySearchSessions';
import { bootstrapLibrary } from '@ui/state/appStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
const mounted: Array<{ host: HTMLDivElement; root: Root }> = [];

const BOOK = createSearchBook({
  id: 'notice-book',
  sourceId: 'notice-source',
  title: '三体',
  author: '刘慈欣',
});

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('/')) throw new Error(`测试不联网：${url}`);
    return {
      status: 200,
      ok: true,
      url,
      headers: { forEach: () => undefined },
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Response;
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      dispatchEvent: () => false,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
  });
  await bootstrapLibrary();
});

afterAll(() => {
  vi.stubGlobal('fetch', realFetch);
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
});

function viewModel(): LibraryViewModel {
  const runtime = getLibraryRuntime();
  if (runtime === null) throw new Error('LibraryRuntime 未装配');
  return runtime.viewModel;
}

function mountWith(uiState: LibraryUiState): HTMLDivElement {
  // Android 的单源搜索分支（LibraryScreen.kt:934）；bootstrap 可能恢复成聚合模式。
  viewModel().aggregateModeState.value = false;
  viewModel().uiStateState.value = uiState;
  updateLibraryPageMemory('main', { searchQuery: '' });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  act(() => {
    root.render(<LibraryPage standalone />);
  });
  return host;
}

function setUiState(uiState: LibraryUiState): void {
  act(() => {
    viewModel().uiStateState.value = uiState;
  });
}

describe('LibraryPage 搜索态分支（LibraryScreen.kt L232-233 / L934-1034）', () => {
  it('Searching 与「首屏 loading 且无行」都只显示转圈', () => {
    const host = mountWith({ kind: 'Searching' });
    expect(host.querySelector('[data-testid="search_status"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="search_empty_state"]')).toBeNull();
    expect(host.querySelector('[data-testid="search_error_state"]')).toBeNull();

    // Android 把 SearchResults(loading=true, results=[]) 也算作「正在搜索」：
    // 这是首屏请求尚未回来的状态，不能提前显示「未找到结果」。
    setUiState(librarySearchResults([], true));
    expect(host.querySelector('[data-testid="search_status"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="search_empty_state"]')).toBeNull();
  });

  it('SearchResults(loading=false, results=[]) 挂载 search_empty_state 空态文案', () => {
    const host = mountWith(librarySearchResults([], false));
    const notice = host.querySelector('[data-testid="search_empty_state"]');
    expect(notice).not.toBeNull();
    expect(notice?.querySelector('.library-search-notice__title')?.textContent).toBe('检索图书');
    expect(notice?.querySelector('.library-search-notice__description')?.textContent).toBe(
      '在上方输入书名、作者或关键词',
    );
    expect(notice?.textContent).toContain('管理与导入书源');
    expect(host.querySelector('[data-testid="search_status"]')).toBeNull();
  });

  it('Error(AuthenticationRequired) 挂载 search_error_state 并使用「去登录」', () => {
    const host = mountWith(libraryErrorState(LibraryErrorAuthenticationRequired));
    const notice = host.querySelector('[data-testid="search_error_state"]');
    expect(notice).not.toBeNull();
    expect(notice?.querySelector('.library-search-notice__title')?.textContent).toBe('需要登录');
    expect(notice?.querySelector('.library-search-notice__description')?.textContent).toBe(
      '当前书源需要账号身份验证',
    );
    expect(notice?.textContent).toContain('去登录');
    expect(host.querySelector('[data-testid="search_empty_state"]')).toBeNull();
  });

  it('刷新已有行时（loading=true, results 非空）保留结果列表，不显示空态/转圈', () => {
    const host = mountWith(librarySearchResults([BOOK], true));
    // 小说源走 NovelSearchCard，其余源走 LibraryBookCardItem，二者都是「已有行」。
    expect(
      host.querySelector('[data-testid="library_book_card"], .lib-novel-card'),
    ).not.toBeNull();
    expect(host.textContent).toContain('三体');
    expect(host.querySelector('[data-testid="search_status"]')).toBeNull();
    expect(host.querySelector('[data-testid="search_empty_state"]')).toBeNull();
    expect(host.querySelector('[data-testid="search_error_state"]')).toBeNull();
  });
});
