/**
 * readingRecordCoverLocal.test.tsx — 统计页阅读封面（`ReadingRecordCover.tsx`）的
 * 「应用私有本地封面」解析。
 *
 * 权威源：
 *   · `ui/components/ReadingRecordCover.kt:15-27` —— `ImageRequest.Builder().data(cover)`，
 *     `cover: Any`（`Uri` / `File` / URL / 裸路径）**交给 Coil**；Coil 对 `File`/`Uri`
 *     自己读字节，所以 Android 上「本地导入书的封面」是能画出来的。
 *   · 调用点 `StatisticsScreen.kt:723-733`：`val cover = localBook?.coverUri ?: recordCovers[id]`
 *     —— `localBook.coverUri` 就是**应用私有路径**（`localBookImport.ts:198` 写
 *     `imports/<uuid>/cover.<ext>`，`libraryComicLocalImporter.ts:622` 写章节目录里的 cover 文件）。
 *
 * iOS 侧没有 Coil：WKWebView 不能直接读应用私有路径（`usePrivateImageSrc.ts:5` 的前提），
 * 必须换成字节解码器产出的 `blob:` 地址。本文件钉住这条：
 *   ① 裸路径 / `file://` 应用私有封面 → `<img src>` 是 `blob:`，不是文件路径；
 *   ② 读不出字节 → 占位框，且绝不留下 `src="file://…"`（裂图）；
 *   ③ `http(s)` 封面保持既有行为（直接 URL，`data-cover-headers` 仍只是惰性载荷）；
 *   ④ 全程不发起任何网络请求（本地封面不需要传输层）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encode } from 'fast-png';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { getPlatform, resetPlatformCache } from '@platform/index';
import type { FileSystemApi } from '@platform/interfaces';
import { ReadingRecordCover, coverLane, resolveCoverUrl } from '@ui/components/ReadingRecordCover';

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

/** 私有封面的解码是异步的：`act` 冲几轮直到 DOM 稳定。 */
async function flush(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    });
  }
}

const realCreateObjectURL = globalThis.URL.createObjectURL;
const realRevokeObjectURL = globalThis.URL.revokeObjectURL;
let createdUrls = 0;
let fetchCalls = 0;

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  resetPlatformCache();
  createdUrls = 0;
  fetchCalls = 0;
  vi.stubGlobal('fetch', () => {
    fetchCalls += 1;
    return Promise.resolve(new Response('', { status: 200 }));
  });
  // jsdom 没有 object URL；只替身这两个（`checkSourceUrl` 仍要真实的 `URL`）。
  globalThis.URL.createObjectURL = () => `blob:private-cover-${++createdUrls}`;
  globalThis.URL.revokeObjectURL = () => undefined;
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

/** 把一张真实 PNG 写进平台文件系统（模拟 `imports/…/cover.png`）。 */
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

function cover(host: HTMLElement): HTMLImageElement | null {
  return host.querySelector<HTMLImageElement>('img.reading-record-cover');
}

describe('ReadingRecordCover：应用私有本地封面（Android `data(File/Uri)` 的等价物）', () => {
  it('裸路径封面 → `<img src>` 是解码后的 blob，不是应用私有路径', async () => {
    await writeCover('imports/record-a/cover.png');
    const entry = await mount(<ReadingRecordCover cover="imports/record-a/cover.png" />);
    await flush();

    const img = cover(entry.host);
    expect(img, '本地封面应经字节解码器上屏').not.toBeNull();
    expect(img?.src).toMatch(/^blob:/);
    expect(img?.src).not.toContain('imports/record-a');
    expect(img?.getAttribute('src')).not.toMatch(/^file:/);
    expect(fetchCalls).toBe(0);
  });

  it('`file://` 应用私有封面同样解码（WebView 读不了私有路径，路径本身不能当 src）', async () => {
    await writeCover('imports/record-b/cover.png');
    const entry = await mount(<ReadingRecordCover cover="file://imports/record-b/cover.png" />);
    await flush();

    const img = cover(entry.host);
    expect(img).not.toBeNull();
    expect(img?.src).toMatch(/^blob:/);
    expect(fetchCalls).toBe(0);
  });

  it('本地字节读不出 → 占位框，绝不留下 `src="file://…"` 裂图', async () => {
    const entry = await mount(<ReadingRecordCover cover="imports/record-missing/cover.png" />);
    await flush();

    expect(cover(entry.host)).toBeNull();
    expect(entry.host.querySelector('.reading-record-cover')).not.toBeNull();
    for (const node of entry.host.querySelectorAll('img')) {
      expect(node.getAttribute('src')).not.toMatch(/^file:/);
    }
    expect(fetchCalls).toBe(0);
  });
});

describe('ReadingRecordCover：远端书源封面的既有行为不变', () => {
  it('`http(s)` 封面仍直接上屏，headers 只是惰性载荷（不发起宿主请求）', async () => {
    const entry = await mount(
      <ReadingRecordCover
        cover="https://cdn.example.test/record.jpg"
        sourceId="alice"
        headers={{ Referer: 'https://alice.test/' }}
      />,
    );
    await flush();

    const img = cover(entry.host);
    expect(img?.getAttribute('src')).toBe('https://cdn.example.test/record.jpg');
    expect(img?.getAttribute('data-cover-headers')).toBe('Referer=https://alice.test/');
    expect(fetchCalls).toBe(0);
  });

  it('zlibrary 的 Referer 只追加到 http(s) URL 上，本地句柄不会被改写', () => {
    // Kotlin 是 `addHeader("Referer", …)`；Web 等价物是查询参数，但它只对 http(s) 成立。
    expect(resolveCoverUrl('https://covers.example.test/a.jpg', 'zlibrary')).toContain('referer=');
    expect(resolveCoverUrl('data:image/png;base64,AA', 'zlibrary')).toBe('data:image/png;base64,AA');
    expect(resolveCoverUrl('blob:private-1', 'zlibrary')).toBe('blob:private-1');
    // 应用私有路径不再被拼成 `file://` 交给 `<img>`
    expect(resolveCoverUrl('imports/a/cover.png', null)).toBeNull();
    expect(resolveCoverUrl('file://imports/a/cover.png', null)).toBeNull();
    expect(coverLane('imports/a/cover.png')).toBe('private');
    expect(coverLane('https://x.test/a.jpg')).toBe('remote');
    expect(coverLane('   ')).toBe('none');
  });
});
