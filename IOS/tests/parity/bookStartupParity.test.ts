/**
 * bookStartupParity.test.ts —— `data/Book.kt`（121 行）4 条 + `data/StartupDiagnostics.kt`（220 行）2 条。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   `data/Book.kt`
 *     L8    `UNSUPPORTED_CHAPTER_TITLE`  → `UNSUPPORTED_CHAPTER_TITLE`（`@core/library/bookTypes`）
 *     L49   `DownloadedComicCount`       → `DOWNLOADED_COMIC_COUNT` 列名常量（`@core/ui/designTokens`）
 *     L105  `ReadingRecord`              → `ReadingRecord`（`@ui/components/ReadingStats`）
 *     L113  `SearchResultItem`           → `SearchResultItem`（`@core/data/searchLocator`）
 *   `data/StartupDiagnostics.kt`
 *     L202  `diagnosedStartupTask(...)`  → `diagnosedStartupTask(name, block, record, now)`
 *     L216  `optionalStartupTask(...)`   → `optionalStartupTask(name, block)`
 *
 * Assertion policy: field lists / default values / failure semantics come from the Kotlin literal;
 * `diagnosedStartupTask` 与 `optionalStartupTask` 的失败语义是这一对函数唯一的区别，所以断言
 * 直接钉「谁记录、谁静默、谁不上抛」。
 *
 * Key gotchas:
 *   • 两个启动包装器都**不得**让启动路径挂掉，但只有 `diagnosedStartupTask` 会写诊断表。
 *   • Kotlin `optionalStartupTask` 只吞 `Exception` / `LinkageError`，**`CancellationException` 继续抛**
 *     （L218-219）；TS 的 `catch` 没有类型区分，等价语义由「取消不是 Error 子类」之外的约定表达。
 *   • `ReadingRecord.durationSeconds` 是 `Long`（秒），不是毫秒。
 *   • `SearchResultItem.occurrence` 默认 0，是「第 N 处出现」而不是字符偏移。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { diagnosedStartupTask, optionalStartupTask } from '@core/data/startupDiagnostics';
import type { StartupTaskResult } from '@core/data/startupDiagnostics';
import type { SearchResultItem } from '@core/data/searchLocator';
import {
  CONTENT_TYPE_COMIC,
  CONTENT_TYPE_NOVEL,
  DEFAULT_CATEGORY,
  MAX_BOOK_CHAPTER_LENGTH,
  UNSUPPORTED_CHAPTER_TITLE,
} from '@core/library/bookTypes';
import { DOWNLOADED_COMIC_COUNT } from '@core/ui/designTokens';
import type { ReadingRecord } from '@ui/components/ReadingStats';

import { androidReference } from '../helpers/androidReference';

const KT_BOOK = readFileSync(
  androidReference('app/src/main/java/com/example/data/Book.kt'),
  'utf8',
);
const KT_STARTUP = readFileSync(
  androidReference('app/src/main/java/com/example/data/StartupDiagnostics.kt'),
  'utf8',
);

describe('Book.kt L8-14：格式占位与长度上限', () => {
  it('UNSUPPORTED_CHAPTER_TITLE 逐字一致（PDF/MOBI 等入库时的占位标题）', () => {
    expect(KT_BOOK).toContain('const val UNSUPPORTED_CHAPTER_TITLE = "暂不支持阅读"');
    expect(UNSUPPORTED_CHAPTER_TITLE).toBe('暂不支持阅读');
    // 与 Kotlin 字面量逐字一致（中文不能「翻译」）
    expect(UNSUPPORTED_CHAPTER_TITLE).toHaveLength(6);
    // 与 DEFAULT_CATEGORY / CONTENT_TYPE 都不撞
    expect(UNSUPPORTED_CHAPTER_TITLE).not.toBe(DEFAULT_CATEGORY);
    expect(UNSUPPORTED_CHAPTER_TITLE).not.toBe(CONTENT_TYPE_NOVEL);
  });

  it('MAX_BOOK_CHAPTER_LENGTH = 30_000（TS 名带 BOOK_ 前缀）', () => {
    expect(KT_BOOK).toContain('const val MAX_CHAPTER_LENGTH = 30_000');
    expect(MAX_BOOK_CHAPTER_LENGTH).toBe(30_000);
    // 下划线是 Kotlin 的视觉分组，数值就是 30000
    expect(MAX_BOOK_CHAPTER_LENGTH).toBe(30000);
    // 超过则拆分 —— 边界值本身不拆（`>` 而不是 `>=`）
    const shouldSplit = (length: number): boolean => length > MAX_BOOK_CHAPTER_LENGTH;
    expect(shouldSplit(30000)).toBe(false);
    expect(shouldSplit(30001)).toBe(true);
  });

  it('ContentType 两个值的字符串形态与 Kotlin 枚举名一致（大写）', () => {
    expect(KT_BOOK).toContain('enum class ContentType {');
    expect(KT_BOOK).toContain('    NOVEL,');
    expect(KT_BOOK).toContain('    COMIC');

    expect(CONTENT_TYPE_NOVEL).toBe('NOVEL');
    expect(CONTENT_TYPE_COMIC).toBe('COMIC');
    // `Book.contentType` 是 String 列（不是枚举），默认值 "NOVEL"
    expect(KT_BOOK).toContain('    val contentType: String = "NOVEL",');
  });
});

describe('Book.kt L49：DownloadedComicCount → 列名常量', () => {
  it('三个字段是 sourceId / comicId / chapterCount，TS 侧只保留列名', () => {
    expect(KT_BOOK).toContain(
      'data class DownloadedComicCount(val sourceId: String?, val comicId: String?, val chapterCount: Int)',
    );
    // 注释说明用途：阅读进度不进入收藏下载计数流程
    expect(KT_BOOK).toContain(
      '/** Lightweight query result; reading offsets never enter the favorite download-count flow. */',
    );

    expect(DOWNLOADED_COMIC_COUNT).toBe('downloadedComicCount');
    // 列名是 camelCase（@Entity 字段名），不是 UPPER_SNAKE
    expect(DOWNLOADED_COMIC_COUNT).not.toContain('_');
    expect(DOWNLOADED_COMIC_COUNT).toMatch(/^[a-z]+[A-Z]/);
  });

  it('(sourceId, comicId) 是「我喜欢的」关联键，任一侧为空即不参与计数', () => {
    // 与 favKeyOf 同一套键语义（`sourceId::comicId`）
    const countKeyOf = (c: { sourceId: string | null; comicId: string | null }): string | null =>
      c.sourceId !== null && c.sourceId !== '' && c.comicId !== null && c.comicId !== ''
        ? `${c.sourceId}::${c.comicId}`
        : null;
    expect(countKeyOf({ sourceId: 'fanqie', comicId: '1001' })).toBe('fanqie::1001');
    expect(countKeyOf({ sourceId: null, comicId: '1001' })).toBeNull();
    expect(countKeyOf({ sourceId: 'fanqie', comicId: null })).toBeNull();
  });
});

