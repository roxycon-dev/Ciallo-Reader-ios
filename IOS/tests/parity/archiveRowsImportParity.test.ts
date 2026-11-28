/**
 * archiveRowsImportParity.test.ts —— 行/资源两层的「表列集合与顺序」和「导入路径改写」。
 *
 * 权威源（`androidReference()` 优先读 `tests/reference/android` 的固定快照，其次活树）：
 *   · `data/BackupArchive.kt:21-23` —— `tables` 的 12 个表名与顺序；
 *   · `transfer/ArchiveRows.kt:13-14` —— `journalTables = tables + [transfer_identities, transfer_receipts]`；
 *   · `transfer/ArchiveRows.kt:25,29` —— 每条语句的 `require(table in journalTables)`；
 *   · `transfer/PortableArchive.kt:107-113` —— 导出时**每一列**字符串都 `replace(root, "@FILES@")`；
 *   · `transfer/ArchiveImporter.kt:57-65` —— 导入时**每一列**字符串都 `replace("@FILES@", files)`，
 *     四个载荷列再走 `portablePath()` 的「必须落在本次解包目录内」判定；
 *   · `app/schemas/com.example.data.AppDatabase/15.json` —— 每张表的列名与列序（Room 生成的权威列集）。
 *
 * 断言的是「读出来的 Kotlin/JSON」与「TS 常量/TS 行为」两侧同时成立，所以任何一边漂移都会红。
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
  BACKUP_ARCHIVE_TABLES,
  JOURNAL_TABLES,
} from '@core/transfer/archiveJournalRows';
import { ArchiveDatabaseRows } from '@core/transfer/archiveDatabaseRows';
import { ArchiveResources } from '@core/transfer/archiveResources';
import { archiveTables, BACKUP_TABLES, type PortableEntry } from '@core/transfer/portableFormat';
import { MIGRATION_12_13 } from '@core/db/roomMigrations';
import { createV12Database, type MemorySqlite } from '../port/data/support/androidSqlite';
import { androidReference } from '../helpers/androidReference';

const kt = (rel: string): string => readFileSync(androidReference(`app/src/main/java/com/example/${rel}`), 'utf8');
const roomSchema = (): { entities: { tableName: string; fields: { columnName: string; affinity: string; notNull: boolean }[] }[] } =>
  JSON.parse(readFileSync(androidReference('app/schemas/com.example.data.AppDatabase/15.json'), 'utf8')).database;

const databases: MemorySqlite[] = [];
afterEach(() => { for (const database of databases.splice(0)) database.close(); });

/* ══════════════════════════════════════════════════════════════════════════════
   ① 表清单：BackupArchive.tables / journalTables
   ══════════════════════════════════════════════════════════════════════════════ */

