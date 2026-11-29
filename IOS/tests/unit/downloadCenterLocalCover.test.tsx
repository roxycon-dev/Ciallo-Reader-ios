/**
 * downloadCenterLocalCover.test.tsx — 下载中心「真实传输行」的封面优先级。
 *
 * 权威源：`NovelDownloadPanel.kt:297-366`（`DownloadTaskRow`）与
 * `ui/favorite/FavoriteCover.kt:26-93`（`favoriteCoverData` / `FavoriteCover`）：
 *
 *   · L324-329 每行封面是 `Box(44×62) { WenkuIcon(Book/Image); FavoriteCover(localCover, book.cover, …) }`
 *     —— 占位图标在下，真实封面盖在上面；
 *   · L160      小说行的 `localCover = localCovers[task.filePath.removePrefix("file://")]`；
 *   · L170      漫画行的 `localCover = localCovers[id]`；
 *   · `favoriteCoverData` 的顺序是「本地可用就用本地；本地不可用才用远端」，
 *     裂图后 `skipLocal = true` 退回远端。
 *
 * 本文件钉住 iOS 侧那条**生产链**，不是静态对等：
 *   ① `localCoverIdentity` 用 `sourceId + 资源 id` 连接下载任务与已入库书行
 *      （Android 是原地入库、`filePath` 能直接对上；iOS 的 `importLocalBook` 会把字节
 *      重写到 `imports/<uuid>/`，所以 `task.filePath` 永远对不上书行 —— 这是必须
 *      用身份而不是路径的原因）；
 *   ② 有真实本地路径时，`<img>` 的 `src` 是解码器产出的 `blob:` 地址（不是文件路径、
 *      也不是书源 URL），`data-download-cover="local"`；
 *   ③ 本地裂图后落到书源封面（`data-download-cover="source"`）；
 *   ④ 两路都不成只剩占位图标，**没有** `src=""`；
 *   ⑤ 受保护分类未解锁时两路都不解析（`hidden`）。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：`react-dom/client` + `act`。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from 'fast-png';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getPlatform, resetPlatformCache } from '@platform/index';
import type { FileSystemApi } from '@platform/interfaces';
import {
  DownloadRowCover,
  downloadCoverHidden,
  localCoverIdentity,
  normalizeLocalCoverPath,
} from '@ui/components/library/DownloadCenter';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: React.ReactNode): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = { host, root };
  mounted.push(entry);
  await act(async () => {
    root.render(node);
  });
  return entry;
}

/**
 * 两条封面通路都是异步的：`usePrivateImageSrc` 要等字节解码，`useSourceCover` 要等
 * 受限传输（jsdom 里 `IntersectionObserver` 不存在，它走「立即开始」分支，但请求本身
 * 仍要跨若干次微任务/定时器）。用 `act` 冲几轮，直到没有新的 DOM 变动为止。
 */
async function flush(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
    });
  }
}

let createdUrls = 0;
const realCreateObjectURL = globalThis.URL.createObjectURL;
const realRevokeObjectURL = globalThis.URL.revokeObjectURL;

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  resetPlatformCache();
  createdUrls = 0;
  /*
   * 只替身 `createObjectURL` / `revokeObjectURL`（jsdom 没有）。
   * 不能整体替换 `URL` —— 书源封面那条通路里的 `checkSourceUrl` 用的是 `new URL(url)`，
   * 换成普通对象会抛错，`useSourceCover` 的 `.catch(() => {})` 会把失败吞成「没有封面」。
   */
  globalThis.URL.createObjectURL = () => `blob:private-cover-${++createdUrls}`;
  globalThis.URL.revokeObjectURL = () => undefined;
  /*
   * 书源封面通路会先带请求头 `fetch` 一次（`useSourceCover` 的「② 带请求头取字节」），
   * 失败才回落到直连 `<img src=url>`。jsdom 里对 `cdn.example.com` 的真实 fetch 走 DNS，
   * 失败时机取决于机器/网络 —— 会让「本地解码失败 → 书源封面」这条用例时快时慢。
   * 这里固定成 TypeError（浏览器里 CORS 拒绝的样子），用例只钉「回落后的结果」。
   */
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  globalThis.URL.createObjectURL = realCreateObjectURL;
  globalThis.URL.revokeObjectURL = realRevokeObjectURL;
  resetPlatformCache();
});

/** 把一张真实 PNG 写进当前平台的文件系统，供 `usePrivateImageSrc` 解码。 */
async function writeCover(path: string): Promise<void> {
  const fs: FileSystemApi = getPlatform().fs;
  const png = encode({
    width: 2,
    height: 2,
    channels: 4,
    depth: 8,
    data: new Uint8Array(16).fill(255),
  });
  await fs.writeFile(path, png);
}

function coverImage(host: HTMLElement): HTMLImageElement | null {
  return host.querySelector<HTMLImageElement>('.download-center__cover-img');
}

