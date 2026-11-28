/**
 * 阅读位置恢复对拍 —— 重开一本书时，iOS 是否落回 Kotlin 会落回的同一段落/偏移？
 *
 * Android authority = `tests/reference/android`（commit a9c3baa4，v1.6.9），
 * 每条期望值都先 `androidReference()` 读原文再拿来断言，不抄文档、不写死常量。
 *
 * Kotlin 侧的四个事实（本文件逐条钉死）：
 *
 *  1. 存的两个字段是 `books.currentChapterIndex`（物理章序，`INTEGER`）与
 *     `books.scrollOffset`（`INTEGER`，`AppDatabase.kt:44`）。**同一个字段两种单位**：
 *     翻页档 = 格式化正文里的字符偏移（ReaderScreen.kt:907-919 写 `currentCharOffset`）；
 *     滚动档 = 滚动像素（ReaderScreen.kt:886-901 写 `scrollState.value`）。
 *  2. 恢复只在一处：`LaunchedEffect(book, chapters)`（ReaderScreen.kt:835-855），
 *     门槛是 `book.scrollOffset > 0` 且 `currentChapterIndex == book.currentChapterIndex`；
 *     滚动档 `scrollTo(book.scrollOffset)`、翻页档 `currentCharOffset = book.scrollOffset`。
 *  3. 章号收口发生在 `MainViewModel.kt:699-701`：`logicalIndexOf(...).coerceIn(0, lastIndex)`。
 *  4. 越界偏移的收口不在恢复点，而在使用者：
 *     翻页档 `ReaderPagination.kt:172-179 pageIndexAtOffset` 饱和到最后一页；
 *     滚动档 `scrollState.value` 由 Compose 保证在 `0..maxValue`（`scrollTo`/拖动都
 *     `coerceIn`，ReaderScreen.kt:1142 自己再夹一次说明该域是硬约束）。
 *
 * 由此本文件给出三条必须成立的合同：越界偏移、章节数变少、以及保存→重开的往返。
 */
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository, ProgressSaveCoordinator } from '@core/library/bookRepository';
import type { BookRow } from '@core/library/bookTypes';
import {
  SCROLL_SAVE_DEBOUNCE_MS,
  chapterAt,
  charOffsetForPage,
  clampRestoreChapterIndex,
  clampScrollOffset,
  hasRestorableOffset,
  pageIndexForOffset,
  resolveReaderProgress,
  restorePagedLocation,
} from '@core/reader/readerScreenLogic';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';

import { androidReference } from '../helpers/androidReference';

const READER_KT = 'app/src/main/java/com/example/ui/ReaderScreen.kt';
const PROGRESS_EFFECT_KT = 'app/src/main/java/com/example/ui/ReaderProgressEffect.kt';
const VIEW_MODEL_KT = 'app/src/main/java/com/example/MainViewModel.kt';
const PAGINATION_KT = 'app/src/main/java/com/example/ui/ReaderPagination.kt';
const REPOSITORY_KT = 'app/src/main/java/com/example/data/BookRepository.kt';

function kotlin(relative: string): string {
  return readFileSync(androidReference(relative), 'utf8').replace(/\r/g, '');
}

/** 取 Kotlin 函数体（从签名后的第一个 `{` 起做花括号配平）。 */
function kotlinBody(source: string, header: string): string {
  const at = source.indexOf(header);
  expect(at, `Kotlin 原文里找不到「${header}」—— 权威源已漂移`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  let start = -1;
  for (let i = at + header.length; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      if (depth === 0) start = i + 1;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i);
    }
  }
  throw new Error(`「${header}」的函数体没有闭合`);
}

/** 压平空白，便于逐 token 比较（Kotlin 原文里有大量空行/缩进）。 */
function squash(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}

/** Kotlin 数字字面量：`1_500` → 1500。 */
function kotlinInt(raw: string): number {
  return Number(raw.replace(/_/g, ''));
}

/**
 * `ReaderPagination.kt:172-179 pageIndexAtOffset` 的逐行转写。
 * 它存在的意义是**当 oracle**：下面的用例拿它和 TS 的 `pageIndexForOffset` 对拍，
 * 而上面对函数体的形状断言保证了它就是原文那一段（原文一改就红）。
 */
