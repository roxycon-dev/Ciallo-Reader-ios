import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { expect, it } from 'vitest';
import { createTableSql, TABLES } from '@core/db/schemaV15';
import { BookRepository } from '@core/library/bookRepository';
import { SETTINGS_TABLE_SQL } from '@core/settings/settingsRepository';
import { exportPortableRows } from '@core/transfer/archiveExporter';
import { importPortableArchive } from '@core/transfer/archiveImporter';
import { ArchiveResources } from '@core/transfer/archiveResources';
import { BookContentFingerprint } from '@core/transfer/bookFingerprint';
import { TransferImportJournal, type ImportJournalRecord } from '@core/transfer/importJournal';
import { TransferStagingRows } from '@core/transfer/stagingRows';
import type { SqlValue } from '@platform/interfaces';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import { NativeLocalArchiveResources } from '@platform/ios-native/localArchiveResources';
import { NativePortableArchivePort, type PortableArchiveNative } from '@platform/ios-native/portableArchivePort';
import { MemorySqlite } from '../port/data/support/androidSqlite';

const stageId = 'b216ddf5-8b4b-40b0-8326-ffe6c104ae24';
const outgoingId = '98e063a4-604c-4ac3-868c-bad81134e985';
/**
 * Pinned identity of the checked-in artifact produced by Android 1.6.9
 * `PortableArchive.export` in the emulator. The test must consume those bytes,
 * not a ZIP rebuilt on the iOS side: a hand-authored iOS ZIP would prove only
 * that iOS is self-consistent.
 */
const ANDROID_FIXTURE_SHA256 = 'fa8d5924c86b6f33cb58f6721daa9ef1875dd285f671a1e7a5718747af3f7a92';
/**
 * The iOS re-export is deterministic entry-by-entry (only ZIP timestamps differ),
 * so its row stream is pinned too. This is the actual hand-off Android would read:
 * receiver book ids 1→2 and 2→3 are already remapped, and both local payload
 * references point inside `restored_transfer_<stage>/files` rather than at the
 * sender's `@FILES@/cross-platform…` names.
 */
const IOS_ROW_STREAM_SHA256 = 'cf054432640c8894a5bd551cb1c49a81b10ff17efebba574e83175a3798da5b9';
const ANDROID_ENTRY_SHA256: Readonly<Record<string, string>> = {
  'manifest.json': '08f1b26f90a81809cb125cc4da3174b953144e0f8035c42279e3d800ad5d5a49',
  'database.rows': 'e77e05826fb50e87d3bb329753808a771064bc45555241edaddaf40a0ee8f399',
  'settings.json': '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
  'files/cross-platform.txt': '7c4ed8936b7c42db6b13b102823bcb5cec4e2ed2c753add8d84bcd8dd72c0bcf',
  'files/cross-platform-comic/page-1.png': '3b363567a213a44c5c6616cfc96126a572ebefd2b2cd642729a9e62d5f390204',
};
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const entriesOf = (files: Record<string, Uint8Array>) => Object.entries(files).map(([path, bytes]) => ({ path, size: bytes.length, sha256: sha256(bytes) }));

