/**
 * Reader-metadata persistence parity (Android 1.6.9 / Room 15).
 *
 * Three things must hold on the *actual* startup path, not just in a statement
 * recorder:
 *
 *  1. `openAppDatabase` brings every installed profile to the v15 shape —
 *     `chapters.formatting`, `chapters.writingMode`, `highlights.startOffset`,
 *     `highlights.endOffset`, `highlights.markStyle` — while keeping existing rows,
 *     and it survives a profile whose previous startup stopped mid-chain.
 *  2. `BookRepository` writes and reads those five columns (`insertChapters`,
 *     `insertChapter`, `getChaptersListForBook`, `getChaptersByOrders`,
 *     `getChaptersMetadataList`, `getHighlightsForBook`, `insertHighlight`).
 *  3. Two highlights over the *same* text stay distinguishable by their offsets, and
 *     chapter spans/writing mode survive a DB round-trip so `ReaderPage`'s
 *     `layoutBookSpans` / `writingMode` reads see real data.
 *
 * `node:sqlite` gives a real engine, so the `ALTER TABLE` chain and the generated
 * SQL are both exercised (the web mock cannot run `ALTER TABLE`).
 */
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

import type { SQLiteDatabase, SqlValue } from '@platform/interfaces';
import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository } from '@core/library/bookRepository';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import type { HighlightRow } from '@core/library/readingSessionTypes';
import { createTableSql, TABLES as V13_TABLES } from '@core/db/schemaV13';
import { MIGRATION_14_15_STATEMENTS } from '@core/db/schemaV15';

/** `SQLiteDatabase` over a real in-memory engine (what the Capacitor plugin provides). */
class MemorySqliteDatabase implements SQLiteDatabase {
  readonly handle = new DatabaseSync(':memory:');

  async open(): Promise<void> {
    // one connection, like the Capacitor plugin's per-name instance
  }

  async close(): Promise<void> {
    this.handle.close();
  }

  exec(sql: string): void {
    this.handle.exec(sql);
  }

  async execute(
    sql: string,
    params: SqlValue[] = [],
  ): Promise<{ rowsAffected: number; lastInsertRowId?: number }> {
    const info = this.handle.prepare(sql).run(...params);
    const lastInsertRowId = Number(info.lastInsertRowid);
    return {
      rowsAffected: Number(info.changes),
      ...(Number.isFinite(lastInsertRowId) ? { lastInsertRowId } : {}),
    };
  }

  async query<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.handle.prepare(sql).all(...params) as T[];
  }
}

const opened: MemorySqliteDatabase[] = [];

function newDatabase(): MemorySqliteDatabase {
  const db = new MemorySqliteDatabase();
  opened.push(db);
  return db;
}

afterEach(() => {
  for (const db of opened.splice(0)) {
    try {
      db.handle.close();
    } catch {
      // already closed by the test
    }
  }
});

const BOOK: Omit<BookRow, 'id'> = {
  title: '竖排书',
  author: '作者',
  filePath: 'vertical.epub',
  coverUri: null,
  category: '默认',
  currentChapterIndex: 0,
  scrollOffset: 0,
  isFinished: 0,
  totalChapters: 2,
  contentType: 'NOVEL',
  addedTime: 1,
  lastReadTime: 1,
  sourceId: null,
  comicId: null,
};

function chapter(order: number, content: string, patch: Partial<ChapterRow> = {}): ChapterRow {
  return {
    id: 0,
    bookId: 0,
    chapterOrder: order,
    title: `第 ${String(order + 1)} 章`,
    content,
    startCharIndex: 0,
    endCharIndex: content.length,
    ...patch,
  };
}

async function columnNames(db: SQLiteDatabase, table: string): Promise<string[]> {
  const rows = await db.query<{ name: string }>(`PRAGMA table_info("${table}")`);
  return rows.map((row) => row.name);
}

