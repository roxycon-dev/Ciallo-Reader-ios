/**
 * Source-speed measurement hookup for 1.6.9 parity.
 *
 * Android: `LibraryViewModel.kt:119-123`
 *
 * ```kotlin
 * private val sourceSearches: SourceSearchCoordinator = sharedLibrary?.sourceSearches ?: SourceSearchCoordinator(
 *     onLoaded = { source, elapsed ->
 *         viewModelScope.launch { sourceManager.recordSourceLoad(source, elapsed) }
 *     },
 * )
 * ```
 *
 * and the measurement itself in `SourceSearchCoordinator.kt:26-52`:
 * `val start = now()` sits **after** the site cooldown; `if (result is SourceResult.Success)
 * onLoaded(source, now() - start)`. Cache hits return before that block, so they report
 * nothing; failures, thrown transports and cancelled searches report nothing.
 *
 * These cases pin each of those branches, then pin the LibraryViewModel wiring.
 */

import { describe, expect, it } from 'vitest';
import { SourceSearchCoordinator } from '../../src/core/library/librarySearchCoordinator';
import { LibraryViewModel } from '../../src/core/library/libraryViewModel';
import { ReadingRecordMetadata } from '../../src/core/library/libraryReadingRecords';
import type { BookSource } from '@core/source/bookSource';
import type { SearchBook } from '@core/source/searchBook';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';

function book(id: string, sourceId = 's1'): SearchBook {
  return {
    id,
    sourceId,
    title: id,
    author: '作者',
    cover: null,
    description: null,
    format: 'epub',
    language: null,
    comicId: null,
    size: null,
    downloadUrl: null,
    eapiId: null,
    eapiHash: null,
    novelInfo: null,
    comicInfo: null,
  };
}

function source(
  id: string,
  search: BookSource['search'],
  capabilities: Partial<Parameters<typeof createSourceCapabilities>[0]> = {},
): BookSource {
  return {
    id,
    name: id,
    capabilities: createSourceCapabilities({ supportSearch: true, ...capabilities }),
    search,
    getDetail: async () => ({ kind: 'error', exception: new Error('unused') }),
    getDownloadInfo: async () => ({ kind: 'error', exception: new Error('unused') }),
    login: async () => ({ kind: 'success', data: true }),
    logout: async () => {},
    isLoggedIn: async () => false,
  } as unknown as BookSource;
}

interface Sample {
  source: BookSource;
  elapsed: number;
}

