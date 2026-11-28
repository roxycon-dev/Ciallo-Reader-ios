import { TABLES as V14_TABLES } from './schemaV14';
import type { TableDef } from './schemaV12';

export { BACKUP_TABLES, createIndexSql, createTableSql } from './schemaV12';

/**
 * Android `15.json`（versionCode 267 / 1.6.6 —— 本轮对齐的版本）。
 *
 * v14 → v15 是纯加列（`AppDatabase.kt:273-281` `MIGRATION_14_15`）：
 *   · `chapters.formatting TEXT`（null 允许）—— `FormattedBookText` 的 span 编码
 *   · `chapters.writingMode TEXT`（null 允许）—— 竖排正文的 `vertical-rl` / `vertical-lr`
 *   · `highlights.startOffset INTEGER`（null 允许）—— 让批注在**重复文本**里定位到具体一处
 *   · `highlights.endOffset INTEGER`
 *   · `highlights.markStyle TEXT`（null 允许）—— `highlight` / `underline`
 *
 * 五列都允许 NULL，因此已安装的旧库升级后既有行保持原值（Android 同）。
 */
export const ROOM_SCHEMA_VERSION = 15;
export const ROOM_IDENTITY_HASH = '143e5c33eb7908edd04462545ba70ae7';

/**
 * 五条 `ALTER TABLE` 与 Kotlin `MIGRATION_14_15` 逐字一致。
 *
 * 启动路径（`openDatabase.ts`）需要**按列**判断是否已经加过：老库可能在上一次
 * 启动里只执行到一半（`formatting` 已加、`writingMode` 未加）。因此这里把每条
 * 语句与它的 (表, 列) 绑在一起导出，`MIGRATION_14_15_STATEMENTS` 仍由它派生，
 * 语句文本与顺序不变。
 */
export interface AddedColumnStatement {
  /** 目标表（`chapters` / `highlights`）。 */
  readonly table: 'chapters' | 'highlights';
  /** `PRAGMA table_info` 里出现的列名。 */
  readonly column: string;
  /** Room `15.json` 的列亲和性（五列都可空）。 */
  readonly type: 'TEXT' | 'INTEGER';
  /** Kotlin `db.execSQL("…")` 的原文。 */
  readonly statement: string;
}

export const MIGRATION_14_15_COLUMNS: readonly AddedColumnStatement[] = [
  { table: 'chapters', column: 'formatting', type: 'TEXT', statement: 'ALTER TABLE chapters ADD COLUMN formatting TEXT' },
  { table: 'chapters', column: 'writingMode', type: 'TEXT', statement: 'ALTER TABLE chapters ADD COLUMN writingMode TEXT' },
  { table: 'highlights', column: 'startOffset', type: 'INTEGER', statement: 'ALTER TABLE highlights ADD COLUMN startOffset INTEGER' },
  { table: 'highlights', column: 'endOffset', type: 'INTEGER', statement: 'ALTER TABLE highlights ADD COLUMN endOffset INTEGER' },
  { table: 'highlights', column: 'markStyle', type: 'TEXT', statement: 'ALTER TABLE highlights ADD COLUMN markStyle TEXT' },
];

export const MIGRATION_14_15_STATEMENTS: readonly string[] = MIGRATION_14_15_COLUMNS.map(
  (column) => column.statement,
);

/** table → 该表在 v15 新增的列（顺序 = Room `15.json` 的字段顺序）。 */
const ADDED_COLUMNS: Readonly<Record<string, ReadonlyArray<{ name: string; type: 'TEXT' | 'INTEGER' }>>> = {
  chapters: MIGRATION_14_15_COLUMNS.filter((column) => column.table === 'chapters').map((column) => ({
    name: column.column,
    type: column.type,
  })),
  highlights: MIGRATION_14_15_COLUMNS.filter((column) => column.table === 'highlights').map((column) => ({
    name: column.column,
    type: column.type,
  })),
};

export const TABLES: TableDef[] = V14_TABLES.map((table) => {
  const added = ADDED_COLUMNS[table.name];
  if (added === undefined) return table;
  return {
    ...table,
    columns: [
      ...table.columns,
      // `notNull: false` 与 Room 生成的 `15.json` 一致（五列都可空）
      ...added.map((column) => ({ name: column.name, type: column.type, notNull: false })),
    ],
  };
});
