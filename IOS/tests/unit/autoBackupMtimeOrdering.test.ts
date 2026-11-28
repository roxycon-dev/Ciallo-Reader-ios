import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8 } from 'fflate';

/**
 * `audit-backup-runtime-parity.log` 的回归用例：**排序/恢复/清理只看真实 mtime**。
 *
 * Android `AutoBackupStore.kt:71-78` 读 provider 的 `COLUMN_LAST_MODIFIED`；iOS 旧实现从
 * 文件名 `ciallo-auto-yyyyMMdd-HHmmss.zip` 反解（`SimpleDateFormat` 的**本地墙钟**）
 * 却按 `Date.UTC` 解析 —— 时区/DST 一变，`latest()`（恢复点）与 `prune()`（删谁）
 * 就会指向错误的文件。下面每个用例都把「文件名时间」与「真实 mtime」**故意写反**，
 * 只让 mtime 决定结果。
 */

/** Capacitor `Filesystem` 的内存替身：行为与 iOS 适配器的调用面一一对应。 */
const native = vi.hoisted(() => ({
  /** path → { bytes(base64), mtime } */
  files: new Map<string, { data: string; mtime: number }>(),
  clock: 1_700_000_000_000,
  statCalls: 0,
}));

vi.mock('@capacitor/filesystem', () => {
  const missing: (path: string) => never = (path) => {
    throw new Error(`not found: ${path}`);
  };
  const Filesystem = {
    async stat({ path }: { path: string }) {
      native.statCalls += 1;
      const entry = native.files.get(path);
      if (entry === undefined) missing(path);
      return { type: 'file', size: entry.data.length, mtime: entry.mtime, uri: `file://${path}` };
    },
    async readFile({ path }: { path: string }) {
      const entry = native.files.get(path);
      if (entry === undefined) missing(path);
      return { data: entry.data };
    },
    async writeFile({ path, data }: { path: string; data: string }) {
      native.files.set(path, { data, mtime: native.clock });
      return { uri: `file://${path}` };
    },
    async appendFile({ path, data }: { path: string; data: string }) {
      const entry = native.files.get(path);
      if (entry === undefined) missing(path);
      native.files.set(path, { data: entry.data + data, mtime: native.clock });
    },
    async deleteFile({ path }: { path: string }) {
      native.files.delete(path);
    },
    async rename({ from, to }: { from: string; to: string }) {
      const entry = native.files.get(from);
      if (entry === undefined) missing(from);
      native.files.set(to, entry); // rename 不改内容、不改 mtime
      native.files.delete(from);
    },
    async readdir({ path }: { path: string }) {
      const prefix = `${path}/`;
      const files = [...native.files.keys()]
        .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map((key) => ({ name: key.slice(prefix.length) }));
      return { files };
    },
    async rmdir({ path }: { path: string }) {
      for (const key of [...native.files.keys()]) if (key.startsWith(`${path}/`)) native.files.delete(key);
    },
  };
  return { Filesystem, Directory: { Data: 'DATA' } };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true },
  registerPlugin: () => new Proxy({}, { get: () => async () => ({}) }),
}));

vi.mock('@capacitor/app', () => ({
  App: { getInfo: async () => ({ version: '1.0.0', build: '1' }) },
}));

import { AutoBackupStore } from '@core/backup/autoBackupStore';
import type { AutoBackupSnapshot } from '@core/backup/autoBackupStore';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { createTableSql, TABLES } from '@core/db/schemaV12';
import type { FileSystemApi } from '@platform/interfaces';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';

const FOLDER = 'backups/auto';
/** 2026-01-15T08:30:00Z，但**文件名按本地墙钟生成** —— 正是缺陷的来源。 */
const T_BASE = Date.UTC(2026, 0, 15, 8, 30, 0);
const HOUR = 60 * 60 * 1000;

async function openStore(fs: FileSystemApi): Promise<AutoBackupStore> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-mtime.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  const store = new AutoBackupStore(fs, new SettingsRepository(db));
  expect(await store.attachTree(FOLDER)).toBe(true);
  return store;
}

function names(snapshots: AutoBackupSnapshot[]): string[] {
  return snapshots.map((snapshot) => snapshot.name);
}

