/**
 * mobileMangaJaNaiBridge.test.ts — `src/platform/ios-native/mangaJaNaiNative.ts` 的钉子。
 *
 * 这一层没有原生会话可跑，所以测试只钉它能被钉的部分（全部是**契约**，不是实现细节）：
 *
 *   1. 文件协议：`Documents/mangajanai/jobs/<uuid>/{input,output}.argb`，LE 打包 Uint32 ARGB。
 *   2. 强度归一化：调用方给的 0..100 → 桥只看到 0..1（Kotlin `coerceIn(0,100)/100f`）。
 *   3. 上限：输入 > 16_777_216 px 直接拒绝，绝不写文件、绝不调桥。
 *   4. 清理：成功、桥报错、结果非法 —— 三条路径都只删本作业自己的两个文件；
 *      宿主支持 `removeDirectory` 时连本作业自己的空目录一起删，兄弟作业不受影响。
 *   5. 失败语义：**不**把原图当增强结果返回（否则加载器会把它当成功写进缓存）。
 *   6. 可用性：`false` 起步、订阅/退订幂等、并发 refresh 只打一次桥、监听者抛错不外溢。
 *   7. 有界分块：宿主提供 `appendFile` / `readRange` 时按 1 MiB 走，字节序是小端。
 *
 * 文件系统用 `MemoryFileSystem`（真实 `FileSystemApi` 语义）加一层 `ChunkedFileSystem`
 * 补上 iOS 适配器有、内存版没有的 `appendFile` / `readRange` —— 否则"分块"那条
 * 断言只会测到整写回退路径，等于没测。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MANGA_JANAI_FULL_MODEL_URL } from '@core/comic/mangaJaNaiFull';
import {
  MANGA_JANAI_CHUNK_PIXELS,
  MANGA_JANAI_INPUT_FILE,
  MANGA_JANAI_JOB_ROOT,
  MANGA_JANAI_MAX_PIXELS,
  MANGA_JANAI_OUTPUT_FILE,
  MangaJaNaiFullAvailability,
  MangaJaNaiMobileAvailability,
  createMobileMangaJaNaiEnhancer,
  mangaJaNaiFullAvailable,
  mangaJaNaiJobDirectory,
  normalizeMangaJaNaiStrength,
  prepareMangaJaNaiFull,
  refreshMangaJaNaiFullAvailability,
  runMobileMangaJaNaiJob,
  setMangaJaNaiFullStatusBridgeOverride,
  type ReaderMangaModelsMobileBridge,
} from '@platform/ios-native/mangaJaNaiNative';
import { MANGA_JANAI_FULL_MODEL_PATH } from '@platform/ios-native/mangaJaNaiFullModel';
import { MemoryFileSystem } from '@platform/web-mock';

const JOB_ID = '9f1c2b3a-4d5e-4f60-8a7b-1c2d3e4f5a6b';
const DIR = `${MANGA_JANAI_JOB_ROOT}/${JOB_ID}`;
const INPUT = `${DIR}/${MANGA_JANAI_INPUT_FILE}`;
const OUTPUT = `${DIR}/${MANGA_JANAI_OUTPUT_FILE}`;

/** iOS 适配器（`FilesystemApiAdapter`）有、`MemoryFileSystem` 没有的两个可选端口。 */
class ChunkedFileSystem extends MemoryFileSystem {
  readonly appendCalls: number[] = [];
  readonly readRangeCalls: number[] = [];

  async appendFile(path: string, data: Uint8Array): Promise<void> {
    this.appendCalls.push(data.length);
    const existing = await this.readFile(path);
    const merged = new Uint8Array(existing.length + data.length);
    merged.set(existing);
    merged.set(data, existing.length);
    await this.writeFile(path, merged);
  }

  async readRange(path: string, offset: number, length: number): Promise<Uint8Array> {
    this.readRangeCalls.push(length);
    return (await this.readFile(path)).subarray(offset, offset + length);
  }
}

/**
 * iOS 适配器还有 `removeDirectory`（`Filesystem.rmdir(recursive)`）。内存版不建模空目录，
 * 所以这里把每次目录删除记录下来；删除目录时一并清掉其下文件，模拟原生递归删除。
 */
