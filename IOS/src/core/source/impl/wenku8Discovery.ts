import { sha256 } from '@noble/hashes/sha2.js';
import { throwIfAborted } from '@core/download/abortable';
import type { FileSystemApi } from '@platform/interfaces';
import { catalogRanges, discoverCatalog, discoverEntry, discoverPage, parseDiscoverDate, type DiscoverCatalog, type DiscoverQuery } from '@core/discover/models';
import type { SearchBook } from '../searchBook';
import { createNovelInfo } from '../novelInfo';
import { ParseError } from '../sourceException';
import { isJsonObject, optInt, optJsonArray, optLong, optString, type JsonObject } from './jsonSupport';
import { parseHtmlDocument } from './jsoup';

export function wenkuHeatGrade(value: string, growth: boolean): number {
  const text = growth ? value.includes('：') ? value.slice(value.indexOf('：') + 1) : '' : value.split('级')[0]!;
  const level = /S{1,3}|[A-E]/i.exec(text)?.[0].toUpperCase(); return level ? ['E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'].indexOf(level) : -1;
}
const splitTags = (value: string): string[] => (/[<&]/.test(value) ? parseHtmlDocument(value).text() : value).split(/[\s\u00a0]+/u).filter(Boolean);
const tags = (row: JsonObject): string[] => (optJsonArray(row, 'tags') ?? []).flatMap((tag) => typeof tag === 'string' ? splitTags(tag) : []);
const validBook = (row: unknown): row is JsonObject => isJsonObject(row) &&
  /^[1-9]\d{0,8}$/.test(String(row['id'])) && typeof row['title'] === 'string' && !!row['title'].trim();
const byDate = (a: JsonObject, b: JsonObject): number =>
  ((parseDiscoverDate(optString(b, 'updatedAt')) ?? -Infinity) - (parseDiscoverDate(optString(a, 'updatedAt')) ?? -Infinity))
  || optLong(b, 'id') - optLong(a, 'id');

