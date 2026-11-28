import { afterEach, describe, expect, it } from 'vitest';
import { createV12Database, type MemorySqlite } from '../port/data/support/androidSqlite';
import { openAppDatabase } from '@core/db/openDatabase';
import type { DatabaseLike } from '@core/library/bookRepository';
import { ArchiveDatabaseRows } from '@core/transfer/archiveDatabaseRows';
import { tableRows } from '@core/transfer/archiveExporter';
import { localBookChapters } from '@core/transfer/chapterIndex';
import { TransferStagingRows } from '@core/transfer/stagingRows';
import { archiveTables, type PortableEnvelope, type PortableRow } from '@core/transfer/portableFormat';
const databases: MemorySqlite[] = [], id = '01234567-89ab-cdef-0123-456789abcdef';
afterEach(() => { for (const database of databases.splice(0)) database.close(); });
const book = { id: 1, title: '分批测试', author: '', filePath: '', coverUri: null, category: '默认', currentChapterIndex: 0, scrollOffset: 0, isFinished: 0, totalChapters: 600, contentType: 'NOVEL', addedTime: 0, lastReadTime: 0, sourceId: null, comicId: null };
/** Every portable chapter column, so an export that silently drops a v15 field fails. */
const chapterColumns = archiveTables.get('chapters')!.columns.map((column) => column.name);
const layout = (order: number) => ({ formatting: `0,${order % 5},1`, writingMode: order % 2 ? 'vertical-lr' : 'vertical-rl' });
async function setup() {
  const database = createV12Database(); databases.push(database); const fullReads: string[] = [];
  // An installed v12 profile is only ever exported after `openAppDatabase` ran on
  // startup: it creates the v13 journals/index and adds the v14→v15 chapter
  // columns (`formatting`, `writingMode`). `tableRows` projects its column list
  // from schema v15, so the fixture must reach v15 the same way real installs do
  // instead of stubbing a shape the app can never observe.
  await openAppDatabase({ db: { open: async () => {}, close: async () => {}, execute: (sql, params) => database.execute(sql, params as (string | number | null)[]), query: (sql, params) => database.query(sql, params as (string | number | null)[]) } });
  expect((await database.query<{ name: string }>('PRAGMA table_info("chapters")')).map((column) => column.name)).toEqual(expect.arrayContaining(['formatting', 'writingMode']));
  const db: DatabaseLike = { execute: (sql, values) => database.execute(sql, values), query: async <T>(sql: string, values?: (string | number | null)[]) => {
    const rows = await database.query<T>(sql, values);
    expect(new TextEncoder().encode(JSON.stringify(rows)).length).toBeLessThan(2 * 1024 * 1024);
    if (sql.startsWith('SELECT id,chapterOrder,title,content') || sql.startsWith('SELECT chapterOrder,ordinal,envelope') || sql.startsWith('SELECT rowid AS _transferRowid')) fullReads.push(sql);
    return rows;
  } };
  return { database, db, writer: new ArchiveDatabaseRows(db), fullReads };
}
/** A complete portable chapter row: content plus the v15 layout spans. */
const chapterRow = (order: number) => ({ id: order + 1, bookId: 1, chapterOrder: order, title: `章${order}`, content: '正文'.repeat(20), startCharIndex: 0, endCharIndex: 40, ...layout(order) });
describe('bounded SQLite bridge paging for large portable libraries', () => {
  it('moves 600 small chapters in full batches while retaining every ordered row', async () => {
    const fixture = await setup(); await fixture.writer.insert('books', book);
    // Insert backwards with ids that follow insertion order, so rowid order is the
    // reverse of chapter order: the export must page rowid-wise, and the staging
    // reader must re-sort while still reading in bounded pages.
    for (let order = 599; order >= 0; order--) await fixture.writer.insert('chapters', { ...chapterRow(order), id: 600 - order });
    const expected = new Map(Array.from({ length: 600 }, (_, order) => [order, { ...chapterRow(order), id: 600 - order }]));
    const local: number[] = []; for await (const row of localBookChapters(fixture.db, 1)) local.push(row.chapterOrder);
    expect(local).toEqual(Array.from({ length: 600 }, (_, order) => order)); expect(fixture.fullReads.length).toBeLessThan(10);
    fixture.fullReads.length = 0; const exported: PortableRow[] = []; for await (const row of tableRows(fixture.db, 'chapters')) exported.push(row);
    expect(exported).toHaveLength(600); expect(fixture.fullReads.length).toBeLessThan(10);
    expect(exported.map((row) => row.chapterOrder)).toEqual(Array.from({ length: 600 }, (_, index) => 599 - index));
    for (const row of exported) { expect(Object.keys(row).sort()).toEqual([...chapterColumns].sort()); expect(row).toEqual(expected.get(row.chapterOrder as number)!); }
    async function* source(): AsyncGenerator<PortableEnvelope> { yield { table: 'books', row: book }; for await (const row of tableRows(fixture.db, 'chapters')) yield { table: 'chapters', row }; }
    const staging = new TransferStagingRows(fixture.db, id); await staging.build(source()); fixture.fullReads.length = 0;
    const incoming: PortableRow[] = []; for await (const { row } of staging.chapters(1)) incoming.push(row);
    expect(incoming.map((row) => row.chapterOrder)).toEqual(local);
    expect(incoming).toEqual([...exported].sort((left, right) => (left.chapterOrder as number) - (right.chapterOrder as number)));
    expect(fixture.fullReads.length).toBeLessThan(10); await staging.dispose();
  });
  it('reduces each batch to one large Unicode chapter without truncating its bytes', async () => {
    const fixture = await setup(), body = '文'.repeat(240000); await fixture.writer.insert('books', book);
    for (let order = 0; order < 4; order++) await fixture.writer.insert('chapters', { ...chapterRow(order), content: body, endCharIndex: body.length });
    let count = 0; for await (const chapter of localBookChapters(fixture.db, 1)) { expect(chapter.content).toBe(body); count++; }
    expect(count).toBe(4); expect(fixture.fullReads).toHaveLength(4);
    const exported: PortableRow[] = []; for await (const row of tableRows(fixture.db, 'chapters')) exported.push(row);
    // The layout columns survive beside a body that alone exhausts a whole batch.
    expect(exported.map((row) => [row.id, row.content, row.formatting, row.writingMode])).toEqual([0, 1, 2, 3].map((order) => [order + 1, body, `0,${order % 5},1`, order % 2 ? 'vertical-lr' : 'vertical-rl']));
  });
  it('rejects an oversized legacy body using metadata before it crosses the native bridge', async () => {
    const fixture = await setup(); await fixture.writer.insert('chapters', { id: 1, bookId: 1, chapterOrder: 0, title: '超大旧章节', content: 'x'.repeat(2 * 1024 * 1024 + 1), startCharIndex: 0, endCharIndex: 1 });
    const read = async () => { for await (const chapter of localBookChapters(fixture.db, 1)) void chapter; };
    await expect(read()).rejects.toThrow('大小限制'); expect(fixture.fullReads).toEqual([]);
  });
});
