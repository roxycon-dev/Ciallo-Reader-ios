/**
 * nativeBackgroundDownloads.test.ts —— iOS 后台整本下载的定点恢复行为。
 *
 * Android 对照（`novel-reader-unified/.../download/DownloadWorker.kt`）：
 *   · L174-176 `offset` 只在 `.resume` 的 url/validator 与本次请求一致时续传；
 *   · L364-371 `IOException` → `Result.retry()`，保留 `.tmp` 继续；
 *   · L114 PAUSED/CANCELLED 直接 `Result.success()`（显式暂停/取消拥有终态）；
 *   · L345-353 取消时 `recordInterruption` 先落 PAUSED，再抛 `CancellationException`。
 *
 * iOS 的等价物是 URLSession 的 resume data（`NSURLSessionDownloadTaskResumeData`）。
 * 本用例锁定三件真会丢数据的事：
 *   1. 原生报告可恢复中断时，续传数据必须留在**同一请求指纹**下，重试时真的复用；
 *   2. 匹配的已验证完成、显式暂停/丢弃意图不被后到的回调覆盖；
 *   3. 恢复不可用/额度用尽时回落到普通 HTTP 路径（Range 由上层负责），不放宽鉴权。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { NativeBackgroundDownloads } from '@platform/ios-native/nativeBackgroundDownloads';

type Status =
  | { state: 'ready'; status: number; headers: Record<string, string>; url: string; size: number }
  | { state: 'missing' }
  | { state: 'running'; written: number; total: number }
  | { state: 'failed'; error: string; resume?: boolean };

interface NativeFake {
  start: (input: { key: string; url: string; headers: Record<string, string> }) => Promise<void>;
  status: (input: { key: string }) => Promise<Status>;
  read: (input: { key: string; offset: number; length: number }) => Promise<{ data: string }>;
  stop: (input: { key: string; keep: boolean }) => Promise<void>;
}

const READY: Status = { state: 'ready', status: 200, headers: { 'content-type': 'application/epub+zip' }, url: 'https://cdn.test/book.epub', size: 4 };
const body = new Uint8Array([1, 2, 3, 4]);

function fake(statuses: Status[]): NativeFake & { start: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> } {
  const queue = [...statuses];
  return {
    start: vi.fn(async () => {}),
    status: vi.fn(async () => queue.length > 1 ? queue.shift()! : queue[0]!),
    read: vi.fn(async ({ offset, length }) => ({ data: btoa(String.fromCharCode(...body.slice(offset, offset + length))) })),
    stop: vi.fn(async () => {}),
  };
}

const request = { url: 'https://cdn.test/book.epub', method: 'GET' as const, headers: { 'Accept-Encoding': 'identity' } };
const collect = async (response: { size: number; chunks: AsyncIterable<Uint8Array> }) => {
  const out: number[] = [];
  for await (const chunk of response.chunks) out.push(...chunk);
  return out;
};

describe('iOS 后台下载：可恢复中断绑定请求指纹', () => {
  it('原生报告 recoverable resume 时重试同一请求，而不是丢弃续传数据', async () => {
    const native = fake([{ state: 'running', written: 2, total: 4 }, { state: 'failed', error: '后台下载连接中断', resume: true }, READY]);
    const progress: Array<[number, number]> = [];
    const result = await new NativeBackgroundDownloads(native).consume('book-1', 'fixture', request, (a, b) => progress.push([a, b]),
      async (response) => collect(response));
    expect(result?.value).toEqual([1, 2, 3, 4]);
    expect(native.start).toHaveBeenCalledTimes(2);
    // 两次 start 携带同一 URL/头部 → 原生侧指纹一致，才能取到 .resume。
    expect(native.start.mock.calls[0]![0]).toEqual(native.start.mock.calls[1]![0]);
    expect(progress).toEqual([[2, 4]]);
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: false }); // 只在读完后释放
  });

  it('把可恢复中断计为可恢复任务，让上层重新排队（Android restorable/retry 等价）', async () => {
    const native = fake([{ state: 'failed', error: '后台下载连接中断', resume: true }]);
    expect(await new NativeBackgroundDownloads(native).restorable('book-1')).toBe(true);
    native.status.mockResolvedValueOnce({ state: 'failed', error: '后台下载连接中断' });
    expect(await new NativeBackgroundDownloads(native).restorable('book-2')).toBe(false);
    expect(await new NativeBackgroundDownloads(fake([{ state: 'missing' }])).restorable('book-3')).toBe(false);
  });

  it('恢复额度用尽后回落到普通 HTTP 路径并丢弃原生槽位', async () => {
    const native = fake([{ state: 'failed', error: '后台下载连接中断', resume: true }]);
    const result = await new NativeBackgroundDownloads(native).consume('book-1', 'fixture', request, () => {}, async (r) => collect(r));
    expect(result).toBeNull();
    expect(native.start).toHaveBeenCalledTimes(3); // 首次 + 两次原地恢复
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: false });
  });

  it('恢复不可用时立刻回落，不重复请求', async () => {
    const native = fake([{ state: 'failed', error: '后台下载连接中断' }]);
    const result = await new NativeBackgroundDownloads(native).consume('book-1', 'fixture', request, () => {}, async (r) => collect(r));
    expect(result).toBeNull();
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: false });
  });
});

describe('iOS 后台下载：完成态与显式意图不被后到回调覆盖', () => {
  it('匹配的已验证完成仍然被接受，不因 metadata 复查而重下', async () => {
    const native = fake([READY]);
    const result = await new NativeBackgroundDownloads(native).consume('book-1', 'fixture', request, () => {}, async (r) => collect(r));
    expect(result?.value).toEqual([1, 2, 3, 4]);
    expect(native.start).toHaveBeenCalledTimes(1);
  });

  it('401/403 视为鉴权边界，交回原 HTTP 链路（带 Cookie）而不是在无凭据会话里重试', async () => {
    const native = fake([{ state: 'ready', status: 403, headers: {}, url: request.url, size: 0 }]);
    expect(await new NativeBackgroundDownloads(native).consume('book-1', 'fixture', request, () => {}, async (r) => collect(r))).toBeNull();
    expect(native.start).toHaveBeenCalledTimes(1);
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: false });
  });

  it('显式暂停保留检查点并抛 AbortError，不再尝试二次启动', async () => {
    const native = fake([{ state: 'running', written: 1, total: 4 }]);
    const controller = new AbortController();
    const running = new NativeBackgroundDownloads(native).consume('book-1', 'fixture', { ...request, signal: controller.signal },
      () => controller.abort(), async (r) => collect(r));
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: true });
    expect(native.stop).not.toHaveBeenCalledWith({ key: expect.any(String), keep: false });
    expect(native.start).toHaveBeenCalledTimes(1);
  });

  it('桥接异常也保留检查点（keep: true）而不是删除已完成/可续传的工作', async () => {
    const native = fake([READY]);
    native.start.mockImplementationOnce(async () => { throw new Error('bridge'); });
    expect(await new NativeBackgroundDownloads(native).consume('book-1', 'fixture', request, () => {}, async (r) => collect(r))).toBeNull();
    expect(native.stop).toHaveBeenCalledWith({ key: expect.any(String), keep: true });
  });
});

describe('iOS 后台下载：既有安全边界不被放宽', () => {
  const mk = () => new NativeBackgroundDownloads(fake([READY]));
  const call = (port: NativeBackgroundDownloads, req: Parameters<NativeBackgroundDownloads['consume']>[2], sourceId = 'fixture') =>
    port.consume('book-1', sourceId, req, () => {}, async (r) => collect(r));

  it('只接受无凭据的公开 HTTPS GET', async () => {
    expect(await call(mk(), { url: 'https://cdn.test/a', method: 'POST' })).toBeNull();
    expect(await call(mk(), { url: 'http://cdn.test/a', method: 'GET' })).toBeNull();
    expect(await call(mk(), { url: 'https://user:pw@cdn.test/a', method: 'GET' })).toBeNull();
    expect(await call(mk(), { url: 'https://cdn.test/a', method: 'GET', headers: { Cookie: 'sid=1' } })).toBeNull();
    expect(await call(mk(), { url: 'https://cdn.test/a', method: 'GET', headers: { Referer: 'https://z.test' } })).toBeNull();
    expect(await call(mk(), { url: 'https://cdn.test/a', method: 'GET' }, 'zlibrary')).toBeNull();
  });

  it('跨域重定向目标由原生校验 HTTPS，JS 侧不吞掉 Range 请求语义', async () => {
    const native = fake([READY]);
    await new NativeBackgroundDownloads(native).consume('book-1', 'fixture',
      { ...request, headers: { 'Accept-Encoding': 'identity', Range: 'bytes=8-' } }, () => {}, async (r) => collect(r));
    expect(native.start).not.toHaveBeenCalled(); // Range 不在允许头内 → 回落保留 If-Range/校验器语义
  });
});

/**
 * Swift 无法在 Windows 上编译，这里只锁源码级不变量（与仓库既有 Swift 断言同风格）：
 * resume 数据必须带指纹保存、重复 start 前读取、完成态先于 error 判定、代际判定挡住迟到回调。
 */