describe('BackupArchive.kt / ArchiveRows.kt：表清单与顺序', () => {
  const backup = kt('data/BackupArchive.kt');
  const rows = kt('transfer/ArchiveRows.kt');

  it('L21-23 `tables` 的 12 个表名与本仓两份常量逐字同序', () => {
    const block = /internal val tables = listOf\(([\s\S]*?)\)/.exec(backup)?.[1];
    expect(block).toBeDefined();
    const declared = [...(block as string).matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
    expect(declared).toEqual([
      'books', 'chapters', 'bookmarks', 'highlights', 'categories',
      'reading_records', 'reading_sessions', 'favorites', 'comic_progress', 'comic_chapter_read',
      'favorite_categories', 'god_moments',
    ]);
    // 两份常量都必须等于 Kotlin 顺序：schema 里的备份白名单 + 日志层的 tables。
    expect([...BACKUP_TABLES]).toEqual(declared);
    expect([...BACKUP_ARCHIVE_TABLES]).toEqual(declared);
  });

  it('L14 `journalTables = tables + listOf("transfer_identities", "transfer_receipts")`', () => {
    expect(rows).toContain('val tables = BackupArchive.tables');
    expect(rows).toContain('val journalTables = tables + listOf("transfer_identities", "transfer_receipts")');
    expect([...JOURNAL_TABLES]).toEqual([...BACKUP_ARCHIVE_TABLES, 'transfer_identities', 'transfer_receipts']);
    expect(archiveTables.has('transfer_identities') && archiveTables.has('transfer_receipts')).toBe(true);
  });

  it('`download_tasks` / `anilist_titles` 是 Room 表但**不在** portable 域里', () => {
    expect(archiveTables.has('download_tasks')).toBe(true);
    expect(archiveTables.has('anilist_titles')).toBe(true);
    expect(BACKUP_TABLES).not.toContain('download_tasks');
    expect(BACKUP_TABLES).not.toContain('anilist_titles');
    expect(JOURNAL_TABLES).not.toContain('download_tasks');
  });

  it('L25 / L29 每条语句都 `require(table in journalTables)` —— 端口同样拒绝域外表', async () => {
    expect((rows.match(/require\(table in journalTables\)/g) ?? [])).toHaveLength(2);
    const db = createV12Database(); databases.push(db);
    await MIGRATION_12_13.migrate(db);
    const writer = new ArchiveDatabaseRows(db);
    // `download_tasks` 在 archiveTables（v15 schema）里存在，只有这张白名单能挡住它。
    await expect(writer.insert('download_tasks', { id: 'task', status: 'PENDING' })).rejects.toThrow('包含未知数据表');
    await expect(writer.find('anilist_titles', ['mediaId'], [1])).rejects.toThrow('包含未知数据表');
    // 域内表照常工作，`transfer_*` 因在 journalTables 里而被允许（Kotlin 的 `putIdentity` 就这么写）。
    expect(await writer.insert('transfer_identities', { localKey: 'books:1', stableId: `file:${'a'.repeat(64)}` })).toBe(1);
    await expect(writer.insert('books', { id: 1, bogus: 1 })).rejects.toThrow('导入数据库字段无效');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 列集合与列序：Room 15.json ↔ archiveTables
   ══════════════════════════════════════════════════════════════════════════════ */

describe('Room 15.json：portable 域每张表的列名、列序与 NOT NULL', () => {
  const entities = new Map(roomSchema().entities.map((entity) => [entity.tableName, entity.fields]));

  it('journalTables 的 14 张表逐列同序', () => {
    for (const table of JOURNAL_TABLES) {
      const fields = entities.get(table);
      expect(fields, `15.json 缺少 ${table}`).toBeDefined();
      const definition = archiveTables.get(table);
      expect(definition, `archiveTables 缺少 ${table}`).toBeDefined();
      expect(definition!.columns.map((column) => column.name)).toEqual(fields!.map((field) => field.columnName));
      expect(definition!.columns.map((column) => column.type)).toEqual(fields!.map((field) => field.affinity));
      expect(definition!.columns.map((column) => Boolean(column.notNull))).toEqual(fields!.map((field) => field.notNull));
    }
  });

  it('v14→v15 追加的 5 列在**列尾**（MIGRATION_14_15 只能 ADD COLUMN 到末尾）', () => {
    const chapters = archiveTables.get('chapters')!.columns.map((column) => column.name);
    const highlights = archiveTables.get('highlights')!.columns.map((column) => column.name);
    expect(chapters.slice(-2)).toEqual(['formatting', 'writingMode']);
    expect(highlights.slice(-3)).toEqual(['startOffset', 'endOffset', 'markStyle']);
    expect(chapters.slice(0, 7)).toEqual(['id', 'bookId', 'chapterOrder', 'title', 'content', 'startCharIndex', 'endCharIndex']);
    expect(highlights.slice(0, 7)).toEqual(['id', 'bookId', 'chapterIndex', 'selectedText', 'note', 'colorHex', 'createdTime']);
  });

  it('主键表（favorites / comic_progress / comic_chapter_read / favorite_categories）无自增 id 列', () => {
    for (const table of ['favorites', 'comic_progress', 'comic_chapter_read', 'favorite_categories']) {
      expect(archiveTables.get(table)!.columns.some((column) => column.name === 'id')).toBe(false);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 导入路径改写：PortableArchive.kt 的导出占位 ↔ ArchiveImporter.kt 的导入还原
   ══════════════════════════════════════════════════════════════════════════════ */

describe('资源路径改写在**每一列**上（不只四个载荷列）', () => {
  const archive = kt('transfer/PortableArchive.kt');
  const importer = kt('transfer/ArchiveImporter.kt');
  const ROOT = 'restored_transfer_test/files';
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  const entries = [
    'imports/book/封面.png', 'imports/book/page.jpg', 'fonts/中文.ttf',
  ].map((path) => ({ path: `files/${path}`, size: 1, sha256: sha(path) }) as PortableEntry);
  const resources = (root = ROOT) => new ArchiveResources(new Map(entries.map((entry) => [entry.path, entry])), root);

  it('Kotlin 两侧都是「所有字符串列」：导出 replace(root,"@FILES@")、导入 replace("@FILES@",files)', () => {
    expect(archive).toContain('val converted = if(key in setOf("filePath", "coverUri", "localThumbPath", "coverPath") && includeResources) resource(value)');
    expect(archive).toContain('row.put(key, converted.replace(root, "@FILES@"))');
    expect(importer).toContain('var value=text.replace("@FILES@",files)');
    expect(importer).toContain('if(key in setOf("filePath","coverUri","localThumbPath","coverPath") && !portablePath(value))value=""');
  });

  it('非载荷列的 `@FILES@` 也改写到提升后的根（favorites.coverUrl / god_moments.coverSource）', () => {
    expect(resources().row({ sourceId: 'source', comicId: 'c1', coverUrl: '@FILES@/imports/book/封面.png', title: '收藏' }))
      .toEqual({ sourceId: 'source', comicId: 'c1', coverUrl: `${ROOT}/imports/book/封面.png`, title: '收藏' });
    expect(resources().row({ coverPath: '@FILES@/imports/book/page.jpg', coverSource: '@FILES@/imports/book/page.jpg' }))
      .toEqual({ coverPath: `${ROOT}/imports/book/page.jpg`, coverSource: `${ROOT}/imports/book/page.jpg` });
    // `file://` 前缀同样剥掉：导出时占位符是拼在 `file://` 之后的（`PortableArchive.kt:104`）。
    expect(resources().row({ coverUrl: 'file://@FILES@/imports/book/page.jpg' }).coverUrl).toBe(`${ROOT}/imports/book/page.jpg`);
    // Kotlin 只改 `@FILES@` 与四个载荷列；没有占位符的绝对路径原样保留（在接收端本就是死路径）。
    expect(resources().row({ coverUrl: '/data/data/com.example.reader/files/imports/book/page.jpg' }).coverUrl)
      .toBe('/data/data/com.example.reader/files/imports/book/page.jpg');
  });

  it('包内没有的成员 —— 无论整值还是嵌在文本里 —— 都不会指到接收端的真实文件', () => {
    expect(resources().row({ coverUrl: '@FILES@/imports/book/gone.png' }).coverUrl).toBe('');
    expect(resources().row({ coverSource: '@FILES@/../private.key' }).coverSource).toBe('');
    expect(resources().row({ coverSource: 'cache/source_configs/private.json' }).coverSource).toBe('cache/source_configs/private.json');
    expect(resources().row({ note: 'see @FILES@/imports/book/page.jpg here' }).note).toBe(`see ${ROOT}/imports/book/page.jpg here`);
    expect(resources().row({ note: 'see @FILES@/imports/book/gone.jpg here' }).note).toBe('see  here');
    // 远程 URL 原样保留（Kotlin `portablePath` 的第一条分支）。
    expect(resources().row({ coverUrl: 'https://example.org/cover.png' }).coverUrl).toBe('https://example.org/cover.png');
  });

  it('四个载荷列仍按 Kotlin 的 `portablePath()` 判定：filePath 不收远程，其余/目录收', () => {
    const files = resources();
    expect(files.row({ filePath: 'https://example.org/book.epub' }).filePath).toBe('');
    expect(files.row({ filePath: '@FILES@/imports/book/封面.png' }).filePath).toBe(`${ROOT}/imports/book/封面.png`);
    expect(files.row({ filePath: '@FILES@/imports/missing.epub' }).filePath).toBe('');
    expect(files.row({ localThumbPath: '@FILES@/imports/book' }).localThumbPath).toBe(`${ROOT}/imports/book`);
    // 章节正文走 `content` 分支：`[IMG:…]` 只保留包内成员，其余整段删除。
    expect(files.body('图[IMG:@FILES@/imports/book/page.jpg]缺[IMG:@FILES@/imports/book/gone.jpg]', 'NOVEL'))
      .toBe(`图[IMG:${ROOT}/imports/book/page.jpg]缺`);
  });
});
