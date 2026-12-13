import type { SQLiteDatabase, SqliteExecutor } from '@platform/interfaces';

/** Shared app connections queue behind legacy writers (e.g. title seeding).
 * Bare database adapters used by older callers still need an explicit transaction. */
export async function backupTransaction<T>(
  db: Pick<SQLiteDatabase, 'execute' | 'query' | 'transaction'>,
  operation: (tx: SqliteExecutor) => Promise<T>,
): Promise<T> {
  if (db.transaction) return db.transaction(operation);
  await db.execute('BEGIN');
  try {
    const result = await operation(db);
    await db.execute('COMMIT');
    return result;
  } catch (error) {
    await db.execute('ROLLBACK');
    throw error;
  }
}
