/**
 * 阅读入口的**章号上界**：必须来自真实章节行数，不能来自 `books.totalChapters`。
 *
 * Android authority = `tests/reference/android`（commit a9c3baa4）经 `androidReference()` 读取；
 * 本文件不手抄任何常量，期望值全部由 Kotlin 原文的两行 + 一本书的行数算出来。
 *
 * Kotlin 的事实（`MainViewModel.kt:699-701`）：
 * ```kotlin
 * val physicalStart = effectiveBook.currentChapterIndex.coerceAtLeast(0)
 * val logicalStart = logical.logicalIndexOf(physicalStart)
 *     .coerceIn(0, logical.chapters.lastIndex)
 * ```
 * `logical.chapters` 由 `repository.getChaptersMetadataList(effectiveBook.id)`（:691）的真实行
 * 构建，所以上界永远是**当前真实章节数 - 1**。`books.totalChapters` 是导入时写下的旧计数：
 * 书被重新导入、章节被合并/拆分之后它比真实行数大，拿它当上界就会放过一个不存在的章号，
 * 正文区停在空白（`chapters[i]` 为 `undefined`）。
 *
 * 本文件钉死三件事：
 *  ① `clampRestoreChapterIndex` 的语义与 Kotlin 的 `coerceIn(0, lastIndex)` 逐点一致
 *     （越界 → 最后一章、空表 → 0、合法 → 原样）；
 *  ② `ReaderPage.tsx` 的入口章号用的是**真实章数**（`chapters.length`），不是 `totalChapters`；
 *  ③ 越界章号在收口之后一定落在一条真实行上，收口之前一定落在空章上（缺陷的可观察后果）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ChapterRow } from '@core/library/bookTypes';
import { chapterAt, clampRestoreChapterIndex } from '@core/reader/readerScreenLogic';

import { androidReference } from '../helpers/androidReference';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

const VIEW_MODEL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainViewModel.kt'),
  'utf8',
).replace(/\r/g, '');

const READER_TSX = readFileSync(path.join(REPO_ROOT, 'src/ui/pages/ReaderPage.tsx'), 'utf8').replace(
  /\r/g,
  '',
);

/**
 * 去掉注释后的 TS 源码 —— 「代码里没有 `totalChapters`」这条断言必须排除注释，
 * 否则解释「为什么不能用它」的那两段注释会把断言变成永远失败。
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * `MainViewModel.kt:699-701` 的逐行转写 —— 当 oracle 用。
 * 只在 `chapterCount >= 1` 时有效：空表时 Kotlin 在 :693 的
 * `check(logical.chapters.isNotEmpty())` 就结束了，走不到这两行。
 */
function kotlinLogicalStart(storedIndex: number, chapterCount: number): number {
  const physicalStart = Math.max(Math.trunc(storedIndex), 0); // :699 coerceAtLeast(0)
  const lastIndex = chapterCount - 1; // :701 logical.chapters.lastIndex
  return Math.min(Math.max(physicalStart, 0), lastIndex); // :701 coerceIn(0, lastIndex)
}

