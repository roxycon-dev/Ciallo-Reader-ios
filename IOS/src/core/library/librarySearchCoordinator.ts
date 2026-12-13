/**
 * Port of Android `com.example.library.SourceSearchCoordinator.kt`
 * (50 lines, 36 non-blank).
 *
 * Ported: 36 / 36 non-blank lines.
 *
 * Skipped lines (each with reason):
 * - 3-9  Kotlin imports (`com.example.source.*`, `kotlinx.coroutines.*`,
 *   `java.util.concurrent.ConcurrentHashMap`) — no TS equivalent needed; the source
 *   types come from `@core/source`, the mutex from `contentMutationGate`, and JS is
 *   single-threaded so `ConcurrentHashMap` is a plain `Map`.
 *
 * Platform adaptations:
 * - `data class Cached(source, at, books)` → private interface `SiteCacheEntry`.
 * - `private class Site { val gate = Mutex(); var finishedAt; @Volatile var cache }`
 *   → private interface `Site` with an `AsyncMutex` + a plain object.
 * - `private fun cached(): SourceResult.Success<List<SearchBook>>?` local function
 *   → module-private `cachedIn(site, source, query, now, cacheMs)` (a local closure
 *   captured `site`/`source`/`cacheMs`, which TypeScript keeps as-is; the helper is
 *   hoisted only to avoid re-allocating the closure on every call).
 * - `fun cached()?.let { return it }` → early `return`.
 * - `suspend fun search(...)` → `Promise<SourceResult<SearchBook[]>>`.
 * - `now: () -> Long = { System.nanoTime() / 1_000_000 }` → the same monotonic-ms
 *   default (`performance.now()` rounded).
 * - `delay(...)` → `setTimeout` promise.
 * - `onLoaded: suspend (BookSource, Long) -> Unit = { _, _ -> }` → a 4th constructor
 *   parameter, placed after `now` so the three existing positional callers keep working.
 *   It is measured with the same monotonic `now` clock and awaited inside the site
 *   lock, exactly like the Kotlin suspend lambda.
 * - `result.data.toList()` → `[...result.data]` (Kotlin `toList()` snapshots the list).
 * - `it.source === source` identity check → reference equality (same in JS).
 * - `site.cache.filter {...} + (query to Cached(...))` — Kotlin `Map` + `Pair` →
 *   the same filter/append/trim/sort/associate pipeline.
 */

import { abortable, throwIfAborted } from '@core/download/abortable';
import type { BookSource } from '@core/source/bookSource';
import type { SearchBook } from '@core/source/searchBook';
import type { SourceResult } from '@core/source/sourceResult';
import { sourceSuccess } from '@core/source/sourceResult';
import { AsyncMutex } from './contentMutationGate';

/** Kotlin `private data class Cached(val source: BookSource, val at: Long, val books: List<SearchBook>)`. */
interface SiteCacheEntry {
  source: BookSource;
  at: number;
  books: SearchBook[];
}

/** Kotlin `private class Site`. */
interface Site {
  gate: AsyncMutex;
  finishedAt: number | null;
  cache: Map<string, SiteCacheEntry>;
  generation: number;
}

async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (ms <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await abortable(new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }), signal); }
  finally { clearTimeout(timer); }
}

/** Kotlin `now: () -> Long = { System.nanoTime() / 1_000_000 }`. */
function defaultNow(): number {
  return Math.round(performance.now());
}

/**
 * Kotlin `fun cached(): SourceResult.Success<List<SearchBook>>?` (local fun) —
 * `site.cache[query]?.takeIf { it.source === source && now() - it.at in 0 until cacheMs }`
 * `.let { SourceResult.Success(it.books) }`.
 */
function cachedIn(
  site: Site,
  source: BookSource,
  query: string,
  now: number,
  cacheMs: number,
): SourceResult<SearchBook[]> | null {
  const entry = site.cache.get(query);
  if (entry === undefined) return null;
  if (entry.source !== source) return null;
  const age = now - entry.at;
  if (!(age >= 0 && age < cacheMs)) return null;
  return sourceSuccess(entry.books);
}

