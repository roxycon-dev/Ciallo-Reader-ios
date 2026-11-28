/**
 * Reader pagination — pure port of Android `ReaderPagination` (no Compose).
 *
 * Android source:
 *   ReaderPagination.kt — chunked real-layout pagination, LRU cache, celebrate gate
 *   NovelInlineImages.kt — `[IMG:...]` block splitter shared with measurement
 *
 * Measurement here is DOM-free and injectable so unit tests can run without a
 * layout engine. The default estimator approximates CJK-wide line wrapping.
 */

import { splitIntoBlocks } from './novelInlineImages';
import { paginationChunkRanges } from './paginationEnvironment';

export const MAX_ENTRIES = 8;

/**
 * ReaderPagination.kt:44 `internal const val MAX_BYTES = 8L * 1024 * 1024`。
 *
 * Kotlin 的 LRU 有两道闸：条目数 ≤ 8 **且** 保留字节 ≤ 8 MiB（`:52-60`：`put()` 先算
 * `content.length * 2 + bookSpans.size * 32 + pages.sumOf { it.length * 2 + 40 } + 128`，
 * 超大条目直接不入缓存，入缓存后再从最旧开始逐出直到两道闸都满足）。
 * 端口此前只有条目数这一道 —— 读 8 个 20 万字的章节就是几十 MB 常驻，
 * iOS 上会直接 jetsam。
 */
export const MAX_BYTES = 8 * 1024 * 1024;

export const LARGE_CHAPTER_THRESHOLD = 200_000;
export const PAGINATION_CHUNK_CHARS = 40_000;
export const EAGER_CHAPTER_THRESHOLD = 60_000;

export interface PaginationParams {
  widthPx: number;
  pageHeightPx: number;
  /** heightPx - titleReservePx, min 80 */
  firstPageHeightPx: number;
  fontSizePx: number;
  lineHeightPx: number;
  titleReservePx: number;
}

export type PaginationItem =
  | { kind: 'text'; text: string; heightPx: number }
  | { kind: 'image'; token: string; heightPx: number };

export type MeasureLines = (
  text: string,
  chapterOffset?: number,
) => { lines: string[]; lineHeightPx: number; lineHeightsPx?: readonly number[] };

/**
 * Splits text into chunks of at most `maxChars`, preferring `'\n'` cuts when the
 * newline falls in the latter half of the window.
 *
 * ReaderPagination.kt:333-377 `paginationChunkRanges(content, maxChars, cancellationCheck)`。
 * 2026-11-28（第 77 轮）：长内容这一段**改为直接调用 Kotlin 的逐行移植**
 * （`paginationEnvironment.paginationChunkRanges`）。旧实现自带一套窗口逻辑，
 * 少了 Kotlin `:367-372` 的两条硬保护：
 *
 * ```kotlin
 * if (end < content.length && end > start &&
 *     ((content[end - 1].isHighSurrogate() && content[end].isLowSurrogate()) ||
 *         (content[end - 1] == '\r' && content[end] == '\n'))
 * ) { end = if (end - 1 > start) end - 1 else end + 1 }
 * ```
 *
 * 少了它，切点恰好落在一个 emoji / 生僻字的 UTF-16 代理对中间（或 CRLF 之间）时，
 * 该字符被劈成两半分别落在两章块里 —— 两块各渲染出一个 `�`，而且
 * `pages.join('') === content` 的不变量在「按块渲染」路径下就已经破坏了阅读位置。
 * 短内容仍走原来的快路径（`content.length <= maxChars` ⇒ 单块，与 Kotlin 一致）。
 */
export function splitChunks(content: string, maxChars = PAGINATION_CHUNK_CHARS): string[] {
  if (content.length <= maxChars) {
    return [content];
  }
  return paginationChunkRanges(content, maxChars).map(([start, end]) =>
    content.slice(start, end),
  );
}

/** CJK-wide approximate wrap: ~0.55 em per character. */
export function charsPerLineFor(widthPx: number, fontSizePx: number): number {
  return Math.max(8, Math.floor(widthPx / (fontSizePx * 0.55)));
}

