/**
 * Android `com.example.source.impl.IxdzsSource.kt` (112 lines, 109 non-blank)
 * → `src/core/source/impl/ixdzsSource.ts`.
 *
 * Kotlin → TS mapping (line numbers refer to the Kotlin file):
 *   1-19     package/imports                   → header + imports
 *   21       class KDoc "Search and download links from the site's public guest-facing HTML." (verbatim)
 *   22-26    class + id/name/capabilities     → ctor + fields
 *   27-32    http client (SharedHttpTransport + JsSourceProxy.failoverClient)
 *                                            → injected `http` (HttpClient); failover factory optional
 *   33-35    Detail data class / LruCache(16) / Mutex
 *                                            → IxdzsDetail interface / LruCache(16) / AsyncMutex
 *   37-40    bookUrl()                        → bookUrl()
 *   41-50    page()                           → page()
 *   51-75    detail()                         → detail()
 *   76-82    result()                         → result()
 *   83-101   search()                         → search()
 *   102      getDetail()                      → getDetail()
 *   103      refreshNovelDetail()             → refreshNovelDetail()
 *   104-108  getDownloadInfo()                → getDownloadInfo()
 *   109      login()                          → login()
 *   110      logout()                         → logout()
 *   111      isLoggedIn()                     → isLoggedIn()
 *
 * Skipped lines / adaptations:
 *   - `context: Context` ctor parameter (line 22) — only used to build the
 *     failover client; replaced by the injected `failover` factory. Not stored.
 *   - `baseUrl: HttpUrl` → `baseUrl: string` (WHATWG `URL` inside helpers).
 *     `HttpUrl.newBuilder().addPathSegment("read").addPathSegment(bookId)
 *     .addPathSegment("")` (trailing slash) → `buildUrl(base, ['read', bookId, ''])`.
 *   - `require(cond) { msg }` → `throw new Error(msg)` with identical text.
 *   - `SystemClock.elapsedRealtime()` → `elapsedRealtime()` (`performance.now()`).
 *   - `doc.selectFirst(...)!!` (line 60, would NPE) → explicit null check that
 *     throws `未找到小说详情，站点可能暂时不可用`; the Kotlin NPE message is not
 *     reproduced because it is not user-facing text.
 *   - `doc.selectFirst(".n-text")!!` (line 61) → the NPE carries **no** message, so
 *     on this side it throws `ParseError('网文页面解析失败')` — the string
 *     `result()`'s `catch (e: Exception) { e.message ?: "网文页面解析失败" }`
 *     produces on Android.
 *   - Resolve regular and lazy-loaded images against the page URL, keeping the
 *     cover nullable when the site provides no matching thumbnail.
 *   - `readImportBytes(2 * 1024 * 1024)` (line 47) → the shared
 *     `executeSourceRequest(..., { maxBytes: MAX_SOURCE_BODY_BYTES })` bound.
 *   - `withContext(Dispatchers.IO)` dropped (JS has no thread switch).
 *   - `catch (e: CancellationException) { throw e }` — a JS promise abort is
 *     already a rejection; the guard becomes a rethrow of the original error.
 *   - `java.io.IOException` → `SourceNetworkError` (the transport throws it).
 */

import { ComicSource } from '../comicSource';
import { createComicChapter, type ComicChapter } from '../comicChapter';
import { extractNovelParts } from './novelParts';
import { requirePublicChapter } from './publicChapterAccess';
import { publicText, requireFree, row } from './publicNovelRequest';
import { throwIfAborted } from '@core/download/abortable';
import { createNovelInfo } from '../novelInfo';
import { createDownloadInfo } from '../downloadInfo';
import type { DownloadInfo } from '../downloadInfo';
import type { LoginCredential } from '../loginCredential';
import { createSearchBook } from '../searchBook';
import type { SearchBook } from '../searchBook';
import { createSourceCapabilities } from '../sourceCapabilities';
import type { SourceCapabilities } from '../sourceCapabilities';
import { LoginRequired, NetworkError, ParseError, SourceException } from '../sourceException';
import { SourceResult } from '../sourceResult';
import type { SourceResult as SourceResultType } from '../sourceResult';
import { parseHtmlDocument } from './jsoup';
import type { HtmlDocument } from './jsoup';
import { HtmlNovelDiscovery, novelCardCover } from './htmlNovelDiscovery';
import { sourceResponseText, sourceResponseProblem } from './guestNovelTransport';
import type { DiscoverQuery } from '@core/discover/models';
import {
  AsyncMutex,
  LruCache,
  MAX_SOURCE_BODY_BYTES,
  SourceNetworkError,
  buildUrl,
  elapsedRealtime,
  executeSourceRequest,
  isSuccessful,
  resolveHttpClient,
  resolveUrl,
} from './sourceHttp';
import type { FailoverClientFactory, HttpClient } from './sourceHttp';

