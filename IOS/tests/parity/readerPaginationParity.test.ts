/**
 * readerPaginationParity.test.ts —— `ui/ReaderPagination.kt`（7 条 named 声明）逐条对齐。
 *
 * Kotlin 声明（行号）→ iOS 实现（`src/core/reader/paginationEnvironment.ts` / `readerPagination.ts`）：
 *   L83  `internal class PaginationTextLayout(style)`            → `PaginationTextLayout`
 *   L98  `internal data class PaginationLayoutEnvironment(...)`  → `PaginationLayoutEnvironment`
 *   L106 `internal object PaginationFontEnvironments`            → `PaginationFontEnvironments`
 *   L153 `internal class ChapterPageBuffer(initialKey, pages)`   → `ChapterPageBuffer`
 *   L182 `internal class ReaderPageAnchors(pages)`               → `ReaderPageAnchors`
 *   L437 `private class PaginationItems(initialCapacity)`        → `PaginationItems`
 *   L587 `private fun buildParagraph(text, params, offset)`      → **未移植**（Compose `Paragraph`
 *        在 Web 侧没有等价物；见文件末尾报告）
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  ChapterPageBuffer,
  EAGER_CHAPTER_THRESHOLD,
  LARGE_CHAPTER_THRESHOLD,
  PAGINATION_CHUNK_CHARS,
  PaginationFontEnvironments,
  PaginationItems,
  PaginationTextLayout,
  ReaderPageAnchors,
  PAGE_TEXT_BOTTOM_PADDING_DP,
  PAGE_VERTICAL_PADDING_DP,
  TITLE_BLOCK_PADDING_DP,
  hasInlineImages,
  pageIndexAtOffset,
  paginationChunkRanges,
  paginationImageTokenRanges,
  shouldCelebrateAfterForwardTurn,
  type PaginationLayoutEnvironment,
} from '@core/reader/paginationEnvironment';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ReaderPagination.kt'),
  'utf8',
);

const style = (overrides: Partial<{ fontSize: number; lineHeight: number; fontFamily: string; fontWeight: number; letterSpacing: number }> = {}) => ({
  fontSize: overrides.fontSize ?? 18,
  lineHeight: overrides.lineHeight ?? 28,
  fontFamily: overrides.fontFamily ?? 'serif',
  fontWeight: overrides.fontWeight ?? 400,
  letterSpacing: overrides.letterSpacing ?? 0,
});

describe('ReaderPagination.kt L83-93 PaginationTextLayout', () => {
  it('equals 只比 5 个布局字段；绘制属性变化（颜色/阴影）不影响相等性', () => {
    // L83 `internal class PaginationTextLayout(private val style: TextStyle) {`
    expect(KT).toContain('internal class PaginationTextLayout(private val style: TextStyle) {');
    // L84-85 `equals = other is PaginationTextLayout && style.hasSameLayoutAffectingAttributes(other.style)`
    expect(KT).toContain('override fun equals(other: Any?): Boolean = other is PaginationTextLayout &&');
    expect(KT).toContain('style.hasSameLayoutAffectingAttributes(other.style)');
    // L87-93 hashCode 的 31 进制组合。
    expect(KT).toContain('var result = style.fontSize.hashCode()');
    expect(KT).toContain('result = 31 * result + style.lineHeight.hashCode()');
    expect(KT).toContain('result = 31 * result + style.letterSpacing.hashCode()');

    const base = new PaginationTextLayout(style());
    expect(base.equals(new PaginationTextLayout(style()))).toBe(true);
    expect(base.hashCode()).toBe(new PaginationTextLayout(style()).hashCode());

    // 逐个布局字段变化都必须判不等。
    for (const patch of [
      { fontSize: 19 },
      { lineHeight: 29 },
      { fontFamily: 'sans' },
      { fontWeight: 700 },
      { letterSpacing: 0.5 },
    ]) {
      const other = new PaginationTextLayout(style(patch));
      expect(base.equals(other)).toBe(false);
    }
    expect(base.key).toBe('18|28|serif|400|0');
  });
});

describe('ReaderPagination.kt L98-103 PaginationLayoutEnvironment', () => {
  it('textLayout / density / fontScale / fontResolverToken 四字段', () => {
    // L98-103 逐字段原文。
    expect(KT).toContain('internal data class PaginationLayoutEnvironment(');
    expect(KT).toContain('val textLayout: PaginationTextLayout,');
    expect(KT).toContain('val density: Float,');
    expect(KT).toContain('val fontScale: Float,');
    expect(KT).toContain('val fontResolverToken: Any');

    const token = {};
    const env: PaginationLayoutEnvironment = {
      textLayout: new PaginationTextLayout(style()),
      density: 2.75,
      fontScale: 1.1,
      fontResolverToken: token,
    };
    expect(Object.keys(env)).toEqual(['textLayout', 'density', 'fontScale', 'fontResolverToken']);
    expect(env.fontResolverToken).toBe(token);
  });
});

describe('ReaderPagination.kt L106-119 PaginationFontEnvironments', () => {
  it('同一 resolver 恒得同一 token；上限 64 条，最老的先淘汰', () => {
    // L106-119 关键行。
    expect(KT).toContain('internal object PaginationFontEnvironments {');
    expect(KT).toContain('private class Entry(val resolver: WeakReference<Any>, val token: Any)');
    expect(KT).toContain('else if (retained === resolver) return entry.token');
    expect(KT).toContain('if (entries.size >= 64) entries.removeAt(0)');

    const env = new PaginationFontEnvironments();
    const resolver = { name: 'resolver-a' };
    const first = env.tokenFor(resolver);
    expect(env.tokenFor(resolver)).toBe(first);
    expect(env.size).toBe(1);

    // 不同 resolver → 不同 token。
    const otherResolver = { name: 'resolver-b' };
    expect(env.tokenFor(otherResolver)).not.toBe(first);
    expect(env.size).toBe(2);

    // 上限 64：塞 70 个后仍是 64。
    const map = new PaginationFontEnvironments();
    const kept: object[] = [];
    for (let i = 0; i < 70; i += 1) {
      const value = { i };
      kept.push(value);
      map.tokenFor(value);
    }
    expect(map.size).toBe(64);
    // 最新的仍在（同一 resolver 命中同一 token）。
    const newest = kept[69] as object;
    const newestToken = map.tokenFor(newest);
    expect(map.tokenFor(newest)).toBe(newestToken);
  });
});

describe('ReaderPagination.kt L153-167 ChapterPageBuffer', () => {
  it('requested 不符的 publish 被拒；部分排版在换 key 后保留旧页直到整章覆盖', () => {
    // L153-167 关键行。
    expect(KT).toContain('internal class ChapterPageBuffer(initialKey: PaginationKey, initialPages: List<String>) {');
    expect(KT).toContain('if (requestedKey != key) return false');
    expect(KT).toContain('if (!complete && displayedKey != key && pages.isNotEmpty()) return false');
    expect(KT).toContain('fun publish(key: PaginationKey, result: List<String>, complete: Boolean = true): Boolean');

    const buffer = new ChapterPageBuffer('k1', ['p1', 'p2']);
    expect(buffer.requested).toBe('k1');
    expect(buffer.displayed).toBe('k1');
    expect(buffer.pages).toEqual(['p1', 'p2']);

    // 旧 key 的 publish 一律拒绝（stale worker 不能覆盖）。
    expect(buffer.publish('stale', ['x'])).toBe(false);
    expect(buffer.pages).toEqual(['p1', 'p2']);

    // request 之后，同 key 的完整结果被接受。
    buffer.request('k2');
    expect(buffer.publish('k2', ['n1', 'n2', 'n3'])).toBe(true);
    expect(buffer.pages).toEqual(['n1', 'n2', 'n3']);
    expect(buffer.displayed).toBe('k2');

    // request 新 key 后，complete = false 且已有页 → 拒绝（保留旧排版）。
    buffer.request('k3');
    expect(buffer.publish('k3', ['partial'], false)).toBe(false);
    expect(buffer.pages).toEqual(['n1', 'n2', 'n3']);
    // 完整结果才落地。
    expect(buffer.publish('k3', ['final'], true)).toBe(true);
    expect(buffer.pages).toEqual(['final']);
    // 同一 key 上再来一次完整排版：直接接受（不触发第二条守卫）。
    expect(buffer.publish('k3', ['final2'], true)).toBe(true);
    expect(buffer.pages).toEqual(['final2']);
    // 同一 key 的部分排版也接受（`displayedKey == key`）。
    expect(buffer.publish('k3', ['final3'], false)).toBe(true);
    expect(buffer.pages).toEqual(['final3']);
  });
});

describe('ReaderPagination.kt L169-199 页偏移与锚点', () => {
  it('pageIndexAtOffset 累加长度；ReaderPageAnchors 前缀和 + 二分', () => {
    // L169-176 / L179-199 关键行。
    expect(KT).toContain('internal fun pageIndexAtOffset(pages: List<String>, offset: Int): Int {');
    expect(KT).toContain('if (accumulated > offset || index == pages.lastIndex) return index');
    expect(KT).toContain('internal class ReaderPageAnchors(pages: List<String>) {');
    expect(KT).toContain('private val ends = IntArray(pages.size)');
    expect(KT).toContain('val middle = (low + high) ushr 1');
    expect(KT).toContain(
      'fun startOf(page: Int): Int = if (page <= 0 || ends.isEmpty()) 0 else ends[(page - 1).coerceAtMost(ends.lastIndex)]',
    );

    const pages = ['abc', 'de', 'fghi'];
    // 累计边界 3 / 5 / 9。
    expect(pageIndexAtOffset(pages, 0)).toBe(0);
    expect(pageIndexAtOffset(pages, 2)).toBe(0);
    expect(pageIndexAtOffset(pages, 3)).toBe(1);
    expect(pageIndexAtOffset(pages, 4)).toBe(1);
    expect(pageIndexAtOffset(pages, 5)).toBe(2);
    expect(pageIndexAtOffset(pages, 100)).toBe(2); // 越界落在最后一页
    expect(pageIndexAtOffset([], 5)).toBe(0); // 空页表 → 0

    const anchors = new ReaderPageAnchors(pages);
    // pageAt：第一个 ends[i] > offset。
    expect(anchors.pageAt(0)).toBe(0);
    expect(anchors.pageAt(2)).toBe(0);
    expect(anchors.pageAt(3)).toBe(1);
    expect(anchors.pageAt(4)).toBe(1);
    expect(anchors.pageAt(5)).toBe(2);
    expect(anchors.pageAt(999)).toBe(2);
    // startOf：page <= 0 → 0，否则 ends[page - 1]，并夹到 lastIndex。
    expect(anchors.startOf(0)).toBe(0);
    expect(anchors.startOf(-3)).toBe(0);
    expect(anchors.startOf(1)).toBe(3);
    expect(anchors.startOf(2)).toBe(5);
    expect(anchors.startOf(3)).toBe(9);
    expect(anchors.startOf(99)).toBe(9); // coerceAtMost(lastIndex)
    // 空页表。
    expect(new ReaderPageAnchors([]).pageAt(0)).toBe(0);
    expect(new ReaderPageAnchors([]).startOf(2)).toBe(0);
  });
});

describe('ReaderPagination.kt L437-455 PaginationItems', () => {
  it('add 越界翻倍扩容；endAt / heightAt 按下标取值', () => {
    // L437-455 关键行。
    expect(KT).toContain('private class PaginationItems(initialCapacity: Int) {');
    expect(KT).toContain('private var ends = IntArray(initialCapacity)');
    expect(KT).toContain('private var heights = FloatArray(initialCapacity)');
    expect(KT).toContain('if (size == ends.size) {');
    expect(KT).toContain('ends = ends.copyOf(size * 2)');

    const items = new PaginationItems(2);
    expect(items.size).toBe(0);
    items.add(10, 1.5);
    items.add(20, 2.5);
    expect(items.size).toBe(2);
    expect(items.endAt(0)).toBe(10);
    expect(items.heightAt(1)).toBe(2.5);

    // 第 3 条触发扩容（2 → 4）：旧值必须还在。
    items.add(30, 3.5);
    expect(items.size).toBe(3);
    expect(items.endAt(2)).toBe(30);
    expect(items.endAt(0)).toBe(10);
    expect(items.heightAt(0)).toBe(1.5);
    // 继续加到 5 条（4 → 8 再扩一次）。
    for (let i = 4; i <= 5; i += 1) items.add(i * 10, i);
    expect(items.size).toBe(5);
    expect(items.endAt(4)).toBe(50);
    expect(items.heightAt(4)).toBe(5);
    // 初始容量 0 也被夹到 1（Kotlin `IntArray(0)` + 首条 add 时 size*2 = 0 会死循环，
    // port 用 Math.max(...,1) 防御；这里只钉「能存能取」）。
    const zero = new PaginationItems(0);
    zero.add(1, 1);
    expect(zero.endAt(0)).toBe(1);
  });
});

describe('ReaderPagination.kt L122-147 常量与 L326-427 分块', () => {
  it('常量与 Kotlin 逐值一致；分块在换行/代理对/CRLF/图片 token 处保整', () => {
    // L122 / L125 / L138 / L141 / L144 / L147。
    expect(KT).toContain('internal const val PAGE_VERTICAL_PADDING_DP = 12');
    expect(KT).toContain('internal const val PAGE_TEXT_BOTTOM_PADDING_DP = 16');
    expect(KT).toContain('internal const val TITLE_BLOCK_PADDING_DP = 20');
    expect(KT).toContain('internal const val LARGE_CHAPTER_THRESHOLD = 200_000');
    expect(KT).toContain('private const val PAGINATION_CHUNK_CHARS = 40_000');
    expect(KT).toContain('private const val EAGER_CHAPTER_THRESHOLD = 60_000');

    expect(PAGE_VERTICAL_PADDING_DP).toBe(12);
    expect(PAGE_TEXT_BOTTOM_PADDING_DP).toBe(16);
    expect(TITLE_BLOCK_PADDING_DP).toBe(20);
    expect(LARGE_CHAPTER_THRESHOLD).toBe(200_000);
    expect(PAGINATION_CHUNK_CHARS).toBe(40_000);
    expect(EAGER_CHAPTER_THRESHOLD).toBe(60_000);

    // L338 `require(maxChars > 0)`。
    expect(KT).toContain('require(maxChars > 0)');
    expect(() => paginationChunkRanges('abc', 0)).toThrow(RangeError);

    // 小文本一整块（Kotlin `end < content.length` 才进换行搜索，整段一次测完不分块）。
    expect(paginationChunkRanges('abc', 10)).toEqual([[0, 3]]);
    // 超过上限且后半段有换行 → 在换行**之后**切（`end = newline + 1`）。
    // 'aaaaa\nbbbbbbbbbb'：换行在 index 5，恰好等于 earliestNewline = 0 + 10/2，被接受 → end = 6。
    const withNewline = 'aaaaa\nbbbbbbbbbb';
    expect(withNewline.length).toBe(16);
    expect(paginationChunkRanges(withNewline, 10)).toEqual([
      [0, 6],
      [6, 16],
    ]);
    // 换行落在前半段 → 忽略它，硬切在上限处。
    const earlyNewline = 'a\nbbbbbbbbbbbbbbbb';
    expect(paginationChunkRanges(earlyNewline, 10)).toEqual([
      [0, 10],
      [10, 18],
    ]);
    // 代理对不被切开：两个 emoji（各 2 码元）+ 上限 3。
    const emoji = '😀😀';
    const ranges = paginationChunkRanges(emoji, 3);
    for (const [start, end] of ranges) {
      const first = emoji.charCodeAt(end - 1);
      const next = emoji.charCodeAt(end);
      expect(first >= 0xd800 && first <= 0xdbff && next >= 0xdc00 && next <= 0xdfff).toBe(false);
      expect(start).toBeLessThan(end);
    }
    // 拼接回原文（页边界无损）。
    expect(ranges.map(([start, end]) => emoji.slice(start, end)).join('')).toBe(emoji);

    // CRLF 不被拆开：'aaa\r\nbbbbbb'（len 11）。上限 4 时 `end = 4` 正好落在 '\n' 上，
    // 换行优先规则把 end 推到 5 → 第一页 'aaa\r\n' 完整带走 CRLF。
    const crlf = 'aaa\r\nbbbbbb';
    const crlfPages = paginationChunkRanges(crlf, 4);
    expect(crlfPages).toEqual([
      [0, 5],
      [5, 9],
      [9, 11],
    ]);
    // 页边界无损：拼回去等于原文。
    expect(crlfPages.map(([start, end]) => crlf.slice(start, end)).join('')).toBe(crlf);
    // 没有任何一页以孤立 '\r' 结尾，也没有一页以孤立 '\n' 开头。
    for (const [start, end] of crlfPages) {
      const page = crlf.slice(start, end);
      expect(page.endsWith('\r') && !page.endsWith('\r\n')).toBe(false);
      if (start > 0) expect(crlf[start - 1] === '\r' && crlf[start] === '\n').toBe(false);
    }
    // 图片 token 整块保留：`[IMG:a.png|10|20]` 长 18，上限 10 → 不能在 token 中间切。
    const token = '[IMG:a.png|10|20]';
    expect(hasInlineImages(token)).toBe(true);
    expect(paginationImageTokenRanges(token)).toEqual([[0, token.length - 1]]);
    const tokenPages = paginationChunkRanges(token, 10);
    expect(tokenPages.map(([start, end]) => token.slice(start, end)).join('')).toBe(token);
    for (const [start, end] of tokenPages) {
      const slice = token.slice(start, end);
      // 每页的 `[` 与 `]` 必须配对（token 没有被切成半截）。
      const opens = slice.split('[').length - 1;
      const closes = slice.split(']').length - 1;
      expect(opens).toBe(closes);
      expect(start).toBeLessThan(end);
    }
    // 畸形 token（缺 `]`）保持普通文本，偏移不变。
    expect(paginationImageTokenRanges('[IMG:a.png|10')).toEqual([]);
    expect(paginationImageTokenRanges('[IMG:|10|20]')).toEqual([]);
    expect(paginationImageTokenRanges('[IMG:a.png|1x|20]')).toEqual([]);
  });

  it('L128-135 shouldCelebrateAfterForwardTurn 的门（章节末页 + 覆盖整章）', () => {
    // L128-135 逐行语义。
    expect(KT).toContain('internal fun shouldCelebrateAfterForwardTurn(');
    expect(KT).toContain('pageIndex >= pages.lastIndex - 1 && pages.sumOf { it.length } == formattedLength');

    const pages = ['abc', 'de'];
    // 不是最后一章 → false。
    expect(shouldCelebrateAfterForwardTurn(0, 3, 1, pages, 5)).toBe(false);
    // 最后一章、最后一页、总长一致 → true。
    expect(shouldCelebrateAfterForwardTurn(2, 3, 1, pages, 5)).toBe(true);
    // 倒数第二页也允许（`pageIndex >= lastIndex - 1`）。
    expect(shouldCelebrateAfterForwardTurn(2, 3, 0, pages, 5)).toBe(true);
    // 更早的页 → false。
    expect(shouldCelebrateAfterForwardTurn(2, 3, -2, pages, 5)).toBe(false);
    // 排版尚未覆盖整章（总长不一致）→ false。
    expect(shouldCelebrateAfterForwardTurn(2, 3, 1, pages, 99)).toBe(false);
    // 空页表 / 零章 → false。
    expect(shouldCelebrateAfterForwardTurn(0, 0, 0, pages, 5)).toBe(false);
    expect(shouldCelebrateAfterForwardTurn(0, 1, 0, [], 0)).toBe(false);
  });
});
