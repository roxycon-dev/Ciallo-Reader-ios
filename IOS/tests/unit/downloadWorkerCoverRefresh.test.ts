/**
 * downloadWorkerCoverRefresh.test.ts —— `DownloadWorker.kt:332-345` 的封面补抓落点。
 *
 * 只锁「下载完成后、COMPLETED 之前」这一段：
 *   · 取到更宽的封面 → 写 `download_covers/<uuid>.img`，条件更新命中 1 行 → 保留文件；
 *   · 条件更新命中 0 行（书已被替换/删除）→ 删除刚写的文件，**不**留下孤儿 `.img`；
 *   · 请求失败 / 尺寸不更宽 → 完全不落盘，当前本地封面保持原样；
 *   · 发给封面请求的头里**没有**下载任务的 Cookie（不泄露私有凭据）；
 *   · 没有 `covers` 端口时整个步骤跳过，下载与 COMPLETED 记账照旧。
 */
import { describe, expect, it, vi } from 'vitest';

import { performDownloadTask } from '@core/download/downloadWorker';
import { DownloadProgressBroadcaster } from '@core/download/downloadProgressBroadcaster';
import { NovelDownloadStore } from '@core/download/novelDownloadStore';
import type { DownloadTaskRecord, DownloadTaskStore } from '@core/download/downloadTaskRepository';
import type { FileSystemApi, HttpClient, HttpRequest, HttpStreamResponse } from '@platform/interfaces';
import { MemoryFileSystem } from '@platform/web-mock/memoryFileSystem';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';

/** 最小 PNG 头：`probeImageSize` 只读 `IHDR` 与大端宽高。 */
function pngOf(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  bytes.set([width >>> 24, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff], 16);
  bytes.set([height >>> 24, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff], 20);
  return bytes;
}

const BOOK_TEXT = new TextEncoder().encode('第一章 封面补抓\n\n正文内容。\n');
const REMOTE_COVER = 'https://img.example.org/cover.jpg';
/** `downloadedCoverHeaders('wenku8_library', null)` 的站点默认 `Referer`。 */
const SOURCE_REFERER = 'https://wenku8.ywy.moe/';

interface Scenario {
  fs: FileSystemApi;
  dao: DownloadTaskStore;
  rows: Map<string, DownloadTaskRecord>;
  secrets: MemorySecureStore;
  novels: NovelDownloadStore;
  broadcaster: DownloadProgressBroadcaster;
  http: HttpClient;
  requests: HttpRequest[];
  updates: Array<{ id: number; filePath: string; coverPath: string }>;
}

interface ScenarioOptions {
  /** 远程封面字节；`null` = 返回 404。缺省是一张 1200×800 的 PNG。 */
  coverBytes?: Uint8Array | null;
  /** 条件更新的受影响行数（Android `updateDownloadedCover(...) == 1`）。 */
  updatedRows?: number;
}

function fixture(options: ScenarioOptions = {}): Scenario {
  const memory = new MemoryFileSystem(), secrets = new MemorySecureStore(), rows = new Map<string, DownloadTaskRecord>();
  const task: DownloadTaskRecord = {
    id: 'fixture', sourceId: 'wenku8_library', title: '封面测试', author: '', coverUrl: REMOTE_COVER,
    downloadUrl: 'https://fixture.test/book.txt', format: 'txt', status: 'PENDING', downloadedBytes: 0,
    totalBytes: 0, filePath: 'downloads/book.txt', errorMessage: null, updatedAt: 1,
  };
  rows.set(task.id, task);
  const save = async (row: DownloadTaskRecord): Promise<void> => { rows.set(row.id, { ...row }); };
  const dao: DownloadTaskStore = {
    insertTask: save, insertOrUpdate: save, updateTask: save,
    getTask: async (id) => rows.get(id) ?? null,
    deleteTask: async (id) => { rows.delete(id); },
    getActiveTasks: async () => [...rows.values()],
    getAllTasks: async () => [...rows.values()],
    getTasksByBook: async () => [],
    updateProgress: async (id, downloadedBytes, totalBytes) => {
      rows.set(id, { ...rows.get(id)!, downloadedBytes, totalBytes });
    },
    updateState: async (id, status) => { rows.set(id, { ...rows.get(id)!, status }); },
    updateProgressAndStatus: async (id, status, downloadedBytes, totalBytes, errorMessage) => {
      rows.set(id, { ...rows.get(id)!, status, downloadedBytes, totalBytes, errorMessage: errorMessage ?? null });
    },
  };
  const fs: FileSystemApi = {
    readFile: (path) => memory.readFile(path),
    writeFile: (path, data) => memory.writeFile(path, data),
    exists: (path) => memory.exists(path),
    delete: (path) => memory.delete(path),
    list: (path) => memory.list(path),
    size: (path) => memory.size(path),
    move: (from, to) => memory.move(from, to),
    appendFile: async (path, bytes) => {
      const old = await memory.readFile(path), next = new Uint8Array(old.length + bytes.length);
      next.set(old); next.set(bytes, old.length); await memory.writeFile(path, next);
    },
  };
  const requests: HttpRequest[] = [], updates: Scenario['updates'] = [];
  const coverBody = options.coverBytes === undefined ? pngOf(1200, 800) : options.coverBytes;
  const http: HttpClient = {
    async request(request) {
      requests.push(request);
      if (request.url === REMOTE_COVER) {
        return { status: coverBody === null ? 404 : 200, headers: {}, url: request.url,
          body: coverBody ?? new Uint8Array() };
      }
      return { status: 200, headers: {}, url: request.url, body: BOOK_TEXT };
    },
    consume: async <T,>(request: HttpRequest, consumer: (response: HttpStreamResponse) => Promise<T>): Promise<T> => {
      requests.push(request);
      async function* chunks() { yield BOOK_TEXT; }
      return consumer({ status: 200, headers: {}, url: request.url, size: BOOK_TEXT.length, chunks: chunks() });
    },
  };
  return {
    fs, dao, rows, secrets,
    novels: new NovelDownloadStore({ getString: async () => null, putString: async () => true, remove: async () => {} }),
    broadcaster: new DownloadProgressBroadcaster(), http, requests, updates,
  };
}

