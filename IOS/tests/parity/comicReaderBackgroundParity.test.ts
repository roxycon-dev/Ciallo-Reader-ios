// @vitest-environment jsdom
/**
 * comicReaderBackgroundParity.test.ts —— `ui/comic/ComicReaderBackground.kt`（164 行）的 2 条 `named`。
 *
 *   · `ComicReaderBackgrounds`（L24）：纸张纹理生成器，含**手工移植的 java.util.Random**
 *     （48 位 LCG，种子 20260828）—— 逐像素与 Android 一致是硬要求；
 *   · `ComicReaderBackground`（L76）：五种背景分支的渲染色。
 *
 * 断言口径：
 *   ① 纹理：用 Kotlin 原文的公式在测试里独立实现一遍参考像素
 *      （`amp = if (key==0) 0 else 2 + key*9/20`、`base[abs(i/size) % 2]`、
 *      三通道 `n*amp/128|/132` 与 `fiber*amp/24|/26|/28`），再逐像素比 iOS 产出的 ImageData。
 *      任何一个系数、整数除法方向或 RNG 位宽写错都会红。
 *   ② 缓存：同桶返回同一 dataURL、跨桶必须重算（Kotlin `cachedTexture` 的 Pair 命中）。
 *   ③ 五个分支：真实 DOM 的内联 `background` 与 Kotlin 字面量逐值比。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  ComicDynBgBeacon,
  ComicReaderBackground,
  ComicReaderBackgrounds,
  fastOutSlowInTransform,
} from '@ui/components/comic/comicReaderBackground';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderBackground.kt'),
  'utf8',
);

/* ══════════════════ jsdom 的 canvas 桩（只为拿到真实像素） ══════════════════ */

/** 最近一次 `putImageData` 的像素快照。 */
let lastPixels: Uint8ClampedArray | null = null;
/** `toDataURL` 的返回值按像素校验和生成，保证「不同像素 → 不同 dataURL」。 */
let lastWidth = 0;

class FakeImageData {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

/** 装上 canvas 桩：`putImageData` 抓像素、`toDataURL` 按像素校验和造串。 */
function installCanvasStub(): void {
  lastPixels = null;
  lastWidth = 0;
  (globalThis as { ImageData?: unknown }).ImageData = FakeImageData;
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value(): unknown {
      return {
        putImageData(image: FakeImageData): void {
          lastPixels = image.data;
          lastWidth = image.width;
        },
      };
    },
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
    configurable: true,
    value(): string {
      const data = lastPixels;
      if (data === null) return 'data:image/png;base64,EMPTY';
      // 校验和只用于区分桶；每个像素参与，所以位级差异一定会体现
      let hash = 2166136261;
      for (let i = 0; i < data.length; i += 1) {
        hash ^= data[i] as number;
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      return `data:image/png;base64,${String(lastWidth)}x${String(hash.toString(36))}`;
    },
  });
}

beforeEach(() => {
  installCanvasStub();
});

/* ══════════════════ Kotlin 参考实现 ══════════════════ */

/** Java `java.util.Random`（48 位 LCG）—— 与 Kotlin L55 同种子同序列。 */
function javaRandom(seed: number): () => number {
  const MULT = 0x5deece66d;
  const MASK = (1 << 48) - 1;
  let state = (Math.trunc(seed) ^ MULT) & MASK;
  return (): number => {
    // 48 位乘法拆成高低三段，避免 Number 精度丢失
    const lo = state & 0xffff;
    const mid = (state >>> 16) & 0xffff;
    const hi = (state >>> 32) & 0xffff;
    const loMul = lo * MULT;
    const midMul = mid * MULT + (loMul >>> 16);
    const hiMul = hi * MULT + (midMul >>> 16);
    state = ((hiMul << 32) | ((midMul & 0xffff) << 16) | (loMul & 0xffff)) & MASK;
    return ((state >>> 16) | 0);
  };
}