/** Kotlin `private data class Detail(val at: Long, val book: SearchBook, val download: String)`. */
interface IxdzsDetail {
  readonly at: number;
  readonly book: SearchBook;
  readonly download: string;
}

/** Search and download links from the site's public guest-facing HTML. */
/**
 * Kotlin `IxdzsSource.kt:52 val ua = "EASYREADER/1.6 (+Android Reader)"`。
 *
 * 非浏览器 UA 是**功能前提**：2026-11-20 实测 ixdzs8.com 的 Tengine WAF 把
 * Chrome / Mozilla UA 一律 403，只用非浏览器 UA 才返回 200。
 */
export const IXDZS_USER_AGENT = 'EASYREADER/1.6 (+Android Reader)';
/** Kotlin `IxdzsSource.kt:53 val cnCookie = "__cn_v=ix26_k7m9p3w8"`（站点 JS 门固定写死）。 */
export const IXDZS_CN_COOKIE = '__cn_v=ix26_k7m9p3w8';


export class IxdzsSource extends ComicSource {
  readonly id = 'ixdzs8';
  readonly name = '爱下电子书';
  readonly capabilities: SourceCapabilities = createSourceCapabilities({ supportEbook: true, supportOnlineText: true });

  private readonly baseUrl: string;
  private readonly http: HttpClient;
  private readonly discovery: HtmlNovelDiscovery;
  /** Kotlin `private data class Detail(val at: Long, val book: SearchBook, val download: String)`. */
  private readonly cache: LruCache<string, IxdzsDetail>;
  private readonly mutex = new AsyncMutex();


  constructor(
    options: {
      baseUrl?: string;
      client?: HttpClient | null;
      failover?: FailoverClientFactory;
    } = {},
  ) {
    super();
    this.baseUrl = options.baseUrl ?? 'https://ixdzs8.com/';
    this.http = resolveHttpClient(options.client ?? null, options.failover);
    this.cache = new LruCache<string, IxdzsDetail>(16);
    this.discovery = new HtmlNovelDiscovery(this.id, this.baseUrl, async (url, signal) => (await this.page(url, signal)).doc,
      (raw) => { const url = new URL(raw); return url.origin === new URL(this.baseUrl).origin ? /^\/read\/([1-9][0-9]{0,8})\/$/.exec(url.pathname)?.[1] ?? null : null; }, 'txt');
  }

  private bookUrl(bookId: string): string {
    if (!/^[1-9][0-9]{0,8}$/.test(bookId)) {
      throw new Error('无效的网文书籍标识');
    }
    return buildUrl(this.baseUrl, ['read', bookId, '']);
  }

  /**
   * Kotlin `IxdzsSource.kt:32 override suspend fun getCoverHeaders(url: String) =
   * mapOf("Referer" to baseUrl.toString())`。
   *
   * 封面直链必须带站内 Referer：站点对裸 Referer / 空 Referer 的封面请求返回 403，
   * 表现是「书能搜到但封面全是占位图」。
   */
  override async getCoverHeaders(_url: string): Promise<Record<string, string>> {
    return { Referer: this.baseUrl };
  }