describe('AutoBackupStore.snapshots 以真实 mtime 为准（不是文件名）', () => {
  it('同一目录两个名字时间与 mtime 相反：新版靠 mtime 选对，旧逻辑会选错', async () => {
    const fs = new MemoryFileSystem(() => T_BASE);
    const store = await openStore(fs);

    // 「名字看起来很新」的 A 实际是**旧**文件；「名字看起来旧」的 B 才是刚写的。
    const oldLookingNew = 'ciallo-auto-20260120-120000.zip';
    const newLookingOld = 'ciallo-auto-20260110-090000.zip';
    await fs.writeFile(`${FOLDER}/${newLookingOld}`, strToU8('genuinely-newest'));
    await fs.writeFile(`${FOLDER}/${oldLookingNew}`, strToU8('genuinely-older'));
    fs.setLastModified(`${FOLDER}/${newLookingOld}`, T_BASE + 5 * HOUR);
    fs.setLastModified(`${FOLDER}/${oldLookingNew}`, T_BASE);

    const snapshots = await store.snapshots();
    expect(names(snapshots)).toEqual([newLookingOld, oldLookingNew]);
    expect(snapshots[0]?.modifiedAt).toBe(T_BASE + 5 * HOUR);
    // 旧实现（按名字 `Date.UTC`）的顺序恰好相反 —— 恢复点会指到那份旧文件：
    expect(AutoBackupStore.snapshotTime(oldLookingNew)).toBeGreaterThan(
      AutoBackupStore.snapshotTime(newLookingOld),
    );
  });

  it('文件名时间在本地墙钟与 UTC 之间摆动时，排序完全不变', async () => {
    const fs = new MemoryFileSystem(() => T_BASE);
    const store = await openStore(fs);

    // 三个名字在 UTC 与 UTC+14 / UTC−11 下大小关系不同，mtime 恒定递增。
    const entries: Array<[name: string, mtime: number]> = [
      ['ciallo-auto-20260301-001500.zip', T_BASE],
      ['ciallo-auto-20260228-235900.zip', T_BASE + HOUR],
      ['ciallo-auto-20260101-000100.zip', T_BASE + 2 * HOUR],
    ];
    for (const [name, mtime] of entries) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, mtime);
    }

    expect(names(await store.snapshots())).toEqual([
      'ciallo-auto-20260101-000100.zip',
      'ciallo-auto-20260228-235900.zip',
      'ciallo-auto-20260301-001500.zip',
    ]);
  });

  it('prune 保留 mtime 最新的 MAX_KEPT 份，删的是真正最旧的', async () => {
    const fs = new MemoryFileSystem(() => T_BASE);
    const store = await openStore(fs);

    // 五个文件：名字序与 mtime 序**完全相反**。
    const namesByAge = [
      'ciallo-auto-20260505-120000.zip', // 最旧
      'ciallo-auto-20260404-120000.zip',
      'ciallo-auto-20260303-120000.zip',
      'ciallo-auto-20260202-120000.zip',
      'ciallo-auto-20260101-120000.zip', // 最新
    ];
    for (const [index, name] of namesByAge.entries()) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T_BASE + index * HOUR);
    }

    expect(await store.prune()).toBe(true);
    expect((await fs.list(FOLDER)).sort()).toEqual([...namesByAge.slice(2)].sort());
    expect(names(await store.snapshots())).toEqual(namesByAge.slice(2).reverse());
  });

  it('同名重写会刷新 mtime，恢复点跟着移动', async () => {
    const fs = new MemoryFileSystem(() => T_BASE);
    const store = await openStore(fs);
    const older = 'ciallo-auto-20260101-000000.zip';
    const newer = 'ciallo-auto-20260102-000000.zip';
    await fs.writeFile(`${FOLDER}/${older}`, strToU8('a'));
    fs.setLastModified(`${FOLDER}/${older}`, T_BASE);
    await fs.writeFile(`${FOLDER}/${newer}`, strToU8('b'));
    fs.setLastModified(`${FOLDER}/${newer}`, T_BASE + HOUR);

    expect(names(await store.snapshots())).toEqual([newer, older]);
  });
});