/** Kotlin L50-L71 `generatePaper(key)` 的**参考实现**（前 `count` 个像素）。 */
function referencePaperHead(key: number, count: number): readonly number[][] {
  const size = 256;
  const base = [0xf3ecdf, 0xf1e9db];
  const amp = key === 0 ? 0 : 2 + Math.trunc((key * 9) / 20);
  const nextInt = javaRandom(20260828);
  let noise = 0;
  const out: number[][] = [];
  for (let i = 0; i < count; i += 1) {
    noise = ((Math.imul(noise, 3) + nextInt()) >> 2) | 0;
    const n = (noise & 0xff) - 128;
    const fiber = Math.trunc((Math.trunc(i % size) % 37 - 18) / 6);
    const c = base[key === 0 ? 0 : Math.abs(Math.trunc(i / size)) % 2] as number;
    const r = Math.min(
      Math.max((((c >>> 16) & 0xff) + Math.trunc((n * amp) / 128) + Math.trunc((fiber * amp) / 24)) | 0, 0),
      255,
    );
    const g = Math.min(
      Math.max((((c >>> 8) & 0xff) + Math.trunc((n * amp) / 128) + Math.trunc((fiber * amp) / 26)) | 0, 0),
      255,
    );
    const b = Math.min(
      Math.max(((c & 0xff) + Math.trunc((n * amp) / 132) + Math.trunc((fiber * amp) / 28)) | 0, 0),
      255,
    );
    out.push([r, g, b]);
  }
  return out;
}

/** 把 `paperTexture(intensity)` 的产物拆回像素（走浏览器 canvas 桩）。 */
function pixelsOf(intensity: number): Uint8ClampedArray {
  ComicReaderBackgrounds.paperTexture(intensity);
  const data = lastPixels;
  expect(data, 'canvas 桩没有收到 putImageData').not.toBeNull();
  return data as Uint8ClampedArray;
}

/**
 * Kotlin 的 `cachedTexture` 是**单条**缓存（`Pair<Int, ImageBitmap>?`），
 * 所以连续取不同桶会互相挤掉。为了按 key 断言像素，这里在 `beforeAll` 里
 * 一次把 21 个桶（intensity 0,5,…,100）全走一遍，逐桶留存快照。
 */
const pixelsByKey = new Map<number, Uint8ClampedArray>();

beforeAll(() => {
  // `beforeAll` 早于本文件第一个 `beforeEach` 也可能早于桩安装 —— 自己装一次。
  installCanvasStub();
  for (let key = 0; key <= 20; key += 1) {
    pixelsByKey.set(key, Uint8ClampedArray.from(pixelsOf(key * 5)));
  }
});

