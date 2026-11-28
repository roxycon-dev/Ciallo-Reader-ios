/**
 * Android 1.6.9 `ComicLocalImporter.kt:281-288` —— 章节下载完成后的**封面升级**：
 *
 * ```kotlin
 * val coverDir = File(context.filesDir, "comic_covers")
 * if (!coverDir.exists()) coverDir.mkdirs()
 * val coverFile = File(coverDir, "cover_${java.util.UUID.randomUUID()}.jpg")
 * pendingCover = coverFile
 * val firstPage = pageFiles.first()
 * val sourceCover = DownloadedCover.betterImage(context, book.cover, firstPage, book.sourceId, coverHeaders)
 * if (sourceCover == null) firstPage.copyTo(coverFile, overwrite = true)
 * else coverFile.writeBytes(sourceCover)
 * ```
 *
 * 这份测试只锁「下载入口真正接上了 `findBetterDownloadedCover`」这层集成：
 *   · **首屏永远是有效回落** —— 没有封面 URL / 候选不更好 / 候选取不到，封面都逐字节等于第一页；
 *   · 更好的候选**才**替换，且请求走的是导入器已有的**已批准源媒体通道**（`deps.http`），
 *     带 `coverHeaders`（`ComicDownloadWorker.kt:47` 的 `source.getCoverHeaders`）；
 *   · 封面失败**不**打断下载（事务/回滚与既有一致：插入失败时暂存封面被清掉）。
 *
 * 解码器与网络都是注入的假实现，所以这里没有真网络也没有真解码。
 */
import { describe, expect, it, vi } from 'vitest';

import { importComicChapter, type ComicChapterImportDeps } from '../../src/core/library/libraryComicLocalImporter';
import type { SearchBook } from '../../src/core/source/searchBook';
import type { HttpRequest, HttpResponse } from '../../src/platform/interfaces';

/**
 * 只有 24 字节的 PNG 头 —— `probeImageSize` 的 `probePng` 只读 signature + IHDR 尺寸，
 * 正好给出确定可断言的 `width/height`（封面比较用的是 `min(w, h*7/10)`）。
 */
function png(width: number, height: number, tag = 0): Uint8Array {
  const bytes = new Uint8Array(28);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  // 标记位放在 IHDR 之后（24 起），不能落进 width/height 的四个字节里。
  bytes[24] = tag;
  return bytes;
}

/** 第一页：`min(600, 800*7/10) = 560` 宽 —— 也是「本地已有封面」。 */
const FIRST_PAGE = png(600, 800, 1);
/** 更好：`min(1200, 900*7/10) = 630 > 560`。 */
const WIDER_COVER = png(1200, 900, 2);
/** 不更好：同样 560 宽（`downloadedCoverIsBetter` 要求严格更宽）。 */
const SAME_WIDTH_COVER = png(600, 800, 3);

const MANGA_512 = 'https://uploads.mangadex.org/covers/a/b.512.jpg';
const MANGA_ORIGINAL = 'https://uploads.mangadex.org/covers/a/b';

function book(overrides: Partial<SearchBook> = {}): SearchBook {
  return {
    id: 'b1',
    sourceId: 'mangadex',
    title: '漫画',
    author: '作者',
    cover: MANGA_512,
    description: null,
    format: 'comic',
    language: null,
    comicId: null,
    size: null,
    downloadUrl: null,
    eapiId: null,
    eapiHash: null,
    novelInfo: null,
    comicInfo: null,
    ...overrides,
  } as SearchBook;
}

interface CoverCall {
  url: string;
  headers: Record<string, string> | undefined;
  maxResponseBytes: number | undefined;
  signal: AbortSignal | undefined;
}

interface FixtureOptions {
  /** 每次封面请求的应答；`'throw'` 表示网络失败。 */
  coverReply?: (url: string) => Uint8Array | null | 'throw';
  /** 注入 `coverHeaders`（`ComicDownloadWorker.kt:47`）。 */
  coverHeaders?: (url: string) => Promise<Record<string, string>>;
  /** 让书架插入失败，用来验证 `pendingCover` 的回滚。 */
  insertFails?: boolean;
  bookOverrides?: Partial<SearchBook>;
}

function fixture(options: FixtureOptions = {}) {
  const stored = new Map<string, Uint8Array>();
  const coverCalls: CoverCall[] = [];
  const reply = options.coverReply ?? (() => WIDER_COVER);
  const deps: ComicChapterImportDeps = {
    crypto: { decryptAesCbc: () => Promise.reject(new Error('测试不应触发 AES 解密')) },
    http: {
      request: async (request): Promise<HttpResponse> => {
        coverCalls.push({
          url: request.url,
          headers: request.headers,
          maxResponseBytes: request.maxResponseBytes,
          signal: request.signal,
        });
        const answer = reply(request.url);
        if (answer === 'throw') throw new Error('socket closed');
        return {
          status: answer === null ? 404 : 200,
          headers: {},
          body: answer ?? new Uint8Array(0),
          url: request.url,
        };
      },
    },
    fs: {
      readFile: async (p: string) => stored.get(p) ?? new Uint8Array(),
      writeFile: async (p: string, d: Uint8Array) => {
        stored.set(p, d);
      },
      exists: async (p: string) => stored.has(p),
      delete: async (p: string) => {
        stored.delete(p);
      },
      list: async (p: string) => [...stored.keys()].filter((k) => k.startsWith(`${p}/`)),
    },
    bookDao: {
      getBookByFilePath: async () => null,
      insertBookWithChapters: async (inserted) => {
        if (options.insertFails === true) throw new Error('insert failed');
        return inserted;
      },
    },
    cookieHeader: () => '',
    // 两页都走 `file:` 本地缓存分支：`deps.http` 就只被封面用到，断言才干净。
    copyLocalFile: async (fileUrl: string, toPath: string) => {
      stored.set(toPath, fileUrl.includes('2.png') ? png(600, 800, 9) : FIRST_PAGE);
    },
    randomId: () => '00000000-0000-4000-8000-000000000000',
    now: () => 1_700_000_000_000,
  };
  return { deps, stored, coverCalls };
}

