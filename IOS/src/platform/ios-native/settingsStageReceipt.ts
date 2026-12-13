import { isTransferSessionId } from '@core/transfer/transferWire';
import type { FileSystemApi } from '@platform/interfaces';

/**
 * Durable pointer to the one native `transfer/staging/<uuid>` that the Settings
 * manual-restore preview owns.
 *
 * `NativePortableArchivePort.inspect()` creates the stage, but SettingsPage only
 * learns its UUID after `inspect()` returns. If the process is killed while the
 * confirmation dialog is open, both the JS owner and the stage are lost. This
 * fixed, app-private receipt is written before the dialog appears and is cleared
 * only after the native exact-ID discard succeeds, so the next cold start can
 * discard that exact stage.
 *
 * v2 additionally reserves the picked transfer session. Its exact
 * `transfer/<session>.incoming` and `.incoming.part` names are owned by this
 * receipt, so a cold start can remove those copies before forgetting the
 * pointer. v1 receipts remain readable and recoverable.
 *
 * Deliberately not a directory scan and not a per-stage key: recovery reads this
 * one path only. A malformed receipt authorizes no stage deletion (fail closed).
 */
export const SETTINGS_STAGE_RECEIPT_PATH = 'settings/settings-restore-stage.json';
const RECEIPT_OWNER = 'settings-restore-stage';
const RECEIPT_VERSION_V1 = 1;
const RECEIPT_VERSION_V2 = 2;
const MAX_RECEIPT_BYTES = 4096;

export interface SettingsStageReceiptV1 {
  version: 1;
  owner: typeof RECEIPT_OWNER;
  stageId: string;
  createdAt: number;
}

export interface SettingsStageReceiptV2 {
  version: 2;
  owner: typeof RECEIPT_OWNER;
  stageId: string;
  pickedSessionId: string;
  createdAt: number;
}

export type SettingsStageReceipt = SettingsStageReceiptV1 | SettingsStageReceiptV2;

type ReceiptRead =
  | { kind: 'absent' }
  | { kind: 'valid'; receipt: SettingsStageReceipt }
  | { kind: 'invalid' };

/* Lifecycle writes are serialized so a repeated pick, a release, and a startup
 * recovery can never interleave a read-modify-write on the single slot. */
let tail: Promise<void> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function reservedIncomingPaths(pickedSessionId: string): readonly [string, string] {
  return [`transfer/${pickedSessionId}.incoming`, `transfer/${pickedSessionId}.incoming.part`];
}

/**
 * Delete `path` and prove it is gone. `NativeFileSystem.delete` intentionally
 * swallows I/O errors, so resolution alone cannot distinguish a real delete
 * from a silent no-op. Refusing to forget the pointer while a named artifact
 * still exists keeps recovery retryable on the next attempt.
 */
async function deleteExact(fs: FileSystemApi, path: string): Promise<void> {
  if (!(await fs.exists(path))) return;
  await fs.delete(path);
  if (await fs.exists(path)) throw new Error('备份临时文件删除失败，请重新打开应用后再试');
}

/** The v2 receipt authorizes deletion of these exact reserved names only. */
async function removeReservedIncoming(fs: FileSystemApi, pickedSessionId: string): Promise<void> {
  for (const path of reservedIncomingPaths(pickedSessionId)) {
    await deleteExact(fs, path);
  }
}

/** Refuse to overwrite a name this receipt would later delete on recovery. */
async function preflightReservedPaths(
  fs: FileSystemApi,
  stageId: string,
  pickedSessionId: string,
): Promise<void> {
  for (const path of [`transfer/staging/${stageId}`, ...reservedIncomingPaths(pickedSessionId)]) {
    if (await fs.exists(path)) {
      throw new Error('预留的备份临时路径已被占用，请重新打开应用后再试');
    }
  }
}

async function read(fs: FileSystemApi): Promise<ReceiptRead> {
  if (!(await fs.exists(SETTINGS_STAGE_RECEIPT_PATH))) return { kind: 'absent' };
  if (fs.size !== undefined) {
    const size = await fs.size(SETTINGS_STAGE_RECEIPT_PATH);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_RECEIPT_BYTES) {
      return { kind: 'invalid' };
    }
  }
  // I/O errors propagate (retry later); only unparsable/shape-invalid content
  // is reported as invalid so recovery cannot mistake a transient read error
  // for a corrupt receipt.
  const bytes = await fs.readFile(SETTINGS_STAGE_RECEIPT_PATH);
  if (bytes.length > MAX_RECEIPT_BYTES) return { kind: 'invalid' };
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { kind: 'invalid' };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { kind: 'invalid' };
  }
  const receipt = value as Record<string, unknown>;
  const keys = Object.keys(receipt);
  if (
    receipt.owner !== RECEIPT_OWNER ||
    !isTransferSessionId(receipt.stageId) ||
    typeof receipt.createdAt !== 'number' ||
    !Number.isSafeInteger(receipt.createdAt) ||
    receipt.createdAt < 0
  ) {
    return { kind: 'invalid' };
  }
  if (receipt.version === RECEIPT_VERSION_V1) {
    if (keys.length !== 4) return { kind: 'invalid' };
    return {
      kind: 'valid',
      receipt: {
        version: RECEIPT_VERSION_V1,
        owner: RECEIPT_OWNER,
        stageId: receipt.stageId,
        createdAt: receipt.createdAt,
      },
    };
  }
  if (receipt.version === RECEIPT_VERSION_V2) {
    if (keys.length !== 5 || !isTransferSessionId(receipt.pickedSessionId)) {
      return { kind: 'invalid' };
    }
    return {
      kind: 'valid',
      receipt: {
        version: RECEIPT_VERSION_V2,
        owner: RECEIPT_OWNER,
        stageId: receipt.stageId,
        pickedSessionId: receipt.pickedSessionId,
        createdAt: receipt.createdAt,
      },
    };
  }
  return { kind: 'invalid' };
}