  /**
   * Kotlin L42-50 `page(url)` → `Jsoup.parse(html, url.toString())`.
   *
   * The document's **base URI** is the page URL, which the shared HTML engine does
   * not carry, so it is returned next to the parsed document for `absUrl` use
   * (jsoup resolves relative attributes against it).
   */
  private async page(url: string, signal?: AbortSignal): Promise<{ doc: HtmlDocument; baseUrl: string }> {
    // Kotlin L47 `response.body?.byteStream()?.use { it.readImportBytes(2 * 1024 * 1024) }`
    // — the shared request helper applies that bound (an over-limit body throws
    // `压缩包解压体积超过安全上限`, which `result()`'s generic arm maps to
    // `ParseError`, exactly like Kotlin's `IllegalArgumentException`).
    const response = await executeSourceRequest(this.http, url, {
      headers: {
        Referer: this.baseUrl,
        Cookie: IXDZS_CN_COOKIE,
        'User-Agent': IXDZS_USER_AGENT,
      },
      maxBytes: MAX_SOURCE_BODY_BYTES,
      ...(signal ? { signal } : {}),
    });
    if (!isSuccessful(response)) {
      throw new NetworkError(`爱下电子书返回 HTTP ${response.status}`);
    }
    if (response.body.byteLength === 0) {
      throw new ParseError('网文源返回空页面');
    }
    const html = sourceResponseText(response.body, response.headers), problem = sourceResponseProblem(html);
    // Kotlin L64-65 / L70：站点 JS 尚未跑完时给的是这个占位标题，按「未就绪」处理
    if (/<title>Loading\.\.\.<\/title>/i.test(html)) {
      throw new ParseError('爱下电子书页面未就绪（Cookie 门），请稍后重试');
    }
    if (problem) throw new ParseError(problem);
    return { doc: parseHtmlDocument(html), baseUrl: url };
  }

  private async detail(bookId: string, fresh = false, signal?: AbortSignal): Promise<IxdzsDetail> {
    return this.mutex.withLock(async () => {
      const cached = this.cache.get(bookId);
      if (cached !== undefined && !fresh && elapsedRealtime() - cached.at < 60_000) {
        return cached;
      }
      const { doc, baseUrl } = await this.page(this.bookUrl(bookId), signal);
      const title = doc.selectFirst('.novel h1')?.text() ?? '';
      if (title.trim() === '') {
        throw new Error('未找到小说详情，站点可能暂时不可用');
      }
      const downloadLink = doc
        .select('.n-btn a[href]')
        .find((it) => it.text().includes('TXT下载'));
      const downloadAbs = downloadLink == null ? null : resolveUrl(this.baseUrl, downloadLink.attr('href'));
      if (downloadAbs == null) {
        throw new ParseError('本书未提供 TXT 下载');
      }
      const download = new URL(downloadAbs);
      if (
        download.protocol !== 'https:' ||
        !(
          /^down[0-9]+\.ixdzs8\.com$/.test(download.hostname) ||
          download.hostname === new URL(this.baseUrl).hostname
        )
      ) {
        throw new Error('网文下载地址异常');
      }
      const info = doc.selectFirst('.n-text');
      if (info == null) {
        // Kotlin L61 `doc.selectFirst(".n-text")!!` — the NPE carries no message, so
        // `result()`'s `catch (e: Exception)` falls back to `e.message ?: "网文页面解析失败"`.
        throw new ParseError('网文页面解析失败');
      }
      const latest = info.select('p').find((it) => it.text().startsWith('最新:'))?.text() ?? '';
      const updated = info.select('p').find((it) => it.text().startsWith('更新:'))?.text() ?? '';
      const intro = doc.selectFirst('#intro')?.text();
      const book = createSearchBook({
        id: bookId,
        sourceId: this.id,
        title,
        author: info.selectFirst('.bauthor')?.text() ?? '',
        cover: novelCardCover(doc.selectFirst('.n-img'), baseUrl),
        format: 'txt',
        language: '中文',
        description:
          '中文网文，TXT 下载到书架阅读。原站下载包可能缺章或更新滞后。\n' +
          `${latest}\n${updated}\n\n` +
          (intro ?? ''),
        novelInfo: createNovelInfo({
          synopsis: intro ?? null,
          status: info.selectFirst('.lz')?.text() ?? null,
          category: info.selectFirst('.nsort')?.text() ?? null,
          wordCount: info.selectFirst('.nsize')?.text() ?? null,
          latestChapter: afterPrefix(latest, '最新:'),
          updatedAt: afterPrefix(updated, '更新:'),
          tags: doc.select('.tags a').map((it) => it.text()),
          translation: '中文网文',
          notice:
            '原站下载包可能缺章或更新滞后；标称最新章节不代表下载包已有完整正文。',
        }),
      });
      const detailValue: IxdzsDetail = {
        at: elapsedRealtime(),
        book,
        download: download.toString(),
      };
      this.cache.put(bookId, detailValue);
      return detailValue;
    });
  }

