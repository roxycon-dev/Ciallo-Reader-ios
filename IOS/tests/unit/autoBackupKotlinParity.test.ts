/**
 * 自动备份与 Kotlin 权威的逐项对照（`data/AutoBackup.kt` / `data/AutoBackupStore.kt`）。
 *
 * 与 `autoBackup.test.ts`（行为）、`autoBackupMtimeOrdering.test.ts`（mtime 排序回归）不同，
 * 本文件里的**每一个常量、模式串与判定表达式都从 Kotlin 源码现场读出来**
 * （`tests/helpers/androidReference()`），再和 TS 侧对照 —— 任何一边改动都会立刻失败，
 * 而不是靠这里手抄一份「当时是这样」的期望值。
 *
 * 覆盖顺序与 Kotlin 一致：
 *   1. `companion object`（L150-175）：`FILE_PREFIX` / `FILE_SUFFIX` / `MAX_KEPT` /
 *      `INTERVAL_MS` / `fileName` 的 `SimpleDateFormat` 模式 / `isDue` 的三合取项；
 *   2. 五个 SharedPreferences 键（L154-159）与「独立 prefs 不进备份」；
 *   3. `snapshots()`（L71-78）按 provider 的真实时间排序，名字只是标签；
 *   4. `prune()`（L103-106）按同一顺序 `drop(MAX_KEPT)`，不碰非本应用文件；
 *   5. 时间不可信时的**诚实**回退（`modifiedAt = 0`，对齐 `cursor.getLong` 读 NULL）；
 *   6. 触发点：Kotlin 只有启动时那一次 `runIfDue()`，没有「退出时」与「定时器」；
 *   7. 归档适配器不许抢 `AutoBackup` 的空产物分支（AutoBackup.kt L60）。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { strToU8 } from 'fflate';
import { androidReference } from '../helpers/androidReference';

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true },
  registerPlugin: () => new Proxy({}, { get: () => async () => ({}) }),
}));

/** `ReaderTransferArchive.pack()` 的产物（Swift L108：只落在 `transfer/<id>.outgoing`）。 */
const nativePrepared = vi.hoisted(() => ({ path: 'transfer/prepared.outgoing' }));

vi.mock('@platform/ios-native/archiveExportRuntime', () => ({
  exportNativeArchive: async () => ({
    sessionId: 'prepared',
    path: nativePrepared.path,
    size: 0,
    sha256: '',
    manifest: {},
  }),
}));

import { AutoBackup } from '@core/backup/autoBackup';
import type { AutoBackupArchivePort } from '@core/backup/autoBackup';
import { AutoBackupStore, AUTO_BACKUP_SETTING_KEYS } from '@core/backup/autoBackupStore';
import { settingType } from '@core/backup/settingTypes';
import { createTableSql, TABLES } from '@core/db/schemaV12';
import { SettingsRepository } from '@core/settings/settingsRepository';
import type { ArchiveImportResult } from '@core/transfer/archiveImporter';
import {
  AutoBackupRuntime,
  createAutoBackupRuntime,
  createNativeAutoBackupArchivePort,
} from '@platform/autoBackupRuntime';
import type { FileSystemApi, SQLiteDatabase } from '@platform/interfaces';
import type { PlatformBundle } from '@platform/index';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';

/* ═══════════════════════════════════════════════════════════════════════════
 * Kotlin 源码（全部经 androidReference()，不手抄）
 * ═══════════════════════════════════════════════════════════════════════════ */

const STORE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AutoBackupStore.kt'),
  'utf8',
);
const AUTO_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AutoBackup.kt'),
  'utf8',
);
const MAIN_VIEW_MODEL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainViewModel.kt'),
  'utf8',
);
const MAIN_ACTIVITY_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainActivity.kt'),
  'utf8',
);

/** `const val NAME = "value"`。 */
function kotlinStringConst(text: string, name: string): string {
  const match = new RegExp(`const val ${name} = "([^"]*)"`).exec(text);
  if (match === null) throw new Error(`Kotlin 常量缺失: ${name}`);
  return match[1] as string;
}

