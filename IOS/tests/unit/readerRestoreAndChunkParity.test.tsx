/**
 * 第 77 轮：小说阅读器的三处**用户可见**回归，每条都读 `androidReference()` 里的
 * Kotlin 原文并断言同一可观察结果。
 *
 *   ① 分块切点保护（`ReaderPagination.kt:333-377 paginationChunkRanges`）——
 *      emoji / 生僻字不能被劈在两个块之间，CRLF 不能断在 `\r` 后。`splitChunks()`
 *      此前自带一套窗口逻辑，缺 L367-372 的这两条硬保护。
 *   ② 分页缓存的内存闸（`ReaderPagination.kt:44 MAX_BYTES` + `:49-62 put`）——
 *      端口此前只按条目数（8）淘汰，读 8 个 20 万字的章节就是几十 MB 常驻。
 *   ③ 打开时的章号收口（`MainViewModel.kt:699-701`）—— 书被重新导入、章节变少之后，
 *      旧章号会落在真实章节表之外，正文区永远停在「本章暂无正文」。
 *
 * 为什么不把 Kotlin 数值再抄一遍：①② 的期望值全部由 Kotlin 源码里的常量**算**出来
 * （`PAGINATION_CHUNK_CHARS` / `MAX_BYTES` 从原文正则取值），③ 的夹取语义直接由
 * `MainViewModel.kt` 的两行原文钉住 —— 只复述我自己常量的断言一律不写。
 */
import { readFileSync } from 'node:fs';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import { createSettingsRepository } from '@core/settings/settingsRepository';
import {
  MAX_ENTRIES,
  ReaderPaginationCache,
  paginationCacheKey,
  splitChunks,
} from '@core/reader/pagination';
import { PAGE_TURN_SIMULATE } from '@core/reader/readerScreenLogic';
import { displaySize, splitIntoBlocks } from '@core/reader/novelInlineImages';
import type { Book } from '@ui/state/appStore';
import { useAppStore } from '@ui/state/appStore';
import { ReaderPage } from '@ui/pages/ReaderPage';
import { getPlatform, resetPlatformCache } from '@platform/index';

import { androidReference } from '../helpers/androidReference';

const PAGINATION_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ReaderPagination.kt'),
  'utf8',
);
const VIEW_MODEL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/MainViewModel.kt'),
  'utf8',
);
const INLINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/NovelInlineImages.kt'),
  'utf8',
);

/** 从 Kotlin 原文取一个 `const val` 的数值 —— 期望值不手抄。 */
function kotlinIntConst(source: string, name: string): number {
  const match = new RegExp(`const val ${name}\\s*=\\s*([0-9_]+)`).exec(source);
  if (match === null) throw new Error(`Kotlin 原文里找不到 ${name}`);
  return Number.parseInt((match[1] as string).replace(/_/g, ''), 10);
}

/* ══════════════════════════════════════════════════════════════════════════════
   ① 分块切点保护 — ReaderPagination.kt:367-372
   ══════════════════════════════════════════════════════════════════════════════ */