/** Build the v13 physical schema (pre-`progress`, pre-formatting) and seed legacy rows. */
function createInstalledV13Profile(db: MemorySqliteDatabase): void {
  for (const table of V13_TABLES) {
    db.exec(createTableSql(table));
  }
  db.exec(
    'INSERT INTO "books" ("id","title","author","filePath","coverUri","category","currentChapterIndex",' +
      '"scrollOffset","isFinished","totalChapters","contentType","addedTime","lastReadTime","sourceId","comicId") ' +
      "VALUES (1,'旧书','旧作者','old.txt',NULL,'默认',0,0,0,1,'NOVEL',1,1,NULL,NULL)",
  );
  db.exec(
    'INSERT INTO "chapters" ("id","bookId","chapterOrder","title","content","startCharIndex","endCharIndex") ' +
      "VALUES (1,1,0,'第一章','旧正文',0,3)",
  );
  db.exec(
    'INSERT INTO "highlights" ("id","bookId","chapterIndex","selectedText","note","colorHex","createdTime") ' +
      "VALUES (1,1,0,'旧正文','旧笔记','#7FD8C8',7)",
  );
  db.exec(
    'INSERT INTO "download_tasks" ("id","sourceId","title","author","coverUrl","downloadUrl","format",' +
      '"status","downloadedBytes","totalBytes","filePath","errorMessage","updatedAt") ' +
      "VALUES ('t1','src','任务','作者',NULL,'https://example.com/a.epub','epub','DOWNLOADING',25,100,'downloads/a.epub',NULL,9)",
  );
}

describe('openAppDatabase reaches Room v15 on the real open path', () => {
  it('creates the five reader columns for a fresh profile', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });

    expect(await columnNames(db, 'chapters')).toEqual(
      expect.arrayContaining(['formatting', 'writingMode']),
    );
    expect(await columnNames(db, 'highlights')).toEqual(
      expect.arrayContaining(['startOffset', 'endOffset', 'markStyle']),
    );
  });

  it('upgrades an installed v13 profile, keeping rows and backfilling progress', async () => {
    const db = newDatabase();
    createInstalledV13Profile(db);

    await openAppDatabase({ db });

    expect(await columnNames(db, 'chapters')).toEqual(
      expect.arrayContaining(['formatting', 'writingMode']),
    );
    expect(await columnNames(db, 'highlights')).toEqual(
      expect.arrayContaining(['startOffset', 'endOffset', 'markStyle']),
    );
    expect(await columnNames(db, 'download_tasks')).toContain('progress');

    // Existing rows keep their values; the five new columns are NULL (nullable in 15.json).
    const chapters = await db.query<{ content: string; formatting: string | null; writingMode: string | null }>(
      'SELECT "content","formatting","writingMode" FROM "chapters"',
    );
    expect(chapters).toEqual([{ content: '旧正文', formatting: null, writingMode: null }]);
    const highlights = await db.query<{
      selectedText: string;
      startOffset: number | null;
      endOffset: number | null;
      markStyle: string | null;
    }>('SELECT "selectedText","startOffset","endOffset","markStyle" FROM "highlights"');
    expect(highlights).toEqual([
      { selectedText: '旧正文', startOffset: null, endOffset: null, markStyle: null },
    ]);
    expect(await db.query('SELECT "progress" FROM "download_tasks"')).toEqual([{ progress: 0.25 }]);
  });

  it('repairs a profile whose previous startup stopped midway through 14 → 15', async () => {
    const db = newDatabase();
    createInstalledV13Profile(db);
    // Simulate the interrupted chain: only the first ALTER of MIGRATION_14_15 landed.
    db.exec(MIGRATION_14_15_STATEMENTS[0] as string);

    await openAppDatabase({ db });

    // All five present exactly once (a blind re-run of the chain would have thrown
    // `duplicate column name: formatting` and left the profile unusable).
    const chapterColumns = await columnNames(db, 'chapters');
    expect(chapterColumns.filter((name) => name === 'formatting')).toHaveLength(1);
    expect(chapterColumns).toContain('writingMode');
    const highlightColumns = await columnNames(db, 'highlights');
    for (const name of ['startOffset', 'endOffset', 'markStyle']) {
      expect(highlightColumns).toContain(name);
    }
  });

  it('is idempotent across repeated startup', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });
    await openAppDatabase({ db });
    await openAppDatabase({ db });

    expect((await columnNames(db, 'chapters')).filter((name) => name === 'formatting')).toHaveLength(1);
    expect((await columnNames(db, 'highlights')).filter((name) => name === 'startOffset')).toHaveLength(1);
  });
});

