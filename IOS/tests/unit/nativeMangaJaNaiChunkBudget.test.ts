/**
 * nativeMangaJaNaiChunkBudget.test.ts —— 桥的分块大小必须落在**原生** `readRange` 的允许区间内。
 *
 * 现场（修复前）：`MANGA_JANAI_CHUNK_PIXELS = 262_144`（1 MiB），而
 * `ios/App/App/Plugins/ReaderDocumentsPlugin.swift` 的 `readRange` 只接受
 * `(1...512 * 1024)` 字节的 `length`，超界直接 reject「文件读取范围无效」。
 *
 * 后果在真机上很具体：`runMobileMangaJaNaiJob` 的读回路径只要页输出超过 131_072 像素
 * 就会在第一块上抛错 —— 而 96×96（9_216 px）与 360×280（100_800 px）两个夹具页
 * **恰好都在阈值内**，所以全部既有测试（含 native self-test 的两条 MangaJaNai 探针）
 * 都是绿的。这正是「绿测试掩盖真缺陷」的典型：缺陷只在真实页面上暴露。
 *
 * 本文件的分工：
 *   ① 直接从 Swift 源码解析出区间上下界（不写死数字，Swift 改了这里就会红）；
 *   ② 断言 TS 常量换算成字节后落在区间内，且**贴着**上界（不因"再小一点更安全"
 *      而把块数翻倍：512 KiB 是原生允许的最大块）；
 *   ③ 行为层：用与 iOS 适配器同样严格的分块 FS 跑一次真实作业，页大小刚好越过
 *      131_072 像素；只要块大小回到 1 MiB，这条就会以原生那条 rejects 文案失败。
 *
 * 不碰任何 Swift 之外的原生资产，不联网，不读写被跟踪目录。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  MANGA_JANAI_CHUNK_BYTES,
  MANGA_JANAI_CHUNK_PIXELS,
  MANGA_JANAI_INPUT_FILE,
  MANGA_JANAI_JOB_ROOT,
  MANGA_JANAI_MAX_PIXELS,
  MANGA_JANAI_OUTPUT_FILE,
  runMobileMangaJaNaiJob,
  type ReaderMangaModelsMobileBridge,
} from '@platform/ios-native/mangaJaNaiNative';
import type { FileSystemApi } from '@platform/interfaces';
import { normalizeFsPath } from '@platform/web-mock/memoryFileSystem';

const ROOT = process.cwd();
const DOCUMENTS_PLUGIN = fs.readFileSync(
  path.resolve(ROOT, 'ios/App/App/Plugins/ReaderDocumentsPlugin.swift'),
  'utf8',
);

const JOB_ID = '2b7d4c1e-9a3f-4d55-8e21-6c0f1a2b3c4d';
const DIR = `${MANGA_JANAI_JOB_ROOT}/${JOB_ID}`;
const INPUT = `${DIR}/${MANGA_JANAI_INPUT_FILE}`;
const OUTPUT = `${DIR}/${MANGA_JANAI_OUTPUT_FILE}`;

/**
 * Parses the accepted `length` interval from `readRange`'s guard.
 *
 * The Swift source is `(1...512 * 1024).contains(length)`, so both the lower bound and
 * the expression for the upper bound are read out of the file rather than retyped here.
 */
function swiftReadRangeBytes(): { min: number; max: number } {
  const body = /@objc func readRange\([^)]*\)[\s\S]*?contains\(length\)/.exec(DOCUMENTS_PLUGIN)?.[0];
  expect(body, 'ReaderDocumentsPlugin.swift 里找不到 readRange 的区间守卫').toBeTruthy();
  const match = /\((\d+)\s*\.\.\.\s*([\d*\s]+)\)\.contains\(length\)/.exec(body!);
  expect(match, 'readRange 的区间形状变了，无法解析').toBeTruthy();
  const min = Number(match![1]);
  // `512 * 1024` → 524288；只接受乘法字面量，避免把 `0x80000` 之类误读成 NaN。
  const max = match![2]!
    .split('*')
    .map((part) => Number(part.trim()))
    .reduce((product, factor) => product * factor, 1);
  expect(Number.isSafeInteger(min)).toBe(true);
  expect(Number.isSafeInteger(max)).toBe(true);
  return { min, max };
}

