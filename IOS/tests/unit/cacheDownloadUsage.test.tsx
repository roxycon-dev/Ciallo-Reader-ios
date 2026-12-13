import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { getPlatform, getPlatformKind, resetPlatformCache } from '@platform/index';
import { CacheManagementPage } from '@ui/pages/CacheManagementPage';

it('counts downloaded books on the default platform route without exposing filenames or delete actions', async () => {
  expect(getPlatformKind()).toBe('web-mock');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const { fs } = getPlatform();
    await fs.writeFile('downloads/fixture-book.txt', new Uint8Array(3072));
    await fs.writeFile('downloads/fixture-next.tmp', new Uint8Array(1024));
    await fs.writeFile('downloads/fixture-next.resume', new Uint8Array(1024));
    await fs.writeFile('downloads/fixture-book.txt.part', new Uint8Array(1024));
    await fs.writeFile('downloads/fixture-dir.txt/nested.txt', new Uint8Array(1024));
    await fs.writeFile('downloads/.fixture-hidden.txt', new Uint8Array(1024));
    await fs.writeFile('outside/fixture-ignore.txt', new Uint8Array(1024));
    const read = vi.spyOn(fs, 'readFile');
    const remove = vi.spyOn(fs, 'delete');
    await act(async () => { root.render(<CacheManagementPage />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const row = [...host.querySelectorAll('.cache-row')]
      .find(el => el.querySelector('.cache-row__name')?.textContent === '离线书籍');
    expect(row?.querySelector('.cache-row__size')?.textContent).toBe('3 KB');
    expect(row?.closest('.cache-zone')?.querySelector('h2')?.textContent).toBe('离线内容与个人文件');
    expect(host.querySelector('.cache-overview__total')?.textContent).toBe('3 KB');
    expect(host.textContent).not.toContain('fixture-');
    expect(row?.getAttribute('role')).toBeNull();
    expect(row?.querySelector('button')).toBeNull();
    expect(host.querySelector('button:disabled')?.textContent).toContain('清理可再生缓存');
    expect(read.mock.calls.some(([path]) => path.startsWith('downloads/'))).toBe(false);
    expect(remove).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlatformCache();
  }
});
