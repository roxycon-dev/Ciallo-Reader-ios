/**
 * Settings manual backup — production owned-asset round trip on a real filesystem and a
 * real SQLite engine (`node:sqlite`), driven through the exact Settings assembly
 * (`createServices` → `BackupService` with `PLATFORM_DATA_FILES_ROOT`).
 *
 * Proves:
 *   1. an EPUB body, its inline `[IMG:…]` image and its cover are packed as `files/**`
 *      and restored byte-identically into a root-relative iOS layout;
 *   2. the exported rows carry `@FILES@` for those paths (Android-compatible), and the
 *      restored rows/chapter tokens are relative again;
 *   3. credentials and unowned/temp files never enter the archive, and a zip-slip entry
 *      is refused instead of writing outside the data root;
 *   4. a second export after restore is entry-for-entry identical (byte identity).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';

import { createServices } from '@ui/pages/SettingsPage';
import { decodeBase64Default } from '@core/backup/backupManagerJson';
import type { FileSystemApi, SqlValue, SQLiteDatabase } from '@platform/interfaces';
import { createV12Database, type MemorySqlite } from '../port/data/support/androidSqlite';

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** Real-disk `FileSystemApi` rooted at the platform Data directory (like Capacitor). */
class DiskFileSystem implements FileSystemApi {
  constructor(private readonly root: string) {}

  private resolveInRoot(path: string): string {
    // Deliberately resolve the RAW path: a "../" escape must be detectable here, not
    // silently normalised back inside the root.
    const absolute = resolve(this.root, path);
    if (absolute !== this.root && !absolute.startsWith(this.root + sep)) {
      throw new Error(`path escapes data root: ${path}`);
    }
    return absolute;
  }

  async readFile(path: string): Promise<Uint8Array> {
    return new Uint8Array(readFileSync(this.resolveInRoot(path)));
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    const absolute = this.resolveInRoot(path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, data);
  }

  async exists(path: string): Promise<boolean> {
    return existsSync(this.resolveInRoot(path));
  }

  async delete(path: string): Promise<void> {
    rmSync(this.resolveInRoot(path), { recursive: true, force: true });
  }

  async list(dir: string): Promise<string[]> {
    const absolute = this.resolveInRoot(dir);
    // Mirror the production iOS adapter: `readdir` on a file / missing path yields [].
    if (!existsSync(absolute) || !statSync(absolute).isDirectory()) return [];
    return readdirSync(absolute).sort();
  }
}

const realDatabases: MemorySqlite[] = [];
afterEach(() => {
  for (const db of realDatabases.splice(0)) db.close();
});

/** `node:sqlite` adapter for the production `SQLiteDatabase` seam. */
class RealDatabase implements SQLiteDatabase {
  constructor(private readonly inner: MemorySqlite) {}
  async open(): Promise<void> {}
  async execute(sql: string, params: SqlValue[] = []) {
    return this.inner.execute(sql, params as Array<string | number | null>);
  }
  async query<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.inner.query<T>(sql, params as Array<string | number | null>);
  }
  async close(): Promise<void> {
    this.inner.close();
  }
}

function openReal(): RealDatabase {
  const inner = createV12Database();
  realDatabases.push(inner);
  return new RealDatabase(inner);
}

/** A real (tiny) ZIP/EPUB body, so the asset bytes are not just a magic string. */
function epubBytes(): Uint8Array {
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'OEBPS/chapter1.xhtml': strToU8('<html><body>EPUB</body></html>'),
  });
}

async function seedBook(db: SQLiteDatabase): Promise<void> {
  await db.execute(
    'INSERT INTO "books" ("id","title","author","filePath","coverUri","category","currentChapterIndex","scrollOffset","isFinished","totalChapters","contentType","addedTime","lastReadTime") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [1, '书', '作者', 'imports/1/book.epub', 'epub_covers/1/cover.png', '默认', 0, 0, 0, 1, 'NOVEL', 1, 1],
  );
  await db.execute(
    'INSERT INTO "chapters" ("id","bookId","chapterOrder","title","content","startCharIndex","endCharIndex") VALUES (?,?,?,?,?,?,?)',
    [1, 1, 0, '第一章', '前文[IMG:epub_images/1/插图.png|120|80]后文', 0, 30],
  );
}

