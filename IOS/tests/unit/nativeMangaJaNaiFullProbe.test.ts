/**
 * nativeMangaJaNaiFullProbe.test.ts —— Full 原生金标探针的**契约**钉。
 *
 * 这里没有 ONNX、没有原生会话、没有网络：只把探针自己的生产桥接口（`mangaJaNaiFullStatus`
 * + `enhanceMangaJaNaiFull`）和 `FileSystemApi` 换成合成替身，验证探针**实际发出的请求**、
 * **实际写下的字节**、**对桥返回值的判定**和**每条路径的清理**。页面与样本全部来自
 * `parity/fixtures/mangajanai-full.parity.json`，不复制常量、不伪造“原生已跑过”。
 *
 * 覆盖：
 *   1. 前置条件：status 缺省 / 抛错 / `{available:false}` → 不写文件、不调增强；
 *      `available:true` 才继续（“就位”只认原生 status，不是文件存在）。
 *   2. 输入：48×48 ARGB LE，9216 B，SHA-256 与逐字节首像素；作业目录/文件名/强度逐字。
 *   3. 输出：桥必须回报 96×96；读回 output.argb 后每个 fixture 样本按 `unrounded`
 *      与 fixture 声明的 atol（0）+ 一个舍入步（±1）判定；+1 接受、+2 拒绝。
 *   4. 失败：尺寸不符、输出长度不符、非不透明、混合超差、输入写入不完整、桥抛错。
 *   5. 清理：成功与以上每条失败路径都删本作业的两个文件（支持时连本作业空目录）；
 *      模型文件与兄弟作业原样保留。status 缺失路径连目录都没建。
 */
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import {
  MANGA_JANAI_FULL_MODEL_BYTES,
  MANGA_JANAI_FULL_SHA256,
} from '@core/comic/mangaJaNaiFull';
import { MANGA_JANAI_FULL_MODEL_PATH } from '@platform/ios-native/mangaJaNaiFullModel';
import {
  MANGA_JANAI_INPUT_FILE,
  MANGA_JANAI_JOB_ROOT,
  MANGA_JANAI_OUTPUT_FILE,
} from '@platform/ios-native/mangaJaNaiNative';
import {
  mangaJaNaiFullProvisioned,
  probeNativeMangaJaNaiFull,
  type ReaderMangaJaNaiFullProbeBridge,
} from '@platform/ios-native/nativeMangaJaNaiFullProbe';
import { MemoryFileSystem } from '@platform/web-mock';
import parityFixture from '../../parity/fixtures/mangajanai-full.parity.json';

const JOB_ID = '9f1c2b3a-4d5e-4f60-8a7b-1c2d3e4f5a6b';
const DIRECTORY = `${MANGA_JANAI_JOB_ROOT}/${JOB_ID}`;
const INPUT_PATH = `${DIRECTORY}/${MANGA_JANAI_INPUT_FILE}`;
const OUTPUT_PATH = `${DIRECTORY}/${MANGA_JANAI_OUTPUT_FILE}`;

const PAGE_WIDTH = parityFixture.page.width;
const PAGE_HEIGHT = parityFixture.page.height;
const OUTPUT_WIDTH = parityFixture.page.output.width;
const OUTPUT_HEIGHT = parityFixture.page.output.height;
/** Independently derived from the fixture page generator + LE ARGB packing. */
const INPUT_ARGB_SHA256 = 'e52749ed4b852c0801de1d3d535ace1848535dcbca03add1bed22e4336fdb31d';

type Channel = 'R' | 'G' | 'B';
interface EnhanceRequest {
  jobId: string;
  width: number;
  height: number;
  strength: number;
}

/** `MemoryFileSystem` + iOS 适配器才有的 `removeDirectory`（递归删本作业文件）。 */
class ProbeFileSystem extends MemoryFileSystem {
  readonly removedDirectories: string[] = [];

  async removeDirectory(directory: string): Promise<void> {
    this.removedDirectories.push(directory);
    for (const name of await this.list(directory)) {
      await this.delete(`${directory}/${name}`);
    }
  }
}

/** 模拟原生 `size` 与写入字节不一致：探针必须在调桥前失败。 */
class OneByteShortFileSystem extends ProbeFileSystem {
  override async size(path: string): Promise<number> {
    return (await super.size(path)) - 1;
  }
}