function kotlinPageIndexAtOffset(pages: ReadonlyArray<string>, offset: number): number {
  let accumulated = 0;
  for (let index = 0; index < pages.length; index += 1) {
    accumulated += pages[index]?.length ?? 0;
    if (accumulated > offset || index === pages.length - 1) return index;
  }
  return 0;
}

const PAGES = ['﻿第一段。', '﻿第二段，稍微长一点。', '﻿第三段。'];

describe('Kotlin 原文锚点（a9c3baa4）', () => {
  it('pageIndexAtOffset 仍是「饱和到最后一页」的那段', () => {
    const body = squash(
      kotlinBody(
        kotlin(PAGINATION_KT),
        'internal fun pageIndexAtOffset(pages: List<String>, offset: Int): Int',
      ),
    );
    expect(body).toBe(
      [
        'var accumulated = 0',
        'for (index in pages.indices) {',
        'accumulated += pages[index].length',
        'if (accumulated > offset || index == pages.lastIndex) return index',
        '}',
        'return 0',
      ].join(' '),
    );
  });

  it('恢复入口仍是 `book.scrollOffset > 0` + 两档分别 scrollTo / currentCharOffset', () => {
    const source = kotlin(READER_KT);
    expect(source).toContain('book.scrollOffset > 0');
    expect(source).toContain('scrollState.scrollTo(book.scrollOffset)');
    expect(source).toContain('currentCharOffset = book.scrollOffset');
    // 恢复只在「当前章号与库里一致」时执行（跨章恢复交给章节装载本身）。
    expect(source).toContain('currentChapterIndex == book.currentChapterIndex');
  });

  it('滚动档的偏移域是 0..maxValue（Kotlin 自己也在夹）', () => {
    const source = kotlin(READER_KT);
    expect(source).toContain('coerceIn(0, scrollState.maxValue)');
    // 「读完」判定同样以 maxValue 为上界。
    expect(source).toContain('offsetToSave >= scrollState.maxValue');
    expect(source).toContain('scrollState.maxValue > 0');
  });

  it('退出兜底是一次无条件的 onDispose 保存', () => {
    const source = kotlin(READER_KT);
    expect(source).toContain('onDispose { saveLatestProgress() }');
    expect(source).toContain('DisposableEffect(Unit)');
  });

  it('写库前只做下限收口（负数 → 0），不做上限收口', () => {
    expect(kotlin(REPOSITORY_KT)).toContain('scrollOffset.coerceAtLeast(0)');
  });
});

