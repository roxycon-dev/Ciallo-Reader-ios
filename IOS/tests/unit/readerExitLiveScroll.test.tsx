/**
 * `ReaderPage` 退出兜底的「实时读数」回归（ReaderScreen.kt:940 等价物）。
 *
 * 背景：Android 的 `onDispose { saveLatestProgress() }` 读的是 `scrollState.value` ——
 * 随滚动同步前进的当前值。Web 侧原先只有 `disposeProgress` 这一个「已提交渲染」的快照，
 * 于是「深滚之后 120ms 内点顶栏返回」这条竞态会把**上一代**的位置写进库：
 * 1.5s 滚动防抖还没到点（`SCROLL_SAVE_DEBOUNCE_MS`），`scrollValue` 这次 state 提交
 * 又还没进 `disposeProgress`，卸载兜底读到的就是旧值。
 *
 * 本文件不碰 E2E（那条由 `tests/e2e/novel-scroll-resume.spec.ts` 的真实 WebKit 路径覆盖），
 * 这里用 jsdom + 内存平台把四条护栏逐条钉死：
 *   ① 实时滚动（无任何提交）后立刻卸载 → 保存的是**实时**偏移，不是快照；
 *   ② 恢复后没交互就退出 → **不**用实时读数覆盖（防止一次性 `scrollElementTo` 被
 *      夹紧后把进度往回拉）；
 *   ③ 本代出现过真实手势（滚轮）→ 允许覆盖，即使偏移没越过起点；
 *   ④ 陈旧路由（`currentBookId` 已换）→ 跳过实时读数，退回原有快照路径。
 *
 * 卸载时机刻意压在同一次 `act` 里、不做任何 `settle`：滚动引发的 state 提交因此**不会**
 * 被 flush，正是产品里「防抖未到点」的那个窗口。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import { createSettingsRepository } from '@core/settings/settingsRepository';
import { PAGE_TURN_SCROLL } from '@core/reader/readerScreenLogic';
import type { Book } from '@ui/state/appStore';
import { useAppStore } from '@ui/state/appStore';
import { ReaderPage } from '@ui/pages/ReaderPage';
import { getPlatform, resetPlatformCache } from '@platform/index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

const BOOK_ID = 7;

const BOOK: BookRow = {
  id: BOOK_ID,
  title: '退出兜底测试',
  author: '测试作者',
  filePath: null,
  coverUri: null,
  category: null,
  currentChapterIndex: 0,
  scrollOffset: 0,
  isFinished: 0,
  totalChapters: 3,
  contentType: 'NOVEL',
  addedTime: 0,
  lastReadTime: 0,
  sourceId: null,
  comicId: null,
};

const LONG_TEXT = Array.from(
  { length: 400 },
  (_, index) => `第${String(index + 1)}行的正文内容，用来撑出足够长的滚动区间。`,
).join('\n');

const CHAPTERS: ChapterRow[] = [0, 1, 2].map((order) => ({
  id: order + 1,
  bookId: BOOK_ID,
  chapterOrder: order,
  title: `第${String(order + 1)}章`,
  content: LONG_TEXT,
  startCharIndex: order * LONG_TEXT.length,
  endCharIndex: (order + 1) * LONG_TEXT.length,
}));

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

const mounted: Mounted[] = [];
const saves: Array<{ chapterIndex: number; offset: number; bookId: number | undefined }> = [];

async function mountReader(): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry: Mounted = { root, host };
  mounted.push(entry);
  await act(async () => {
    root.render(<ReaderPage /> as ReactNode);
  });
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 20));
    });
  }
  return entry;
}

function scroller(host: HTMLElement): HTMLDivElement {
  const el = host.querySelector<HTMLDivElement>('.rd-scroll');
  if (el === null) throw new Error('.rd-scroll 未渲染：滚动档没有生效');
  return el;
}

/** 同步「深滚 + 立刻卸载」：state 提交不会 flush，等于防抖未到点的那个窗口。 */
function scrollThenUnmount(entry: Mounted, top: number, gesture?: 'wheel'): void {
  const el = scroller(entry.host);
  act(() => {
    if (gesture === 'wheel') el.dispatchEvent(new Event('wheel'));
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
    entry.root.unmount();
  });
  entry.host.remove();
  mounted.splice(mounted.indexOf(entry), 1);
}

