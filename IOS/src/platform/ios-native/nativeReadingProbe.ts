import { CapacitorSQLite } from '@capacitor-community/sqlite';
import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository } from '@core/library/bookRepository';
import type { FileSystemApi, SQLiteDatabase } from '@platform/interfaces';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import { importLocalBook } from '@platform/localBookImport';
import readingFixture from '../../../parity/fixtures/readingRoundTrip.txt?raw';
import { CapacitorSqliteDatabase } from './capacitorDb';

function probeDatabase(name: string): SQLiteDatabase {
  const db = withExclusiveDatabase(new CapacitorSqliteDatabase(false));
  return {
    open: () => db.open({ name }),
    close: db.close,
    execute: db.execute,
    query: db.query,
    transaction: db.transaction,
  };
}

/** The same app schema, importer and repository run on an isolated native SQLite file. */
export async function probeNativeReading(files: FileSystemApi, nonce: string): Promise<void> {
  const name = `ciallo_ci_reading_${nonce}`;
  const writeDatabase = probeDatabase(name);
  const readDatabase = probeDatabase(name);
  let connection = writeDatabase;
  let bookPath: string | undefined;
  try {
    await openAppDatabase({ db: writeDatabase });
    const writer = new BookRepository({ db: writeDatabase });
    const book = await importLocalBook(
      { name: '双端阅读验收.txt', mime: 'text/plain', bytes: new TextEncoder().encode(readingFixture) },
      writer,
      files,
    );
    bookPath = book.filePath ?? undefined;
    if (book.id === undefined || book.filePath === null || book.totalChapters !== 2) {
      throw new Error('Real TXT did not import two chapters');
    }
    await writer.updateBookProgress(book.id, 1, 4, false);
    await writer.upsertBookmark({
      bookId: book.id,
      chapterIndex: 1,
      scrollOffset: 4,
      title: '第二章 出发',
      snippet: '这是第二章的真实内容。',
      createdTime: Date.now(),
    });
    await writeDatabase.close();

    connection = readDatabase;
    await openAppDatabase({ db: readDatabase });
    const reader = new BookRepository({ db: readDatabase });
    const [restored, chapter, bytes, bookmarks] = await Promise.all([
      reader.getBookByFilePath(book.filePath),
      reader.getChaptersByOrders(book.id, [1]),
      files.readFile(book.filePath),
      reader.getBookmarksForBook(book.id),
    ]);
    if (restored?.id !== book.id || restored.currentChapterIndex !== 1 || restored.scrollOffset !== 4) {
      throw new Error('The book or reading position did not survive reopening native SQLite');
    }
    if (!chapter[0]?.content.includes('这是第二章的真实内容。') || new TextDecoder().decode(bytes) !== readingFixture) {
      throw new Error('Native chapter content or the imported file changed after reopen');
    }
    if (bookmarks.length !== 1 || bookmarks[0]?.chapterIndex !== 1 || bookmarks[0].scrollOffset !== 4) {
      throw new Error('Native bookmark did not survive reopening SQLite');
    }
  } finally {
    try {
      await connection.open({ name });
      await CapacitorSQLite.deleteDatabase({ database: name });
    } finally {
      await connection.close();
      if (bookPath !== undefined) await files.delete(bookPath);
    }
  }
}