describe('① 存下的偏移大于现正文长度：与 Kotlin 夹到同一点', () => {
  const totalChars = PAGES.reduce((sum, page) => sum + page.length, 0);

  it('翻页档：越界偏移落到最后一页（= pageIndexAtOffset 饱和）', () => {
    const lastPage = PAGES.length - 1;
    for (const offset of [totalChars, totalChars + 1, 99_999, 2_147_483_647]) {
      expect(pageIndexForOffset(PAGES, offset), `offset=${String(offset)}`).toBe(lastPage);
      expect(pageIndexForOffset(PAGES, offset), `offset=${String(offset)} 与 Kotlin 不同`).toBe(
        kotlinPageIndexAtOffset(PAGES, offset),
      );
    }
    // 可见位置 = 最后一页页首；不是第 0 页，也不是空白。
    const restored = restorePagedLocation(PAGES, 2_147_483_647);
    expect(restored).toEqual({ pageIndex: lastPage, charOffset: charOffsetForPage(PAGES, lastPage) });
    expect(restored.charOffset).toBe(totalChars - (PAGES[lastPage]?.length ?? 0));
  });

  it('翻页档：正常偏移两端一致（含页首、页尾、末字）', () => {
    for (let offset = 0; offset <= totalChars; offset += 1) {
      expect(pageIndexForOffset(PAGES, offset), `offset=${String(offset)}`).toBe(
        kotlinPageIndexAtOffset(PAGES, offset),
      );
    }
  });

  it('滚动档：越界 px 夹到 maxValue，未测量时保留原值（不把进度写成 0）', () => {
    // 章内滚动上限变小（改字号 / 换章 / 正文被重排）后重开：640 已不可达 → 400。
    expect(clampScrollOffset(640, 400)).toBe(400);
    expect(
      resolveReaderProgress({
        bookFinishedOrReachedEnd: false,
        isScrollMode: true,
        chapterIndex: 0,
        chapterCount: 3,
        currentChapterContentEmpty: false,
        scrollOffset: 640,
        scrollMaxValue: 400,
        charOffset: 0,
      }).offset,
    ).toBe(400);
    // maxValue 未知（布局还没测量）时 Kotlin 用 `maxValue > 0` 守卫 → 不动偏移。
    expect(clampScrollOffset(640, 0)).toBe(640);
    expect(
      resolveReaderProgress({
        bookFinishedOrReachedEnd: false,
        isScrollMode: true,
        chapterIndex: 0,
        chapterCount: 3,
        currentChapterContentEmpty: false,
        scrollOffset: 640,
        scrollMaxValue: 0,
        charOffset: 0,
      }).offset,
    ).toBe(640);
    // 翻页档写成字符偏移，越界时保持原值交给分页饱和（Kotlin :907-919 不做上限收口）。
    expect(
      resolveReaderProgress({
        bookFinishedOrReachedEnd: false,
        isScrollMode: false,
        chapterIndex: 0,
        chapterCount: 3,
        currentChapterContentEmpty: false,
        scrollOffset: 0,
        scrollMaxValue: 400,
        charOffset: 99_999,
      }).offset,
    ).toBe(99_999);
  });

  it('偏移 0 不触发恢复（Kotlin `book.scrollOffset > 0`）', () => {
    expect(hasRestorableOffset(0)).toBe(false);
    expect(hasRestorableOffset(1)).toBe(true);
  });
});

describe('② 章节数变少：章号收口到最后一章', () => {
  it('原文明写 coerceIn(0, logical.chapters.lastIndex)', () => {
    const source = kotlin(VIEW_MODEL_KT);
    expect(source).toContain('.coerceIn(0, logical.chapters.lastIndex)');
    expect(source).toContain('currentChapterIndex.coerceAtLeast(0)');
  });

  it('超出范围的章号落到最后一章，不留在不存在的章上', () => {
    // 库里记着第 6 章（index 5），书只剩 3 章 → 2（Kotlin lastIndex）。
    expect(clampRestoreChapterIndex(5, 3)).toBe(2);
    expect(clampRestoreChapterIndex(2, 3)).toBe(2);
    expect(clampRestoreChapterIndex(0, 3)).toBe(0);
    expect(clampRestoreChapterIndex(-4, 3)).toBe(0);
    // 空表：Kotlin 在 `check(logical.chapters.isNotEmpty())` 前就返回，这里退化成 0。
    expect(clampRestoreChapterIndex(9, 0)).toBe(0);
    expect(clampRestoreChapterIndex(1, 1)).toBe(0);
  });

  it('不夹的真实后果：越界章取不到正文（chapterAt = getOrNull）', () => {
    const chapters = [{ title: 'a' }, { title: 'b' }, { title: 'c' }];
    expect(chapterAt(chapters, 5)).toBeNull();
    expect(chapterAt(chapters, clampRestoreChapterIndex(5, chapters.length))).toEqual({ title: 'c' });
  });
});

