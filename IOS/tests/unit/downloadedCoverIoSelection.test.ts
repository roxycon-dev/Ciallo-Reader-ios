/**
 * downloadedCoverIoSelection.test.ts —— `DownloadedCover.kt`（钉住版本，74 行）
 * `suspend fun betterImage(...)` 的 **IO 选择**移植。
 *
 * 这份测试只锁 `findBetterDownloadedCover` 的行为：候选顺序、预算/上限/取消、
 * 坏图丢弃、以及「严格更宽才换」。请求器与尺寸探针都是注入的假实现，
 * 所以这里既没有网络也没有解码。
 *
 * 重点用例（每条都对应一个真会出错的边界）：
 *   · 坏图（探针返回 null / 字节超限 / 空 body）→ 丢弃该候选，继续下一个；
 *   · headroom —— 预算剩不到 `DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS` 时
 *     **不再发**注定失败的请求，结果仍是 `null`；
 *   · 父取消 → 抛 `AbortError`（Kotlin 的 `CancellationException` 重抛），
 *     而不是像坏图那样静默吞掉；
 *   · 非 HTTPS 目标上的 `Cookie` 不发送；内网字面量直接跳过。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  DOWNLOADED_COVER_MAX_BYTES,
  DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS,
  DOWNLOADED_COVER_REQUEST_TIMEOUT_MS,
  DOWNLOADED_COVER_TIMEOUT_MS,
  findBetterDownloadedCover,
  type DownloadedCoverRequestOptions,
} from '@core/library/downloadedCover';

/** 造几张「尺寸已知」的假图。探针按字节首字节查表，不需要真图片头。 */
function tagged(tag: number, length = 16): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes[0] = tag;
  return bytes;
}

interface RequestCall {
  url: string;
  options: DownloadedCoverRequestOptions;
}

/** 记录每次请求；`reply` 决定这次返回什么（可抛错/可依赖 signal）。 */
function recordingRequest(
  reply: (call: RequestCall) => Promise<Uint8Array | null>,
): { request: (url: string, options: DownloadedCoverRequestOptions) => Promise<Uint8Array | null>; calls: RequestCall[] } {
  const calls: RequestCall[] = [];
  return {
    calls,
    request: (url, options) => {
      const call = { url, options };
      calls.push(call);
      return reply(call);
    },
  };
}

/** 探针：首字节 1 → 宽 1200 高 800（可用宽 560）；首字节 2 → 宽 200（可用宽 140）；其余坏图。 */
const probe = (bytes: Uint8Array): { width: number; height: number } | null => {
  if (bytes[0] === 1) return { width: 1200, height: 800 };
  if (bytes[0] === 2) return { width: 200, height: 400 };
  return null;
};

const MANGA_512 = 'https://uploads.mangadex.org/covers/a/b.512.jpg';
const MANGA_ORIGINAL = 'https://uploads.mangadex.org/covers/a/b';

