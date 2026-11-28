/**
 * 自动备份的**触发面**、`MAX_KEPT` 边界与「时间未知」的诚实性 —— 逐条从 Kotlin 权威
 * 现场读出（`tests/helpers/androidReference()`），不手抄任何期望值。
 *
 * 与既有文件的边界：
 * - `autoBackupKotlinParity.test.ts` 锁常量 / 命名模式 / `isDue` 表达式 / 键名 / 单条
 *   `runIfDue()` 调用点、`prune()` 表达式与 `drop(MAX_KEPT)`、stat 失败时 `modifiedAt = 0`；
 * - `autoBackupMtimeOrdering.test.ts` 锁排序回归（名字与 mtime 写反时只认 mtime）与
 *   「有未知时间则整轮不删」；
 * - 本文件补的是**上面两者没有覆盖到的三处权威**：
 *   1. **触发面完备性**：扫全棵 Kotlin 源码树，`AutoBackup` 只被 4 个文件引用，
 *      其中既没有生命周期回调（`onStop` / `onPause` / `onDestroy` / `onTerminate`），
 *      也没有 `WorkManager` / `AlarmManager` / `JobScheduler` / `setPeriodic` / `postDelayed`
 *      —— 于是「启动一次 + 12h 间隔」是**唯一**的自动触发面，`on exit` 不存在；
 *      并且启动那一支是 `init { launchStartupTask("auto-backup") { offerRestoreIfNeeded() } }`，
 *      `runIfDue(` 全仓只有「定义 1 + 调用 1」两处。
 *   2. **「未知」报 0 的权威出处**：Kotlin `childDocuments` 读 `cursor.getLong(2)`
 *      （NULL ⇒ 0），且**从不**用 `SimpleDateFormat` 解析文件名 —— 名字只被 `.format(`
 *      写出来。所以「读不到 mtime 就报 0」是对 `COLUMN_LAST_MODIFIED` 读 NULL 的忠实映射，
 *      而「按文件名反解时间」在 Kotlin 里**没有对应物**（只在宿主无 `lastModified` 能力时
 *      作为确定性兜底存在，登记在 `docs/PARITY_EXCEPTIONS.md` E222 的已知限制 (a)）。
 *   3. **`MAX_KEPT = 3` 的边界**（正好 3 份时一份都不删，第 4 份进来只删真正最旧的）与
 *      **12h 节流的端到端行为**（成功后立刻再调 `runIfDue()` 必须返回 `null`）。
 *
 * 另外锁住 iOS 侧**没有**「退出时 / 回前台原生事件 / 定时器」这类 Kotlin 没有的触发面：
 * `src/platform/autoBackupRuntime.ts`（本模块门面）里不得出现卸载 / 可见性 / 周期钩子。
 */

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { androidReference } from '../helpers/androidReference';

import { AutoBackupStore } from '@core/backup/autoBackupStore';
import { createTableSql, TABLES } from '@core/db/schemaV12';
import { SettingsRepository } from '@core/settings/settingsRepository';
import type { ArchiveImportResult } from '@core/transfer/archiveImporter';
import { createAutoBackupRuntime } from '@platform/autoBackupRuntime';
import type { FileSystemApi } from '@platform/interfaces';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';

/* ═══════════════════════════════════════════════════════════════════════════
 * Kotlin 权威源码树（经 androidReference()，不手抄）
 * ═══════════════════════════════════════════════════════════════════════════ */

const KOTLIN_MAIN_ROOT = androidReference('app/src/main/java');

/** 递归收集 `root` 下所有 `.kt`，返回 `相对路径(posix) → 源码`。 */
function readKotlinTree(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.kt')) {
        out.set(path.relative(root, full).split(path.sep).join('/'), readFileSync(full, 'utf8'));
      }
    }
  };
  walk(root);
  return out;
}

const KOTLIN_TREE = readKotlinTree(KOTLIN_MAIN_ROOT);
const AUTO_BACKUP_RE = /autoBackup|AutoBackup/;
const REFERRING_FILES = [...KOTLIN_TREE.entries()]
  .filter(([, source]) => AUTO_BACKUP_RE.test(source))
  .map(([rel]) => rel)
  .sort();

const STORE_KT = KOTLIN_TREE.get('com/example/data/AutoBackupStore.kt') ?? '';
const AUTO_KT = KOTLIN_TREE.get('com/example/data/AutoBackup.kt') ?? '';
const VIEW_MODEL_KT = KOTLIN_TREE.get('com/example/MainViewModel.kt') ?? '';
const ACTIVITY_KT = KOTLIN_TREE.get('com/example/MainActivity.kt') ?? '';