describe('Settings manual backup owned assets (real FS + real SQLite)', () => {
  it('round-trips EPUB + inline image + cover, excludes credentials/traversal, byte-identically', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'ciallo-settings-backup-'));
    try {
      const outsideRoot = resolve(dataRoot, '..');
      const outsideFile = join(outsideRoot, `ciallo-outside-${process.pid}.txt`);
      writeFileSync(outsideFile, 'outside');

      const fs = new DiskFileSystem(dataRoot);
      const epub = epubBytes();
      const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
      const cover = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x99]);
      await fs.writeFile('imports/1/book.epub', epub);
      await fs.writeFile('epub_images/1/插图.png', image);
      await fs.writeFile('epub_covers/1/cover.png', cover);
      // Outside the allowlist / temp download: must never travel.
      await fs.writeFile('cache/skip.bin', strToU8('SKIP'));
      await fs.writeFile('imports/1/book.epub.part', strToU8('PART'));

      const db = openReal();
      const source = createServices({ db, fs });
      await seedBook(db);
      await source.settings.setInt('reader_theme', 3);
      await source.settings.setString('session_cookie', 'COOKIE-SECRET-VALUE');

      await source.backup.exportBackup('backups/manual.json');

      const envelope = decode(await fs.readFile('backups/manual.json'));
      expect(envelope).not.toContain('COOKIE-SECRET-VALUE');
      const first = unzipSync(decodeBase64Default((JSON.parse(envelope) as { archive: string }).archive));
      const firstNames = Object.keys(first);
      expect(firstNames).toContain('files/imports/1/book.epub');
      expect(firstNames).toContain('files/epub_images/1/插图.png');
      expect(firstNames).toContain('files/epub_covers/1/cover.png');
      expect(firstNames).not.toContain('files/cache/skip.bin');
      expect(firstNames).not.toContain('files/imports/1/book.epub.part');
      expect(firstNames.some((name) => name.includes('..'))).toBe(false);

      const rows = decode(first['database.rows'] as Uint8Array);
      expect(rows).toContain('"filePath":"@FILES@/imports/1/book.epub"');
      expect(rows).toContain('"coverUri":"@FILES@/epub_covers/1/cover.png"');
      expect(rows).toContain('[IMG:@FILES@/epub_images/1/插图.png|120|80]');
      expect(rows).not.toContain(dataRoot);
      expect(rows).not.toContain('..');

      // Wipe every owned asset, then restore into a fresh real database through the same
      // production Settings assembly. Only the archive may recreate the files.
      await fs.delete('imports');
      await fs.delete('epub_images');
      await fs.delete('epub_covers');
      const targetDb = openReal();
      const target = createServices({ db: targetDb, fs });
      await target.backup.importBackup('backups/manual.json');

      expect(new Uint8Array(readFileSync(join(dataRoot, 'imports/1/book.epub')))).toEqual(epub);
      expect(new Uint8Array(readFileSync(join(dataRoot, 'epub_images/1/插图.png')))).toEqual(image);
      expect(new Uint8Array(readFileSync(join(dataRoot, 'epub_covers/1/cover.png')))).toEqual(cover);
      // The restored EPUB is still a valid readable ZIP container.
      expect(Object.keys(unzipSync(new Uint8Array(readFileSync(join(dataRoot, 'imports/1/book.epub')))))).toContain(
        'OEBPS/chapter1.xhtml',
      );

      const books = await targetDb.query<{ filePath: string; coverUri: string }>('SELECT * FROM "books"');
      expect(books[0]).toMatchObject({
        filePath: 'imports/1/book.epub',
        coverUri: 'epub_covers/1/cover.png',
      });
      const chapters = await targetDb.query<{ content: string }>('SELECT "content" FROM "chapters"');
      expect(chapters[0]?.content).toBe('前文[IMG:epub_images/1/插图.png|120|80]后文');
      expect(await target.settings.getInt('reader_theme', 0)).toBe(3);
      // Credentials are not carried, and the restore does not inject one.
      expect(await targetDb.query('SELECT * FROM "app_settings" WHERE "key" = ?', ['session_cookie'])).toEqual([]);

      // Byte identity: re-export from the restored state and compare every inner entry.
      await target.backup.exportBackup('backups/roundtrip.json');
      const second = unzipSync(
        decodeBase64Default(
          (JSON.parse(decode(await fs.readFile('backups/roundtrip.json'))) as { archive: string }).archive,
        ),
      );
      expect(Object.keys(second).sort()).toEqual(Object.keys(first).sort());
      for (const name of Object.keys(first)) {
        expect(new Uint8Array(second[name] as Uint8Array), name).toEqual(new Uint8Array(first[name] as Uint8Array));
      }

      // A hand-crafted zip-slip archive is refused before writing anything outside root.
      const malicious = zipSync({
        'database.rows': first['database.rows'] as Uint8Array,
        'settings.json': first['settings.json'] as Uint8Array,
        'files/../../escaped.txt': strToU8('PWNED'),
      });
      await fs.writeFile('malicious.zip', malicious);
      await expect(target.backup.importBackup('malicious.zip')).rejects.toThrow('越界路径');
      expect(decode(new Uint8Array(readFileSync(outsideFile)))).toBe('outside');
      rmSync(outsideFile, { force: true });
    } finally {
      rmSync(dataRoot, { recursive: true, force: true });
    }
  });
});
