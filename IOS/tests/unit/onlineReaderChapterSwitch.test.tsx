/**
 * onlineReaderChapterSwitch.test.tsx —— 在线小说阅读器「换章不串味」的三条硬约束，
 * 用**真实路由 + 真实页面**（`OnlineReaderRoute` → `NovelReaderScreen`）跑，
 * 不是把页面 mock 掉再看它收到什么 props。
 *
 * Kotlin 权威（原文由 `androidReference()` 读取，见 `onlineReaderKotlinAnchors.test.ts`）：
 *   ① 换章只换「请求目标」，已装载正文（`OnlineNovelChapterState.page`）留到成功才换；
 *      失败分支是 `pending.copy(loading = false, error = …)` —— `page` 原样保留。
 *      （`library/LibraryViewModel.kt:358-412`）
 *   ② 有旧正文时的 500ms 胶囊提示：`LaunchedEffect(state.requested?.id, state.loading,
 *      page != null)` 里 `delay(500)` 才 `delayedLoading = true`；文案
 *      「正在准备章节，当前正文仍可阅读」；`error != null` 时换成错误 + `Refresh` 重试键；
 *      取到新章（`loading` 翻回 false）后整条消失。（`ui/NovelReaderScreen.kt:113-120 / 306-335`）
 *   ③ 批注桶跟着**正文身份**：`OnlineNovelMarks(context, listeningBookKey, page?.chapter?.id)`
 *      + `visibleMarks = remember(page?.text, marks)` —— 旧正文永远配旧章的桶。
 *      （`ui/NovelReaderScreen.kt:127-136`）
 *   ④ 翻章键到书头 / 书尾是 **disabled**，不是消失：
 *      `WenkuPillButton("上一章", …, enabled = active && canPrevious)` 没有 `if`。
 *      （`ui/NovelReaderScreen.kt:450-460`，`canPrevious/canNext = has… && !state.loading` L110-111）
 *
 * 确定性来源：书源是进程内假源（两个可控 Promise），听书管理器是空壳（`get()` 恒为空章节），
 * 平台走 `@platform` 的 web-mock（键值库 = localStorage，统计仓储未装配 → 计时器不动）。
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
import { useAppStore } from '@ui/state/appStore';
import { OnlineReaderRoute } from '@ui/pages/OnlineReaderRoute';
import { NovelReaderScreen } from '@ui/pages/NovelReaderOnlinePage';
import { ONLINE_NOVEL_MARKS_STORE, onlineNovelMarksKey } from '@ui/reader/onlineNovelMarks';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const BOOK_KEY = 'online:custom:book';
const CHAPTER_A = createComicChapter({ id: 'a', title: '第一章 甲', order: 1 });
const CHAPTER_B = createComicChapter({ id: 'b', title: '第二章 乙', order: 2 });

/** 两章正文在**同一偏移**都是 6 个字，只有尾字不同 —— 批注错配一定会被看见。 */
const TEXT_A = '共有的开头\n\n甲章独有段落';
const TEXT_B = '共有的开头\n\n乙章独有段落';
/** `'甲章独有段落'` 在章节原文里的区间（`共有的开头` 5 字 + `\n\n`）。 */
const MARK_START = 7;
const MARK_END = 13;

const state = vi.hoisted(() => ({
  source: null as ComicSource | null,
  manager: null as TtsManager | null,
}));

vi.mock('@core/library/libraryRuntime', () => ({
  getLibraryRuntime: () => ({ sourceManager: { getSource: () => state.source, isSourceEnabled: () => true } }),
}));
vi.mock('@ui/reader/listeningHost', () => ({
  getListeningManager: () => state.manager,
  getListeningPanelManager: () => null,
}));
vi.mock('@ui/pages/ComicReaderOnlinePage', () => ({
  OnlineComicReaderPage: () => <div>漫画阅读</div>,
}));