async function write(
  fs: FileSystemApi,
  stageId: string,
  pickedSessionId?: string,
): Promise<void> {
  const receipt: SettingsStageReceipt = pickedSessionId === undefined
    ? { version: RECEIPT_VERSION_V1, owner: RECEIPT_OWNER, stageId, createdAt: Date.now() }
    : { version: RECEIPT_VERSION_V2, owner: RECEIPT_OWNER, stageId, pickedSessionId, createdAt: Date.now() };
  const bytes = new TextEncoder().encode(JSON.stringify(receipt));
  if (fs.writeFileAtomic !== undefined) await fs.writeFileAtomic(SETTINGS_STAGE_RECEIPT_PATH, bytes);
  else await fs.writeFile(SETTINGS_STAGE_RECEIPT_PATH, bytes);
}

/**
 * Record `stageId` before the restore confirmation is shown.
 *
 * A different valid receipt means an earlier preview still has not been
 * released (or startup recovery has not run). Overwriting it would leak that
 * stage, so refuse. A malformed receipt is also refused rather than guessed at.
 * Calling again with the same reservation is idempotent.
 *
 * Supplying `pickedSessionId` writes a v2 receipt and requires all three exact
 * reserved names (stage, `.incoming`, `.incoming.part`) to be free first.
 */
export function acquireSettingsStageReceipt(
  fs: FileSystemApi,
  stageId: string,
  pickedSessionId?: string,
): Promise<void> {
  if (!isTransferSessionId(stageId)) return Promise.reject(new Error('归档暂存身份无效'));
  if (pickedSessionId !== undefined && !isTransferSessionId(pickedSessionId)) {
    return Promise.reject(new Error('迁移文件身份无效'));
  }
  return serialized(async () => {
    const current = await read(fs);
    if (current.kind === 'invalid') throw new Error('备份暂存回执损坏，已停止恢复以保护本机数据');
    if (current.kind === 'valid') {
      if (current.receipt.stageId !== stageId) {
        throw new Error('上一次备份的临时文件尚未清理，请重新打开应用后再试');
      }
      if (pickedSessionId === undefined) return;
      if (current.receipt.version !== RECEIPT_VERSION_V2 ||
          current.receipt.pickedSessionId !== pickedSessionId) {
        throw new Error('上一次备份的临时文件尚未清理，请重新打开应用后再试');
      }
      return;
    }
    if (pickedSessionId !== undefined) {
      await preflightReservedPaths(fs, stageId, pickedSessionId);
    }
    await write(fs, stageId, pickedSessionId);
  });
}

/**
 * Clear the receipt after the exact native discard succeeded.
 *
 * Only an exact stage match is removed; a receipt for another stage or a
 * malformed one is left for startup recovery. This function never deletes a
 * stage. For v2, the exact reserved incoming names are removed before the
 * pointer is forgotten; a failed delete keeps the receipt for a retry.
 */
export function releaseSettingsStageReceipt(fs: FileSystemApi, stageId: string): Promise<void> {
  if (!isTransferSessionId(stageId)) return Promise.reject(new Error('归档暂存身份无效'));
  return serialized(async () => {
    const current = await read(fs);
    if (current.kind === 'valid' && current.receipt.stageId === stageId) {
      if (current.receipt.version === RECEIPT_VERSION_V2) {
        await removeReservedIncoming(fs, current.receipt.pickedSessionId);
      }
      await deleteExact(fs, SETTINGS_STAGE_RECEIPT_PATH);
    }
  });
}

/**
 * Cold-start recovery. Must run only after both import and undo journal
 * recovery succeeded, so a pending rollback can never lose its input stage.
 *
 * `discard` is the native exact-ID discard. The receipt survives a failed
 * discard (retry on the next launch) and is removed only after success. For v2,
 * success also removes the exact reserved incoming names before the pointer.
 * A malformed receipt is cleared without touching any staging directory.
 */
export function recoverSettingsStageReceipt(
  fs: FileSystemApi,
  discard: (stageId: string) => Promise<void>,
): Promise<string | null> {
  return serialized(async () => {
    const current = await read(fs);
    if (current.kind === 'absent') return null;
    if (current.kind === 'invalid') {
      // Fail closed: no stage is named by a trustworthy receipt, so delete no
      // stage. Removing the corrupt pointer is safe and unblocks future picks.
      await fs.delete(SETTINGS_STAGE_RECEIPT_PATH);
      return null;
    }
    await discard(current.receipt.stageId);
    if (current.receipt.version === RECEIPT_VERSION_V2) {
      await removeReservedIncoming(fs, current.receipt.pickedSessionId);
    }
    await deleteExact(fs, SETTINGS_STAGE_RECEIPT_PATH);
    return current.receipt.stageId;
  });
}
