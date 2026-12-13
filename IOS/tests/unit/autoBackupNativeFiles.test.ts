import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { createTableSql, TABLES } from '@core/db/schemaV12';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { createIosNativePlatform } from '@platform/ios-native';
import { AUTO_BACKUP_FOLDER, AutoBackupRuntime, createNativeAutoBackupArchivePort } from '@platform/autoBackupRuntime';
import { recoverSettingsStageReceipt, SETTINGS_STAGE_RECEIPT_PATH } from '@platform/ios-native/settingsStageReceipt';

// Metadata-only Capacitor bridge. A read/write of archive bytes is an error:
// the only bytes allowed across the JS bridge belong to the tiny receipt.
const bridge = vi.hoisted(() => ({
  files: new Map<string, { size: number; data?: string }>(),
  outgoing: 'transfer/test.outgoing',
  archiveSize: 2 ** 31 + 12,
  inspect: vi.fn(),
  discard: vi.fn(),
  importArchive: vi.fn(),
  copy: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true },
  registerPlugin: () => new Proxy({}, { get: (_, method) => async ({ path, data }: { path: string; data: string }) => {
    if (method === 'writeAtomic') {
      expect(path).toBe('settings/settings-restore-stage.json');
      bridge.files.set(path, { size: atob(data).length, data });
    }
    if (method === 'digest') {
      expect(bridge.files.get(path)?.size).toBe(bridge.archiveSize);
      return { sha256: 'ab'.repeat(32) };
    }
    return {};
  } }),
}));
vi.mock('@capacitor/app', () => ({ App: { getInfo: async () => ({ version: '1', build: '1' }) } }));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Filesystem: {
    stat: async ({ path }: { path: string }) => {
      const entry = bridge.files.get(path);
      if (!entry) throw new Error('missing');
      return { type: 'file', size: entry.size, mtime: 1_700_000_000_000 };
    },
    mkdir: vi.fn(),
    copy: bridge.copy,
    rename: async ({ from, to }: { from: string; to: string }) => {
      if (from === bridge.outgoing) throw new Error('first launch: no temp folder');
      bridge.files.set(to, bridge.files.get(from)!);
      bridge.files.delete(from);
    },
    deleteFile: async ({ path }: { path: string }) => { bridge.files.delete(path); },
    readFile: async ({ path }: { path: string }) => {
      expect(path).toBe('settings/settings-restore-stage.json');
      return { data: bridge.files.get(path)?.data };
    },
    readdir: async ({ path }: { path: string }) => ({
      files: [...bridge.files.keys()].filter((key) => key.startsWith(path + '/')).map((key) => ({ name: key.slice(path.length + 1) })),
    }),
  },
}));
vi.mock('@platform/ios-native/archiveExportRuntime', () => ({
  exportNativeArchive: async () => {
    bridge.files.set(bridge.outgoing, { size: bridge.archiveSize });
    return { path: bridge.outgoing };
  },
}));
vi.mock('@platform/ios-native/archiveImportRuntime', () => ({ importNativeArchive: bridge.importArchive }));
vi.mock('@platform/ios-native/portableArchivePort', () => ({
  NativePortableArchivePort: class {
    inspect = bridge.inspect;
    discard = bridge.discard;
  },
}));

async function setup() {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-native.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  const platform = createIosNativePlatform();
  // Exercise the same shelf before and after native inspection: export from a populated
  // device, then restore onto an empty one. This bridge never touches a real database.
  const count = vi.spyOn(platform.db, 'query').mockResolvedValue([{ count: 1 }]);
  const emptyShelf = () => { count.mockResolvedValue([{ count: 0 }]); };
  const runtime = new AutoBackupRuntime({
    settings: new SettingsRepository(db), fs: platform.fs,
    db: platform.db,
    archive: createNativeAutoBackupArchivePort(platform), now: () => 1_700_000_000_000,
  });
  await runtime.attachDefaultFolder();
  return { runtime, fs: platform.fs, emptyShelf, count };
}