describe('ComicReaderBackground.kt L24-L72：ComicReaderBackgrounds.paperTexture', () => {
  it('纹理尺寸 256×256、每像素 RGBA（Kotlin `IntArray(size*size)` 的 Web 等价）', () => {
    expect(KT).toContain('val size = 256');
    const pixels = pixelsOf(35);
    expect(lastWidth).toBe(256);
    expect(pixels).toHaveLength(256 * 256 * 4);
    // alpha 恒为 FF（Kotlin `(0xFF shl 24) or …`）
    for (let i = 3; i < 64; i += 4) expect(pixels[i]).toBe(0xff);
  });

  it('前 32 个像素与 Kotlin 公式逐通道相等（key = 7，即强度 35~39）', () => {
    // 强度 35 → key = 35/5 = 7；amp = 2 + 7*9/20 = 2 + 3 = 5
    expect(Math.trunc(35 / 5)).toBe(7);
    expect(2 + Math.trunc((7 * 9) / 20)).toBe(5);
    const pixels = pixelsByKey.get(7) as Uint8ClampedArray;
    const reference = referencePaperHead(7, 32);
    const actual = reference.map((_unused, i) => [
      pixels[i * 4] as number,
      pixels[i * 4 + 1] as number,
      pixels[i * 4 + 2] as number,
    ]);
    expect(actual).toEqual(reference);
  });

  it('key = 0（强度 0~4）退化为纯色底：amp = 0，全部落在 base[0]', () => {
    // Kotlin: `val amp = if (key == 0) 0 else …` + `base[if (key == 0) 0 else …]`
    expect(KT).toContain('val amp = if (key == 0) 0 else 2 + key * 9 / 20');
    const pixels = pixelsByKey.get(0) as Uint8ClampedArray;
    // base[0] = 0xFFF3ECDF
    for (let i = 0; i < 64; i += 1) {
      expect(pixels[i * 4]).toBe(0xf3);
      expect(pixels[i * 4 + 1]).toBe(0xec);
      expect(pixels[i * 4 + 2]).toBe(0xdf);
    }
    // 整个图（含奇数行）都是同一个底 —— 这正是 `base[if (key == 0) 0 else …]` 的效果
    let oddRowDiffers = false;
    for (let i = 256; i < 256 + 16; i += 1) {
      if (pixels[i * 4] !== 0xf3) oddRowDiffers = true;
    }
    expect(oddRowDiffers).toBe(false);
    expect(referencePaperHead(0, 8).every((px) => px[0] === 0xf3 && px[1] === 0xec && px[2] === 0xdf)).toBe(true);
  });

  it('偶数行用 base[0]、奇数行用 base[1]（abs(i/size) % 2），key != 0 时', () => {
    expect(KT).toContain('val c = base[if (key == 0) 0 else abs(i / size) % 2]');
    const pixels = pixelsByKey.get(4) as Uint8ClampedArray;
    // key = 4 → amp = 3
    const reference = referencePaperHead(4, 4);
    const actual = reference.map((_unused, i) => [
      pixels[i * 4] as number,
      pixels[i * 4 + 1] as number,
      pixels[i * 4 + 2] as number,
    ]);
    expect(actual).toEqual(reference);
    // 第 1 行的首像素（i = 256）走 base[1]，与第 0 行首像素不同
    const row1 = [pixels[256 * 4], pixels[256 * 4 + 1], pixels[256 * 4 + 2]];
    const row0 = [pixels[0], pixels[1], pixels[2]];
    expect(row1).not.toEqual(row0);
  });

  it('缓存键 = intensity.coerceIn(0,100) / 5（5% 一档）', () => {
    expect(KT).toContain('val key = intensity.coerceIn(0, 100) / 5');
    expect(KT).toContain('cachedTexture?.let { (k, bmp) -> if (k == key) return bmp }');
    // 11 与 14 同属 key=2 → 命中缓存，返回同一个 dataURL
    const a = ComicReaderBackgrounds.paperTexture(11);
    const b = ComicReaderBackgrounds.paperTexture(14);
    expect(a).toBe(b);
    // 跨桶（key 2 → 3）必须重算
    const c = ComicReaderBackgrounds.paperTexture(15);
    expect(c).not.toBe(a);
  });

  it('intensity 越界被夹到 [0,100]：-5 与 0 同桶、999 与 100 同桶', () => {
    expect(KT).toContain('intensity.coerceIn(0, 100)');
    expect(ComicReaderBackgrounds.paperTexture(-5)).toBe(ComicReaderBackgrounds.paperTexture(0));
    expect(ComicReaderBackgrounds.paperTexture(999)).toBe(ComicReaderBackgrounds.paperTexture(100));
  });

  it('paperTextureRaw 与 paperTexture 共用同一份缓存（单一数据源）', () => {
    expect(KT).toContain('cachedTexture?.let { (k, bmp) -> if (k == key) return bmp.asAndroidBitmap() }');
    for (const intensity of [0, 20, 65, 100]) {
      expect(ComicReaderBackgrounds.paperTextureRaw(intensity)).toBe(
        ComicReaderBackgrounds.paperTexture(intensity),
      );
    }
  });

  it('RNG 种子写死在原文（20260828），不是随机数；参考实现本身可复现', () => {
    expect(KT).toContain('val rnd = java.util.Random(20260828L)');
    expect(referencePaperHead(4, 8)).toEqual(referencePaperHead(4, 8));
    expect(referencePaperHead(0, 8)[0]).not.toEqual(referencePaperHead(4, 8)[0]);
  });
});

