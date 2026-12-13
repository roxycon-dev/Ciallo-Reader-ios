import type { HttpClient } from '@platform/interfaces';
import { createComicChapter, type ComicChapter } from '../comicChapter';
import { createSearchBook } from '../searchBook';
import { createNovelInfo } from '../novelInfo';
import { ParseError } from '../sourceException';
import { parseHtmlDocument, type HtmlElement } from './jsoup';
import { novelCoverUrl } from './htmlNovelDiscovery';
import { extractNovelParts, type NovelPart } from './novelParts';
import { requirePublicChapter } from './publicChapterAccess';
import { publicText } from './publicNovelRequest';
import { GuestEpubSource } from './guestEpubSource';

const sites = {
  sudugu: {
    name: '速读谷', host: 'www.sudugu.cc', search: '/modules/article/search.php',
    card: '#fengtui .item', link: 'h3 a[href]', author: '.itemtxt li', intro: '.itemtxt p',
    book: /^\/(\d+)\/$/, catalog: '#list', chapter: /^\/(\d+)\/(\d+)(?:_(\d+))?\.html$/, reader: 'div.con',
  },
  biquge_co: {
    name: '笔趣阁', host: 'www.biquge.com.co', search: '/search/',
    card: 'li.searchresult', link: 'a[href]', author: 'p:has(i.fa-user-circle-o)', intro: 'p.searchresult_p',
    book: /^\/book\/(\d+)\/$/, catalog: '#ul_all_chapters', chapter: /^\/read\/(\d+)\/(\d+)(?:_(\d+))?\.html$/, reader: 'article#article, article.content, #article',
  },
  dingdian888: {
    name: '顶点小说', host: 'www.dingdian888.com', search: '/s.php',
    card: 'li', link: 'span.name a[href]', author: 'span.zuo', intro: '.intro',
    book: /^\/xiaoshuo\/(\d+)\/$/, catalog: '.fen_4', chapter: /^\/zhangjie\/(\d+)\/(\d+)(?:_(\d+))?\.html$/, reader: '#txt',
  },
  xyuzhaiwu: {
    name: '御宅书屋', host: 'm.xyuzhaiwu10.com', search: '/s.php',
    card: '.fk li', link: 'a[href]', author: 'a[href]', intro: '.jj',
    book: /^\/book\/(\d+)\.html$/, catalog: '.lb', chapter: /^\/\d+\/(\d+)\/(\d+)(?:_(\d+))?\.html$/, reader: '#nr',
  },
};
type Site = keyof typeof sites;
const marker = '#ciallo-web-epub-v1';
const notice = '仅限公开免费章节；需要验证、登录或订阅时停止。';
const cleanAuthor = (name: string) => name.replace(/^作\s*者\s*[:：]\s*/, '').trim();

async function searchForm(site: Site, query: string): Promise<string> {
  if (site === 'xyuzhaiwu') {
    const { default: iconv } = await import('iconv-lite');
    const bytes = iconv.encode(query, 'gbk');
    if (iconv.decode(bytes, 'gbk') !== query) throw new ParseError('此书源不支持该搜索字符');
    const key = Array.from(bytes, (byte) => '%' + byte.toString(16).padStart(2, '0').toUpperCase()).join('');
    return 's=' + key + '&type=articlename';
  }
  const fields = new URLSearchParams();
  fields.set(site === 'dingdian888' ? 's' : 'searchkey', query);
  if (site === 'dingdian888') fields.set('submit', '');
  return fields.toString();
}

/** Android WebNovelSite: IDs are the original, site-bound book and chapter paths. */
export class WebNovelSource extends GuestEpubSource {
  private readonly site;
  private readonly home;
  readonly name;
  constructor(readonly id: Site, client: HttpClient) {
    super(client);
    this.site = sites[id];
    this.name = this.site.name;
    this.home = 'https://' + this.site.host;
  }
  private link(base: URL, href: string) {
    try {
      const url = new URL(href, base);
      if (url.origin === this.home && !url.username && !url.password && !url.hash && !url.search) return url;
    } catch { /* ignore unrelated navigation */ }
    return null;
  }
  private book(id: string) {
    if (!this.site.book.test(id)) throw new ParseError('小说标识无效');
    return new URL(id, this.home);
  }
  override async getShareUrl(id: string) { return this.book(id).href; }
  override async getCoverHeaders() { return { Referer: this.home + '/' }; }
  protected downloadUrl(id: string) { const url = this.book(id); url.hash = marker; return url; }
  getEpubBookId(raw: string) {
    const url = new URL(raw);
    if (this.downloadUrl(url.pathname).href !== raw) throw new ParseError('小说下载标识无效');
    return url.pathname;
  }