/** Cross-site concurrency stays independent; each site gets a short cooldown and result reuse. */
export class SourceSearchCoordinator {
  private readonly spacingMs: number;
  private readonly cacheMs: number;
  private readonly now: () => number;
  private readonly onLoaded: (source: BookSource, elapsedMillis: number) => void | Promise<void>;
  private readonly sites = new Map<string, Site>();

  /** Kotlin `SourceSearchCoordinator(spacingMs, cacheMs, now, onLoaded)`. */
  constructor(
    spacingMs = 1_100,
    cacheMs = 60_000,
    now: () => number = defaultNow,
    onLoaded: (source: BookSource, elapsedMillis: number) => void | Promise<void> = () => {},
  ) {
    this.spacingMs = spacingMs;
    this.cacheMs = cacheMs;
    this.now = now;
    this.onLoaded = onLoaded;
  }

  /** Keep the site's gate and rate limit; discard only its retired search generation. */
  invalidate(sourceId: string): void {
    const site = this.sites.get(sourceId);
    if (site) {
      site.generation++;
      site.cache.clear();
    }
  }

  /** Kotlin `suspend fun search(source, keyword, request = null): SourceResult<List<SearchBook>>`. */
  async search(
    source: BookSource,
    keyword: string,
    request?: () => Promise<SourceResult<SearchBook[]>>,
    signal?: AbortSignal,
  ): Promise<SourceResult<SearchBook[]>> {
    throwIfAborted(signal);
    const query = keyword.trim();
    let site = this.sites.get(source.id);
    if (site === undefined) {
      site = { gate: new AsyncMutex(), finishedAt: null, cache: new Map(), generation: 0 };
      this.sites.set(source.id, site);
    }
    const current = site;
    const generation = current.generation;
    const ensureCurrent = () => {
      throwIfAborted(signal);
      if (generation !== current.generation) throw new DOMException('书源已变更', 'AbortError');
    };

    const cachedNow = cachedIn(current, source, query, this.now(), this.cacheMs);
    if (cachedNow !== null) return cachedNow;

    return abortable(current.gate.withLock(async () => {
      ensureCurrent();
      const cachedLocked = cachedIn(current, source, query, this.now(), this.cacheMs);
      if (cachedLocked !== null) return cachedLocked;
      const finishedAt = current.finishedAt;
      if (finishedAt !== null) {
        await delay(Math.max(0, this.spacingMs - (this.now() - finishedAt)), signal);
      }
      // Kotlin SourceSearchCoordinator.kt:39 `val start = now()` — sampled after the site
      // cooldown, so the spacing wait never inflates the measured load time.
      ensureCurrent();
      const start = this.now();
      try {
        const result =
          request !== undefined ? await request() : signal ? await source.search(query, signal) : await source.search(query);
        ensureCurrent();
        // Kotlin :41-44 measures with the same monotonic `now` and reports every success
        // (even an empty one); only the cache write requires a non-empty list. A cache hit
        // returned above, a cancelled search, and a failure *result* report nothing — the
        // Kotlin `if (result is SourceResult.Success)` gate. A thrown transport propagates
        // past the `finally` without a report, also matching Kotlin.
        const elapsed = this.now() - start;
        if (result.kind === 'success') await this.onLoaded(source, elapsed);
        ensureCurrent();
        // Empty results and failures may be temporary throttling responses.
        if (result.kind === 'success' && result.data.length > 0) {
          const at = this.now();
          const kept = new Map<string, SiteCacheEntry>();
          for (const [key, entry] of current.cache) {
            if (this.now() - entry.at < this.cacheMs) kept.set(key, entry);
          }
          kept.set(query, { source, at, books: [...result.data] });
          current.cache = new Map(
            [...kept.entries()]
              .sort((a, b) => b[1].at - a[1].at)
              .slice(0, 8),
          );
        }
        return result;
      } finally {
        current.finishedAt = this.now();
      }
    }), signal);
  }
}
