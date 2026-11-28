import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningChapter } from '@core/data/listeningChapter';
import { ComicSource } from '@core/source/comicSource';
import { SourceResult } from '@core/source/sourceResult';
import { createComicChapter } from '@core/source/comicChapter';
import { getOnlineReaderTarget, setOnlineReaderTarget } from '@core/reader/onlineReaderSession';
import { OnlineReaderRoute } from '@ui/pages/OnlineReaderRoute';

/** `OnlineReaderRoute` 交给生产页的听书实参（只声明本用例断言的那几个）。 */
interface NovelPageProps {
  text: string;
  error: string | null;
  loading: boolean;
  chapter: { id: string; title: string } | null;
  requestedChapter?: { id: string; title: string } | null;
  onLoadNext: () => void;
  onRetry: () => void;
  listeningBookKey?: string;
  listeningManager?: { get: () => { chapter: unknown } };
  listeningContinuation?: (previous: ListeningChapter) => Promise<ListeningChapter | null>;
  onOpenListeningChapter?: (chapterKey: string) => void;
}

const state = vi.hoisted(() => ({
  source: null as ComicSource | null,
  manager: { get: vi.fn(() => ({ chapter: { bookKey: 'online:custom:book' } })) },
  novel: null as NovelPageProps | null,
  comic: null as Record<string, unknown> | null,
}));
vi.mock('@core/library/libraryRuntime', () => ({
  getLibraryRuntime: () => ({
    sourceManager: { getSource: () => state.source },
  }),
}));
vi.mock('@ui/reader/listeningHost', () => ({
  getListeningManager: () => state.manager,
}));
vi.mock('@ui/pages/NovelReaderOnlinePage', () => ({
  NovelReaderScreen: (props: NovelPageProps) => {
    state.novel = props;
    // 与生产页同一判据：**有正文就渲染正文**，整屏「加载中 / 错误」只在没有正文时出现
    // （`NovelReaderOnlinePage` 的 `loading && paragraphs.length === 0`）。
    const body =
      props.text.trim() !== ''
        ? props.text
        : props.loading
          ? '加载中'
          : (props.error ?? '');
    return (
      <div>
        <p>{body}</p>
        <button onClick={props.onLoadNext}>下一章</button>
        <button onClick={props.onRetry}>重试</button>
      </div>
    );
  },
}));
vi.mock('@ui/pages/ComicReaderOnlinePage', () => ({
  OnlineComicReaderPage: (props: Record<string, unknown>) => {
    state.comic = props;
    return <div>漫画阅读</div>;
  },
}));

