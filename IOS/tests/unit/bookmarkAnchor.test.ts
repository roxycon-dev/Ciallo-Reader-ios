import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { zipSync, unzipSync, strFromU8, strToU8 } from 'fflate';
import type { SQLiteDatabase, SqlValue } from '@platform/interfaces';
import { openAppDatabase } from '@core/db/openDatabase';
import { TABLES, createTableSql } from '@core/db/schemaV15';
import { BookRepository } from '@core/library/bookRepository';
import { bookmarkAnchor, bookmarkSourceOffset } from '@core/library/bookmarkAnchor';
import { BackupService } from '@core/backup/backupService';
import { SETTINGS_TABLE_SQL, SettingsRepository } from '@core/settings/settingsRepository';
import { restoreImportUndo, snapshotImportUndo, validateImportUndo } from '@core/transfer/importJournal';
import { restoreSnapshotRows, snapshotRows } from '@core/transfer/archiveJournalRows';
import { TransferUndoJournal, type PendingImportUndo } from '@core/transfer/undoJournal';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { exportPortableRows } from '@core/transfer/archiveExporter';
import { ArchiveDatabaseRows, RelatedArchiveRows } from '@core/transfer/archiveDatabaseRows';
import { parsePortableRow } from '@core/transfer/portableFormat';

const content = '开头\n重复片段\n重复片段';
const anchor = bookmarkAnchor(content, content.lastIndexOf('重复片段'))!;
const legacy = { bookId: 1, chapterIndex: 0, title: '第一章', snippet: '开头', scrollOffset: 42, createdTime: 77 };
const keys = ['id', ...Object.keys(legacy)].sort();
const cases = [
  ['new', anchor],
  ['legacy', undefined],
  ['invalid', { ...anchor, rawTextOffset: -5 }],
  ['invalid hash', { ...anchor, rawTextHash: 'bad' }],
] as const;