describe('ReaderBackgroundDownloadsPlugin.swift：恢复检查点源码不变量', () => {
  const swift = readFileSync(path.resolve(import.meta.dirname, '../../ios/App/App/Plugins/ReaderBackgroundDownloadsPlugin.swift'), 'utf8').replace(/\r/g, '');

  it('resume 数据与请求指纹一起落盘，且只在与指纹一致时复用', () => {
    expect(swift).toContain('try self.saveResume(data, key: key, fingerprint: fingerprint)');
    expect(swift).toContain('guard let stamp = try? String(contentsOf: files(key, "fingerprint"), encoding: .utf8), stamp == fingerprint');
    expect(swift).toContain('wasDiscarded ? nil : self.parkedResume(key, fingerprint: fingerprint)');
    expect(swift).toContain('resume.map { self.session.downloadTask(withResumeData: $0) } ?? self.session.downloadTask(with: request)');
  });

  it('可恢复中断来自 NSURLSessionDownloadTaskResumeData，而不是「试过就丢」', () => {
    expect(swift).toContain('ns.userInfo[NSURLSessionDownloadTaskResumeData]');
    expect(swift).toContain('"resume": self.hasResume(key, fingerprint: item.fingerprint)');
  });

  it('迟到回调按代际与持久化归属拦截，不覆盖替换后的工作', () => {
    expect(swift).toContain('private func isCurrent(_ task: URLSessionTask) -> Bool');
    expect(swift).toContain('owns(item.key, request: item.request)');
    expect(swift).toContain('let owner = fingerprint + "." + UUID().uuidString');
    expect(swift).toContain('try self.claim(key, request: owner)');
    expect(swift).toContain('!self.hasDiscardIntent(key) else { call.resolve(); return }');
    expect(swift).toContain('!discarded.contains(downloadTask.taskIdentifier), !hasDiscardIntent(item.key) else { return }');
    expect(swift).toContain('if let existing = metadata(item.key), existing.fingerprint == item.fingerprint, completed(existing, key: item.key) { return }');
    expect(swift).toContain('if let existing = metadata(item.key), existing.fingerprint != item.fingerprint || existing.status != nil { return }');
  });

  it('暂停/丢弃语义分开：keep 保留指纹检查点，discard 清空并留墓碑', () => {
    expect(swift).toContain('if !keep {');
    expect(swift).toMatch(/private func discard\(_ key: String\) throws \{\s+try Data\(\)\.write\(to: files\(key, "discard"\)[^\n]*\n\s+for ext in/);
    expect(swift).toContain('if self.hasDiscardIntent(key) { call.resolve(["state": "missing"]); return }');
    expect(swift).toContain('task.cancel(byProducingResumeData: { data in');
  });
});