export function makeDefaultMeasureLines(params: PaginationParams): MeasureLines {
  const charsPerLine = charsPerLineFor(params.widthPx, params.fontSizePx);
  return (text: string) => {
    const lines: string[] = [];
    const parts = text.split('\n');
    for (const part of parts) {
      if (part.length === 0) {
        lines.push('');
      } else if (part.length <= charsPerLine) {
        lines.push(part);
      } else {
        let start = 0;
        while (start < part.length) {
          let end = Math.min(start + charsPerLine, part.length);
          const next = part.charCodeAt(end);
          if (next >= 0xdc00 && next <= 0xdfff) end += 1;
          lines.push(part.slice(start, end));
          start = end;
        }
      }
    }
    return { lines, lineHeightPx: params.lineHeightPx };
  };
}

/**
 * Split a text segment into item substrings that concatenate back to `text`.
 * Newlines stay attached to the preceding piece so page concat is lossless.
 */
function splitKeepBreaks(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      parts.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) {
    parts.push(text.slice(start));
  }
  return parts;
}

function buildItems(
  chunk: string,
  params: PaginationParams,
  measureLines: MeasureLines,
  startOffset: number,
): PaginationItem[] {
  const items: PaginationItem[] = [];
  const blocks = splitIntoBlocks(chunk, params.widthPx, params.pageHeightPx);
  let offset = startOffset;
  for (const block of blocks) {
    if (block.kind === 'image') {
      const heightPx = Math.min(Math.max(block.heightPx, 1), Math.max(params.pageHeightPx, 1));
      items.push({ kind: 'image', token: block.raw, heightPx });
      offset += block.raw.length;
    } else if (block.text.length > 0) {
      const parts = splitKeepBreaks(block.text);
      for (const part of parts) {
        const { lines, lineHeightPx, lineHeightsPx } = measureLines(part, offset);
        const visual = lines
          .map((text, index) => ({ text, heightPx: Math.max(1, lineHeightsPx?.[index] ?? lineHeightPx) }))
          .filter(({ text }) => text.length > 0);
        const hasBreak = part.endsWith('\n');
        const paragraph = hasBreak ? part.slice(0, -1) : part;
        const lastLine = visual.at(-1);
        if (lastLine !== undefined && visual.map(({ text }) => text).join('') === paragraph) {
          if (hasBreak) lastLine.text += '\n';
          for (const line of visual) items.push({ kind: 'text', ...line });
        } else {
          const heightPx = visual.reduce((sum, line) => sum + line.heightPx, 0) || Math.max(lineHeightPx, 1);
          items.push({ kind: 'text', text: part, heightPx });
        }
        offset += part.length;
      }
    }
  }
  return items;
}

/**
 * Real-layout pagination for one chunk. Packs estimated line/image items into
 * pages; page texts concatenate back to the chunk (no lost or duplicated chars).
 *
 * @param reserveTitle whether the first page of this chunk reserves chapter title space.
 */
export function paginateChunk(
  chunk: string,
  params: PaginationParams,
  measureLines: MeasureLines,
  reserveTitle: boolean,
  chapterOffset = 0,
): string[] {
  if (chunk.length === 0) {
    return [];
  }

  const items = buildItems(chunk, params, measureLines, chapterOffset);
  if (items.length === 0) {
    return [chunk];
  }

  const pages: PaginationItem[][] = [];
  let current: PaginationItem[] = [];
  let usedPx = 0;
  let pageIndex = 0;

  const capacityPx = (): number => {
    const height = reserveTitle && pageIndex === 0 ? params.firstPageHeightPx : params.pageHeightPx;
    return Math.max(height, 1);
  };

  for (const item of items) {
    if (current.length > 0 && usedPx + item.heightPx > capacityPx()) {
      pages.push(current);
      current = [];
      usedPx = 0;
      pageIndex += 1;
    }
    current.push(item);
    usedPx += item.heightPx;
  }
  if (current.length > 0) {
    pages.push(current);
  }

  return pages.map((pageItems) =>
    pageItems.map((item) => (item.kind === 'text' ? item.text : item.token)).join(''),
  );
}

/**
 * Paginate a full chapter. Scroll mode, empty content, or a tiny viewport
 * returns the content as a single page.
 */