function sqlite(): SQLiteDatabase {
  const db = new DatabaseSync(':memory:');
  const adapter: SQLiteDatabase = {
    open: async () => {},
    close: async () => db.close(),
    query: async <T>(sql: string, params: SqlValue[] = []) => db.prepare(sql).all(...params) as T[],
    execute: async (sql, params = []) => {
      const result = db.prepare(sql).run(...params);
      return { rowsAffected: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    transaction: async operation => {
      db.exec('BEGIN');
      try {
        const value = await operation(adapter);
        db.exec('COMMIT');
        return value;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return adapter;
}
async function seed(db: SQLiteDatabase) {
  await openAppDatabase({ db });
  await db.execute('INSERT INTO books (id,title,author,filePath,coverUri,category,currentChapterIndex,scrollOffset,isFinished,totalChapters,contentType,addedTime,lastReadTime,sourceId,comicId) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [1,'验收','作者','book.txt',null,'默认',0,42,0,1,'NOVEL',1,2,null,null]);
  await db.execute('INSERT INTO chapters (id,bookId,chapterOrder,title,content,startCharIndex,endCharIndex) VALUES (?,?,?,?,?,?,?)',
    [1,1,0,'第一章',content,0,content.length]);
  const repo = new BookRepository(db);
  await repo.addBookmark({ ...legacy, ...anchor });
  return repo;
}

describe('local reading anchors', () => {
  it('resumes an uncommitted legacy undo exactly once at startup', async () => {
    const db = sqlite();
    try {
      const repo = await seed(db);
      await db.execute(SETTINGS_TABLE_SQL);
      await db.execute('ALTER TABLE bookmarks DROP COLUMN rawTextHash');
      await db.execute('ALTER TABLE bookmarks DROP COLUMN rawTextOffset');
      await snapshotImportUndo(db);
      await db.execute('DELETE FROM bookmarks');
      const id = '01234567-89ab-cdef-0123-456789abcdef';
      const snapshot = { version: 1 as const, id, stageId: crypto.randomUUID(), keepUndo: true, createdAt: 1, settings: {} };
      let pending: PendingImportUndo | null = { version: 1, snapshot, operationId: crypto.randomUUID() };
      await db.execute('INSERT INTO transfer_receipts(packageId,importedAt) VALUES (?,42)', ['undo-snapshot:' + id]);
      const events: string[] = [];
      const journal = new TransferUndoJournal(db, {
        pending: async () => pending, available: async () => snapshot,
        begin: async () => { throw Error('unexpected new undo'); },
        restore: async () => { events.push('files'); },
        finish: async () => { events.push('finish'); pending = null; },
      }, { snapshot: () => ({}), restore: () => { events.push('settings'); } });
      await openAppDatabase({ db });
      await journal.recover();
      await openAppDatabase({ db });
      await journal.recover();
      expect(events).toEqual(['files','settings','finish']);
      expect(await db.query('SELECT * FROM transfer_receipts')).toHaveLength(0);
      expect(await repo.getBookmarks(1)).toMatchObject([{...legacy,rawTextOffset:null,rawTextHash:null}]);
    } finally { await db.close(); }
  });
  it('upgrades an existing seven-column undo, not an unrelated or incompatible layout', async () => {
    const db = sqlite();
    try {
      const repo = await seed(db);
      await db.execute(SETTINGS_TABLE_SQL);
      await db.execute('ALTER TABLE bookmarks DROP COLUMN rawTextHash');
      await db.execute('ALTER TABLE bookmarks DROP COLUMN rawTextOffset');
      await snapshotImportUndo(db);
      await db.execute('DELETE FROM bookmarks');
      await db.execute("INSERT INTO transfer_receipts(packageId,importedAt) VALUES ('undo-snapshot:pending',42)");
      await openAppDatabase({ db }); await openAppDatabase({ db });
      expect(await db.query('SELECT * FROM transfer_receipts')).toMatchObject([{packageId:'undo-snapshot:pending',importedAt:42}]);
      await restoreImportUndo(db);
      expect(await repo.getBookmarks(1)).toMatchObject([{...legacy,rawTextOffset:null,rawTextHash:null}]);
      await db.execute('ALTER TABLE _ciallo_undo_bookmarks DROP COLUMN rawTextHash');
      await db.execute('ALTER TABLE _ciallo_undo_bookmarks RENAME COLUMN title TO differentTitle');
      await openAppDatabase({ db });
      expect(await db.query('PRAGMA table_info("_ciallo_undo_bookmarks")')).toHaveLength(8);
      await expect(validateImportUndo(db)).rejects.toThrow('回退快照缺失或版本不兼容');
      expect(await repo.getBookmarks(1)).toHaveLength(1);
    } finally { await db.close(); }
  });
  it('preserves new anchors in both local undo and NDJSON journal snapshots', async () => {
    const db = sqlite();
    try {
      const repo = await seed(db);
      await db.execute(SETTINGS_TABLE_SQL);
      await snapshotImportUndo(db);
      await db.execute('DELETE FROM bookmarks');
      await restoreImportUndo(db);
      expect(await repo.getBookmarks(1)).toMatchObject([{...legacy,...anchor}]);
      const journal = await snapshotRows(db);
      await db.execute('DELETE FROM bookmarks');
      await restoreSnapshotRows(db, journal);
      expect(await repo.getBookmarks(1)).toMatchObject([{...legacy,...anchor}]);
    } finally { await db.close(); }
  });
  it('repairs a partial migration once; old offsets and unchanged rows survive', async () => {
    const db = sqlite();
    try {
      await db.execute(createTableSql(TABLES.find(t => t.name === 'bookmarks')!));
      await db.execute('INSERT INTO bookmarks VALUES (1,1,0,42,?,?,77)', ['第一章','开头']);
      await db.execute('ALTER TABLE bookmarks ADD COLUMN rawTextOffset INTEGER');
      await openAppDatabase({ db }); await openAppDatabase({ db });
      const repo = new BookRepository(db);
      expect(await repo.getBookmarks(1)).toMatchObject([{ ...legacy, rawTextOffset: null, rawTextHash: null }]);
      await repo.addBookmark({ ...legacy, ...anchor });
      expect(await repo.getBookmarks(1)).toMatchObject([{ ...legacy, ...anchor }]);
      await repo.addBookmark(legacy);
      expect(await repo.getBookmarks(1)).toMatchObject([{ ...legacy, rawTextOffset: null, rawTextHash: null }]);
    } finally { await db.close(); }
  });
  it('rejects stale or invalid offsets even if the original text repeats', () => {
    expect(bookmarkSourceOffset(content, anchor)).toBe(content.lastIndexOf('重复片段'));
    expect(bookmarkSourceOffset('变化' + content, anchor)).toBeNull();
    for (const rawTextOffset of [-1, content.length + 1, NaN, 0.5, 2 ** 32, '8']) {
      expect(bookmarkSourceOffset(content, { ...anchor, rawTextOffset })).toBeNull();
    }
  });
  it.each(cases)('portable v2: %s', async (kind, value) => {
    const db = sqlite();
    try {
      const repo = await seed(db);
      let rows = '';
      await exportPortableRows(db, '01234567-89ab-cdef-0123-456789abcdef', { categories:['BOOKS','ANNOTATIONS'], protectedAuthorized:false }, {
        exportRow: async row => row, exportBody: async body => body, original: async () => null,
        directoryIdentity: async () => null, hash: async () => null,
      }, async (text) => { rows += text; });
      const line = rows.trim().split('\n').find(s => JSON.parse(s).table === 'bookmarks')!;
      const envelope = JSON.parse(line);
      expect(Object.keys(envelope.row).sort()).toEqual(keys);
      expect(envelope.bookmarkAnchor).toEqual(anchor);
      await db.execute('DELETE FROM bookmarks');
      const restored = parsePortableRow(JSON.stringify({ ...envelope, bookmarkAnchor: value }));
      const related = new RelatedArchiveRows(new ArchiveDatabaseRows(db), new Map([[1,1]]), new Map(), new Map());
      await related.merge(restored);
      expect(await repo.getBookmarks(1)).toMatchObject([{...legacy, ...(kind === 'new' ? anchor : {rawTextOffset:null, rawTextHash:null})}]);
      expect(() => parsePortableRow(JSON.stringify({ ...envelope, row: { ...envelope.row, rawTextOffset: 3 } }))).toThrow();
    } finally { await db.close(); }
  });
  it.each(cases)('legacy backup JSON / ZIP: %s', async (kind, value) => {
    const db = sqlite();
    try {
      const repo = await seed(db);
      const fs = new MemoryFileSystem();
      const backup = new BackupService(db, fs, new SettingsRepository(db));
      await backup.exportBackup('test.json');
      const payload = JSON.parse(strFromU8(await fs.readFile('test.json')));
      const zip = unzipSync(Buffer.from(payload.archive, 'base64'));
      const lines = strFromU8(zip['database.rows']!).trimEnd().split('\n');
      const index = lines.findIndex(line => JSON.parse(line).table === 'bookmarks');
      const envelope = JSON.parse(lines[index]!);
      expect(Object.keys(envelope.row).sort()).toEqual(keys);
      expect(envelope.bookmarkAnchor).toEqual(anchor);
      lines[index] = JSON.stringify({ ...envelope, bookmarkAnchor: value });
      zip['database.rows'] = strToU8(lines.join('\n') + '\n');
      payload.archive = Buffer.from(zipSync(zip)).toString('base64');
      await fs.writeFile('test.json', strToU8(JSON.stringify(payload)));
      await db.execute('DELETE FROM bookmarks');
      await backup.importBackup('test.json');
      expect(await repo.getBookmarks(1)).toMatchObject([{...legacy, ...(kind === 'new' ? anchor : {rawTextOffset:null, rawTextHash:null})}]);
    } finally { await db.close(); }
  });
});
