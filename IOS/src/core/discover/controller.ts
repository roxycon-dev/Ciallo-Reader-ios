import type { BookSource } from '@core/source/bookSource';
import type { SourceManager } from '@core/source/sourceManager';
import { isComicSource, isNovelSource } from '@core/source/sourceCapabilities';
import { withComicDetail } from '@core/source/comicInfo';
import { AsyncMutex } from '@core/library/contentMutationGate';
import { abortable, throwIfAborted } from '@core/download/abortable';
import { tr } from '@core/i18n';
import { catalogRanges, discoverPage, discoverQuery, rangeStart, type DiscoverCatalog, type DiscoverEntry, type DiscoverPage,
  type DiscoverPartition, type DiscoverQuery } from './models';
import { categoryRoutes } from './taxonomy';
import type { DiscoverNavigation, DiscoverStore } from './store';

export interface DiscoverState {
  entries: DiscoverEntry[]; loading: boolean; more: string[]; errors: Record<string, string>;
  notices: Record<string, string>; cached: boolean; catalogs: Record<string, DiscoverCatalog>;
}
export interface DiscoverSnapshot extends DiscoverState {
  /** IDs still queued or running, including retries. Other rows remain interactive. */
  pendingSources: string[];
}
const initialState = (): DiscoverSnapshot => ({
  entries: [], loading: false, pendingSources: [], more: [], errors: {}, notices: {}, cached: false, catalogs: {},
});
interface Session {
  entries: DiscoverEntry[];
  navigation: DiscoverNavigation;
  cachedSources: string[];
  savedAt: number;
  cacheRevision: number;
}
export function acceptsDiscoverSource(partition: DiscoverPartition, source: BookSource): boolean {
  return partition === 'COMIC' ? isComicSource(source) : isNovelSource(source);
}

/** Share the same four slots between initial loads, page turns and user-initiated retries. */
class SourceQueue {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  async run(work: () => Promise<void>, priority: boolean): Promise<void> {
    if (this.active < 4) this.active++;
    else await new Promise<void>((start) => {
      if (priority) this.waiting.unshift(start);
      else this.waiting.push(start);
    });
    try { await work(); }
    finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

function mergedCatalog(previous: DiscoverCatalog | undefined, next: DiscoverCatalog): DiscoverCatalog {
  if (!previous) return next;
  const capabilities = { ...previous.capabilities };
  for (const [key, ranges] of Object.entries(next.capabilities))
    capabilities[key] = [...new Set([...(previous.capabilities[key] ?? []), ...ranges])];
  // A subsequent static list page must not drop categories populated on demand.
  const categories = new Map(previous.categories.map((category) => [category.id, category]));
  for (const category of next.categories) categories.set(category.id, category);
  return { ...next, dated: previous.dated || next.dated, categories: [...categories.values()], capabilities };
}

function sourceStatus(status: string | null): string | null {
  // The JS bridge supports two route values. Unknown and hiatus are local filters.
  if (status === '完结' || status === tr('完结')) return '完结';
  if (status === '连载' || status === tr('连载')) return '连载';
  return null;
}

/** Progressive source publication, resumable cursors, bounded sessions, and stale-query cancellation. */
export class DiscoverController {
  private current = initialState();
  private readonly listeners = new Set<() => void>();
  private selected = 'aggregate';
  private query = discoverQuery();
  private sources: BookSource[] = [];
  private active: AbortController | null = null;
  private pending: Promise<void> = Promise.resolve();
  private readonly queue = new SourceQueue();
  private key = '';
  private pages: Record<string, number> = {};
  private cursors: Record<string, string | null> = {};
  private history: Record<string, string[]> = {};
  private progress: Record<string, number> = {};
  private readonly owners = new Map<string, BookSource>();
  private readonly replacedAt = new Map<string, number>();
  private readonly resolved = new Set<string>();
  private readonly catalogLocks = new WeakMap<BookSource, AsyncMutex>();
  private readonly sessions = new Map<string, Session>();
  private readonly refreshTimes = new Map<string, number>();
  private readonly viewports = new Map<string, number>();
  private readonly metadataAttempts = new Map<string, number>();
  private metadata: AbortController | null = null;
  private detailQueue: DiscoverEntry[] = [];
  private detailBudget = 0;
  private cachedSources = new Set<string>();
  private savedAt = 0;
  private cacheRevision = 0;
  private dirty = false;

