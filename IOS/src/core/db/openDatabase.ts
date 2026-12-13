import type { SQLiteDatabase, SqliteExecutor } from '@platform/interfaces';
import {
  createIndexSql,
  createTableSql,
  MIGRATION_14_15_COLUMNS,
  TABLES,
} from './schemaV15';
import { MIGRATION_13_14 } from './roomMigrations';

// Local-only optional columns. Keep the shared Room and portable schemas intact.
const bookmarkExtras = [
  { name: 'rawTextOffset', type: 'INTEGER', notNull: false },
  { name: 'rawTextHash', type: 'TEXT', notNull: false },
] as const;

export const APP_DATABASE_FILENAME = 'novel-reader.db';

/**
 * `CREATE TABLE IF NOT EXISTS` never adds columns to an existing table. Android
 * Room runs its migration chain on upgrade; this port must do the equivalent for
 * additive columns, and it must do so for every installed profile:
 *
 *  - v13 → v14: `download_tasks.progress` (`MIGRATION_13_14`, which also backfills
 *    the value from `status` / byte counters, so the whole step runs at once when
 *    the column is missing);
 *  - v14 → v15: `chapters.formatting`, `chapters.writingMode`,
 *    `highlights.startOffset`, `highlights.endOffset`, `highlights.markStyle`
 *    (`MIGRATION_14_15`).
 *
 * Why per column and not "run `MIGRATION_14_15` when `formatting` is missing":
 * a previous startup can have been interrupted between two `ALTER TABLE`s (SQLite
 * DDL is atomic per statement, the chain is not). Re-running the whole chain would
 * then fail with `duplicate column name: formatting` and the app would never reach
 * a v15 schema. Each statement is therefore guarded by its own `PRAGMA table_info`
 * probe, which makes the step idempotent and repairs a partially migrated profile.
 *
 * The managed startup transaction also keeps the progress column and its backfill
 * together. Per-column checks still repair existing partially migrated profiles.
 */
async function ensureAdditiveColumns(db: SqliteExecutor): Promise<void> {
  const tables = new Map<string, Set<string>>();
  const columnsOf = async (table: string): Promise<Set<string>> => {
    const cached = tables.get(table);
    if (cached !== undefined) return cached;
    const rows = await db.query<{ name: string }>(`PRAGMA table_info("${table}")`);
    const names = new Set(rows.map((row) => row.name));
    tables.set(table, names);
    return names;
  };

  // v13 → v14 (`download_tasks.progress`). An empty `PRAGMA` means the table does
  // not exist at all yet — `CREATE TABLE` above already emitted the v15 shape.
  const downloadColumns = await columnsOf('download_tasks');
  if (downloadColumns.size > 0 && !downloadColumns.has('progress')) {
    await MIGRATION_13_14.migrate(db);
    downloadColumns.add('progress');
  }

  // v14 → v15, in Kotlin order, one guarded statement at a time.
  for (const column of MIGRATION_14_15_COLUMNS) {
    const names = await columnsOf(column.table);
    if (names.size === 0) continue;
    if (names.has(column.column)) continue;
    await db.execute(column.statement);
    names.add(column.column);
  }
  const bookmarks = await columnsOf('bookmarks');
  for (const { name, type } of bookmarkExtras) {
    if (bookmarks.size && !bookmarks.has(name)) {
      await db.execute(`ALTER TABLE bookmarks ADD COLUMN ${name} ${type}`);
    }
  }
  // Import undo uses CREATE TABLE AS SELECT * and requires the exact live
  // layout. Upgrade only this app's existing v15 snapshot (or its prefix
  // after an interrupted upgrade). Never recreate or discard a snapshot.
  const undo = await db.query<{ name: string; type: string }>('PRAGMA table_info("_ciallo_undo_bookmarks")');
  const original = TABLES.find((table) => table.name === 'bookmarks')!.columns;
  const expected = [...original, ...bookmarkExtras];
  if (undo.length >= original.length && undo.length < expected.length &&
      undo.every(({ name, type }, i) => name === expected[i]?.name &&
        (type === 'INT' ? 'INTEGER' : type) === expected[i]?.type)) {
    for (const { name, type } of expected.slice(undo.length)) {
      await db.execute(`ALTER TABLE "_ciallo_undo_bookmarks" ADD COLUMN "${name}" ${type}`);
    }
  }
}

export async function openAppDatabase(platform: { db: SQLiteDatabase }): Promise<void> {
  const db = platform.db;
  await db.open({ name: APP_DATABASE_FILENAME });
  for (const table of TABLES) {
    await db.execute(createTableSql(table.name === 'bookmarks'
      ? { ...table, columns: [...table.columns, ...bookmarkExtras] }
      : table));
    for (const index of table.indices) {
      await db.execute(createIndexSql(table, index));
    }
  }
  if (db.transaction) await db.transaction(ensureAdditiveColumns);
  else await ensureAdditiveColumns(db);
}