class JobDirectoryFileSystem extends ChunkedFileSystem {
  readonly removedDirectories: string[] = [];

  async removeDirectory(dir: string): Promise<void> {
    this.removedDirectories.push(dir);
    for (const name of await this.list(dir)) await this.delete(`${dir}/${name}`);
  }
}

/** 4×2 的可辨识图：每个像素的四个通道都不同，字节序写反会立刻测出来。 */
function sample(): { width: number; height: number; data: Uint32Array } {
  const data = new Uint32Array(8);
  for (let i = 0; i < data.length; i += 1) data[i] = (0xff000000 | (i + 1) * 0x010203) >>> 0;
  return { width: 4, height: 2, data };
}

/** LE 打包，只用于在假桥里造假结果（与被测代码的实现无关）。 */
function littleEndian(data: Uint32Array): Uint8Array {
  const bytes = new Uint8Array(data.length * 4);
  for (let i = 0; i < data.length; i += 1) {
    const value = data[i]! >>> 0;
    bytes[i * 4] = value & 0xff;
    bytes[i * 4 + 1] = (value >>> 8) & 0xff;
    bytes[i * 4 + 2] = (value >>> 16) & 0xff;
    bytes[i * 4 + 3] = (value >>> 24) & 0xff;
  }
  return bytes;
}

interface Produced {
  readonly width: number;
  readonly height: number;
  readonly data: Uint32Array;
}

type EnhanceRequest = { jobId: string; width: number; height: number; strength: number };

/**
 * 假桥：把 `output.argb` 写成 `produce` 给的位图，回报 `produce` 给的尺寸。
 * `produce` 返回 `null` 表示"什么都不写"（用来测"没产出"的失败路径）。
 *
 * 完整档方法默认**抛错**：手机档的用例不该悄悄走到完整档桥上（反之亦然）。
 */
function fakeBridge(fs: MemoryFileSystem, options: {
  produce?: () => Produced | null;
  fail?: Error;
  size?: { width: number; height: number };
} = {}) {
  const calls: EnhanceRequest[] = [];
  const fullCalls: EnhanceRequest[] = [];
  const enhance = vi.fn(async (request: EnhanceRequest) => {
    calls.push(request);
    if (options.fail !== undefined) throw options.fail;
    const made = options.produce?.() ?? null;
    if (made !== null) await fs.writeFile(OUTPUT, littleEndian(made.data));
    if (options.size !== undefined) return options.size;
    return made === null
      ? { width: request.width, height: request.height }
      : { width: made.width, height: made.height };
  });
  const enhanceFull = vi.fn(async (request: EnhanceRequest) => {
    fullCalls.push(request);
    throw new Error('手机档用例不该调用完整档桥');
  });
  const status = vi.fn(async () => ({ available: true }));
  const port: ReaderMangaModelsMobileBridge = {
    mangaJaNaiMobileStatus: status,
    enhanceMangaJaNaiMobile: enhance,
    enhanceMangaJaNaiFull: enhanceFull,
  };
  return { port, enhance, enhanceFull, status, calls, fullCalls };
}

