/**
 * mangaJaNaiFullModel.test.ts — `src/platform/ios-native/mangaJaNaiFullModel.ts` 的钉子。
 *
 * 这一层没有真原生插件可跑，所以测试只钉**契约**，每一条都对应文件头的一个约束：
 *
 *   1. 路径形状：`mangajanai/full/full.onnx`（在位）与
 *      `mangajanai/full/staging/<uuid>/full.onnx.part`（暂存），UUID 必须是 UUID 形状。
 *   2. 有界流式：整份文件**从不**经过 `writeFile`，只按块 `appendFile`；
 *      声明长度、累计长度、`maxResponseBytes` 三者都被 pin 钉住。
 *   3. 无假 ready：`resolve` 的充要条件是注入 `commit` 返回 `true`
 *      （或探测时 pin 已在位），404 / 长度不符 / commit false 一律抛错。
 *   4. 失败隔离：只删本次的 `.part`；已有的已验证 `full.onnx` 一个字节都不动。
 *   5. 单飞：并发两次只下载一次；失败后下一次是新的一次尝试（不缓存错误）。
 *   6. 取消：流中途 abort → AbortError，不 commit，不留 `.part`。
 *   7. 陈旧清扫：只认 UUID 名、跳过本次、只删超过 1 小时的，且不是全目录通删。
 *
 * 另外一条**数值**钉子（有本地文件才跑）：仓库里 pin 的
 * `67_191_396 B / c985d6b7…9eb0` 必须与真实的 `full.onnx` 一致。模型二进制不进 git，
 * 所以这条用 `CIALLO_FULL_ONNX` 或系统临时目录里的 `ciallo-full.onnx`，缺文件时跳过。
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
  MANGA_JANAI_FULL_MODEL_BYTES,
  MANGA_JANAI_FULL_MODEL_URL,
  MANGA_JANAI_FULL_SHA256,
} from '@core/comic/mangaJaNaiFull';
import {
  MANGA_JANAI_FULL_DOWNLOAD_CHUNK,
  MANGA_JANAI_FULL_MODEL_PATH,
  MANGA_JANAI_FULL_PART_FILE,
  MANGA_JANAI_FULL_STAGING_DIRECTORY,
  prepareMangaJaNaiFullModel,
  setMangaJaNaiFullModelBridgeOverride,
  type MangaJaNaiFullModelCommitInput,
  type MangaJaNaiFullModelOps,
  type MangaJaNaiFullModelPlatform,
} from '@platform/ios-native/mangaJaNaiFullModel';
import type { HttpRequest, HttpStreamResponse } from '@platform/interfaces';
import { MemoryFileSystem } from '@platform/web-mock';

const JOB_ID = '9f1c2b3a-4d5e-4f60-8a7b-1c2d3e4f5a6b';
const PIN = { bytes: 16, sha256: 'a'.repeat(64) } as const;

/* ── 假文件系统：补上 iOS 适配器有、内存版没有的三个端口 ─────────────────────────── */

class NativeFileSystem extends MemoryFileSystem {
  /** 目录 → 修改时间；`removeDirectory` 会把它连同内容一起删掉。 */
  readonly directories = new Map<string, number>();
  readonly removedDirectories: string[] = [];
  readonly appendSizes: number[] = [];
  readonly writeSizes: number[] = [];

  async appendFile(file: string, data: Uint8Array): Promise<void> {
    this.appendSizes.push(data.length);
    const existing = await this.readFile(file);
    const merged = new Uint8Array(existing.length + data.length);
    merged.set(existing);
    merged.set(data, existing.length);
    await super.writeFile(file, merged);
  }

  override async writeFile(file: string, data: Uint8Array): Promise<void> {
    this.writeSizes.push(data.length);
    await super.writeFile(file, data);
  }