const CHAPTER = { id: 'c1', title: '第1话', volume: null, order: 0, external: false, externalUrl: null };

const COVER_PATH = 'comic_covers/cover_00000000-0000-4000-8000-000000000000.jpg';

describe('ComicLocalImporter.kt:281-288 —— 封面升级接进下载入口', () => {
  it('候选严格更宽时写入源封面，且请求走导入器自己的已批准源通道', async () => {
    const coverHeaders = async (): Promise<Record<string, string>> => ({
      Referer: 'https://mangadex.org/',
    });
    const { deps, stored, coverCalls } = fixture({ coverHeaders });
    const result = await importComicChapter({
      ...deps,
      book: book(),
      chapter: CHAPTER,
      coverHeaders,
      imageUrls: ['file:///cache/1.png', 'file:///cache/2.png'],
      onProgress: () => {},
    } as never);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.book.coverUri).toBe(COVER_PATH);
    // MangaDex 的 `.512.jpg` 先去后缀取原图（`downloadedCoverCandidates`），
    // 原图严格更宽 → 立刻采纳，不再请求第二个候选。
    expect(coverCalls.map((it) => it.url)).toEqual([MANGA_ORIGINAL]);
    expect(coverCalls[0]?.headers).toEqual({ Referer: 'https://mangadex.org/' });
    // Kotlin `readImportBytes(12 * 1024 * 1024)`。
    expect(coverCalls[0]?.maxResponseBytes).toBe(12 * 1024 * 1024);
    expect(stored.get(COVER_PATH)).toEqual(WIDER_COVER);
    // 页面本身不受影响。
    expect(stored.get('comics_1700000000000/img_0001.png')).toEqual(FIRST_PAGE);
  });

  it('候选不比第一页更好时，封面逐字节保留第一页', async () => {
    const { deps, stored } = fixture({ coverReply: () => SAME_WIDTH_COVER });
    const result = await importComicChapter({
      ...deps,
      book: book(),
      chapter: CHAPTER,
      imageUrls: ['file:///cache/1.png', 'file:///cache/2.png'],
      onProgress: () => {},
    } as never);

    expect(result.ok).toBe(true);
    expect(stored.get(COVER_PATH)).toEqual(FIRST_PAGE);
  });

  it('封面请求失败（网络异常 / 非 2xx / 空 body）不打断下载，封面回落第一页', async () => {
    for (const coverReply of [() => 'throw' as const, () => null, () => new Uint8Array(0)]) {
      const { deps, stored } = fixture({ coverReply });
      const result = await importComicChapter({
        ...deps,
        book: book(),
        chapter: CHAPTER,
        imageUrls: ['file:///cache/1.png'],
        onProgress: () => {},
      } as never);
      expect(result.ok).toBe(true);
      expect(stored.get(COVER_PATH)).toEqual(FIRST_PAGE);
    }
  });

  it('没有远程封面 URL 时一次封面请求都不发', async () => {
    const { deps, stored, coverCalls } = fixture();
    const result = await importComicChapter({
      ...deps,
      book: book({ cover: null }),
      chapter: CHAPTER,
      imageUrls: ['file:///cache/1.png'],
      onProgress: () => {},
    } as never);

    expect(result.ok).toBe(true);
    expect(coverCalls).toEqual([]);
    expect(stored.get(COVER_PATH)).toEqual(FIRST_PAGE);
  });

  it('书架插入失败时暂存封面被删除（不留下孤儿封面）', async () => {
    const { deps, stored } = fixture({ insertFails: true });
    const result = await importComicChapter({
      ...deps,
      book: book(),
      chapter: CHAPTER,
      imageUrls: ['file:///cache/1.png'],
      onProgress: () => {},
    } as never);

    expect(result.ok).toBe(false);
    expect(stored.has(COVER_PATH)).toBe(false);
  });

  it('父取消会传到封面请求的 signal 上（不留悬挂请求）', async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const { deps } = fixture();
    const answer = new Promise<Uint8Array | null>(() => {});
    const pending = importComicChapter({
      ...deps,
      http: {
        request: (request: HttpRequest) => {
          seen = request.signal;
          return answer.then(() => ({
            status: 200,
            headers: {},
            body: WIDER_COVER,
            url: request.url,
          }));
        },
      },
      book: book(),
      chapter: CHAPTER,
      signal: controller.signal,
      imageUrls: ['file:///cache/1.png'],
      onProgress: () => {},
    } as never);
    await vi.waitFor(() => expect(seen).toBeDefined());
    expect(seen?.aborted).toBe(false);
    controller.abort();
    // 父取消立刻反映到封面请求上；封面阶段既不写封面也不吞掉这次取消。
    expect(seen?.aborted).toBe(true);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
