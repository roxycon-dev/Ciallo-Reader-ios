/**
 * `LibraryViewModel.onlineListeningContinuation`（`LibraryViewModel.kt:341-355`）的在线续章口径。
 *
 * 三条用例只钉本次改动独有、且读原文才能发现的语义：
 *   · 冷启动：目录按 id 定位，取**下一章**，正文来自注入的 loader（书源缓存入口）；
 *   · 已装载：`readCached` 命中时**不再**发请求（「await 一个尚未装载的下一章」）；
 *   · 作废：await 前后各查一次 `isCurrent` / `signal`，作废时抛 `OnlineListeningCancelledError`
 *     而**不是**返回 `null`（返回 null 会被管理器当成「本书读完」而 `finishBook()`）。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createOnlineListeningContinuation,
  loadNextOnlineListeningChapter,
  onlineNovelListeningBookKey,
  OnlineListeningCancelledError,
} from '../../src/ui/reader/onlineListeningContinuation';
import { spokenParagraphs } from '../../src/core/data/listeningChapter';

const chapters = [
  { id: 'c1', title: '第一章' },
  { id: 'c2', title: '第二章' },
  { id: 'c3', title: '第三章' },
];

const base = {
  bookKey: 'online:src:book',
  previousChapterKey: 'c1',
  bookTitle: '书',
  chapters,
};

describe('onlineListeningContinuation', () => {
  it('bookKey 是「源 + 书 id」，与页面按书名的回落值不同构', () => {
    expect(onlineNovelListeningBookKey('src', 'book')).toBe('online:src:book');
    // 同名不同书不许互认成同一本书在播
    expect(onlineNovelListeningBookKey('src', 'book2')).not.toBe(
      onlineNovelListeningBookKey('src', 'book'),
    );
  });

  it('冷启动：取目录里 id 的下一章，正文原样切段（不缩进）', async () => {
    const load = vi.fn(async () => '第一行\n[IMG:x]\n第二行');
    const next = await loadNextOnlineListeningChapter({ ...base, load });

    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith({ id: 'c2', title: '第二章' });
    expect(next).not.toBeNull();
    // bookKey / bookTitle 沿用 previous（Kotlin 原样回填），chapterKey 是书源章节 id
    expect(next?.bookKey).toBe('online:src:book');
    expect(next?.bookTitle).toBe('书');
    expect(next?.chapterKey).toBe('c2');
    expect(next?.title).toBe('第二章');
    // 与 `NovelReaderScreen.kt:144` 的高亮同源：spokenParagraphs(原文)，偏移不后移
    expect(next?.paragraphs).toEqual(spokenParagraphs('第一行\n[IMG:x]\n第二行'));
    expect(next?.paragraphs.map((p) => p.text)).toEqual(['第一行', '第二行']);
  });

  it('已装载的下一章直接复用，不再发请求', async () => {
    const load = vi.fn(async () => '不该被调用');
    const readCached = vi.fn((id: string) => (id === 'c2' ? '缓存正文' : null));
    const next = await loadNextOnlineListeningChapter({ ...base, load, readCached });

    expect(readCached).toHaveBeenCalledWith('c2');
    expect(load).not.toHaveBeenCalled();
    expect(next?.paragraphs.map((p) => p.text)).toEqual(['缓存正文']);
  });

  it('目录里找不到上一章 id 时返回 null，绝不回落到第一章', async () => {
    const load = vi.fn(async () => '正文');
    const next = await loadNextOnlineListeningChapter({
      ...base,
      previousChapterKey: '不存在',
      load,
    });
    expect(next).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('最后一章之后返回 null（= finishBook，不是错误）', async () => {
    const load = vi.fn(async () => '正文');
    const next = await loadNextOnlineListeningChapter({
      ...base,
      previousChapterKey: 'c3',
      load,
    });
    expect(next).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('空正文不抛错：返回空段落，由管理器 finishBook（Kotlin 同一链路）', async () => {
    const next = await loadNextOnlineListeningChapter({
      ...base,
      load: async () => '',
    });
    expect(next).not.toBeNull();
    expect(next?.paragraphs).toEqual([]);
  });

  it('loader 抛错原样上抛（Kotlin `is SourceResult.Error -> throw`）', async () => {
    await expect(
      loadNextOnlineListeningChapter({
        ...base,
        load: async () => {
          throw new Error('源挂了');
        },
      }),
    ).rejects.toThrow('源挂了');
  });

  it('await 之后才被作废的请求抛 CancelledError（不返回 null）', async () => {
    let current = true;
    const promise = loadNextOnlineListeningChapter({
      ...base,
      isCurrent: () => current,
      load: async () => {
        current = false; // 切书发生在请求途中
        return '正文';
      },
    });
    await expect(promise).rejects.toBeInstanceOf(OnlineListeningCancelledError);
  });

  it('await 之前就已作废的请求根本不发请求', async () => {
    const load = vi.fn(async () => '正文');
    await expect(
      loadNextOnlineListeningChapter({ ...base, load, isCurrent: () => false }),
    ).rejects.toBeInstanceOf(OnlineListeningCancelledError);
    expect(load).not.toHaveBeenCalled();
  });

  it('sourceId 为空 → 工厂返回 null（Kotlin `as? ComicSource ?: return null`）', () => {
    const built = createOnlineListeningContinuation({
      sourceId: null,
      bookKey: 'online:src:book',
      chapters,
      load: async () => '',
    });
    expect(built).toBeNull();
  });

  it('invalidate() 作废在途请求', async () => {
    const built = createOnlineListeningContinuation({
      sourceId: 'src',
      bookKey: 'online:src:book',
      chapters,
      load: async () => {
        built?.invalidate();
        return '正文';
      },
    });
    expect(built).not.toBeNull();
    await expect(
      built?.continuation({
        bookKey: 'online:src:book',
        chapterKey: 'c1',
        bookTitle: '书',
        title: '第一章',
        paragraphs: [],
      }),
    ).rejects.toBeInstanceOf(OnlineListeningCancelledError);
  });

  it('归属不符的 previous.bookKey 直接被作废', async () => {
    const built = createOnlineListeningContinuation({
      sourceId: 'src',
      bookKey: 'online:src:book',
      chapters,
      load: async () => '正文',
    });
    await expect(
      built?.continuation({
        bookKey: 'online:other:book',
        chapterKey: 'c1',
        bookTitle: '别的书',
        title: '第一章',
        paragraphs: [],
      }),
    ).rejects.toBeInstanceOf(OnlineListeningCancelledError);
  });
});