  private async result<T>(block: () => Promise<T>, signal?: AbortSignal): Promise<SourceResultType<T>> {
    try {
      throwIfAborted(signal);
      const result = await block();
      throwIfAborted(signal);
      return SourceResult.Success(result);
    } catch (e) {
      throwIfAborted(signal);
      if (e && typeof e === 'object' && 'name' in e && e.name === 'AbortError') throw e;
      if (e instanceof SourceException) return SourceResult.Error(e);
      if (e instanceof SourceNetworkError) {
        return SourceResult.Error(new NetworkError('网文源连接失败，请稍后重试', e));
      }
      if (e instanceof Error) return SourceResult.Error(new ParseError(e.message));
      return SourceResult.Error(new ParseError('网文页面解析失败'));
    }
  }

  async search(keyword: string, signal?: AbortSignal): Promise<SourceResultType<SearchBook[]>> {
    return this.result(async () => {
      if (keyword.trim() === '') return [];
      const url = buildUrl(this.baseUrl, ['bsearch'], [['q', keyword.trim()]]);
      const { doc, baseUrl } = await this.page(url, signal);
      const books: SearchBook[] = [];
      for (const info of doc.select('.l-info')) {
        const link = info.selectFirst('h3.bname a[href]');
        if (link == null) continue;
        const href = link.attr('href');
        const url2 = resolveUrl(this.baseUrl, href);
        if (url2 == null) continue;
        const bookUrl = new URL(url2);
        const match = /^\/read\/([1-9][0-9]{0,8})\/$/.exec(bookUrl.pathname);
        const bookId = match?.[1];
        if (bookId == null) continue;
        if (bookUrl.origin !== new URL(this.baseUrl).origin || bookUrl.username || bookUrl.password || link.text().trim() === '') {
          continue;
        }
        // A missing image does not justify climbing into the next result's parent list.
        const ownsLink = (raw: string): boolean => {
          const url = resolveUrl(baseUrl, raw);
          if (!url) return false;
          const parsed = new URL(url);
          return parsed.origin === bookUrl.origin && parsed.pathname === bookUrl.pathname && !parsed.username && !parsed.password;
        };
        let card = info;
        for (const parent of info.parents().slice(0, 2)) {
          if (parent.select('h3.bname a[href]').some((link) => !ownsLink(link.attr('href')))) break;
          card = parent;
          if (card.tagName === 'li') break;
        }
        books.push(
          createSearchBook({
            id: bookId,
            sourceId: this.id,
            title: link.text(),
            author: info.selectFirst('.bauthor')?.text() ?? '',
            cover: novelCardCover(card, baseUrl, ownsLink),
            format: 'txt',
            language: '中文',
            description:
              '中文网文，TXT 下载到书架阅读；原站下载包可能缺章或更新滞后。\n' +
              (info.selectFirst('.l-last')?.text() ?? '') +
              '\n\n' +
              (info.selectFirst('.l-p2')?.text() ?? ''),
            novelInfo: createNovelInfo({
              synopsis: info.selectFirst('.l-p2')?.text() ?? null,
              status: info.selectFirst('.lz')?.text() ?? null,
              category: info.selectFirst('.nsort')?.text() ?? null,
              latestChapter: info.selectFirst('.l-last a')?.text() ?? null,
              translation: '中文网文',
              notice: '原站下载包可能缺章或更新滞后。',
            }),
          }),
        );
      }
      const seen = new Set<string>();
      return books.filter((b) => {
        if (seen.has(b.id)) return false;
        seen.add(b.id);
        return true;
      });
    }, signal);
  }

  async getDetail(bookId: string, signal?: AbortSignal): Promise<SourceResultType<SearchBook>> {
    return this.result(async () => (await this.detail(bookId, false, signal)).book, signal);
  }