/** 组装 worker deps；`covers: undefined` = 宿主没有接这个端口（见最后一个用例）。 */
function workerDeps(scenario: Scenario, options: ScenarioOptions = {}) {
  const updateDownloadedCover = vi.fn(async (id: number, filePath: string, coverPath: string) => {
    scenario.updates.push({ id, filePath, coverPath });
    return options.updatedRows ?? 1;
  });
  return {
    updateDownloadedCover,
    deps: {
      fs: scenario.fs,
      dao: scenario.dao,
      secrets: scenario.secrets,
      novels: scenario.novels,
      broadcaster: scenario.broadcaster,
      http: scenario.http,
      downloadsDir: 'downloads',
      importer: {
        importDownloadedNovel: async () => {},
        importBookFromUri: async () => {},
      },
      covers: {
        importedBook: async () => ({ id: 7, filePath: 'imports/abc/book.txt', coverUri: 'imports/abc/cover.jpg' }),
        updateDownloadedCover,
      },
    },
  };
}

describe('download completion refreshes the cover before COMPLETED', () => {
  it('writes download_covers/<uuid>.img and keeps it when exactly one book row matched', async () => {
    const scenario = fixture();
    const { deps, updateDownloadedCover } = workerDeps(scenario);

    expect(await performDownloadTask('fixture', deps)).toBe('success');
    expect(scenario.rows.get('fixture')?.status).toBe('COMPLETED');

    const coverCall = scenario.requests.find((request) => request.url === REMOTE_COVER);
    expect(coverCall?.headers).toMatchObject({ Referer: SOURCE_REFERER });
    // 私有凭据一个都不带：封面请求复用通用封面 UA + 防盗链 Referer。
    expect(Object.keys(coverCall?.headers ?? {}).map((name) => name.toLowerCase()))
      .not.toContain('cookie');

    expect(updateDownloadedCover).toHaveBeenCalledOnce();
    expect(scenario.updates).toHaveLength(1);
    const [call] = scenario.updates;
    expect([call?.id, call?.filePath]).toEqual([7, 'imports/abc/book.txt']);
    expect(call?.coverPath).toMatch(/^download_covers\/[0-9a-f-]+\.img$/);
    // 采纳后归属书架行：文件留在盘上，且没有残留的 `.tmp`。
    expect(await scenario.fs.exists(call!.coverPath)).toBe(true);
    expect(await scenario.fs.exists(`${call!.coverPath}.tmp`)).toBe(false);
  });

  it('deletes the written cover when the conditional update matches no row', async () => {
    const scenario = fixture({ updatedRows: 0 });
    const { deps, updateDownloadedCover } = workerDeps(scenario, { updatedRows: 0 });

    expect(await performDownloadTask('fixture', deps)).toBe('success');
    expect(updateDownloadedCover).toHaveBeenCalledOnce();
    expect(await scenario.fs.list('download_covers')).toEqual([]);
    expect(scenario.rows.get('fixture')?.status).toBe('COMPLETED');
  });

  it('leaves the current local cover untouched when the remote cover is unavailable', async () => {
    const scenario = fixture({ coverBytes: null });
    const current = pngOf(300, 400);
    await scenario.fs.writeFile('imports/abc/cover.jpg', current);
    const { deps, updateDownloadedCover } = workerDeps(scenario);

    expect(await performDownloadTask('fixture', deps)).toBe('success');
    expect(updateDownloadedCover).not.toHaveBeenCalled();
    // 没有落盘任何新封面，原封面字节一个都没变。
    expect(await scenario.fs.list('download_covers')).toEqual([]);
    expect(await scenario.fs.readFile('imports/abc/cover.jpg')).toEqual(current);
  });

  it('does not replace a wider local cover with a narrower remote one', async () => {
    const scenario = fixture({ coverBytes: pngOf(200, 400) });
    await scenario.fs.writeFile('imports/abc/cover.jpg', pngOf(1200, 800));
    const { deps, updateDownloadedCover } = workerDeps(scenario);

    expect(await performDownloadTask('fixture', deps)).toBe('success');
    expect(updateDownloadedCover).not.toHaveBeenCalled();
    expect(await scenario.fs.list('download_covers')).toEqual([]);
  });

  it('skips the whole step when no covers port is injected (behaviour before wiring)', async () => {
    const scenario = fixture();
    const { covers: _covers, ...withoutCovers } = workerDeps(scenario).deps;

    expect(await performDownloadTask('fixture', withoutCovers)).toBe('success');
    expect(scenario.updates).toEqual([]);
    expect(scenario.requests.some((request) => request.url === REMOTE_COVER)).toBe(false);
    expect(scenario.rows.get('fixture')?.status).toBe('COMPLETED');
  });
});