/** 模拟磁盘写入失败：探针不得调桥，且 finally 仍然跑。 */
class FailingWriteFileSystem extends ProbeFileSystem {
  override async writeFile(): Promise<void> {
    throw new Error('disk full');
  }
}

function shiftOf(channel: Channel): number {
  return channel === 'R' ? 16 : channel === 'G' ? 8 : 0;
}

function setChannel(pixel: number, channel: Channel, value: number): number {
  const shift = shiftOf(channel);
  return (((pixel & ~(0xff << shift)) | ((value & 0xff) << shift)) >>> 0);
}

function encodePixels(pixels: Uint32Array): Uint8Array {
  const bytes = new Uint8Array(pixels.length * 4);
  for (let index = 0; index < pixels.length; index += 1) {
    const value = pixels[index]! >>> 0;
    const at = index * 4;
    bytes[at] = value & 0xff;
    bytes[at + 1] = (value >>> 8) & 0xff;
    bytes[at + 2] = (value >>> 16) & 0xff;
    bytes[at + 3] = (value >>> 24) & 0xff;
  }
  return bytes;
}

/**
 * 96×96 opaque ARGB，fixture 样本处填 `round(unrounded)`（或调用方给的覆盖值），
 * 其余像素用可辨识的中灰。原生桥只被要求产出这些事实，测试不重算实现。
 */
