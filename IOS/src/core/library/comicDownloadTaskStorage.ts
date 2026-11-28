import { DownloadTaskRepository, type DownloadTaskRecord } from '@core/download/downloadTaskRepository';
import { SettingsRepository } from '@core/settings/settingsRepository';
import type { SQLiteDatabase } from '@platform/interfaces';

const migrationKey = 'comic_download_tasks_migrated_v1';

export interface ComicDownloadTaskStorage {
  load(): Promise<{ rows: readonly DownloadTaskRecord[]; migrated: boolean }>;
  save(rows: readonly DownloadTaskRecord[], options?: { remove?: string; migrated?: boolean }): Promise<void>;
}

/** Comic descriptors share Android's download_tasks table. Only this manager writes comic rows. */
export function createComicDownloadTaskStorage(database: SQLiteDatabase): ComicDownloadTaskStorage {
  const transaction = database.transaction;
  if (!transaction) throw new Error('漫画下载任务需要事务支持');

  return {
    load: () => transaction(async (db) => {
      const repository = new DownloadTaskRepository(db);
      const rows = (await repository.getAllTasks()).filter((row) => row.format === 'comic');
      const migrated = await new SettingsRepository(db).getBoolean(migrationKey, false);
      return { rows, migrated };
    }),
    save: (rows, options) => transaction(async (db) => {
      const repository = new DownloadTaskRepository(db);
      if (options?.remove && (await repository.getTask(options.remove))?.format === 'comic') {
        await repository.deleteTask(options.remove);
      }
      for (const row of rows) {
        const old = await repository.getTask(row.id);
        if (row.format !== 'comic' || (old && old.format !== 'comic')) throw new Error('漫画下载任务标识冲突');
        if (old && options?.migrated) continue;
        if (old?.downloadUrl === row.downloadUrl && old.status === row.status && old.filePath === row.filePath &&
            old.progress === row.progress && old.errorMessage === row.errorMessage) continue;
        await repository.insertOrUpdate(row);
      }
      if (options?.migrated) await new SettingsRepository(db).setBoolean(migrationKey, true);
    }),
  };
}
