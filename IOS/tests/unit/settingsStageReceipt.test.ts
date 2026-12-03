/**
 * Settings manual-restore stage receipt — crash recovery regression.
 *
 * Reproduces the reported lifetime without any native plugin: a preview stage is
 * created, its exact UUID is persisted in the app-private receipt, then the
 * process "dies" (no unmount cleanup runs). The next cold-start recovery must
 * discard that exact stage, after the import/undo journals have recovered.
 *
 * Also pins fail-closed behavior for malformed receipts, retention when the
 * native discard fails, idempotent/repeated acquisition, and the ordering that
 * protects a pending import rollback.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  importPending: vi.fn<() => Promise<null>>(async () => null),
  undoPending: vi.fn<() => Promise<null>>(async () => null),
  discard: vi.fn<(stageId: string) => Promise<void>>(async () => {}),
}));

vi.mock('@platform/ios-native/importJournalPort', () => ({
  NativeImportJournalFiles: class {
    pending = native.importPending;
    prepare = async () => {};
    restore = async () => {};
    finish = async () => {};
    discard = async () => {};
  },
}));
vi.mock('@platform/ios-native/undoJournalPort', () => ({
  NativeImportUndoFiles: class {
    pending = native.undoPending;
    available = async () => null;
    begin = async () => null;
    restore = async () => {};
    finish = async () => {};
  },
}));
vi.mock('@platform/ios-native/importPreferences', () => ({
  NativeImportPreferences: class {},
}));
vi.mock('@platform/ios-native/portableArchivePort', () => ({
  NativePortableArchivePort: class {
    async discard(stageId: string): Promise<void> {
      await native.discard(stageId);
    }
  },
}));

import { getPlatform } from '@platform/index';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { recoverNativeTransferState } from '@platform/ios-native/transferJournalRuntime';
import {
  SETTINGS_STAGE_RECEIPT_PATH,
  acquireSettingsStageReceipt,
  recoverSettingsStageReceipt,
  releaseSettingsStageReceipt,
} from '@platform/ios-native/settingsStageReceipt';

const STAGE = 'b216ddf5-8b4b-40b0-8326-ffe6c104ae24';
const OTHER = 'c316ddf5-8b4b-40b0-8326-ffe6c104ae24';
const PICKED = 'd416ddf5-8b4b-40b0-8326-ffe6c104ae24';
const receiptText = async (fs: MemoryFileSystem): Promise<string> =>
  new TextDecoder().decode(await fs.readFile(SETTINGS_STAGE_RECEIPT_PATH));

function platformWith(fs: MemoryFileSystem) {
  return { ...getPlatform(), fs };
}

afterEach(() => {
  native.importPending.mockReset().mockResolvedValue(null);
  native.undoPending.mockReset().mockResolvedValue(null);
  native.discard.mockReset().mockResolvedValue(undefined);
});

describe('Settings preview stage receipt', () => {
  it('persists the exact stage before the preview and recovers only that stage after a process death', async () => {
    const fs = new MemoryFileSystem();
    const platform = platformWith(fs);

    // SettingsPage acquisition point: stage UUID is written before the dialog.
    await acquireSettingsStageReceipt(fs, STAGE);
    expect(JSON.parse(await receiptText(fs))).toMatchObject({ version: 1, stageId: STAGE });
    // A repeated acquisition of the same stage is idempotent.
    await acquireSettingsStageReceipt(fs, STAGE);

    // "Process death": the JS owner is gone; only the receipt survives.
    await recoverNativeTransferState(platform);

    expect(native.discard.mock.calls).toEqual([[STAGE]]);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('recovers only after both import and undo journal recovery succeed', async () => {
    const fs = new MemoryFileSystem();
    const platform = platformWith(fs);
    await acquireSettingsStageReceipt(fs, STAGE);
    native.importPending.mockRejectedValueOnce(new Error('导入恢复待完成'));

    await expect(recoverNativeTransferState(platform)).rejects.toThrow('导入恢复待完成');
    expect(native.discard).not.toHaveBeenCalled();
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);

    await recoverNativeTransferState(platform);
    expect(native.discard.mock.calls).toEqual([[STAGE]]);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('retains the receipt until the native exact-ID discard succeeds, then retries', async () => {
    const fs = new MemoryFileSystem();
    await acquireSettingsStageReceipt(fs, STAGE);
    native.discard.mockRejectedValueOnce(new Error('原生暂存删除失败'));

    await expect(recoverSettingsStageReceipt(fs, (id) => native.discard(id))).rejects.toThrow(
      '原生暂存删除失败',
    );
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);

    await recoverSettingsStageReceipt(fs, (id) => native.discard(id));
    expect(native.discard.mock.calls).toEqual([[STAGE], [STAGE]]);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('recovers a v2 pickup: retryable discard failure retains both picked copies, then success removes exactly those two paths', async () => {
    const fs = new MemoryFileSystem();
    const incoming = `transfer/${PICKED}.incoming`;
    const part = `transfer/${PICKED}.incoming.part`;
    const unrelated = `transfer/${OTHER}.incoming`;
    // Acquisition happens before inspect(), so none of the reserved paths exist yet.
    await acquireSettingsStageReceipt(fs, STAGE, PICKED);
    expect(JSON.parse(await receiptText(fs))).toMatchObject({
      version: 2,
      stageId: STAGE,
      pickedSessionId: PICKED,
    });

    await fs.writeFile(incoming, new Uint8Array([1]));
    await fs.writeFile(part, new Uint8Array([2]));
    await fs.writeFile(unrelated, new Uint8Array([3]));

    // Retryable native discard failure: receipt and every artifact must survive.
    await expect(
      recoverSettingsStageReceipt(fs, async () => {
        throw new Error('原生暂存删除失败');
      }),
    ).rejects.toThrow('原生暂存删除失败');
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);
    expect(await fs.exists(incoming)).toBe(true);
    expect(await fs.exists(part)).toBe(true);
    expect(await fs.exists(unrelated)).toBe(true);

    const discard = vi.fn<(stageId: string) => Promise<void>>(async () => {});
    await recoverSettingsStageReceipt(fs, discard);

    expect(discard.mock.calls).toEqual([[STAGE]]);
    expect(await fs.exists(incoming)).toBe(false);
    expect(await fs.exists(part)).toBe(false);
    expect(await fs.exists(unrelated)).toBe(true);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('keeps a v2 pointer when a silent no-op delete leaves the named file behind, then clears it on retry', async () => {
    const fs = new MemoryFileSystem();
    const incoming = `transfer/${PICKED}.incoming`;
    const part = `transfer/${PICKED}.incoming.part`;
    await acquireSettingsStageReceipt(fs, STAGE, PICKED);
    await fs.writeFile(incoming, new Uint8Array([1]));
    await fs.writeFile(part, new Uint8Array([2]));

    // Production NativeFileSystem.delete swallows I/O failures. Model that as a
    // delete that resolves while leaving the exact `.incoming` file in place.
    const realDelete = fs.delete.bind(fs);
    const deleteSpy = vi.spyOn(fs, 'delete').mockImplementation(async (path: string) => {
      if (path === incoming) return;
      await realDelete(path);
    });

    await expect(
      recoverSettingsStageReceipt(fs, async () => {}),
    ).rejects.toThrow('删除失败');
    // The pointer survives so the next launch can retry the exact cleanup.
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);
    expect(await fs.exists(incoming)).toBe(true);

    // Retry against a filesystem whose delete now really works.
    deleteSpy.mockRestore();
    await recoverSettingsStageReceipt(fs, async () => {});
    expect(await fs.exists(incoming)).toBe(false);
    expect(await fs.exists(part)).toBe(false);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('keeps booting on a failed startup discard and retries on the next launch', async () => {
    const fs = new MemoryFileSystem();
    const platform = platformWith(fs);
    await acquireSettingsStageReceipt(fs, STAGE);
    native.discard.mockRejectedValueOnce(new Error('原生暂存删除失败'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(recoverNativeTransferState(platform)).resolves.toBeUndefined();
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);
    expect(warn).toHaveBeenCalled();

    await recoverNativeTransferState(platform);
    expect(native.discard.mock.calls).toEqual([[STAGE], [STAGE]]);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('fails closed on a malformed receipt: no stage is deleted and no stage is guessed', async () => {
    const fs = new MemoryFileSystem();
    await fs.writeFile(SETTINGS_STAGE_RECEIPT_PATH, new TextEncoder().encode('{"stageId":"../staging"}'));
    await recoverSettingsStageReceipt(fs, (id) => native.discard(id));

    expect(native.discard).not.toHaveBeenCalled();
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });

  it('refuses to overwrite a live receipt for another stage and releases only an exact match', async () => {
    const fs = new MemoryFileSystem();
    await acquireSettingsStageReceipt(fs, STAGE);

    await expect(acquireSettingsStageReceipt(fs, OTHER)).rejects.toThrow('尚未清理');
    // A non-matching release must not delete the receipt (ownership stays put).
    await releaseSettingsStageReceipt(fs, OTHER);
    expect(JSON.parse(await receiptText(fs)).stageId).toBe(STAGE);

    await releaseSettingsStageReceipt(fs, STAGE);
    expect(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
  });
});