  constructor(readonly manager: SourceManager, readonly store: DiscoverStore, readonly partition: DiscoverPartition,
    private readonly timeoutMs = 50_000) {}
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = (): DiscoverSnapshot => this.current;
  private publish(patch: Partial<DiscoverSnapshot>): void {
    this.current = { ...this.current, ...patch };
    for (const listener of this.listeners) listener();
  }

  private async bounded<T>(operation: (signal: AbortSignal) => Promise<T>, parent: AbortSignal, ms = this.timeoutMs): Promise<T> {
    throwIfAborted(parent);
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    parent.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, ms);
    try {
      const work = Promise.resolve().then(() => {
        throwIfAborted(controller.signal);
        return operation(controller.signal);
      });
      return await abortable(work, controller.signal);
    } catch (error) {
      if (timedOut) throw new Error('连接较慢，请稍后重试');
      throw error;
    } finally {
      clearTimeout(timeout);
      parent.removeEventListener('abort', abort);
    }
  }

  private async catalogFor(source: BookSource, dynamic: boolean, signal: AbortSignal): Promise<DiscoverCatalog | null> {
    const id = source.id;
    let lock = this.catalogLocks.get(source);
    if (!lock) { lock = new AsyncMutex(); this.catalogLocks.set(source, lock); }
    return lock.withLock(async () => {
      throwIfAborted(signal);
      const previous = this.current.catalogs[id];
      if (previous && (!dynamic || !previous.dynamicCategories || this.resolved.has(id))) return previous;
      const result = await this.bounded((child) => source.discoverCatalog(dynamic, child), signal,
        dynamic ? this.timeoutMs : Math.min(this.timeoutMs, 2500));
      throwIfAborted(signal);
      if (result.kind === 'error' || !this.manager.availableSources.value.includes(source)) return previous ?? null;
      const catalog = mergedCatalog(this.current.catalogs[id], result.data);
      if (dynamic && result.data.categories.length) this.resolved.add(id);
      this.publish({ catalogs: { ...this.current.catalogs, [id]: catalog } });
      return catalog;
    });
  }
  async loadCategories(sourceId: string): Promise<void> {
    const source = this.sources.find((source) => source.id === sourceId);
    if (!source || !this.active) return;
    try { await this.catalogFor(source, true, this.active.signal); }
    catch { /* Keep visible categories. The next open retries. */ }
  }

  private navigation(): DiscoverNavigation {
    const { entries, more, notices, errors, pendingSources } = this.current;
    const catalogs: Record<string, DiscoverCatalog> = {};
    for (const { id } of this.sources) {
      const catalog = this.current.catalogs[id];
      if (catalog) catalogs[id] = catalog;
    }
    return { entryCount: entries.length, pages: { ...this.pages }, cursors: { ...this.cursors },
      history: { ...this.history }, progress: { ...this.progress }, more, catalogs, notices,
      retry: [...new Set([...pendingSources, ...Object.keys(errors)])] };
  }
  private remember(): void {
    if (!this.key || !Object.keys(this.pages).length && !this.current.entries.length) return;
    this.sessions.delete(this.key);
    this.sessions.set(this.key, { entries: this.current.entries, navigation: this.navigation(), savedAt: this.savedAt,
      cachedSources: [...this.cachedSources], cacheRevision: this.cacheRevision });
    while (this.sessions.size > 32 || this.sessions.size > 1 &&
      [...this.sessions.values()].reduce((sum, session) => sum + session.entries.length, 0) > 8000)
      this.sessions.delete(this.sessions.keys().next().value!);
  }

