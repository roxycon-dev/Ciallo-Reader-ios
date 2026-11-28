import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { importedRuntimeKey, importedSourceId } from '@core/source/js/importedComicSources';
import {
  createImportedMediaReference,
  parseImportedMediaReference,
} from '@core/source/js/importedComicSourceNetwork';
import {
  importedCoverSourceScope,
  portableCoverRow,
  portableCoverValue,
  restoredCoverRow,
  restoredCoverValue,
} from '@core/transfer/importedCoverReference';
import { ArchiveResources } from '@core/transfer/archiveResources';
import { ArchiveDatabaseRows } from '@core/transfer/archiveDatabaseRows';
import { exportPortableRows } from '@core/transfer/archiveExporter';
import type { PortableRow } from '@core/transfer/portableFormat';
import { MIGRATION_12_13, MIGRATION_14_15 } from '@core/db/roomMigrations';
import { TABLES } from '@core/db/schemaV13';
import { createV12Database, type MemorySqlite } from '../port/data/support/androidSqlite';

const id = '01234567-89ab-cdef-0123-456789abcdef', databases: MemorySqlite[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
const row = (table: string, values: PortableRow): PortableRow => ({ ...Object.fromEntries(TABLES.find((definition) => definition.name === table)!.columns.map((column) => [column.name, !column.notNull ? null : column.type === 'TEXT' ? '' : 0])), ...values });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const scope = importedRuntimeKey('reader-a');
const importedId = importedSourceId('reader-a');
const coverUrl = 'https://img.example.com/c/1.jpg?sig=1%2B2';
const reference = createImportedMediaReference(scope, coverUrl)!;

describe('portable imported-source covers keep the restricted scope across a package', () => {
  it('derives the media scope only from a js_import_<32hex> owner', () => {
    expect(importedCoverSourceScope(importedId)).toBe(scope);
    expect(importedCoverSourceScope('js_imported_repo_source')).toBeNull();
    expect(importedCoverSourceScope('wenku8')).toBeNull();
    expect(importedCoverSourceScope(null)).toBeNull();
  });

  it('exports an ordinary HTTP(S) URL that matches the Android portable baseline', () => {
    expect(portableCoverValue(importedId, reference)).toBe(coverUrl);
    // Round trip: the exported value is what Android's `resource(path)` would keep verbatim.
    expect(portableCoverValue(importedId, coverUrl)).toBe(coverUrl);
  });

  it('restores the restricted scope so no raw browser load can get the imported URL', () => {
    const stored = restoredCoverValue(importedId, coverUrl);
    expect(stored).toBe(reference);
    expect(new URL(stored as string).protocol).toBe('ciallo-imported-media:');
    expect(parseImportedMediaReference(stored as string)).toEqual({ scope, url: coverUrl });
  });

  it('leaves unrelated, legacy and local-file bindings byte-for-byte', () => {
    const cases: [unknown, string][] = [
      ['wenku8', reference],
      [importedId, 'file://@FILES@/restored/files/c.jpg'],
      [importedId, '@FILES@/files/c.jpg'],
      ['js_import_unknown', 'https://x/c.jpg'],
    ];
    for (const [sourceId, value] of cases) {
      expect(portableCoverValue(sourceId, value)).toBe(value);
      expect(restoredCoverValue(sourceId, value)).toBe(value);
    }
    // A non-imported owner never gets a scope bolted on.
    expect(restoredCoverValue('wenku8', coverUrl)).toBe(coverUrl);
  });

  it('drops a cover the imported-source policy would refuse instead of exposing the URL', () => {
    expect(restoredCoverValue(importedId, 'http://127.0.0.1/secret.jpg')).toBeNull();
    expect(restoredCoverValue(importedId, 'http://localhost/secret.jpg')).toBeNull();
    expect(restoredCoverValue(importedId, ' //127.0.0.1/secret.jpg')).toBeNull();
    expect(restoredCoverValue(importedId, '\\\\localhost\\secret.jpg')).toBeNull();
    expect(restoredCoverValue(importedId, ' \tHT\nTPS:img.example.com/c/1.jpg?sig=1%2B2')).toBe(reference);
    expect(restoredCoverValue(importedId, '//img.example.com/c/1.jpg?sig=1%2B2')).toBe(reference);
    expect(restoredCoverValue(importedId, 'ciallo-imported-media:broken')).toBeNull();
    expect(restoredCoverValue(importedId, createImportedMediaReference(importedRuntimeKey('reader-b'), coverUrl)!)).toBeNull();
  });

  it('rewrites only the cover column of a row that actually needs it', () => {
    const favorite = { sourceId: importedId, comicId: 'c1', title: '标题', coverUrl: reference, localThumbPath: null, note: 'x' };
    const converted = portableCoverRow(favorite);
    expect(converted).not.toBe(favorite);
    expect(converted.coverUrl).toBe(coverUrl);
    expect({ ...converted, coverUrl: reference }).toEqual(favorite);

    const book = { id: 7, sourceId: importedId, coverUri: reference, filePath: '' };
    expect(portableCoverRow(book).coverUri).toBe(coverUrl);
    expect(restoredCoverRow({ ...book, coverUri: coverUrl })).toEqual(book);

    const untouched = { sourceId: 'wenku8', coverUrl: coverUrl };
    expect(portableCoverRow(untouched)).toBe(untouched);
    expect(restoredCoverRow(untouched)).toBe(untouched);
    // No cover column at all → identity (god_moments.coverPath is never touched).
    const god = { bookId: '1', coverPath: coverUrl, coverSource: 'page|0|' };
    expect(portableCoverRow(god)).toBe(god);
    expect(restoredCoverRow(god)).toBe(god);
  });
});

describe('archive resource relocation restores the scope at the storage boundary', () => {
  it('relocates local file covers and scopes imported HTTP covers in the same row pass', () => {
    const entries = ['covers/a.png'].map((path) => ({ path: `files/${path}`, size: 1, sha256: hash(path) }));
    const files = new ArchiveResources(new Map(entries.map((entry) => [entry.path, entry])), 'restored_transfer_test/files');
    const row = files.row({ sourceId: importedId, coverUrl: coverUrl, localThumbPath: '@FILES@/covers/a.png' });
    expect(row.coverUrl).toBe(reference);
    expect(row.localThumbPath).toBe('restored_transfer_test/files/covers/a.png');
    expect(files.row({ sourceId: importedId, coverUri: coverUrl }).coverUri).toBe(reference);
    expect(files.row({ sourceId: importedId, coverUri: reference }).coverUri).toBe(reference);
    expect(files.row({ sourceId: importedId, coverUri: 'file://@FILES@/covers/a.png' }).coverUri).toBe('restored_transfer_test/files/covers/a.png');
    // Existing test contract: unrelated covers stay plain URLs that never hit the native missing path.
    expect(files.row({ sourceId: 'wenku8', coverUrl: coverUrl }).coverUrl).toBe(coverUrl);
  });
});

describe('export catalog ordering', () => {
  it('hands the resource catalog a plain URL, never the restricted reference', async () => {
    const seen: PortableRow[] = [];
    const catalog = {
      exportRow: async (value: PortableRow) => { seen.push(value); return value; },
      exportBody: async (value: string) => value,
      original: async () => null, directoryIdentity: async () => null, hash: async () => null,
    };
    const db = createV12Database(); databases.push(db); await MIGRATION_12_13.migrate(db); await MIGRATION_14_15.migrate(db);
    const writer = new ArchiveDatabaseRows(db);
    await writer.insert('books', row('books', { id: 1, title: '本地书', category: '默认', contentType: 'COMIC', totalChapters: 1, coverUri: reference, sourceId: importedId, comicId: 'c1' }));
    await writer.insert('favorites', row('favorites', { sourceId: importedId, comicId: 'c1', title: '导入收藏', coverUrl: reference }));
    await exportPortableRows(db, id, { categories: ['BOOKS', 'FAVORITES'], protectedAuthorized: true }, catalog, async () => {});
    const covers = seen.flatMap((value) => [value.coverUri, value.coverUrl]).filter((value): value is string => typeof value === 'string');
    expect(covers).toEqual([coverUrl, coverUrl]);
    expect(covers.some((value) => value.startsWith('ciallo-imported-media:'))).toBe(false);
  });
});
