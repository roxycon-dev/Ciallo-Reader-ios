/**
 * comicMobileMangaJaNaiPipeline.test.ts —— `processWithMobileMangaJaNai` 的回归钉子。
 *
 * Android 权威源（`ui/comic/ComicImagePipeline.kt`）：
 *   L569–575  LUT → 色矩阵
 *   L577      `val strength = tone.enhanceStrength.coerceIn(0, 100) / 100f`
 *   L578–580  `if (enhanceStrength <= 0) OFF else enhanceMode`；MANGAJANAI →
 *             `MangaJaNai.enhance(bmp, strength)`，MANGAJANAI_FULL →
 *             `MangaJaNaiFull.enhance(bmp, strength)`
 *   L588–590  `if (tone.sharpen > 0) ComicEdgeUpscaler.sharpen(bmp, sharpen/100f)`
 *
 * 钉住三件事：
 *   1. 异步入口的**阶段顺序**：几何 → LUT → 色矩阵 → 原生增强（0..1 强度）→ 常规锐化。
 *   2. **两档共用同一条路径**：只有传给增强缝的 `mode` 不同（`MANGAJANAI` /
 *      `MANGAJANAI_FULL`），内核、顺序、强度归一化完全一致。
 *   3. `process` 的同步行为对**所有普通档位**不变：强度 0 仍是 OFF（不抛），
 *      两档 MangaJaNai 仍抛（纯像素核心没有会话），其余档位与异步入口结果逐位相同。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  applyColorMatrix,
  applyLut,
  buildFilterMatrix,
  buildToneLut,
  DEFAULT_GEOMETRY,
  DEFAULT_TONING,
  edgeUpscalerShapen,
  nativeEnhanceMode,
  process,
  processWithMobileMangaJaNai,
  type Geometry,
  type MangaJaNaiEnhancer,
  type Toning,
} from '@core/comic/comicImagePipeline';
import type { PixImage } from '@core/comic/comicPixOps';
import { referencePixOps, solidBitmap } from '../port/comic/helpers/pixCodec';

const ops = referencePixOps();

/** 80×80 黑白横条：锐化与色矩阵都会真实改像素，不会被"全平"吞掉。 */
function page(): PixImage {
  return solidBitmap(80, 80, 0xff000000, (x, y) =>
    y % 8 < 4 ? 0xfff0f0f0 : x % 7 === 0 ? 0xff204060 : 0xff101010,
  );
}

const cropHalf: Geometry = { ...DEFAULT_GEOMETRY, manualCrop: [0.5, 0.5, 1, 1] };

/** The injected enhancement seam, mocked (all three tuple slots asserted below). */
function enhanceMock(body: MangaJaNaiEnhancer): ReturnType<typeof vi.fn<MangaJaNaiEnhancer>> {
  return vi.fn<MangaJaNaiEnhancer>(body);
}
const enhanceTone: Toning = {
  ...DEFAULT_TONING,
  brightness: 30,
  saturation: 50,
  sharpen: 40,
  enhanceMode: 'MANGAJANAI',
  enhanceStrength: 75,
};

describe('nativeEnhanceMode：档位判别（Kotlin L577–L578）', () => {
  it('强度 0 时两档都等价于 OFF；其余档位永远不走原生', () => {
    expect(nativeEnhanceMode(DEFAULT_TONING)).toBeNull();
    expect(nativeEnhanceMode({ ...enhanceTone, enhanceStrength: 0 })).toBeNull();
    expect(nativeEnhanceMode({ ...enhanceTone, enhanceMode: 'MANGAJANAI_FULL', enhanceStrength: 0 }))
      .toBeNull();
    for (const mode of ['OFF', 'CAS', 'ANIME4K', 'WAIFU2X', 'SUPER_RES'] as const) {
      expect(nativeEnhanceMode({ ...enhanceTone, enhanceMode: mode })).toBeNull();
    }
    expect(nativeEnhanceMode(enhanceTone)).toBe('MANGAJANAI');
    expect(nativeEnhanceMode({ ...enhanceTone, enhanceMode: 'MANGAJANAI_FULL' }))
      .toBe('MANGAJANAI_FULL');
  });
});

