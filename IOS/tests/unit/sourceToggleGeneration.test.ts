import { expect, it, vi } from 'vitest';
import { SourceSearchCoordinator } from '@core/library/librarySearchCoordinator';
import { WebNovelSource } from '@core/source/impl/webNovelSource';
import { createSearchBook } from '@core/source/searchBook';
import { sourceSuccess } from '@core/source/sourceResult';

it('rejects late source results after a toggle without resetting the site gate or cooldown', async () => {
  const source = new WebNovelSource('sudugu', { request: async () => { throw new Error('unexpected HTTP'); } });
  const found = (title: string) => sourceSuccess([
    createSearchBook({ sourceId: source.id, id: '88', title, author: '河岸' }),
  ]);
  const fresh = vi.fn(async () => found('金桥'));
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  vi.useFakeTimers();
  try {
    const coordinator = new SourceSearchCoordinator(1_100, 60_000, Date.now);
    const old = coordinator.search(source, '桥', async () => { await pending; return found('蓝桥'); });
    await vi.advanceTimersByTimeAsync(0);
    coordinator.invalidate(source.id);
    const next = coordinator.search(source, '桥', fresh);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fresh).not.toHaveBeenCalled();
    release();
    await expect(old).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(1_099);
    expect(fresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await next).toEqual(found('金桥'));
    expect(await coordinator.search(source, '桥', fresh)).toEqual(found('金桥'));
    expect(fresh).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