  override async getShareUrl(bookId: string) { return this.bookUrl(bookId); }
  override async discoverCatalog(_dynamic = false, signal?: AbortSignal) { return this.result(() => this.discovery.catalog(signal), signal); }
  override async discover(query: DiscoverQuery, signal?: AbortSignal) { return this.result(() => this.discovery.discover(query, signal), signal); }

  /** Kotlin `override suspend fun refreshNovelDetail(bookId)` (line 103). */
  async refreshNovelDetail(bookId: string): Promise<SourceResultType<SearchBook>> {
    return this.result(async () => (await this.detail(bookId, true)).book);
  }

  /** Public directory and text only. Do not replay cookies or solve site challenges. */
  async getChapters(bookId: string, signal?: AbortSignal) {
    return this.result(async () => {
      this.bookUrl(bookId);
      const { text } = await publicText(this.http, new URL('novel/clist/', this.baseUrl), signal, { form: 'bid=' + bookId, json: true });
      const data = row(JSON.parse(text));
      requireFree(data);
      const list = data['data'];
      if (data['rs'] !== 200 || !Array.isArray(list) || list.length > 30_000) throw new ParseError('爱下电子书目录不可用');
      let volume: string | null = null;
      const chapters = new Map<string, ComicChapter>();
      for (const entry of list) {
        const item = row(entry);
        requireFree(item);
        const title = String(item['title'] ?? '').trim();
        const order = String(item['ordernum'] ?? '');
        const type = String(item['ctype'] ?? '0');
        if (type === '1' || (type === '0' && (!order || order === '0'))) { volume = title || null; continue; }
        if (type !== '0' || !/^[1-9][0-9]{0,7}$/.test(order) || !title || ('bid' in item && String(item['bid']) !== bookId)) {
          throw new ParseError('爱下电子书目录格式异常');
        }
        const id = bookId + '/p' + order;
        if (!chapters.has(id)) chapters.set(id, createComicChapter({ id, title, volume, order: Number(order) }));
      }
      if (!chapters.size) throw new ParseError('爱下电子书目录为空');
      return [...chapters.values()].sort((a, b) => a.order - b.order);
    }, signal);
  }

  override async getChapterText(id: string, signal?: AbortSignal) {
    return this.result(async () => {
      if (!/^[1-9][0-9]{0,8}\/p[1-9][0-9]{0,7}$/.test(id)) throw new ParseError('爱下电子书章节标识无效');
      const url = new URL('read/' + id + '.html', this.baseUrl);
      const doc = parseHtmlDocument((await publicText(this.http, url, signal)).text);
      requirePublicChapter(doc);
      const root = doc.selectFirst('.page-content section, article section, section') ?? doc.selectFirst('article');
      if (!root) throw new ParseError('爱下电子书未返回正文');
      for (const node of root.select('.ad, .ads, h1, h2, h3')) node.remove();
      const text = extractNovelParts(root, url.href).flatMap((part) => part.kind === 'text' ? [part.value] : []).join('\n\n');
      if (!text) throw new ParseError('爱下电子书正文为空');
      return text;
    }, signal);
  }

  async getChapterImages() { return SourceResult.Error(new ParseError('请使用小说阅读器')); }

  async getDownloadInfo(bookId: string): Promise<SourceResultType<DownloadInfo>> {
    return this.result(async () => {
      const data = await this.detail(bookId);
      const filename = `${data.book.title.replace(/[\\/:*?"<>|]/g, '_')}.txt`;
      return createDownloadInfo({
        url: data.download,
        fileName: filename,
        format: 'txt',
        referer: this.baseUrl,
      });
    });
  }

  async login(_credential: LoginCredential): Promise<SourceResultType<boolean>> {
    return SourceResult.Success(true);
  }

  async logout(): Promise<void> {}

  async isLoggedIn(): Promise<boolean> {
    return true;
  }
}

/** Kotlin `value.removePrefix(prefix).takeIf(String::isNotBlank)`. */
function afterPrefix(value: string, prefix: string): string | null {
  const stripped = value.startsWith(prefix) ? value.slice(prefix.length) : value;
  return stripped.trim() !== '' ? stripped : null;
}

// `LoginRequired` is re-exported for parity with the Kotlin `import
// com.example.source.*` wildcard; IxdzsSource never raises it but the sealed
// hierarchy is part of the public error surface of the layer.
export { LoginRequired };