/** Sort a complete public metadata index; the server ignores unknown sort parameters. */
export class Wenku8Discovery {
  private indexValue: { at: number; value: Promise<JsonObject[]>; signal: AbortSignal | undefined } | null = null;
  private catalogValue: { at: number; value: DiscoverCatalog } | null = null;
  private readonly ttl = 3_600_000;
  constructor(private readonly home: string, private readonly json: (url: string, signal?: AbortSignal) => Promise<JsonObject>, private readonly book: (row: JsonObject) => SearchBook, private readonly fs?: FileSystemApi) {}
  private cachePath(): string { const digest = sha256(new TextEncoder().encode(this.home)); return `cache/wenku8-discover-${[...digest].map((b) => b.toString(16).padStart(2, '0')).join('')}.json`; }
  private feeds(labels?: string[]): DiscoverCatalog {
    return discoverCatalog({
      feeds: [{ id: 'native', label: '文库目录', kind: null }, { id: 'updates', label: '文库更新', kind: 'updates' }, { id: 'heat', label: '文库热度分级榜', kind: 'ranking' }],
      dynamicCategories: !labels, categories: [...new Set(labels)].map((label) => ({ id: label, label, group: '文库标签' })),
      declared: true, explicit: true, dated: true, capabilities: { updates: ['最新'], ranking: ['热门', '飙升', '完结'] },
    });
  }
  async catalog(signal?: AbortSignal): Promise<DiscoverCatalog> {
    throwIfAborted(signal);
    if (this.catalogValue && Date.now() - this.catalogValue.at < this.ttl) return this.catalogValue.value;
    let rows;
    try { rows = optJsonArray(await this.json(new URL('/api/categories', this.home).toString(), signal), 'tags'); }
    catch { throwIfAborted(signal); }
    throwIfAborted(signal);
    const value = this.feeds(rows?.filter(isJsonObject).flatMap((row) => typeof row['name'] === 'string' ? splitTags(row['name']) : []));
    if (rows) this.catalogValue = { at: Date.now(), value };
    return value;
  }
  private index(signal?: AbortSignal): Promise<JsonObject[]> {
    throwIfAborted(signal);
    if (this.indexValue && (!this.indexValue.signal || this.indexValue.signal === signal) && Date.now() - this.indexValue.at < this.ttl) return this.indexValue.value;
    const value = this.loadIndex(signal).then((items) => {
      throwIfAborted(signal);
      if (this.indexValue?.value === value) this.indexValue.signal = undefined;
      return items;
    }).catch((error: unknown) => {
      if (this.indexValue?.value === value) this.indexValue = null;
      throw error;
    });
    this.indexValue = { at: Date.now(), value, signal };
    return value;
  }
  private async saveIndex(items: JsonObject[]): Promise<void> {
    if (!this.fs) return;
    const bytes = new TextEncoder().encode(JSON.stringify({ owner: this.home, at: Date.now(), total: items.length, items }));
    if (bytes.length > 16 * 1024 * 1024) return;
    try {
      if (this.fs.writeFileAtomic) await this.fs.writeFileAtomic(this.cachePath(), bytes);
      else await this.fs.writeFile(this.cachePath(), bytes);
    } catch { /* Storage failure must not discard an already verified online list. */ }
  }
  private list(page: number, limit: number, signal?: AbortSignal): Promise<JsonObject> {
    throwIfAborted(signal);
    const url = new URL('/api/books', this.home);
    url.searchParams.set('page', String(page));
    url.searchParams.set('limit', String(limit));
    return this.json(url.toString(), signal);
  }
  private async loadIndex(signal?: AbortSignal): Promise<JsonObject[]> {
    const now = Date.now(), path = this.fs ? this.cachePath() : null;
    if (this.fs && path) try {
      const bytes = await this.fs.readFile(path); if (bytes.length <= 16 * 1024 * 1024) { const saved: unknown = JSON.parse(new TextDecoder().decode(bytes));
        if (isJsonObject(saved) && saved['owner'] === this.home && typeof saved['at'] === 'number' && now - saved['at'] >= 0 && now - saved['at'] < this.ttl &&
          Array.isArray(saved['items']) && saved['items'].length > 0 && saved['items'].length <= 7200 && saved['items'].every(validBook) &&
          (saved['total'] === undefined || saved['items'].length === saved['total']) &&
          new Set(saved['items'].map((row) => optLong(row, 'id'))).size === saved['items'].length) return saved['items'];
      }
    } catch { /* Missing or expired metadata cache. */ }
    const list = (page: number) => this.list(page, 60, signal);
    const first = await list(1), count = optInt(first, 'pages'); if (count < 1 || count > 120) throw new ParseError('文库目录规模已变化，请更新书源适配');
    const rows = optJsonArray(first, 'items')?.filter(validBook);
    if (!rows?.length || optInt(first, 'total') > 7200) throw new ParseError('文库目录页面不完整');
    const pages: JsonObject[][] = new Array(count - 1);
    let next = 2;
    await Promise.all(Array.from({ length: Math.min(4, count - 1) }, async () => {
      try {
        while (next <= count) {
          const page = next++, items = optJsonArray(await list(page), 'items')?.filter(validBook);
          if (!items?.length) throw new ParseError('文库目录页面不完整');
          pages[page - 2] = items;
        }
      } catch (error) { next = count + 1; throw error; }
    }));
    throwIfAborted(signal);
    const distinct = [...new Map([...rows, ...pages.flat()].map((row) => [optLong(row, 'id'), row])).values()];
    if (distinct.length !== optInt(first, 'total')) throw new ParseError('文库目录在加载时发生变化，请刷新后重试');
    await this.saveIndex(distinct);
    return distinct;
  }
  async discover(q: DiscoverQuery, signal?: AbortSignal) {
    throwIfAborted(signal);
    const selected = new Set([...(q.categoryId ? [q.categoryId] : []), ...q.categoryIds]);
    const catalog = selected.size || this.catalogValue && Date.now() - this.catalogValue.at < this.ttl ? await this.catalog(signal) : this.feeds();
    if (q.feedId === null && !catalogRanges(catalog, q.dimension).includes(q.range)) return discoverPage({ supported: false, catalog });
    if ([...selected].some((id) => !catalog.categories.some((c) => c.id === id))) throw new ParseError('文库标签已变化，请重新选择');
    const updates = q.feedId === 'updates' || q.feedId === null && q.dimension === 'UPDATES', growth = q.feedId === null && q.range === '飙升';
    // /api/books already lists most recently updated titles first. Only custom
    // rankings and filters need the complete index of several thousand records.
    if ((q.feedId === 'native' || updates) && selected.size === 0) {
      const data = await this.list(q.page, 24, signal);
      throwIfAborted(signal);
      const items = optJsonArray(data, 'items');
      if (!items) throw new ParseError('文库未返回作品列表');
      const rows = items.filter(validBook);
      if (items.length && !rows.length) throw new ParseError('文库未返回有效作品');
      if (updates) rows.sort(byDate);
      if (q.page === 1 && optInt(data, 'pages') === 1 && rows.length && rows.length === optInt(data, 'total') && new Set(rows.map((row) => row['id'])).size === rows.length) {
        this.indexValue = { at: Date.now(), value: Promise.resolve(rows), signal: undefined };
        await this.saveIndex(rows);
        throwIfAborted(signal);
      }
      const entries = rows.map((row, i) => {
        const book = this.book(row);
        return discoverEntry({ ...book, novelInfo: createNovelInfo({ ...book.novelInfo, tags: tags(row) }) }, {
          updatedAt: parseDiscoverDate(optString(row, 'updatedAt')), nativeOrder: q.offset + i + 1,
          native: true, origin: updates ? '文库更新日期' : '文库目录', statistic: optString(row, 'heat') || null,
        });
      });
      return discoverPage({ entries, hasMore: items.length > 0 && q.page < optInt(data, 'pages'), catalog, native: true });
    }
    const rows = (await this.index(signal)).filter((row) => (!selected.size || tags(row).some((tag) => selected.has(tag))) && (q.range !== '完结' || q.feedId !== null || row['status'] === 'completed'));
    const heat = (row: JsonObject, rising: boolean): number => wenkuHeatGrade(optString(row, 'heat') ?? '', rising);
    rows.sort((a, b) => updates ? byDate(a, b) : q.feedId === 'native' ? (heat(b, false) * 2 + heat(b, true) - heat(a, false) * 2 - heat(a, true) || byDate(a, b)) : (heat(b, growth) - heat(a, growth) || heat(b, !growth) - heat(a, !growth) || optLong(b, 'id') - optLong(a, 'id')));
    const origin = updates ? '文库更新日期' : q.feedId === 'native' ? '文库热度与上升等级推荐' : growth ? '文库热度上升等级' : '文库热度等级';
    const entries = rows.slice((q.page - 1) * 24, q.page * 24).map((row, i) => { const book = this.book(row); return discoverEntry({ ...book, novelInfo: createNovelInfo({ ...book.novelInfo, tags: tags(row) }) }, { updatedAt: parseDiscoverDate(optString(row, 'updatedAt')), nativeOrder: q.offset + i, native: true, origin, statistic: optString(row, 'heat') || null }); });
    return discoverPage({ entries, hasMore: q.page * 24 < rows.length, catalog, native: true, notice: updates ? '按文库公开更新日期整理' : '按文库公开热度及上升等级整理；同等级不代表精确点击名次' });
  }
}
