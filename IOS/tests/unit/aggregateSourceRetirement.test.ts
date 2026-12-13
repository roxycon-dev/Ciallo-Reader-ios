import { describe, expect, it, vi } from 'vitest';
import { LibraryViewModel } from '@core/library/libraryViewModel';
import { createSearchBook } from '@core/source/searchBook';
import { sourceSuccess } from '@core/source/sourceResult';
import { WebNovelSource } from '@core/source/impl/webNovelSource';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

function fixture(aliases?: Promise<void>) {
  const http = { request: async () => { throw new Error('unexpected HTTP'); } };
  const a = new WebNovelSource('sudugu', http);
  const b = new WebNovelSource('biquge_co', http);
  const available = [a, b];
  const result = (source: WebNovelSource) => sourceSuccess([
    createSearchBook({ id: '88', sourceId: source.id, title: '同名原创', author: '河岸' }),
  ]);
  const first = vi.spyOn(a, 'search').mockResolvedValue(result(a));
  const second = vi.spyOn(b, 'search').mockResolvedValue(result(b));
  const vm = new LibraryViewModel({
    sources: {
      initialize: async () => {},
      activeSource: () => available[0] ?? null,
      availableSources: () => available,
      getSource: (id) => available.find((s) => s.id === id) ?? null,
      setActiveSource: async () => {},
      subscribeActiveSource: () => () => {},
    },
    get prefs(): never { throw new Error('unexpected preferences'); },
    get downloads(): never { throw new Error('unexpected downloads'); },
    get repository(): never { throw new Error('unexpected repository'); },
    get recordMetadata(): never { throw new Error('unexpected reading history'); },
    keywordObserve: async function* () {
      await aliases;
      yield { added: ['第二词'], status: '', providers: [], origins: {} };
    },
  });
  vm.setAggregateKind('novel');
  vm.multiLanguageSearchState.value = !!aliases;
  const disable = () => { available.shift(); vm.invalidateSearchSource(a); };
  const ids = () => {
    const state = vm.uiStateState.value;
    if (state.kind !== 'AggregateResults') throw new Error('expected aggregate state');
    return state.groups.map((group) => group.sourceId).sort();
  };
  return { vm, a, b, result, first, second, disable, ids };
}

describe('aggregate source retirement', () => {
  it('removes only the disabled source even when both title and book ID match', async () => {
    const { vm, a, b, disable, ids, result } = fixture();
    vm.aggregateSearch('原词');
    await vm.whenIdle();
    expect(ids()).toEqual([a.id, b.id].sort());
    disable();
    expect(ids()).toEqual([b.id]);
    expect(vm.uiStateState.value).toMatchObject({ running: false, groups: [{ books: result(b).data }] });
  });

  it('aborts only A, ignores its late resolution and lets B finish', async () => {
    const { vm, a, b, first, second, result, disable, ids } = fixture();
    const started = gate(), releaseA = gate(), releaseB = gate();
    first.mockImplementationOnce(async () => { started.release(); await releaseA.wait; return result(a); });
    second.mockImplementationOnce(async () => { await releaseB.wait; return result(b); });
    vm.aggregateSearch('原词');
    await started.wait;
    disable();
    releaseA.release();
    releaseB.release();
    await vm.whenIdle();
    expect(first.mock.calls[0]?.[1]?.aborted).toBe(true);
    expect(second.mock.calls[0]?.[1]?.aborted).toBe(false);
    expect(ids()).toEqual([b.id]);
    expect(vm.uiStateState.value).toMatchObject({ running: false, groups: [{ books: result(b).data }] });
  });

  it('does not start a later alias on A and still completes the alias on B', async () => {
    vi.useFakeTimers();
    try {
      const aliases = gate();
      const { vm, b, first, second, disable, ids } = fixture(aliases.wait);
      vm.aggregateSearch('原词');
      await vi.advanceTimersByTimeAsync(0);
      disable();
      aliases.release();
      await vi.advanceTimersByTimeAsync(1_100);
      await vm.whenIdle();
      expect(first.mock.calls.map(([word]) => word)).toEqual(['原词']);
      expect(second.mock.calls.map(([word]) => word)).toEqual(['原词', '第二词']);
      expect(ids()).toEqual([b.id]);
      expect(vm.uiStateState.value).toMatchObject({ running: false });
    } finally {
      vi.useRealTimers();
    }
  });
});
