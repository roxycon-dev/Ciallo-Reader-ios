/**
 * 自动备份的**排序确定性**与**触发面并发** —— 两处本轮修掉的真实偏差。
 *
 * 与既有文件的边界（互不重复）：
 * - `autoBackupKotlinParity.test.ts`：常量 / 命名模式 / `isDue` 三合取项 / 键名 /
 *   `prune()` 表达式 / 单条 `runIfDue()` 调用点；
 * - `autoBackupMtimeOrdering.test.ts`：mtime 与文件名时间写反时只认 mtime；
 * - `autoBackupTriggerAuthority.test.ts`：触发面完备性（全树 4 个引用文件、无退出钩子）、
 *   `MAX_KEPT` 边界、12h 节流端到端；
 * - **本文件**只补上面三者都没覆盖的两件事，且每个期望值都从 Kotlin 源码现场读
 *   （`tests/helpers/androidReference()`），不手抄：
 *
 * 1. **同 mtime 的并列（tie）怎么破** —— Kotlin `sortedByDescending` 是**稳定排序**，
 *    并列时保留 provider 的查询顺序；iOS 没有 provider 查询顺序可继承，所以必须自己
 *    定一个**与宿主 `locale` 无关**的全序（code-unit）。旧实现用 `localeCompare`，
 *    同一目录在不同 ICU / locale 下会排出不同顺序 —— 恢复点与清理集随之漂移。
 * 2. **两个触发点并发到达时只备份一次** —— Kotlin 全仓只有一处 `runIfDue()` 调用，
 *    天然不并发；iOS 有「启动 + 回前台」两处，且 `appLifecyclePort` 首次订阅会立刻
 *    补发一次，所以冷启动首帧就可能两路同时到。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { androidReference } from '../helpers/androidReference';

import { AutoBackupStore } from '@core/backup/autoBackupStore';
import { createTableSql, TABLES } from '@core/db/schemaV12';
import { SettingsRepository } from '@core/settings/settingsRepository';
import type { ArchiveImportResult } from '@core/transfer/archiveImporter';
import {
  AUTO_BACKUP_FOLDER,
  AUTO_BACKUP_TEMP_DIR,
  createAutoBackupRuntime,
  type AutoBackupRuntime,
} from '@platform/autoBackupRuntime';
import type { FileSystemApi } from '@platform/interfaces';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';

/* ═══════════════════════════════════════════════════════════════════════════
 * Kotlin 权威（全部经 androidReference()，不手抄）
 * ═══════════════════════════════════════════════════════════════════════════ */

const STORE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AutoBackupStore.kt'),
  'utf8',
);
const AUTO_KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/AutoBackup.kt'),
  'utf8',
);
const VIEW_MODEL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainViewModel.kt'),
  'utf8',
);

/** 空白归一化，便于对多行 Kotlin 结构做逐字断言。 */
function squish(source: string): string {
  return source.replace(/\s+/g, ' ').trim();
}

const FOLDER = 'backups/auto';
const HOUR = 60 * 60 * 1000;
const T0 = new Date(2026, 0, 15, 8, 30, 0).getTime();