/** 最后一次落库读数（`saveReaderProgress` 被钉成 spy）。 */
function lastSave(): { chapterIndex: number; offset: number; bookId: number | undefined } {
  const last = saves.at(-1);
  if (last === undefined) throw new Error('退出兜底没有调用 saveReaderProgress');
  return last;
}

beforeAll(async () => {
  // 滚动档来自设置表（`loadReaderPrefs` 会覆盖 store 里的值），所以必须真的写进库。
  resetPlatformCache();
  const repo = createSettingsRepository(getPlatform().db);
  await repo.setInt('page_turn_mode', PAGE_TURN_SCROLL);
});

beforeEach(() => {
  document.body.innerHTML = '';
  saves.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = function scrollTo(): void {};
  }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(): number {
      return 400;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(): number {
      return 800;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
  useAppStore.setState({
    route: 'reader',
    libraryReady: true,
    pageTurnMode: PAGE_TURN_SCROLL,
    books: [{ ...BOOK } as unknown as Book],
    currentBookId: BOOK_ID,
    chapters: CHAPTERS,
    bookmarks: [],
    openBook: async () => undefined,
    // 只观察调用参数：真的写库会把进度协调器的 400ms 定时器带进 jsdom 计时。
    saveReaderProgress: ((
      chapterIndex: number,
      scrollOffset: number,
      _isFinished?: boolean,
      commit?: { bookId?: number },
    ): void => {
      saves.push({ chapterIndex, offset: scrollOffset, bookId: commit?.bookId });
    }) as never,
  });
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  vi.unstubAllGlobals();
});

describe('ReaderPage 退出兜底 —— 实时滚动读数（ReaderScreen.kt:940）', () => {
  it('深滚后立刻退出（防抖未到点）保存的是实时偏移', async () => {
    const entry = await mountReader();
    scrollThenUnmount(entry, 640);
    const saved = lastSave();
    expect(saved.offset, '必须写实时读数，而不是卸载时已提交的旧快照').toBe(640);
    expect(saved.chapterIndex).toBe(0);
    expect(saved.bookId).toBe(BOOK_ID);
  });

  it('恢复后没交互就退出：实时读数不覆盖快照（防止夹紧把进度往回拉）', async () => {
    // 进书位置 300（Android `LaunchedEffect` 的恢复目标）。jsdom 的 `scrollTo` 是 no-op，
    // 所以恢复不会真的改变 `scrollTop` —— 等价于「恢复被夹紧到 0」这一支。
    useAppStore.setState({
      books: [{ ...BOOK, scrollOffset: 300 } as unknown as Book],
    });
    const entry = await mountReader();
    scrollThenUnmount(entry, 0);
    expect(lastSave().offset, '未交互时不得用实时读数（这里是 0）覆盖恢复目标').toBe(300);
  });

  it('本代出现过真实手势时允许覆盖（滚回顶部也是有效读数）', async () => {
    useAppStore.setState({
      books: [{ ...BOOK, scrollOffset: 300 } as unknown as Book],
    });
    const entry = await mountReader();
    scrollThenUnmount(entry, 0, 'wheel');
    expect(lastSave().offset, '用户自己滚到顶部，退出就该记 0').toBe(0);
  });

  it('陈旧路由（currentBookId 已换）时退回原有快照路径', async () => {
    const entry = await mountReader();
    act(() => {
      useAppStore.setState({ currentBookId: BOOK_ID + 1 });
    });
    scrollThenUnmount(entry, 640);
    expect(lastSave().offset, '别的书顶掉当前书后，实时读数不能串台').not.toBe(640);
  });
});