  override async list(dir: string): Promise<string[]> {
    const prefix = `${dir}/`;
    const names = new Set<string>();
    for (const key of this.directories.keys()) {
      if (key.startsWith(prefix) && !key.slice(prefix.length).includes('/')) {
        names.add(key.slice(prefix.length));
      }
    }
    for (const key of await super.list(dir)) names.add(key);
    return [...names].sort();
  }

  override async lastModified(file: string): Promise<number> {
    const mtime = this.directories.get(file);
    if (mtime !== undefined) return mtime;
    return super.lastModified(file);
  }

  async removeDirectory(dir: string): Promise<void> {
    this.removedDirectories.push(dir);
    this.directories.delete(dir);
    for (const key of await super.list(dir)) await this.delete(`${dir}/${key}`);
  }

  /** 目录直接存在（内存版只记文件，目录要显式登记）。 */
  addDirectory(dir: string, mtime: number): void {
    this.directories.set(dir, mtime);
  }
}

/* ── 假 HTTP：只实现 `consume` 的流式通道 ────────────────────────────────────────── */

interface StreamPlan {
  readonly status?: number;
  readonly url?: string;
  /** 声明长度；缺省 = 实际字节数。 */
  readonly size?: number;
  readonly bytes?: Uint8Array;
  /** 每块字节数；缺省 1 KiB。 */
  readonly chunk?: number;
  /** 每块写出前的钩子（用于中途取消）。 */
  readonly onChunk?: (written: number) => void;
  readonly error?: Error;
}

function fakeHttp(plan: StreamPlan | null) {
  const requests: HttpRequest[] = [];
  let consumed = 0;
  const consume = vi.fn(
    async <T>(request: HttpRequest, consumer: (response: HttpStreamResponse) => Promise<T>): Promise<T> => {
      requests.push(request);
      consumed += 1;
      if (plan === null) throw new Error('不该调用 consume');
      const stream = plan;
      if (stream.error !== undefined) throw stream.error;
      const bytes = stream.bytes ?? new Uint8Array(PIN.bytes);
      const chunk = stream.chunk ?? 1024;
      const size = stream.size ?? bytes.length;
      async function* chunks(): AsyncGenerator<Uint8Array> {
        let written = 0;
        while (written < bytes.length) {
          stream.onChunk?.(written);
          const next = bytes.subarray(written, Math.min(written + chunk, bytes.length));
          written += next.length;
          yield next;
        }
      }
      return consumer({
        status: stream.status ?? 200,
        headers: {},
        url: stream.url ?? MANGA_JANAI_FULL_MODEL_URL,
        size,
        chunks: chunks(),
      });
    },
  );
  const request = vi.fn(async () => {
    throw new Error('不得用 request() 把整份模型读进内存');
  });
  return { http: { request, consume }, consume, request, requests, count: () => consumed };
}

/** 注入的校验/提交端口：默认「校验通过并提交」。 */
function fakeOps(results: { probe?: boolean | Error; commit?: boolean | Error } = {}) {
  const commits: MangaJaNaiFullModelCommitInput[] = [];
  const probe = vi.fn(async () => {
    if (results.probe instanceof Error) throw results.probe;
    return results.probe ?? false;
  });
  const commit = vi.fn(async (input: MangaJaNaiFullModelCommitInput) => {
    commits.push(input);
    if (results.commit instanceof Error) throw results.commit;
    return results.commit ?? true;
  });
  const ops: MangaJaNaiFullModelOps = { probe, commit };
  return { ops, probe, commit, commits };
}

const platformOf = (
  fs: MemoryFileSystem,
  http: { consume?: unknown; request?: unknown },
): MangaJaNaiFullModelPlatform => ({ fs, http } as unknown as MangaJaNaiFullModelPlatform);

const partPathOf = (jobId: string): string =>
  `${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${jobId}/${MANGA_JANAI_FULL_PART_FILE}`;

