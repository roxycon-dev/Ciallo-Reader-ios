import { sha256 } from '@noble/hashes/sha2.js';
import type { FileSystemApi, SecureStore } from '@platform/interfaces';
import { discoverIdentity, type DiscoverCatalog, type DiscoverEntry, type DiscoverPartition, type DiscoverWork } from './models';

type Preference = string | boolean | string[] | Record<string, string | string[]>;
export interface DiscoverNavigation {
  entryCount: number; pages: Record<string, number>; cursors: Record<string, string | null>;
  more: string[]; history: Record<string, string[]>; progress: Record<string, number>; catalogs: Record<string, DiscoverCatalog>;
  /** An interrupted request, or a failed page, must be requested again before resuming. */
  retry?: string[];
  notices?: Record<string, string>;
}
export interface DiscoverCache { savedAt: number; entries: DiscoverEntry[]; navigation: DiscoverNavigation | null }

const MAX_ROWS = 300;
const MAX_BYTES = 8 * 1024 * 1024;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const optionalText = (value: unknown): boolean => value === null || typeof value === 'string';

/** A corrupt nested tag, author or alias otherwise crashes the whole results view. */
function validEntry(value: unknown): value is DiscoverEntry {
  if (!record(value) || !record(value.book)) return false;
  const book = value.book;
  if (typeof book.id !== 'string' || !book.id.trim() || typeof book.sourceId !== 'string' ||
    typeof book.title !== 'string' || !book.title.trim() || typeof book.author !== 'string' || typeof book.format !== 'string' ||
    !optionalText(book.cover) || !optionalText(book.description)) return false;
  const comic = book.comicInfo, novel = book.novelInfo;
  if (comic != null && (!record(comic) || !stringList(comic.tags) || !stringList(comic.artists) ||
    !stringList(comic.alternateTitles) || !optionalText(comic.status))) return false;
  if (novel != null && (!record(novel) || !stringList(novel.tags) || !optionalText(novel.status) || !optionalText(novel.category))) return false;
  return ['latestChapter', 'hotComment', 'canonicalId', 'origin', 'subtitle', 'statistic'].every((key) => optionalText(value[key])) &&
    ['updatedAt', 'discussions', 'clicks', 'growth', 'rank', 'rankChange', 'nativeOrder'].every((key) => value[key] === null || Number.isFinite(value[key]));
}

function validCatalog(value: unknown): boolean {
  if (!record(value) || !Array.isArray(value.feeds) || !Array.isArray(value.categories) ||
    !stringList(value.statuses) || !record(value.capabilities)) return false;
  return value.feeds.every((item: unknown) => record(item) && typeof item.id === 'string' && typeof item.label === 'string') &&
    value.categories.every((item: unknown) => record(item) && typeof item.id === 'string' && typeof item.label === 'string' && typeof item.group === 'string') &&
    Object.values(value.capabilities).every(stringList);
}

function validNavigation(value: unknown, count: number): value is DiscoverNavigation {
  if (!record(value) || value.entryCount !== count || !record(value.pages) || !record(value.cursors) ||
    !record(value.history) || !record(value.progress) || !record(value.catalogs) || !stringList(value.more)) return false;
  return Object.values(value.pages).every((page) => typeof page === 'number' && Number.isSafeInteger(page) && page > 0) &&
    Object.values(value.cursors).every(optionalText) && Object.values(value.history).every(stringList) &&
    Object.values(value.progress).every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) &&
    Object.values(value.catalogs).every(validCatalog) && (value.retry === undefined || stringList(value.retry)) &&
    (value.notices === undefined || record(value.notices) && Object.values(value.notices).every((notice) => typeof notice === 'string'));
}

/** A busy source must not crowd out every source later in the alphabet in offline mode. */
function offlineRows(entries: DiscoverEntry[]): DiscoverEntry[] {
  if (entries.length <= MAX_ROWS) return entries;
  const sources = new Map<string, DiscoverEntry[]>();
  for (const entry of entries) {
    const id = entry.book.sourceId;
    if (!sources.has(id)) sources.set(id, []);
    sources.get(id)!.push(entry);
  }
  const selected: DiscoverEntry[] = [];
  for (let i = 0; selected.length < MAX_ROWS; i++) {
    for (const rows of sources.values()) {
      if (rows[i]) selected.push(rows[i]!);
      if (selected.length === MAX_ROWS) break;
    }
  }
  return selected;
}

