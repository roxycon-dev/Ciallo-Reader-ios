/**
 * archiveRowsStagingJournalParity.test.ts —— 暂存表的提交/回滚序 + 导入日志的恢复语义。
 *
 * 权威源（`androidReference()`）：
 *   · `transfer/ArchiveImporter.kt` —— 提交序：L43 `ImportJournal.prepare` **先于**事务、
 *     L45-46 `NonCancellable { db.withTransaction { … } }`、L213 `ImportJournal.finish` 在提交之后、
 *     L218 失败后 `ImportJournal.recover`、L220-222 `finally { if(!finished) stage.deleteRecursively() }`；
 *   · `transfer/ImportJournal.kt` —— L36-41 先写 `committed` 再收尾、L52-56 **先看 `committed`** 才决定
 *     「收尾」还是「回滚」、L57-67 回滚整体在一个事务里、L20 「上一次导入需要先恢复」；
 *   · `transfer/ArchiveRows.kt` —— L67-72 `restoreSnapshot` 先 `journalTables.asReversed()` 逐表 DELETE
 *     再顺序 INSERT；L49-61 `forEach` 的表白名单与 100 万行上限。
 *
 * ⚠️ `data/transfer/StagingRows.kt` 与 `data/transfer/ArchiveResources.kt` 在 a9c3baa4 **不存在**
 * （`BackupArchive.kt` 的 12 表 + Android 端直接逐行读 `database.rows` 文件，没有磁盘 spool 这一层）。
 * 因此暂存层的锚点只能是**它必须模仿的语义**（Kotlin 的 `forEach` 白名单/上限、`stage` 目录生命周期、
 * 事务边界），而不是一份并行的 Kotlin 实现 —— 本文件把这层「权威缺失」也写成断言，避免下一轮误以为
 * 有原文可比而编造对照。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import { createV12Database, MemorySqlite } from '../port/data/support/androidSqlite';
import { MIGRATION_12_13 } from '@core/db/roomMigrations';
import { SETTINGS_TABLE_SQL } from '@core/settings/settingsRepository';
import { withExclusiveDatabase } from '@platform/exclusiveDatabase';
import {
  BACKUP_ARCHIVE_TABLES,
  JOURNAL_MAX_ROWS,
  JOURNAL_TABLES,
} from '@core/transfer/archiveJournalRows';
import { importPortableArchive, type ArchiveImportOptions } from '@core/transfer/archiveImporter';
import { ArchiveResources } from '@core/transfer/archiveResources';
import {
  IMPORT_SNAPSHOT_TABLES,
  ImportRecoveryPendingError,
  restoreImportUndo,
  TransferImportJournal,
  type ImportJournalFiles,
  type ImportJournalRecord,
} from '@core/transfer/importJournal';
import { BookContentFingerprint } from '@core/transfer/bookFingerprint';
import type { PortableArchivePreview, PortableEnvelope } from '@core/transfer/portableFormat';
import { TransferStagingRows } from '@core/transfer/stagingRows';
import type { SQLiteDatabase } from '@platform/interfaces';
import { androidReference } from '../helpers/androidReference';

const kt = (rel: string): string => readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8');
const id = '01234567-89ab-cdef-0123-456789abcdef', secondId = '11234567-89ab-cdef-0123-456789abcdef';
const databases: MemorySqlite[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

/** Async generators throw on the first `next()`, not on the call — `.rejects` needs
 * the iteration to actually start. */
async function drain(generator: AsyncGenerator<unknown>): Promise<void> { for await (const _ of generator) { /* the throw is the assertion */ } }

const book = {
  id: 1, title: '书', author: '作者', filePath: '', coverUri: null, category: '默认', currentChapterIndex: 0,
  scrollOffset: 0, isFinished: 0, totalChapters: 1, contentType: 'NOVEL', addedTime: 0, lastReadTime: 0,
  sourceId: null, comicId: null,
};
const chapter = { id: 1, bookId: 1, chapterOrder: 0, title: '第一章', content: '正文', startCharIndex: 0, endCharIndex: 2 };
const source: PortableEnvelope[] = [{ table: 'books', row: book }, { table: 'chapters', row: chapter }];
async function* rows(): AsyncGenerator<PortableEnvelope> { yield* source; }