const options = (extra: Record<string, unknown> = {}) => ({
  expected: PIN,
  randomId: () => JOB_ID,
  ...extra,
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 0. 数值钉子：真实 full.onnx 必须与仓库里 pin 的字节数/摘要一致
 * ══════════════════════════════════════════════════════════════════════════════ */

const LOCAL_MODEL = process.env.CIALLO_FULL_ONNX ?? path.join(tmpdir(), 'ciallo-full.onnx');

describe('pin 与真实模型（模型二进制不进 git）', () => {
  it.skipIf(!existsSync(LOCAL_MODEL))(
    'full.onnx 的 67_191_396 B / c985d6b7…9eb0 与常量逐字一致',
    async () => {
      expect(statSync(LOCAL_MODEL).size).toBe(MANGA_JANAI_FULL_MODEL_BYTES);
      // 分块喂给摘要器：67 MB 不整份读进 JS（与被打架的生产路径同一约束）。
      const digest = createHash('sha256');
      let total = 0;
      for await (const chunk of createReadStream(LOCAL_MODEL, {
        highWaterMark: MANGA_JANAI_FULL_DOWNLOAD_CHUNK,
      })) {
        const bytes = chunk as Buffer;
        total += bytes.length;
        expect(total).toBeLessThanOrEqual(MANGA_JANAI_FULL_MODEL_BYTES);
        digest.update(bytes);
      }
      expect(total).toBe(MANGA_JANAI_FULL_MODEL_BYTES);
      expect(digest.digest('hex')).toBe(MANGA_JANAI_FULL_SHA256);
    },
  );
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 1. 路径形状
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('路径形状（与 ReaderMangaModelsPlugin.swift 同一份契约）', () => {
  it('在位文件与暂存文件都固定在 mangajanai/full 下', () => {
    expect(MANGA_JANAI_FULL_MODEL_PATH).toBe('mangajanai/full/full.onnx');
    expect(MANGA_JANAI_FULL_STAGING_DIRECTORY).toBe('mangajanai/full/staging');
    expect(MANGA_JANAI_FULL_PART_FILE).toBe('full.onnx.part');
    expect(partPathOf(JOB_ID)).toBe(`mangajanai/full/staging/${JOB_ID}/full.onnx.part`);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 2. 正常路径：流式写入 → 注入 commit → 成功
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('按需准备：下载 → 校验提交', () => {
  it('流式写入隔离暂存文件，commit 收到同一条 pin 与路径', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes).fill(7), chunk: 4 });
    const { ops, probe, commits } = fakeOps();
    let staged: Uint8Array | null = null;

    const install = await prepareMangaJaNaiFullModel(platformOf(fs, http), options({
      ops: {
        probe,
        commit: async (input: MangaJaNaiFullModelCommitInput) => {
          staged = await fs.readFile(input.partPath);
          return await ops.commit(input);
        },
      },
    }));

    expect(install).toEqual({
      path: MANGA_JANAI_FULL_MODEL_PATH,
      bytes: PIN.bytes,
      sha256: PIN.sha256,
      reused: false,
      jobId: JOB_ID,
    });
    // 每个字节都写进了本次的 .part，块大小受注入的 chunk 控制（不经过整份写入）
    expect(fs.writeSizes).toEqual([0]);
    expect(fs.appendSizes).toEqual([4, 4, 4, 4]);
    expect([...(staged as Uint8Array | null)!]).toEqual([...new Uint8Array(PIN.bytes).fill(7)]);
    expect(commits).toEqual([{
      jobId: JOB_ID,
      path: MANGA_JANAI_FULL_MODEL_PATH,
      partPath: partPathOf(JOB_ID),
      bytes: PIN.bytes,
      sha256: PIN.sha256,
    }]);
    // 成功后 .part 已被原生移走（这里由测试桩代替），本地不留垃圾
    expect(await fs.exists(partPathOf(JOB_ID))).toBe(false);
    // consume 是唯一通道，request() 一次都没被用（不存在整份进内存的路径）
    expect(http.count()).toBe(1);
    expect(http.request).not.toHaveBeenCalled();
    const [request] = http.requests;
    expect(request?.url).toBe(MANGA_JANAI_FULL_MODEL_URL);
    expect(request?.maxResponseBytes).toBe(PIN.bytes);
  });

  it('探测到位就不下载：reused=true、jobId=null、commit 不调', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp(null);
    const { ops, commit } = fakeOps({ probe: true });

    const install = await prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops }));

    expect(install).toEqual({
      path: MANGA_JANAI_FULL_MODEL_PATH,
      bytes: PIN.bytes,
      sha256: PIN.sha256,
      reused: true,
      jobId: null,
    });
    expect(http.count()).toBe(0);
    expect(commit).not.toHaveBeenCalled();
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 3. 绝不假 ready
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('失败一律抛错，不返回未经验证的路径', () => {
  it('HTTP 404 → 抛错、不 commit、不留 .part', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ status: 404 });
    const { ops, commit } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops })),
    ).rejects.toThrow('完整模型下载失败：HTTP 404');
    expect(commit).not.toHaveBeenCalled();
    expect(await fs.exists(partPathOf(JOB_ID))).toBe(false);
  });

  it('声明长度与 pin 不符 → 一个字节都不写', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes), size: PIN.bytes + 1 });
    const { ops, commit } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops })),
    ).rejects.toThrow('完整模型大小不符');
    expect(fs.appendSizes).toEqual([]);
    expect(commit).not.toHaveBeenCalled();
  });

  it('实际字节少于声明 → 抛错（断流不能当成完整文件）', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes - 1), size: PIN.bytes });
    const { ops, commit } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops })),
    ).rejects.toThrow('完整模型大小不符');
    expect(commit).not.toHaveBeenCalled();
    expect(await fs.exists(partPathOf(JOB_ID))).toBe(false);
  });

  it('commit 说 false（校验不过）→ 抛错，绝不当作已就绪', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes) });
    const { ops } = fakeOps({ commit: false });

    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops })),
    ).rejects.toThrow('完整模型校验失败');
    expect(await fs.exists(partPathOf(JOB_ID))).toBe(false);
  });

  it('失败时旧的已验证 full.onnx 一个字节都不动', async () => {
    const fs = new NativeFileSystem();
    const previous = new Uint8Array([1, 2, 3, 4]);
    await fs.writeFile(MANGA_JANAI_FULL_MODEL_PATH, previous);
    const http = fakeHttp({ status: 500 });
    const { ops } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops })),
    ).rejects.toThrow('完整模型下载失败：HTTP 500');
    expect([...(await fs.readFile(MANGA_JANAI_FULL_MODEL_PATH))]).toEqual([...previous]);
  });

  it('宿主没有流式通道时显式失败（不回落 request()）', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp(null);
    const { ops } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(
        platformOf(fs, { request: http.request }),
        options({ ops }),
      ),
    ).rejects.toThrow('完整模型无法流式下载');
    expect(http.request).not.toHaveBeenCalled();
  });

  it('非 native 且没有注入 ops → 直接说清楚，而不是先跑一半', async () => {
    setMangaJaNaiFullModelBridgeOverride(null);
    try {
      const fs = new NativeFileSystem();
      const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes) });
      await expect(
        prepareMangaJaNaiFullModel(platformOf(fs, http), options()),
      ).rejects.toThrow('完整模型只能在 iOS 原生宿主上准备');
      expect(http.count()).toBe(0);
    } finally {
      setMangaJaNaiFullModelBridgeOverride(undefined);
    }
  });

  it('pin 本身非法（负长度 / 非 64-hex）→ 立刻拒绝', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(8) });
    const { ops } = fakeOps();
    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops, expected: { bytes: 0, sha256: PIN.sha256 } })),
    ).rejects.toThrow('完整模型字节数无效');
    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops, expected: { bytes: 8, sha256: 'zz' } })),
    ).rejects.toThrow('完整模型摘要无效');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 4. 并发去重 / 失败后可重试
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('单飞', () => {
  it('并发调用共享同一次下载与 commit', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes) });
    const { ops, probe, commit } = fakeOps();
    const platform = platformOf(fs, http);

    const [first, second] = await Promise.all([
      prepareMangaJaNaiFullModel(platform, options({ ops })),
      prepareMangaJaNaiFullModel(platform, options({ ops })),
    ]);

    expect(probe).toHaveBeenCalledTimes(1);
    expect(http.count()).toBe(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(first.jobId).toBe(JOB_ID);
  });

  it('失败后不缓存错误：下一次调用是新的尝试', async () => {
    const fs = new NativeFileSystem();
    const failing = fakeHttp({ status: 503 });
    const { ops } = fakeOps();
    const platform = platformOf(fs, failing);

    await expect(
      prepareMangaJaNaiFullModel(platform, options({ ops })),
    ).rejects.toThrow('完整模型下载失败：HTTP 503');

    const retry = fakeHttp({ bytes: new Uint8Array(PIN.bytes) });
    const install = await prepareMangaJaNaiFullModel(platformOf(fs, retry), options({ ops }));
    expect(install.reused).toBe(false);
    expect(retry.count()).toBe(1);
    expect(failing.count()).toBe(1);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 5. 取消
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('取消', () => {
  it('流中途 abort → AbortError、不 commit、不留 .part', async () => {
    const fs = new NativeFileSystem();
    const controller = new AbortController();
    const http = fakeHttp({
      bytes: new Uint8Array(PIN.bytes),
      chunk: 4,
      onChunk: (written) => { if (written >= 4) controller.abort(); },
    });
    const { ops, commit } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(platformOf(fs, http), options({ ops, signal: controller.signal })),
    ).rejects.toThrow('已取消完整模型下载');
    expect(commit).not.toHaveBeenCalled();
    expect(await fs.exists(partPathOf(JOB_ID))).toBe(false);
  });

  it('已经 abort 的信号 → 一步都不做', async () => {
    const fs = new NativeFileSystem();
    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes) });
    const { ops, probe, commit } = fakeOps();

    await expect(
      prepareMangaJaNaiFullModel(
        platformOf(fs, http),
        options({ ops, signal: AbortSignal.abort() }),
      ),
    ).rejects.toThrow('已取消完整模型下载');
    expect(probe).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(http.count()).toBe(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
 * 6. 陈旧暂存清扫（有界、只认 UUID、不碰本次）
 * ══════════════════════════════════════════════════════════════════════════════ */

describe('陈旧暂存清扫', () => {
  it('只删超过 1 小时的 UUID 目录，跳过本次与非 UUID 名', async () => {
    const fs = new NativeFileSystem();
    const now = 10 * 3_600_000;
    const stale = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const fresh = '11111111-2222-4333-8444-555555555555';
    fs.addDirectory(`${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${stale}`, now - 2 * 3_600_000);
    fs.addDirectory(`${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${fresh}`, now - 60_000);
    fs.addDirectory(`${MANGA_JANAI_FULL_STAGING_DIRECTORY}/not-a-uuid`, 0);
    fs.addDirectory(`${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${JOB_ID}`, 0);

    const http = fakeHttp({ bytes: new Uint8Array(PIN.bytes) });
    const { ops } = fakeOps();
    const install = await prepareMangaJaNaiFullModel(
      platformOf(fs, http),
      options({ ops, now: () => now }),
    );

    expect(install.reused).toBe(false);
    // 陈旧的那个由清扫删除；本次自己的目录由成功后的收尾删除（顺序：清扫 → 收尾）。
    // 新鲜的、非 UUID 名的都没被碰。
    expect(fs.removedDirectories).toEqual([
      `${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${stale}`,
      `${MANGA_JANAI_FULL_STAGING_DIRECTORY}/${JOB_ID}`,
    ]);
  });
});
