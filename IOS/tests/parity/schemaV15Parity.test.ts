/**
 * schemaV15Parity.test.ts —— `chapters` / `highlights` 的五列新增（1.6.6）。
 *
 * 权威是两处：
 *   · `AppDatabase.kt:273-281` `MIGRATION_14_15` 的五条 `ALTER TABLE`（逐字）；
 *   · `app/schemas/…/15.json`（Room 生成的列顺序 / 可空性 / identityHash）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  MIGRATION_14_15_STATEMENTS,
  ROOM_IDENTITY_HASH as V15_IDENTITY_HASH,
  ROOM_SCHEMA_VERSION as V15_VERSION,
  TABLES as V15_TABLES,
} from '@core/db/schemaV15';
import { MIGRATION_14_15, ANDROID_MIGRATION_CHAIN } from '@core/db/roomMigrations';

interface SchemaJson {
  readonly database: {
    readonly version: number;
    readonly identityHash: string;
    readonly entities: ReadonlyArray<{
      readonly tableName: string;
      readonly fields: ReadonlyArray<{ readonly columnName: string; readonly affinity: string; readonly notNull: boolean }>;
    }>;
  };
}

function schema15(): SchemaJson {
  return JSON.parse(
    readFileSync(
      androidReference('app/schemas/com.example.data.AppDatabase/15.json'),
      'utf8',
    ),
  ) as SchemaJson;
}

describe('Android 1.6.6 / Room 15', () => {
  const JSON = schema15();

  it('版本号与 identityHash 与 15.json 一致', () => {
    expect(JSON.database.version).toBe(15);
    expect(V15_VERSION).toBe(JSON.database.version);
    expect(V15_IDENTITY_HASH).toBe(JSON.database.identityHash);
  });

  it('chapters / highlights 的列顺序与 15.json 逐一相同', () => {
    for (const name of ['chapters', 'highlights']) {
      const entity = JSON.database.entities.find((item) => item.tableName === name);
      expect(entity, `15.json 应有 ${name}`).toBeDefined();
      const table = V15_TABLES.find((item) => item.name === name);
      expect(table, `TABLES 应有 ${name}`).toBeDefined();
      expect(table?.columns.map((column) => column.name)).toEqual(
        entity?.fields.map((field) => field.columnName),
      );
      expect(table?.columns.map((column) => column.type)).toEqual(
        entity?.fields.map((field) => field.affinity),
      );
      expect(table?.columns.map((column) => column.notNull === true)).toEqual(
        entity?.fields.map((field) => field.notNull),
      );
    }
  });

  it('MIGRATION_14_15 的五条语句与 Kotlin 原文逐字一致', () => {
    const KT = readFileSync(
      androidReference('app/src/main/java/com/example/data/AppDatabase.kt'),
      'utf8',
    ).replace(/\r/g, '');
    for (const statement of MIGRATION_14_15_STATEMENTS) {
      expect(KT, `Kotlin 原文应包含 ${statement}`).toContain(`db.execSQL("${statement}")`);
    }
    expect(MIGRATION_14_15_STATEMENTS).toHaveLength(5);
  });

  it('MIGRATION_14_15 的 migrate 按序执行那五条', async () => {
    const executed: string[] = [];
    await MIGRATION_14_15.migrate({
      execute: (statement: string) => {
        executed.push(statement);
        return Promise.resolve(undefined);
      },
      query: () => Promise.resolve([]),
    });
    expect(executed).toEqual([...MIGRATION_14_15_STATEMENTS]);
    expect(MIGRATION_14_15.fromVersion).toBe(14);
    expect(MIGRATION_14_15.toVersion).toBe(15);
  });

  it('迁移链的末项是 14->15（`.addMigrations(...)` 的顺序与 Kotlin 一致）', () => {
    const KT = readFileSync(
      androidReference('app/src/main/java/com/example/data/AppDatabase.kt'),
      'utf8',
    ).replace(/\r/g, '');
    expect(KT).toContain(
      'MIGRATION_11_12, MIGRATION_12_13, MIGRATION_13_14, MIGRATION_14_15',
    );
    const last = ANDROID_MIGRATION_CHAIN[ANDROID_MIGRATION_CHAIN.length - 1];
    expect(last?.name).toBe('MIGRATION_14_15');
    expect(last?.toVersion).toBe(15);
  });

  it('五列都允许 NULL（已安装库升级后既有行不被改写）', () => {
    for (const name of ['chapters', 'highlights']) {
      const table = V15_TABLES.find((item) => item.name === name);
      const added = (table?.columns ?? []).filter((column) =>
        ['formatting', 'writingMode', 'startOffset', 'endOffset', 'markStyle'].includes(column.name),
      );
      expect(added.length).toBeGreaterThan(0);
      for (const column of added) {
        expect(column.notNull, `${name}.${column.name} 必须可空`).not.toBe(true);
      }
    }
  });

  it('identityHash 是 32 位小写十六进制（Room 的 schema 指纹形状）', () => {
    expect(V15_IDENTITY_HASH).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.database.identityHash).toBe(V15_IDENTITY_HASH);
  });
});