/** 空壳管理器：`get()` 恒为空章节 → `ownsListening === false`，不碰音频/网络。 */
function fakeListeningManager(): TtsManager {
  const snapshot = createListeningState();
  return {
    get: () => snapshot,
    stateFlow: { subscribe: () => () => undefined },
    followText: true,
    savedParagraph: () => null,
    awaitingChapter: () => false,
    play: async () => undefined,
    continueWith: async () => undefined,
    finishBook: () => undefined,
    setSpeech: () => undefined,
    refreshVoices: async () => undefined,
    availableVoices: () => [],
    availableEdgeVoices: async () => [],
  } as unknown as TtsManager;
}

type TextSuccess = ReturnType<typeof SourceResult.Success<string>>;

let host: HTMLDivElement;
let root: Root;

function seedMarks(
  chapterId: string,
  mark: { id: string; start: number; end: number; text: string; note: string },
): void {
  const key = `${ONLINE_NOVEL_MARKS_STORE}:${onlineNovelMarksKey(BOOK_KEY, chapterId)}`;
  window.localStorage.setItem(key, JSON.stringify([{ ...mark, underline: true }]));
}

function select(chapterId: string): void {
  setOnlineReaderTarget({
    target: { sourceId: 'custom', comicId: 'book', book: null },
    // 故意乱序：`setOnlineReaderTarget` 必须按 `order` 排好（Kotlin 的目录顺序）。
    chapters: [CHAPTER_B, CHAPTER_A],
    chapterId,
    initialPage: 0,
  });
}

function bodyText(): string {
  return host.querySelector('.reader-content')?.textContent ?? '';
}

function markTexts(): string[] {
  return Array.from(host.querySelectorAll<HTMLElement>('[data-reader-mark]')).map(
    (node) => node.textContent ?? '',
  );
}

function notice(): HTMLElement | null {
  return host.querySelector<HTMLElement>('[data-testid="reader-online-notice"]');
}

