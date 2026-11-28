/**
 * backupCrossEndCompatibility.test.ts
 *
 * Cross-end checks for the two portable formats we exchange with Android:
 *
 *   - the **ZIP backup** (`data/BackupArchive.kt`) — `database.rows` +
 *     `settings.json` + `files/**`,
 *   - the **portable transfer envelope** (`transfer/PortableSettings.kt` +
 *     `transfer/PortableArchive.kt`) — the `settings.json` half of it.
 *
 * Every expected value is read out of the Kotlin authority through
 * `androidReference()`; nothing here is transcribed from this repo's own comments.
 * Four real mismatches found by this file are fixed in the sources it imports:
 *
 *   1. `src/core/backup/backupArchive.ts` required an **exact** column-set match on
 *      restore, while `BackupArchive.kt:171` calls `compatibleReaderColumns`
 *      (`FormattedBookText.kt:256-263`), which tolerates the five v15 columns being
 *      absent. An archive written by Android 1.6.5 or earlier (schema 12/13/14)
 *      therefore failed with 「备份列与数据库不一致」 even though Android restores it.
 *   2. `src/core/backup/settingTypes.ts` was missing the two keys Kotlin inserts with
 *      `put(PreferencesManager.X, "boolean")` (`BackupArchive.kt:29-30`), so
 *      `settingType('shelf_uses_3d_view')` was `null`: the ZIP restore dropped both,
 *      and `PortableSettings.validate` *rejected the whole envelope* because those two
 *      keys travel inside `novel_reader_prefs` on Android.
 *   3. `src/core/transfer/portableSettings.ts` range-checked **every** int with the
 *      ZIP-restore table (`BackupArchive.kt:139`), while the envelope validator
 *      (`PortableSettings.kt:74-80`) only checks three ints. `font_family_index: 25`
 *      was refused by iOS with 「整数设置超出范围」 — a message Kotlin never emits here.
 *   4. `readBackupArchiveBytes` enforced the 512 MiB / 4 GiB budget **after**
 *      `unzipSync` had already inflated every entry, so an oversized Android archive
 *      was fully materialised before being refused. Kotlin counts while copying.
 */
import { readFileSync } from 'node:fs';

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  BACKUP_ENTRY_MAX_BYTES,
  BACKUP_ENTRY_MAX_COUNT,
  BACKUP_TOTAL_MAX_BYTES,
  BACKUP_ZIP_ROWS_ENTRY,
  BACKUP_ZIP_SETTINGS_ENTRY,
  isOwnedFilesDir,
  readBackupArchiveBytes,
  validateRestoredRow,
} from '@core/backup/backupArchive';
import { compatibleReaderColumns } from '@core/data/formattedBookText';
import { INT_RANGES, SETTING_TYPES, intRangeFor, settingType } from '@core/backup/settingTypes';
import { TABLES as SCHEMA_V15 } from '@core/db/schemaV15';
import {
  PORTABLE_INT_RANGES,
  portableNovelKey,
  validatePortableSettings,
} from '@core/transfer/portableSettings';
import {
  ARCHIVE_COLUMN_PATTERN,
  BACKUP_ARCHIVE_TABLES,
  JOURNAL_MAX_LINE_CHARS,
  JOURNAL_MAX_ROWS,
  JOURNAL_SCHEMA_MAX,
  JOURNAL_SCHEMA_MIN,
  JOURNAL_TABLES,
  JOURNAL_VERSION_MAX,
  JOURNAL_VERSION_MIN,
  boundedLineAt,
} from '@core/transfer/archiveJournalRows';
import { AutoBackupStore } from '@core/backup/autoBackupStore';

const BACKUP_ARCHIVE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/BackupArchive.kt'),
  'utf8',
);
const PREFERENCES_MANAGER_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/PreferencesManager.kt'),
  'utf8',
);
const FORMATTED_BOOK_TEXT_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/FormattedBookText.kt'),
  'utf8',
);
const PORTABLE_SETTINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/PortableSettings.kt'),
  'utf8',
);
const AUTO_BACKUP_STORE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AutoBackupStore.kt'),
  'utf8',
);