/** Separate comic/novel preferences and 24 bounded, expiring offline snapshots. */
export class DiscoverStore {
  private values: Record<string, Preference> = {};
  private writes: Promise<void> = Promise.resolve();
  private cacheWrites: Promise<void> = Promise.resolve();
  private cacheEpoch = 0;
  private revision = 0;
  private listeners = new Set<() => void>();
  private readonly key: string;
  private readonly directory: string;
  constructor(readonly partition: DiscoverPartition, private readonly preferences: Pick<SecureStore, 'get' | 'set'>,
    private readonly fs: FileSystemApi, private readonly now: () => number = Date.now) {
    this.key = `discover_preferences${partition === 'NOVEL' ? '_novel' : ''}`;
    this.directory = `cache/discover/${partition.toLowerCase()}`;
  }
  async load(): Promise<void> {
    try {
      const saved = await this.preferences.get(this.key);
      if (!saved) return;
      const parsed: unknown = JSON.parse(saved);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.values = parsed as Record<string, Preference>;
    } catch { /* A damaged preference snapshot starts with default choices. */ }
  }
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getRevision = (): number => this.revision;
  string(key: string, fallback: string): string { const value = this.values[key]; return typeof value === 'string' ? value : fallback; }
  flag(key: string, fallback = true): boolean { const value = this.values[key]; return typeof value === 'boolean' ? value : fallback; }
  selection(key: string): Set<string> { const value = this.values[key]; return new Set(Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []); }
  put(key: string, value: Preference | Set<string>): void {
    if (this.values[key] === value) return;
    if (value instanceof Set && Array.isArray(this.values[key]) &&
      JSON.stringify(this.values[key]) === JSON.stringify([...value])) return;
    this.values = { ...this.values, [key]: value instanceof Set ? [...value] : value };
    const json = JSON.stringify(this.values);
    this.writes = this.writes.catch(() => {}).then(() => this.preferences.set(this.key, json));
    void this.writes.catch(() => {});
    this.revision++; for (const listener of this.listeners) listener();
  }
  private groups(): Record<string, string[]> {
    const value = this.values['blocked_groups'];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string[]] => Array.isArray(entry[1])));
  }
  blockedWorks(): Array<{ key: string; title: string }> {
    const labels = this.values['blocked_labels'];
    if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return [];
    return Object.entries(labels).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([key, title]) => ({ key, title }));
  }
  block(work: DiscoverWork): void {
    const groups = this.groups(); groups[work.key] = [...new Set([work.key, ...work.variants.map(discoverIdentity)])];
    const labels = Object.fromEntries(this.blockedWorks().map((row) => [row.key, row.title]));
    labels[work.key] = work.variants[0]!.book.title;
    this.put('blocked_groups', groups); this.put('blocked_labels', labels);
    this.put('blocked', new Set([...this.selection('blocked'), ...groups[work.key]!]));
  }
  unblock(key: string): void {
    const groups = this.groups(); const removed = groups[key] ?? [key]; delete groups[key];
    const other = new Set(Object.values(groups).flat());
    this.put('blocked', new Set([...this.selection('blocked')].filter((id) => !removed.includes(id) || other.has(id))));
    this.put('blocked_groups', groups);
    this.put('blocked_labels', Object.fromEntries(this.blockedWorks().filter((row) => row.key !== key).map((row) => [row.key, row.title])));
  }
  /**
   * Kotlin `DiscoverStore.clearBlocked()` —— 「屏蔽管理」的「全部解除」。
   *
   * 三个键要一起清：`blocked`（身份集合）、`blocked_groups`（key → 变体身份）、
   * `blocked_labels`（key → 书名）。少清任何一个都会留下「已解除但仍被过滤」的幽灵。
   */
  clearBlocked(): void {
    this.put('blocked', new Set<string>());
    this.put('blocked_groups', {});
    this.put('blocked_labels', {});
  }

  private async cachePath(key: string): Promise<string> {
    const digest = sha256(new TextEncoder().encode(key));
    return `${this.directory}/${[...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')}.json`;
  }
  get cacheRevision(): number { return this.cacheEpoch; }
  timestamp(): number { return this.now(); }
  /** Keep a useful offline lifetime while revalidating old recommendations when online. */
  fresh(savedAt: number): boolean {
    const age = this.now() - savedAt;
    return age >= 0 && age < 5 * 60_000;
  }
  async readCache(key: string): Promise<DiscoverCache | null> {
    if (!this.flag('cache')) return null;
    const epoch = this.cacheEpoch;
    try {
      const bytes = await this.fs.readFile(await this.cachePath(key));
      if (epoch !== this.cacheEpoch || !this.flag('cache') || bytes.length > MAX_BYTES) return null;
      const saved = JSON.parse(new TextDecoder().decode(bytes)) as Partial<DiscoverCache>;
      const hours = Number(this.string('cache_hours', '24'));
      if (typeof saved.savedAt !== 'number' || !Number.isFinite(saved.savedAt)) return null;
      const age = this.now() - saved.savedAt;
      if (age < 0 || age > (Number.isFinite(hours) && hours > 0 ? hours : 24) * 3_600_000) return null;
      if (!Array.isArray(saved.entries) || saved.entries.length > MAX_ROWS) return null;
      const entries = saved.entries.filter(validEntry);
      if (!entries.length) return null;
      const complete = entries.length === saved.entries.length && validNavigation(saved.navigation, entries.length);
      return { savedAt: saved.savedAt, entries, navigation: complete ? saved.navigation! : null };
    } catch { return null; }
  }
  async writeCache(key: string, entries: DiscoverEntry[], navigation: DiscoverNavigation | null, savedAt = this.now()): Promise<void> {
    if (!this.flag('cache')) return;
    const epoch = this.cacheEpoch;
    const path = await this.cachePath(key);
    const subset = offlineRows(entries);
    const bytes = new TextEncoder().encode(JSON.stringify({ savedAt, entries: subset,
      navigation: entries.length <= MAX_ROWS ? navigation : null } satisfies DiscoverCache));
    if (bytes.length > MAX_BYTES) return;
    const write = (file: string, data: Uint8Array) => this.fs.writeFileAtomic
      ? this.fs.writeFileAtomic(file, data) : this.fs.writeFile(file, data);
    this.cacheWrites = this.cacheWrites.catch(() => {}).then(async () => {
      if (epoch !== this.cacheEpoch || !this.flag('cache')) return;
      await write(path, bytes);
      const indexPath = `${this.directory}/index.json`;
      let keys: string[] = [];
      try { const raw: unknown = JSON.parse(new TextDecoder().decode(await this.fs.readFile(indexPath))); if (Array.isArray(raw)) keys = raw.filter((key): key is string => typeof key === 'string' && /^[a-f0-9]{64}\.json$/.test(key)); } catch { /* New cache directory. */ }
      const name = path.slice(path.lastIndexOf('/') + 1); keys = [...keys.filter((key) => key !== name), name];
      for (const expired of keys.slice(0, -24)) await this.fs.delete(`${this.directory}/${expired}`);
      await write(indexPath, new TextEncoder().encode(JSON.stringify(keys.slice(-24))));
    });
    await this.cacheWrites;
  }
  async clearCache(): Promise<void> {
    this.cacheEpoch++;
    this.cacheWrites = this.cacheWrites.catch(() => {}).then(async () => {
      for (const name of await this.fs.list(this.directory)) if (/^(?:[a-f0-9]{64}|index)\.json$/.test(name)) await this.fs.delete(`${this.directory}/${name}`);
    });
    await this.cacheWrites;
  }
  async flush(): Promise<void> { await this.writes; await this.cacheWrites; }
}