  /** Recover individual cursors. A failed or interrupted source cannot invalidate its neighbours. */
  private restore(navigation: DiscoverNavigation): BookSource[] {
    const retry = new Set(navigation.retry);
    const more: string[] = [];
    const catalogs = { ...this.current.catalogs };
    const targets = this.sources.filter(({ id }) => {
      if (navigation.catalogs[id]) catalogs[id] ??= navigation.catalogs[id];
      const page = navigation.pages[id];
      if (!page || !Object.hasOwn(navigation.cursors, id)) return true;
      this.pages[id] = page;
      this.cursors[id] = navigation.cursors[id] ?? null;
      this.history[id] = navigation.history[id] ?? [];
      this.progress[id] = navigation.progress[id] ?? 0;
      if (retry.has(id)) return true;
      if (navigation.more.includes(id)) more.push(id);
      return false;
    });
    this.publish({ more, catalogs, notices: navigation.notices ?? {} });
    return targets;
  }

  configure(sourceId: string, query: Partial<DiscoverQuery> = {}, force = false): Promise<void> {
    const requested = discoverQuery(query);
    requested.status = sourceStatus(requested.status);
    const available = this.manager.availableSources.value;
    const sources = available.filter((source) => acceptsDiscoverSource(this.partition, source) &&
      (sourceId === 'aggregate' || source.id === sourceId));
    const signature = sources.map((source) => source.id + '@' + ('version' in source ? String(source.version) : '')).sort();
    const start = requested.dimension === 'UPDATES' && requested.feedId === null && requested.categoryId === null
      ? rangeStart(requested.range, Date.now()) : null;
    // Keep existing cache paths for default requests. Separate explicit age restrictions and native routes.
    const extra = requested.includeAdult && !requested.categoryIds.length ? [] : [requested.includeAdult, requested.categoryIds];
    const key = JSON.stringify([sourceId, requested.dimension, requested.range, requested.feedId, requested.categoryId,
      [...requested.standardCategories].sort(), requested.status, signature, start ?? 0, 'port-v1', ...extra]);
    if (!force && this.active && key === this.key && sources.every((source) => this.sources.includes(source)) &&
      (this.current.loading || this.store.fresh(this.savedAt) && this.cacheRevision === this.store.cacheRevision)) return this.pending;

    if (this.active) this.remember();
    this.active?.abort();
    this.stopDetails();
    const controller = new AbortController();
    const signal = controller.signal;
    this.active = controller;
    const catalogs = { ...this.current.catalogs };
    for (const [id, owner] of this.owners) {
      if (available.includes(owner)) continue;
      // Reinstalled scripts can have the same ID and version, but different routes and sessions.
      this.owners.delete(id);
      this.resolved.delete(id);
      this.replacedAt.set(id, this.store.timestamp());
      delete catalogs[id];
      this.metadataAttempts.clear();
    }
    for (const source of sources) this.owners.set(source.id, source);
    this.sources = sources;
    this.selected = sourceId;
    this.query = requested;
    this.detailBudget = this.pageDetailBudget();
    this.key = key;
    this.pages = {}; this.cursors = {}; this.history = {}; this.progress = {};
    this.cacheRevision = this.store.cacheRevision;
    this.savedAt = this.store.timestamp();
    this.dirty = false;
    this.cachedSources.clear();
    const found = this.sessions.get(key);
    const usable = (savedAt: number) => sources.every(({ id }) => savedAt > (this.replacedAt.get(id) ?? -Infinity));
    const session = found && found.cacheRevision === this.cacheRevision && usable(found.savedAt) ? found : null;
    this.publish({ ...initialState(), entries: session?.entries ?? [], catalogs,
      pendingSources: sources.map((source) => source.id), loading: sources.length > 0 });

    this.pending = (async () => {
      if (!sources.length || signal.aborted) return;
      const saved = session ?? await this.bounded(() => this.store.readCache(key), signal, Math.min(this.timeoutMs, 1200)).catch(() => null);
      if (signal.aborted) return;
      let targets = sources;
      if (saved && usable(saved.savedAt) && this.cacheRevision === this.store.cacheRevision) {
        this.savedAt = saved.savedAt;
        const ids = new Set(sources.map((source) => source.id));
        const rows = saved.entries.filter((entry) => ids.has(entry.book.sourceId) &&
          (start === null || entry.updatedAt !== null && entry.updatedAt >= start && entry.updatedAt <= Date.now()));
        const resumable = !force && saved.navigation && rows.length === saved.entries.length &&
          saved.navigation.entryCount === rows.length && this.store.fresh(saved.savedAt);
        this.cachedSources = new Set(resumable && session ? session.cachedSources : rows.map((entry) => entry.book.sourceId));
        this.publish({ entries: rows, cached: this.cachedSources.size > 0 });
        if (resumable && saved.navigation) targets = this.restore(saved.navigation);
      }
      if (signal.aborted) return;
      await this.fetch(targets, signal);
    })();
    return this.pending;
  }

