/** Online-only Qidian adapter; Android QidianNovelSource.kt / PublisherNovelSource.kt. */
import { throwIfAborted } from '@core/download/abortable';
import type { HttpClient } from '@platform/interfaces';
import { createComicChapter, type ComicChapter } from '../comicChapter';
import { ComicSource } from '../comicSource';
import { resolveDetailLink } from '../detailLink';
import { createNovelInfo, type NovelInfo } from '../novelInfo';
import { createSearchBook, type SearchBook } from '../searchBook';
import { createSourceCapabilities } from '../sourceCapabilities';
import { ParseError, SourceException } from '../sourceException';
import { SourceResult, type SourceResult as Result } from '../sourceResult';
import { HtmlDataNode } from '../zlibrary/parser/htmlDocument';
import { GuestNovelTransport } from './guestNovelTransport';
import { parseHtmlDocument, type HtmlDocument } from './jsoup';
import { hasMissingNovelContent, validateNovelParts } from './novelParts';

const HOME = 'https://m.qidian.com/';
const SHARE_HOSTS = new Set(['m.qidian.com', 'www.qidian.com', 'book.qidian.com', 'qidian.com']);
const NOTICE = '仅显示可免费阅读的公开章节。';
type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ParseError('起点页面数据格式异常');
  return value as Fields;
}

function rows(value: unknown): Fields[] {
  if (!Array.isArray(value)) throw new ParseError('起点页面列表格式异常');
  return value.map(fields);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function numericId(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && /^[0-9]{1,20}$/.test(value)) return value;
  throw new ParseError('小说或章节标识无效');
}

function directBookId(query: string): string | null {
  let url: URL;
  try { url = new URL(query); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || !SHARE_HOSTS.has(url.host) || url.username || url.password) {
    throw new ParseError('小说地址不属于起点中文网');
  }
  return /^\/(?:book|info)\/([0-9]{1,20})(?:\/catalog)?\/?$/.exec(url.pathname)?.[1]
    ?? /^\/chapter\/([0-9]{1,20})\/(?:[0-9]+|catalog)\/?$/.exec(url.pathname)?.[1] ?? null;
}

function pageData(doc: HtmlDocument): Fields {
  // A script's data node is inert and absent from Element.text(); never execute site code.
  const node = doc.selectFirst('script#vite-plugin-ssr_pageContext')?.childNodes.find((n): n is HtmlDataNode => n instanceof HtmlDataNode);
  if (!node) throw new ParseError('起点未返回可用的页面数据');
  let payload: unknown;
  try { payload = JSON.parse(node.data); } catch { throw new ParseError('起点页面数据不完整'); }
  const context = fields(fields(payload).pageContext);
  return fields(fields(context.pageProps).pageData);
}

export class QidianNovelSource extends ComicSource {
  readonly id = 'qidian';
  readonly name = '起点中文网';
  readonly capabilities = createSourceCapabilities({ supportOnlineText: true, supportDownload: false });
  private readonly transport: GuestNovelTransport;

  constructor(options: { client: HttpClient }) {
    super();
    this.transport = new GuestNovelTransport(options.client, HOME, this.name);
  }

  private async result<T>(block: () => Promise<T>, signal?: AbortSignal): Promise<Result<T>> {
    try {
      throwIfAborted(signal);
      const value = await block();
      throwIfAborted(signal);
      return SourceResult.Success(value);
    } catch (error) {
      throwIfAborted(signal);
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return SourceResult.Error(error instanceof SourceException ? error : new ParseError('起点页面读取失败'));
    }
  }

  private async page(url: string, signal?: AbortSignal) {
    const doc = parseHtmlDocument(await this.transport.html(url, false, signal));
    return { doc, data: pageData(doc) };
  }

  private book(id: string, title: string, author: string, cover: string, info: Partial<NovelInfo>): SearchBook {
    if (!title) throw new ParseError('起点未返回书名');
    return createSearchBook({
      id, title, author, sourceId: this.id, cover: resolveDetailLink(cover, HOME),
      format: '', language: '中文', description: info.synopsis ?? null,
      novelInfo: createNovelInfo({ ...info, notice: NOTICE }),
    });
  }

  override async getShareUrl(id: string) { return HOME + 'book/' + numericId(id) + '/'; }
  override async getCoverHeaders() { return { Referer: HOME }; }