/** `const val NAME = 12 * 60 * 60 * 1000L` → 数值（按 Kotlin 的乘法表达式求值）。 */
function kotlinProductConst(text: string, name: string): number {
  const match = new RegExp(`const val ${name} = ([\\d\\s*]+?)(L)?\\s*(?:\\n|$)`).exec(text);
  if (match === null) throw new Error(`Kotlin 常量缺失: ${name}`);
  return (match[1] as string)
    .split('*')
    .map((part) => Number(part.trim()))
    .reduce((left, right) => left * right, 1);
}

/** `SimpleDateFormat("<pattern>", java.util.Locale.US)`。 */
function kotlinDateFormatPattern(text: string): string {
  const match = /SimpleDateFormat\("([^"]+)",\s*java\.util\.Locale\.US\)/.exec(text);
  if (match === null) throw new Error('Kotlin 里找不到 SimpleDateFormat 模式');
  return match[1] as string;
}

/**
 * 把 `SimpleDateFormat` 模式翻成正则 —— 只支持 Kotlin 这里用到的 6 个数字字段。
 * `yyyy` 在 Java 里是「零填充到至少四位」，所以是 `\d{4}`；其余都是两位定宽。
 */
function dateFormatPatternToRegex(pattern: string): string {
  const fields = new Map<string, string>([
    ['yyyy', '\\d{4}'],
    ['MM', '\\d{2}'],
    ['dd', '\\d{2}'],
    ['HH', '\\d{2}'],
    ['mm', '\\d{2}'],
    ['ss', '\\d{2}'],
  ]);
  let out = '';
  for (let index = 0; index < pattern.length; ) {
    const four = fields.get(pattern.slice(index, index + 4));
    if (four !== undefined) {
      out += four;
      index += 4;
      continue;
    }
    const two = fields.get(pattern.slice(index, index + 2));
    if (two !== undefined) {
      out += two;
      index += 2;
      continue;
    }
    // 字面量（`-`、`.` 等）按原样转义。
    out += (pattern[index] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    index += 1;
  }
  return out;
}

const KOTLIN_FILE_PREFIX = kotlinStringConst(STORE_KT, 'FILE_PREFIX');
const KOTLIN_FILE_SUFFIX = kotlinStringConst(STORE_KT, 'FILE_SUFFIX');
const KOTLIN_MAX_KEPT = kotlinProductConst(STORE_KT, 'MAX_KEPT');
const KOTLIN_INTERVAL_MS = kotlinProductConst(STORE_KT, 'INTERVAL_MS');
const KOTLIN_NAME_PATTERN = kotlinDateFormatPattern(STORE_KT);

/* ═══════════════════════════════════════════════════════════════════════════
 * 环境
 * ═══════════════════════════════════════════════════════════════════════════ */

const FOLDER = 'backups/auto';
const HOUR = 60 * 60 * 1000;
/** 用**本地时区**构造，与 Kotlin `SimpleDateFormat` 的默认时区同源。 */
const T0 = new Date(2026, 0, 15, 8, 30, 0).getTime();

async function openStore(fs: FileSystemApi): Promise<AutoBackupStore> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-parity.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  const store = new AutoBackupStore(fs, new SettingsRepository(db));
  expect(await store.attachTree(FOLDER)).toBe(true);
  return store;
}

async function openDb(): Promise<InMemorySqliteDatabase> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-parity-rows.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  await db.execute(
    'INSERT INTO "books" ("title", "author", "filePath", "coverUri", "category", "currentChapterIndex", "scrollOffset", "isFinished", "totalChapters", "contentType", "addedTime", "lastReadTime", "sourceId", "comicId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['诡秘之主', '爱潜水的乌贼', '/books/mystery.txt', null, '玄幻', 0, 0, 0, 1400, 'novel', 1, 2, 'src-1', null],
  );
  return db;
}