function navButton(which: 'prev' | 'next'): HTMLButtonElement {
  const node = host.querySelector<HTMLButtonElement>(`[data-testid="reader-novel-nav-${which}"]`);
  if (node === null) throw new Error(`找不到翻章键：${which}`);
  return node;
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = function scrollIntoView(): void {};
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  state.manager = fakeListeningManager();
  state.source = Object.assign(Object.create(ComicSource.prototype), {
    getChapterText: vi.fn(async (id: string) => SourceResult.Success(`正文 ${id}`)),
    getChapterImages: vi.fn(async () => SourceResult.Success([])),
    getChapterImageHeaders: vi.fn(async () => ({})),
  }) as ComicSource;
  setOnlineReaderTarget(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  setOnlineReaderTarget(null);
  state.source = null;
  state.manager = null;
  vi.useRealTimers();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

describe('在线小说换章：旧正文、胶囊提示、批注桶、书头书尾', () => {
  it('旧正文一直可读到新章成功；失败不换正文；提示 500ms 后才浮出并可重试；批注桶跟着正文走', async () => {
    // 甲章正文立即就绪；乙章正文由用例手动结算（先挂起，后失败，重试再成功）。
    let pending: { resolve: (text: string) => void; reject: (error: Error) => void } | null = null;
    const getChapterText = vi.fn((id: string) => {
      if (id === CHAPTER_A.id) return Promise.resolve(SourceResult.Success(TEXT_A));
      return new Promise<TextSuccess>((resolve, reject) => {
        pending = {
          resolve: (text) => {
            resolve(SourceResult.Success(text));
          },
          reject,
        };
      });
    });
    Object.assign(state.source as ComicSource, { getChapterText });

    // 甲章的桶里有一条批注；乙章的桶里是**另一条**（同偏移、不同文字）。
    seedMarks(CHAPTER_A.id, {
      id: 'mark-a',
      start: MARK_START,
      end: MARK_END,
      text: '甲章独有段落',
      note: '甲的笔记',
    });
    seedMarks(CHAPTER_B.id, {
      id: 'mark-b',
      start: MARK_START,
      end: MARK_END,
      text: '乙章独有段落',
      note: '乙的笔记',
    });

    select(CHAPTER_A.id);
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });

    // ① 冷启动装载完成：正文 = 甲章，批注 = 甲章那条。
    expect(bodyText()).toContain('甲章独有段落');
    expect(markTexts()).toEqual(['甲章独有段落']);
    expect(host.textContent).toContain('第一章 甲');
    // 书头：上一章**在**（Kotlin 无 if），只是禁用。
    expect(navButton('prev').disabled).toBe(true);
    expect(navButton('next').disabled).toBe(false);

    // ② 换章：请求目标已切到乙章，正文与批注仍是甲章的；提示还没浮出。
    await act(async () => {
      navButton('next').click();
    });
    // Kotlin L112 `title = page?.chapter?.title ?: state.requested?.title.orEmpty()` ——
    // **正文身份优先**：只要还有已装载正文，顶栏就不会因为请求已切到下一章而跳走。
    const titleSub = host.querySelector('.reader-online-title-sub');
    expect(titleSub?.textContent).toBe('第一章 甲');
    expect(bodyText()).toContain('甲章独有段落');
    expect(markTexts()).toEqual(['甲章独有段落']);
    expect(markTexts()).not.toContain('乙章独有段落');
    expect(getChapterText).toHaveBeenLastCalledWith(CHAPTER_B.id);
    // 取新章期间两个翻章键一起禁用（`can… = has… && !state.loading`）。
    expect(navButton('next').disabled).toBe(true);
    expect(navButton('prev').disabled).toBe(true);
    // 未满 500ms：没有胶囊提示（Kotlin `delay(500)`）。
    expect(notice()).toBeNull();

    // ③ 满 500ms：浮出「正在准备章节，当前正文仍可阅读」，没有重试键，正文一块不少。
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(notice()).not.toBeNull();
    expect(notice()?.dataset.noticeKind).toBe('loading');
    expect(notice()?.textContent).toContain('正在准备章节，当前正文仍可阅读');
    expect(host.querySelector('[data-testid="reader-online-notice-retry"]')).toBeNull();
    expect(bodyText()).toContain('甲章独有段落');

    // ④ 乙章取文失败：正文、正文身份、批注桶全部不变，错误换成可重试的胶囊。
    await act(async () => {
      pending!.reject(new Error('第二章取文失败'));
      await Promise.resolve();
    });
    expect(notice()?.dataset.noticeKind).toBe('error');
    expect(notice()?.textContent).toContain('第二章取文失败');
    expect(bodyText()).toContain('甲章独有段落');
    expect(bodyText()).not.toContain('乙章独有段落');
    expect(markTexts()).toEqual(['甲章独有段落']);
    // 失败 = `loading` 结束：翻章键恢复可用（重试之外还能翻走）。
    expect(navButton('prev').disabled).toBe(true); // 甲章是书头
    expect(navButton('next').disabled).toBe(false);

    // ⑤ 重试成功：正文与批注**一起**换成乙章的（正文相同偏移、批注不同一条）。
    const retry = host.querySelector<HTMLButtonElement>(
      '[data-testid="reader-online-notice-retry"]',
    );
    expect(retry).not.toBeNull();
    await act(async () => {
      retry!.click();
    });
    expect(getChapterText).toHaveBeenLastCalledWith(CHAPTER_B.id);
    await act(async () => {
      pending!.resolve(TEXT_B);
      await Promise.resolve();
    });
    expect(bodyText()).toContain('乙章独有段落');
    expect(bodyText()).not.toContain('甲章独有段落');
    expect(markTexts()).toEqual(['乙章独有段落']);
    expect(host.textContent).toContain('第二章 乙');
    // 取到新章 → 胶囊提示整条消失（`showNotice = (loading && delayedLoading) || error != null`）。
    expect(notice()).toBeNull();

    // ⑥ 书尾：下一章**在**、只是禁用；点了不发请求（`idx < chapters.size - 1` 的护栏）。
    expect(navButton('next').disabled).toBe(true);
    expect(navButton('prev').disabled).toBe(false);
    const callsAtEnd = getChapterText.mock.calls.length;
    await act(async () => {
      navButton('next').click();
    });
    expect(getChapterText.mock.calls.length).toBe(callsAtEnd);
    expect(bodyText()).toContain('乙章独有段落');
  });

  it('换章失败后返回阅读不重取旧章、不丢滚动和焦点；之后仍能正常换章', async () => {
    let secondAttempts = 0;
    const fetchText = vi.fn(async (id: string) => {
      if (id === CHAPTER_A.id) return SourceResult.Success(TEXT_A);
      if (++secondAttempts === 1) throw new Error('取文超时');
      return SourceResult.Success(TEXT_B);
    });
    Object.assign(state.source as ComicSource, { getChapterText: fetchText });
    select(CHAPTER_A.id);
    await act(async () => { root.render(<OnlineReaderRoute textMode />); });
    const article = host.querySelector<HTMLElement>('.reader-content')!;
    article.scrollTop = 327;
    await act(async () => { navButton('next').click(); });
    expect(notice()?.textContent).toContain('取文超时');
    const resume = notice()?.querySelector<HTMLButtonElement>('[data-testid="reader-online-return"]');
    expect(resume?.textContent).toBe('返回阅读');
    await act(async () => { resume!.focus(); resume!.click(); });
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(article);
    expect(article.scrollTop).toBe(327);
    expect(bodyText()).toContain('甲章独有段落');
    expect(fetchText.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    await act(async () => { navButton('next').click(); });
    expect(fetchText.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'b']);
    expect(bodyText()).toContain('乙章独有段落');
  });

  it('失败后再按同方向翻章也会重发请求，不会因请求下标相同永久显示加载中', async () => {
    const fetchText = vi.fn()
      .mockResolvedValueOnce(SourceResult.Success(TEXT_A))
      .mockRejectedValueOnce(new Error('取文超时'))
      .mockResolvedValueOnce(SourceResult.Success(TEXT_B));
    Object.assign(state.source as ComicSource, { getChapterText: fetchText });
    select(CHAPTER_A.id);
    await act(async () => { root.render(<OnlineReaderRoute textMode />); });
    await act(async () => { navButton('next').click(); });
    expect(notice()?.textContent).toContain('取文超时');
    await act(async () => { navButton('next').click(); });
    expect(fetchText.mock.calls).toEqual([['a'], ['b'], ['b']]);
    expect(bodyText()).toContain('乙章独有段落');
    expect(notice()).toBeNull();
    expect(navButton('prev').disabled).toBe(false);
  });

  it('首次打开就失败时没有旧章可以返回，直接回目录', async () => {
    const goBack = vi.spyOn(useAppStore.getState(), 'goBack').mockImplementation(() => undefined);
    try {
      state.source = null;
      select(CHAPTER_A.id);
      await act(async () => { root.render(<OnlineReaderRoute textMode />); });
      const leave = host.querySelector<HTMLButtonElement>('[data-testid="reader-online-initial-error"] [data-testid="reader-online-return"]');
      expect(leave?.textContent).toBe('返回目录');
      await act(async () => { leave!.click(); });
      expect(goBack).toHaveBeenCalledWith('comicChapters');
    } finally {
      goBack.mockRestore();
    }
  });

  it('书源缺失时用 Kotlin 自己的文案，而不是「返回目录重新选择」', async () => {
    // Kotlin `LibraryViewModel.kt:367-374`：`error = if (source == null) tr("当前书源不可用")`。
    state.source = null;
    select(CHAPTER_A.id);
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    expect(host.textContent).toContain('当前书源不可用');
    expect(host.textContent).not.toContain('返回目录重新选择');
    expect(host.querySelector('[data-testid="reader-online-initial-error"]')).not.toBeNull();
  });

  it('空正文是成功态，落到 Kotlin 的「本章没有内容」而不是一条取文失败', async () => {
    // Kotlin 成功分支没有非空校验（`page = OnlineNovelPage(chapter, result.data, direction)`），
    // 空 `page.text` 由 `NovelReaderScreen.kt:449` 显示成「本章没有内容」。
    Object.assign(state.source as ComicSource, {
      getChapterText: vi.fn(async () => SourceResult.Success('')),
    });
    select(CHAPTER_A.id);
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    expect(host.textContent).toContain('本章没有内容');
    expect(host.querySelector('[data-testid="reader-online-initial-error"]')).toBeNull();
    expect(notice()).toBeNull();
    // 正文身份已切到甲章：书头（上一章禁用、下一章可用），说明这不是「没装载」的中间态。
    expect(navButton('prev').disabled).toBe(true);
    expect(navButton('next').disabled).toBe(false);
  });

  it('目录选择丢失时仍是「返回目录重新选择」（另一种失败，不吞成书源错误）', async () => {
    setOnlineReaderTarget(null);
    await act(async () => {
      root.render(<OnlineReaderRoute textMode />);
    });
    expect(host.textContent).toContain('返回目录重新选择');
    expect(host.textContent).not.toContain('当前书源不可用');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   页面级（`NovelReaderScreen` 直接挂载）：`bodyLoaded` 与提示的覆盖层语义
   对应 Kotlin `page != null`（`pane != null`）与 `NovelReaderScreen.kt:306-335`
   ══════════════════════════════════════════════════════════════════════════════ */

describe('页面级：已装载但正文为空 + 提示不拦点击', () => {
  function renderPage(props: {
    chapter: typeof CHAPTER_A | null;
    requestedChapter?: typeof CHAPTER_A | null;
    text: string;
    bodyLoaded: boolean;
    loading: boolean;
    error?: string | null;
    hasPrevChapter?: boolean;
    hasNextChapter?: boolean;
    onRetry?: () => void;
  }): void {
    act(() => {
      root.render(
        <NovelReaderScreen
          bookTitle="离线夹具"
          chapter={props.chapter}
          requestedChapter={props.requestedChapter ?? props.chapter}
          text={props.text}
          bodyLoaded={props.bodyLoaded}
          loading={props.loading}
          error={props.error ?? null}
          hasPrevChapter={props.hasPrevChapter ?? false}
          hasNextChapter={props.hasNextChapter ?? true}
          onBack={() => undefined}
          onRetry={props.onRetry ?? (() => undefined)}
          onLoadPrev={() => undefined}
          onLoadNext={() => undefined}
          listeningManager={null}
        />,
      );
    });
  }

  it('bodyLoaded 时空正文是「本章没有内容」+ 可用翻章键，不是冷启动整屏态', () => {
    renderPage({ chapter: CHAPTER_A, text: '', bodyLoaded: true, loading: false });
    expect(host.querySelector('[data-testid="reader-online-initial-loading"]')).toBeNull();
    expect(bodyText()).toContain('本章没有内容');
    expect(navButton('prev').disabled).toBe(true);
    expect(navButton('next').disabled).toBe(false);
  });

  it('没有 bodyLoaded 时回落到「正文非空」判据（演示壳 / 旧挂载面行为不变）', () => {
    renderPage({ chapter: CHAPTER_A, text: '', bodyLoaded: false, loading: true });
    expect(host.querySelector('[data-testid="reader-online-initial-loading"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="reader-online-notice"]')).toBeNull();
  });

  it('提示是覆盖层：容器 pointer-events none，重试键单独收回 auto', () => {
    renderPage({
      chapter: CHAPTER_A,
      text: '第一段\n\n第二段',
      bodyLoaded: true,
      loading: false,
      error: '第二章取文失败',
    });
    const box = notice();
    expect(box).not.toBeNull();
    expect(box?.style.pointerEvents).toBe('none');
    const retry = host.querySelector<HTMLButtonElement>(
      '[data-testid="reader-online-notice-retry"]',
    );
    expect(retry).not.toBeNull();
    expect(retry?.style.pointerEvents).toBe('auto');
  });
});