  refresh(): Promise<void> {
    const last = this.refreshTimes.get(this.key);
    if (last !== undefined && Date.now() - last < 3000 && !Object.keys(this.current.errors).length) return this.pending;
    this.refreshTimes.set(this.key, Date.now());
    return this.configure(this.selected, this.query, true);
  }
  more(): Promise<void> {
    if (this.current.loading || !this.active) return this.pending;
    const targets = this.sources.filter((source) => this.current.more.includes(source.id));
    if (targets.length) {
      this.detailBudget = this.pageDetailBudget();
      this.pending = this.fetch(targets, this.active.signal);
    }
    return this.pending;
  }
  retry(sourceId?: string): Promise<void> {
    if (!this.active) return Promise.resolve();
    const targets = this.sources.filter(({ id }) => (sourceId === undefined || sourceId === id) &&
      this.current.errors[id] && !this.current.pendingSources.includes(id));
    if (!targets.length) return Promise.resolve();
    const retry = this.fetch(targets, this.active.signal, true);
    this.pending = Promise.all([this.pending, retry]).then(() => {});
    return retry;
  }

  private async fetch(targets: BookSource[], signal: AbortSignal, priority = false): Promise<void> {
    const pendingSources = [...(priority ? this.current.pendingSources : []), ...targets.map((source) => source.id)];
    const errors = { ...this.current.errors };
    for (const { id } of targets) delete errors[id];
    this.publish({ pendingSources, errors, loading: pendingSources.length > 0 });
    if (!targets.length) { this.remember(); return; }
    await Promise.all(targets.map((source) => this.queue.run(async () => {
      if (signal.aborted) return;
      const id = source.id;
      const page = (this.pages[id] ?? 0) + 1;
      let patch: Partial<DiscoverSnapshot>;
      try {
        const data = await this.readPage(source, page, signal);
        if (signal.aborted) return;
        patch = this.accept(id, page, data);
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof Error ? error.message.trim() : '';
        // Save the retry marker, without making older fallback rows look freshly fetched.
        if (this.current.entries.length) this.dirty = true;
        patch = { errors: { ...this.current.errors, [id]: message || '加载失败' },
          more: this.current.more.filter((value) => value !== id) };
      }

      const remaining = this.current.pendingSources.filter((value) => value !== id);
      this.publish({ ...patch, cached: this.cachedSources.size > 0, pendingSources: remaining, loading: remaining.length > 0 });
    }, priority)));
    if (signal.aborted || this.current.loading) return;
    this.remember();
    if (!this.dirty) return;
    this.dirty = false;
    this.supplement();
    if (this.cacheRevision === this.store.cacheRevision) {
      try { await this.store.writeCache(this.key, this.current.entries, this.navigation(), this.savedAt); }
      catch { /* Cache exhaustion must not discard online results. */ }
    }
  }