/** 空白归一化，便于对多行 Kotlin 结构做逐字断言。 */
function squish(source: string): string {
  return source.replace(/\s+/g, ' ').trim();
}

/**
 * 去掉 `//` 与 `/* *\/` 注释后再做「不得出现某钩子」的断言 —— 文档里**解释**这些钩子
 * 不存在（例如 `autoBackupRuntime.ts` 文件头逐字引用了 `ON_STOP` / `onDestroy`）
 * 不能算作真的挂了钩子。只用于负向断言的文本扫描。
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. 触发面完备性：全仓只有启动一次 + 12h 间隔
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('Kotlin 触发面 — 自动备份只被 4 个文件引用，且没有退出 / 定时器钩子', () => {
  it('引用 AutoBackup 的 Kotlin 文件恰好是那 4 个（没有藏在 Service / Worker 里）', () => {
    expect(KOTLIN_TREE.size).toBeGreaterThan(100); // 树确实扫到了整棵源码
    expect(REFERRING_FILES).toEqual([
      'com/example/MainViewModel.kt',
      'com/example/data/AutoBackup.kt',
      'com/example/data/AutoBackupStore.kt',
      'com/example/transfer/TransferScreen.kt',
    ]);
  });

  it('唯一的自动入口是 `init` 里的 `launchStartupTask("auto-backup")`', () => {
    const initTask = 'launchStartupTask("auto-backup") { offerRestoreIfNeeded() }';
    expect(squish(VIEW_MODEL_KT)).toContain(initTask);
    // 它挂在 init 启动任务串里（同一段 init 里还有 default-books 等四个兄弟任务）。
    expect(squish(VIEW_MODEL_KT)).toContain('launchStartupTask("reading-streak")');

    // `runIfDue(` 全仓只有「定义一处 + 调用一处」：AutoBackup.kt 的定义、ViewModel 的调用。
    const withCall = [...KOTLIN_TREE.entries()].filter(([, source]) => source.includes('runIfDue('));
    expect(withCall.map(([rel]) => rel).sort()).toEqual([
      'com/example/MainViewModel.kt',
      'com/example/data/AutoBackup.kt',
    ]);
    expect(AUTO_KT.match(/runIfDue\(/g)).toHaveLength(1);
    expect(VIEW_MODEL_KT.match(/runIfDue\(/g)).toHaveLength(1);
    // 调用点就在 `offerRestoreIfNeeded()` 的第一句，且被 `runCatching` 包住（失败不炸启动）。
    expect(squish(VIEW_MODEL_KT)).toContain(
      'suspend fun offerRestoreIfNeeded() { runCatching { autoBackup.runIfDue() }',
    );
  });

  it('「退出时备份」在 Kotlin 里不存在：没有生命周期回调碰到 autoBackup', () => {
    // MainActivity 只有恢复对话框的 UI，没有任何自动备份触发。
    expect(ACTIVITY_KT).not.toContain('runIfDue(');
    expect(ACTIVITY_KT).not.toContain('autoBackup.backupNow');

    const LIFECYCLE_BEFORE_AUTO =
      /\b(onStop|onPause|onDestroy|onTerminate|ON_STOP|ON_PAUSE|ON_DESTROY)\b[\s\S]{0,400}autoBackup/;
    const AUTO_BEFORE_LIFECYCLE =
      /autoBackup[\s\S]{0,400}\b(onStop|onPause|onDestroy|onTerminate|ON_STOP|ON_PAUSE|ON_DESTROY)\b/;
    for (const file of ['com/example/MainViewModel.kt', 'com/example/data/AutoBackup.kt', 'com/example/data/AutoBackupStore.kt']) {
      const source = KOTLIN_TREE.get(file) ?? '';
      expect(source, file).not.toMatch(LIFECYCLE_BEFORE_AUTO);
      expect(source, file).not.toMatch(AUTO_BEFORE_LIFECYCLE);
      expect(source, file).not.toMatch(/ProcessLifecycleOwner|Lifecycle\.Event/);
    }
  });

  it('也没有定时器：4 个引用文件都不含 WorkManager / AlarmManager / 周期调度', () => {
    for (const file of REFERRING_FILES) {
      const source = stripComments(KOTLIN_TREE.get(file) ?? '');
      expect(source, file).not.toMatch(
        /WorkManager|AlarmManager|JobScheduler|JobInfo|setPeriodic|postDelayed|scheduleAtFixedRate/,
      );
    }
  });

  it('Kotlin 侧确认「开机/回前台」只是注释里的说法，`isDue` 才是唯一节流', () => {
    // `AutoBackup.kt:41` 的 KDoc 写「开机/回前台时的自动备份入口」，但触发点只有 init 那一处；
    // 幂等性由 `isDue` 的三合取项保证 —— iOS 的「回前台也补跑一次」因此仍然受限 12h。
    expect(AUTO_KT).toContain('开机/回前台时的自动备份入口');
    expect(STORE_KT).toContain('enabled && hasTree && now - lastSuccessAt >= INTERVAL_MS');
  });

  it('iOS 门面里没有「退出 / 可见性 / 周期」钩子（与上面三条对齐）', () => {
    const runtime = stripComments(
      readFileSync(path.resolve(import.meta.dirname, '../../src/platform/autoBackupRuntime.ts'), 'utf8'),
    );
    for (const forbidden of [
      /setInterval\s*\(/,
      /beforeunload/,
      /pagehide/,
      /visibilitychange/,
      /appStateChange/,
      /App\.addListener\s*\(/,
      /onPause|onStop|onDestroy/,
    ]) {
      expect(runtime, String(forbidden)).not.toMatch(forbidden);
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 「时间未知」报 0 的权威出处（Kotlin 从不解析文件名）
 * ═══════════════════════════════════════════════════════════════════════════ */