  private detail(id: string, doc: HtmlElement) {
    const meta = (key: string) => doc.selectFirst('meta[property="' + key + '"]')?.attr('content') ?? '';
    const fields = this.id === 'xyuzhaiwu' ? doc.select('.xx li') : [];
    const field = (name: string) => fields.find((e) => e.text().startsWith(name))?.text().replace(/^[^：:]*[：:]/, '').trim();
    const title = fields[0]?.text() || meta('og:novel:book_name') || doc.selectFirst('h1')?.text();
    if (!title?.trim()) throw new ParseError('未找到小说标题');
    const author = cleanAuthor(field('作者') || meta('og:novel:author') || meta('og:book:author') || doc.selectFirst('a[href*=authorarticle]')?.text() || '');
    const synopsis = meta('og:description') || doc.selectFirst('.des, .jj, .intro, .bookintro, .book-intro')?.text() || null;
    const cover = novelCoverUrl(meta('og:image') || doc.selectFirst('.bookimg img, .book-cover img, .cover img')?.attr('src') || '', this.book(id).href);
    return createSearchBook({ sourceId: this.id, id, title, author, cover, description: synopsis, language: '中文', format: 'epub',
      novelInfo: createNovelInfo({ synopsis, notice, category: field('分类') || meta('og:novel:category') || null,
        status: meta('og:novel:status') || null, latestChapter: field('更新') || meta('og:novel:latest_chapter_name') || meta('og:novel:lastest_chapter_name') || null }) });
  }

  async search(keyword: string, signal?: AbortSignal) {
    return this.result(async () => {
      const query = keyword.trim();
      if (!query) return [];
      const url = new URL(this.site.search, this.home);
      const form = await searchForm(this.id, query);
      if (this.id === 'sudugu') url.search = form;
      const { text, final } = await publicText(this.client, url, signal, { search: true, ...(this.id !== 'sudugu' && { form }) });
      const doc = parseHtmlDocument(text);
      if (this.site.book.test(final.pathname)) return [this.detail(final.pathname, doc)];
      if (final.pathname !== url.pathname) throw new ParseError('源站未返回公开搜索结果');
      const found = new Map<string, ReturnType<typeof createSearchBook>>();
      for (const card of doc.select(this.site.card)) {
        for (const link of card.select(this.site.link)) {
          const target = this.link(final, link.attr('href'));
          if (!target || !this.site.book.test(target.pathname)) continue;
          const title = (this.id === 'xyuzhaiwu' ? link.text().split('_')[0] : link.text())?.trim();
          if (!title) continue;
          const author = this.id === 'xyuzhaiwu' ? card.select('a[href]').find((a) => a !== link)?.text() :
            this.id === 'biquge_co' ? card.selectFirst('i.fa-user-circle-o')?.parent()?.text() : card.selectFirst(this.site.author)?.text();
          const id = target.pathname;
          const image = card.selectFirst('img');
          const cover = novelCoverUrl(image?.attr('data-src') || image?.attr('src') || '', final.href);
          const synopsis = card.selectFirst(this.site.intro)?.text() || null;
          found.set(id, createSearchBook({ id, sourceId: this.id, title, author: cleanAuthor(author ?? ''), cover, description: synopsis,
            format: 'epub', language: '中文', novelInfo: createNovelInfo({ synopsis, notice }) }));
          break;
        }
      }
      if (!found.size && !/未找到|暂无|没有|未搜索到|无结果/.test(doc.text())) throw new ParseError('源站未返回可解析的搜索结果');
      return [...found.values()];
    }, signal);
  }
  async getDetail(id: string, signal?: AbortSignal) {
    return this.result(async () => this.detail(id, parseHtmlDocument((await publicText(this.client, this.book(id), signal)).text)), signal);
  }
  async refreshNovelDetail(id: string) { return this.getDetail(id); }