  private async readPage(source: BookSource, page: number, signal: AbortSignal): Promise<DiscoverPage> {
    const id = source.id, query = this.query;
    // JS and novel pages include their own catalog. Only a standard taxonomy filter needs
    // to resolve site-specific route identifiers before the first page can be requested.
    let catalog = this.current.catalogs[id] ?? null;
    let routes = query.categoryIds;
    if (!query.categoryId && query.standardCategories.length) {
      catalog = await this.catalogFor(source, true, signal);
      if (catalog) routes = categoryRoutes(catalog, new Set(query.standardCategories));
    }
    if (!query.feedId && !query.categoryId && !routes.length && catalog &&
      !catalogRanges(catalog, query.dimension).includes(query.range) &&
      (catalog.explicit || !catalog.feeds.length && !catalog.categories.length && Object.keys(catalog.capabilities).length > 0))
      return discoverPage({ supported: false, catalog });
    const offset = page === 1 ? 0 : this.current.entries.filter((entry) => entry.book.sourceId === id).length;
    const result = await this.bounded((child) => source.discover({ ...query, page, cursor: this.cursors[id] ?? null,
      categoryIds: routes, offset }, child), signal, this.selected === 'aggregate' ? Math.min(this.timeoutMs, 30_000) : this.timeoutMs);
    if (result.kind === 'error') throw result.exception;
    const data = result.data;
    if (!data.catalog && !catalog) {
      // A secondary catalog lookup is optional. It must not discard a good page.
      await this.catalogFor(source, false, signal).catch(() => null);
    }
    return data;
  }

  private accept(id: string, page: number, data: DiscoverPage): Partial<DiscoverSnapshot> {
    const rows = new Map<string, DiscoverEntry>();
    if (page > 1) for (const entry of this.current.entries) {
      if (entry.book.sourceId === id) rows.set(entry.book.id, entry);
    }
    const previousCount = rows.size;
    if (data.supported) for (const entry of data.entries) {
      if (entry.book.sourceId === id) rows.set(entry.book.id, entry);
    }
    const entries = this.current.entries.filter((entry) => entry.book.sourceId !== id);
    entries.push(...rows.values());
    entries.sort((a, b) => a.book.sourceId < b.book.sourceId ? -1 : a.book.sourceId > b.book.sourceId ? 1 :
      (a.nativeOrder ?? Number.MAX_SAFE_INTEGER) - (b.nativeOrder ?? Number.MAX_SAFE_INTEGER));

    this.progress[id] = page === 1 || rows.size > previousCount ? 0 : (this.progress[id] ?? 0) + 1;
    this.pages[id] = page;
    if (page === 1) this.cachedSources.delete(id);
    const cursors = this.history[id] ?? [];
    const repeated = data.nextCursor !== null && cursors.includes(data.nextCursor);
    if (data.nextCursor !== null && !repeated) this.history[id] = [...cursors, data.nextCursor];
    this.cursors[id] = data.nextCursor;
    const more = this.current.more.filter((value) => value !== id);
    if (data.hasMore && data.supported && !repeated && this.progress[id]! < 2) more.push(id);

    const notices = { ...this.current.notices };
    delete notices[id];
    if (!data.supported) notices[id] = data.notice ?? '该站未提供当前榜单或时间范围';
    else if (data.notice) notices[id] = data.notice;
    else if (!rows.size && !data.hasMore) notices[id] = '该站当前条件没有作品';
    const catalogs = data.catalog ? { ...this.current.catalogs, [id]: mergedCatalog(this.current.catalogs[id], data.catalog) }
      : this.current.catalogs;
    this.savedAt = this.store.timestamp();
    this.dirty = true;
    return { entries, more, notices, catalogs };
  }