async function openStore(fs: FileSystemApi): Promise<AutoBackupStore> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-ordering.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  const store = new AutoBackupStore(fs, new SettingsRepository(db));
  expect(await store.attachTree(FOLDER)).toBe(true);
  return store;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. 并列（tie）的破法：全序、与宿主 locale 无关、方向与主键一致
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('Kotlin 并列时靠稳定排序保留 provider 顺序；iOS 自己定一个与 locale 无关的全序', () => {
  it('Kotlin 侧确认：`sortedByDescending` 只在 modifiedAt 上排序，并列不入比较器', () => {
    // 这是「iOS 必须自带 tie-break」的依据：Kotlin 根本没写二级比较键。
    expect(squish(STORE_KT)).toContain('.sortedByDescending { it.modifiedAt }');
    // 名字只在 `fileName()` 里被**写出**（`.format(`），从不参与排序。
    expect(STORE_KT).toContain('SimpleDateFormat');
    expect(STORE_KT).not.toMatch(/sorted(With|By)[^\n]*name/);
    // `latest()` 就是「排序后的第一份」—— 所以并列方向会直接决定恢复点。
    expect(squish(AUTO_KT)).toContain('fun latest(): AutoBackupStore.Snapshot? = store.snapshots().firstOrNull()');
  });

  it('同 mtime 的并列按 code-unit 全序破，且与宿主 locale 无关', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    // 大小写混排的并列：`localeCompare` 在 sv-SE / en-US 下给出的相对顺序会翻转
    // （ICU 把 `a` 排在 `B` 前），code-unit 则恒定（`B` = 0x42 < `a` = 0x61）。
    // 三个名字 mtime **完全相同**，只有名字能破并列。
    const names = ['ciallo-auto-B.zip', 'ciallo-auto-a.zip', 'ciallo-auto-c.zip'];
    for (const name of names) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T0);
    }

    const order = (await store.snapshots()).map((snapshot) => snapshot.name);
    // 主键 `newest first` ⇒ 并列也取「更大」的名字在前：c > a > B（code-unit）。
    const byCodeUnit = [...names].sort((left, right) => (left < right ? 1 : left > right ? -1 : 0));
    expect(order).toEqual(byCodeUnit);
    expect(order).toEqual(['ciallo-auto-c.zip', 'ciallo-auto-a.zip', 'ciallo-auto-B.zip']);

    // 与 `localeCompare` 的结果明确不同 —— 否则这条断言无法区分两种实现。
    const byLocale = [...names].sort((left, right) => right.localeCompare(left, 'en-US'));
    expect(order).not.toEqual(byLocale);
  });

  it('并列顺序可重复（同一目录连读三次完全一致），恢复点不抖动', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    for (const name of ['ciallo-auto-b.zip', 'ciallo-auto-A.zip', 'ciallo-auto-00.zip']) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T0);
    }

    const first = (await store.snapshots()).map((snapshot) => snapshot.name);
    expect((await store.snapshots()).map((snapshot) => snapshot.name)).toEqual(first);
    expect((await store.snapshots()).map((snapshot) => snapshot.name)).toEqual(first);
    // 名字是 `yyyyMMdd-HHmmss` 时，code-unit 序 == 写入的时间序：
    // 所以并列取「更大」的名字就是取更晚的那份，`snapshots()[0]`（= `latest()`）是对的。
    expect(first[0]).toBe('ciallo-auto-b.zip');
  });

  it('并列的顺序同时决定 prune 的幸存集合，且重复清理不再改动目录', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    // 四份同 mtime（超出 MAX_KEPT=3），只有名字能区分。
    const names = [
      'ciallo-auto-1.zip',
      'ciallo-auto-2.zip',
      'ciallo-auto-3.zip',
      'ciallo-auto-4.zip',
    ];
    for (const name of names) {
      await fs.writeFile(`${FOLDER}/${name}`, strToU8(name));
      fs.setLastModified(`${FOLDER}/${name}`, T0);
    }

    expect(await store.prune()).toBe(true);
    // 保留「最大」的三个名字（并列方向 = newest first），删掉最小的那个。
    expect((await fs.list(FOLDER)).sort()).toEqual(['ciallo-auto-2.zip', 'ciallo-auto-3.zip', 'ciallo-auto-4.zip']);

    const afterFirst = (await fs.list(FOLDER)).sort();
    expect(await store.prune()).toBe(true);
    expect((await fs.list(FOLDER)).sort()).toEqual(afterFirst);
  });

  it('并列只影响「同一 mtime」；不同 mtime 仍然只认 mtime', async () => {
    const fs = new MemoryFileSystem(() => T0);
    const store = await openStore(fs);
    // 名字序与 mtime 序相反：名字最大的反而 mtime 最旧。
    const oldest = 'ciallo-auto-zzzz.zip';
    const newest = 'ciallo-auto-aaaa.zip';
    await fs.writeFile(`${FOLDER}/${oldest}`, strToU8(oldest));
    fs.setLastModified(`${FOLDER}/${oldest}`, T0);
    await fs.writeFile(`${FOLDER}/${newest}`, strToU8(newest));
    fs.setLastModified(`${FOLDER}/${newest}`, T0 + HOUR);

    expect((await store.snapshots()).map((snapshot) => snapshot.name)).toEqual([newest, oldest]);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 时间未知的排序位置：已在既有文件锁过 0 与「排最后」，这里补「全部未知」的边界
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('全部条目的时间都读不出来时，顺序仍确定且 prune 整轮不删', () => {
  /** 有 `lastModified` 但每次都抛的适配器。 */
  function allThrowingFs(inner: MemoryFileSystem): FileSystemApi {
    return {
      readFile: (path) => inner.readFile(path),
      writeFile: (path, data) => inner.writeFile(path, data),
      exists: (path) => inner.exists(path),
      delete: (path) => inner.delete(path),
      list: (dir) => inner.list(dir),
      size: (path) => inner.size(path),
      lastModified: async () => {
        throw new Error('stat unavailable');
      },
    };
  }

  it('四份全未知 ⇒ 都报 0、按名字降序（确定性），prune 一个都不删', async () => {
    const memory = new MemoryFileSystem(() => T0);
    const store = await openStore(allThrowingFs(memory));
    const names = [
      'ciallo-auto-20260101-000000.zip',
      'ciallo-auto-20260102-000000.zip',
      'ciallo-auto-20260103-000000.zip',
      'ciallo-auto-20260104-000000.zip',
    ];
    for (const name of names) await memory.writeFile(`${FOLDER}/${name}`, strToU8(name));

    const snapshots = await store.snapshots();
    // 时间一律诚实报 0（Kotlin `cursor.getLong(2)` 读 NULL 同值）。
    expect(snapshots.map((snapshot) => snapshot.modifiedAt)).toEqual([0, 0, 0, 0]);
    // 未知之间用同一套 code-unit 全序，最大名字在前 —— 不因为「全都未知」就乱序。
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual([...names].reverse());

    // 安全阀：只要有一份未知就整轮跳过（这里四份都未知，更该跳过）。
    expect(await store.prune()).toBe(false);
    expect(await memory.list(FOLDER)).toEqual([...names].sort());
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. 触发面并发：iOS 两个调用点同时到达时只真正备份一次
 * ═══════════════════════════════════════════════════════════════════════════ */

async function openDbWithBook(): Promise<InMemorySqliteDatabase> {
  const db = new InMemorySqliteDatabase();
  await db.open({ name: 'auto-backup-trigger-race.db' });
  for (const table of TABLES) await db.execute(createTableSql(table));
  await db.execute(
    'INSERT INTO "books" ("title", "author", "filePath", "coverUri", "category", "currentChapterIndex", "scrollOffset", "isFinished", "totalChapters", "contentType", "addedTime", "lastReadTime", "sourceId", "comicId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['诡秘之主', '爱潜水的乌贼', '/books/mystery.txt', null, '玄幻', 0, 0, 0, 1400, 'novel', 1, 2, 'src-1', null],
  );
  return db;
}

interface RaceEnv {
  readonly runtime: AutoBackupRuntime;
  readonly fs: MemoryFileSystem;
  readonly exports: () => number;
}

/** 归档端口带一点真实延时，让「两次导出真的重叠」可被观测到。 */
async function openRaceEnv(delayMs: number): Promise<RaceEnv> {
  const db = await openDbWithBook();
  const fs = new MemoryFileSystem(() => T0);
  let exports = 0;
  let nano = 0;
  const runtime = createAutoBackupRuntime({
    db,
    fs,
    settings: new SettingsRepository(db),
    archive: {
      async exportArchive(target: string) {
        exports += 1;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        await fs.writeFile(target, strToU8('portable-archive'));
      },
      async importArchive(): Promise<ArchiveImportResult> {
        return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
      },
    },
    now: () => T0,
    nanoTime: () => {
      nano += 1;
      return nano;
    },
    tempDir: AUTO_BACKUP_TEMP_DIR,
  });
  await runtime.setEnabled(true);
  expect(await runtime.attachDefaultFolder()).toBe(true);
  return { runtime, fs, exports: () => exports };
}

describe('启动 + 回前台两路同时触发时只备份一次（Kotlin 只有一处调用，天然不并发）', () => {
  it('Kotlin 侧只有一处 `runIfDue()` 调用，所以并发是 iOS 自己引入的', () => {
    // Kotlin 的唯一调用点：启动任务里的 `offerRestoreIfNeeded()`。
    expect(squish(VIEW_MODEL_KT)).toContain('launchStartupTask("auto-backup") { offerRestoreIfNeeded() }');
    expect(squish(VIEW_MODEL_KT)).toContain('suspend fun offerRestoreIfNeeded() { runCatching { autoBackup.runIfDue() }');
    expect([...VIEW_MODEL_KT.matchAll(/runIfDue\(/g)]).toHaveLength(1);
    // 而 iOS 是两处（启动 + 回前台）：这正是需要在本模块收口的原因。
    const appTsx = readFileSync(path.resolve(import.meta.dirname, '../../src/App.tsx'), 'utf8');
    expect([...appTsx.matchAll(/(?<!function )runAutoBackupIfDue\(/g)]).toHaveLength(2);
  });

  it('两个 runIfDue 并发 ⇒ 归档只导出一次，两个调用方都拿到真实结果', async () => {
    const { runtime, fs, exports } = await openRaceEnv(10);

    const outcomes = await Promise.all([runtime.runIfDue(), runtime.runIfDue()]);

    expect(exports()).toBe(1);
    // 两个调用方拿到的是同一份成功结果（不是 null、也不是第二个 Outcome(false, …)）。
    expect(outcomes).toEqual([
      { ok: true, message: '已备份 1 本书' },
      { ok: true, message: '已备份 1 本书' },
    ]);
    // 目录里确实只有一份，`lastSuccessAt` 也只记了一次。
    expect((await fs.list(AUTO_BACKUP_FOLDER)).length).toBe(1);
    expect(await runtime.lastSuccessAt()).toBe(T0);
    expect(await fs.list(AUTO_BACKUP_TEMP_DIR)).toEqual([]);
  });

  it('三个并发同样只备份一次', async () => {
    const { runtime, exports } = await openRaceEnv(8);
    const outcomes = await Promise.all([
      runtime.runIfDue(),
      runtime.runIfDue(),
      runtime.runIfDue(),
    ]);
    expect(exports()).toBe(1);
    expect(outcomes.every((outcome) => outcome?.ok === true)).toBe(true);
  });

  it('串行化不吞掉 12h 节流：本轮结束后再调用仍按 isDue 判，不搭旧车', async () => {
    const { runtime, exports } = await openRaceEnv(0);
    expect(await runtime.runIfDue()).toEqual({ ok: true, message: '已备份 1 本书' });
    expect(exports()).toBe(1);
    // 本轮已结束（句柄清空）⇒ 重新过 isDue ⇒ 未到 12h ⇒ null，不重复导出。
    expect(await runtime.runIfDue()).toBeNull();
    expect(exports()).toBe(1);
  });

  it('本轮失败时并发方拿到同样的失败结果，不重复重试', async () => {
    const db = await openDbWithBook();
    const fs = new MemoryFileSystem(() => T0);
    let exports = 0;
    let nano = 0;
    const runtime = createAutoBackupRuntime({
      db,
      fs,
      settings: new SettingsRepository(db),
      archive: {
        async exportArchive() {
          exports += 1;
          await new Promise((resolve) => setTimeout(resolve, 5));
          throw new Error('原生归档不可用');
        },
        async importArchive(): Promise<ArchiveImportResult> {
          return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
        },
      },
      now: () => T0,
      nanoTime: () => {
        nano += 1;
        return nano;
      },
      tempDir: AUTO_BACKUP_TEMP_DIR,
    });
    await runtime.setEnabled(true);
    await runtime.attachDefaultFolder();

    const outcomes = await Promise.all([runtime.runIfDue(), runtime.runIfDue()]);
    expect(exports).toBe(1);
    expect(outcomes).toEqual([
      { ok: false, message: '原生归档不可用' },
      { ok: false, message: '原生归档不可用' },
    ]);
    // 失败不写 `lastSuccessAt`（Kotlin 的重试机制就是「下次启动再判 isDue」）。
    expect(await runtime.lastSuccessAt()).toBe(0);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. cardState 的单点失败隔离（原先 `Promise.all` 一处失败即整卡 reject）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('cardState 单点失败不拖垮整张卡', () => {
  it('`latest()` 抛错时，其余五项仍返回真实值', async () => {
    const db = await openDbWithBook();
    const memory = new MemoryFileSystem(() => T0);
    // `list()` 正常、`lastModified()` 正常，唯独在 snapshots 之后让 `latest` 失败：
    // 用「目录里有一份备份 + stat 只对这一份抛」制造真实的 throw 路径。
    const snapshotName = 'ciallo-auto-20260101-000000.zip';
    await memory.writeFile(`${AUTO_BACKUP_FOLDER}/${snapshotName}`, strToU8('x'));
    const fs: FileSystemApi = {
      readFile: (path) => memory.readFile(path),
      writeFile: (path, data) => memory.writeFile(path, data),
      exists: (path) => memory.exists(path),
      delete: (path) => memory.delete(path),
      list: (dir) => memory.list(dir),
      lastModified: (path) => memory.lastModified(path),
    };
    const runtime = createAutoBackupRuntime({
      db,
      fs,
      settings: new SettingsRepository(db),
      archive: {
        async exportArchive() {},
        async importArchive(): Promise<ArchiveImportResult> {
          return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
        },
      },
      now: () => T0,
      tempDir: AUTO_BACKUP_TEMP_DIR,
    });
    await runtime.setEnabled(true);
    await runtime.attachDefaultFolder();
    await runtime.store.setLastSuccessAt(T0);
    // 只让 `latest()` 挂掉，其余五项照常。
    runtime.latest = async () => {
      throw new Error('snapshot stat exploded');
    };

    const state = await runtime.cardState();
    expect(state.latest).toBeNull();
    // 这四项是「真实值」，不是被 Promise.all 一起丢掉的默认值。
    expect(state.enabled).toBe(true);
    expect(state.label).toBe('应用备份目录');
    expect(state.lastSuccessAt).toBe(T0);
    expect(state.restorable).toBe(false);
  });

  it('开关读失败时 enabled 落 false，不虚构「已开启」', async () => {
    const db = await openDbWithBook();
    const fs = new MemoryFileSystem(() => T0);
    const runtime = createAutoBackupRuntime({
      db,
      fs,
      settings: new SettingsRepository(db),
      archive: {
        async exportArchive() {},
        async importArchive(): Promise<ArchiveImportResult> {
          return { added: 0, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: null };
        },
      },
      now: () => T0,
      tempDir: AUTO_BACKUP_TEMP_DIR,
    });
    runtime.enabled = async () => {
      throw new Error('settings table unavailable');
    };

    const state = await runtime.cardState();
    expect(state.enabled).toBe(false);
    expect(state.restorable).toBe(false);
  });
});