  async search(keyword: string, signal?: AbortSignal) {
    return this.result(async () => {
      const query = keyword.trim();
      if (!query) return [];
      const direct = directBookId(query);
      if (direct) return [await this.detail(direct, signal)];
      const url = new URL('search/', HOME);
      url.searchParams.set('kw', query);
      const { data } = await this.page(url.href, signal);
      const found = new Map<string, SearchBook>();
      for (const item of rows(fields(data.bookInfo).records)) {
        const title = text(item.bName);
        if (!title || !text(item.bid)) continue;
        const id = numericId(item.bid);
        if (!found.has(id)) found.set(id, this.book(id, title, text(item.bAuth), text(item.imgUrl), {
          synopsis: text(item.desc), status: text(item.state), category: text(item.subCateName), wordCount: text(item.cnt),
        }));
      }
      return [...found.values()];
    }, signal);
  }

  async getDetail(id: string, signal?: AbortSignal) {
    return this.result(() => this.detail(id, signal), signal);
  }

  private async detail(id: string, signal?: AbortSignal) {
    const { doc, data } = await this.page(await this.getShareUrl(id), signal);
    const info = fields(data.bookInfo);
    if (info.bookId !== undefined && numericId(info.bookId) !== id) throw new ParseError('起点详情与作品不匹配');
    const meta = (key: string) => doc.selectFirst('meta[property="' + key + '"]')?.attr('content').trim() ?? '';
    return this.book(id, meta('og:novel:book_name'), meta('og:novel:author'), meta('og:image'), {
      synopsis: meta('og:description'), status: meta('og:novel:status'), category: meta('og:novel:category'),
      wordCount: text(info.showWordsCnt), updatedAt: meta('og:novel:update_time'),
    });
  }

  async getChapters(id: string, signal?: AbortSignal) {
    return this.result(async () => {
      const { data } = await this.page((await this.getShareUrl(id)) + 'catalog/', signal);
      if (numericId(data.bookId) !== id) throw new ParseError('起点目录与作品不匹配');
      const seen = new Set<string>();
      const chapters: ComicChapter[] = [];
      for (const volume of rows(data.vs)) {
        for (const row of rows(volume.cs)) {
          const chapter = numericId(row.id);
          if (seen.has(chapter)) throw new ParseError('起点目录含重复章节');
          seen.add(chapter);
          // Count the complete response, but never expose a locked/unknown entry, even as a preview.
          if (row.sS !== 1 && row.sS !== '1') continue;
          const title = text(row.cN);
          if (!title) throw new ParseError('起点章节标题为空');
          chapters.push(createComicChapter({
            id: id + '/' + chapter, title, volume: text(volume.vN) || null, order: chapters.length,
          }));
        }
      }
      if (String(seen.size) !== numericId(data.chapterTotalCnt)) throw new ParseError('起点返回的目录不完整，请稍后重试');
      return chapters;
    }, signal);
  }

  override async getChapterText(id: string, signal?: AbortSignal) {
    return this.result(async () => {
      const match = /^([0-9]{1,20})\/([0-9]{1,20})$/.exec(id);
      if (!match) throw new ParseError('章节标识无效');
      const { doc, data } = await this.page(HOME + 'chapter/' + id + '/', signal);
      const info = fields(data.chapterInfo);
      const owner = data.bookInfo === undefined ? undefined : fields(data.bookInfo).bookId;
      if (numericId(info.chapterId) !== match[2] || (owner !== undefined && numericId(owner) !== match[1])) {
        throw new ParseError('起点正文与所选章节不匹配');
      }
      // Do not trust an old catalog, a deep link, a paid preview or a missing price.
      if (info.price !== 0 && info.price !== '0') throw new ParseError('此章非公开免费正文');
      const paragraphs = doc.select('#c-' + match[2] + ' p').map((p) => p.text().trim()).filter(Boolean);
      const content = paragraphs.join('\n\n');
      if (!content || hasMissingNovelContent(content) || /内容加载中|內容加載中|购买本章|订阅本章/.test(content)) {
        throw new ParseError('起点未返回可读正文');
      }
      validateNovelParts([{ kind: 'text', value: content }]);
      return content;
    }, signal);
  }

  async getDownloadInfo() { return SourceResult.Error(new ParseError('此书源提供在线目录和阅读')); }
  async getChapterImages() { return SourceResult.Error(new ParseError('此书源仅提供小说')); }
  async login() { return SourceResult.Success(false); }
  async logout() {}
  async isLoggedIn() { return false; }
}
