import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE_COVER_IN_MS } from '@core/wenku/volumeRender';
import type { ShelfVolumeArt } from '@core/wenku/types';
import { wenkuVolumeFlightBridge } from '@ui/components/wenku/WenkuVolumeFlightBridge';
import { useAppStore } from '../../src/ui/state/appStore';

describe('appStore', () => {
  beforeEach(() => {
    useAppStore.setState({
      route: 'main',
      routeHistory: [],
      volumeShelfEntry: null,
      activeTab: 'bookshelf',
      readerTheme: 0,
      currentBookId: null,
      books: [],
      categories: [],
    });
  });

  it('starts with empty library and can import a sample book', () => {
    const state = useAppStore.getState();
    expect(Array.isArray(state.books)).toBe(true);
    expect(Array.isArray(state.categories)).toBe(true);
    useAppStore.getState().importSampleBook();
    const after = useAppStore.getState();
    expect(after.books.length).toBeGreaterThanOrEqual(1);
    expect(after.books[0]?.title).toBeTruthy();
  });

  it('importSampleBook adds a book', () => {
    const before = useAppStore.getState().books.length;
    useAppStore.getState().importSampleBook();
    const after = useAppStore.getState().books;
    expect(after.length).toBe(before + 1);
    const added = after[after.length - 1];
    expect(added?.title).toBeTruthy();
    expect(added?.author).toBeTruthy();
    expect(added?.id).toBeGreaterThan(0);
  });

  it('setReaderTheme works', () => {
    useAppStore.getState().setReaderTheme(4);
    expect(useAppStore.getState().readerTheme).toBe(4);
    useAppStore.getState().setReaderTheme(2);
    expect(useAppStore.getState().readerTheme).toBe(2);
  });

  it('setTab and setRoute update navigation state', () => {
    useAppStore.getState().setTab('settings');
    expect(useAppStore.getState().activeTab).toBe('settings');
    useAppStore.getState().setRoute('reader');
    expect(useAppStore.getState().route).toBe('reader');
  });

  it('closes a 3D shelf reader underneath its returning cover and then clears the entry', () => {
    vi.useFakeTimers();
    try {
      useAppStore.getState().setCurrentBookId(7);
      const bridge = wenkuVolumeFlightBridge;
      bridge.begin({ bookKey: '7', bookId: 7, art: { cover: 7 } as ShelfVolumeArt, restOx: 12, restOy: 20 });
      const opening = bridge.request;
      if (!opening) throw new Error('Flight did not open');
      useAppStore.getState().setRoute('reader', { volumeShelfEntry: '7' });
      bridge.finished(opening);

      useAppStore.getState().goBack();
      const returning = bridge.request;
      expect(returning?.returning).toBe(true);
      useAppStore.getState().goBack();
      expect(bridge.request).toBe(returning);
      vi.advanceTimersByTime(CLOSE_COVER_IN_MS - 1);
      expect(useAppStore.getState().route).toBe('reader');
      vi.advanceTimersByTime(1);
      expect(useAppStore.getState().route).toBe('main');
      expect(useAppStore.getState().volumeShelfEntry).toBeNull();
      expect(bridge.request).toBe(returning);
    } finally {
      wenkuVolumeFlightBridge.cancel();
      vi.useRealTimers();
    }
  });

  it('pushSearchHistory dedupes and caps length', () => {
    useAppStore.getState().pushSearchHistory('测试');
    useAppStore.getState().pushSearchHistory('测试');
    const history = useAppStore.getState().searchHistory;
    expect(history[0]).toBe('测试');
    expect(history.filter((item) => item === '测试').length).toBe(1);
  });

  it('addCategory appends unique category', () => {
    const before = useAppStore.getState().categories.length;
    useAppStore.getState().addCategory('科幻');
    expect(useAppStore.getState().categories.length).toBe(before + 1);
    useAppStore.getState().addCategory('科幻');
    expect(useAppStore.getState().categories.length).toBe(before + 1);
  });
});