function outputBytes(overrides: Readonly<Record<string, number>> = {}): Uint8Array {
  const pixels = new Uint32Array(OUTPUT_WIDTH * OUTPUT_HEIGHT).fill(0xff808080);
  for (const sample of parityFixture.blend.samples) {
    const channel = sample.channel as Channel;
    const key = `${sample.x},${sample.y},${channel}`;
    const value = overrides[key] ?? Math.round(sample.unrounded);
    const index = sample.y * OUTPUT_WIDTH + sample.x;
    pixels[index] = setChannel(pixels[index]!, channel, value);
  }
  return encodePixels(pixels);
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

interface FakeBridgeOptions {
  readonly available?: () => Promise<{ available: boolean }>;
  /** `null` 表示桥回报尺寸但不写 output.argb；缺省不写。 */
  readonly output?: () => Uint8Array | null;
  readonly size?: { width: number; height: number };
  readonly failAfterWrite?: Error;
}

function fakeBridge(fs: MemoryFileSystem, options: FakeBridgeOptions = {}) {
  const requests: EnhanceRequest[] = [];
  const inputs: Uint8Array[] = [];
  const status = vi.fn(options.available ?? (async () => ({ available: true })));
  const enhance = vi.fn(async (request: EnhanceRequest) => {
    requests.push(request);
    // 按桥收到的 jobId 拼路径：探针生成的 UUID 也必须落在同一个作业目录约定里。
    const directory = `${MANGA_JANAI_JOB_ROOT}/${request.jobId.toLowerCase()}`;
    const inputPath = `${directory}/${MANGA_JANAI_INPUT_FILE}`;
    const outputPath = `${directory}/${MANGA_JANAI_OUTPUT_FILE}`;
    if (await fs.exists(inputPath)) inputs.push(await fs.readFile(inputPath));
    if (options.output !== undefined) {
      const bytes = options.output();
      if (bytes !== null) await fs.writeFile(outputPath, bytes);
    }
    if (options.failAfterWrite !== undefined) throw options.failAfterWrite;
    return options.size ?? { width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT };
  });
  const bridge: ReaderMangaJaNaiFullProbeBridge = {
    mangaJaNaiFullStatus: status,
    enhanceMangaJaNaiFull: enhance,
  };
  return { bridge, status, enhance, requests, inputs };
}

function unusedBridge(available: () => Promise<{ available: boolean }>): ReaderMangaJaNaiFullProbeBridge {
  return {
    mangaJaNaiFullStatus: available,
    enhanceMangaJaNaiFull: async () => {
      throw new Error('provisioned() 不该调用增强');
    },
  };
}

async function expectCleaned(fs: ProbeFileSystem): Promise<void> {
  expect(await fs.exists(INPUT_PATH)).toBe(false);
  expect(await fs.exists(OUTPUT_PATH)).toBe(false);
  expect(fs.removedDirectories).toEqual([DIRECTORY]);
}

describe('mangaJaNaiFullProvisioned：只认 status.available === true', () => {
  it('true / false / 形状漂移 / 抛错', async () => {
    await expect(mangaJaNaiFullProvisioned(unusedBridge(async () => ({ available: true }))))
      .resolves.toBe(true);
    await expect(mangaJaNaiFullProvisioned(unusedBridge(async () => ({ available: false }))))
      .resolves.toBe(false);
    await expect(mangaJaNaiFullProvisioned(unusedBridge(
      async () => ({ available: 'true' }) as unknown as { available: boolean },
    ))).resolves.toBe(false);
    await expect(mangaJaNaiFullProvisioned(unusedBridge(async () => {
      throw new Error('plugin missing');
    }))).resolves.toBe(false);
  });
});

describe('probeNativeMangaJaNaiFull：前置条件与生产桥调用', () => {
  it('模型未就位：不写文件、不调增强、不建作业目录', async () => {
    const fs = new ProbeFileSystem();
    const write = vi.spyOn(fs, 'writeFile');
    const { bridge, enhance } = fakeBridge(fs, {
      available: async () => ({ available: false }),
      output: () => outputBytes(),
    });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow(`Full MangaJaNai model is not provisioned at ${MANGA_JANAI_FULL_MODEL_PATH}`);
    expect(enhance).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(fs.removedDirectories).toEqual([]);
  });

  it('status 抛错：如实报错，同样不碰磁盘', async () => {
    const fs = new ProbeFileSystem();
    const write = vi.spyOn(fs, 'writeFile');
    const { bridge, enhance } = fakeBridge(fs, {
      available: async () => { throw new Error('transport down'); },
    });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('Full MangaJaNai status failed: transport down');
    expect(enhance).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(fs.removedDirectories).toEqual([]);
  });

  it('非法作业 id 在触碰磁盘前拒绝，且不探测模型', async () => {
    const fs = new ProbeFileSystem();
    const { bridge, status, enhance } = fakeBridge(fs, { output: () => outputBytes() });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: '../book.db' }))
      .rejects.toThrow('Full probe job id is not UUID-shaped: ../book.db');
    expect(status).not.toHaveBeenCalled();
    expect(enhance).not.toHaveBeenCalled();
    expect(await fs.exists(INPUT_PATH)).toBe(false);
  });

  it('模型就位：写出 48×48 ARGB 输入，桥收到宽度/高度/强度，回报 96×96 后清理', async () => {
    const fs = new ProbeFileSystem();
    await fs.writeFile(MANGA_JANAI_FULL_MODEL_PATH, new Uint8Array([1, 2, 3]));
    const sibling = `${MANGA_JANAI_JOB_ROOT}/11111111-2222-4333-8444-555555555555/${MANGA_JANAI_INPUT_FILE}`;
    await fs.writeFile(sibling, new Uint8Array([9]));
    const { bridge, status, enhance, requests, inputs } = fakeBridge(fs, {
      output: () => outputBytes(),
    });

    const summary = await probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID });

    expect(status).toHaveBeenCalledTimes(1);
    expect(enhance).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([{
      jobId: JOB_ID, width: 48, height: 48, strength: 0.6,
    }]);
    expect(inputs).toHaveLength(1);
    const input = inputs[0]!;
    expect(input).toHaveLength(PAGE_WIDTH * PAGE_HEIGHT * 4);
    expect(sha256(input)).toBe(INPUT_ARGB_SHA256);
    // 首像素：R=49,G=53,B=119，LE ARGB = B,G,R,FF。
    expect([...input.subarray(0, 4)]).toEqual([119, 53, 49, 255]);

    expect(summary).toContain(
      `${MANGA_JANAI_FULL_MODEL_PATH} ${MANGA_JANAI_FULL_MODEL_BYTES}B ` +
      `${MANGA_JANAI_FULL_SHA256.slice(0, 12)}…`,
    );
    expect(summary).toContain('48×48→96×96');
    expect(summary).toContain('strength 0.6');
    expect(summary).toContain('24 unrounded blend samples within ±1 (max Δ0.488)');
    expect(summary).toContain(`job ${JOB_ID}`);

    await expectCleaned(fs);
    // 模型与兄弟作业不是本探针的清理对象。
    expect(await fs.exists(MANGA_JANAI_FULL_MODEL_PATH)).toBe(true);
    expect(await fs.exists(sibling)).toBe(true);
    expect(fs.removedDirectories).not.toContain(MANGA_JANAI_JOB_ROOT);
  });

  it('不传 jobId 时生成 UUID 形状的作业目录并清理它', async () => {
    const fs = new ProbeFileSystem();
    const { bridge, requests } = fakeBridge(fs, { output: () => outputBytes() });

    const summary = await probeNativeMangaJaNaiFull(fs, { bridge });

    const generated = requests[0]!.jobId;
    expect(generated).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    expect(summary).toContain(`job ${generated}`);
    expect(await fs.exists(`${MANGA_JANAI_JOB_ROOT}/${generated}/${MANGA_JANAI_INPUT_FILE}`))
      .toBe(false);
    expect(fs.removedDirectories).toEqual([`${MANGA_JANAI_JOB_ROOT}/${generated}`]);
  });
});

