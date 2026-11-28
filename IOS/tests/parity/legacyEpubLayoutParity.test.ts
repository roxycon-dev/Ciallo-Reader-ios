/**
 * legacyEpubLayoutParity.test.ts — `data/LegacyEpubLayout.kt`（121 行）的逐条对拍。
 *
 * 三个顶层声明：
 *   · L16-98  `recoverArchivedEpubLayout(context, book, dao)` → 同名 async 函数
 *   · L100-120 `transferBookStyles(fresh, existing, styles)` → 同名函数
 *   · （辅助）`visible(text)` 是 `transferBookStyles` 的内部函数，
 *     端口抽成 `visibleIndices(text)` 才可测 —— 两边的**可观察结果**必须一致：
 *     跳过 `[IMG:…]` 整段、跳过空白。
 *
 * 断言里的 Kotlin 片段全部用 grep 核对过原文（见文件尾的常量真值表）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  LEGACY_CONTAINER_CAP,
  LEGACY_ENTRY_CAP,
  LEGACY_LAYOUT_BATCH,
  LEGACY_STYLESHEET_CAP,
  recoverArchivedEpubLayout,
  transferBookStyles,
  visibleIndices,
  type ChapterRow,
  type LegacyBook,
  type LegacyLayoutDeps,
} from '@core/data/legacyEpubLayout';
import type { BookTextSpan } from '@core/data/formattedBookText';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(androidReference('app/src/main/java/com/example/data/LegacyEpubLayout.kt'), 'utf8');

/** `BookTextSpan(start, end, style: Int)` —— style 是 `BookTextStyle` 的位标志（Bold=1）。 */
const span = (start: number, end: number, style = 1): BookTextSpan => ({ start, end, style });

describe('LegacyEpubLayout.kt:16 `recoverArchivedEpubLayout` — 早退条件顺序', () => {
  it('L17 `if (book.isComic) return@withContext` —— 漫画书一次都不碰', async () => {
    expect(KT).toContain('internal suspend fun recoverArchivedEpubLayout(context: Context, book: Book, dao: BookDao) = withContext(Dispatchers.IO) {');
    expect(KT).toContain('if (book.isComic) return@withContext');

    const calls: string[] = [];
    const deps = makeDeps(calls);
    const book: LegacyBook = { id: 7, isComic: true, filePath: '/books/a.epub' };
    await expect(recoverArchivedEpubLayout(deps, book, signature('/books/a.epub'))).resolves.toBe(false);
    // 连签名探测都不该发生：漫画在第一个判据就退出
    expect(calls).toEqual([]);
  });

  it('L24 扩展名不是 epub（大小写不敏感）→ 退出，不读容器', async () => {
    expect(KT).toContain('if (!source.isFile || !source.extension.equals("epub", true)) return@withContext');

    const calls: string[] = [];
    const deps = makeDeps(calls);
    const book: LegacyBook = { id: 9, isComic: false, filePath: '/books/a.txt' };
    await expect(
      recoverArchivedEpubLayout(deps, book, async () => ({ size: 10, modified: 1, isFile: true, extension: 'txt' })),
    ).resolves.toBe(false);
    expect(calls).toEqual([]);
  });

  it('L26-28 签名 = `size:mtime` 命中缓存即退出（`"epub:" + book.id` 作 key）', async () => {
    expect(KT).toContain('val signature = source.length().toString() + ":" + source.lastModified()');
    expect(KT).toContain('val cacheKey = "epub:" + book.id');
    expect(KT).toContain('if (prefs.getString(cacheKey, null) == signature) return@withContext');

    const calls: string[] = [];
    const deps = makeDeps(calls);
    deps.getCachedSignature = async (key) => {
      calls.push(`get:${key}`);
      return '1024:1700000000';
    };
    const book: LegacyBook = { id: 42, isComic: false, filePath: '/books/a.epub' };
    await expect(
      recoverArchivedEpubLayout(deps, book, async () => ({
        size: 1024,
        modified: 1_700_000_000,
        isFile: true,
        extension: 'EPUB',
      })),
    ).resolves.toBe(false);
    expect(calls).toEqual(['get:epub:42']);
  });

  it('L29-32 `hasChapterFormatting` 为真 → 写回签名再退出', async () => {
    expect(KT).toContain('if (dao.hasChapterFormatting(book.id)) {');
    expect(KT).toContain('prefs.edit().putString(cacheKey, signature).apply()');

    const calls: string[] = [];
    const deps = makeDeps(calls);
    const book: LegacyBook = { id: 5, isComic: false, filePath: '/books/a.epub' };
    await expect(
      recoverArchivedEpubLayout(deps, book, async () => ({ size: 8, modified: 9, isFile: true, extension: 'epub' })),
    ).resolves.toBe(false);
    expect(calls).toEqual(['get:epub:5', 'has:5', 'put:epub:5=8:9']);
  });

  it('L34-40 容器/manifest 缺一个就整本放弃（宁可不补，也不错位）', async () => {
    expect(KT).toContain('ZipFile(source).use { zip ->');

    const calls: string[] = [];
    const deps = makeDeps(calls, { alreadyFormatted: false });
    deps.readZipEntry = async (path: string) => {
      calls.push(`read:${path}`);
      return null;
    };
    const book: LegacyBook = { id: 1, isComic: false, filePath: '/books/a.epub' };
    await expect(
      recoverArchivedEpubLayout(deps, book, async () => ({ size: 1, modified: 1, isFile: true, extension: 'epub' })),
    ).resolves.toBe(false);
    expect(calls).toContain('read:META-INF/container.xml');
  });
});