describe('iOS auto backup from the Settings entry point', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    bridge.files.clear();
    bridge.copy.mockImplementation(async ({ from, to }: { from: string; to: string }) => {
      bridge.files.set(to, { ...bridge.files.get(from)! });
    });
    bridge.inspect.mockImplementation(async (path: string, hash: string, stageId: string) => {
      const receipt = JSON.parse(atob(bridge.files.get(SETTINGS_STAGE_RECEIPT_PATH)!.data!));
      expect(receipt.stageId).toBe(stageId);
      expect(path).toBe('transfer/' + receipt.pickedSessionId + '.incoming');
      expect(hash).toBe('ab'.repeat(32));
      return { stageId };
    });
    bridge.importArchive.mockResolvedValue({ result: { added: 1 } });
  });

  it('publishes and restores a >2 GiB archive by path, not by JS byte arrays', async () => {
    const { runtime, emptyShelf } = await setup();
    expect((await runtime.backupNow()).ok).toBe(true);
    emptyShelf();
    const snapshot = await runtime.latest();
    const signal = new AbortController().signal;
    bridge.copy.mockClear();
    expect(await runtime.restoreLatest(signal)).toEqual({ added: 1 });
    expect(bridge.copy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      from: AUTO_BACKUP_FOLDER + '/' + snapshot!.name, to: expect.stringMatching(/^transfer\/.+\.incoming$/),
    }));
    expect(bridge.importArchive).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'REPLACE', signal, undefined);
    expect(bridge.discard).toHaveBeenCalledWith(bridge.inspect.mock.calls[0]![2]);
    expect([...bridge.files.keys()]).toEqual([AUTO_BACKUP_FOLDER + '/' + snapshot!.name]);
  });

  it('does not replace the previous same-second ZIP with a short copy', async () => {
    const { runtime } = await setup();
    expect((await runtime.backupNow()).ok).toBe(true);
    const previous = [...bridge.files.entries()];
    bridge.copy.mockImplementationOnce(async ({ from, to }: { from: string; to: string }) => {
      bridge.files.set(to, { ...bridge.files.get(from)! });
    }).mockImplementationOnce(async ({ to }: { to: string }) => { bridge.files.set(to, { size: 1 }); });
    expect((await runtime.backupNow()).ok).toBe(false);
    expect([...bridge.files.entries()]).toEqual(previous);
  });

  it('retains the exact stage and incoming names for startup after a failed discard', async () => {
    const { runtime, fs, emptyShelf } = await setup();
    await runtime.backupNow();
    emptyShelf();
    bridge.discard.mockRejectedValueOnce(new Error('disk busy'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await runtime.restoreLatest()).toEqual({ added: 1 });
    } finally { warning.mockRestore(); }
    const [incoming, , stageId] = bridge.inspect.mock.calls[0]!;
    expect(bridge.files.has(incoming)).toBe(true);
    expect(await recoverSettingsStageReceipt(fs, bridge.discard)).toBe(stageId);
    expect(bridge.files.has(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
    expect(bridge.files.has(incoming)).toBe(false);
    expect(await runtime.latest()).not.toBeNull();
  });

  it('does not replace a book imported while the native archive was being inspected', async () => {
    const { runtime, emptyShelf, count } = await setup();
    await runtime.backupNow();
    emptyShelf();
    const previous = [...bridge.files.entries()];
    bridge.inspect.mockImplementationOnce(async (_path: string, _hash: string, stageId: string) => {
      count.mockResolvedValue([{ count: 1 }]);
      return { stageId };
    });
    await expect(runtime.restoreLatest()).rejects.toThrow('书架');
    expect(bridge.inspect).toHaveBeenCalledOnce();
    expect(bridge.importArchive).not.toHaveBeenCalled();
    expect([...bridge.files.entries()]).toEqual(previous);
  });

  it('rejects oversize input before creating a copy and keeps the original snapshot', async () => {
    const { runtime, emptyShelf } = await setup();
    emptyShelf();
    const name = AUTO_BACKUP_FOLDER + '/ciallo-auto-20261121-190000.zip';
    bridge.files.set(name, { size: 2 ** 32 + 1 });
    await expect(runtime.restoreLatest()).rejects.toThrow('备份文件过大');
    expect(bridge.copy).not.toHaveBeenCalled();
    expect(bridge.importArchive).not.toHaveBeenCalled();
    expect([...bridge.files.keys()]).toEqual([name]);
  });

  it('rejects an invalid archive and releases only the reserved temporary files', async () => {
    const { runtime, emptyShelf } = await setup();
    await runtime.backupNow();
    emptyShelf();
    const previous = [...bridge.files.entries()];
    bridge.inspect.mockRejectedValueOnce(new Error('invalid manifest'));
    await expect(runtime.restoreLatest()).rejects.toThrow('invalid manifest');
    expect(bridge.importArchive).not.toHaveBeenCalled();
    expect([...bridge.files.entries()]).toEqual(previous);
  });
});