/* ══════════════════════════════════════════════════════════════════════════════
   ① 权威边界：这两份 Kotlin 原文在 a9c3baa4 不存在
   ══════════════════════════════════════════════════════════════════════════════ */

describe('权威边界：StagingRows.kt / ArchiveResources.kt 不在 a9c3baa4（不得编造对照）', () => {
  const directory = androidReference('app/src/main/java/com/example/transfer');

  it('transfer 目录的文件清单就是这 18 个，暂存层与资源层都没有 Kotlin 同名文件', () => {
    expect(readdirSync(directory).filter((name) => name.endsWith('.kt')).sort()).toEqual([
      'ArchiveImporter.kt', 'ArchiveRows.kt', 'BookBodyFingerprint.kt', 'ImportJournal.kt',
      'IncomingChapterIndex.kt', 'NearbyConnector.kt', 'NearbyHandshake.kt', 'PortableArchive.kt',
      'PortableSettings.kt', 'TransferConnection.kt', 'TransferDiscovery.kt', 'TransferManager.kt',
      'TransferModels.kt', 'TransferRoutes.kt', 'TransferScreen.kt', 'TransferService.kt',
      'TransferTls.kt', 'TransferWire.kt',
    ]);
    for (const name of ['StagingRows.kt', 'ArchiveResources.kt']) {
      expect(existsSync(`${directory}/${name}`), `${name} 若已出现，本文件的「权威缺失」断言必须重审`).toBe(false);
    }
  });

  it('Android 用 `ArchiveRows.forEach` 逐行读文件；全树没有 TEMP spool', () => {
    const importer = kt('transfer/ArchiveImporter.kt');
    expect(importer).toContain('val rows=File(stage,"database.rows")');
    expect(importer).toContain('for(table in order) ArchiveRows.forEach(rows,table)');
    // portable 域里没有任何建表/暂存语句 —— spool 是 iOS 侧为「不重扫文件、不驻留正文」自加的。
    const staging = readFileSync('src/core/transfer/stagingRows.ts', 'utf8');
    expect(staging).toContain('CREATE TEMP TABLE');
    for (const name of ['ArchiveRows.kt', 'ArchiveImporter.kt', 'PortableArchive.kt']) {
      expect(kt(`transfer/${name}`)).not.toContain('CREATE TEMP TABLE');
    }
  });

  it('`stage` 目录的生命周期由 ImportJournal 的 `received_*` 白名单与 finally 决定', () => {
    const journal = kt('transfer/ImportJournal.kt');
    const importer = kt('transfer/ArchiveImporter.kt');
    expect(journal).toContain('if(stageName.matches(Regex("received_[a-f0-9-]+"))) File(context.filesDir, stageName).deleteRecursively()');
    expect(importer).toContain('} finally { chapterIndex?.close();if(!finished) stage.deleteRecursively() else {');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 暂存表：提交/回滚序与边界
   ══════════════════════════════════════════════════════════════════════════════ */

describe('暂存表：只活在连接里，读序与白名单照 ArchiveRows.forEach', () => {
  it('建在 temp 库（`sqlite_temp_master`）而**不**出现在 `sqlite_master`', async () => {
    const db = MemorySqlite.open(); databases.push(db);
    const staged = new TransferStagingRows(db, id); await staged.build(rows());
    // 一个表 + 两个索引，全部只存在于本连接的 temp 库。
    expect(await db.query("SELECT name FROM sqlite_temp_master WHERE name LIKE '_ciallo_transfer_%'")).toHaveLength(3);
    expect(await db.query("SELECT name FROM sqlite_master WHERE name LIKE '_ciallo_transfer_%'")).toEqual([]);
    // 表名把会话 id 的连字符去掉，且与章节索引的 `_ciallo_chapters_` 前缀不撞。
    expect(await db.query<{ name: string }>("SELECT name FROM sqlite_temp_master WHERE type='table' AND name LIKE '_ciallo_transfer_%'"))
      .toEqual([{ name: `_ciallo_transfer_${id.replace(/-/g, '')}` }]);
    await staged.dispose();
    expect(await db.query("SELECT name FROM sqlite_temp_master WHERE name LIKE '_ciallo_transfer_%'")).toEqual([]);
  });

  it('Kotlin 的 `require(name in tables)` 在暂存层同样成立：journal 表与未知表都读不出来', async () => {
    expect(kt('transfer/ArchiveRows.kt')).toContain('require(name in tables) { tr("包含未知数据表") }');
    const db = MemorySqlite.open(); databases.push(db);
    const staged = new TransferStagingRows(db, id); await staged.build(rows());
    // `transfer_*` 在 journalTables 里、却不在 `tables` 里 —— 暂存层按 `tables` 收口。
    for (const table of ['transfer_identities', 'transfer_receipts', 'download_tasks', 'nope']) {
      expect(BACKUP_ARCHIVE_TABLES.includes(table)).toBe(false);
      await expect(drain(staged.table(table))).rejects.toThrow('暂存数据未就绪或数据表无效');
    }
    await staged.dispose();
  });

  it('未 build / 已 dispose 的实例不提供任何行，也不会读已删的表', async () => {
    const db = MemorySqlite.open(); databases.push(db);
    const staged = new TransferStagingRows(db, id);
    await expect(drain(staged.table('books'))).rejects.toThrow('暂存数据未就绪或数据表无效');
    // `using()` 只把**已就绪**的 spool 借给受管事务连接。
    expect(() => staged.using(db)).toThrow('暂存数据未就绪');
    await staged.build(rows());
    await expect(staged.build(rows())).rejects.toThrow('暂存数据已建立');
    await staged.dispose();
    await expect(drain(staged.table('books'))).rejects.toThrow('暂存数据未就绪或数据表无效');
    expect(await db.query("SELECT name FROM sqlite_temp_master WHERE name LIKE '_ciallo_transfer_%'")).toEqual([]);
  });

  it('`using()` 复用同一张 spool（同一会话），读出的行与源一致且 order 单调', async () => {
    const db = MemorySqlite.open(); databases.push(db);
    const staged = new TransferStagingRows(db, id); await staged.build(rows());
    const view = staged.using(db);
    const seen: string[] = []; const orders: number[] = [];
    for await (const envelope of view.table('chapters')) { seen.push(envelope.row.title as string); orders.push(envelope.row.chapterOrder as number); }
    expect(seen).toEqual(['第一章']); expect(orders).toEqual([0]);
    // 章节游标页读：同一本书跨页也保持 chapterOrder,ordinal 单调。
    const chapters: number[] = []; for await (const envelope of staged.chapters(1)) chapters.push(envelope.row.chapterOrder as number);
    expect(chapters).toEqual([0]);
    await expect(drain(staged.chapters(Number.NaN))).rejects.toThrow('暂存数据未就绪或书籍身份无效');
    await staged.dispose();
  });

  it('取消发生在任何永久写入之前：spool 与库表都不留痕（Kotlin `finally { stage.deleteRecursively() }`）', async () => {
    const db = MemorySqlite.open(); databases.push(db); const controller = new AbortController();
    async function* cancelled() { yield { table: 'books', row: book } as PortableEnvelope; controller.abort(); yield { table: 'chapters', row: chapter } as PortableEnvelope; }
    const staged = new TransferStagingRows(db, id);
    await expect(staged.build(cancelled(), undefined, controller.signal)).rejects.toThrow('导入暂存已取消');
    expect(await db.query("SELECT name FROM sqlite_temp_master WHERE name LIKE '_ciallo_transfer_%'")).toEqual([]);
    expect(await db.query("SELECT name FROM sqlite_master WHERE type='table'")).toEqual([]);
  });

  it('行数上限与 Kotlin 的 100 万条同量级：`JOURNAL_MAX_ROWS` 由 forEach 的 `require(++count <= 1_000_000)` 决定', () => {
    expect(kt('transfer/ArchiveRows.kt')).toContain('require(++count <= 1_000_000) { tr("数据条目过多") }');
    expect(JOURNAL_MAX_ROWS).toBe(1_000_000);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 导入日志：恢复语义
   ══════════════════════════════════════════════════════════════════════════════ */

async function setup() {
  const memory = createV12Database(); databases.push(memory);
  await MIGRATION_12_13.migrate(memory); await memory.execute(SETTINGS_TABLE_SQL);
  await memory.execute("INSERT INTO categories (id,name,isProtected) VALUES (1,'原有',1)");
  const executed: string[] = [];
  const raw: SQLiteDatabase = {
    open: async () => {}, close: async () => {},
    execute: (sql, params) => { executed.push(sql); return memory.execute(sql, params as (string | number | null)[]); },
    query: (sql, params) => memory.query(sql, params as (string | number | null)[]),
  };
  const db = withExclusiveDatabase(raw);
  let pending: ImportJournalRecord | null = null, theme = 'old', definitions = 'old', failFinish = false;
  const files: ImportJournalFiles = {
    pending: async () => pending,
    prepare: async (record) => { pending = structuredClone(record); },
    restore: async () => { definitions = 'old'; theme = 'old'; },
    finish: async () => { if (failFinish) throw new Error('Cleanup unavailable'); pending = null; },
    discard: async () => { pending = null; },
  };
  const preferences = { snapshot: () => ({ 'comic_reader_store:global_config': theme }), restore: (snapshot: Record<string, string | null>) => { theme = snapshot['comic_reader_store:global_config']!; } };
  const journal = new TransferImportJournal(db, files, preferences);
  return {
    db, memory, executed, files, journal, preferences,
    get theme() { return theme; }, get definitions() { return definitions; }, get pending() { return pending; },
    setTheme: (value: string) => { theme = value; }, setDefinitions: (value: string) => { definitions = value; },
    setFinishFailure: (value: boolean) => { failFinish = value; }, setPending: (value: ImportJournalRecord) => { pending = value; },
  };
}

describe('导入日志：先看「已提交」再决定收尾还是回滚', () => {
  it('Kotlin L40/L56 的 `committed` ↔ 端口的 `journal:<id>` 回执', () => {
    const journal = kt('transfer/ImportJournal.kt');
    expect(journal).toContain('// A committed marker makes a crash during snapshot rotation safe.');
    expect(journal).toContain('atomic(File(dir, "committed"), "1")');
    expect(journal).toContain('if(File(dir, "committed").exists()) { finalizeCommitted(context, pending); return }');
    const port = readFileSync('src/core/transfer/importJournal.ts', 'utf8');
    // 回执随书库一起提交（同一事务），所以「有回执 = 已提交」与 Kotlin 的 committed 文件同义。
    expect(port).toContain("const marker = (id: string): string => `journal:${id}`");
    expect(port).toContain("SELECT packageId FROM transfer_receipts WHERE packageId=?");
  });

  it('有回执 → 只收尾、不回滚（崩溃在清理中途不会把已导入的书撤掉）', async () => {
    const fixture = await setup(); fixture.setFinishFailure(true);
    const result = await fixture.journal.run(id, id, false, async (tx) => { await tx.execute("UPDATE categories SET name='已导入'"); fixture.setTheme('new'); return 7; });
    expect(result).toEqual({ value: 7, finalizationPending: true });
    expect(fixture.pending?.id).toBe(id);
    // 回执还在库里 —— 这正是「恢复时走 finalize 分支」的判据。
    expect(await fixture.db.query<{ packageId: string }>('SELECT packageId FROM transfer_receipts')).toEqual([{ packageId: `journal:${id}` }]);
    fixture.setFinishFailure(false);
    const restoreCalls = fixture.files.restore as unknown as { mock?: unknown };
    expect(restoreCalls.mock).toBeUndefined(); // 不是 spy：这里只断言状态
    await new TransferImportJournal(fixture.db, fixture.files, fixture.preferences).recover();
    expect(await fixture.db.query('SELECT name FROM categories')).toEqual([{ name: '已导入' }]);
    expect(fixture.theme).toBe('new'); expect(fixture.pending).toBeNull();
    // 收尾后回执被删掉，下一次 recover 无 pending 可做。
    expect(await fixture.db.query('SELECT * FROM transfer_receipts')).toEqual([]);
  });

  it('无回执 → 恢复外部状态并丢弃记录；库表由 SQLite 自己回滚，日志不再删行', async () => {
    const fixture = await setup();
    fixture.setPending({ version: 1, id, stageId: id, keepUndo: false, createdAt: 1, settings: { 'comic_reader_store:global_config': 'old' } });
    fixture.setTheme('partial'); fixture.setDefinitions('partial');
    await fixture.journal.recover();
    expect(fixture.theme).toBe('old'); expect(fixture.definitions).toBe('old'); expect(fixture.pending).toBeNull();
    // 设计差异（`importJournalLayout.ts:8-18` 已登记）：Kotlin 在 `recover` 里用整份
    // `database.rows` 快照重写 14 张表；端口**只在事务内**改库，未提交的改动由 SQLite
    // 自动回滚，所以 recover 不执行任何 DELETE —— 事务外写进去的行不会被它悄悄抹掉。
    expect(fixture.executed.filter((sql) => /^(DELETE|INSERT) INTO "books"/.test(sql))).toEqual([]);
    expect(await fixture.db.query('SELECT * FROM transfer_receipts')).toEqual([]);
  });

  it('Kotlin「上一次导入需要先恢复」在端口变成「先恢复再开跑」：待恢复记录不会阻塞下一次导入', async () => {
    const journal = kt('transfer/ImportJournal.kt');
    expect(journal).toContain('check(!File(dir, "pending.json").exists()) { com.example.i18n.tr("上一次导入需要先恢复") }');
    const fixture = await setup(); fixture.setFinishFailure(true);
    await fixture.journal.run(id, id, false, async (tx) => { await tx.execute("UPDATE categories SET name='第一次'"); });
    expect(fixture.pending?.id).toBe(id);
    fixture.setFinishFailure(false);
    // 旧记录先被 finalized，随后新导入照常执行（Kotlin 那里会直接抛错要求重启）。
    const second = await fixture.journal.run(secondId, secondId, false, async (tx) => { await tx.execute("UPDATE categories SET name='第二次'"); return 'ok'; });
    expect(second).toEqual({ value: 'ok', finalizationPending: false });
    expect(await fixture.db.query('SELECT name FROM categories')).toEqual([{ name: '第二次' }]);
    expect(fixture.pending).toBeNull();
  });

  it('恢复失败（外部状态还原不了）→ 保留 pending 记录并抛 `ImportRecoveryPendingError`', async () => {
    const fixture = await setup();
    const failing = { ...fixture.files, restore: async () => { throw new Error('file provider unavailable'); } };
    const journal = new TransferImportJournal(fixture.db, failing, fixture.preferences);
    await expect(journal.run(id, id, false, async (tx) => { await tx.execute("UPDATE categories SET name='失败'"); throw new Error('import interrupted'); }))
      .rejects.toBeInstanceOf(ImportRecoveryPendingError);
    expect(fixture.pending?.id).toBe(id);
    expect(await fixture.db.query('SELECT name FROM categories')).toEqual([{ name: '原有' }]);
  });

  it('快照表序：Kotlin `journalTables` 的 14 张 + `app_settings`（= 其 `settings.json` 的 iOS 等价物）', async () => {
    const journal = kt('transfer/ImportJournal.kt');
    expect(journal).toContain('ArchiveRows.snapshot(db, File(dir, "database.rows"))');
    expect(journal).toContain('atomic(File(dir, "settings.json"), prefs.toString())');
    expect([...IMPORT_SNAPSHOT_TABLES.slice(0, JOURNAL_TABLES.length)]).toEqual([...JOURNAL_TABLES]);
    expect(IMPORT_SNAPSHOT_TABLES.slice(JOURNAL_TABLES.length)).toEqual(['app_settings']);
  });

  it('回滚序 = `journalTables.asReversed()` 逐表 DELETE，再顺序 INSERT（ArchiveRows.kt L67-72）', async () => {
    expect(kt('transfer/ArchiveRows.kt')).toContain('journalTables.asReversed().forEach { db.execSQL("DELETE FROM `$it`") }');
    const fixture = await setup();
    await fixture.journal.run(id, id, true, async (tx) => {
      await tx.execute('DELETE FROM categories');
      await tx.execute("INSERT INTO categories (id,name,isProtected) VALUES (4,'新分类',0)");
    });
    fixture.executed.length = 0;
    await fixture.db.transaction(restoreImportUndo);
    // `DELETE FROM "books"` 之外还有 `INSERT INTO "books" SELECT * FROM "_ciallo_undo_books"`，
    // 所以两张清单各自用「表名不能以 `_ciallo_undo_` 开头」收口。
    const deletes = fixture.executed.filter((sql) => /^DELETE FROM "\w+"$/.test(sql));
    const inserts = fixture.executed.filter((sql) => /^INSERT INTO "\w+" SELECT \* FROM "_ciallo_undo_\w+"$/.test(sql));
    expect(deletes).toHaveLength(IMPORT_SNAPSHOT_TABLES.length);
    expect(deletes.map((sql) => /DELETE FROM "([^"]+)"/.exec(sql)![1])).toEqual([...IMPORT_SNAPSHOT_TABLES].reverse());
    expect(inserts.map((sql) => /INSERT INTO "([^"]+)"/.exec(sql)![1])).toEqual([...IMPORT_SNAPSHOT_TABLES]);
    expect(await fixture.db.query('SELECT id,name FROM categories')).toEqual([{ id: 1, name: '原有' }]);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 暂存 ↔ 导入器的接缝：spool 必须先建好，导入失败不留下任何行
   ══════════════════════════════════════════════════════════════════════════════ */

describe('导入器读 spool 的次序与失败回滚（ArchiveImporter.kt L72 的 `order`）', () => {
  const preview: PortableArchivePreview = {
    packageId: id, version: 2, categories: ['BOOKS', 'ANNOTATIONS', 'HISTORY'],
    counts: { books: 1, chapters: 1 }, expandedBytes: 0, warnings: [], containsProtected: false, protectedFavorites: false,
  };
  /** 分类/章节索引都不是导入选项：`importPortableArchive` 只认 `preview.categories`（见
   * `archiveImporter.ts` 的 `const categories = preview.categories`），章节索引也由它自己
   * `new TransferChapterIndex(database, stageId)` 建，所以这里既不给 `categories` 也不给 `index`。 */
  function options(staging: TransferStagingRows, overrides: Partial<ArchiveImportOptions> = {}): ArchiveImportOptions {
    return {
      stageId: id, mode: 'MERGE', privacyEnabled: false, resources: new ArchiveResources(new Map(), 'restored_transfer/files'),
      staging, localFingerprint: new BookContentFingerprint(async () => null),
      localOriginal: async () => null, promoteResources: async () => {}, applySettings: async () => {}, ...overrides,
    };
  }

  it('Kotlin 的表序就是端口 `order` 的前 11 项；`reading_records` 由历史合并单独处理', async () => {
    const anchor = /val order=listOf\(([^)]*)\)/.exec(kt('transfer/ArchiveImporter.kt'))?.[1];
    expect(anchor).toBeDefined();
    const order = [...(anchor as string).matchAll(/"([a-z_]+)"/g)].map((match) => match[1] as string);
    expect(order).toEqual(['categories', 'favorite_categories', 'books', 'chapters', 'favorites', 'comic_progress', 'comic_chapter_read', 'bookmarks', 'highlights', 'god_moments', 'reading_sessions']);
    const source = readFileSync('src/core/transfer/archiveImporter.ts', 'utf8');
    for (const table of order) expect(source).toContain(`'${table}'`);
    expect(order.every((table) => BACKUP_ARCHIVE_TABLES.includes(table))).toBe(true);
  });

  it('导入器自身不拥有回滚边界：必须由 `TransferImportJournal.run` 的事务兜住（Kotlin L44-46）', async () => {
    expect(kt('transfer/ArchiveImporter.kt')).toContain('withContext(NonCancellable) {');
    expect(kt('transfer/ArchiveImporter.kt')).toContain('db.withTransaction {');
    const source = readFileSync('src/core/transfer/archiveImporter.ts', 'utf8');
    expect(source).toContain('This is the mutation inside TransferImportJournal.run, not a standalone');

    const memory = createV12Database(); databases.push(memory); await MIGRATION_12_13.migrate(memory); await memory.execute(SETTINGS_TABLE_SQL);
    // 与 `setup()` / `tests/unit/transferImportJournal.test.ts` 同一种构造：把真 SQLite 包成
    // `SQLiteDatabase`（Session 需要 `open/close`），而不是把 MemorySqlite 硬塞进去。
    const raw: SQLiteDatabase = {
      open: async () => {}, close: async () => {},
      execute: (sql, params) => memory.execute(sql, params as (string | number | null)[]),
      query: (sql, params) => memory.query(sql, params as (string | number | null)[]),
    };
    const db = withExclusiveDatabase(raw); let pending: ImportJournalRecord | null = null;
    const files: ImportJournalFiles = {
      pending: async () => pending, prepare: async (record) => { pending = structuredClone(record); },
      restore: async () => {}, finish: async () => { pending = null; }, discard: async () => { pending = null; },
    };
    const journal = new TransferImportJournal(db, files, { snapshot: () => ({}), restore: () => {} });
    const staged = new TransferStagingRows(db, id); await staged.build(rows());
    await expect(journal.run(id, id, false, (tx) => importPortableArchive(tx, preview, {} as never, options(staged, { applySettings: async () => { throw new Error('settings failed'); } }))))
      .rejects.toThrow('settings failed');
    // 书与章节都没有留下：回滚由外层事务负责，导入器不自己 BEGIN/ROLLBACK。
    expect(await memory.query('SELECT title FROM books')).toEqual([]);
    expect(await memory.query('SELECT title FROM chapters')).toEqual([]);
    // spool 仍在：重试不需要重新解包（Kotlin 的 `finally` 只清 stage 目录）。
    const titles: string[] = []; for await (const envelope of staged.table('books')) titles.push(envelope.row.title as string);
    expect(titles).toEqual(['书']);
    await staged.dispose();
  });

  it('取消信号在写库前就截止（`requireTransfer(!signal?.aborted, "导入已取消")`）', async () => {
    const memory = createV12Database(); databases.push(memory); await MIGRATION_12_13.migrate(memory);
    const staged = new TransferStagingRows(memory, id); await staged.build(rows());
    const controller = new AbortController(); controller.abort();
    await expect(importPortableArchive(memory, preview, {} as never, options(staged, { signal: controller.signal }))).rejects.toThrow('导入已取消');
    expect(await memory.query('SELECT title FROM books')).toEqual([]);
    await staged.dispose();
  });
});
