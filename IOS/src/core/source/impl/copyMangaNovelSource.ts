import type { HttpClient } from '@platform/interfaces';
import { createComicChapter } from '../comicChapter';
import { createSearchBook } from '../searchBook';
import { createNovelInfo } from '../novelInfo';
import { ParseError } from '../sourceException';
import { novelCoverUrl } from './htmlNovelDiscovery';
import { validateNovelParts, type NovelPart } from './novelParts';
import { GuestEpubSource } from './guestEpubSource';
import { isolatedReadingClient, publicText, publicUrl, requireFree, row, type JsonRow } from './publicNovelRequest';

const home = 'https://www.mangacopy.com/';
const api = 'https://api.copy202601.com/api/v3/';
const marker = '#ciallo-copymanga-epub-v1';
const value = (v: unknown) => typeof v === 'string' ? v.trim() : '';
function key(v: unknown) {
  const id = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : value(v);
  if (!/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw new ParseError('轻小说标识无效');
  return id;
}
function list(data: JsonRow) {
  const items = data['list'];
  if (!Array.isArray(items) || items.length > 30_000) throw new ParseError('轻小说列表格式异常');
  return items.map(row);
}
function asset(raw: unknown) {
  const address = value(raw);
  if (!address) throw new ParseError('该卷未公开正文');
  return publicUrl(address.startsWith('//') ? 'https:' + address : address);
}
function linesAsParts(text: string, contents: unknown): NovelPart[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const entries = contents ?? [];
  if (!Array.isArray(entries)) throw new ParseError('卷内目录格式异常');
  const parts: NovelPart[] = [];
  const append = (from: number, to: number) => {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to > lines.length || from >= to) throw new ParseError('卷内章节位置异常');
    const before = parts.length;
    for (let i = from; i < to; i++) {
      const line = lines[i]!.trim().replace(/&#(x[\da-f]+|\d+);/gi, (_, digits: string) =>
        String.fromCodePoint(Number(/^x/i.test(digits) ? '0' + digits : digits)));
      if (line) parts.push({ kind: 'text', value: line });
    }
    if (before === parts.length) throw new ParseError('该卷缺少公开正文');
  };
  if (!entries.length) append(0, lines.length);
  let last = 0;
  for (const item of entries.map(row)) {
    requireFree(item);
    const type = item['content_type'] ?? 1;
    if (type === 2) parts.push({ kind: 'image', url: asset(item['content']).href });
    else if (type === 1) {
      const start = Number(item['start_lines']);
      if (start < last) throw new ParseError('卷内章节重叠');
      const title = value(item['name']);
      if (title) parts.push({ kind: 'text', value: title, isHeading: true });
      last = Number(item['end_lines']);
      append(start, last);
    } else throw new ParseError('卷内存在无法读取的章节类型');
  }
  if (!parts.some((part) => part.kind === 'text' && !part.isHeading)) throw new ParseError('该卷没有可读正文');
  validateNovelParts(parts);
  return parts;
}

/** Public novel API only; the separate JS comic source has its own identity. */
export class CopyMangaNovelSource extends GuestEpubSource {
  readonly id = 'copymanga_novel';
  readonly name = '拷贝漫画·轻小说';
  readonly epubImageHttp: HttpClient = {
    request: (req) => isolatedReadingClient(this.client).request({ ...req, headers: { Referer: home } }),
  };
  private async request(path: string, signal?: AbortSignal, query?: string) {
    const url = new URL(path, api);
    url.searchParams.set('platform', '3');
    if (query) for (const [k, v] of Object.entries({ q: query, q_type: '', limit: '30', offset: '0' })) url.searchParams.set(k, v);
    const response = row(JSON.parse((await publicText(this.client, url, signal, { json: true, referer: home })).text));
    if (response['code'] !== 200) throw new ParseError('轻小说接口未返回公开数据');
    requireFree(response);
    const data = row(response['results']);
    requireFree(data);
    return data;
  }
  private book(item: JsonRow, id: string) {
    const title = value(item['name']);
    if (!title || ('path_word' in item && key(item['path_word']) !== id)) throw new ParseError('轻小说标题或归属异常');
    const authors = item['author'];
    const author = Array.isArray(authors) ? authors.map((a) => value(row(a)['name'])).filter(Boolean).join('、') : '';
    const synopsis = value(item['brief']) || null;
    return createSearchBook({ id, sourceId: this.id, title, author, cover: novelCoverUrl(value(item['cover']), home),
      description: synopsis, language: '中文', format: 'epub', novelInfo: createNovelInfo({ synopsis,
        latestChapter: item['last_chapter'] ? value(row(item['last_chapter'])['name']) : null,
        updatedAt: value(item['datetime_updated']) || null, notice: '仅限确认公开的免费卷。' }) });
  }
  async search(keyword: string, signal?: AbortSignal) {
    return this.result(async () => keyword.trim() ? list(await this.request('search/books', signal, keyword.trim()))
      .map((item) => this.book(item, key(item['path_word']))) : [], signal);
  }
  async getDetail(id: string, signal?: AbortSignal) {
    return this.result(async () => {
      const data = await this.request('book/' + key(id), signal);
      return this.book(row(data['book'] ?? data), id);
    }, signal);
  }
  async refreshNovelDetail(id: string) { return this.getDetail(id); }
  async getChapters(id: string, signal?: AbortSignal) {
    return this.result(async () => {
      const entries = list(await this.request('book/' + key(id) + '/volumes', signal));
      const chapters = entries.map((item, index) => {
        requireFree(item);
        const order = Number(item['index'] ?? index);
        if (!Number.isFinite(order)) throw new ParseError('分卷序号无效');
        return createComicChapter({ id: id + '::' + key(item['id']), order, title: value(item['name']) || '第 ' + (index + 1) + ' 卷' });
      });
      if (!chapters.length || new Set(chapters.map((chapter) => chapter.id)).size !== chapters.length) throw new ParseError('分卷目录为空或重复');
      return chapters.sort((a, b) => a.order - b.order);
    }, signal);
  }
  async getNovelParts(id: string, signal?: AbortSignal) {
    const pair = id.split('::');
    if (pair.length !== 2) throw new ParseError('分卷标识无效');
    const book = key(pair[0]), volume = key(pair[1]);
    const data = await this.request('book/' + book + '/volume/' + volume, signal);
    if (data['is_lock'] !== false && data['is_lock'] !== 0) throw new ParseError('该卷未确认免费公开');
    const item = row(data['volume'] ?? data);
    requireFree(item);
    if (('id' in item && key(item['id']) !== volume) || ('book_path_word' in item && key(item['book_path_word']) !== book)) throw new ParseError('分卷归属异常');
    const contents = item['contents'];
    if (Array.isArray(contents)) for (const entry of contents) requireFree(row(entry));
    const encoding = value(item['txt_encoding']) || 'utf-8';
    if (!/^(utf-?8|gbk|gb18030|gb2312)$/i.test(encoding)) throw new ParseError('不支持该卷编码');
    const { text } = await publicText(this.client, asset(item['txt_addr']), signal, { encoding, referer: home });
    return linesAsParts(text, contents);
  }
  protected downloadUrl(id: string) { return new URL('ciallo-epub/' + key(id) + marker, home); }
  getEpubBookId(raw: string) {
    const id = key(new URL(raw).pathname.split('/').at(-1));
    if (this.downloadUrl(id).href !== raw) throw new ParseError('小说下载标识无效');
    return id;
  }
  override async getCoverHeaders() { return { Referer: home }; }
}