describe('没有 mtime 元数据时的确定性回退', () => {
  /** 只暴露旧版 `FileSystemApi`（无 `lastModified`）的适配器。 */
  function legacyFs(inner: MemoryFileSystem): FileSystemApi {
    // 方法必须绑回实例：解构出来的函数丢了 `this`，`list()` 会抛错并被当成空目录。
    return {
      readFile: (path) => inner.readFile(path),
      writeFile: (path, data) => inner.writeFile(path, data),
      exists: (path) => inner.exists(path),
      delete: (path) => inner.delete(path),
      list: (dir) => inner.list(dir),
      size: (path) => inner.size(path),
      move: (from, to) => inner.move(from, to),
    };
  }

  it('宿主无 lastModified：退回文件名，顺序确定且可重复', async () => {
    const memory = new MemoryFileSystem(() => T_BASE);
    const store = await openStore(legacyFs(memory));
    for (const stamp of ['20260101-000000', '20260102-000000', '20260103-000000']) {
      await memory.writeFile(`${FOLDER}/ciallo-auto-${stamp}.zip`, strToU8(stamp));
    }

    const first = names(await store.snapshots());
    expect(first).toEqual([
      'ciallo-auto-20260103-000000.zip',
      'ciallo-auto-20260102-000000.zip',
      'ciallo-auto-20260101-000000.zip',
    ]);
    expect(names(await store.snapshots())).toEqual(first); // 幂等，不抖动
    // 回退仍按 MAX_KEPT 清理（不是「永不清理」，旧备份不会无界增长）。
    expect(await store.prune()).toBe(true);
    expect(await memory.list(FOLDER)).toHaveLength(3);
  });

  it('宿主有 lastModified 但某个文件 stat 失败：不猜时间，且整轮 prune 不删任何文件', async () => {
    const memory = new MemoryFileSystem(() => T_BASE);
    const store = await openStore(memory);
    // 四个文件，超出 MAX_KEPT=3；其中一个 stat 会抛错。
    const all = [
      'ciallo-auto-20260101-000000.zip',
      'ciallo-auto-20260102-000000.zip',
      'ciallo-auto-20260103-000000.zip',
      'ciallo-auto-20260104-000000.zip',
    ];
    for (const [index, name] of all.entries()) {
      await memory.writeFile(`${FOLDER}/${name}`, strToU8(name));
      memory.setLastModified(`${FOLDER}/${name}`, T_BASE + index * HOUR);
    }
    const flaky: FileSystemApi = {
      readFile: (path) => memory.readFile(path),
      writeFile: (path, data) => memory.writeFile(path, data),
      exists: (path) => memory.exists(path),
      delete: (path) => memory.delete(path),
      list: (dir) => memory.list(dir),
      lastModified: async (path) => {
        if (path === `${FOLDER}/${all[3]}`) throw new Error('stat failed');
        return memory.lastModified(path);
      },
    };
    const flakyStore = await openStore(flaky);

    const snapshots = await flakyStore.snapshots();
    // 时间未知的那份排到最后（不会被当成「最新」拿去恢复）。
    expect(snapshots.at(-1)?.name).toBe(all[3]);

    // 安全阀：排序不完整时一个都不删，绝不拿不可信顺序删用户备份。
    expect(await flakyStore.prune()).toBe(false);
    expect((await memory.list(FOLDER)).sort()).toEqual([...all].sort());
    void store;
  });
});

describe('MemoryFileSystem 维护 mtime 元数据（写 / 搬 / 删）', () => {
  let clock: { value: number };
  let fs: MemoryFileSystem;

  beforeEach(() => {
    clock = { value: T_BASE };
    fs = new MemoryFileSystem(() => clock.value);
  });

  it('write 打时间戳，rewrite 会推进，delete 后再写是新的', async () => {
    await fs.writeFile('a.zip', strToU8('1'));
    expect(await fs.lastModified('a.zip')).toBe(T_BASE);

    clock.value = T_BASE + 1000;
    await fs.writeFile('a.zip', strToU8('2'));
    expect(await fs.lastModified('a.zip')).toBe(T_BASE + 1000);

    await fs.delete('a.zip');
    await expect(fs.lastModified('a.zip')).rejects.toThrow(/file not found/);
    clock.value = T_BASE + 5000;
    await fs.writeFile('a.zip', strToU8('3'));
    expect(await fs.lastModified('a.zip')).toBe(T_BASE + 5000);
  });

  it('move 保留源时间戳（rename 不改文件）', async () => {
    await fs.writeFile('from.zip', strToU8('x'));
    fs.setLastModified('from.zip', T_BASE - HOUR);
    clock.value = T_BASE;
    await fs.move('from.zip', 'to.zip');
    expect(await fs.lastModified('to.zip')).toBe(T_BASE - HOUR);
    await expect(fs.lastModified('from.zip')).rejects.toThrow(/file not found/);
  });

  it('library 级操作（read / list / exists）不改时间戳', async () => {
    await fs.writeFile('dir/a.zip', strToU8('x'));
    const before = await fs.lastModified('dir/a.zip');
    clock.value = T_BASE + 9999;
    await fs.readFile('dir/a.zip');
    await fs.list('dir');
    await fs.exists('dir/a.zip');
    expect(await fs.lastModified('dir/a.zip')).toBe(before);
  });

  it('clear 同时清掉时间戳，不会留下幽灵 mtime', async () => {
    await fs.writeFile('a.zip', strToU8('x'));
    fs.clear();
    await expect(fs.lastModified('a.zip')).rejects.toThrow(/file not found/);
  });
});