describe('processWithMobileMangaJaNai：阶段顺序与强度归一化', () => {
  it('几何 → LUT → 色矩阵 → 增强(0..1) → 常规锐化', async () => {
    const src = page();
    const enhance = enhanceMock(async (prepared: PixImage) =>
      solidBitmap(prepared.width, prepared.height, 0xff336699, (x, y) =>
        y < prepared.height / 2 ? 0xffeeeeee : x % 5 === 0 ? 0xff112233 : 0xff884422,
      ),
    );

    const result = await processWithMobileMangaJaNai(src, cropHalf, enhanceTone, ops, enhance);

    // 1. 增强拿到的必须是「已裁边 + 已 LUT + 已色矩阵」的图，且不是原图。
    expect(enhance).toHaveBeenCalledTimes(1);
    const [prepared, strength, mode] = enhance.mock.calls[0]!;
    expect(prepared).not.toBe(src);
    expect([prepared.width, prepared.height]).toEqual([40, 40]);
    const cropped = ops.codec.createBitmapRegion(src, 40, 40, 40, 40);
    const expectedPrepared = applyColorMatrix(
      applyLut(cropped, buildToneLut(enhanceTone), ops),
      buildFilterMatrix(enhanceTone),
      ops,
    );
    expect([...prepared.data]).toEqual([...expectedPrepared.data]);
    // Kotlin L577：coerceIn(0,100)/100f
    expect(strength).toBe(0.75);
    expect(mode).toBe('MANGAJANAI');

    // 2. 增强结果之后还要走常规锐化（Clamp 后的 sharpen/100）。
    const marker = await enhance.mock.results[0]!.value;
    const expectedFinal = edgeUpscalerShapen(marker, 40 / 100, ops);
    expect([result.width, result.height]).toEqual([expectedFinal.width, expectedFinal.height]);
    expect([...result.data]).toEqual([...expectedFinal.data]);
  });

  it('强度上限钳到 1.0（enhanceStrength=100）', async () => {
    const enhance = enhanceMock(async (prepared: PixImage) => prepared);
    await processWithMobileMangaJaNai(
      page(),
      DEFAULT_GEOMETRY,
      { ...enhanceTone, enhanceStrength: 100, sharpen: 0 },
      ops,
      enhance,
    );
    expect(enhance.mock.calls[0]![1]).toBe(1);
  });
});

describe('MANGAJANAI_FULL 与 MANGAJANAI 走同一条路径，只有 mode 不同', () => {
  it('完整档：同样的几何/滤镜前置、同样的 0..1 强度、同样的收尾锐化', async () => {
    const src = page();
    const marker = solidBitmap(40, 40, 0xff556677, (x, y) =>
      y % 6 < 3 ? 0xffe8e8e8 : x % 4 === 0 ? 0xff0a2030 : 0xff31414f,
    );
    const enhance = enhanceMock(async () => marker);
    const full: Toning = { ...enhanceTone, enhanceMode: 'MANGAJANAI_FULL' };

    const result = await processWithMobileMangaJaNai(src, cropHalf, full, ops, enhance);

    expect(enhance).toHaveBeenCalledTimes(1);
    const [prepared, strength, mode] = enhance.mock.calls[0]!;
    expect(mode).toBe('MANGAJANAI_FULL');
    expect(strength).toBe(0.75);
    expect([prepared.width, prepared.height]).toEqual([40, 40]);
    const cropped = ops.codec.createBitmapRegion(src, 40, 40, 40, 40);
    const expectedPrepared = applyColorMatrix(
      applyLut(cropped, buildToneLut(full), ops),
      buildFilterMatrix(full),
      ops,
    );
    expect([...prepared.data]).toEqual([...expectedPrepared.data]);
    const expected = edgeUpscalerShapen(marker, 40 / 100, ops);
    expect([...result.data]).toEqual([...expected.data]);
  });

  it('完整档增强抛错时向上抛（原图不得冒充已增强）', async () => {
    const enhance = enhanceMock(async () => {
      throw new Error('完整模型未安装');
    });
    await expect(
      processWithMobileMangaJaNai(
        page(),
        DEFAULT_GEOMETRY,
        { ...enhanceTone, enhanceMode: 'MANGAJANAI_FULL' },
        ops,
        enhance,
      ),
    ).rejects.toThrow('完整模型未安装');
  });
});

describe('process 的同步行为对普通档位不变', () => {
  it('强度 0 视为 OFF：两档都不抛，异步入口也不调用增强', async () => {
    const src = page();
    for (const enhanceMode of ['MANGAJANAI', 'MANGAJANAI_FULL'] as const) {
      const zero: Toning = { ...enhanceTone, enhanceMode, enhanceStrength: 0 };
      const sync = process(src, cropHalf, zero, ops);
      expect([sync.width, sync.height]).toEqual([40, 40]);

      const enhance = enhanceMock(async (prepared: PixImage) => prepared);
      const asyncResult = await processWithMobileMangaJaNai(src, cropHalf, zero, ops, enhance);
      expect(enhance).not.toHaveBeenCalled();
      expect([...asyncResult.data]).toEqual([...sync.data]);
    }
  });

  it('同步 process 对两档 MangaJaNai 都抛错（纯像素核心没有会话）', () => {
    for (const enhanceMode of ['MANGAJANAI', 'MANGAJANAI_FULL'] as const) {
      const tone: Toning = { ...enhanceTone, enhanceMode };
      expect(() => process(page(), DEFAULT_GEOMETRY, tone, ops)).toThrow(
        'MangaJaNai 增强引擎未在当前设备配置',
      );
    }
  });

  it('OFF / CAS 等普通档位：异步入口结果与同步 process 逐位相同', async () => {
    const src = page();
    for (const tone of [
      DEFAULT_TONING,
      { ...enhanceTone, enhanceMode: 'OFF' as const },
      { ...enhanceTone, enhanceMode: 'OFF' as const, enhanceStrength: 0, sharpen: 30 },
    ]) {
      const enhance = enhanceMock(async (prepared: PixImage) => prepared);
      const asyncResult = await processWithMobileMangaJaNai(src, cropHalf, tone, ops, enhance);
      const sync = process(src, cropHalf, tone, ops);
      expect(enhance).not.toHaveBeenCalled();
      expect([...asyncResult.data]).toEqual([...sync.data]);
    }
  });
});