/* ── 严格分块 FS：与 iOS 适配器同样按原生区间校验 length ──────────────────────── */

/**
 * `MemoryFileSystem` + `appendFile` / `readRange`，其中 `readRange` 按 Swift 的区间
 * 拒绝越界的 `length`（与真机一致）。这样"块太大"和"块太小/负数"都会在测试里失败。
 */
class NativeBoundedFileSystem implements FileSystemApi {
  private readonly files = new Map<string, Uint8Array>();
  readonly readRanges: number[] = [];
  constructor(private readonly bounds: { min: number; max: number }) {}

  async size(p: string): Promise<number> {
    const data = this.files.get(normalizeFsPath(p));
    if (!data) throw new Error('file not found');
    return data.length;
  }
  async readFile(p: string): Promise<Uint8Array> {
    const data = this.files.get(normalizeFsPath(p));
    if (!data) throw new Error(`file not found: ${normalizeFsPath(p)}`);
    return data.slice();
  }
  async writeFile(p: string, data: Uint8Array): Promise<void> {
    this.files.set(normalizeFsPath(p), data.slice());
  }
  async appendFile(p: string, data: Uint8Array): Promise<void> {
    const key = normalizeFsPath(p);
    const existing = this.files.get(key) ?? new Uint8Array(0);
    const merged = new Uint8Array(existing.length + data.length);
    merged.set(existing);
    merged.set(data, existing.length);
    this.files.set(key, merged);
  }
  async readRange(p: string, offset: number, length: number): Promise<Uint8Array> {
    // 与 Swift 同一条守卫：区间之外一律 reject。
    if (!(length >= this.bounds.min && length <= this.bounds.max)) {
      throw new Error('文件读取范围无效');
    }
    this.readRanges.push(length);
    const data = this.files.get(normalizeFsPath(p));
    if (!data) throw new Error(`file not found: ${normalizeFsPath(p)}`);
    return data.slice(offset, offset + length);
  }
  async exists(p: string): Promise<boolean> {
    return this.files.has(normalizeFsPath(p));
  }
  async delete(p: string): Promise<void> {
    this.files.delete(normalizeFsPath(p));
  }
  async list(dir: string): Promise<string[]> {
    const prefix = normalizeFsPath(dir);
    const names = new Set<string>();
    for (const key of this.files.keys()) {
      if (!key.startsWith(prefix + '/')) continue;
      names.add(key.slice(prefix.length + 1).split('/')[0]!);
    }
    return [...names].sort();
  }
}

/** 回写 `output.argb` 并回报尺寸的假桥（只写 output，输入由作业自己写）。 */
function echoBridge(fs: FileSystemApi, width: number, height: number) {
  const data = new Uint32Array(width * height);
  for (let i = 0; i < data.length; i += 1) data[i] = (0xff000000 | (i * 0x01020307)) >>> 0;
  const bytes = new Uint8Array(data.length * 4);
  for (let i = 0; i < data.length; i += 1) {
    const value = data[i]! >>> 0;
    bytes[i * 4] = value & 0xff;
    bytes[i * 4 + 1] = (value >>> 8) & 0xff;
    bytes[i * 4 + 2] = (value >>> 16) & 0xff;
    bytes[i * 4 + 3] = (value >>> 24) & 0xff;
  }
  const port: ReaderMangaModelsMobileBridge = {
    mangaJaNaiMobileStatus: async () => ({ available: true }),
    enhanceMangaJaNaiMobile: async () => {
      await fs.writeFile(OUTPUT, bytes);
      return { width, height };
    },
    enhanceMangaJaNaiFull: async () => {
      throw new Error('手机档用例不该调用完整档桥');
    },
  };
  return { port, data };
}

afterEach(() => {
  /* 每个用例自建 FS，无需清理全局状态 */
});