describe('作业目录与文件协议', () => {
  it('Documents/mangajanai/jobs/<uuid>/{input,output}.argb', () => {
    expect(mangaJaNaiJobDirectory(JOB_ID)).toBe(DIR);
    expect(INPUT).toBe(`mangajanai/jobs/${JOB_ID}/input.argb`);
    expect(OUTPUT).toBe(`mangajanai/jobs/${JOB_ID}/output.argb`);
  });

  it('非 UUID 形状的作业标识一律拒绝（这是唯一能碰到别人文件的地方）', () => {
    for (const bad of ['', '.', '..', '../book.db', 'jobs/../x', `${JOB_ID}/../x`, 'zzzzzzzz-0000-0000-0000-000000000000']) {
      expect(() => mangaJaNaiJobDirectory(bad)).toThrow('MangaJaNai 作业标识无效');
    }
    // 大写 UUID 归一成小写：一个 id 不该产生两种目录
    expect(mangaJaNaiJobDirectory(JOB_ID.toUpperCase())).toBe(DIR);
  });

  it('强度归一化到 0..1；非有限值按 0，越界钳断', () => {
    expect(normalizeMangaJaNaiStrength(0.6)).toBe(0.6);
    expect(normalizeMangaJaNaiStrength(75)).toBe(1);
    expect(normalizeMangaJaNaiStrength(-3)).toBe(0);
    expect(normalizeMangaJaNaiStrength(Number.NaN)).toBe(0);
    expect(normalizeMangaJaNaiStrength(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('runMobileMangaJaNaiJob：写读删与结果校验', () => {
  it('input.argb 是小端 Uint32 ARGB（逐字节），强度越界钳到 1', async () => {
    const fs = new MemoryFileSystem();
    const source = { width: 2, height: 1, data: Uint32Array.from([0xff010203, 0x80405060]) };
    const output = Uint32Array.from([0xff0a0b0c, 0xff0d0e0f]);
    let seen: Uint8Array | null = null;
    let request: EnhanceRequest | null = null;
    const bridge: ReaderMangaModelsMobileBridge = {
      mangaJaNaiMobileStatus: async () => ({ available: true }),
      enhanceMangaJaNaiMobile: async (options) => {
        request = options;
        seen = await fs.readFile(INPUT);
        await fs.writeFile(OUTPUT, littleEndian(output));
        return { width: 2, height: 1 };
      },
      enhanceMangaJaNaiFull: async () => {
        throw new Error('手机档用例不该调用完整档桥');
      },
    };

    const result = await runMobileMangaJaNaiJob({ fs, bridge, randomId: () => JOB_ID }, source, 60);

    expect(request).toEqual({ jobId: JOB_ID, width: 2, height: 1, strength: 1 });
    expect([...(seen as Uint8Array | null)!]).toEqual([
      0x03, 0x02, 0x01, 0xff, // 0xff010203，低字节在前
      0x60, 0x50, 0x40, 0x80, // 0x80405060
    ]);
    // 输出也按同一份约定解回来
    expect([...result.data]).toEqual([...output]);
  });

  it('结果尺寸来自桥回报、像素来自 output.argb；成功后两个文件都删掉', async () => {
    const fs = new MemoryFileSystem();
    const produced = { width: 8, height: 4, data: new Uint32Array(32).fill(0xff336699) };
    const { port, enhance, calls } = fakeBridge(fs, { produce: () => produced });

    const result = await runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, sample(), 0.6);

    expect(enhance).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([{ jobId: JOB_ID, width: 4, height: 2, strength: 0.6 }]);
    expect([result.width, result.height]).toEqual([8, 4]);
    expect([...result.data]).toEqual([...produced.data]);
    expect(await fs.exists(INPUT)).toBe(false);
    expect(await fs.exists(OUTPUT)).toBe(false);
  });

  it('成功后删掉本作业自己的空目录，活动的兄弟作业与模型文件原样保留', async () => {
    const fs = new JobDirectoryFileSystem();
    const sibling = `${MANGA_JANAI_JOB_ROOT}/11111111-2222-4333-8444-555555555555`;
    await fs.writeFile(`${sibling}/${MANGA_JANAI_INPUT_FILE}`, new Uint8Array(8));
    await fs.writeFile(MANGA_JANAI_FULL_MODEL_PATH, new Uint8Array(4));
    const { port } = fakeBridge(fs, { produce: () => sample() });

    await runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, sample(), 0.5);

    expect(fs.removedDirectories).toEqual([DIR]);
    expect(await fs.exists(`${sibling}/${MANGA_JANAI_INPUT_FILE}`)).toBe(true);
    expect(await fs.exists(MANGA_JANAI_FULL_MODEL_PATH)).toBe(true);
    // jobs/ 父目录与模型根目录不在清理范围内
    expect(fs.removedDirectories).not.toContain(MANGA_JANAI_JOB_ROOT);
    expect(fs.removedDirectories).not.toContain('mangajanai');
  });

  it('桥报错时同样删掉本作业自己的目录（错误路径不留空壳）', async () => {
    const fs = new JobDirectoryFileSystem();
    const { port } = fakeBridge(fs, { fail: new Error('原生会话已关闭') });

    await expect(
      runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, sample(), 0.5),
    ).rejects.toThrow('原生会话已关闭');
    expect(fs.removedDirectories).toEqual([DIR]);
    expect(await fs.exists(INPUT)).toBe(false);
  });

  it('桥报错：抛错、不返回原图、两个文件仍然被删掉', async () => {
    const fs = new MemoryFileSystem();
    const { port } = fakeBridge(fs, { fail: new Error('原生会话已关闭') });

    await expect(
      runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, sample(), 0.5),
    ).rejects.toThrow('原生会话已关闭');
    expect(await fs.exists(INPUT)).toBe(false);
    expect(await fs.exists(OUTPUT)).toBe(false);
  });

  it('桥没写 output.argb：抛错而不是把输入当结果（原图不得以"已增强"进缓存）', async () => {
    const fs = new MemoryFileSystem();
    const { port } = fakeBridge(fs); // produce 缺省 → 只回报尺寸，不写文件
    await expect(
      runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, sample(), 0.5),
    ).rejects.toThrow(/file not found/u);
    expect(await fs.exists(INPUT)).toBe(false);
  });

  it('output.argb 长度不符（半张图）→ 拒绝并清理', async () => {
    const fs = new MemoryFileSystem();
    const bridge: ReaderMangaModelsMobileBridge = {
      mangaJaNaiMobileStatus: async () => ({ available: true }),
      enhanceMangaJaNaiMobile: async () => {
        await fs.writeFile(OUTPUT, new Uint8Array(4 * 4 * 4 - 4));
        return { width: 4, height: 4 };
      },
      enhanceMangaJaNaiFull: async () => {
        throw new Error('手机档用例不该调用完整档桥');
      },
    };
    await expect(
      runMobileMangaJaNaiJob({ fs, bridge, randomId: () => JOB_ID }, sample(), 0.5),
    ).rejects.toThrow('MangaJaNai 光栅文件长度不符');
    expect(await fs.exists(OUTPUT)).toBe(false);
  });

  it('桥回报非法尺寸 → 拒绝（0 / 负 / 非整数）', async () => {
    const fs = new MemoryFileSystem();
    const sizes = [{ width: 0, height: 4 }, { width: -4, height: 4 }, { width: 4.5, height: 4 }];
    for (const size of sizes) {
      const bridge: ReaderMangaModelsMobileBridge = {
        mangaJaNaiMobileStatus: async () => ({ available: true }),
        enhanceMangaJaNaiMobile: async () => size,
        enhanceMangaJaNaiFull: async () => {
          throw new Error('手机档用例不该调用完整档桥');
        },
      };
      await expect(
        runMobileMangaJaNaiJob({ fs, bridge, randomId: () => JOB_ID }, sample(), 0.5),
      ).rejects.toThrow(/MangaJaNai 输出(宽度|高度)无效/u);
    }
    expect(await fs.exists(INPUT)).toBe(false);
  });

  it('data 长度与 width×height 不符 → 拒绝', async () => {
    const fs = new MemoryFileSystem();
    const { port, enhance } = fakeBridge(fs);
    const short = { width: 4, height: 2, data: new Uint32Array(7) };
    await expect(
      runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, short, 0.5),
    ).rejects.toThrow('MangaJaNai 输入位图尺寸不符');
    expect(enhance).not.toHaveBeenCalled();
  });

  it(`输入超过 ${MANGA_JANAI_MAX_PIXELS} px → 不写文件、不调桥`, async () => {
    const fs = new MemoryFileSystem();
    const { port, enhance } = fakeBridge(fs);
    // 2 × 8_388_609；`data.length` 只需报对（上限检查在触碰像素之前），
    // 所以不真的分配 64 MiB。
    const width = 2;
    const height = MANGA_JANAI_MAX_PIXELS / width + 1;
    const huge = { width, height, data: { length: width * height } as unknown as Uint32Array };
    const write = vi.spyOn(fs, 'writeFile');

    await expect(
      runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, huge, 0.5),
    ).rejects.toThrow(/输入过大/u);
    expect(write).not.toHaveBeenCalled();
    expect(enhance).not.toHaveBeenCalled();
    expect(await fs.exists(INPUT)).toBe(false);
  });
});