  async getChapters(id: string, signal?: AbortSignal) {
    return this.result(async () => {
      const start = this.book(id);
      const number = this.site.book.exec(id)![1]!;
      if (this.id === 'xyuzhaiwu') start.pathname = '/' + Math.floor(Number(number) / 1000) + '/' + number + '/';
      const pending = new Map([[1, start]]);
      const chapters = new Map<string, ComicChapter>();
      for (let page = 1; pending.size; page++) {
        const url = pending.get(page);
        if (!url || page > 200) throw new ParseError('源站目录分页异常');
        pending.delete(page);
        const doc = parseHtmlDocument((await publicText(this.client, url, signal)).text);
        const before = chapters.size;
        for (const root of doc.select(this.site.catalog)) {
          requirePublicChapter(root);
          for (const link of root.select('a[href]')) {
            const target = this.link(url, link.attr('href'));
            if (!target) continue;
            const match = this.site.chapter.exec(target.pathname);
            if (!match || match[1] !== number || Number(match[3] ?? 1) !== 1) continue;
            const title = link.text().trim();
            if (!title || chapters.size >= 30_000) throw new ParseError('章节目录异常');
            if (!chapters.has(target.pathname)) chapters.set(target.pathname,
              createComicChapter({ id: target.pathname, title, order: chapters.size }));
          }
        }
        if (chapters.size === before) throw new ParseError('未找到该书的完整目录');
        if (this.id === 'sudugu') {
          const next = doc.select('#pages a[href]').find((a) => a.text().trim() === '下一页');
          if (!next || next.attr('href') === '#') continue;
          const target = this.link(url, next.attr('href'));
          if (page >= 100 || !target || target.pathname !== id + (page + 1)) throw new ParseError('源站目录分页异常');
          pending.set(page + 1, target);
        } else if (this.id === 'xyuzhaiwu') {
          for (const a of doc.select('.showpage a[href]')) {
            const target = this.link(url, a.attr('href'));
            if (!target || !target.pathname.startsWith(start.pathname.slice(0, -1) + '_')) continue;
            const next = Number(/_(\d+)\/?$/.exec(target.pathname)?.[1]);
            if (!Number.isSafeInteger(next) || next > 200) throw new ParseError('源站目录分页异常');
            if (next > page) pending.set(next, target);
          }
        }
      }
      return [...chapters.values()];
    }, signal);
  }

  private nextPage(doc: HtmlElement, current: URL, page: number): URL | null {
    const expected = doc.select('.page, .pageinfo, .pages, .prenext span, #page, .showpage span, .readpage, .pager span').some((node) => {
      const count = /^(?:第)?[（(]?\s*(\d+)\s*\/\s*(\d+)\s*[)）]?[页頁]$/.exec(node.text().trim());
      return count && Number(count[1]) === page && Number(count[2]) > page;
    });
    const path = current.pathname.replace(/_\d+(?=\.html$)/, '');
    for (const a of doc.select('a[href]')) {
      const label = /^(下[一壹]?[页頁]|[继繼][续續][阅閱][读讀])[>》»→]*$/.test(a.text().trim());
      if (!label && !(this.id === 'dingdian888' && a.id() === 'pb_next')) continue;
      const href = a.attr('href').trim();
      if (!href || href.startsWith('#') || a.classNames().includes('disabled') || a.attr('aria-disabled') === 'true') continue;
      const next = new URL(href, current);
      const sameChapter = next.origin === this.home && !next.username && !next.password && !next.hash &&
        (next.pathname === path.replace(/\.html$/, '_' + (page + 1) + '.html') && !next.search ||
          next.pathname === path && Number(/^\?(?:page|p)=(\d+)$/.exec(next.search)?.[1]) === page + 1);
      if (sameChapter) return next;
      if (label) throw new ParseError('正文分页异常，未保存残缺章节');
    }
    if (expected) throw new ParseError('正文分页缺失，未保存残缺章节');
    return null;
  }

  async getNovelParts(id: string, signal?: AbortSignal): Promise<NovelPart[]> {
    const key = this.site.chapter.exec(id);
    if (!key || Number(key[3] ?? 1) !== 1) throw new ParseError('章节标识无效');
    let url: URL | null = new URL(id, this.home);
    const parts: NovelPart[] = [];
    for (let page = 1; url; page++) {
      if (page > 50) throw new ParseError('章节分页过多');
      const doc = parseHtmlDocument((await publicText(this.client, url, signal)).text);
      requirePublicChapter(doc);
      const root = doc.selectFirst(this.site.reader);
      if (!root) throw new ParseError('源站未返回章节正文');
      for (const node of root.select('.adsbygoogle, .ad, .ads')) node.remove();
      const pageParts = extractNovelParts(root, url.href).filter((part) => part.kind === 'text');
      if (!pageParts.length || pageParts.some((part) => /^(正文加载中|加载中|暂无正文|本章暂无内容)[.。…！!]*$/.test(part.value))) {
        throw new ParseError('章节正文未就绪');
      }
      parts.push(...pageParts);
      url = this.nextPage(doc, url, page);
    }
    return parts;
  }
}