describe('③ 保存 → 重开往返：落到同一段落', () => {
  const sampleBook: Omit<BookRow, 'id'> = {
    title: '往返测试',
    author: '测试作者',
    filePath: null,
    coverUri: null,
    category: '默认',
    currentChapterIndex: 0,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: 3,
    contentType: 'novel',
    addedTime: 1_700_000_000_000,
    lastReadTime: 1_700_000_000_000,
    sourceId: null,
    comicId: null,
  };

  it('翻页档：字符偏移存进库再读出来，页索引与页首不变', async () => {
    const db = new InMemorySqliteDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(sampleBook);

    const pageIndex = 1;
    const savedCharOffset = charOffsetForPage(PAGES, pageIndex);
    await repo.saveProgress(bookId, 2, savedCharOffset);

    const row = await repo.getBook(bookId);
    expect(row?.currentChapterIndex).toBe(2);
    expect(row?.scrollOffset).toBe(savedCharOffset);

    // 重开：章号先收口，再把字符偏移换算回页。
    const chapterCount = 3;
    const chapter = clampRestoreChapterIndex(row?.currentChapterIndex ?? 0, chapterCount);
    const restored = restorePagedLocation(PAGES, row?.scrollOffset ?? 0);
    expect(chapter).toBe(2);
    expect(restored).toEqual({ pageIndex, charOffset: savedCharOffset });

    // 不动就退出：写回的仍是同一个偏移（不会漂移到别的段落）。
    const again = resolveReaderProgress({
      bookFinishedOrReachedEnd: false,
      isScrollMode: false,
      chapterIndex: chapter,
      chapterCount,
      currentChapterContentEmpty: false,
      scrollOffset: 0,
      scrollMaxValue: 0,
      charOffset: restored.charOffset,
    });
    expect(again.offset).toBe(savedCharOffset);
  });

  it('滚动档：px 往返在布局不变时是恒等映射', async () => {
    const db = new InMemorySqliteDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(sampleBook);

    await repo.saveProgress(bookId, 1, 640);
    const row = await repo.getBook(bookId);
    expect(row?.scrollOffset).toBe(640);

    const reopen = resolveReaderProgress({
      bookFinishedOrReachedEnd: false,
      isScrollMode: true,
      chapterIndex: 1,
      chapterCount: 3,
      currentChapterContentEmpty: false,
      scrollOffset: row?.scrollOffset ?? 0,
      scrollMaxValue: 640,
      charOffset: 0,
    });
    expect(reopen.offset).toBe(640);
    expect(clampScrollOffset(640, 640)).toBe(640);
  });

  it('负偏移在库层就被夹成 0（Kotlin coerceAtLeast(0)）', async () => {
    const db = new InMemorySqliteDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const bookId = await repo.insertBook(sampleBook);

    await repo.saveProgress(bookId, -3, -9);
    const row = await repo.getBook(bookId);
    expect(row?.currentChapterIndex).toBe(0);
    expect(row?.scrollOffset).toBe(0);
  });
});

describe('④ 防抖与退出兜底的时间常数', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('滚动防抖 1.5s 与 ReaderProgressEffect.kt 的 delay(1_500) 同值', () => {
    const source = kotlin(PROGRESS_EFFECT_KT);
    const match = /delay\(([0-9_]+)\)/.exec(source);
    expect(match, 'ReaderProgressEffect.kt 里找不到延迟调用').not.toBeNull();
    expect(SCROLL_SAVE_DEBOUNCE_MS).toBe(kotlinInt(match?.[1] ?? ''));
  });

  it('ProgressSaveCoordinator 默认 400ms 与 MainViewModel.kt 的 delay(400) 同值', async () => {
    const source = kotlin(VIEW_MODEL_KT);
    const match = /if\(!isFinished\) delay\(([0-9_]+)\)/.exec(source);
    expect(match, 'MainViewModel.kt 里找不到 `if(!isFinished) delay(...)`').not.toBeNull();
    const kotlinDelay = kotlinInt(match?.[1] ?? '');

    const saves: string[] = [];
    const coordinator = new ProgressSaveCoordinator(async (_bookId, chapterIndex) => {
      saves.push(String(chapterIndex));
    });
    coordinator.request(1, 4, 120, false);
    await vi.advanceTimersByTimeAsync(kotlinDelay - 1);
    expect(saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(saves).toEqual(['4']);
  });

  it('isFinished 的保存不等防抖（Kotlin `if(!isFinished)` 才 delay）', () => {
    const saves: number[] = [];
    const coordinator = new ProgressSaveCoordinator(async (_bookId, chapterIndex) => {
      saves.push(chapterIndex);
    });
    coordinator.request(1, 2, 60, true);
    expect(saves).toEqual([2]);
  });
});