describe('有界分块（宿主提供 appendFile / readRange 时）', () => {
  it('按 1 MiB 写块 / 读块，字节内容与整写一致', async () => {
    const fs = new ChunkedFileSystem();
    // 一块多 3 个像素 → 写 2 块、读 2 块
    const pixels = MANGA_JANAI_CHUNK_PIXELS + 3;
    const data = new Uint32Array(pixels);
    for (let i = 0; i < pixels; i += 1) data[i] = ((i * 0x01020307) ^ 0xff000000) >>> 0;
    const source = { width: pixels, height: 1, data };
    const { port } = fakeBridge(fs, { produce: () => source });

    const result = await runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, source, 1);

    // 首块用 writeFile 建文件（它同时负责 createDirectory），其余块才 append。
    expect(fs.appendCalls).toEqual([3 * 4]);
    expect(fs.readRangeCalls).toEqual([MANGA_JANAI_CHUNK_PIXELS * 4, 3 * 4]);
    expect([...result.data]).toEqual([...data]);
    expect(await fs.exists(INPUT)).toBe(false);
    expect(await fs.exists(OUTPUT)).toBe(false);
  }, 30_000);
});

describe('createMobileMangaJaNaiEnhancer', () => {
  it('没有桥（web）→ 明确抛错，不静默返回原图', async () => {
    const enhance = createMobileMangaJaNaiEnhancer({ fs: new MemoryFileSystem(), bridge: null });
    await expect(enhance(sample(), 0.6)).rejects.toThrow('MangaJaNai 移动端增强不可用');
  });

  it('注入固定 UUID 时作业目录可预测，强度按次归一化', async () => {
    const fs = new MemoryFileSystem();
    const { port, calls } = fakeBridge(fs, { produce: () => sample() });
    const enhance = createMobileMangaJaNaiEnhancer({ fs, bridge: port, randomId: () => JOB_ID });

    await enhance(sample(), 0.25);
    await enhance(sample(), 100);
    expect(calls.map((call) => call.jobId)).toEqual([JOB_ID, JOB_ID]);
    expect(calls.map((call) => call.strength)).toEqual([0.25, 1]);
  });
});