describe('ComicReaderBackground.kt L76-L164：五种背景分支', () => {
  it('BLACK → #000000；WHITE → #F7F7F5；GRAY → #232326', () => {
    expect(KT).toContain('ComicBgType.BLACK -> Box(base.background(Color.Black))');
    expect(KT).toContain('ComicBgType.WHITE -> Box(base.background(Color(0xFFF7F7F5)))');
    expect(KT).toContain('ComicBgType.GRAY -> Box(base.background(Color(0xFF232326)))');
    for (const [type, color] of [
      ['BLACK', '#000000'],
      ['WHITE', '#F7F7F5'],
      ['GRAY', '#232326'],
    ] as const) {
      const markup = renderToStaticMarkup(
        createElement(ComicReaderBackground, { bgType: type, paperIntensity: 35, dynamicColor: null }),
      );
      expect(markup).toContain(`background:${color}`);
    }
  });

  it('PAPER → 纹理 <img> + 底色 #F3ECDF', () => {
    expect(KT).toContain('ComicBgType.PAPER -> {');
    expect(KT).toContain('modifier = base.background(Color(0xFFF3ECDF))');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderBackground, { bgType: 'PAPER', paperIntensity: 35, dynamicColor: null }),
    );
    expect(markup).toContain('comic-reader-bg--image');
    expect(markup).toContain('background:#F3ECDF');
    expect(markup).toContain('src="data:image/png;base64,');
  });

  it('DYNAMIC → 三停靠点竖向渐变（0.92 / 1 / 0.92，alpha 换算 0xEB / 0xFF）', () => {
    expect(KT).toContain('animated.copy(alpha = 0.92f),');
    expect(KT).toContain('Brush.verticalGradient(');
    // 0.92 * 255 = 234.6 → round 235 = 0xEB
    expect(Math.round(0.92 * 255)).toBe(0xeb);
    const markup = renderToStaticMarkup(
      createElement(ComicReaderBackground, { bgType: 'DYNAMIC', paperIntensity: 35, dynamicColor: '#336699' }),
    );
    expect(markup).toContain('linear-gradient(to bottom');
    expect(markup).toContain('#336699eb 0%');
    expect(markup).toContain('#336699ff 50%');
    expect(markup).toContain('#336699eb 100%');
  });

  it('DYNAMIC 无主色时回落 #101014（Kotlin Color(0xFF101014)）', () => {
    expect(KT).toContain('initialValue = dynamicColor ?: Color(0xFF101014)');
    expect(KT).toContain('val end = dynamicColor ?: Color(0xFF101014)');
    const markup = renderToStaticMarkup(
      createElement(ComicReaderBackground, { bgType: 'DYNAMIC', paperIntensity: 35, dynamicColor: null }),
    );
    expect(markup).toContain('#101014eb');
    expect(markup).toContain('#101014ff');
  });

  it('动态过渡时长 400ms + FastOutSlowIn（端点精确、单调、中点 > .5）', () => {
    expect(KT).toContain('val dur = 400L');
    expect(KT).toContain('FastOutSlowInEasing.transform(t)');
    expect(fastOutSlowInTransform(0)).toBe(0);
    expect(fastOutSlowInTransform(1)).toBe(1);
    const mid = fastOutSlowInTransform(0.5);
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    let prev = -1;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const v = fastOutSlowInTransform(Math.min(t, 1));
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('DEBUG 信标格式与 Kotlin 的 `"anim frame#$frame argb=%06X"` 一致', () => {
    expect(KT).toContain('"anim frame#$frame argb=%06X".format(argb)');
    // Java 的 `%06X` 对负 Int（ARGB ≥ 0x80…）会打出**8 位**补码：
    // 0xFF336699 作为 Int 是负数，所以格式串给的是 `FF336699`，不是 `336699`。
    // 这条断言锁定的是「Java 格式串的真实行为」，不是「看起来更像色值」的写法。
    expect(ComicDynBgBeacon.format('#336699', 0)).toBe('anim frame#0 argb=FF336699');
    expect(ComicDynBgBeacon.format('#101014', 6)).toBe('anim frame#6 argb=FF101014');
    // 帧号形态：前 6 帧逐帧，之后每 6 帧一次（Kotlin `frame < 6 || frame % 6 == 0`）
    expect(KT).toContain('if (frame < 6 || frame % 6 == 0) {');
  });
});