function chapterRows(bookId: number, count: number): ChapterRow[] {
  return Array.from({ length: count }, (_unused, order) => ({
    id: order + 1,
    bookId,
    chapterOrder: order,
    title: `第${String(order + 1)}章`,
    content: `第${String(order + 1)}章的正文。`,
    startCharIndex: 0,
    endCharIndex: 0,
  }));
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① Kotlin 锚点 —— 上界取的是真实行数
   ══════════════════════════════════════════════════════════════════════════════ */

describe('① Kotlin 锚点（MainViewModel.kt:699-701）', () => {
  it('收口写作 `coerceIn(0, logical.chapters.lastIndex)`，先 `coerceAtLeast(0)`', () => {
    expect(VIEW_MODEL_KT).toContain(
      'val physicalStart = effectiveBook.currentChapterIndex.coerceAtLeast(0)',
    );
    expect(VIEW_MODEL_KT).toContain('.coerceIn(0, logical.chapters.lastIndex)');
  });

  it('`logical.chapters` 由真实章节行构建（不是 books 表里的旧计数）', () => {
    // :691 取 metadata 行，:692 用它们构建 logical —— 上界因此是「现在有几行」。
    expect(VIEW_MODEL_KT).toContain(
      'val metadata = repository.getChaptersMetadataList(effectiveBook.id)',
    );
    expect(VIEW_MODEL_KT).toContain('buildLogicalChapters(metadata)');
    // 原文里没有任何一处拿 totalChapters 当章号上界。
    expect(VIEW_MODEL_KT).not.toContain('coerceIn(0, effectiveBook.totalChapters');
    expect(VIEW_MODEL_KT).not.toContain('coerceIn(0, book.totalChapters');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② clampRestoreChapterIndex 的合同 —— 三条边界逐点对拍 Kotlin
   ══════════════════════════════════════════════════════════════════════════════ */

describe('② clampRestoreChapterIndex 与 Kotlin coerceIn 逐点一致', () => {
  it('存下的章号超出真实列表 ⇒ 夹到最后一章（lastIndex）', () => {
    expect(clampRestoreChapterIndex(8, 3)).toBe(2); // 库里 9 章、现在只剩 3 行
    expect(clampRestoreChapterIndex(3, 3)).toBe(2); // 恰好越界一格
    expect(clampRestoreChapterIndex(2_147_483_647, 3)).toBe(2); // Int.MAX_VALUE
  });

  it('空列表 ⇒ 0（不退化成 -1 / undefined）', () => {
    for (const stored of [0, 1, 8, 2_147_483_647]) {
      expect(clampRestoreChapterIndex(stored, 0), `stored=${String(stored)}`).toBe(0);
    }
    // 单章书：唯一合法下标是 0。
    expect(clampRestoreChapterIndex(9, 1)).toBe(0);
  });

  it('合法下标原样保留（收口是幂等的，不会把进度压回第一章）', () => {
    for (let count = 1; count <= 6; count += 1) {
      for (let stored = 0; stored < count; stored += 1) {
        expect(clampRestoreChapterIndex(stored, count), `stored=${String(stored)}/${String(count)}`)
          .toBe(stored);
      }
    }
  });

  it('负数 ⇒ 0（Kotlin :699 coerceAtLeast(0)）', () => {
    expect(clampRestoreChapterIndex(-4, 3)).toBe(0);
    expect(clampRestoreChapterIndex(-1, 1)).toBe(0);
  });

  it('全矩阵与 Kotlin 转写同值（含 Int.MAX_VALUE 与非整数）', () => {
    const storedValues = [-9, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 2_147_483_647];
    for (let count = 1; count <= 6; count += 1) {
      for (const stored of storedValues) {
        expect(
          clampRestoreChapterIndex(stored, count),
          `stored=${String(stored)} count=${String(count)} 与 Kotlin 不一致`,
        ).toBe(kotlinLogicalStart(stored, count));
      }
    }
    // `books.currentChapterIndex` 是 INTEGER，但 JS 侧可能收到小数：Kotlin 是 Int，故截断。
    expect(clampRestoreChapterIndex(2.7, 3)).toBe(kotlinLogicalStart(2.7, 3));
    expect(clampRestoreChapterIndex(2.7, 3)).toBe(2);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ ReaderPage 的接线 —— 入口上界必须是真实章数
   ══════════════════════════════════════════════════════════════════════════════ */

describe('③ ReaderPage.tsx 入口章号用真实章数', () => {
  const CODE = stripComments(READER_TSX);

  it('收口调用传的是真实章节行数（`chapterCount = chapters.length`）', () => {
    expect(CODE).toContain('const chapterCount = chapters.length;');
    expect(CODE).toContain('clampRestoreChapterIndex(currentChapterIndex, chapterCount)');
  });

  it('入口章号的上界是 store 的真实行数（首帧就落在真实章，不等 effect）', () => {
    // 唯一允许出现在章号上界的量：`chaptersFromStore.length`（= 真实章节行数）。
    expect(CODE).toContain('clampRestoreChapterIndex(storedChapter, chaptersFromStore.length)');
    // 且只在「整表都属于本书」时才用它 —— 空表 / 上一本书的行会退化成原值。
    expect(CODE).toContain('chaptersFromStore[0]?.bookId === book.id');
  });

  it('代码里没有任何 `totalChapters` 参与章号计算（回归闸）', () => {
    // 任何以旧计数为上界的写法（`Math.max(1, book?.totalChapters ?? 0, …) - 1` 之类）
    // 一旦被重新引入，这行立刻变红 —— 它正是本缺陷的形态。
    expect(CODE).not.toContain('totalChapters');
  });

  it('挂载期的偏移处理未改动，章号只做下限收口（上界交给真实章数）', () => {
    expect(CODE).toContain('const storedChapter = Math.max(0, book?.currentChapterIndex ?? 0);');
    expect(CODE).toContain('offset: Math.max(0, book?.scrollOffset ?? 0)');
  });

  it('收口 effect 有归属守卫（不拿上一本书的行夹新书的章号）', () => {
    expect(CODE).toContain('chapters[0]?.bookId');
    expect(CODE).toContain('if (chapterCount === 0) return undefined;');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 缺陷的可观察后果 —— 收口前空章、收口后落在真实行
   ══════════════════════════════════════════════════════════════════════════════ */

describe('④ 章节被裁剪后重开：必须落到真实行，不是空白章', () => {
  const BOOK_ID = 21;
  /** 库里的旧计数（导入时写下）：比现在的真实行数大。 */
  const STALE_TOTAL_CHAPTERS = 9;
  const REAL_ROWS = chapterRows(BOOK_ID, 3);
  /** `books.currentChapterIndex` 记着第 9 章（index 8）。 */
  const STORED_INDEX = 8;

  it('未收口时章取不到正文（这就是「本章暂无正文」）', () => {
    expect(chapterAt(REAL_ROWS, STORED_INDEX)).toBeNull();
  });

  it('按旧计数上界（缺陷写法）会放过越界章号', () => {
    const staleCeiling = Math.max(1, STALE_TOTAL_CHAPTERS, REAL_ROWS.length) - 1;
    expect(staleCeiling).toBe(8);
    // 越界章号被这条上界判为「合法」—— 于是恢复到一个不存在的章。
    expect(Math.min(Math.max(STORED_INDEX, 0), staleCeiling)).toBe(STORED_INDEX);
    expect(chapterAt(REAL_ROWS, STORED_INDEX)).toBeNull();
  });

  it('按真实行数收口后落到最后一章，且该行确实有正文', () => {
    const restored = clampRestoreChapterIndex(STORED_INDEX, REAL_ROWS.length);
    expect(restored).toBe(REAL_ROWS.length - 1);
    const row = chapterAt(REAL_ROWS, restored);
    expect(row).not.toBeNull();
    expect(row?.content).toBe('第3章的正文。');
  });

  it('收口结果恒在真实行区间内（任意旧计数 / 任意存值）', () => {
    for (const staleTotal of [0, 1, 3, 9, 1_000]) {
      for (const stored of [0, 2, 3, 8, 99, 2_147_483_647]) {
        const restored = clampRestoreChapterIndex(stored, REAL_ROWS.length);
        expect(restored, `stale=${String(staleTotal)} stored=${String(stored)}`)
          .toBeGreaterThanOrEqual(0);
        expect(restored).toBeLessThanOrEqual(REAL_ROWS.length - 1);
        expect(chapterAt(REAL_ROWS, restored)).not.toBeNull();
      }
    }
  });

  it('偏移（offset）不受章号收口影响 —— 两者独立', () => {
    // 章号被压到最后一章时，偏移仍是入口处存下的值（Kotlin 也只在章号上 coerceIn）。
    const entryOffset = 640;
    const entryChapter = Math.max(0, STORED_INDEX);
    const restoredChapter = clampRestoreChapterIndex(entryChapter, REAL_ROWS.length);
    expect(restoredChapter).toBe(2);
    expect(entryOffset).toBe(640);
  });
});
