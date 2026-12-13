import type { PlatformBundle } from '@platform/index';
import { TransferImportJournal } from '@core/transfer/importJournal';
import { NativeImportJournalFiles } from './importJournalPort';
import { NativeImportPreferences } from './importPreferences';
import { TransferUndoJournal } from '@core/transfer/undoJournal';
import { NativeImportUndoFiles } from './undoJournalPort';
import { NativePortableArchivePort } from './portableArchivePort';
import { recoverSettingsStageReceipt } from './settingsStageReceipt';

export function createNativeTransferJournal(platform: PlatformBundle, sourceIds: readonly string[] = []): TransferImportJournal {
  return new TransferImportJournal(platform.db, new NativeImportJournalFiles(), new NativeImportPreferences(platform.secure, window.localStorage, sourceIds));
}
export function createNativeTransferUndoJournal(platform: PlatformBundle): TransferUndoJournal {
  return new TransferUndoJournal(platform.db, new NativeImportUndoFiles(), new NativeImportPreferences(platform.secure, window.localStorage));
}
export async function recoverNativeTransferState(platform: PlatformBundle): Promise<void> {
  await createNativeTransferJournal(platform).recover(); await createNativeTransferUndoJournal(platform).recover();
  // Only reachable after both journal recoveries succeeded: a pending import
  // rollback still owns its input stage. This discards one exact Settings-
  // preview stage named by the receipt, never a directory scan. A failed
  // discard keeps the receipt for the next cold start and must not brick boot.
  try {
    await recoverSettingsStageReceipt(platform.fs, (stageId) => new NativePortableArchivePort().discard(stageId));
  } catch (error) {
    console.warn('[transfer] 暂存回执清理失败，将在下次启动重试', error);
  }
}