describe('原生 readRange 区间 → 桥的分块上限', () => {
  it('从 Swift 源码解析出的区间是 1 B … 512 KiB', () => {
    const bounds = swiftReadRangeBytes();
    expect(bounds.min).toBe(1);
    expect(bounds.max).toBe(512 * 1024);
  });

  it('单块字节数落在区间内，且正好等于上界（不多也不少）', () => {
    const bounds = swiftReadRangeBytes();
    expect(MANGA_JANAI_CHUNK_BYTES).toBeGreaterThanOrEqual(bounds.min);
    expect(MANGA_JANAI_CHUNK_BYTES).toBeLessThanOrEqual(bounds.max);
    // 贴着上界：原生允许 512 KiB，就没有理由退到 256 KiB 把桥调用次数翻倍。
    expect(MANGA_JANAI_CHUNK_BYTES).toBe(bounds.max);
  });

  it('像素常量与字节常量一致（1 px = 4 B），且曾经出错的值（1 MiB）被明确排除', () => {
    expect(MANGA_JANAI_CHUNK_BYTES).toBe(MANGA_JANAI_CHUNK_PIXELS * 4);
    const bounds = swiftReadRangeBytes();
    // 修复前的值：262_144 px = 1 MiB，越过原生上界一倍。
    expect(MANGA_JANAI_CHUNK_PIXELS * 4).not.toBe(262_144 * 4);
    expect(262_144 * 4).toBeGreaterThan(bounds.max);
    // 分块必须真的能把上限像素读完，否则 16M px 的页永远读不完。
    expect(MANGA_JANAI_CHUNK_PIXELS).toBeGreaterThan(0);
    expect(MANGA_JANAI_MAX_PIXELS % MANGA_JANAI_CHUNK_PIXELS).toBe(0);
  });
});

describe('行为层：越过 131_072 像素的页在严格区间下仍能跑完', () => {
  it('输出 132_000 px（> 512 KiB / 4）时按原生允许的块读完，且每块都不越界', async () => {
    const bounds = swiftReadRangeBytes();
    const fs = new NativeBoundedFileSystem(bounds);
    // 132_000 px：刚好越过"1 MiB 块"的单块上限（131_072 px），也越过 512 KiB 字节。
    const width = 400;
    const height = 330;
    expect(width * height).toBe(132_000);
    expect(width * height).toBeGreaterThan(bounds.max / 4);
    const { port, data } = echoBridge(fs, width, height);

    const result = await runMobileMangaJaNaiJob(
      { fs, bridge: port, randomId: () => JOB_ID },
      { width: 4, height: 2, data: Uint32Array.from([0xff010203, 0x80405060, 0x0a0b0c0d, 0xff102030, 0x20304050, 0x60708090, 0xa0b0c0d0, 0xffeeddcc]) },
      0.5,
    );

    expect([result.width, result.height]).toEqual([width, height]);
    expect([...result.data.slice(0, 3)]).toEqual([...data.slice(0, 3)]);
    expect(result.data.length).toBe(width * height);
    // 读回必须分成 ≥2 块，且每块都在原生允许区间内（越界会在 FakeFs 里直接抛）。
    expect(fs.readRanges.length).toBeGreaterThan(1);
    for (const length of fs.readRanges) {
      expect(length).toBeGreaterThanOrEqual(bounds.min);
      expect(length).toBeLessThanOrEqual(bounds.max);
    }
    expect(await fs.exists(INPUT)).toBe(false);
    expect(await fs.exists(OUTPUT)).toBe(false);
  }, 30_000);

  it('对照：块大小一旦回到 1 MiB，同一条作业在严格区间下必然失败', async () => {
    const bounds = swiftReadRangeBytes();
    // 模拟"修复前"的块：用一个自己按 1 MiB 切块的作业，验证原生守卫会拦住它。
    const fs = new NativeBoundedFileSystem(bounds);
    const oversized = 262_144;
    await fs.writeFile(OUTPUT, new Uint8Array(oversized * 4));
    // 直接按 1 MiB 请求：这正是修复前的第一块。
    await expect(fs.readRange(OUTPUT, 0, oversized * 4)).rejects.toThrow('文件读取范围无效');
    // 而 512 KiB 那一块可以通过 —— 证明失败的唯一原因是块大小，不是路径或内容。
    await expect(fs.readRange(OUTPUT, 0, MANGA_JANAI_CHUNK_BYTES)).resolves.toBeInstanceOf(Uint8Array);
  });
});
