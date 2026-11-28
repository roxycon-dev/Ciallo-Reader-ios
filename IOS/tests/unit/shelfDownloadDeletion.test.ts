import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTableSql, TABLES } from '@core/db/schemaV15';
import { DownloadTaskRepository, type DownloadTaskRecord } from '@core/download/downloadTaskRepository';
import { BookRepository } from '@core/library/bookRepository';
import { createAsyncBookRepositoryFileSystem } from '@core/library/bookRepositoryDisk';
import { createBookDeletionDownloadGuard } from '@core/library/libraryRuntime';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import type { SqlValue } from '@platform/interfaces';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { MemorySqlite } from '../port/data/support/androidSqlite';

const databases: MemorySqlite[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

function createDatabase(events: string[]) {
  const sqlite = MemorySqlite.open();
  databases.push(sqlite);
  for (const table of TABLES) sqlite.exec(createTableSql(table));
  type Params = Parameters<MemorySqlite['execute']>[1];
  return withExclusiveDatabase({
    open: async () => {},
    close: async () => {},
    async execute(sql: string, params?: SqlValue[]) {
      if (sql.startsWith('DELETE FROM books')) events.push('delete rows');
      const result = await sqlite.execute(sql, params as Params);
      if (sql === 'COMMIT') events.push('commit rows');
      return result;
    },
    query: <T>(sql: string, params?: SqlValue[]) => sqlite.query<T>(sql, params as Params),
  });
}

async function fixture(events: string[]) {
  const db = createDatabase(events);
  const repo = new BookRepository(db);
  const tasks = new DownloadTaskRepository(db);
  const files = new MemoryFileSystem();
  const deleteFile = files.delete.bind(files);
  vi.spyOn(files, 'delete').mockImplementation((path) => {
    if (path.endsWith('/page.png')) events.push('delete file');
    return deleteFile(path);
  });
  const fs = createAsyncBookRepositoryFileSystem(files);
  const directory = `comics_${'e'.repeat(64)}`;
  const page = `${directory}/page.png`;
  const otherPath = 'downloads/other.txt';
  await files.writeFile(page, Uint8Array.of(1, 2));
  await files.writeFile(otherPath, Uint8Array.of(3));

  const draft = {
    title: '书架测试', author: '', filePath: directory, coverUri: null, category: '默认',
    currentChapterIndex: 0, scrollOffset: 0, isFinished: 0, totalChapters: 1,
    contentType: 'COMIC', addedTime: 1, lastReadTime: 1, sourceId: 'fixture', comicId: 'fixture-book',
  };
  const book = { ...draft, id: await repo.insertBook(draft) };
  const other = await repo.insertBook({ ...draft, title: '独立书籍', filePath: otherPath, contentType: 'TXT', comicId: null });
  const task: DownloadTaskRecord = {
    id: 'matched-novel', sourceId: 'fixture', title: draft.title, author: '', coverUrl: null,
    filePath: directory, downloadUrl: 'https://fixture.test/book.txt', format: 'txt', status: 'PAUSED',
    downloadedBytes: 6, totalBytes: 10, errorMessage: null, updatedAt: 1, progress: 0.6,
  };
  await tasks.insertTask(task);
  await tasks.insertTask({ ...task, id: 'matched-comic', format: 'comic', status: 'COMPLETED' });
  await tasks.insertTask({ ...task, id: 'unrelated', filePath: otherPath, status: 'DOWNLOADING' });
  await db.execute('INSERT INTO reading_records (bookId,bookTitle,dateStr,durationSeconds) VALUES (?,?,?,?)', [book.id, book.title, '2026-11-27', 10]);
  return { db, repo, tasks, fs, book, other, page, otherPath };
}

const withComicControl = <T>(operation: () => Promise<T>): Promise<T> => operation();

describe('shelf deletion through the production download guard', () => {
  it('waits for the matching download writers and preserves unrelated content and history', async () => {
    const events: string[] = [];
    const { db, repo, tasks, fs, book, other, page, otherPath } = await fixture(events);
    let releaseWriter!: () => void;
    const draining = new Promise<void>((resolve) => { releaseWriter = resolve; });
    const stopNovels = vi.fn(async (_ids: readonly string[]) => { events.push('stop novel'); });
    const stopComics = vi.fn(async (_path: string) => { events.push('stop comic'); await draining; });
    const guard = createBookDeletionDownloadGuard(() => ({
      novelDownloads: { stopTasksForBookDeletionLocked: stopNovels },
      comicDownloads: { withControlLock: withComicControl, removeForDirectoryLocked: stopComics },
    }));

    const deletion = repo.deleteBook(book, { fs, withDeletionDownloads: guard });
    try {
      await vi.waitFor(() => expect(events).toEqual(['stop novel', 'stop comic']));
      expect(await repo.getBook(book.id)).not.toBeNull();
      expect(await fs.exists(page)).toBe(true);
    } finally {
      releaseWriter();
      await deletion;
    }

    expect(stopNovels).toHaveBeenCalledExactlyOnceWith(['matched-novel']);
    expect(stopComics).toHaveBeenCalledExactlyOnceWith(book.filePath);
    expect(events).toEqual(['stop novel', 'stop comic', 'delete rows', 'commit rows', 'delete file']);
    expect(await repo.getBook(book.id)).toBeNull();
    expect(await fs.exists(page)).toBe(false);
    expect(await repo.getBook(other)).not.toBeNull();
    expect(await fs.exists(otherPath)).toBe(true);
    expect(await tasks.getTask('unrelated')).toMatchObject({ status: 'DOWNLOADING' });
    expect(await tasks.getTask('matched-novel')).toMatchObject({ status: 'PAUSED', progress: 0.6 });
    expect(await tasks.getTask('matched-comic')).toMatchObject({ status: 'COMPLETED' });
    expect(await db.query('SELECT bookId, durationSeconds FROM reading_records')).toEqual([{ bookId: null, durationSeconds: 10 }]);
  });

  it('preserves the book and its file if a writer cannot stop and allows a retry', async () => {
    const events: string[] = [];
    const { repo, fs, book, page } = await fixture(events);
    const stop = vi.fn(async (_path: string) => {}).mockRejectedValueOnce(new Error('download still writing'));
    const guard = createBookDeletionDownloadGuard(() => ({
      comicDownloads: { withControlLock: withComicControl, removeForDirectoryLocked: stop },
    }));

    const deps = { fs, withDeletionDownloads: guard };
    await expect(repo.deleteBook(book, deps)).rejects.toThrow('download still writing');
    expect(await repo.getBook(book.id)).not.toBeNull();
    expect(await fs.exists(page)).toBe(true);
    expect(events).toEqual([]);

    await repo.deleteBook(book, deps);
    expect(await repo.getBook(book.id)).toBeNull();
    expect(await fs.exists(page)).toBe(false);
    expect(events).toEqual(['delete rows', 'commit rows', 'delete file']);
  });
});