describe('probeNativeMangaJaNaiFull：96×96 输出与混合容差', () => {
  it('桥回报 95×96：拒绝并清理已写输入', async () => {
    const fs = new ProbeFileSystem();
    const { bridge } = fakeBridge(fs, {
      output: () => outputBytes(),
      size: { width: 95, height: 96 },
    });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('Full bridge returned 95×96, expected 96×96');
    await expectCleaned(fs);
  });

  it('output.argb 少一个像素：拒绝并清理', async () => {
    const fs = new ProbeFileSystem();
    const { bridge } = fakeBridge(fs, {
      output: () => outputBytes().slice(0, -4),
    });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow(`Full output.argb is ${OUTPUT_WIDTH * OUTPUT_HEIGHT * 4 - 4} bytes, ` +
        `expected ${OUTPUT_WIDTH * OUTPUT_HEIGHT * 4}`);
    await expectCleaned(fs);
  });

  it('非不透明像素：拒绝并清理', async () => {
    const fs = new ProbeFileSystem();
    const bytes = outputBytes();
    bytes[123 * 4 + 3] = 0x7f;
    const { bridge } = fakeBridge(fs, { output: () => bytes });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('Full output pixel 123 is not opaque: 0x7f808080');
    await expectCleaned(fs);
  });

  it('样本比 unrounded 多 1 个 8-bit 步长：在接受范围内（±1）', async () => {
    const fs = new ProbeFileSystem();
    // fixture 的 (0,0) R：unrounded 62.359367，round 62；63 的偏差 0.641。
    const { bridge } = fakeBridge(fs, { output: () => outputBytes({ '0,0,R': 63 }) });

    const summary = await probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID });

    expect(summary).toContain('within ±1 (max Δ0.641)');
    await expectCleaned(fs);
  });

  it('样本比 unrounded 多 2 个 8-bit 步长：按 fixture atol + 一个舍入步拒绝', async () => {
    const fs = new ProbeFileSystem();
    const { bridge } = fakeBridge(fs, { output: () => outputBytes({ '0,0,R': 64 }) });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('Full blend samples outside ±1: (0,0) R: 64 vs 62.359367 (Δ1.641)');
    await expectCleaned(fs);
  });
});

describe('probeNativeMangaJaNaiFull：每条失败路径都清理', () => {
  it('桥写完后抛错（就位模型但会话失败）：删两个文件与作业目录', async () => {
    const fs = new ProbeFileSystem();
    const { bridge } = fakeBridge(fs, {
      output: () => outputBytes(),
      failAfterWrite: new Error('native session closed'),
    });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('native session closed');
    await expectCleaned(fs);
  });

  it('输入写入字节数不符：不调桥，仍清理', async () => {
    const fs = new OneByteShortFileSystem();
    const { bridge, enhance } = fakeBridge(fs, { output: () => outputBytes() });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('Full probe wrote 9215 input bytes, expected 9216');
    expect(enhance).not.toHaveBeenCalled();
    await expectCleaned(fs);
  });

  it('输入写入直接抛错：不调桥，finally 仍然尝试清理', async () => {
    const fs = new FailingWriteFileSystem();
    const { bridge, enhance } = fakeBridge(fs, { output: () => outputBytes() });

    await expect(probeNativeMangaJaNaiFull(fs, { bridge, jobId: JOB_ID }))
      .rejects.toThrow('disk full');
    expect(enhance).not.toHaveBeenCalled();
    expect(await fs.exists(INPUT_PATH)).toBe(false);
    expect(await fs.exists(OUTPUT_PATH)).toBe(false);
    expect(fs.removedDirectories).toEqual([DIRECTORY]);
  });
});