/** 只测端口搬运语义的假归档：把 `prepared` 视为已就绪。 */
class NoopArchive implements AutoBackupArchivePort {
  async exportArchive(): Promise<void> {}
  async importArchive(): Promise<ArchiveImportResult> {
    return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. companion object（Kotlin L150-175）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('AutoBackupStore.kt companion object — 常量与命名', () => {
  it('FILE_PREFIX / FILE_SUFFIX / MAX_KEPT / INTERVAL_MS 与 Kotlin 字面量一致', () => {
    expect(KOTLIN_FILE_PREFIX).toBe('ciallo-auto-');
    expect(KOTLIN_FILE_SUFFIX).toBe('.zip');
    expect(KOTLIN_MAX_KEPT).toBe(3);
    expect(KOTLIN_INTERVAL_MS).toBe(12 * 60 * 60 * 1000);

    expect(AutoBackupStore.FILE_PREFIX).toBe(KOTLIN_FILE_PREFIX);
    expect(AutoBackupStore.FILE_SUFFIX).toBe(KOTLIN_FILE_SUFFIX);
    expect(AutoBackupStore.MAX_KEPT).toBe(KOTLIN_MAX_KEPT);
    expect(AutoBackupStore.INTERVAL_MS).toBe(KOTLIN_INTERVAL_MS);
  });

  it('fileName 产出的名字匹配 Kotlin 自己的 SimpleDateFormat 模式', () => {
    expect(KOTLIN_NAME_PATTERN).toBe('yyyyMMdd-HHmmss');
    // 名字形状由 Kotlin 的三个字面量拼出来，不在测试里手写一遍。
    const shape = new RegExp(
      `^${KOTLIN_FILE_PREFIX}${dateFormatPatternToRegex(KOTLIN_NAME_PATTERN)}${KOTLIN_FILE_SUFFIX}$`,
    );

    const samples = [
      T0,
      new Date(2026, 10, 6, 18, 30, 0).getTime(), // Kotlin 单测里的 20261106-183000
      new Date(2026, 0, 2, 3, 4, 5).getTime(), // 个位数月/日/时/分/秒都要补零
      new Date(2026, 11, 31, 23, 59, 59).getTime(),
    ];
    for (const stamp of samples) {
      const name = AutoBackupStore.fileName(stamp);
      expect(name, `fileName(${stamp})`).toMatch(shape);
      expect(AutoBackupStore.isSnapshotName(name)).toBe(true);
      // 名字必须能被 snapshotTime 反解回来（同一秒内往返无损）。
      expect(AutoBackupStore.snapshotTime(name)).not.toBe(0);
      // Kotlin `AutoBackupNamingTest`：同一秒重复调用必须稳定。
      expect(AutoBackupStore.fileName(stamp)).toBe(name);
    }
  });

  it('`yyyy` 的零填充到四位与 SimpleDateFormat 一致（公元 1000 年以前）', () => {
    // Java `yyyy` 是「零填充到至少 4 位」；不补零的名字连 `\\d{4}` 都匹配不上，
    // `snapshotTime` 会给 0，`isSnapshotName` 之外的一切都失效。
    const ancient = new Date(999, 0, 2, 3, 4, 5).getTime();
    expect(AutoBackupStore.fileName(ancient)).toBe('ciallo-auto-09990102-030405.zip');
    expect(AutoBackupStore.isSnapshotName('ciallo-auto-9990102-030405.zip')).toBe(true);
    expect(AutoBackupStore.snapshotTime('ciallo-auto-9990102-030405.zip')).toBe(0);
  });

  it('isDue 是 Kotlin 那一条三合取项，一分不差', () => {
    // Kotlin L173-174：
    //   fun isDue(enabled: Boolean, hasTree: Boolean, lastSuccessAt: Long, now: Long): Boolean =
    //       enabled && hasTree && now - lastSuccessAt >= INTERVAL_MS
    expect(STORE_KT).toContain(
      'enabled && hasTree && now - lastSuccessAt >= INTERVAL_MS',
    );

    const base = { enabled: true, hasTree: true, lastSuccessAt: T0 };
    // `>=`：正好到点就到期。
    expect(AutoBackupStore.isDue({ ...base, now: T0 + KOTLIN_INTERVAL_MS })).toBe(true);
    expect(AutoBackupStore.isDue({ ...base, now: T0 + KOTLIN_INTERVAL_MS - 1 })).toBe(false);
    expect(AutoBackupStore.isDue({ ...base, enabled: false, now: T0 + KOTLIN_INTERVAL_MS })).toBe(false);
    expect(AutoBackupStore.isDue({ ...base, hasTree: false, now: T0 + KOTLIN_INTERVAL_MS })).toBe(false);
    // 首次启用（lastSuccessAt = 0）同样要等满间隔 —— Kotlin 单测 `首次启用也要等满间隔`。
    expect(AutoBackupStore.isDue({ enabled: true, hasTree: true, lastSuccessAt: 0, now: KOTLIN_INTERVAL_MS - 1 })).toBe(
      false,
    );
    expect(AutoBackupStore.isDue({ enabled: true, hasTree: true, lastSuccessAt: 0, now: KOTLIN_INTERVAL_MS })).toBe(true);
  });

  it('isDue 里没有网络 / 电量 / 充电 / 定时器这类额外门禁', () => {
    // Kotlin 全仓没有任何 ConnectivityManager / BatteryManager 参与自动备份。
    for (const source of [AUTO_KT, STORE_KT]) {
      expect(source).not.toMatch(/ConnectivityManager|BatteryManager|isCharging|WifiManager|NetworkCapabilities/);
    }
    // `preload_wifi_only` 只是漫画预加载开关，不出现在这两个文件里。
    expect(AUTO_KT).not.toContain('preload_wifi_only');
    expect(STORE_KT).not.toContain('preload_wifi_only');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 状态键（Kotlin L154-159，独立 prefs 文件 `auto_backup`）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('AutoBackupStore.kt 的状态键 — 独立 prefs 文件在 iOS 上合并进设置表', () => {
  const KOTLIN_PREFS_NAME = kotlinStringConst(STORE_KT, 'PREFS_NAME');

  it('五个键名逐字来自 Kotlin 的 KEY_* 常量，只加了 prefs 名前缀', () => {
    expect(KOTLIN_PREFS_NAME).toBe('auto_backup');
    const kotlinKeys = [...STORE_KT.matchAll(/private const val KEY_[A-Z_]+ = "([^"]+)"/g)].map(
      (match) => match[1] as string,
    );
    expect(kotlinKeys).toEqual(['enabled', 'tree', 'last_at', 'last_result', 'restore_offered']);

    const ported = Object.values(AUTO_BACKUP_SETTING_KEYS);
    expect(ported).toEqual(kotlinKeys.map((key) => `${KOTLIN_PREFS_NAME}_${key}`));
  });

  it('它们都不在 BackupArchive 的 settingTypes 里 ⇒ 恢复时不跨设备生效（与独立 prefs 等价）', () => {
    // Kotlin `BackupArchive.kt:132` `val expected = settingType(key) ?: return@forEach`。
    for (const key of Object.values(AUTO_BACKUP_SETTING_KEYS)) {
      expect(settingType(key), key).toBeNull();
    }
  });

  it('`lastResult` 用删键表达 null（Kotlin `getString(KEY_LAST_RESULT, null)`）', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    expect(await store.lastResult()).toBeNull();
    await store.setLastResult('写入备份目录失败');
    expect(await store.lastResult()).toBe('写入备份目录失败');
    await store.setLastResult(null);
    expect(await store.lastResult()).toBeNull();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. snapshots()（Kotlin L71-78）— 真实时间排序，名字只是标签
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('AutoBackupStore.kt L71-78 snapshots() — 排序键是真实时间', () => {
  it('Kotlin 就是 `sortedByDescending { it.modifiedAt }`，名字不参与', () => {
    expect(STORE_KT).toContain('.map { Snapshot(it.name, it.modifiedAt) }');
    expect(STORE_KT).toContain('.sortedByDescending { it.modifiedAt }');
    expect(STORE_KT).toContain('COLUMN_LAST_MODIFIED');
  });

  it('文件名时间与 mtime 完全相反时，顺序跟 mtime 走', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    const nameSaysNew = 'ciallo-auto-20261231-235959.zip';
    const nameSaysOld = 'ciallo-auto-20260101-000000.zip';
    await fs.writeFile(`${FOLDER}/${nameSaysNew}`, strToU8('actually-oldest'));
    await fs.writeFile(`${FOLDER}/${nameSaysOld}`, strToU8('actually-newest'));
    fs.setLastModified(`${FOLDER}/${nameSaysNew}`, T0);
    fs.setLastModified(`${FOLDER}/${nameSaysOld}`, T0 + 2 * HOUR);

    const snapshots = await store.snapshots();
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual([nameSaysOld, nameSaysNew]);
    expect(snapshots.map((snapshot) => snapshot.modifiedAt)).toEqual([T0 + 2 * HOUR, T0]);
  });

  it('非本应用文件（前缀/后缀不符）不进快照列表（Kotlin L75 filter）', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    for (const name of ['manual-backup.zip', 'ciallo-auto-notes.txt', 'ciallo-auto-20260101-000000.zip']) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
    }
    expect((await store.snapshots()).map((snapshot) => snapshot.name)).toEqual([
      'ciallo-auto-20260101-000000.zip',
    ]);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. prune()（Kotlin L103-106）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('AutoBackupStore.kt L103-106 prune() — 只保留最新 MAX_KEPT 份', () => {
  it('Kotlin 表达式是 `snapshots().drop(MAX_KEPT).forEach { deleteChild(uri, it.name) }`', () => {
    expect(STORE_KT).toContain('snapshots().drop(MAX_KEPT).forEach { deleteChild(uri, it.name) }');
  });

  it('五份备份按 mtime 删掉最旧的两份，其余（含非本应用文件）原样保留', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    // 名字序与 mtime 序完全相反。
    const byAge = [
      'ciallo-auto-20260505-120000.zip',
      'ciallo-auto-20260404-120000.zip',
      'ciallo-auto-20260303-120000.zip',
      'ciallo-auto-20260202-120000.zip',
      'ciallo-auto-20260101-120000.zip',
    ];
    for (const [index, name] of byAge.entries()) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T0 + index * HOUR);
    }
    await fs.writeFile(`${FOLDER}/manual-backup.zip`, strToU8('manual'));

    expect(await store.prune()).toBe(true);
    expect((await fs.list(FOLDER)).sort()).toEqual(
      [...byAge.slice(2), 'manual-backup.zip'].sort(),
    );
    expect((await store.snapshots()).map((snapshot) => snapshot.name)).toEqual(
      byAge.slice(2).reverse(),
    );
  });

  it('不足 MAX_KEPT 份时一个都不删（Kotlin `drop(3)` 为空列表）', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    const names = ['ciallo-auto-20260101-000000.zip', 'ciallo-auto-20260102-000000.zip'];
    for (const [index, name] of names.entries()) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T0 + index * HOUR);
    }
    expect(await store.prune()).toBe(true);
    expect((await fs.list(FOLDER)).sort()).toEqual([...names].sort());
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 5. 时间不可信时的诚实回退
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('读不到 mtime 时不编造时间（对齐 Kotlin `cursor.getLong(2)` 读 NULL → 0）', () => {
  /** 有 `lastModified` 但指定文件会抛的适配器（其余转发给内存 FS）。 */
  function flakyFs(inner: MemoryFileSystem, throwFor: string): FileSystemApi {
    return {
      readFile: (path) => inner.readFile(path),
      writeFile: (path, data) => inner.writeFile(path, data),
      exists: (path) => inner.exists(path),
      delete: (path) => inner.delete(path),
      list: (dir) => inner.list(dir),
      size: (path) => inner.size(path),
      move: (from, to) => inner.move(from, to),
      lastModified: async (path) => {
        if (path === throwFor) throw new Error('stat failed');
        return inner.lastModified(path);
      },
    };
  }

  it('stat 失败的条目 modifiedAt = 0，且排在所有已知时间之后', async () => {
    const memory = new MemoryFileSystem(() => T0);
    const known = ['ciallo-auto-20260101-000000.zip', 'ciallo-auto-20260102-000000.zip'];
    const unreadable = 'ciallo-auto-20260103-000000.zip';
    for (const [index, name] of [...known, unreadable].entries()) {
      await memory.writeFile(`${FOLDER}/${name}`, strToU8(name));
      memory.setLastModified(`${FOLDER}/${name}`, T0 + index * HOUR);
    }
    const store = await openStore(flakyFs(memory, `${FOLDER}/${unreadable}`));

    const snapshots = await store.snapshots();
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual([known[1], known[0], unreadable]);
    // 诚实：不把文件名里的墙钟时间冒充成 mtime（旧实现会给出 Date.UTC(2026,0,3)）。
    expect(snapshots.at(-1)?.modifiedAt).toBe(0);
    expect(snapshots.at(-1)?.modifiedAt).not.toBe(AutoBackupStore.snapshotTime(unreadable));
  });

  it('stat 返回 0 / NaN 也算「未知」，同样报 0', async () => {
    const memory = new MemoryFileSystem(() => T0);
    const zero = 'ciallo-auto-20260101-000000.zip';
    const nan = 'ciallo-auto-20260102-000000.zip';
    for (const name of [zero, nan]) await memory.writeFile(`${FOLDER}/${name}`, strToU8(name));
    const store = await openStore({
      readFile: (path) => memory.readFile(path),
      writeFile: (path, data) => memory.writeFile(path, data),
      exists: (path) => memory.exists(path),
      delete: (path) => memory.delete(path),
      list: (dir) => memory.list(dir),
      lastModified: async (path) => (path.endsWith(zero) ? 0 : Number.NaN),
    });

    const snapshots = await store.snapshots();
    expect(snapshots.map((snapshot) => snapshot.modifiedAt)).toEqual([0, 0]);
  });

  it('只要有一份时间未知，prune 整轮不删任何文件并返回 false', async () => {
    const memory = new MemoryFileSystem(() => T0);
    const names = [
      'ciallo-auto-20260101-000000.zip',
      'ciallo-auto-20260102-000000.zip',
      'ciallo-auto-20260103-000000.zip',
      'ciallo-auto-20260104-000000.zip',
    ];
    for (const [index, name] of names.entries()) {
      await memory.writeFile(`${FOLDER}/${name}`, strToU8(name));
      memory.setLastModified(`${FOLDER}/${name}`, T0 + index * HOUR);
    }
    const store = await openStore(flakyFs(memory, `${FOLDER}/${names[3]}`));

    // Kotlin 的 `drop(MAX_KEPT)` 会把它当「最旧」删掉 —— 而它可能是刚写进来、
    // stat 恰好失败的最新备份。iOS 侧宁可少清理一轮。
    expect(await store.prune()).toBe(false);
    expect((await memory.list(FOLDER)).sort()).toEqual([...names].sort());
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 6. 触发点：Kotlin 只有启动时一次 runIfDue()，没有「退出时」与「定时器」
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('触发规则 — on launch 是唯一的 Kotlin 触发点，间隔由 isDue 管', () => {
  it('Kotlin 只有一个 runIfDue() 调用点，且挂在启动任务里', () => {
    const viewModelCalls = [...MAIN_VIEW_MODEL_KT.matchAll(/runIfDue\(/g)];
    expect(viewModelCalls).toHaveLength(1);
    expect(MAIN_VIEW_MODEL_KT).toContain('runCatching { autoBackup.runIfDue() }');
    expect(MAIN_VIEW_MODEL_KT).toContain('launchStartupTask("auto-backup")');
    // MainActivity 里没有任何自动备份触发（只有恢复对话框的 UI）。
    expect(MAIN_ACTIVITY_KT).not.toContain('runIfDue(');
    expect(MAIN_ACTIVITY_KT).not.toContain('autoBackup.backupNow');
  });

  it('Kotlin 没有「退出时备份」：ON_STOP / onDestroy 里不碰 autoBackup', () => {
    for (const source of [MAIN_VIEW_MODEL_KT, MAIN_ACTIVITY_KT]) {
      expect(source).not.toMatch(/ON_STOP[\s\S]{0,400}autoBackup/);
      expect(source).not.toMatch(/onDestroy[\s\S]{0,400}autoBackup/);
      expect(source).not.toMatch(/onTerminate[\s\S]{0,400}autoBackup/);
    }
    // 也没有 WorkManager / AlarmManager 定时器参与自动备份。
    expect(AUTO_KT).not.toMatch(/WorkManager|AlarmManager|JobScheduler|setPeriodic/);
    expect(STORE_KT).not.toMatch(/WorkManager|AlarmManager|JobScheduler|setPeriodic/);
  });

  it('iOS 侧没有定时器 / 退出钩子；触发点只有「启动 + 回前台」，回前台是**已知差异**', () => {
    const appTsx = readFileSync(path.resolve(import.meta.dirname, '../../src/App.tsx'), 'utf8');
    const runtimeTs = readFileSync(
      path.resolve(import.meta.dirname, '../../src/platform/autoBackupRuntime.ts'),
      'utf8',
    );
    // 自动化触发只有这两个**调用点**：启动水合之后、回前台之后（第三个匹配是函数定义）。
    const calls = [...appTsx.matchAll(/(?<!function )runAutoBackupIfDue\(/g)];
    expect(calls).toHaveLength(2);
    expect(appTsx).toContain('export async function runAutoBackupIfDue(');
    // 第二个调用点必须在「回前台」这一支里 —— 这正是与 Kotlin 不同的地方，
    // 固定住是为了让差异**显式**，而不是哪天悄悄多出第三个调用点。
    expect(appTsx).toMatch(/appLifecycle\.subscribe\(\(foreground\) => \{[\s\S]{0,400}runAutoBackupIfDue\(\)/);
    // 切后台那一支只锁隐私，**不**备份（Kotlin 也没有 on-exit）。
    expect(appTsx).toMatch(/if \(!foreground\) \{\s*getPrivacyService\(\)\.lock\(\);\s*return;/);
    // 没有周期定时器，也没有 beforeunload / pagehide 触发。
    for (const source of [appTsx, runtimeTs]) {
      expect(source).not.toMatch(/setInterval\([^)]*runAutoBackupIfDue/);
      expect(source).not.toMatch(/(beforeunload|pagehide)[\s\S]{0,200}runAutoBackupIfDue/);
    }
  });

  it('runtime.runIfDue 严格转发 `isDue` 的三合取项（未到点返回 null 且不写盘）', async () => {
    const db = await openDb();
    const fs = new MemoryFileSystem(() => T0);
    const settings = new SettingsRepository(db);
    let exports = 0;
    const runtime = createAutoBackupRuntime({
      db,
      fs,
      settings,
      archive: {
        async exportArchive(target: string) {
          exports += 1;
          await fs.writeFile(target, strToU8('portable-archive'));
        },
        async importArchive() {
          return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
        },
      },
      now: () => T0,
      nanoTime: () => 1,
      tempDir: 'backups/auto-tmp',
    });
    await runtime.setEnabled(true);
    await runtime.attachDefaultFolder();
    await settings.setLong('auto_backup_last_at', T0 - KOTLIN_INTERVAL_MS + 1);

    expect(await runtime.runIfDue()).toBeNull();
    expect(exports).toBe(0);

    await settings.setLong('auto_backup_last_at', T0 - KOTLIN_INTERVAL_MS);
    expect(await runtime.runIfDue()).toEqual({ ok: true, message: '已备份 1 本书' });
    expect(exports).toBe(1);
  });

  it('取消不被折成 Outcome(false, …)（Kotlin L70 `if (e is CancellationException) throw e`）', async () => {
    expect(AUTO_KT).toContain('if (e is kotlinx.coroutines.CancellationException) throw e');
    const db = await openDb();
    const fs = new MemoryFileSystem(() => T0);
    const settings = new SettingsRepository(db);
    const runtime = new AutoBackupRuntime({
      db,
      fs,
      settings,
      archive: new NoopArchive(),
      now: () => T0,
      tempDir: 'backups/auto-tmp',
    });
    await runtime.setEnabled(true);
    await runtime.attachDefaultFolder();
    const controller = new AbortController();
    controller.abort();

    await expect(runtime.backupNow(controller.signal)).rejects.toThrow(/自动备份已取消/);
    // 取消不留痕：`lastResult` / `lastSuccessAt` 都不动。
    expect(await settings.getString('auto_backup_last_result', '')).toBe('');
    expect(await settings.getLong('auto_backup_last_at', 0)).toBe(0);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 7. 归档适配器不抢 AutoBackup 的空产物分支（Kotlin L60）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('AutoBackup.kt L60 是唯一的空备份闸门', () => {
  it('Kotlin 用 `if (temp.length() <= 0L)` 返回「备份内容为空，已保留上一份」', () => {
    expect(AUTO_KT).toContain('if (temp.length() <= 0L) return@withContext Outcome(false, "备份内容为空，已保留上一份")');
  });

  /** 没有 `move` 的适配器 —— 强制走 `moveOrCopy` 的「读 + 写」分支（旧实现的抛错点）。 */
  async function copyOnlyNativePort() {
    const memory = new MemoryFileSystem(() => T0);
    const fs: FileSystemApi = {
      readFile: (path) => memory.readFile(path),
      writeFile: (path, data) => memory.writeFile(path, data),
      exists: (path) => memory.exists(path),
      delete: (path) => memory.delete(path),
      list: (dir) => memory.list(dir),
      size: (path) => memory.size(path),
    };
    const port = createNativeAutoBackupArchivePort({ fs } as unknown as PlatformBundle);
    return { memory, fs, port };
  }

  it('原生导出的空产物照常搬到 target，不在适配器里抛错', async () => {
    const { memory, port } = await copyOnlyNativePort();
    await memory.writeFile(nativePrepared.path, new Uint8Array());
    const target = 'backups/auto-tmp/auto_backup_1.zip';

    await expect(port.exportArchive(target)).resolves.toBeUndefined();
    expect(await memory.size(target)).toBe(0);
    // `finally` 仍删掉 `transfer/<id>.outgoing`（不让原件留在传输目录里）。
    expect(await memory.exists(nativePrepared.path)).toBe(false);
  });

  it('空产物最终由 AutoBackup 给出「备份内容为空，已保留上一份」，且不动 lastResult', async () => {
    const { memory, port } = await copyOnlyNativePort();
    await memory.writeFile(nativePrepared.path, new Uint8Array());
    const db = await openDb();
    const settings = new SettingsRepository(db);
    const store = new AutoBackupStore(memory, settings);
    expect(await store.attachTree(FOLDER)).toBe(true);
    await store.setEnabled(true);
    await store.setLastResult('上一轮失败');

    const auto = new AutoBackup(db as unknown as Pick<SQLiteDatabase, 'query'>, memory, port, store, {
      now: () => T0,
      nanoTime: () => 7,
      tempDir: 'backups/auto-tmp',
    });

    expect(await auto.runIfDue()).toEqual({ ok: false, message: '备份内容为空，已保留上一份' });
    expect(await store.lastResult()).toBe('上一轮失败');
    expect(await store.lastSuccessAt()).toBe(0);
    expect(await memory.list(FOLDER)).toEqual([]);
  });
});