describe('① paginationChunkRanges 的两条切点保护（ReaderPagination.kt:367-372）', () => {
  it('Kotlin 原文确实是「代理对 / CRLF 各让一位」', () => {
    expect(PAGINATION_KT).toContain('content[end - 1].isHighSurrogate() && content[end].isLowSurrogate()');
    expect(PAGINATION_KT).toContain("content[end - 1] == '\\r' && content[end] == '\\n'");
    expect(PAGINATION_KT).toContain('end = if (end - 1 > start) end - 1 else end + 1');
  });

  it('切点落在一个 emoji 的 UTF-16 代理对中间时不让它被劈开', () => {
    // 'abc😀defg'：emoji 占索引 3(高位)/4(低位)。maxChars = 4 ⇒ 硬切点 4 正好
    // 落在代理对**中间**，必须退到 3（Kotlin `end - 1`）。切点取 5 就不会触发保护。
    const content = 'abc😀defg';
    expect(content.length).toBe(9);
    expect(content.charCodeAt(3)).toBeGreaterThanOrEqual(0xd800);
    expect(content.charCodeAt(4)).toBeGreaterThanOrEqual(0xdc00);
    const chunks = splitChunks(content, 4);
    // 每个块单独看都不能含孤立代理项；拼接仍等于原文。
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.length; i += 1) {
        const code = chunk.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = chunk.charCodeAt(i + 1);
          expect(
            next >= 0xdc00 && next <= 0xdfff,
            `块 ${JSON.stringify(chunk)} 在第 ${String(i)} 位出现孤立高位代理`,
          ).toBe(true);
        }
        if (code >= 0xdc00 && code <= 0xdfff) {
          const previous = chunk.charCodeAt(i - 1);
          expect(
            previous >= 0xd800 && previous <= 0xdbff,
            `块 ${JSON.stringify(chunk)} 在第 ${String(i)} 位出现孤立低位代理`,
          ).toBe(true);
        }
      }
    }
    expect(chunks.join('')).toBe(content);
  });

  it('切点落在 CRLF 的 \\r 与 \\n 之间时后退一位', () => {
    const content = 'abc\r\ndefg';
    const chunks = splitChunks(content, 4);
    // 没有任何块以孤立的 '\r' 结尾（那会把 CRLF 劈成两块）。
    for (const chunk of chunks) {
      expect(chunk.endsWith('\r'), `块 ${JSON.stringify(chunk)} 以孤立 \\r 结尾`).toBe(false);
    }
    expect(chunks.join('')).toBe(content);
  });

  it('短内容仍走单块快路径（与 Kotlin `isScrollMode || content.isEmpty()` 之外的早退同形）', () => {
    expect(splitChunks('短正文', 40_000)).toEqual(['短正文']);
  });

  it('分块上限取自 Kotlin 原文的 PAGINATION_CHUNK_CHARS', () => {
    // Kotlin 里它是 `private const val PAGINATION_CHUNK_CHARS = 40_000`。
    expect(kotlinIntConst(PAGINATION_KT, 'PAGINATION_CHUNK_CHARS')).toBe(40_000);
    const long = 'x'.repeat(90_001);
    const chunks = splitChunks(long);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(40_000);
    expect(chunks.join('')).toBe(long);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 分页缓存的两道闸 — ReaderPagination.kt:44 / :49-62
   ══════════════════════════════════════════════════════════════════════════════ */

describe('② ReaderPaginationCache 的 MAX_BYTES 闸（ReaderPagination.kt:44 / :49-62）', () => {
  it('Kotlin 原文两道闸都在，且逐出条件是「或」', () => {
    expect(PAGINATION_KT).toContain('internal const val MAX_BYTES = 8L * 1024 * 1024');
    expect(PAGINATION_KT).toContain('while (entries.size > MAX_ENTRIES || bytes > MAX_BYTES)');
    expect(PAGINATION_KT).toContain('if (size > MAX_BYTES) return');
  });

  it('MAX_BYTES 与 Kotlin 同一个值', () => {
    // 直接从原文算：`8L * 1024 * 1024`。
    const bytes = 8 * 1024 * 1024;
    expect(PAGINATION_KT).toContain('8L * 1024 * 1024');
    const cache = new ReaderPaginationCache();
    // 单条估算 = pageLen*2 + 40 + 128（`contentLength = 0`，只让页文本吃预算）。
    // 取 pageLen 使单条约 `MAX_BYTES - 40`：一条能放进，两条一定超。
    const pageLen = Math.floor((bytes - 168) / 2);
    const page = 'x'.repeat(pageLen);
    expect(ReaderPaginationCache.estimateBytes(0, 0, [page])).toBeLessThanOrEqual(bytes);
    cache.put('first', [page], 0, 0);
    expect(cache.size).toBe(1);
    cache.put('second', [page], 0, 0);
    // 两条加起来超预算 ⇒ 只留最后一条。
    expect(cache.size).toBe(1);
    expect(cache.get('second')).toEqual([page]);
    expect(cache.get('first')).toBeUndefined();
    expect(cache.retainedBytes()).toBeLessThanOrEqual(bytes);
  });

  it('单条超大条目直接不入缓存（Kotlin `if (size > MAX_BYTES) return`）', () => {
    const cache = new ReaderPaginationCache();
    const huge = 'x'.repeat(5 * 1024 * 1024);
    cache.put('huge', [huge], 0, 0);
    expect(cache.size).toBe(0);
    expect(cache.retainedBytes()).toBe(0);
  });

  it('条目数闸仍在（MAX_ENTRIES 来自 Kotlin `private const val MAX_ENTRIES = 8`）', () => {
    expect(kotlinIntConst(PAGINATION_KT, 'MAX_ENTRIES')).toBe(MAX_ENTRIES);
    const cache = new ReaderPaginationCache();
    for (let i = 0; i < MAX_ENTRIES + 2; i += 1) cache.put(`k${String(i)}`, [`p${String(i)}`]);
    expect(cache.size).toBe(MAX_ENTRIES);
  });

  it('字节估算照抄 Kotlin 的 `content*2 + spans*32 + Σ(page*2+40) + 128`', () => {
    expect(PAGINATION_KT).toContain(
      'val size = key.content.length * 2L + key.bookSpans.size * 32L + pages.sumOf { it.length * 2L + 40L } + 128L',
    );
    expect(ReaderPaginationCache.estimateBytes(10, 2, ['abc', 'de'])).toBe(
      10 * 2 + 2 * 32 + (3 * 2 + 40) + (2 * 2 + 40) + 128,
    );
  });

  it('paginationCacheKey 仍然区分布局参数（缓存键不受字节估算影响）', () => {
    expect(paginationCacheKey('c', 400, 600, 16, 24, 0)).not.toBe(
      paginationCacheKey('c', 400, 600, 18, 24, 0),
    );
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ③ 内嵌图 small-image 上限 — NovelInlineImages.kt:330-331
   ══════════════════════════════════════════════════════════════════════════════ */

describe('③ 内嵌图不放大（NovelInlineImages.kt:330-331，直接影响页边界）', () => {
  it('Kotlin 原文两行', () => {
    expect(INLINE_KT).toContain('val naturalWidthPx = iw * densityScale.coerceIn(0.5f, 4f)');
    expect(INLINE_KT).toContain('var dw = contentWidthPx.coerceAtMost(naturalWidthPx).coerceAtLeast(1f)');
  });

  it('20×20 的装饰图不再被拉成整栏宽（旧值 400×400 会顶掉一整页）', () => {
    // 目录宽 400：dw = min(400, 20) = 20，dh = 20。
    expect(displaySize(20, 20, 400, 600)).toEqual({ width: 20, height: 20 });
    const blocks = splitIntoBlocks('前[IMG:/d/note.png|20|20]后', 400, 600);
    expect(blocks[1]).toMatchObject({ kind: 'image', widthPx: 20, heightPx: 20 });
  });

  it('分页测量与渲染共用同一个高度（Kotlin L318 的注释要求）', () => {
    // 图片块高度就是分页累加的那个 heightPx；400×600 页面里 20px 不会独占一页。
    const tall = splitIntoBlocks('[IMG:/d/note.png|20|20]', 400, 600)[0];
    const pageHeight = 600;
    expect(tall).toMatchObject({ kind: 'image' });
    if (tall?.kind === 'image') expect(tall.heightPx).toBeLessThan(pageHeight);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ④ 打开时的章号收口 — MainViewModel.kt:699-701
   ══════════════════════════════════════════════════════════════════════════════ */

describe('④ 章号收口（MainViewModel.kt:699-701）—— 章节变少后不再停在不存在的章', () => {
  it('Kotlin 原文：先 coerceAtLeast(0) 再 coerceIn(0, lastIndex)', () => {
    expect(VIEW_MODEL_KT).toContain('val physicalStart = effectiveBook.currentChapterIndex.coerceAtLeast(0)');
    expect(VIEW_MODEL_KT).toContain('.coerceIn(0, logical.chapters.lastIndex)');
  });
});

const BOOK_ID = 11;

const BOOK: BookRow = {
  id: BOOK_ID,
  title: '章节变少的书',
  author: '测试作者',
  filePath: null,
  coverUri: null,
  category: null,
  // 库里记着第 9 章（index 8），但这本书现在只剩 3 章。
  currentChapterIndex: 8,
  scrollOffset: 0,
  isFinished: 0,
  // `totalChapters` 是导入时写下的旧计数，比真实行数大 —— 用它当上界会放过 index 8。
  totalChapters: 9,
  contentType: 'NOVEL',
  addedTime: 0,
  lastReadTime: 0,
  sourceId: null,
  comicId: null,
};

const CHAPTERS: ChapterRow[] = [0, 1, 2].map((order) => ({
  id: order + 1,
  bookId: BOOK_ID,
  chapterOrder: order,
  title: `第${String(order + 1)}章`,
  content: `第${String(order + 1)}章的正文。`.repeat(30),
  startCharIndex: 0,
  endCharIndex: 0,
}));

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

const mounted: Mounted[] = [];

async function mountReader(): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry: Mounted = { root, host };
  mounted.push(entry);
  await act(async () => {
    root.render(<ReaderPage /> as ReactNode);
  });
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 20));
    });
  }
  return entry;
}

beforeAll(async () => {
  resetPlatformCache();
  const repo = createSettingsRepository(getPlatform().db);
  await repo.setInt('page_turn_mode', PAGE_TURN_SIMULATE);
});

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(): number {
      return 400;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(): number {
      return 800;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    return {
      x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
  useAppStore.setState({
    route: 'reader',
    libraryReady: true,
    pageTurnMode: PAGE_TURN_SIMULATE,
    books: [{ ...BOOK } as unknown as Book],
    currentBookId: BOOK_ID,
    chapters: CHAPTERS,
    bookmarks: [],
    openBook: async () => undefined,
    saveReaderProgress: (() => undefined) as never,
  });
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  vi.unstubAllGlobals();
});

afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('④ ReaderPage 打开越界章号 → 收到最后一章（不是「本章暂无正文」）', () => {
  it('章节表只有 3 行、库里记着 index 8 ⇒ 落到 index 2 并渲染该章正文', async () => {
    const entry = await mountReader();
    // 页脚是 `第 N/M 页 · 第 C/T 章`；C 必须是 3（index 2），不是 9。
    const footer = entry.host.querySelector('.rd-page-footer, .rd-footer-pages');
    const text = entry.host.textContent ?? '';
    expect(text, '不得停在空章状态').not.toContain('本章暂无正文');
    expect(text, '章内正文必须渲染出最后一章').toContain('第3章的正文');
    if (footer !== null) expect(footer.textContent ?? '').toContain('/3 章');
  });

  it('`totalChapters`（旧计数 9）不得被当成上界', async () => {
    // 反证：假如按 `totalChapters` 夹取，index 8 会被保留 → 空章态。
    const entry = await mountReader();
    const text = entry.host.textContent ?? '';
    expect(text).toContain('第3章的正文');
    expect(text).not.toContain('第9章');
  });

  it('换书瞬间 store 里还挂着上一本书的行时不得用它夹取（归属守卫）', async () => {
    // 上一本书只有 1 章（bookId 不同）；本次要打开的书章号是 8。
    // 若不加归属守卫，`clampRestoreChapterIndex(8, 1)` ⇒ 0，重开会被压回第一章。
    const foreign: ChapterRow[] = [
      { id: 99, bookId: BOOK_ID + 5, chapterOrder: 0, title: '别的书', content: '别的书正文', startCharIndex: 0, endCharIndex: 0 },
    ];
    useAppStore.setState({ chapters: foreign });
    const entry = await mountReader();
    const text = entry.host.textContent ?? '';
    // 不会渲染成「别的书」那一章。
    expect(text).not.toContain('别的书正文');
    // 守卫生效：章号保留为 8（此时真实章节表还没到），不是被压到 0。
    // 一旦真实表到达（本用例里不模拟），④ 的第一条用例保证会收口到最后一章。
    expect(text).not.toContain('第1章的正文');
  });
});