describe('selected online chapter route', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    setOnlineReaderTarget(null);
    state.novel = null;
    state.comic = null;
    state.manager.get.mockClear();
    state.source = Object.assign(Object.create(ComicSource.prototype), {
      getChapterText: vi.fn(async (id: string) => SourceResult.Success(`真实正文 ${id}`)),
      getChapterImages: vi.fn(async () => SourceResult.Success(['https://img.example/1.jpg'])),
    }) as ComicSource;
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setOnlineReaderTarget(null);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  });
  const select = (id: string): void =>
    setOnlineReaderTarget({
      target: { sourceId: 'custom', comicId: 'book', book: null },
      chapters: [
        createComicChapter({ id: 'b', title: '第二章', order: 2 }),
        createComicChapter({ id: 'a', title: '第一章', order: 1 }),
      ],
      chapterId: id,
      initialPage: 3,
    });

  it('opens the exact selected chapter and changes chapters through the real source', async () => {
    select('a');
    expect(getOnlineReaderTarget()?.chapters.map((chapter) => chapter.id)).toEqual(['a', 'b']);
    await act(async () => root.render(<OnlineReaderRoute textMode />));
    expect(host.textContent).toContain('真实正文 a');
    await act(async () => host.querySelector('button')!.click());
    expect(host.textContent).toContain('真实正文 b');
    expect(state.source!.getChapterText).toHaveBeenLastCalledWith('b');
  });

  it('shows an error for a missing selection instead of substituting demonstration content', async () => {
    await act(async () => root.render(<OnlineReaderRoute textMode />));
    expect(host.textContent).toContain('返回目录重新选择');
    expect(host.textContent).not.toContain('真实正文');
  });

  it('discards late responses from a chapter the reader already left', async () => {
    let finishFirst!: (value: ReturnType<typeof SourceResult.Success<string>>) => void;
    state.source!.getChapterText = vi.fn((id: string) =>
      id === 'a'
        ? new Promise<ReturnType<typeof SourceResult.Success<string>>>((resolve) => {
            finishFirst = resolve;
          })
        : Promise.resolve(SourceResult.Success('第二章正文')),
    );
    select('a');
    await act(async () => root.render(<OnlineReaderRoute textMode />));
    await act(async () => host.querySelector('button')!.click());
    expect(host.textContent).toContain('第二章正文');
    await act(async () => finishFirst(SourceResult.Success('过期的第一章正文')));
    expect(host.textContent).toContain('第二章正文');
    expect(host.textContent).not.toContain('过期');
  });

  it('keeps the readable chapter and its identity while the next chapter is pending or fails', async () => {
    // 「换章」的目标章正文由一个手动控制的 Promise 供给：先挂起（= 正在取新章），
    // 再拒绝（= 取新章失败）。两次都必须保住上一章的正文与身份。
    let settle: { resolve: (text: string) => void; reject: (reason: Error) => void } | null = null;
    state.source!.getChapterText = vi.fn((id: string) => {
      if (id === 'a') return Promise.resolve(SourceResult.Success('第一章正文'));
      return new Promise<ReturnType<typeof SourceResult.Success<string>>>((resolve, reject) => {
        settle = {
          resolve: (text) => {
            resolve(SourceResult.Success(text));
          },
          reject,
        };
      });
    });
    select('a');
    await act(async () => root.render(<OnlineReaderRoute textMode />));

    // ① 已显示第一章：正文、章节身份、正文非空、不 loading。
    expect(state.novel!.text).toBe('第一章正文');
    expect(state.novel!.chapter?.id).toBe('a');
    expect(state.novel!.loading).toBe(false);
    expect(host.textContent).toContain('第一章正文');

    // ② 换章 → 请求目标是 b，但**已显示**的仍是 a（不是 b，也不是空正文）。
    await act(async () => host.querySelector('button')!.click());
    expect(state.novel!.requestedChapter?.id).toBe('b');
    expect(state.novel!.chapter?.id).toBe('a');
    expect(state.novel!.text).toBe('第一章正文');
    expect(state.novel!.loading).toBe(true);
    // 旧正文仍在屏幕可读（mock 页在有正文时不显示「加载中」整屏态）。
    expect(host.textContent).toContain('第一章正文');
    expect(host.textContent).not.toContain('加载中');

    // ③ 新章失败 → 正文与身份都不回落，错误另行上报（页面据此弹胶囊提示 + 重试）。
    await act(async () => {
      settle!.reject(new Error('第二章取文失败'));
      await Promise.resolve();
    });
    expect(state.novel!.error).toBe('第二章取文失败');
    expect(state.novel!.chapter?.id).toBe('a');
    expect(state.novel!.text).toBe('第一章正文');
    // 失败即 `loading = false`（Kotlin `pending.copy(loading = false, error = …)`）：
    // 翻章键不该被永久禁用 —— 重试之外仍可翻走。
    expect(state.novel!.loading).toBe(false);
    expect(host.textContent).toContain('第一章正文');

    // ④ 点重试（不是再换一次章：请求目标仍是 b）→ 成功后才把身份与正文一起切到 b。
    await act(async () => host.querySelectorAll('button')[1]!.click());
    expect(state.novel!.requestedChapter?.id).toBe('b');
    expect(state.novel!.chapter?.id).toBe('a');
    expect(state.source!.getChapterText).toHaveBeenLastCalledWith('b');
    await act(async () => {
      settle!.resolve('第二章正文');
      await Promise.resolve();
    });
    expect(state.novel!.error).toBeNull();
    expect(state.novel!.chapter?.id).toBe('b');
    expect(state.novel!.text).toBe('第二章正文');
  });

  it('hands a text novel the live manager, a working continuation and the follow callback', async () => {
    select('a');
    await act(async () => root.render(<OnlineReaderRoute textMode />));

    const props = state.novel!;
    // 同一份进程内管理器实例（而不是另建一个），且归属键是「源 + 书 id」。
    expect(props.listeningManager).toBe(state.manager);
    expect(props.listeningBookKey).toBe('online:custom:book');

    // 续章器真的能从注入的 loader 取到下一章，并沿用同一本书的身份。
    const previous: ListeningChapter = {
      bookKey: 'online:custom:book',
      chapterKey: 'a',
      bookTitle: '在线阅读',
      title: '第一章',
      paragraphs: [],
    };
    const next = await act(async () => props.listeningContinuation!(previous));
    expect(next?.chapterKey).toBe('b');
    expect(next?.bookKey).toBe('online:custom:book');
    expect(state.source!.getChapterText).toHaveBeenLastCalledWith('b');
    // 归属校验走的是路由持有的那个管理器实例（不是另建的副本）。
    expect(state.manager.get).toHaveBeenCalled();

    // 朗读翻到第二章 → 宿主把阅读器跟过去。
    await act(async () => props.onOpenListeningChapter!('b'));
    expect(host.textContent).toContain('真实正文 b');

    // 漫画分支：同一本书、同一份目录，但一个听书实参都没有，管理器也不碰。
    const textManagerCalls = state.manager.get.mock.calls.length;
    await act(async () => root.render(<OnlineReaderRoute />));
    expect(host.textContent).toContain('漫画阅读');
    const comic = state.comic!;
    expect(comic.listeningManager).toBeUndefined();
    expect(comic.listeningContinuation).toBeUndefined();
    expect(comic.listeningBookKey).toBeUndefined();
    expect(comic.onOpenListeningChapter).toBeUndefined();
    expect(state.manager.get.mock.calls.length).toBe(textManagerCalls);
  });

  it('leaves the comic branch on its original clear-then-load behaviour', async () => {
    // 漫画分支刻意**不**跟小说分支一起改成「保留旧内容」：Kotlin 的
    // `comic_reader_online` 每次换章都会清 `_comicChapterImages` 并靠
    // `key = chapter.id` 重挂载。这里只钉住那三条可观测量。
    let finishSecond: ((urls: string[]) => void) | null = null;
    state.source!.getChapterImages = vi.fn((id: string) =>
      id === 'a'
        ? Promise.resolve(SourceResult.Success(['https://img.example/a.jpg']))
        : new Promise<ReturnType<typeof SourceResult.Success<string[]>>>((resolve) => {
            finishSecond = (urls) => {
              resolve(SourceResult.Success(urls));
            };
          }),
    );
    select('a');
    await act(async () => root.render(<OnlineReaderRoute />));
    expect(state.comic!.imageUrls).toEqual(['https://img.example/a.jpg']);
    expect(state.comic!.loading).toBe(false);

    // 换章 → 图片立刻清空并进入 loading（旧行为），而不是继续显示上一章的图。
    await act(async () => {
      (state.comic!.onNextChapter as () => void)();
    });
    expect(state.comic!.imageUrls).toEqual([]);
    expect(state.comic!.loading).toBe(true);
    expect(state.comic!.currentChapterIndex).toBe(1);

    await act(async () => {
      finishSecond!(['https://img.example/b.jpg']);
      await Promise.resolve();
    });
    expect(state.comic!.imageUrls).toEqual(['https://img.example/b.jpg']);
    expect(state.comic!.loading).toBe(false);
  });
});