describe('ios-native FilesystemApiAdapter 暴露真实 mtime（Filesystem.stat）', () => {
  beforeEach(() => {
    native.files.clear();
    native.clock = 1_700_000_000_000;
    native.statCalls = 0;
  });

  async function iosFs(): Promise<FileSystemApi> {
    const { createIosNativePlatform } = await import('@platform/ios-native');
    return createIosNativePlatform().fs;
  }

  it('writeFile 之后 lastModified 返回 stat 的 mtime（毫秒，原样）', async () => {
    const fs = await iosFs();
    native.clock = 1_765_000_000_123;
    await fs.writeFile('backups/auto/ciallo-auto-20260101-000000.zip', strToU8('zip'));
    expect(native.statCalls).toBe(0); // 写不读 stat，不额外打一轮

    const read = fs.lastModified;
    expect(read).toBeTypeOf('function');
    expect(await read?.('backups/auto/ciallo-auto-20260101-000000.zip')).toBe(1_765_000_000_123);
    expect(native.statCalls).toBe(1);
  });

  it('move 保留 mtime；delete 后 lastModified 抛错（不返回 0）', async () => {
    const fs = await iosFs();
    native.clock = 1_700_000_000_000;
    await fs.writeFile('a.zip', strToU8('x'));
    native.clock = 1_800_000_000_000;
    await fs.move?.('a.zip', 'b.zip');
    expect(await fs.lastModified?.('b.zip')).toBe(1_700_000_000_000);

    await fs.delete('b.zip');
    await expect(fs.lastModified?.('b.zip')).rejects.toThrow(/not found/);
  });

  it('stat 缺 mtime 时显式抛错（不冒充 0 让调用方误排序）', async () => {
    const { Filesystem } = (await import('@capacitor/filesystem')) as unknown as {
      Filesystem: { stat: (options: { path: string }) => Promise<Record<string, unknown>> };
    };
    const original = Filesystem.stat;
    Filesystem.stat = async (options) => ({ ...(await original(options)), mtime: undefined });
    try {
      const fs = await iosFs();
      native.clock = T_BASE;
      await fs.writeFile('no-mtime.zip', strToU8('x'));
      await expect(fs.lastModified?.('no-mtime.zip')).rejects.toThrow(/修改时间/);
    } finally {
      Filesystem.stat = original;
    }
  });

  it('AutoBackupStore 直接跑在 iOS 适配器上：按 stat 时间选最新、按它清理', async () => {
    const fs = await iosFs();
    const store = await openStore(fs);
    const oldest = 'ciallo-auto-20260909-090909.zip';
    const newest = 'ciallo-auto-20260101-010101.zip';

    native.clock = T_BASE;
    await fs.writeFile(`${FOLDER}/${oldest}`, strToU8('old'));
    native.clock = T_BASE + 3 * HOUR;
    await fs.writeFile(`${FOLDER}/${newest}`, strToU8('new'));

    expect(names(await store.snapshots())).toEqual([newest, oldest]);
    // 目录里只有两份 ⇒ prune 不动任何文件（MAX_KEPT = 3）。
    expect(await store.prune()).toBe(true);
    expect((await fs.list(FOLDER)).sort()).toEqual([newest, oldest].sort());
  });
});