describe('SourceSearchCoordinator.kt:39-43 onLoaded measurement', () => {
  it('reports one fresh success with the monotonic elapsed measured around the fetch', async () => {
    let now = 1_000;
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(1_100, 60_000, () => now, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    const s = source('s1', async () => {
      now += 250;
      return { kind: 'success' as const, data: [book('b1')] };
    });
    const result = await coordinator.search(s, ' 原词 ');
    expect(result.kind).toBe('success');
    expect(samples).toHaveLength(1);
    // Kotlin `onLoaded(source, now() - start)` — same source instance, 250 ms of fetch.
    expect(samples[0]?.source).toBe(s);
    expect(samples[0]?.elapsed).toBe(250);
  });

  it('excludes the site cooldown from the sample (start is sampled after the delay)', async () => {
    let now = 0;
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(1_100, 0, () => now, (_s, elapsed) => {
      samples.push({ source: _s, elapsed });
    });
    const s = source('s2', async () => {
      now += 40;
      return { kind: 'success' as const, data: [book('b2')] };
    });
    await coordinator.search(s, 'a');
    // Kotlin SourceSearchCoordinator.kt:38 `delay(...)`, :39 `val start = now()` — the
    // cooldown burns wall clock but must not be charged to the source.
    now += 5_000;
    await coordinator.search(s, 'b');
    expect(samples.map((it) => it.elapsed)).toEqual([40, 40]);
  });

  it('does not report a cache hit (the early return precedes the measurement block)', async () => {
    let now = 0;
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(0, 60_000, () => now, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    const s = source('s3', async () => ({ kind: 'success' as const, data: [book('b3')] }));
    await coordinator.search(s, 'q');
    now += 10;
    await coordinator.search(s, 'q');
    expect(samples).toHaveLength(1);
  });

  it('does not report a search that joined an in-flight site lock and hit its cache', async () => {
    const now = 0;
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(0, 60_000, () => now, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    let release!: () => void;
    const started = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const s = source('s4', async () => {
      calls += 1;
      await started;
      return { kind: 'success' as const, data: [book('b4')] };
    });
    const first = coordinator.search(s, 'q');
    const second = coordinator.search(s, 'q');
    release();
    await Promise.all([first, second]);
    // One network fetch ⇒ exactly one measurement, whichever caller joined.
    expect(calls).toBe(1);
    expect(samples).toHaveLength(1);
  });

  it('does not report an Error result (only SourceResult.Success measures)', async () => {
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(0, 60_000, () => 0, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    const s = source('s5', async () => ({
      kind: 'error' as const,
      exception: new Error('网络不可用'),
    }));
    const result = await coordinator.search(s, 'q');
    expect(result.kind).toBe('error');
    expect(samples).toEqual([]);
  });

  it('does not report a thrown transport (the exception leaves past the finally)', async () => {
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(0, 60_000, () => 0, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    const s = source('s6', async () => {
      throw new Error('boom');
    });
    await expect(coordinator.search(s, 'q')).rejects.toThrow('boom');
    expect(samples).toEqual([]);
  });

  it('does not report a cancelled search', async () => {
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(0, 60_000, () => 0, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    const controller = new AbortController();
    let entered!: () => void;
    const inFlight = new Promise<void>((resolve) => { entered = resolve; });
    const s = source('s7', async () => {
      entered();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { kind: 'success' as const, data: [book('b7')] };
    });
    const pending = coordinator.search(s, 'q', undefined, controller.signal);
    await inFlight;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(samples).toEqual([]);
  });

  it('reports an empty success but still refuses to cache it', async () => {
    let now = 0;
    const samples: Sample[] = [];
    const coordinator = new SourceSearchCoordinator(0, 60_000, () => now, (s, elapsed) => {
      samples.push({ source: s, elapsed });
    });
    let calls = 0;
    const s = source('s8', async () => {
      calls += 1;
      return { kind: 'success' as const, data: [] as SearchBook[] };
    });
    await coordinator.search(s, 'q');
    now += 1;
    await coordinator.search(s, 'q');
    // Kotlin :43 gates `onLoaded` on Success only; :45 adds the non-empty cache condition.
    expect(samples).toHaveLength(2);
    expect(calls).toBe(2);
  });
});

/* ── LibraryViewModel.kt:119-123 the recordSourceLoad sink ── */

describe('LibraryViewModel.kt:119-123 routes the coordinator hook to recordSourceLoad', () => {
  interface VmOptions {
    readonly recordSourceLoad?: (source: BookSource, elapsed: number) => Promise<void>;
    readonly log?: (message: string) => void;
  }

  function makeVm(sources: BookSource[], options: VmOptions = {}) {
    const recorded: Sample[] = [];
    const logs: string[] = [];
    const vm = new LibraryViewModel({
      prefs: {
        hasSeenWelcome: async () => true,
        setHasSeenWelcome: async () => {},
        hasConfiguredSource: async () => true,
        setHasConfiguredSource: async () => {},
        hasImportedLocalBook: async () => false,
        setHasImportedLocalBook: async () => {},
        multiLanguageSearch: async () => false,
        setMultiLanguageSearch: async () => {},
        multiLanguageOnlineLookup: async () => false,
        setMultiLanguageOnlineLookup: async () => {},
        searchHistory: async () => [],
        setSearchHistory: async () => {},
      },
      sources: {
        initialize: async () => {},
        activeSource: () => sources[0] ?? null,
        availableSources: () => sources,
        getSource: (id) => sources.find((it) => it.id === id) ?? null,
        setActiveSource: async () => {},
        subscribeActiveSource: () => () => {},
        async recordSourceLoad(source, elapsed) {
          recorded.push({ source, elapsed });
          if (options.recordSourceLoad !== undefined) {
            await options.recordSourceLoad(source, elapsed);
          }
        },
      },
      downloads: {
        downloadStates: () => new Map(),
        subscribeDownloadStates: () => () => {},
        allTasks: async () => [],
        enqueueDownload: async () => {},
        pauseDownload: async () => {},
        resumeDownload: async () => {},
        cancelDownload: async () => {},
      },
      repository: {
        getAllBooksSync: async () => [],
        getBookBySourceResource: async () => null,
        getAllFavoritesSync: async () => [],
      },
      recordMetadata: new ReadingRecordMetadata({
        getString: async () => null,
        putString: async () => {},
      }),
      log: (message) => {
        logs.push(message);
        options.log?.(message);
      },
    });
    return { vm, recorded, logs };
  }

  it('a single-source search records one sample for that source', async () => {
    const s = source('js_a', async () => ({ kind: 'success' as const, data: [book('b1', 'js_a')] }));
    const { vm, recorded } = makeVm([s]);
    vm.search('原词');
    await vm.whenIdle();
    expect(recorded).toHaveLength(1);
    // Kotlin passes the same `source` instance it fetched with.
    expect(recorded[0]?.source).toBe(s);
    expect(Number.isFinite(recorded[0]?.elapsed)).toBe(true);
    expect(recorded[0]?.elapsed).toBeGreaterThanOrEqual(0);
  });

  it('a cache hit on the second search records no second sample', async () => {
    const s = source('js_a', async () => ({ kind: 'success' as const, data: [book('b1', 'js_a')] }));
    const { vm, recorded } = makeVm([s]);
    vm.search('原词');
    await vm.whenIdle();
    vm.search('原词');
    await vm.whenIdle();
    // The coordinator's 60 s result cache answers the repeat inside `search()`, before
    // the measurement block — exactly the Kotlin early `cached()?.let { return it }`.
    expect(recorded).toHaveLength(1);
  });

  it('an aggregate search records one sample per source that really fetched', async () => {
    // `supportComic` is what `aggregateSearch`'s source filter partitions on.
    const a = source('js_a', async () => ({ kind: 'success' as const, data: [book('ba', 'js_a')] }), {
      supportComic: true,
    });
    const b = source('js_b', async () => ({
      kind: 'error' as const,
      exception: new Error('失败'),
    }), { supportComic: true });
    const { vm, recorded } = makeVm([a, b]);
    vm.aggregateSearch('原词');
    await vm.whenIdle();
    // `b` returned an Error, so only `a` measured.
    expect(recorded.map((it) => it.source.id)).toEqual(['js_a']);
  });

  it('stays a silent no-op when the manager port has no recordSourceLoad yet', async () => {
    const s = source('js_a', async () => ({ kind: 'success' as const, data: [book('b1', 'js_a')] }));
    // Deliberately omit the optional port: the Kotlin default `{ _, _ -> }` no-op.
    const vm = new LibraryViewModel({
      prefs: {
        hasSeenWelcome: async () => true,
        setHasSeenWelcome: async () => {},
        hasConfiguredSource: async () => true,
        setHasConfiguredSource: async () => {},
        hasImportedLocalBook: async () => false,
        setHasImportedLocalBook: async () => {},
        multiLanguageSearch: async () => false,
        setMultiLanguageSearch: async () => {},
        multiLanguageOnlineLookup: async () => false,
        setMultiLanguageOnlineLookup: async () => {},
        searchHistory: async () => [],
        setSearchHistory: async () => {},
      },
      sources: {
        initialize: async () => {},
        activeSource: () => s,
        availableSources: () => [s],
        getSource: () => s,
        setActiveSource: async () => {},
        subscribeActiveSource: () => () => {},
      },
      downloads: {
        downloadStates: () => new Map(),
        subscribeDownloadStates: () => () => {},
        allTasks: async () => [],
        enqueueDownload: async () => {},
        pauseDownload: async () => {},
        resumeDownload: async () => {},
        cancelDownload: async () => {},
      },
      repository: {
        getAllBooksSync: async () => [],
        getBookBySourceResource: async () => null,
        getAllFavoritesSync: async () => [],
      },
      recordMetadata: new ReadingRecordMetadata({
        getString: async () => null,
        putString: async () => {},
      }),
    });
    vm.search('原词');
    await expect(vm.whenIdle()).resolves.toBeUndefined();
    // The search itself still succeeded — an unwired speed port must never fail it.
    expect(vm.uiStateState.value.kind).toBe('SearchResults');
  });

  it('a failing recordSourceLoad is logged and does not corrupt the search result', async () => {
    const s = source('js_a', async () => ({ kind: 'success' as const, data: [book('b1', 'js_a')] }));
    const { vm, recorded, logs } = makeVm([s], {
      recordSourceLoad: async () => {
        throw new Error('ordering 落盘失败');
      },
    });
    vm.search('原词');
    await vm.whenIdle();
    expect(recorded).toHaveLength(1);
    // Kotlin `viewModelScope.launch { … }`: the write failing cannot un-complete the search.
    expect(logs.some((m) => m.includes('ordering 落盘失败'))).toBe(true);
    expect(vm.uiStateState.value.kind).toBe('SearchResults');
  });
});