describe('BookRepository persists reader formatting metadata', () => {
  it('round-trips chapter spans + writing mode through the batch insert and every select variant', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(BOOK);

    await repo.insertChapters([
      { ...chapter(0, '第一段正文', { formatting: '0,3,1;3,5,32', writingMode: 'vertical-rl' }), bookId },
      { ...chapter(1, '第二段正文', { formatting: null, writingMode: 'vertical-rl' }), bookId },
    ]);

    const list = await repo.getChaptersListForBook(bookId);
    expect(list.map((row) => [row.formatting, row.writingMode])).toEqual([
      ['0,3,1;3,5,32', 'vertical-rl'],
      [null, 'vertical-rl'],
    ]);

    const byOrders = await repo.getChaptersByOrders(bookId, [1, 0]);
    expect(byOrders.find((row) => row.chapterOrder === 0)?.formatting).toBe('0,3,1;3,5,32');

    // Android `getChaptersMetadataList` selects `writingMode` but forces
    // `NULL as formatting` and `'' as content`.
    const metadata = await repo.getChaptersMetadataList(bookId);
    expect(metadata.map((row) => [row.content, row.formatting, row.writingMode])).toEqual([
      ['', null, 'vertical-rl'],
      ['', null, 'vertical-rl'],
    ]);

    expect(await repo.hasChapterFormatting(bookId)).toBe(true);
  });

  it('keeps formatting through insertBookWithChapters (the import transaction)', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);

    const book = await repo.insertBookWithChapters(BOOK, [
      chapter(0, '甲', { formatting: '0,1,128', writingMode: 'vertical-lr' }),
    ]);

    const [row] = await repo.getChaptersListForBook(book.id as number);
    expect(row).toMatchObject({ formatting: '0,1,128', writingMode: 'vertical-lr' });
  });

  it('setChapterFormatting only back-fills a still-empty row whose text matches', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(BOOK);
    await repo.insertChapters([{ ...chapter(0, '正文', { formatting: null, writingMode: null }), bookId }]);
    const [stored] = await repo.getChaptersListForBook(bookId);

    // Wrong stored text → guarded out (LegacyEpubLayout relies on this).
    await repo.setChapterFormatting(bookId, stored?.id as number, '别的内容', '0,1,1', 'vertical-rl');
    expect((await repo.getChaptersListForBook(bookId))[0]?.formatting).toBeNull();

    await repo.setChapterFormatting(bookId, stored?.id as number, '正文', '0,1,1', 'vertical-rl');
    expect((await repo.getChaptersListForBook(bookId))[0]).toMatchObject({
      formatting: '0,1,1',
      writingMode: 'vertical-rl',
    });

    // Second call must not overwrite the now-populated columns.
    await repo.setChapterFormatting(bookId, stored?.id as number, '正文', '0,2,2', 'horizontal-tb');
    expect((await repo.getChaptersListForBook(bookId))[0]).toMatchObject({
      formatting: '0,1,1',
      writingMode: 'vertical-rl',
    });
  });
});

describe('BookRepository keeps same-text highlights distinguishable', () => {
  it('round-trips startOffset / endOffset / markStyle for two identical selections', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(BOOK);

    const first: HighlightRow = {
      bookId,
      chapterIndex: 0,
      selectedText: '重复',
      note: '第一处',
      colorHex: '#7FD8C8',
      createdTime: 100,
      startOffset: 2,
      endOffset: 4,
      markStyle: 'highlight',
    };
    const second: HighlightRow = {
      ...first,
      note: '第二处',
      createdTime: 200,
      startOffset: 9,
      endOffset: 11,
      markStyle: 'underline',
    };
    await repo.insertHighlight(first);
    await repo.insertHighlight(second);

    const rows = await repo.getHighlightsForBook(bookId);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual(expect.objectContaining({ note: '第一处', startOffset: 2, endOffset: 4, markStyle: 'highlight' }));
    expect(rows).toContainEqual(expect.objectContaining({ note: '第二处', startOffset: 9, endOffset: 11, markStyle: 'underline' }));
    // Same string, different offsets — the disambiguation the reader uses.
    expect(rows.every((row) => row.selectedText === '重复')).toBe(true);
  });

  it('writes NULL offsets for legacy highlights created before v15', async () => {
    const db = newDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(BOOK);

    await repo.insertHighlight({
      bookId,
      chapterIndex: 0,
      selectedText: '纯文本',
      note: '',
      colorHex: '#7FD8C8',
      createdTime: 1,
    });

    expect(await repo.getHighlightsForBook(bookId)).toEqual([
      {
        id: 1,
        bookId,
        chapterIndex: 0,
        selectedText: '纯文本',
        note: '',
        colorHex: '#7FD8C8',
        createdTime: 1,
        startOffset: null,
        endOffset: null,
        markStyle: null,
      },
    ]);
  });
});
