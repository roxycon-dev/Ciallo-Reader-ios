import { afterEach, describe, expect, it, vi } from 'vitest';
import { createV12Database, type MemorySqlite } from '../port/data/support/androidSqlite';
import { MIGRATION_12_13, MIGRATION_14_15 } from '@core/db/roomMigrations';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { ArchiveDatabaseRows } from '@core/transfer/archiveDatabaseRows';
import { exportPortableRows, type ExportResourceCatalog } from '@core/transfer/archiveExporter';
import { parsePortableRow, parsePortableRowsHeader, type PortableEnvelope, type PortableRow } from '@core/transfer/portableFormat';
import { TABLES } from '@core/db/schemaV13';
const id = '01234567-89ab-cdef-0123-456789abcdef', databases: MemorySqlite[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
const row = (table: string, values: PortableRow) => ({ ...Object.fromEntries(TABLES.find((definition) => definition.name === table)!.columns.map((column) => [column.name, !column.notNull ? null : column.type === 'TEXT' ? '' : 0])), ...values });
async function setup() {
  const db = createV12Database(); databases.push(db); await MIGRATION_12_13.migrate(db); await MIGRATION_14_15.migrate(db);
  const writer = new ArchiveDatabaseRows(db), settings = new SettingsRepository(db); await settings.setBoolean('favorites_protected', true);
  await writer.insert('categories', { id: 1, name: '保护', isProtected: 1 });
  for (const [bookId, category] of [[1, '默认'], [2, '保护']] as const) {
    await writer.insert('books', row('books', { id: bookId, title: `书${bookId}`, category, contentType: 'NOVEL', totalChapters: 1, filePath: 'book.epub', currentChapterIndex: 5, lastReadTime: 100 }));
    await writer.insert('chapters', row('chapters', { id: bookId, bookId, chapterOrder: 0, title: '第一章', content: `正文${bookId}` }));
    await writer.insert('bookmarks', row('bookmarks', { id: bookId, bookId, title: '书签' }));
  }
  await writer.insert('favorites', row('favorites', { sourceId: 'source', comicId: 'secret', title: '保护收藏' }));
  await writer.insert('god_moments', row('god_moments', { id: 1, bookId: 'source::secret', chapterId: '1' }));
  await writer.insert('reading_records', row('reading_records', { id: 1, bookId: null, bookTitle: '保护在线历史', durationSeconds: 1 }));
  const resources: ExportResourceCatalog = { exportRow: vi.fn(async (value) => ({ ...value, ...(typeof value.filePath === 'string' ? { filePath: '@FILES@/book.epub' } : {}) })), exportBody: vi.fn(async (value) => value), original: async () => `file:${'a'.repeat(64)}`, directoryIdentity: async () => null, hash: async () => null };
  const chunks: string[] = [], write = vi.fn(async (text: string, reset: boolean) => { if (reset) chunks.length = 0; chunks.push(text); });
  const decode = () => { const lines = chunks.join('').trimEnd().split('\n'); parsePortableRowsHeader(lines.shift()!); return lines.map(parsePortableRow); };
  return { db, writer, resources, chunks, write, decode };
}
/** God Moments store an album original in `coverSource` and the composed image in
 * `coverPath`. The catalog maps local cover files to archive placeholders, like
 * `NativeLocalArchiveResources.exportRow`. */
async function godFixture() {
  const fixture = await setup();
  await fixture.db.execute('DELETE FROM god_moments');
  const resources: ExportResourceCatalog = {
    ...fixture.resources,
    exportRow: vi.fn(async (value) => ({ ...value,
      ...(typeof value.filePath === 'string' && value.filePath ? { filePath: '@FILES@/book.epub' } : {}),
      ...(typeof value.coverPath === 'string' && value.coverPath ? { coverPath: `@FILES@/${value.coverPath}` } : {}) })),
  };
  return { ...fixture, resources };
}
describe('streaming archive export selection and privacy', () => {
  it('excludes protected books, favorites, annotations and unscoped online history without authorization', async () => {
    const fixture = await setup();
    const result = await exportPortableRows(fixture.db, id, { categories: ['BOOKS', 'ANNOTATIONS', 'FAVORITES', 'HISTORY'], protectedAuthorized: false }, fixture.resources, fixture.write);
    const rows = fixture.decode(); expect(rows.filter((entry) => entry.table === 'books').map((entry) => entry.row.id)).toEqual([1]);
    expect(rows.filter((entry) => ['favorites', 'god_moments', 'reading_records'].includes(entry.table))).toEqual([]); expect(rows.filter((entry) => entry.table === 'bookmarks')).toHaveLength(1);
    expect(result.containsProtected).toBe(false); expect(result.protectedFavorites).toBe(false); expect(result.selectedBookKeys.has('2')).toBe(false);
  });
  it('includes authorized protected data and reports protection in the manifest metadata', async () => {
    const fixture = await setup();
    const result = await exportPortableRows(fixture.db, id, { categories: ['BOOKS', 'FAVORITES', 'ANNOTATIONS'], protectedAuthorized: true }, fixture.resources, fixture.write);
    expect(result.counts.books).toBe(2); expect(result.counts.favorites).toBe(1); expect(result.containsProtected).toBe(true); expect(result.protectedFavorites).toBe(true);
    expect(fixture.decode().filter((entry) => entry.table === 'books').every((entry) => entry.row.lastReadTime === 0)).toBe(true);
  });
  it('matches local_<id> and legacy numeric God Moments to protected books before exporting their text and assets', async () => {
    const fixture = await setup();
    await fixture.db.execute("UPDATE books SET sourceId='source', comicId='private-book' WHERE id=2");
    await fixture.db.execute("UPDATE app_settings SET value='false' WHERE key='favorites_protected'");
    await fixture.db.execute("DELETE FROM god_moments WHERE bookId='source::secret'");
    await fixture.writer.insert('god_moments', row('god_moments', { id: 2, bookId: 'local_1', chapterId: '10', note: '本机神回', coverPath: 'covers/1.jpg' }));
    await fixture.writer.insert('god_moments', row('god_moments', { id: 3, bookId: 'local_2', chapterId: '11', note: '保护神回', coverPath: 'covers/2.jpg' }));
    await fixture.writer.insert('god_moments', row('god_moments', { id: 4, bookId: '2', chapterId: '12', note: '旧格式保护神回', coverPath: 'covers/3.jpg' }));
    await fixture.writer.insert('god_moments', row('god_moments', { id: 5, bookId: 'source::private-book', chapterId: '13', note: '源标识保护神回', coverPath: 'covers/4.jpg' }));
    const denied = await exportPortableRows(fixture.db, id, { categories: ['ANNOTATIONS'], protectedAuthorized: false }, fixture.resources, fixture.write);
    expect(fixture.decode().filter((entry) => entry.table === 'god_moments').map((entry) => entry.row.bookId)).toEqual(['local_1']);
    expect(fixture.resources.exportRow).not.toHaveBeenCalledWith(expect.objectContaining({ bookId: 'local_2' }));
    expect(fixture.resources.exportRow).not.toHaveBeenCalledWith(expect.objectContaining({ bookId: 'source::private-book' }));
    expect(denied.containsProtected).toBe(false);
    const authorized = await exportPortableRows(fixture.db, id, { categories: ['ANNOTATIONS'], protectedAuthorized: true }, fixture.resources, fixture.write);
    expect(fixture.decode().filter((entry) => entry.table === 'god_moments').map((entry) => [entry.row.bookId, entry.row.note])).toEqual(expect.arrayContaining([['local_1', '本机神回'], ['local_2', '保护神回'], ['2', '旧格式保护神回']]));
    expect(authorized.containsProtected).toBe(true);
  });
  it('exports parent identities and blank chapter metadata without copying book resources when only annotations were chosen', async () => {
    const fixture = await setup();
    await exportPortableRows(fixture.db, id, { categories: ['ANNOTATIONS'], protectedAuthorized: false }, fixture.resources, fixture.write);
    const rows = fixture.decode(), book = rows.find((entry) => entry.table === 'books')!;
    expect(book.parentOnly).toBe(true); expect(book.identity).toBe(`file:${'a'.repeat(64)}`); expect(book.bodyVersion).toMatch(/^[a-f0-9]{64}$/); expect(book.row.filePath).toBe('');
    expect(rows.find((entry) => entry.table === 'chapters')!.row.content).toBe(''); expect(fixture.resources.exportRow).not.toHaveBeenCalledWith(expect.objectContaining({ filePath: 'book.epub' })); expect(fixture.resources.exportBody).not.toHaveBeenCalled();
  });
  it('flushes bounded NDJSON batches and drops temporary fingerprints when cancelled', async () => {
    const fixture = await setup();
    for (let index = 2; index < 12; index++) await fixture.writer.insert('chapters', row('chapters', { id: index + 100, bookId: 1, chapterOrder: index, title: `第${index}章`, content: '文'.repeat(40000) }));
    await exportPortableRows(fixture.db, id, { categories: ['BOOKS'], protectedAuthorized: false }, fixture.resources, fixture.write);
    expect(fixture.chunks.length).toBeGreaterThan(2); expect(fixture.chunks.every((text) => text.length < 512 * 1024)).toBe(true);
    const controller = new AbortController(); controller.abort();
    await expect(exportPortableRows(fixture.db, id, { categories: ['BOOKS'], protectedAuthorized: false }, fixture.resources, fixture.write, controller.signal)).rejects.toThrow('取消');
    expect(await fixture.db.query("SELECT name FROM sqlite_temp_master WHERE name LIKE '_ciallo_chapters_%'")).toEqual([]);
    const output: PortableEnvelope[] = fixture.decode(); expect(output.filter((entry) => entry.table === 'chapters')).toHaveLength(11);
  });
  it('exports the composed God cover but collapses an album original to a portable album| tag', async () => {
    const fixture = await godFixture();
    await fixture.writer.insert('god_moments', row('god_moments', { id: 10, bookId: 'local_1', chapterId: '10', note: '相册神回', coverPath: 'god_covers/composed.jpg', coverSource: 'album|content://media/external/images/42' }));
    await exportPortableRows(fixture.db, id, { categories: ['ANNOTATIONS'], protectedAuthorized: false }, fixture.resources, fixture.write);
    const god = fixture.decode().filter((entry) => entry.table === 'god_moments');
    expect(god.map((entry) => [entry.row.coverPath, entry.row.coverSource])).toEqual([['@FILES@/god_covers/composed.jpg', 'album|']]);
    // The catalog only ever sees the collapsed tag, never the device photo URI.
    expect(fixture.resources.exportRow).toHaveBeenCalledWith(expect.objectContaining({ coverPath: 'god_covers/composed.jpg', coverSource: 'album|' }));
  });
  it('projects oversized legacy album data URLs in SQL before the row budget', async () => {
    const fixture = await godFixture();
    const raw = `album|data:image/jpeg;base64,${'A'.repeat(1_200_000)}`;
    await fixture.writer.insert('god_moments', row('god_moments', { id: 11, bookId: 'local_1', chapterId: '11', note: '旧版相册神回', coverPath: 'god_covers/legacy.jpg', coverSource: raw }));
    // The row really is oversized on disk: only the SQL projection keeps it portable.
    expect((await fixture.db.query<{ bytes: number }>('SELECT length(CAST("coverSource" AS BLOB)) AS bytes FROM god_moments WHERE id=11'))[0]!.bytes).toBeGreaterThan(1_000_000);
    await exportPortableRows(fixture.db, id, { categories: ['ANNOTATIONS'], protectedAuthorized: false }, fixture.resources, fixture.write);
    const god = fixture.decode().filter((entry) => entry.table === 'god_moments');
    expect(god.map((entry) => [entry.row.coverPath, entry.row.coverSource])).toEqual([['@FILES@/god_covers/legacy.jpg', 'album|']]);
  });
});