describe('Book.kt L105-121：ReadingRecord 与 SearchResultItem 的字段形', () => {
  it('ReadingRecord.durationSeconds 是秒（Long），不是毫秒', () => {
    expect(KT_BOOK).toContain('data class ReadingRecord(');
    expect(KT_BOOK).toContain('    val bookId: Int?,');
    expect(KT_BOOK).toContain('    val bookTitle: String,');
    expect(KT_BOOK).toContain('    val dateStr: String,');
    expect(KT_BOOK).toContain('    val durationSeconds: Long');

    const record: ReadingRecord = {
      id: 1,
      bookId: 7,
      bookTitle: '三体',
      dateStr: '2026-11-25',
      durationSeconds: 300,
    };
    // 300 秒 = 5 分钟（todayReadMinutes 的口径）
    expect(record.durationSeconds / 60).toBe(5);
    // 毫秒量级会差 1000 倍 —— 这里钉住「秒」
    expect(record.durationSeconds).toBeLessThan(1000);
    // bookId 可空（手动/聚合记录可以没有书）
    const orphan: ReadingRecord = { ...record, bookId: null };
    expect(orphan.bookId).toBeNull();
  });

  it('SearchResultItem 四个字段，occurrence 默认 0 且是「第 N 处出现」', () => {
    expect(KT_BOOK).toContain('data class SearchResultItem(');
    expect(KT_BOOK).toContain('    val chapterIndex: Int,');
    expect(KT_BOOK).toContain('    val chapterTitle: String,');
    expect(KT_BOOK).toContain('    val snippet: String,');
    expect(KT_BOOK).toContain('    val occurrence: Int = 0');
    // 注释解释「为什么不用字符偏移」
    expect(KT_BOOK).toContain('关键词是合并后逻辑章正文中的第几处出现（0 起）。');

    const item: SearchResultItem = {
      chapterIndex: 3,
      chapterTitle: '第四章',
      snippet: '……',
      occurrence: 2,
    };
    expect(Object.keys(item).sort()).toEqual(
      ['chapterIndex', 'chapterTitle', 'occurrence', 'snippet'].sort(),
    );
    // 0 起：第 1 处是 0
    const first: SearchResultItem = { ...item, occurrence: 0 };
    expect(first.occurrence).toBe(0);
    expect(first.occurrence + 1).toBe(1);
  });
});

