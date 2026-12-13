import { afterEach, describe, expect, it } from 'vitest';
import { createV12Database, type MemorySqlite } from '../port/data/support/androidSqlite';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository } from '@core/library/bookRepository';
import { PreferencesManager, SettingsRepository } from '@core/settings/settingsRepository';
import { PrivacyService } from '@core/privacy/privacyService';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import { ReadingStatisticsWriter } from '@core/reader/readingStatisticsWriter';
import { ReadingRecordMetadata, ReadingRecordResolver } from '@core/library/libraryReadingRecords';
import { SourceSearchCoordinator } from '@core/library/librarySearchCoordinator';
import { SecureStoreRecordMetadataPrefs } from '@platform/web/platformAdapters';
import { createSearchBook } from '@core/source/searchBook';
import { contentMutationGate } from '@core/library/contentMutationGate';

const realDatabases: MemorySqlite[] = [];
afterEach(() => { for (const db of realDatabases.splice(0)) db.close(); });
async function createSetup(real: boolean) {
  const preview = new InMemorySqliteDatabase();
  if (!real) await openAppDatabase({ db: preview });
  const db = real ? createV12Database() : preview;
  if (real) realDatabases.push(db as MemorySqlite);
  const settings = new SettingsRepository(db), prefs = new PreferencesManager(settings), repo = new BookRepository(db), privacy = new PrivacyService(new MemorySecureStore());
  const bookId = await repo.insertBook({ title: '整本书名', author: '', filePath: '', coverUri: '', category: '私密', currentChapterIndex: 0, scrollOffset: 0, isFinished: 0, totalChapters: 1, contentType: 'NOVEL', addedTime: 0, lastReadTime: 0, sourceId: null, comicId: null });
  const secure = new MemorySecureStore();
  const metadata = new ReadingRecordMetadata(new SecureStoreRecordMetadataPrefs(secure));
  const identity = { bookId, title: '整本书名' }, writer = new ReadingStatisticsWriter(repo, prefs, privacy, metadata);
  return { db, settings, prefs, repo, privacy, identity, writer, secure };
}
describe.each(['preview', 'real SQLite'])('production reading statistics writes in %s', (kind) => {
  const setup = () => createSetup(kind === 'real SQLite');
  it('serializes flushes, splits at local midnight and keeps sessions from doubling totals', async () => {
    const { repo, prefs, identity, writer } = await setup();
    const end = new Date(2026, 9, 29, 0, 0, 10).getTime();
    await Promise.all([writer.recordTime(identity, 20, end), writer.recordTime(identity, 5, end)]);
    expect(await repo.recordedSecondsForDate('2026-10-28')).toBe(10); expect(await repo.recordedSecondsForDate('2026-10-29')).toBe(15);
    await writer.recordSession(identity, { bookId: null, bookTitle: '错误章节名', dateStr: '', startTimeMs: end - 20_000, endTimeMs: end, durationSeconds: 20, startHour: 0 });
    const sessions = await repo.getAllReadingSessionsFlow(); expect(sessions).toHaveLength(2); expect(sessions.every((row) => row.bookTitle === identity.title && row.bookId === identity.bookId)).toBe(true);
    expect(await repo.totalRecordedSeconds()).toBe(25); expect(await prefs.totalReadTimeSeconds()).toBe(25);
  });
  it('resolves the original same-title sources offline on a cold statistics visit, even across midnight', async () => {
    const { db, writer, secure } = await setup();
    const title = '同名小说';
    const first = createSearchBook({ id: 'first', sourceId: 'A', title, author: '甲' });
    const second = createSearchBook({ id: 'search-hit', comicId: 'second', sourceId: 'B', title, author: '乙' });
    await writer.recordTime({ bookId: null, title, onlineBook: first }, 20, new Date(2026, 9, 28, 12).getTime());
    await writer.recordTime({ bookId: null, title, onlineBook: second }, 20, new Date(2026, 9, 30, 0, 0, 10).getTime());

    const repo = new BookRepository(db);
    const metadata = new ReadingRecordMetadata(new SecureStoreRecordMetadataPrefs(secure));
    const resolver = new ReadingRecordResolver(new SourceSearchCoordinator());
    const rows = await repo.getAllReadingRecordsFlow();
    const records = rows.map((row) => ({ ...row, id: row.id! }));
    const result = new Map<number, string>();
    await resolver.resolve(records, [], [
      { title, sourceId: 'unrelated', comicId: 'wrong', author: '丙', coverUrl: null, localThumbPath: null },
    ], [], (record) => metadata.find(record), (record, book) => result.set(record.id, book.sourceId + ':' + book.id));
    expect(records.map((record) => [record.dateStr, result.get(record.id)]).sort()).toEqual([
      ['2026-10-28', 'A:first'], ['2026-10-29', 'B:second'], ['2026-10-30', 'B:second'],
    ]);
    expect(await repo.totalRecordedSeconds()).toBe(40);
  });

  it('keeps the local destination by record ID after the shelf entry is removed', async () => {
    const { writer, identity, repo, secure } = await setup();
    const book = (await repo.getBook(identity.bookId))!;
    await repo.updateBook({ ...book, sourceId: 'original', comicId: 'downloaded' });
    await writer.recordTime(identity, 12);
    await repo.deleteBookDb(book);
    const record = (await repo.getAllReadingRecordsFlow())[0]!;
    expect(record.bookId).toBeNull();
    const metadata = new ReadingRecordMetadata(new SecureStoreRecordMetadataPrefs(secure));
    expect(await metadata.find({ ...record, id: record.id! })).toMatchObject({ sourceId: 'original', id: 'downloaded' });
  });

  it('does not write records, destinations or sessions for incognito or a protected category, including after unlock', async () => {
    const { settings, repo, privacy, writer, identity, secure } = await setup();
    const writes: string[] = [];
    secure.set = async (key) => { writes.push(key); };
    await repo.insertCategory('私密', 1); await privacy.enable('123456'); await privacy.unlockCategory(1, '123456');
    await writer.recordTime(identity, 10); expect(await repo.totalRecordedSeconds()).toBe(0);
    await settings.setBoolean('incognito_browsing_enabled', true); await privacy.disable('123456');
    const onlineBook = createSearchBook({ id: 'private', title: '在线书籍', sourceId: 'B', author: '乙' });
    await writer.recordTime({ bookId: null, title: onlineBook.title, onlineBook }, 20);
    expect(writes).toEqual([]);
    const end = Date.now(); await writer.recordSession(identity, { ...identity, bookTitle: identity.title, dateStr: '', startTimeMs: end - 10_000, endTimeMs: end, durationSeconds: 10, startHour: 12 });
    expect(await repo.totalRecordedSeconds()).toBe(0); expect(await repo.getAllReadingSessionsFlow()).toEqual([]);
  });
  it('matches Android same-day aggregation: retain one total and the last actual destination', async () => {
    const { repo, writer, secure } = await setup();
    const title = '同名小说', end = new Date(2026, 9, 30, 13).getTime();
    for (const sourceId of ['A', 'B']) {
      const onlineBook = createSearchBook({ id: sourceId + '1', title, sourceId, author: '' });
      await writer.recordTime({ bookId: null, title, onlineBook }, 5, end);
    }
    const records = await repo.getAllReadingRecordsFlow();
    expect(records).toHaveLength(1);
    const record = records[0]!;
    expect(record.durationSeconds).toBe(10);
    const metadata = new ReadingRecordMetadata(new SecureStoreRecordMetadataPrefs(secure));
    expect(await metadata.find({ ...record, id: record.id! })).toMatchObject({ sourceId: 'B', id: 'B1' });
  });

  it('keeps committed seconds when the destination cache is unavailable', async () => {
    const { repo, writer, secure, identity, prefs } = await setup();
    secure.set = async () => { throw new Error('unavailable'); };
    await writer.recordTime(identity, 5);
    expect(await repo.totalRecordedSeconds()).toBe(5);
    expect(await prefs.totalReadTimeSeconds()).toBe(5);
  });

  it('drops queued writes after an import or clear invalidates the content epoch', async () => {
    const { repo, writer, identity, secure } = await setup();
    const task = writer.recordTime(identity, 5); contentMutationGate.invalidatePendingWrites(); await task;
    expect(await repo.totalRecordedSeconds()).toBe(0);
    expect(await secure.get(ReadingRecordMetadata.key(identity.bookId, identity.title))).toBeNull();
  });
  it('queues a session behind an active import transaction', async () => {
    const { db, repo, identity } = await setup(); let pending!: Promise<void>;
    const end = Date.now();
    await contentMutationGate.mutex.withLock(async () => { await db.execute('BEGIN'); pending = repo.addReadingSession({ ...identity, bookTitle: identity.title, dateStr: '', startTimeMs: end - 5000, endTimeMs: end, durationSeconds: 5, startHour: 12 }); await Promise.resolve(); await db.execute('COMMIT'); });
    await pending; expect(await repo.getAllReadingSessionsFlow()).toHaveLength(1);
  });
});