  /** Called by visible cards only. One optional job at a time, with a shared per-page budget. */
  ensureCover(entry: DiscoverEntry): void {
    if (!entry.book.cover?.trim()) this.queueDetail(entry, true);
  }
  private pageDetailBudget(): number {
    return this.selected !== 'aggregate' && (this.query.standardCategories.length || this.query.status) ? 8 : 4;
  }
  private stopDetails(): void {
    this.metadata?.abort();
    this.metadata = null;
    this.detailQueue = [];
  }
  private supplement(): void {
    if (this.selected === 'aggregate' || !this.query.standardCategories.length && !this.query.status) return;
    for (const entry of this.current.entries) {
      if (!entry.book.comicInfo?.tags.length || !entry.book.comicInfo.status) this.queueDetail(entry, false);
      if (this.detailQueue.length >= this.detailBudget) break;
    }
  }
  private queueDetail(entry: DiscoverEntry, visible: boolean): void {
    const { sourceId, id } = entry.book;
    if (!this.active || this.detailBudget <= 0 || this.current.errors[sourceId] ||
      !this.current.entries.includes(entry) || !this.sources.some((source) => source.id === sourceId && source.supportsDiscoverMetadata)) return;
    const last = this.metadataAttempts.get(JSON.stringify([sourceId, id]));
    if (last !== undefined && Date.now() - last < 300_000) return;
    if (this.detailQueue.includes(entry)) return;
    if (visible) this.detailQueue.unshift(entry);
    else this.detailQueue.push(entry);
    this.detailQueue.length = Math.min(this.detailQueue.length, this.detailBudget);
    if (this.metadata) return;
    const controller = new AbortController();
    this.metadata = controller;
    void this.enrich(controller.signal);
  }

  private async enrich(signal: AbortSignal): Promise<void> {
    let changed = false;
    while (!signal.aborted && this.detailBudget > 0 && this.detailQueue.length) {
      const entry = this.detailQueue.shift()!;
      const source = this.sources.find((item) => item.id === entry.book.sourceId);
      if (!source || !this.current.entries.includes(entry) || this.current.errors[source.id]) continue;
      const key = JSON.stringify([source.id, entry.book.id]);
      this.metadataAttempts.set(key, Date.now());
      while (this.metadataAttempts.size > 500) this.metadataAttempts.delete(this.metadataAttempts.keys().next().value!);
      this.detailBudget--;
      try {
        const result = await this.bounded((child) => source.getDiscoverMetadata(entry.book.id, child), signal, Math.min(12_000, this.timeoutMs));
        if (signal.aborted || result.kind !== 'success' || result.data.sourceId !== source.id || !this.current.entries.includes(entry)) continue;
        const merged = withComicDetail(entry.book, result.data);
        const book = { ...merged, title: entry.book.title, cover: entry.book.cover?.trim() ? entry.book.cover : merged.cover,
          comicInfo: merged.comicInfo && { ...merged.comicInfo,
            tags: [...new Set([...(entry.book.comicInfo?.tags ?? []), ...merged.comicInfo.tags])] } };
        this.publish({ entries: this.current.entries.map((row) => row === entry ? { ...row, book } : row) });
        changed = true;
      } catch {
        if (signal.aborted) this.metadataAttempts.delete(key);
      }
    }
    if (signal.aborted) return;
    this.metadata = null;
    if (!changed || this.current.loading) return;
    this.remember();
    if (this.cacheRevision === this.store.cacheRevision)
      await this.store.writeCache(this.key, this.current.entries, this.navigation(), this.savedAt).catch(() => {});
  }

  saveViewport(key: string, position: number): void { this.viewports.set(key, position); }
  viewport(key: string): number { return this.viewports.get(key) ?? 0; }
  pause(): void {
    if (!this.active) return;
    this.remember();
    this.active.abort();
    this.active = null;
    this.stopDetails();
    this.publish({ loading: false, pendingSources: [] });
  }
  dispose(): void {
    this.listeners.clear();
    this.pause();
    this.sessions.clear();
    this.owners.clear();
  }
}