describe('LegacyEpubLayout.kt:16 常量（条目上限与批量落库）', () => {
  it('单条目 2 MiB（L35 `cap: Int = 2 * 1024 * 1024`）与 12 章落一次库', () => {
    expect(KT).toContain('fun read(path: String, cap: Int = 2 * 1024 * 1024): String?');
    expect(KT).toContain('if (pending.size >= 12) applyBatch()');

    expect(LEGACY_ENTRY_CAP).toBe(2 * 1024 * 1024);
    expect(LEGACY_LAYOUT_BATCH).toBe(12);
    // 样式表与容器各有更小的上限，端口必须都小于单条目上限
    expect(LEGACY_STYLESHEET_CAP).toBeLessThan(LEGACY_ENTRY_CAP);
    expect(LEGACY_CONTAINER_CAP).toBeLessThan(LEGACY_STYLESHEET_CAP);
  });
});

describe('LegacyEpubLayout.kt:100 `transferBookStyles`', () => {
  it('L101 两段完全相同时原样返回（不做任何映射）', () => {
    expect(KT).toContain('if (fresh == existing) return styles');

    const styles = [span(0, 3), span(4, 8)];
    expect(transferBookStyles('abc defg', 'abc defg', styles)).toEqual(styles);
  });

  it('L112 可见字符数不同 → 返回 null（整本放弃，不是尽力对齐）', () => {
    expect(KT).toContain('if (from.size != to.size || from.indices.any { fresh[from[it]] != existing[to[it]] }) return null');

    expect(transferBookStyles('abcd', 'abc', [span(0, 2)])).toBeNull();
  });

  it('L112 可见字符内容不同 → 返回 null', () => {
    expect(
      transferBookStyles('abcd', 'abce', [span(0, 2)]),
    ).toBeNull();
  });

  it('L102-109 `[IMG:…]` 整段不参与比对（位置一致但内容不同也能对齐）', () => {
    expect(KT).toContain('val images = Regex("""\\[IMG:[^]]+]""").findAll(text).map { it.range }.iterator()');

    // 图片 token 内容不同，但可见字符序列（"abcd"）一致 → 应当成功对齐
    const token = '[IMG:x/1.jpg|10|20]';
    const fresh = `ab${token}cd`;
    const existing = 'ab[IMG:y/2.png|30|40]cd';
    const afterToken = 2 + token.length;
    expect(visibleIndices(fresh)).toEqual([0, 1, afterToken, afterToken + 1]);
    const aligned = transferBookStyles(fresh, existing, [span(0, 2)]);
    expect(aligned).not.toBeNull();
    expect(aligned).toEqual([span(0, 2)]);
  });

  it('L113 nextIndex 用 binarySearch 插入点：样式落在两字符之间时收进最后一个可见字符', () => {
    expect(KT).toContain('fun nextIndex(offset: Int): Int = from.binarySearch(offset).let { if (it >= 0) it else -it - 1 }');

    // fresh: "a b c"（可见下标 0,2,4）；existing: "a   b   c"（可见下标 0,4,8）
    // 样式 [0,3)：start = nextIndex(0) = 0；nextIndex(3) 找不到 → 插入点 2 → end = 2-1 = 1
    //   即「3 落在 b(下标 2) 与 c(下标 4) 之间，收进最后一个仍在区间内的可见字符 b」
    //   映回 existing：to[0]=0、to[1]=4 → [start, end) = [0, 5)
    const aligned = transferBookStyles('a b c', 'a   b   c', [span(0, 3)]);
    expect(aligned).toEqual([span(0, 5)]);
  });

  it('L114-119 越界样式被丢弃，不出空段', () => {
    expect(KT).toContain('if (end < start || start !in to.indices) null');

    const aligned = transferBookStyles('abc', 'abc  ', [span(10, 20)]);
    expect(aligned).toEqual([]);
  });
});

/* ─────────────────────────── 夹具 ─────────────────────────── */

function signature(path: string) {
  return async (p: string): Promise<{ size: number; modified: number; isFile: boolean; extension: string } | null> =>
    p === path ? { size: 8, modified: 9, isFile: true, extension: 'epub' } : null;
}

function makeDeps(calls: string[], options: { alreadyFormatted?: boolean } = {}): LegacyLayoutDeps {
  const rows: ChapterRow[] = [];
  return {
    readZipEntry: async (path: string) => {
      calls.push(`read:${path}`);
      return null;
    },
    hasChapterFormatting: async (bookId: number) => {
      calls.push(`has:${String(bookId)}`);
      return options.alreadyFormatted !== false;
    },
    getChaptersByOrders: async () => rows,
    setChapterFormatting: async () => {},
    getCachedSignature: async (key: string) => {
      calls.push(`get:${key}`);
      return null;
    },
    putCachedSignature: async (key: string, value: string) => {
      calls.push(`put:${key}=${value}`);
    },
    readBookHtml: () => ({ text: '', spans: [], writingMode: null }),
    extractCleanText: () => '',
  };
}