describe('findBetterDownloadedCover：候选顺序与「严格更宽才换」', () => {
  it('先去 MangaDex 后缀、取到更好的就立刻返回，不再请求第二个候选', async () => {
    const { request, calls } = recordingRequest(async () => tagged(1));
    const result = await findBetterDownloadedCover({
      coverUrl: MANGA_512,
      request,
      imageSize: probe,
    });
    expect(calls.map((it) => it.url)).toEqual([MANGA_ORIGINAL]);
    expect(result).toEqual(tagged(1));
  });

  it('原图不更好（同宽）→ 继续试 .512 候选；两个都不更好 → null', async () => {
    const { request, calls } = recordingRequest(async (call) =>
      call.url === MANGA_ORIGINAL ? tagged(2) : tagged(2),
    );
    const result = await findBetterDownloadedCover({
      coverUrl: MANGA_512,
      // 本地已有 140 宽（tag 2），候选同样是 140 → 不换
      currentBytes: tagged(2),
      request,
      imageSize: probe,
    });
    expect(calls.map((it) => it.url)).toEqual([MANGA_ORIGINAL, MANGA_512]);
    expect(result).toBeNull();
  });

  it('本地已有 0 宽（currentBytes 缺省）时任何有效图都算更好', async () => {
    const { request } = recordingRequest(async () => tagged(2));
    const result = await findBetterDownloadedCover({
      coverUrl: 'https://cdn.example.org/cover.jpg',
      request,
      imageSize: probe,
    });
    expect(result).toEqual(tagged(2));
  });

  it('非 HTTP(S) / 无法解析的 coverUrl → null，且一次请求都不发', async () => {
    const { request, calls } = recordingRequest(async () => tagged(1));
    expect(await findBetterDownloadedCover({ coverUrl: 'not a url', request, imageSize: probe })).toBeNull();
    expect(await findBetterDownloadedCover({ coverUrl: 'file:///tmp/a.jpg', request, imageSize: probe })).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('findBetterDownloadedCover：坏图与 headroom', () => {
  it('空 body / 超上限的字节都当坏图丢弃，继续试下一个候选', async () => {
    const oversized = tagged(1, DOWNLOADED_COVER_MAX_BYTES + 1);
    const { request, calls } = recordingRequest(async (call) =>
      call.url === MANGA_ORIGINAL ? new Uint8Array(0) : oversized,
    );
    const result = await findBetterDownloadedCover({
      coverUrl: MANGA_512,
      request,
      imageSize: probe,
    });
    // 两个候选都被丢弃 —— 注意超限的那张虽然 tag=1（探针会说「更大」）也不能采纳
    expect(calls).toHaveLength(2);
    expect(result).toBeNull();
  });

  it('探针解不出边界（null）的图丢弃；抛异常的探针也丢弃，不影响下一个候选', async () => {
    const sizes = vi.fn((bytes: Uint8Array) => {
      if (bytes[0] === 2) throw new Error('decode failed');
      return probe(bytes);
    });
    const { request, calls } = recordingRequest(async (call) =>
      call.url === MANGA_ORIGINAL ? tagged(0) : tagged(2),
    );
    const result = await findBetterDownloadedCover({ coverUrl: MANGA_512, request, imageSize: sizes });
    expect(calls).toHaveLength(2);
    expect(result).toBeNull();
  });

  it('请求器返回 null（非 2xx / 网络失败）→ 换下一个候选', async () => {
    const { request, calls } = recordingRequest(async (call) =>
      call.url === MANGA_ORIGINAL ? null : tagged(1),
    );
    const result = await findBetterDownloadedCover({ coverUrl: MANGA_512, request, imageSize: probe });
    expect(calls.map((it) => it.url)).toEqual([MANGA_ORIGINAL, MANGA_512]);
    expect(result).toEqual(tagged(1));
  });

  it('请求器抛异常 → 吞掉并继续（取不到更好的封面不能打断下载）', async () => {
    const { request, calls } = recordingRequest(async (call) => {
      if (call.url === MANGA_ORIGINAL) throw new Error('socket closed');
      return tagged(1);
    });
    const result = await findBetterDownloadedCover({ coverUrl: MANGA_512, request, imageSize: probe });
    expect(calls).toHaveLength(2);
    expect(result).toEqual(tagged(1));
  });

  it('headroom：预算剩不到最小尝试余量时不再发请求', async () => {
    // 第 1 次读时钟是算 deadline（剩余 = 整个预算），第 2 次起已经「只剩 HEADROOM - 1ms」，
    // 于是第一个候选就必须放弃 —— 不再发一次注定被取消的请求。
    const remaining = DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS - 1;
    const start = 1_000_000;
    let reads = 0;
    const now = vi.spyOn(Date, 'now').mockImplementation(() => {
      reads += 1;
      return reads === 1 ? start : start + DOWNLOADED_COVER_TIMEOUT_MS - remaining;
    });
    const { request, calls } = recordingRequest(async () => tagged(1));
    try {
      expect(await findBetterDownloadedCover({ coverUrl: MANGA_512, request, imageSize: probe })).toBeNull();
    } finally {
      now.mockRestore();
    }
    expect(calls).toEqual([]);
  });

  it('headroom 是正数且远小于总预算（防止被改成 0 而恒不生效）', () => {
    expect(DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS).toBeGreaterThan(0);
    expect(DOWNLOADED_COVER_MIN_ATTEMPT_HEADROOM_MS).toBeLessThan(DOWNLOADED_COVER_TIMEOUT_MS);
  });
});

describe('findBetterDownloadedCover：上限、超时与取消', () => {
  it('每次请求都拿到 12 MiB 上限与 4 秒内的信号', async () => {
    const { request } = recordingRequest(async () => tagged(1));
    await findBetterDownloadedCover({ coverUrl: MANGA_512, request, imageSize: probe });
    // 上一次的 call 已经跑完，用一个捕获式请求器再断言一次
    const seen: DownloadedCoverRequestOptions[] = [];
    await findBetterDownloadedCover({
      coverUrl: MANGA_512,
      request: async (_url, options) => {
        seen.push(options);
        return tagged(1);
      },
      imageSize: probe,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.maxBytes).toBe(DOWNLOADED_COVER_MAX_BYTES);
    expect(seen[0]?.signal.aborted).toBe(false);
  });

  it('请求不响应 signal 时，单请求超时后由本端放弃该候选', async () => {
    vi.useFakeTimers();
    try {
      const never = vi.fn(() => new Promise<Uint8Array | null>(() => {}));
      const pending = findBetterDownloadedCover({
        coverUrl: MANGA_512,
        request: never,
        imageSize: probe,
      });
      // 两个候选各卡 4 秒，然后总预算 5 秒到点
      await vi.advanceTimersByTimeAsync(DOWNLOADED_COVER_REQUEST_TIMEOUT_MS + 10);
      await vi.advanceTimersByTimeAsync(DOWNLOADED_COVER_TIMEOUT_MS);
      expect(await pending).toBeNull();
      expect(never).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('父取消 → 抛 AbortError（不是静默 null）', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      findBetterDownloadedCover({
        coverUrl: MANGA_512,
        request: async () => tagged(1),
        imageSize: probe,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('请求进行中被父取消 → AbortError，且传给请求器的 signal 处于 aborted', async () => {
    const controller = new AbortController();
    let observed: AbortSignal | null = null;
    const pending = findBetterDownloadedCover({
      coverUrl: MANGA_512,
      request: (_url, options) => {
        observed = options.signal;
        return new Promise<Uint8Array | null>(() => {});
      },
      imageSize: probe,
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(observed).not.toBeNull();
    expect((observed as AbortSignal | null)?.aborted).toBe(true);
  });

  it('总预算到点 → null（不抛错，不打断下载）', async () => {
    vi.useFakeTimers();
    try {
      const pending = findBetterDownloadedCover({
        coverUrl: MANGA_512,
        request: () => new Promise<Uint8Array | null>(() => {}),
        imageSize: probe,
      });
      await vi.advanceTimersByTimeAsync(DOWNLOADED_COVER_TIMEOUT_MS + DOWNLOADED_COVER_REQUEST_TIMEOUT_MS);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('findBetterDownloadedCover：请求头与安全策略', () => {
  it('站点默认 Referer 会交给适配器（ixdzs8）', async () => {
    const seen: DownloadedCoverRequestOptions[] = [];
    await findBetterDownloadedCover({
      coverUrl: 'https://img.example.org/cover.jpg',
      sourceId: 'ixdzs8',
      request: async (_url, options) => {
        seen.push(options);
        return tagged(1);
      },
      imageSize: probe,
    });
    expect(seen[0]?.headers).toEqual({ Referer: 'https://ixdzs8.com/' });
  });

  it('调用方给的头优先于站点默认；返回空表才回落', async () => {
    const seen: DownloadedCoverRequestOptions[] = [];
    const run = async (sourceHeaders: (url: string) => Readonly<Record<string, string>> | null) => {
      await findBetterDownloadedCover({
        coverUrl: 'https://img.example.org/cover.jpg',
        sourceId: 'ixdzs8',
        sourceHeaders,
        request: async (_url, options) => {
          seen.push(options);
          return tagged(1);
        },
        imageSize: probe,
      });
    };
    await run(() => ({ Referer: 'https://custom.example.org/' }));
    await run(() => ({}));
    await run(() => null);
    expect(seen.map((it) => it.headers)).toEqual([
      { Referer: 'https://custom.example.org/' },
      { Referer: 'https://ixdzs8.com/' },
      { Referer: 'https://ixdzs8.com/' },
    ]);
  });

  it('非 HTTPS 目标上的 Cookie / Authorization 不发送（该候选被跳过）', async () => {
    const seen: DownloadedCoverRequestOptions[] = [];
    const result = await findBetterDownloadedCover({
      coverUrl: 'http://img.example.org/cover.jpg',
      sourceId: 'ixdzs8',
      sourceHeaders: () => ({ Cookie: 'sid=secret' }),
      request: async (_url, options) => {
        seen.push(options);
        return tagged(1);
      },
      imageSize: probe,
    });
    expect(result).toBeNull();
    expect(seen).toEqual([]);
  });

  it('HTTPS 目标上的 Cookie 照常转发（策略只拦明文）', async () => {
    const seen: DownloadedCoverRequestOptions[] = [];
    await findBetterDownloadedCover({
      coverUrl: 'https://img.example.org/cover.jpg',
      sourceHeaders: () => ({ Cookie: 'sid=ok' }),
      request: async (_url, options) => {
        seen.push(options);
        return tagged(1);
      },
      imageSize: probe,
    });
    expect(seen[0]?.headers).toEqual({ Cookie: 'sid=ok' });
  });

  it('内网 / 回环字面量目标直接跳过，不发请求', async () => {
    const { request, calls } = recordingRequest(async () => tagged(1));
    for (const url of [
      'http://127.0.0.1/cover.jpg',
      'http://192.168.1.10/cover.jpg',
      'http://localhost/cover.jpg',
      'http://[::1]/cover.jpg',
    ]) {
      expect(await findBetterDownloadedCover({ coverUrl: url, request, imageSize: probe })).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  it('sourceHeaders 抛错 → 不发这次请求，继续下一个候选', async () => {
    const { request, calls } = recordingRequest(async () => tagged(1));
    const result = await findBetterDownloadedCover({
      coverUrl: MANGA_512,
      sourceHeaders: (url) => {
        if (url === MANGA_ORIGINAL) throw new Error('lease lost');
        return {};
      },
      request,
      imageSize: probe,
    });
    expect(calls.map((it) => it.url)).toEqual([MANGA_512]);
    expect(result).toEqual(tagged(1));
  });

  it('给适配器的是头表的副本，调用方后续改动不会渗进来', async () => {
    const mutable: Record<string, string> = { Referer: 'https://a.example/' };
    const seen: DownloadedCoverRequestOptions[] = [];
    await findBetterDownloadedCover({
      coverUrl: 'https://img.example.org/cover.jpg',
      sourceHeaders: () => mutable,
      request: async (_url, options) => {
        seen.push(options);
        mutable.Referer = 'https://mutated.example/';
        return tagged(1);
      },
      imageSize: probe,
    });
    expect(seen[0]?.headers).toEqual({ Referer: 'https://a.example/' });
  });
});