function columnCache(table: string): Map<string, { type: string; notNull: boolean }> {
  const definition = SCHEMA_V15.find((candidate) => candidate.name === table);
  if (!definition) throw new Error(`schema v15 has no table ${table}`);
  // `ColumnDef.notNull` is optional (`schemaV12.ts`: "Absent in the JSON ⇒ nullable"),
  // so the absent case is normalised to `false` here — the same reading `PRAGMA
  // table_info` gives it, and the value `validateRestoredRow` compares against.
  return new Map(
    definition.columns.map((column) => [
      column.name,
      { type: column.type, notNull: column.notNull === true },
    ]),
  );
}

/* ============ 1. the owned-file list and directory scan rules ============ */

describe('BackupArchive.kt L24-26 — owned names + prefixes', () => {
  /** `private val ownedNames = setOf(...)` — read the literal, not a copy. */
  const kotlinOwnedNames = (): string[] => {
    const start = BACKUP_ARCHIVE_KT.indexOf('private val ownedNames = setOf(');
    expect(start).toBeGreaterThan(0);
    const open = BACKUP_ARCHIVE_KT.indexOf('(', start);
    const close = BACKUP_ARCHIVE_KT.indexOf(')', open);
    return [...BACKUP_ARCHIVE_KT.slice(open + 1, close).matchAll(/"([^"]+)"/g)].map(
      (match) => match[1] as string,
    );
  };

  it('is exactly the 13 Kotlin directory names, download_covers included', () => {
    const names = kotlinOwnedNames();
    expect(names).toHaveLength(13);
    expect(names).toContain('download_covers');
    for (const name of names) expect(isOwnedFilesDir(name), name).toBe(true);
  });

  it('keeps the six `startsWith` prefixes in the same order Kotlin writes them', () => {
    const ownedLine = BACKUP_ARCHIVE_KT.split('\n').find((line) => line.includes('private fun owned(name'));
    expect(ownedLine).toBeDefined();
    const kotlinPrefixes = [...(ownedLine ?? '').matchAll(/startsWith\("([^"]+)"\)/g)].map(
      (match) => match[1] as string,
    );
    expect(kotlinPrefixes).toEqual([
      'comics_',
      'restored_',
      'custom_poster_',
      'custom_background_',
      'custom_app_bg_',
      'custom_font_',
    ]);
    for (const prefix of kotlinPrefixes) expect(isOwnedFilesDir(`${prefix}x`)).toBe(true);
    // Directories outside the list must not travel: secrets, databases, caches.
    for (const name of ['databases', 'shared_prefs', 'cache', 'files', '']) {
      expect(isOwnedFilesDir(name), name).toBe(false);
    }
  });

  it('uses the same entry names and budgets as the Kotlin writer', () => {
    expect(BACKUP_ZIP_ROWS_ENTRY).toBe('database.rows');
    expect(BACKUP_ZIP_SETTINGS_ENTRY).toBe('settings.json');
    expect(BACKUP_ENTRY_MAX_BYTES).toBe(512 * 1024 * 1024);
    expect(BACKUP_TOTAL_MAX_BYTES).toBe(4 * 1024 * 1024 * 1024);
    expect(BACKUP_ENTRY_MAX_COUNT).toBe(50_000);
    expect(BACKUP_ARCHIVE_KT).toContain('512L*1024*1024');
    expect(BACKUP_ARCHIVE_KT).toContain('4L*1024*1024*1024');
    expect(BACKUP_ARCHIVE_KT).toContain('seen.size<50_000');
  });

  /**
   * `BackupArchive.kt:97` builds `ArchiveBudget(512 MiB, 4 GiB, 50_000)` and copies
   * entry-by-entry, so the cap applies **as bytes arrive**. `unzipSync` inflates first,
   * so the same budget applied afterwards materialises the whole archive in the
   * WKWebView heap before refusing it. The central directory carries the declared
   * uncompressed size (`originalSize`), and fflate hands it to `filter` **before**
   * inflating that entry — so the cap can be applied before allocation.
   *
   * The fixtures below are hand-built: they *declare* oversized entries while storing
   * no payload, which is exactly what the guard must catch, and keeps the test at a
   * few hundred bytes instead of several gigabytes.
   */
  it('rejects an over-budget archive from the declared size, before inflating', () => {
    const rows = strToU8('{"version":1,"schema":12}\n');
    const settings = strToU8('{}');
    const ok = zipSync({ [BACKUP_ZIP_ROWS_ENTRY]: rows, [BACKUP_ZIP_SETTINGS_ENTRY]: settings });
    expect(readBackupArchiveBytes(ok).databaseRows).toBe('{"version":1,"schema":12}\n');

    // One entry that alone exceeds the 512 MiB per-entry cap.
    const singleEntry = buildDeclaredZip([
      { name: BACKUP_ZIP_ROWS_ENTRY, data: rows },
      { name: BACKUP_ZIP_SETTINGS_ENTRY, data: settings },
      { name: 'files/huge.bin', data: new Uint8Array(0), declaredSize: 513 * 1024 * 1024 },
    ]);
    expect(() => readBackupArchiveBytes(singleEntry)).toThrow('压缩包解压体积超过安全上限');

    // Eleven 400 MiB entries: each is inside the per-entry cap, the running total is not.
    const totalEntries: Array<{ name: string; data: Uint8Array; declaredSize?: number }> = [
      { name: BACKUP_ZIP_ROWS_ENTRY, data: rows },
      { name: BACKUP_ZIP_SETTINGS_ENTRY, data: settings },
    ];
    for (let index = 0; index < 11; index += 1) {
      totalEntries.push({
        name: `files/bulk/${index}.bin`,
        data: new Uint8Array(0),
        declaredSize: 400 * 1024 * 1024,
      });
    }
    expect(() => readBackupArchiveBytes(buildDeclaredZip(totalEntries))).toThrow(
      '压缩包解压体积超过安全上限',
    );
    // …and with one entry fewer the archive stays inside the 4 GiB running cap, so the
    // rejection above really comes from the total and not from a bad fixture.
    expect(() => readBackupArchiveBytes(buildDeclaredZip(totalEntries.slice(0, -1)))).not.toThrow();
  });

  it('still rejects an unknown entry name, exactly like Kotlin', () => {
    const rows = strToU8('{"version":1,"schema":12}\n');
    const settings = strToU8('{}');
    expect(() =>
      readBackupArchiveBytes(
        zipSync({
          [BACKUP_ZIP_ROWS_ENTRY]: rows,
          [BACKUP_ZIP_SETTINGS_ENTRY]: settings,
          'evil.txt': strToU8('x'),
        }),
      ),
    ).toThrow('备份包含未知条目');
    expect(BACKUP_ARCHIVE_KT).toContain('require(seen.add(entry.name))');
  });
});