describe('DownloadCenter：本地已批准封面的身份连接（不是 filePath 静态对等）', () => {
  it('`localCoverIdentity` 用 `sourceId + 资源 id`，两端 `getBookBySourceResource` 同一对', () => {
    // Kotlin `BookRepository.importDownloadedNovel` 的 `getBookBySourceResource(sourceId, snapshot.id)`；
    // 漫画行 `ComicLocalImporter` 写 `comicId = book.id`。
    expect(localCoverIdentity('src-a', 'book-1')).toBe('src-a\u0000book-1');
    // 不同的 (sourceId, resourceId) 组合不会撞键
    expect(localCoverIdentity('src-a', 'book-1')).not.toBe(localCoverIdentity('src-ab', 'ook-1'));
  });

  it('`normalizeLocalCoverPath` 去掉 `file://` 前缀，空串按「没有」', () => {
    expect(normalizeLocalCoverPath('file://imports/a/book.epub')).toBe('imports/a/book.epub');
    expect(normalizeLocalCoverPath('imports/a/book.epub')).toBe('imports/a/book.epub');
    expect(normalizeLocalCoverPath('   ')).toBeNull();
    expect(normalizeLocalCoverPath(null)).toBeNull();
    expect(normalizeLocalCoverPath(undefined)).toBeNull();
  });
});

describe('DownloadCenter：受保护分类的封面隐私', () => {
  const categories = [{ id: 4, name: '私密', isProtected: true }];
  const locked = { loaded: true, enabled: true, unlockedCategoryIds: [] as readonly number[] };
  const unlocked = { loaded: true, enabled: true, unlockedCategoryIds: [4] as readonly number[] };

  it('隐私模式关闭 / 分类未受保护 → 不隐藏', () => {
    expect(downloadCoverHidden({ category: '私密' }, categories, { ...locked, enabled: false })).toBe(false);
    expect(downloadCoverHidden({ category: '默认' }, categories, locked)).toBe(false);
    expect(downloadCoverHidden(null, categories, locked)).toBe(false);
  });

  it('隐私模式开启 + 分类受保护 → 未解锁时隐藏、解锁后显示', () => {
    expect(downloadCoverHidden({ category: '私密' }, categories, locked)).toBe(true);
    expect(downloadCoverHidden({ category: '私密' }, categories, unlocked)).toBe(false);
    // 隐私记录还没加载完时不冒充「已授权」
    expect(downloadCoverHidden({ category: '私密' }, categories, { ...locked, loaded: false })).toBe(false);
  });
});

describe('DownloadCenter：真实本地路径优先，书源封面兜底', () => {
  it('有真实本地路径时画解码后的 blob，而不是文件路径或书源 URL', async () => {
    await writeCover('imports/book-1/cover.png');
    const entry = await mount(
      <DownloadRowCover
        local="file://imports/book-1/cover.png"
        remote="https://cdn.example.com/remote.jpg"
        source={null}
        isComic={false}
        hidden={false}
      />,
    );
    const img = coverImage(entry.host);
    expect(img).not.toBeNull();
    expect(img?.src).toMatch(/^blob:/);
    expect(img?.src).not.toContain('imports/book-1');
    expect(img?.src).not.toContain('cdn.example.com');
    expect(img?.getAttribute('data-download-cover')).toBe('local');
  });

  it('本地路径读不出字节时落到书源封面', async () => {
    // 不写文件：解码器返回 null → 本地不可用
    const entry = await mount(
      <DownloadRowCover
        local="file://imports/missing/cover.png"
        remote="https://cdn.example.com/remote.jpg"
        source={null}
        isComic={false}
        hidden={false}
      />,
    );
    await flush();
    const img = coverImage(entry.host);
    expect(img?.getAttribute('data-download-cover')).toBe('source');
    expect(img?.getAttribute('src')).toBe('https://cdn.example.com/remote.jpg');
  });

  it('本地图裂图（onError）后换成书源封面', async () => {
    await writeCover('imports/book-2/cover.png');
    const entry = await mount(
      <DownloadRowCover
        local="file://imports/book-2/cover.png"
        remote="https://cdn.example.com/fallback.jpg"
        source={null}
        isComic={false}
        hidden={false}
      />,
    );
    await flush();
    expect(coverImage(entry.host)?.getAttribute('data-download-cover')).toBe('local');
    const img = coverImage(entry.host);
    await act(async () => {
      img?.dispatchEvent(new Event('error'));
    });
    await flush();
    expect(coverImage(entry.host)?.getAttribute('data-download-cover')).toBe('source');
    expect(coverImage(entry.host)?.getAttribute('src')).toBe('https://cdn.example.com/fallback.jpg');
  });

  it('两路都不成：只有占位图标，没有 `src=""`（不让 WebView 去请求宿主页）', async () => {
    const entry = await mount(
      <DownloadRowCover local={null} remote={null} source={null} isComic={false} hidden={false} />,
    );
    expect(coverImage(entry.host)).toBeNull();
    expect(entry.host.querySelector('.download-center__cover-icon')).not.toBeNull();
    // 整个子树里没有任何空 src 的图片
    for (const node of entry.host.querySelectorAll('img')) {
      expect(node.getAttribute('src')).not.toBe('');
    }
  });

  it('受保护分类未解锁：本地图与书源图都不解析', async () => {
    await writeCover('imports/secret/cover.png');
    const entry = await mount(
      <DownloadRowCover
        local="file://imports/secret/cover.png"
        remote="https://cdn.example.com/secret.jpg"
        source={null}
        isComic={false}
        hidden
      />,
    );
    expect(coverImage(entry.host)).toBeNull();
    expect(await getPlatform().fs.exists('imports/secret/cover.png')).toBe(true);
  });
});