describe('两档共用同一条作业路径：只有桥方法不同', () => {
  /** 同一份作业契约下的假完整档桥：写 `output.argb` 并回报尺寸。 */
  function fullBridge(fs: MemoryFileSystem, produced: Produced) {
    const calls: EnhanceRequest[] = [];
    const enhanceFull = vi.fn(async (request: EnhanceRequest) => {
      calls.push(request);
      await fs.writeFile(OUTPUT, littleEndian(produced.data));
      return { width: produced.width, height: produced.height };
    });
    const enhanceMobile = vi.fn(async () => {
      throw new Error('完整档用例不该调用手机档桥');
    });
    const port: ReaderMangaModelsMobileBridge = {
      mangaJaNaiMobileStatus: async () => ({ available: true }),
      enhanceMangaJaNaiMobile: enhanceMobile,
      enhanceMangaJaNaiFull: enhanceFull,
    };
    return { port, enhanceFull, enhanceMobile, calls };
  }

  it('mode=MANGAJANAI_FULL 只调 enhanceMangaJaNaiFull，目录/文件/强度/清理逐字相同', async () => {
    const fs = new MemoryFileSystem();
    const produced = { width: 8, height: 4, data: new Uint32Array(32).fill(0xff102030) };
    const { port, enhanceFull, enhanceMobile, calls } = fullBridge(fs, produced);

    const result = await runMobileMangaJaNaiJob(
      { fs, bridge: port, randomId: () => JOB_ID },
      sample(),
      0.6,
      { mode: 'MANGAJANAI_FULL' },
    );

    expect(enhanceMobile).not.toHaveBeenCalled();
    expect(enhanceFull).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([{ jobId: JOB_ID, width: 4, height: 2, strength: 0.6 }]);
    expect([result.width, result.height]).toEqual([8, 4]);
    expect([...result.data]).toEqual([...produced.data]);
    // 同一个作业目录、同一份清理：完整档不留文件
    expect(await fs.exists(INPUT)).toBe(false);
    expect(await fs.exists(OUTPUT)).toBe(false);
  });

  it('默认档位仍是手机档（老的调用点不传 mode 也不会跑到完整档）', async () => {
    const fs = new MemoryFileSystem();
    const { port, enhanceFull, calls } = fakeBridge(fs, { produce: () => sample() });
    await runMobileMangaJaNaiJob({ fs, bridge: port, randomId: () => JOB_ID }, sample(), 0.5);
    expect(enhanceFull).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it('插件没有 enhanceMangaJaNaiFull（旧宿主）→ 清楚报错，不静默 no-op', async () => {
    const fs = new MemoryFileSystem();
    const { port } = fakeBridge(fs, { produce: () => sample() });
    // 运行时形状漂移：类型声明要求这个方法，但旧插件不保证真的提供。
    const legacy = { ...port } as ReaderMangaModelsMobileBridge;
    delete (legacy as { enhanceMangaJaNaiFull?: unknown }).enhanceMangaJaNaiFull;

    await expect(
      runMobileMangaJaNaiJob(
        { fs, bridge: legacy, randomId: () => JOB_ID },
        sample(),
        0.5,
        { mode: 'MANGAJANAI_FULL' },
      ),
    ).rejects.toThrow('MangaJaNai 完整档增强不可用：当前原生插件没有 enhanceMangaJaNaiFull');
    // 原图没有被当成增强结果，文件也被清掉（finally 仍然执行）
    expect(await fs.exists(INPUT)).toBe(false);
  });

  it('完整档沿用同一个像素上限：超限不写文件、不调桥', async () => {
    const fs = new MemoryFileSystem();
    const produced = { width: 1, height: 1, data: Uint32Array.from([0xff000000]) };
    const { port, enhanceFull } = fullBridge(fs, produced);
    const width = 2;
    const height = MANGA_JANAI_MAX_PIXELS / width + 1;
    const huge = { width, height, data: { length: width * height } as unknown as Uint32Array };

    await expect(
      runMobileMangaJaNaiJob(
        { fs, bridge: port, randomId: () => JOB_ID },
        huge,
        0.5,
        { mode: 'MANGAJANAI_FULL' },
      ),
    ).rejects.toThrow(/输入过大/u);
    expect(enhanceFull).not.toHaveBeenCalled();
    expect(await fs.exists(INPUT)).toBe(false);
  });

  it('createMobileMangaJaNaiEnhancer 把 mode 透传给作业（默认手机档）', async () => {
    const fs = new MemoryFileSystem();
    const { port, calls } = fakeBridge(fs, { produce: () => sample() });
    const fullProduced = { width: 4, height: 2, data: sample().data };
    const fullCalls: EnhanceRequest[] = [];
    const fullPort: ReaderMangaModelsMobileBridge = {
      ...port,
      enhanceMangaJaNaiFull: async (request) => {
        fullCalls.push(request);
        await fs.writeFile(OUTPUT, littleEndian(fullProduced.data));
        return { width: 4, height: 2 };
      },
    };
    const enhance = createMobileMangaJaNaiEnhancer({ fs, bridge: fullPort, randomId: () => JOB_ID });

    await enhance(sample(), 0.5);
    await enhance(sample(), 0.5, 'MANGAJANAI_FULL');
    expect(calls).toHaveLength(1);
    expect(fullCalls).toHaveLength(1);
  });

  it('完整档失败（桥抛错）不返回原图，且只清理本作业的两个文件', async () => {
    const fs = new MemoryFileSystem();
    const bridge: ReaderMangaModelsMobileBridge = {
      mangaJaNaiMobileStatus: async () => ({ available: true }),
      enhanceMangaJaNaiMobile: async () => {
        throw new Error('完整档用例不该调用手机档桥');
      },
      enhanceMangaJaNaiFull: async () => {
        throw new Error('MangaJaNai 完整模型未安装');
      },
    };
    await expect(
      runMobileMangaJaNaiJob(
        { fs, bridge, randomId: () => JOB_ID },
        sample(),
        0.5,
        { mode: 'MANGAJANAI_FULL' },
      ),
    ).rejects.toThrow('MangaJaNai 完整模型未安装');
    expect(await fs.exists(INPUT)).toBe(false);
    expect(await fs.exists(OUTPUT)).toBe(false);
  });
});

describe('完整档就绪（只读 status，绝不下载）', () => {
  it('subscribe / available / refresh 与手机档同一个形状；true 只认 available===true', async () => {
    const status = vi.fn(async () => ({ available: true }));
    const availability = new MangaJaNaiFullAvailability({ mangaJaNaiFullStatus: status });
    const listener = vi.fn();
    const off = availability.subscribe(listener);

    expect(availability.available()).toBe(false);
    await expect(availability.refresh()).resolves.toBe(true);
    expect(availability.available()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    // 结果没变 → 不再通知（getSnapshot 必须稳定）
    await expect(availability.refresh()).resolves.toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    off();
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('形状漂移（available 缺失 / truthy 非 true / 抛错）一律不可用', async () => {
    const cases: Array<() => Promise<unknown>> = [
      async () => ({}),
      async () => ({ available: 'true' }),
      async () => { throw new Error('插件不可用'); },
    ];
    for (const probe of cases) {
      const availability = new MangaJaNaiFullAvailability({
        mangaJaNaiFullStatus: probe as () => Promise<{ available: boolean }>,
      });
      await expect(availability.refresh()).resolves.toBe(false);
      expect(availability.available()).toBe(false);
    }
  });

  it('没有桥（web / worker）→ 立刻 false，不打任何桥', async () => {
    const availability = new MangaJaNaiFullAvailability(null);
    await expect(availability.refresh()).resolves.toBe(false);
    expect(availability.available()).toBe(false);
  });

  it('并发 refresh 共享同一次状态探测', async () => {
    let release: ((value: { available: boolean }) => void) | null = null;
    const status = vi.fn(() => new Promise<{ available: boolean }>((resolve) => { release = resolve; }));
    const availability = new MangaJaNaiFullAvailability({ mangaJaNaiFullStatus: status });

    const first = availability.refresh();
    const second = availability.refresh();
    await Promise.resolve();
    expect(status).toHaveBeenCalledTimes(1);
    release!({ available: true });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(status).toHaveBeenCalledTimes(1);
  });
});

describe('prepareMangaJaNaiFull：只有显式动作才安装，失败不假 ready', () => {
  const PIN = { bytes: 8, sha256: 'b'.repeat(64) } as const;

  /** 合成传输：只走 `consume` 的流式通道，永不 `request()` 整份。 */
  function syntheticHttp(bytes: Uint8Array) {
    const requests: unknown[] = [];
    const request = vi.fn(async () => {
      throw new Error('不该用 request() 把模型读进内存');
    });
    const consume = vi.fn(async <T>(
      request_: unknown,
      consumer: (response: {
        status: number;
        headers: Record<string, string>;
        url: string;
        size: number;
        chunks: AsyncGenerator<Uint8Array>;
      }) => Promise<T>,
    ): Promise<T> => {
      requests.push(request_);
      async function* chunks(): AsyncGenerator<Uint8Array> {
        for (let at = 0; at < bytes.length; at += 4) yield bytes.subarray(at, at + 4);
      }
      return consumer({
        status: 200,
        headers: {},
        url: MANGA_JANAI_FULL_MODEL_URL,
        size: bytes.length,
        chunks: chunks(),
      });
    });
    return { http: { request, consume }, consume, request, requests };
  }

  afterEach(async () => {
    // 还原共享快照与桥，避免污染同文件其它用例（它们假定"未就绪 / 默认解析"）。
    setMangaJaNaiFullStatusBridgeOverride(null);
    await refreshMangaJaNaiFullAvailability();
    setMangaJaNaiFullStatusBridgeOverride(undefined);
  });

  it('commit 通过 → resolve install 且就绪快照转 true', async () => {
    const fs = new ChunkedFileSystem();
    const http = syntheticHttp(new Uint8Array(PIN.bytes).fill(9));
    setMangaJaNaiFullStatusBridgeOverride({ mangaJaNaiFullStatus: async () => ({ available: true }) });

    const install = await prepareMangaJaNaiFull(
      { fs, http } as never,
      {
        expected: PIN,
        randomId: () => JOB_ID,
        ops: { probe: async () => false, commit: async () => true },
      },
    );

    expect(install).toEqual({
      path: MANGA_JANAI_FULL_MODEL_PATH,
      bytes: PIN.bytes,
      sha256: PIN.sha256,
      reused: false,
      jobId: JOB_ID,
    });
    // 下载走了流式通道，且没有第二条整份写入路径
    expect(http.consume).toHaveBeenCalledTimes(1);
    expect(http.request).not.toHaveBeenCalled();
    expect(mangaJaNaiFullAvailable()).toBe(true);
  });

  it('commit 说 false → 抛错，就绪快照仍是 false（不把"写完了"当装好了）', async () => {
    const fs = new ChunkedFileSystem();
    const http = syntheticHttp(new Uint8Array(PIN.bytes));
    const status = vi.fn(async () => ({ available: false }));
    setMangaJaNaiFullStatusBridgeOverride({ mangaJaNaiFullStatus: status });

    await expect(
      prepareMangaJaNaiFull(
        { fs, http } as never,
        {
          expected: PIN,
          randomId: () => JOB_ID,
          ops: { probe: async () => false, commit: async () => false },
        },
      ),
    ).rejects.toThrow('完整模型校验失败');
    expect(mangaJaNaiFullAvailable()).toBe(false);
    // 失败后快照对齐到原生真相，而不是凭假设写死
    expect(status).toHaveBeenCalled();
  });

  it('只在显式调用时下载：就绪探测本身从不触发传输', async () => {
    const http = syntheticHttp(new Uint8Array(PIN.bytes));
    setMangaJaNaiFullStatusBridgeOverride({ mangaJaNaiFullStatus: async () => ({ available: false }) });

    await expect(refreshMangaJaNaiFullAvailability()).resolves.toBe(false);
    expect(http.consume).not.toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });
});

describe('可用性快照（UI 的 useSyncExternalStore 形状）', () => {
  const bridgeOf = (status: () => Promise<{ available: boolean }>): ReaderMangaModelsMobileBridge => ({
    mangaJaNaiMobileStatus: status,
    enhanceMangaJaNaiMobile: vi.fn(),
    enhanceMangaJaNaiFull: vi.fn(),
  });

  it('初值 false；refresh 成功后变 true，且只在变化时通知', async () => {
    const availability = new MangaJaNaiMobileAvailability(() => bridgeOf(async () => ({ available: true })));
    const listener = vi.fn();
    const off = availability.subscribe(listener);

    expect(availability.available()).toBe(false);
    await expect(availability.refresh()).resolves.toBe(true);
    expect(availability.available()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // 结果没变 → 不再通知（getSnapshot 必须稳定）
    await expect(availability.refresh()).resolves.toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    off();
    off(); // 幂等
    await availability.refresh();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('桥抛错 → 视为不可用，且不向调用方 reject', async () => {
    const availability = new MangaJaNaiMobileAvailability(() => bridgeOf(async () => {
      throw new Error('插件不可用');
    }));
    await expect(availability.refresh()).resolves.toBe(false);
    expect(availability.available()).toBe(false);
  });

  it('没有桥（web / worker）→ 立刻 false，不打任何桥', async () => {
    const availability = new MangaJaNaiMobileAvailability(() => null);
    await expect(availability.refresh()).resolves.toBe(false);
    expect(availability.available()).toBe(false);
  });

  it('并发 refresh 共享同一次探测', async () => {
    let release: ((value: { available: boolean }) => void) | null = null;
    const status = vi.fn(() => new Promise<{ available: boolean }>((resolve) => { release = resolve; }));
    const availability = new MangaJaNaiMobileAvailability(() => bridgeOf(status));

    const first = availability.refresh();
    const second = availability.refresh();
    await Promise.resolve();
    expect(status).toHaveBeenCalledTimes(1);
    release!({ available: true });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('监听者抛错不影响状态机与其它订阅方', async () => {
    const availability = new MangaJaNaiMobileAvailability(() => bridgeOf(async () => ({ available: true })));
    const good = vi.fn();
    availability.subscribe(() => { throw new Error('订阅方写坏了'); });
    availability.subscribe(good);

    await expect(availability.refresh()).resolves.toBe(true);
    expect(good).toHaveBeenCalledTimes(1);
    expect(availability.available()).toBe(true);
  });
});