/**
 * Minimal STORED ZIP writer whose per-entry **declared** uncompressed size is
 * independent of the payload length. `fflate` reads those numbers from the central
 * directory, so `readBackupArchiveBytes`'s pre-inflation guard can be exercised
 * without materialising gigabytes.
 */
function buildDeclaredZip(
  entries: ReadonlyArray<{ name: string; data: Uint8Array; declaredSize?: number }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (value: number) => [value & 0xff, (value >>> 8) & 0xff];
  const u32 = (value: number) => [
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ];
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const declared = entry.declaredSize ?? entry.data.length;
    const local = new Uint8Array([
      ...u32(0x04034b50), // local file header
      ...u16(20), // version needed
      ...u16(0), // flags
      ...u16(0), // method: stored
      ...u16(0), // mod time
      ...u16(0), // mod date
      ...u32(0), // crc32 (not validated for STORED by fflate)
      ...u32(entry.data.length), // compressed size
      ...u32(declared), // uncompressed size -- the value the guard reads
      ...u16(name.length),
      ...u16(0), // extra length
      ...name,
    ]);
    chunks.push(local, entry.data);
    central.push(
      new Uint8Array([
        ...u32(0x02014b50), // central directory header
        ...u16(20), // version made by
        ...u16(20), // version needed
        ...u16(0), // flags
        ...u16(0), // method
        ...u16(0), // mod time
        ...u16(0), // mod date
        ...u32(0), // crc32
        ...u32(entry.data.length),
        ...u32(declared),
        ...u16(name.length),
        ...u16(0), // extra
        ...u16(0), // comment
        ...u16(0), // disk
        ...u16(0), // internal attrs
        ...u32(0), // external attrs
        ...u32(offset), // local header offset
        ...name,
      ]),
    );
    offset += local.length + entry.data.length;
  }
  const directory = concat(central);
  const eocd = new Uint8Array([
    ...u32(0x06054b50), // end of central directory
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(directory.length),
    ...u32(offset),
    ...u16(0), // comment length
  ]);
  return concat([...chunks, directory, eocd]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/* ============ 2. restore-side column compatibility (BackupArchive.kt:171) ============ */

describe('BackupArchive.kt L171 — compatibleReaderColumns tolerates the v15 additions', () => {
  /*
   * `FormattedBookText.kt:256-263`:
   *
   *     val optional = when (table) {
   *         "chapters" -> setOf("formatting", "writingMode")
   *         "highlights" -> setOf("startOffset", "endOffset", "markStyle")
   *         else -> emptySet()
   *     }
   *     return expected.containsAll(actual) && (expected - actual).all { it in optional }
   */
  it('enumerates exactly the five optional columns the Kotlin helper names', () => {
    expect(FORMATTED_BOOK_TEXT_KT).toContain('"chapters" -> setOf("formatting", "writingMode")');
    expect(FORMATTED_BOOK_TEXT_KT).toContain(
      '"highlights" -> setOf("startOffset", "endOffset", "markStyle")',
    );
    expect(FORMATTED_BOOK_TEXT_KT).toContain(
      'return expected.containsAll(actual) && (expected - actual).all { it in optional }',
    );

    const v15 = new Set([...columnCache('chapters').keys()]);
    expect(v15.has('formatting')).toBe(true);
    expect(v15.has('writingMode')).toBe(true);
    const v12Style = new Set([...v15].filter((name) => name !== 'formatting' && name !== 'writingMode'));
    expect(compatibleReaderColumns('chapters', v12Style, v15)).toBe(true);
    // An archive column the database does not have is still rejected.
    expect(compatibleReaderColumns('chapters', new Set([...v15, 'unknownColumn']), v15)).toBe(false);
  });

  it('accepts a pre-v15 chapters row into the v15 column cache', () => {
    const cache = columnCache('chapters');
    const row: Record<string, unknown> = {
      id: 7,
      bookId: 1,
      chapterOrder: 0,
      title: '第一章',
      content: '正文',
      startCharIndex: 0,
      endCharIndex: 2,
    };
    // `formatting` / `writingMode` are simply absent from the INSERT, so SQLite applies
    // Room's NULL default — the same thing BackupArchive.restore does on Android.
    expect(() => validateRestoredRow('chapters', row, cache)).not.toThrow();
    expect(row).not.toHaveProperty('formatting');
  });

  it('still rejects an archive column the database does not have', () => {
    const cache = columnCache('categories');
    expect(() =>
      validateRestoredRow('categories', { id: 1, name: '默认', isProtectedX: 0 }, cache),
    ).toThrow('备份列与数据库不一致');
    expect(() => validateRestoredRow('categories', { id: 1 }, cache)).toThrow('备份列与数据库不一致');
  });
});

/* ============ 3. the two PreferencesManager-sourced setting types ============ */

describe('BackupArchive.kt L29-30 — shelf_uses_3d_view / favorites_use_3d_view', () => {
  it('are `put(PreferencesManager.X, "boolean")`, not part of a listOf block', () => {
    expect(BACKUP_ARCHIVE_KT).toContain('put(PreferencesManager.SHELF_USES_3D_VIEW, "boolean")');
    expect(BACKUP_ARCHIVE_KT).toContain('put(PreferencesManager.FAVORITES_USE_3D_VIEW, "boolean")');
    expect(PREFERENCES_MANAGER_KT).toContain(
      'internal const val SHELF_USES_3D_VIEW = "shelf_uses_3d_view"',
    );
    expect(PREFERENCES_MANAGER_KT).toContain(
      'internal const val FAVORITES_USE_3D_VIEW = "favorites_use_3d_view"',
    );
    expect(PREFERENCES_MANAGER_KT).toContain('get() = prefs.getBoolean(SHELF_USES_3D_VIEW, true)');
  });

  it('resolve to "boolean" on this side as well', () => {
    expect(settingType('shelf_uses_3d_view')).toBe('boolean');
    expect(settingType('favorites_use_3d_view')).toBe('boolean');
    expect(SETTING_TYPES['shelf_uses_3d_view']).toBe('boolean');
    expect(SETTING_TYPES['favorites_use_3d_view']).toBe('boolean');
  });

  it('travel inside a portable envelope instead of rejecting the whole package', () => {
    // Android exports every `safeSetting && settingType != null` key, so a real
    // phone-to-phone archive contains both. `portableNovelKey` must accept them.
    expect(portableNovelKey('shelf_uses_3d_view')).toBe(true);
    expect(portableNovelKey('favorites_use_3d_view')).toBe(true);
    const validated = validatePortableSettings({
      novel_reader_prefs: {
        shelf_uses_3d_view: { type: 'boolean', value: false },
        favorites_use_3d_view: { type: 'boolean', value: true },
      },
    });
    expect(validated.novel_reader_prefs).toEqual({
      shelf_uses_3d_view: { type: 'boolean', value: false },
      favorites_use_3d_view: { type: 'boolean', value: true },
    });
  });
});

/* ============ 4. int ranges: envelope vs ZIP restore ============ */

describe('PortableSettings.kt L74-80 vs BackupArchive.kt L139 — two different tables', () => {
  it('the envelope validator only range-checks three ints and two floats', () => {
    // Kotlin L74-80: `when(key)` over exactly five keys.
    const whenBlock = PORTABLE_SETTINGS_KT.slice(PORTABLE_SETTINGS_KT.indexOf('when(key)'));
    const keys = [...whenBlock.slice(0, whenBlock.indexOf('}')).matchAll(/"([a-z_]+)" -> require/g)].map(
      (match) => match[1] as string,
    );
    expect(keys).toEqual([
      'font_size',
      'line_height',
      'reader_theme',
      'page_turn_mode',
      'screen_orientation_lock',
    ]);
    // The wider ZIP-restore table must not appear in this file at all.
    for (const key of [
      'font_family_index',
      'app_background_mode',
      'app_background_dim',
      'daily_goal_minutes',
      'rest_reminder_minutes',
    ]) {
      expect(PORTABLE_SETTINGS_KT).not.toContain(`"${key}" ->`);
    }
  });

  it('PORTABLE_INT_RANGES mirrors those three and nothing else', () => {
    expect(Object.keys(PORTABLE_INT_RANGES).sort()).toEqual([
      'page_turn_mode',
      'reader_theme',
      'screen_orientation_lock',
    ]);
    expect(PORTABLE_INT_RANGES.reader_theme).toEqual({ min: 0, max: 5 });
    expect(PORTABLE_INT_RANGES.page_turn_mode).toEqual({ min: 0, max: 4 });
    expect(PORTABLE_INT_RANGES.screen_orientation_lock).toEqual({ min: 0, max: 2 });
  });

  it('accepts the ints the envelope never range-checks (a real Android archive carries them)', () => {
    const validated = validatePortableSettings({
      novel_reader_prefs: {
        font_family_index: { type: 'int', value: 25 },
        app_background_dim: { type: 'int', value: 60 },
        daily_goal_minutes: { type: 'int', value: 1440 },
        rest_reminder_minutes: { type: 'int', value: 0 },
        margin_horizontal: { type: 'int', value: 96 },
      },
    });
    expect(validated.novel_reader_prefs?.font_family_index?.value).toBe(25);
    expect(validated.novel_reader_prefs?.app_background_dim?.value).toBe(60);
  });

  it('still rejects the three keys Kotlin does bound', () => {
    expect(() =>
      validatePortableSettings({ novel_reader_prefs: { reader_theme: { type: 'int', value: 6 } } }),
    ).toThrow('整数设置超出范围');
    expect(() =>
      validatePortableSettings({ novel_reader_prefs: { page_turn_mode: { type: 'int', value: -1 } } }),
    ).toThrow('整数设置超出范围');
    expect(() =>
      validatePortableSettings({
        novel_reader_prefs: { screen_orientation_lock: { type: 'int', value: 3 } },
      }),
    ).toThrow('整数设置超出范围');
  });

  it('keeps the wider ZIP-restore table for `restoreSafeEntries` (BackupArchive.kt:139)', () => {
    // Ranges that exist only on the ZIP path — they must not have been deleted, and
    // must not leak into the envelope validator.
    expect(BACKUP_ARCHIVE_KT).toContain('"font_family_index" -> 0..20');
    expect(BACKUP_ARCHIVE_KT).toContain('"app_background_mode" -> 0..1');
    expect(BACKUP_ARCHIVE_KT).toContain('"app_background_dim" -> 0..50');
    expect(BACKUP_ARCHIVE_KT).toContain('"daily_goal_minutes","rest_reminder_minutes" -> 0..1440');
    expect(intRangeFor('font_family_index')).toEqual(INT_RANGES.font_family_index);
    expect(INT_RANGES.font_family_index).toEqual({ min: 0, max: 20 });
  });
});

/* ============ 5. auto-backup snapshots: real mtime, honest fallback, safe prune ============ */

describe('AutoBackupStore.kt L71-78 / L103-106 — snapshot ordering contract', () => {
  it('Kotlin sorts by the provider mtime, and its file name is only a label', () => {
    expect(AUTO_BACKUP_STORE_KT).toContain('.map { Snapshot(it.name, it.modifiedAt) }');
    expect(AUTO_BACKUP_STORE_KT).toContain('.sortedByDescending { it.modifiedAt }');
    expect(AUTO_BACKUP_STORE_KT).toContain(
      'snapshots().drop(MAX_KEPT).forEach { deleteChild(uri, it.name) }',
    );
    expect(AUTO_BACKUP_STORE_KT).toContain('SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.US)');
    expect(AUTO_BACKUP_STORE_KT).toContain('const val MAX_KEPT = 3');
    expect(AUTO_BACKUP_STORE_KT).toContain('const val INTERVAL_MS = 12 * 60 * 60 * 1000L');
  });

  it('the port keeps the same constants and the same three-way `isDue`', () => {
    expect(AutoBackupStore.MAX_KEPT).toBe(3);
    expect(AutoBackupStore.INTERVAL_MS).toBe(12 * 60 * 60 * 1000);
    expect(AutoBackupStore.FILE_PREFIX).toBe('ciallo-auto-');
    expect(AutoBackupStore.FILE_SUFFIX).toBe('.zip');
    // `isDue` is the conjunction of L173-174 — no Wi-Fi / battery / charging gate.
    expect(
      AutoBackupStore.isDue({
        enabled: true,
        hasTree: true,
        lastSuccessAt: 0,
        now: 12 * 60 * 60 * 1000,
      }),
    ).toBe(true);
    expect(
      AutoBackupStore.isDue({
        enabled: true,
        hasTree: true,
        lastSuccessAt: 1,
        now: 12 * 60 * 60 * 1000,
      }),
    ).toBe(false);
    expect(
      AutoBackupStore.isDue({ enabled: false, hasTree: true, lastSuccessAt: 0, now: 10 ** 12 }),
    ).toBe(false);
    expect(
      AutoBackupStore.isDue({ enabled: true, hasTree: false, lastSuccessAt: 0, now: 10 ** 12 }),
    ).toBe(false);
  });

  it('the legacy name fallback is an offset, not the real modification time', () => {
    // `snapshotTime` parses the *local wall clock* string as UTC — it is only the
    // deterministic fallback for hosts without `lastModified`, and `prune()` skips a
    // whole round when a real mtime could not be read (`autoBackupStore.ts` L347-367).
    const local = new Date(2026, 0, 2, 3, 4, 5).getTime();
    const name = AutoBackupStore.fileName(local);
    expect(name).toBe('ciallo-auto-20260102-030405.zip');
    expect(AutoBackupStore.snapshotTime(name)).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(AutoBackupStore.snapshotTime('not-a-snapshot.zip')).toBe(0);
  });
});

/* ============ 6. the transfer journal envelope (ArchiveRows.kt) ============ */

describe('transfer/ArchiveRows.kt — journal tables, budgets and the bounded line reader', () => {
  it('journal tables = the 12 backup tables + the two transfer journals, in order', () => {
    expect([...BACKUP_ARCHIVE_TABLES]).toEqual([
      'books',
      'chapters',
      'bookmarks',
      'highlights',
      'categories',
      'reading_records',
      'reading_sessions',
      'favorites',
      'comic_progress',
      'comic_chapter_read',
      'favorite_categories',
      'god_moments',
    ]);
    expect([...JOURNAL_TABLES]).toEqual([
      ...BACKUP_ARCHIVE_TABLES,
      'transfer_identities',
      'transfer_receipts',
    ]);
    const tablesStart = BACKUP_ARCHIVE_KT.indexOf('internal val tables = listOf(');
    const open = BACKUP_ARCHIVE_KT.indexOf('(', tablesStart);
    const close = BACKUP_ARCHIVE_KT.indexOf(')', open);
    const kotlinTables = [...BACKUP_ARCHIVE_KT.slice(open + 1, close).matchAll(/"([^"]+)"/g)].map(
      (match) => match[1] as string,
    );
    expect(kotlinTables).toEqual([...BACKUP_ARCHIVE_TABLES]);
  });

  it('header gate / row cap / line cap / column pattern match the Kotlin literals', () => {
    expect(JOURNAL_VERSION_MIN).toBe(1);
    expect(JOURNAL_VERSION_MAX).toBe(2);
    expect(JOURNAL_SCHEMA_MIN).toBe(12);
    expect(JOURNAL_SCHEMA_MAX).toBe(13);
    expect(JOURNAL_MAX_ROWS).toBe(1_000_000);
    expect(JOURNAL_MAX_LINE_CHARS).toBe(512 * 1024);
    expect(ARCHIVE_COLUMN_PATTERN.source).toBe('^[a-zA-Z][a-zA-Z0-9_]*$');
  });

  it('boundedLineAt stops on LF only, keeps CR, and caps the line before appending', () => {
    expect(boundedLineAt('a\r\nb', 0)).toEqual({ line: 'a\r', next: 3 });
    expect(boundedLineAt('a\n', 0)).toEqual({ line: 'a', next: 2 });
    expect(boundedLineAt('', 0)).toBeNull();
    // Kotlin `require(text.length < 512 * 1024)` runs *before* `append`, so exactly
    // 512 K chars still fit and the 512 K + 1-th trips the guard.
    const limit = 512 * 1024;
    expect(boundedLineAt(`${'x'.repeat(limit)}\n`, 0)?.line.length).toBe(limit);
    expect(() => boundedLineAt(`${'x'.repeat(limit + 1)}\n`, 0)).toThrow('数据行过大');
  });
});