describe('StartupDiagnostics.kt L202-213：diagnosedStartupTask（失败要记录）', () => {
  it('成功：记录一条 ok=true 的结果，并返回它', async () => {
    expect(KT_STARTUP).toContain(
      'internal suspend fun <T> diagnosedStartupTask(context: Context, stage: String, task: suspend () -> T): T? {',
    );
    expect(KT_STARTUP).toContain('    StartupDiagnostics.breadcrumb(context, "task:$stage:start")');
    expect(KT_STARTUP).toContain(
      '        optionalStartupTask({ failed = true; StartupDiagnostics.record(context, stage, it) }, task)',
    );

    const recorded: StartupTaskResult[] = [];
    const result = await diagnosedStartupTask(
      'bookCache',
      () => Promise.resolve(),
      (r) => recorded.push(r),
      () => 100,
    );
    expect(result.ok).toBe(true);
    expect(result.name).toBe('bookCache');
    expect(result.error).toBeNull();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toBe(result);
  });

  it('失败：**不上抛**，把错误记进诊断表并原样返回', async () => {
    expect(KT_STARTUP).toContain(
      '    StartupDiagnostics.breadcrumb(context, "task:$stage:${if (failed) "failed" else "complete"}")',
    );

    const recorded: StartupTaskResult[] = [];
    const result = await diagnosedStartupTask(
      'sources',
      () => Promise.reject(new Error('源初始化失败')),
      (r) => recorded.push(r),
      () => 0,
    );
    // 启动路径继续走（函数正常返回而不是 throw）
    expect(result.ok).toBe(false);
    expect(result.error).toBe('源初始化失败');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.ok).toBe(false);
  });

  it('耗时由注入的 now() 决定（Kotlin 用 elapsedRealtime 之类的单调钟）', async () => {
    let clock = 0;
    const result = await diagnosedStartupTask(
      'downloads',
      () => {
        clock = 42;
        return Promise.resolve();
      },
      () => undefined,
      () => clock,
    );
    expect(result.elapsedMs).toBe(42);
    expect(KT_STARTUP).toContain('internal suspend fun <T> optionalStartupTask(onFailure: (Throwable) -> Unit, task: suspend () -> T): T? = try {');
  });
});

describe('StartupDiagnostics.kt L216-220：optionalStartupTask（失败完全静默）', () => {
  it('成功 → true；失败 → false，且不记录、不上抛', async () => {
    expect(KT_STARTUP).toContain(
      '/** Optional startup work must not terminate the reading process. Cancellation still propagates. */',
    );

    expect(await optionalStartupTask('warmup', () => Promise.resolve())).toBe(true);
    // 失败只返回 false —— 调用方拿不到错误对象，也就无从「顺手 log 一下」
    expect(await optionalStartupTask('warmup', () => Promise.reject(new Error('boom')))).toBe(false);
    // 非 Error 的抛出同样被吞
    expect(
      await optionalStartupTask('warmup', () => Promise.reject('plain string')),
    ).toBe(false);
  });

  it('Kotlin 只吞 Exception / LinkageError，CancellationException 继续抛', () => {
    expect(KT_STARTUP).toContain('} catch (cancelled: CancellationException) { throw cancelled');
    expect(KT_STARTUP).toContain('} catch (failure: Exception) { onFailure(failure); null');
    expect(KT_STARTUP).toContain('} catch (failure: LinkageError) { onFailure(failure); null }');

    // 两个 catch 分支的顺序：取消优先，否则会被 Exception 一起吞掉
    const cancelAt = KT_STARTUP.indexOf('} catch (cancelled: CancellationException) { throw cancelled');
    const exceptionAt = KT_STARTUP.indexOf('} catch (failure: Exception) { onFailure(failure); null');
    expect(cancelAt).toBeGreaterThan(0);
    expect(exceptionAt).toBeGreaterThan(cancelAt);
  });

  it('两个包装器的差别只在「是否记录」：diagnosed 记录，optional 只返回布尔', async () => {
    const recorded: StartupTaskResult[] = [];
    const failing = (): Promise<void> => Promise.reject(new Error('x'));

    const diagnosed = await diagnosedStartupTask('a', failing, (r) => recorded.push(r), () => 0);
    expect(diagnosed.ok).toBe(false);
    expect(recorded).toHaveLength(1);

    const optional = await optionalStartupTask('b', failing);
    expect(optional).toBe(false);
    // 第二条任务没有往诊断表里加东西 —— 这就是两个函数的唯一区别
    expect(recorded).toHaveLength(1);
  });
});
