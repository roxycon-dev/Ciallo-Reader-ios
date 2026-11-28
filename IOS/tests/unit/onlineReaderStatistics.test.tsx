/**
 * onlineReaderStatistics.test.tsx —— 在线小说阅读器的**阅读计时身份与门控**。
 *
 * 对应 Kotlin 两处（原文见 `onlineReaderKotlinAnchors.test.ts` 的 ④ 组）：
 *   · `ui/NovelReaderScreen.kt:95-100`
 *     `ReadingTimerEffect(bookId = null, bookTitle = bookTitle ?: "在线小说", onFlush, onSessionEnd)`
 *     —— 计时铺满阅读器**整个生命周期**，只受前台/亮屏门控；`state.loading` /
 *     `state.error` 完全不影响它。
 *   · `MainActivity.kt:2028-2034`
 *     `onRecordTime = { seconds -> viewModel.recordTime(seconds, comicBook?.title ?: …, comicBook) }`
 *     + `onSessionEnd = { session -> viewModel.addReadingSession(session) }`
 *     —— 在线书没有 `bookId`，书名就是记录身份；落的是**与本地阅读器同一个仓储**
 *     （`BookRepository.addReadingTime` / `addReadingSession`，见
 *     `@core/reader/readingStatisticsWriter.ts`）。
 *
 * 这里只替换 `@ui/hooks/useReadingStatistics`（它自己的落库链路在
 * `readingStatisticsWriter.test.ts` 里测），把「路由喂给计时器的实参」按渲染次数记下来：
 * 判据是 **enabled 在换章 / 首章加载 / 错误态下都不得翻转** —— 一翻转
 * `createReadingTimer` 就会被 `stop()` 一次，一次连续阅读被拆成多条 `ReadingSession`。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createListeningState } from '@core/data/listeningChapter';
import type { TtsManager } from '@core/data/ttsManager';
import { setOnlineReaderTarget } from '@core/reader/onlineReaderSession';
import { ComicSource } from '@core/source/comicSource';
import { createComicChapter } from '@core/source/comicChapter';
import { SourceResult } from '@core/source/sourceResult';
import type { SearchBook } from '@core/source/searchBook';
import { createSearchBook } from '@core/source/searchBook';
import { OnlineReaderRoute } from '@ui/pages/OnlineReaderRoute';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

interface StatisticsArgs {
  readonly bookId: number | null;
  readonly title: string;
  readonly enabled: boolean;
}

const calls = vi.hoisted(() => ({ seen: [] as StatisticsArgs[] }));
vi.mock('@ui/hooks/useReadingStatistics', () => ({
  useReadingStatistics: (args: StatisticsArgs) => {
    calls.seen.push({ bookId: args.bookId, title: args.title, enabled: args.enabled });
  },
}));

const source = vi.hoisted(() => ({ current: null as ComicSource | null }));
vi.mock('@core/library/libraryRuntime', () => ({
  getLibraryRuntime: () => ({ sourceManager: { getSource: () => source.current } }),
}));
vi.mock('@ui/reader/listeningHost', () => ({
  getListeningManager: () => fakeManager,
  getListeningPanelManager: () => null,
}));
vi.mock('@ui/pages/ComicReaderOnlinePage', () => ({
  OnlineComicReaderPage: () => <div>漫画阅读</div>,
}));

const fakeManager = {
  get: () => createListeningState(),
  stateFlow: { subscribe: () => () => undefined },
  followText: true,
  savedParagraph: () => null,
  awaitingChapter: () => false,
} as unknown as TtsManager;

const BOOK: SearchBook = createSearchBook({
  id: 'book',
  sourceId: 'custom',
  title: '计时身份验收',
  author: '',
});

const CHAPTER_A = createComicChapter({ id: 'a', title: '第一章', order: 1 });
const CHAPTER_B = createComicChapter({ id: 'b', title: '第二章', order: 2 });

let host: HTMLDivElement;
let root: Root;

function lastCall(): StatisticsArgs {
  const call = calls.seen.at(-1);
  if (call === undefined) throw new Error('useReadingStatistics 从未被调用');
  return call;
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  calls.seen.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  Element.prototype.scrollIntoView = function scrollIntoView(): void {};
  source.current = Object.assign(Object.create(ComicSource.prototype), {
    getChapterText: vi.fn(async (id: string) => SourceResult.Success(`正文 ${id}`)),
    getChapterImages: vi.fn(async () => SourceResult.Success([])),
    getChapterImageHeaders: vi.fn(async () => ({})),
  }) as ComicSource;
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  setOnlineReaderTarget(null);
  source.current = null;
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

describe('在线小说阅读计时：身份与门控（Kotlin ReadingTimerEffect 的实参）', () => {
  it('身份是「bookId = null + 书名」，且首章加载中就已经在计时', async () => {
    let resolveFirst!: (value: ReturnType<typeof SourceResult.Success<string>>) => void;
    source.current!.getChapterText = vi.fn(
      () =>
        new Promise<ReturnType<typeof SourceResult.Success<string>>>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    setOnlineReaderTarget({
      target: { sourceId: 'custom', comicId: 'book', book: BOOK },
      chapters: [CHAPTER_A, CHAPTER_B],
      chapterId: CHAPTER_A.id,
      initialPage: 0,
    });

    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    // 冷启动整屏加载中：Kotlin 的计时器**照样在跑**（只受前台/亮屏门控）。
    expect(lastCall()).toEqual({ bookId: null, title: '计时身份验收', enabled: true });

    await act(async () => {
      resolveFirst(SourceResult.Success('第一章正文'));
      await Promise.resolve();
    });
    expect(lastCall()).toEqual({ bookId: null, title: '计时身份验收', enabled: true });
  });

  it('换章等待与失败态都不翻转 enabled、也不换 title（一次连续阅读 = 一条会话）', async () => {
    let settle: { resolve: (text: string) => void; reject: (error: Error) => void } | null = null;
    source.current!.getChapterText = vi.fn((id: string) => {
      if (id === CHAPTER_A.id) return Promise.resolve(SourceResult.Success('第一章正文'));
      return new Promise<ReturnType<typeof SourceResult.Success<string>>>((resolve, reject) => {
        settle = {
          resolve: (text) => {
            resolve(SourceResult.Success(text));
          },
          reject,
        };
      });
    });
    setOnlineReaderTarget({
      target: { sourceId: 'custom', comicId: 'book', book: BOOK },
      chapters: [CHAPTER_A, CHAPTER_B],
      chapterId: CHAPTER_A.id,
      initialPage: 0,
    });
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    expect(lastCall().enabled).toBe(true);

    // 换章（旧正文仍在屏幕上）：enabled 必须还是 true —— 否则计时器被 stop()，
    // 剩余时长记一次、下一次重新开一段 ReadingSession。
    const before = calls.seen.length;
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="reader-novel-nav-next"]')!.click();
    });
    const duringSwitch = calls.seen.slice(before);
    expect(duringSwitch.length).toBeGreaterThan(0);
    expect(duringSwitch.every((call) => call.enabled)).toBe(true);
    expect(duringSwitch.every((call) => call.title === '计时身份验收')).toBe(true);

    // 失败态：同样不关计时（Kotlin 的 ReadingTimerEffect 看不到 state.error）。
    await act(async () => {
      settle!.reject(new Error('第二章取文失败'));
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="reader-online-notice"]')?.textContent).toContain(
      '第二章取文失败',
    );
    expect(lastCall()).toEqual({ bookId: null, title: '计时身份验收', enabled: true });
    // 全程只有同一个身份 —— 从未出现「按章节标题计时」的分叉。
    expect(new Set(calls.seen.map((call) => call.title))).toEqual(new Set(['计时身份验收']));
  });

  it('没有目录选择时不计时（根本没有阅读器）', async () => {
    setOnlineReaderTarget(null);
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    expect(lastCall().enabled).toBe(false);
  });

  it('目标里没有书名时回落到稳定的「在线阅读」，而不是随章漂移的章节标题', async () => {
    setOnlineReaderTarget({
      target: { sourceId: 'custom', comicId: 'book', book: null },
      chapters: [CHAPTER_A, CHAPTER_B],
      chapterId: CHAPTER_A.id,
      initialPage: 0,
    });
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    expect(lastCall()).toEqual({ bookId: null, title: '在线阅读', enabled: true });
    const before = calls.seen.length;
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="reader-novel-nav-next"]')!.click();
    });
    expect(calls.seen.slice(before).every((call) => call.title === '在线阅读')).toBe(true);
  });
});