it('reads an Android 1.6.9 archive into the iOS library and exports a readable v2 archive again', async () => {
  const input = readFileSync(resolve('parity/fixtures/android169-library.ciallo'));
  expect(sha256(input)).toBe(ANDROID_FIXTURE_SHA256);
  const entries = unzipSync(input);
  for (const [path, digest] of Object.entries(ANDROID_ENTRY_SHA256)) {
    expect(sha256(entries[path]!), path).toBe(digest);
  }
  const manifest = strFromU8(entries['manifest.json']!);
  const native: Pick<PortableArchiveNative, 'extract' | 'rows' | 'discard'> = {
    async extract() {
      return { stageId, manifest, settings: strFromU8(entries['settings.json']!), entries: entriesOf(entries) };
    },
    async rows() {
      const incoming = entries['database.rows']!;
      return { lines: strFromU8(incoming).trimEnd().split(/\r?\n/), cursor: incoming.byteLength, done: true };
    },
    async discard() {},
  };
  // The host reads the ZIP here. The real iOS bridge adapter still validates
  // entry integrity, settings, row schema, and the parent relationship graph.
  const port = new NativePortableArchivePort(native as PortableArchiveNative);
  const archive = await port.inspect('transfer/android.incoming', sha256(input));
  expect(archive.preview.categories).toEqual(['BOOKS', 'ANNOTATIONS', 'HISTORY']);
  const sqlite = MemorySqlite.open();
  try {
    for (const table of TABLES) sqlite.exec(createTableSql(table));
    sqlite.exec(SETTINGS_TABLE_SQL);
    sqlite.exec("INSERT INTO sqlite_sequence (name, seq) VALUES ('chapters', 60)");
    type Params = Parameters<MemorySqlite['execute']>[1];
    const db = withExclusiveDatabase({
      open: async () => {}, close: async () => {},
      execute: (sql: string, params?: SqlValue[]) => sqlite.execute(sql, params as Params),
      query: <T>(sql: string, params?: SqlValue[]) => sqlite.query<T>(sql, params as Params),
    });
    const repo = new BookRepository(db);
    const obsolete = await repo.insertBookWithChapters({
      title: 'Allocate receiver IDs', author: '', filePath: '', coverUri: null, category: '默认', currentChapterIndex: 0,
      scrollOffset: 0, isFinished: 0, totalChapters: 1, contentType: 'NOVEL', addedTime: 0, lastReadTime: 0, sourceId: null, comicId: null,
    }, [{ bookId: 0, chapterOrder: 0, title: 'Placeholder', content: '', startCharIndex: 0, endCharIndex: 0 }]);
    await repo.deleteChaptersForBook(obsolete.id!);
    await repo.deleteBook(obsolete);

    const staging = new TransferStagingRows(db, stageId);
    await staging.build(port.rows(stageId), archive.manifest ?? undefined);
    const destination = `restored_transfer_${stageId}/files`;
    const files = new Map<string, Uint8Array>();
    const resources = new ArchiveResources(archive.entries, destination);
    let pending: ImportJournalRecord | null = null;
    const journal = new TransferImportJournal(db, {
      pending: async () => pending, prepare: async (record) => { pending = record; },
      discard: async () => { pending = null; }, finish: async () => { pending = null; }, restore: async () => files.clear(),
    }, { snapshot: () => ({}), restore: () => {} });
    const restore = () => journal.run(stageId, stageId, false, (database) => importPortableArchive(database, archive.preview, archive.settings, {
      mode: 'MERGE', stageId, privacyEnabled: false, resources, staging, localOriginal: async () => null,
      localFingerprint: new BookContentFingerprint(async (path) => files.has(path) ? sha256(files.get(path)!) : null),
      promoteResources: async () => { for (const [path, bytes] of Object.entries(entries)) if (path.startsWith('files/')) files.set(`${destination}/${path.slice(6)}`, bytes); },
      applySettings: async () => {},
    }));
    expect((await restore()).value.recordedSeconds).toBe(40);
    expect((await restore()).value.duplicate).toBe(true);
    await staging.dispose();

    const books = await repo.getAllBooks();
    const book = books.find((item) => item.title === '跨端互传样书');
    const comic = books.find((item) => item.title === '跨端互传漫画');
    expect(book).toMatchObject({ id: 2, category: '跨端测试分类', title: '跨端互传样书', scrollOffset: 17, lastReadTime: 6000 });
    expect(comic).toMatchObject({ id: 3, category: '跨端测试分类', contentType: 'COMIC' });
    const body = '第一章\n两端使用同一段正文和同一条标注。';
    const [chapter] = await repo.listChapters(book!.id!);
    expect(chapter).toMatchObject({ content: body, writingMode: 'vertical-rl' });
    expect(strFromU8(files.get(book!.filePath!)!)).toBe(body);
    expect(await db.query('SELECT bookId, scrollOffset FROM bookmarks')).toEqual([{ bookId: book!.id, scrollOffset: 17 }]);
    const startOffset = body.indexOf('同一段正文');
    expect(await db.query('SELECT bookId, note, startOffset, endOffset, markStyle FROM highlights')).toEqual([
      { bookId: book!.id, note: '共用笔记', startOffset, endOffset: startOffset + '同一段正文'.length, markStyle: 'underline' },
    ]);
    const [comicPage] = await repo.listChapters(comic!.id!);
    expect(comicPage?.id).not.toBe(comic!.id);
    expect(files.get(comicPage!.content)).toEqual(entries['files/cross-platform-comic/page-1.png']);
    expect(await db.query('SELECT bookId, chapterId, note FROM god_moments')).toEqual([{ bookId: `local_${comic!.id}`, chapterId: String(comic!.id), note: '本地神回标注' }]);

    const local = new NativeLocalArchiveResources({ async resource(path) {
      const bytes = files.get(path);
      if (bytes) return { kind: 'file', path, files: [{ path, size: bytes.length, sha256: sha256(bytes) }] };
      const children = [...files].filter(([child]) => child.startsWith(`${path}/`))
        .map(([child, data]) => ({ path: child, size: data.length, sha256: sha256(data) }));
      return children.length ? { kind: 'directory', path, files: children } : { kind: 'missing', files: [] };
    } });
    let rows = '';
    const exported = await db.transaction((executor) => exportPortableRows(executor, outgoingId, {
      categories: archive.preview.categories, protectedAuthorized: false,
    }, local, async (text, reset) => { rows = reset ? text : rows + text; }));
    const output: Record<string, Uint8Array> = { 'database.rows': strToU8(rows), 'settings.json': strToU8('{}') };
    for (const file of local.resources()) output[file.path] = files.get(file.sourcePath)!;
    const manifestEntries = entriesOf(output);
    const outgoingManifest = {
      format: 'ciallo-transfer', version: 2, schema: 13, packageId: outgoingId, createdAt: 6000,
      categories: archive.preview.categories, counts: exported.counts, entries: manifestEntries,
      expandedBytes: manifestEntries.reduce((total, entry) => total + entry.size, 0),
      warnings: local.warnings, containsProtected: exported.containsProtected, protectedFavorites: exported.protectedFavorites,
    };
    const packed = zipSync({ 'manifest.json': strToU8(JSON.stringify(outgoingManifest)), ...output }, { level: 0 });
    expect(exported.counts).toMatchObject({ books: 2, bookmarks: 1, highlights: 1, god_moments: 1, reading_sessions: 1 });
    expect(outgoingManifest.warnings).toEqual([]);
    // Actual bytes handed back to Android: the row stream is stable (ZIP timestamps
    // are the only per-run difference), and every emitted reference resolves to an
    // entry packed next to it instead of the sender's paths.
    expect(sha256(strToU8(rows))).toBe(IOS_ROW_STREAM_SHA256);
    expect(rows).not.toContain('@FILES@/cross-platform');
    const parsed = rows.trimEnd().split('\n').slice(1).map((line) => JSON.parse(line) as { table: string; row: Record<string, unknown> });
    const exportedBook = parsed.find(({ table, row }) => table === 'books' && row.title === '跨端互传样书')!;
    const exportedComic = parsed.find(({ table, row }) => table === 'books' && row.title === '跨端互传漫画')!;
    // Receiver ids differ from the sender's (1 / 2) and every dependent row was
    // rewritten to them: chapters, the whole-book God Moment and its page anchor.
    expect(exportedBook.row.id).toBe(book!.id);
    expect(exportedComic.row.id).toBe(comic!.id);
    expect(exportedBook.row.id).not.toBe(1);
    expect(exportedComic.row.id).not.toBe(2);
    expect(exportedBook.row.filePath).toBe(`@FILES@/${destination}/cross-platform.txt`);
    expect(exportedComic.row.filePath).toBe(`@FILES@/${destination}/cross-platform-comic`);
    const exportedGod = parsed.find(({ table }) => table === 'god_moments')!;
    expect(exportedGod.row).toMatchObject({ bookId: `local_${comic!.id}`, chapterId: String(comic!.id) });
    const exportedComicPage = parsed.find(({ table, row }) => table === 'chapters' && row.bookId === comic!.id)!;
    expect(exportedComicPage.row.content).toBe(`@FILES@/${destination}/cross-platform-comic/page-1.png`);
    const exportedReferences = parsed.flatMap(({ row }) => Object.values(row).filter((value): value is string => typeof value === 'string' && value.includes('@FILES@/')));
    // A book payload is either one file (TXT) or a directory of pages (comic); both
    // must resolve inside the same archive under the remapped root.
    const resolves = (reference: string) => {
      const path = `files/${reference.slice(8)}`;
      return output[path] !== undefined || Object.keys(output).some((name) => name.startsWith(`${path}/`));
    };
    const unresolved = exportedReferences.filter((reference) => !resolves(reference));
    expect(unresolved).toEqual([]);
    expect(Object.keys(output)).toContain(`files/${destination}/cross-platform-comic/page-1.png`);
    expect(new Uint8Array(output[`files/${destination}/cross-platform.txt`]!)).toEqual(entries['files/cross-platform.txt']!);
    expect(new Uint8Array(output[`files/${destination}/cross-platform-comic/page-1.png`]!)).toEqual(entries['files/cross-platform-comic/page-1.png']!);
    // Isolation: the round trip never mutates the checked-in Android artifact.
    expect(sha256(input)).toBe(ANDROID_FIXTURE_SHA256);
    // Read the produced bytes back through the same receiving adapter Android would
    // hand them to: manifest hashes, row schema, counts and category preview all
    // have to agree before this archive is considered importable.
    const outgoingEntries = unzipSync(packed);
    const outgoingNative: Pick<PortableArchiveNative, 'extract' | 'rows' | 'discard'> = {
      async extract() {
        return { stageId: outgoingId, manifest: strFromU8(outgoingEntries['manifest.json']!), settings: strFromU8(outgoingEntries['settings.json']!), entries: entriesOf(outgoingEntries) };
      },
      async rows() {
        const incoming = outgoingEntries['database.rows']!;
        return { lines: strFromU8(incoming).trimEnd().split(/\r?\n/), cursor: incoming.byteLength, done: true };
      },
      async discard() {},
    };
    const handedBack = await new NativePortableArchivePort(outgoingNative as PortableArchiveNative).inspect('transfer/android.outgoing', sha256(packed));
    expect(handedBack.preview).toMatchObject({ packageId: outgoingId, version: 2, categories: archive.preview.categories, counts: exported.counts, warnings: [] });
    const outputPath = process.env.CIALLO_IOS_ROUND_TRIP_PATH;
    if (outputPath) writeFileSync(outputPath, packed);
  } finally { sqlite.close(); }
});