const FOLDER = 'backups/auto';
const HOUR = 60 * 60 * 1000;
const T0 = new Date(2026, 0, 15, 8, 30, 0).getTime();
const INTERVAL = AutoBackupStore.INTERVAL_MS;

async function openStore(fs: FileSystemApi): Promise<AutoBackupStore> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-trigger.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  const store = new AutoBackupStore(fs, new SettingsRepository(db));
  expect(await store.attachTree(FOLDER)).toBe(true);
  return store;
}

describe('读不到 mtime ⇒ 0（`cursor.getLong(2)` 读 NULL 的忠实映射）', () => {
  it('Kotlin 的时间只来自 provider 列，从不把文件名解析成时间', () => {
    expect(STORE_KT).toContain('cursor.getLong(2)');
    // `SimpleDateFormat` 全文件只有一处，且只用来**写出**名字（`.format(`）。
    expect(STORE_KT.match(/SimpleDateFormat/g)).toHaveLength(1);
    expect(STORE_KT).toMatch(/SimpleDateFormat\([^)]*\)\s*\.format\(/);
    expect(STORE_KT).not.toMatch(/SimpleDateFormat[\s\S]{0,160}\.parse\(/);
    expect(STORE_KT).not.toMatch(/java\.text\.DateFormat|parseDateTime|LocalDateTime\.parse/);
    // `snapshots()` 把 provider 的 `modifiedAt` 原样透传进 `Snapshot`。
    expect(STORE_KT).toContain('.map { Snapshot(it.name, it.modifiedAt) }');
    // 恢复对话框把这个值直接渲染进 UI（`DateUtils.getRelativeTimeSpanString`），
    // 所以「读不到」必须诚实地报 0，而不是文件名里的墙钟时间。
    expect(ACTIVITY_KT).toContain('getRelativeTimeSpanString(snapshot.modifiedAt)');
  });

  it('stat 失败报的是 0（= Kotlin 的 NULL 默认值），不是文件名反解值', async () => {
    const memory = new MemoryFileSystem(() => T0);
    const unreadable = 'ciallo-auto-20260103-090000.zip';
    const known = 'ciallo-auto-20260101-090000.zip';
    for (const name of [known, unreadable]) await memory.writeFile(`${FOLDER}/${name}`, strToU8(name));
    memory.setLastModified(`${FOLDER}/${known}`, T0);
    const store = await openStore({
      readFile: (path) => memory.readFile(path),
      writeFile: (path, data) => memory.writeFile(path, data),
      exists: (path) => memory.exists(path),
      delete: (path) => memory.delete(path),
      list: (dir) => memory.list(dir),
      lastModified: async (file) => {
        if (file.endsWith(unreadable)) throw new Error('stat failed');
        return memory.lastModified(file);
      },
    });

    const snapshots = await store.snapshots();
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual([known, unreadable]);
    // 与 Kotlin `cursor.getLong(2)` 读 NULL 完全一致：0，且是有限整数。
    expect(snapshots[1]?.modifiedAt).toBe(0);
    expect(Number.isFinite(snapshots[1]?.modifiedAt)).toBe(true);
    // 反解值会是一天的真实时刻 —— 那是编造的元数据，不能出现在这里。
    expect(snapshots[1]?.modifiedAt).not.toBe(AutoBackupStore.snapshotTime(unreadable));
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. MAX_KEPT = 3 的边界（正好 3 份不删 / 第 4 份只删最旧）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('`MAX_KEPT = 3` 的边界行为（Kotlin `snapshots().drop(MAX_KEPT)`）', () => {
  it('正好 3 份 ⇒ 一份都不删；第 4 份进来只删 mtime 最旧的那份', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    // 名字序与 mtime 序**完全相反**：名字最「新」的那份其实是 mtime 最旧的。
    const byAge = [
      'ciallo-auto-20260505-120000.zip', // mtime 最旧
      'ciallo-auto-20260404-120000.zip',
      'ciallo-auto-20260303-120000.zip',
      'ciallo-auto-20260202-120000.zip', // 第 4 份，mtime 最新
    ];
    for (const [index, name] of byAge.slice(0, AutoBackupStore.MAX_KEPT).entries()) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T0 + index * HOUR);
    }

    // 正好 MAX_KEPT 份：`drop(3)` 为空 ⇒ 一个都不删。
    expect(await store.prune()).toBe(true);
    expect((await fs.list(FOLDER)).sort()).toEqual([...byAge.slice(0, 3)].sort());

    // 第 4 份（mtime 更新）进来后，被删的必须是 mtime 最旧的那份，而不是名字最旧的。
    const fourth = byAge[3] as string;
    await fs.writeFile(`${FOLDER}/${fourth}`, strToU8(fourth));
    fs.setLastModified(`${FOLDER}/${fourth}`, T0 + 3 * HOUR);

    expect(await store.prune()).toBe(true);
    const left = (await fs.list(FOLDER)).sort();
    expect(left).toEqual([byAge[1], byAge[2], fourth].sort() as string[]);
    expect(left).not.toContain(byAge[0]);
    expect((await store.snapshots()).map((snapshot) => snapshot.name)).toEqual([fourth, byAge[2], byAge[1]]);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. 12h 节流的端到端行为（成功后立刻再调必须是 null）
 * ═══════════════════════════════════════════════════════════════════════════ */

async function openDbWithBook(): Promise<InMemorySqliteDatabase> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-trigger-rows.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  await db.execute(
    'INSERT INTO "books" ("title", "author", "filePath", "coverUri", "category", "currentChapterIndex", "scrollOffset", "isFinished", "totalChapters", "contentType", "addedTime", "lastReadTime", "sourceId", "comicId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['诡秘之主', '爱潜水的乌贼', '/books/mystery.txt', null, '玄幻', 0, 0, 0, 1400, 'novel', 1, 2, 'src-1', null],
  );
  return db;
}

describe('12h 间隔（`isDue` 的 `now - lastSuccessAt >= INTERVAL_MS`）端到端', () => {
  it('成功之后立刻再调 runIfDue 是 null，且不重复导出；正好 +12h 才再备份', async () => {
    const db = await openDbWithBook();
    const clock = { value: T0 };
    const fs = new MemoryFileSystem(() => clock.value);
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
        async importArchive(): Promise<ArchiveImportResult> {
          return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
        },
      },
      now: () => clock.value,
      nanoTime: () => 1,
      tempDir: 'backups/auto-tmp',
    });
    await runtime.setEnabled(true);
    expect(await runtime.attachDefaultFolder()).toBe(true);

    expect(await runtime.runIfDue()).toEqual({ ok: true, message: '已备份 1 本书' });
    expect(exports).toBe(1);
    expect(await runtime.lastSuccessAt()).toBe(T0);

    // 同一次启动 / 回前台的第二次调用：未到间隔 ⇒ null，一个字节都不多写。
    expect(await runtime.runIfDue()).toBeNull();
    expect(exports).toBe(1);
    expect((await fs.list('backups/auto')).length).toBe(1);

    clock.value = T0 + INTERVAL - 1;
    expect(await runtime.runIfDue()).toBeNull();
    expect(exports).toBe(1);

    // `>=`：正好到点就到期。
    clock.value = T0 + INTERVAL;
    expect(await runtime.runIfDue()).toEqual({ ok: true, message: '已备份 1 本书' });
    expect(exports).toBe(2);
    expect((await fs.list('backups/auto')).length).toBe(2);
  });
});