export function paginateChapter(
  content: string,
  params: PaginationParams,
  isScrollMode: boolean,
): string[] {
  if (
    isScrollMode ||
    content.length === 0 ||
    params.widthPx <= 20 ||
    params.pageHeightPx <= 20
  ) {
    return [content];
  }

  const chunks = splitChunks(content);
  const measureLines = makeDefaultMeasureLines(params);
  const pages: string[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i] ?? '';
    pages.push(...paginateChunk(chunk, params, measureLines, i === 0));
  }
  return pages;
}

/**
 * Celebration fires only on a user-initiated forward turn onto the final chapter,
 * and only when progressive pagination has covered the whole formatted chapter.
 */
export function shouldCelebrateAfterForwardTurn(
  chapterIndex: number,
  chapterCount: number,
  pageIndex: number,
  pages: string[],
  formattedLength: number,
): boolean {
  if (chapterCount <= 0 || pages.length === 0) {
    return false;
  }
  if (chapterIndex !== chapterCount - 1) {
    return false;
  }
  if (pageIndex < pages.length - 2) {
    return false;
  }
  let sum = 0;
  for (const page of pages) {
    sum += page.length;
  }
  return sum === formattedLength;
}

/**
 * LRU pagination cache.
 *
 * ReaderPagination.kt:39-66 `object ReaderPaginationCache`：`LinkedHashMap(16, .75f, true)`
 * + 两道闸 —— 条目数 ≤ `MAX_ENTRIES`、保留字节 ≤ `MAX_BYTES`；`put()` 的超大条目
 * 直接不入缓存，逐出从最旧（访问序最前）开始。
 *
 * 条目字节估算照抄 Kotlin `:52`：
 * `key.content.length * 2 + key.bookSpans.size * 32 + pages.sumOf { it.length * 2 + 40 } + 128`，
 * 其中 `bookSpanCount` 由调用方传入（Web 侧缓存键是字符串，跨页数由 `put` 的第三参给出）。
 */
export class ReaderPaginationCache {
  private readonly map = new Map<string, { pages: string[]; bytes: number }>();
  private bytes = 0;

  get(key: string): string[] | undefined {
    const value = this.map.get(key);
    if (value === undefined) {
      return undefined;
    }
    // `LinkedHashMap(accessOrder = true)`：get 也刷新访问序。
    this.map.delete(key);
    this.map.set(key, value);
    return value.pages;
  }

  /** L49-62 `put(key, pages)`。`contentLength` / `bookSpanCount` 只参与字节估算。 */
  put(key: string, pages: string[], contentLength = 0, bookSpanCount = 0): void {
    const size = ReaderPaginationCache.estimateBytes(contentLength, bookSpanCount, pages);
    // L53 `if (size > MAX_BYTES) return` —— 单条过大直接不入缓存。
    if (size > MAX_BYTES) return;
    const previous = this.map.get(key);
    if (previous !== undefined) {
      this.bytes -= previous.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { pages, bytes: size });
    this.bytes += size;
    // L57 `while (entries.size > MAX_ENTRIES || bytes > MAX_BYTES)` 从最旧逐出。
    while (this.map.size > MAX_ENTRIES || this.bytes > MAX_BYTES) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      const entry = this.map.get(oldest);
      this.map.delete(oldest);
      this.bytes -= entry?.bytes ?? 0;
    }
  }

  /** L52 的字节估算（`page` 按 UTF-16 码元 2 字节 + 40 字节对象开销）。 */
  static estimateBytes(
    contentLength: number,
    bookSpanCount: number,
    pages: readonly string[],
  ): number {
    let total = contentLength * 2 + bookSpanCount * 32 + 128;
    for (const page of pages) total += page.length * 2 + 40;
    return total;
  }

  /** L64 `fun clear()`。 */
  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }

  /** L65 `internal fun retainedBytes()` —— 供内存断言与调试。 */
  retainedBytes(): number {
    return this.bytes;
  }

  get size(): number {
    return this.map.size;
  }
}

export function paginationCacheKey(
  content: string,
  widthPx: number,
  heightPx: number,
  fontSizePx: number,
  lineHeightPx: number,
  titleReservePx: number,
): string {
  return JSON.stringify([content, widthPx, heightPx, fontSizePx, lineHeightPx, titleReservePx]);
}
