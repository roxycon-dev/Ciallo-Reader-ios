import { describe, expect, it } from 'vitest';
import {
  createLocalListeningContinuation,
  loadNextLocalListeningChapter,
  LocalListeningCancelledError,
} from '../../src/ui/reader/localListeningContinuation';
import { buildLogicalChapters } from '../../src/core/data/chapterMerger';
import type { ChapterRow } from '../../src/core/library/bookTypes';

/** `id` 收窄成必填：`buildLogicalChapters` 要 `Chapter`，`ChapterRow.id` 在库里是可选的。 */
function row(order: number, title: string, content: string, bookId = 1): ChapterRow & { id: number } {
  return {
    id: order + 1,
    bookId,
    chapterOrder: order,
    title,
    content,
    startCharIndex: 0,
    endCharIndex: content.length,
  };
}

function reader(rows: readonly ChapterRow[]) {
  return async (bookId: number, orders: readonly number[]) =>
    rows.filter((r) => r.bookId === bookId && orders.includes(r.chapterOrder));
}

const book1 = buildLogicalChapters([
  row(0, '第一章', '甲。\n乙。'),
  row(1, '第二章', '丙。'),
  row(2, '第三章', '丁。'),
]);

describe('localListeningContinuation', () => {
  it('returns the next logical chapter with indent applied to paragraph offsets', async () => {
    const next = await loadNextLocalListeningChapter({
      bookId: 1,
      bookKey: 'local:1',
      bookTitle: '书',
      previousChapterKey: '0',
      mapping: book1,
      indent: true,
      readChapters: reader([row(0, '第一章', '甲。\n乙。'), row(1, '第二章', '丙。')]),
    });
    expect(next).not.toBeNull();
    expect(next?.chapterKey).toBe('1');
    expect(next?.bookKey).toBe('local:1');
    expect(next?.title).toBe('第二章');
    // 缩进后段首是 U+3000 U+3000，偏移按“格式化后”正文计（Kotlin 先 format 再切段）。
    expect(next?.paragraphs).toEqual([{ text: '丙。', start: 0, end: 4 }]);
  });

  it('keeps raw offsets when indent is off', async () => {
    const next = await loadNextLocalListeningChapter({
      bookId: 1,
      bookKey: 'local:1',
      bookTitle: '书',
      previousChapterKey: '0',
      mapping: book1,
      indent: false,
      readChapters: reader([row(1, '第二章', '丙。')]),
    });
    expect(next?.paragraphs).toEqual([{ text: '丙。', start: 0, end: 2 }]);
  });

  it('concatenates merged (续) parts in chapterOrder', async () => {
    const merged = buildLogicalChapters([
      row(0, '长章', 'AAA'),
      row(1, '长章 (续)', 'BBB'),
      row(2, '下一章', 'CCC'),
    ]);
    const next = await loadNextLocalListeningChapter({
      bookId: 1,
      bookKey: 'local:1',
      bookTitle: '书',
      previousChapterKey: '0',
      mapping: merged,
      indent: false,
      readChapters: reader([row(1, '长章 (续)', 'BBB'), row(2, '下一章', 'CCC')]),
    });
    expect(next?.chapterKey).toBe('1');
    expect(next?.paragraphs.map((p) => p.text)).toEqual(['CCC']);
  });

  it('skips chapters with no spoken paragraphs', async () => {
    const mapping = buildLogicalChapters([
      row(0, '第一章', '甲。'),
      row(1, '空章', '[IMG:cover]'),
      row(2, '第三章', '丙。'),
    ]);
    const next = await loadNextLocalListeningChapter({
      bookId: 1,
      bookKey: 'local:1',
      bookTitle: '书',
      previousChapterKey: '0',
      mapping,
      indent: false,
      readChapters: reader([row(1, '空章', '[IMG:cover]'), row(2, '第三章', '丙。')]),
    });
    expect(next?.chapterKey).toBe('2');
    expect(next?.paragraphs.map((p) => p.text)).toEqual(['丙。']);
  });

  it('returns null at the end of the book (→ finishBook, not an error)', async () => {
    const next = await loadNextLocalListeningChapter({
      bookId: 1,
      bookKey: 'local:1',
      bookTitle: '书',
      previousChapterKey: '2',
      mapping: book1,
      indent: false,
      readChapters: reader([row(1, '第二章', '丙。')]),
    });
    expect(next).toBeNull();
  });

  it('throws when a physical part is missing (Kotlin check(orders.all { it in rows }))', async () => {
    const merged = buildLogicalChapters([
      row(0, '第一章', 'AAA'),
      row(1, '长章', 'BBB'),
      row(2, '长章 (续)', 'CCC'),
    ]);
    await expect(
      loadNextLocalListeningChapter({
        bookId: 1,
        bookKey: 'local:1',
        bookTitle: '书',
        previousChapterKey: '0',
        mapping: merged,
        indent: false,
        // 逻辑章 1 需要 order 1 与 2；只给第一条 → `check(orders.all { it in rows })` 失败
        readChapters: async () => [row(1, '长章', 'BBB')],
      }),
    ).rejects.toThrow(/续章数据缺失/);
  });

  it('ignores rows belonging to another book instead of speaking them', async () => {
    await expect(
      loadNextLocalListeningChapter({
        bookId: 1,
        bookKey: 'local:1',
        bookTitle: '书',
        previousChapterKey: '0',
        mapping: book1,
        indent: false,
        readChapters: async () => [row(1, '别人的章', '不该朗读', 2)],
      }),
    ).rejects.toThrow(/续章数据缺失/);
  });

  it('rejects a superseded request after the await (former request cannot commit)', async () => {
    let current = true;
    const promise = loadNextLocalListeningChapter({
      bookId: 1,
      bookKey: 'local:1',
      bookTitle: '书',
      previousChapterKey: '0',
      mapping: book1,
      indent: false,
      isCurrent: () => current,
      readChapters: async (bookId, orders) => {
        current = false; // 切书发生在读库途中
        return reader([row(1, '第二章', '丙。')])(bookId, orders);
      },
    });
    await expect(promise).rejects.toBeInstanceOf(LocalListeningCancelledError);
  });

  it('factory returns null without a book or without a chapter source', () => {
    expect(
      createLocalListeningContinuation({
        bookId: null,
        bookTitle: '书',
        mapping: book1,
        indent: false,
        readChapters: reader([]),
      }),
    ).toBeNull();
    expect(
      createLocalListeningContinuation({
        bookId: 1,
        bookTitle: '书',
        mapping: null,
        indent: false,
        readChapters: reader([]),
      }),
    ).toBeNull();
  });

  it('factory lazily builds the logical mapping from chapter metadata', async () => {
    const built = createLocalListeningContinuation({
      bookId: 1,
      bookTitle: '书',
      mapping: null,
      indent: false,
      readChapters: reader([row(1, '第二章', '丙。')]),
      readMetadata: async () => [row(0, '第一章', ''), row(1, '第二章', '')],
    });
    expect(built).not.toBeNull();
    const next = await built?.continuation({
      bookKey: 'local:1',
      chapterKey: '0',
      bookTitle: '书',
      title: '第一章',
      paragraphs: [],
    });
    expect(next?.chapterKey).toBe('1');
    expect(next?.paragraphs.map((p) => p.text)).toEqual(['丙。']);
  });

  it('invalidate() aborts an in-flight load', async () => {
    const built = createLocalListeningContinuation({
      bookId: 1,
      bookTitle: '书',
      mapping: book1,
      indent: false,
      readChapters: async (bookId, orders) => {
        built?.invalidate();
        return reader([row(1, '第二章', '丙。')])(bookId, orders);
      },
    });
    await expect(
      built?.continuation({
        bookKey: 'local:1',
        chapterKey: '0',
        bookTitle: '书',
        title: '第一章',
        paragraphs: [],
      }),
    ).rejects.toBeInstanceOf(LocalListeningCancelledError);
  });
});
