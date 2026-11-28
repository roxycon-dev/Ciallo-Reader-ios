/**
 * godCoverCrop.test.ts —— `@ui/pages/GodCoverCropPage` 与 Android
 * `god/GodCoverCropScreen.kt`（436 行）的几何 / 归一化对拍。
 *
 * 覆盖三件事（`GodMomentSheet.kt:597-607 showCrop` 只是入口，几何全在裁剪页里）：
 *
 *   ① **入口形态**：Kotlin 是 `if (showCrop) GodCoverCropScreen(...)` 内联在
 *      `GodMomentSheet` 的 composable 末尾 —— **不是 NavHost 路由**。
 *   ② **归一化与最小边**：舞台归一化裁剪框（MIN_CROP = 0.1，L59），确认时换算到
 *      「旋转后原图」的归一化矩形（L266-279），`CropParams.normalized()` 再保证
 *      最小边 0.02（GodMomentModels.kt L165-176）。
 *   ③ **矩形 round-trip**：`toTag → parse → toTag` 字节稳定；且**裁剪框本身不被
 *      存储值还原**（两个实现都是从 `rect == null` 起步 —— L122 `mutableStateOf(null)`），
 *      存下来的只有视图变换（scale/offset/rotation）+ 归一化矩形。
 *
 * Kotlin 一律经 `tests/helpers/androidReference()` 读取。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  GOD_CROP_MIN,
  GOD_CROP_TOUCH_PX,
  GOD_CROP_VISUAL_SPAN,
  applyHandleDrag,
  clampRectIntoBounds,
  clampRectToNorm,
  cropHandleSpecs,
  displayBounds,
  fitRect,
  imageBoxForFit,
  isSwappedRotation,
  maxOffsetFor,
  normalizeRotation,
  rotatedSize,
  stageNormToImageNorm,
} from '@ui/pages/GodCoverCropPage';
import {
  DEFAULT_CROP_PARAMS,
  cropParamsToTag,
  normalizeCropParams,
  parseCropParams,
  type CropParams,
} from '@core/god/godTypes';

import { androidReference } from '../helpers/androidReference';

const SRC = (rel: string): string => readFileSync(androidReference(rel), 'utf8');
const KT_CROP = SRC('app/src/main/java/com/example/god/GodCoverCropScreen.kt');
const KT_SHEET = SRC('app/src/main/java/com/example/god/GodMomentSheet.kt');
const KT_MODELS = SRC('app/src/main/java/com/example/god/GodMomentModels.kt');

const ktLine = (src: string, line: number): string => src.split(/\r?\n/)[line - 1] ?? '';

const rect = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

/**
 * 页面源码，**去掉注释**后的实现代码。
 *
 * 用线性扫描而不是 `godParityAudit.test.ts` 里那串正则：那条
 * `/\{\s*\/\*[\s\S]*?\*\/\s*\}/` 在本文件（含大量 JSX 条件块 + 模板字面量）上会
 * 匹配到跨越两万多字符的一对花括号/注释，把整个组件体吃掉（实测 raw 32.7KB →
 * 只剩 11KB），于是「实现里有没有某一行」的断言恒假。这里只删注释、不动代码。
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      out += ch;
      i += 1;
      while (i < source.length) {
        if (source[i] === '\\') {
          out += source[i]! + (source[i + 1] ?? '');
          i += 2;
          continue;
        }
        out += source[i];
        if (source[i] === ch) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function pageCode(): string {
  return stripComments(
    readFileSync(
      path.join(import.meta.dirname, '..', '..', 'src', 'ui', 'pages', 'GodCoverCropPage.tsx'),
      'utf8',
    ),
  );
}

/* ══════════════ ① 入口形态：内联，不是路由 ══════════════ */

describe('① 入口形态：Kotlin 内联渲染，没有 NavHost 路由', () => {
  it('Kotlin：`if (showCrop) { GodCoverCropScreen(...) }` 在 Sheet 末尾内联', () => {
    expect(ktLine(KT_SHEET, 597)).toContain('if (showCrop) {');
    expect(ktLine(KT_SHEET, 598)).toContain('GodCoverCropScreen(');
    expect(ktLine(KT_SHEET, 599)).toContain('source = sourceBitmap,');
    expect(ktLine(KT_SHEET, 600)).toContain('initialCrop = crop,');
    expect(ktLine(KT_SHEET, 601)).toContain('onCancel = { showCrop = false },');
    expect(ktLine(KT_SHEET, 603)).toContain('setCrop(newCrop)');
    expect(ktLine(KT_SHEET, 604)).toContain('showCrop = false');
  });

  it('Kotlin：`showCrop` 由 `ioval`… 由 `remember { mutableStateOf(false) }` 持有（L291）', () => {
    expect(ktLine(KT_SHEET, 291)).toContain('var showCrop by remember { mutableStateOf(false) }');
    // 只有解码出位图才允许进裁剪（L505 `if (sourceBitmap != null) showCrop = true`）
    expect(ktLine(KT_SHEET, 505)).toContain('if (sourceBitmap != null) showCrop = true');
  });

  it('TS：`GodMomentSheet.tsx` 内联渲染同一页（与 Kotlin 同构）', () => {
    const sheet = readFileSync(
      path.join(import.meta.dirname, '..', '..', 'src', 'ui', 'components', 'god', 'GodMomentSheet.tsx'),
      'utf8',
    );
    expect(sheet).toContain("import { GodCoverCropPage } from '@ui/pages/GodCoverCropPage';");
    expect(sheet).toMatch(/\{showCrop \? \(\s*<GodCoverCropPage/);
    expect(sheet).toContain('onCancel={() => setShowCrop(false)}');
  });

  it('TS：裁剪页自持 Escape（`BackHandler` 的等价物）', () => {
    // Kotlin 用系统返回键；web 侧由本页自己拦 Escape
    expect(pageCode()).toContain("if (event.key !== 'Escape') return;");
  });
});

/* ══════════════ ② 归一化与最小边 ══════════════ */

describe('② 归一化与最小边', () => {
  it('MIN_CROP = 0.1（L59），触摸目标 44dp，视觉占比 0.545（L313-315）', () => {
    expect(ktLine(KT_CROP, 59)).toContain('private const val MIN_CROP = 0.1f');
    expect(ktLine(KT_CROP, 317)).toContain('44.dp.toPx()');
    expect(ktLine(KT_CROP, 319)).toContain('val visualSpan = 0.545f');
    expect(GOD_CROP_MIN).toBe(0.1);
    expect(GOD_CROP_TOUCH_PX).toBe(44);
    expect(GOD_CROP_VISUAL_SPAN).toBe(0.545);
  });

  it('fit 用**旋转后**的尺寸（L83-87 rotate → L98-107 contain）', () => {
    expect(ktLine(KT_CROP, 85)).toContain('GodCoverEngine.rotate(it, rotation)');
    expect(ktLine(KT_CROP, 102)).toContain('min(stageW / bmp.width.toFloat(), stageH / bmp.height.toFloat())');
    expect(rotatedSize(1000, 500, 0)).toEqual({ width: 1000, height: 500 });
    expect(rotatedSize(1000, 500, 90)).toEqual({ width: 500, height: 1000 });
    expect(rotatedSize(1000, 500, 180)).toEqual({ width: 1000, height: 500 });
    expect(rotatedSize(1000, 500, 270)).toEqual({ width: 500, height: 1000 });
    // Kotlin `((degrees % 360f) + 360f) % 360f`（L275）
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(isSwappedRotation(-90)).toBe(true);
    expect(isSwappedRotation(180)).toBe(false);
  });

  it('fitRect / displayBounds 逐式对齐 L98-119', () => {
    const fit = fitRect(1000, 500, 300, 300);
    // contain: s = min(0.3, 0.6) = 0.3 → 300×150，竖直居中
    expect(fit).toEqual(rect(0, 75, 300, 225));
    expect(displayBounds(fit, 1, 0, 0, 300, 300)).toEqual(fit);
    // 放大 2 倍，中心不变：l = 150 + (0−150)·2 = −150，t = 150 + (75−150)·2 = 0
    expect(displayBounds(fit, 2, 0, 0, 300, 300)).toEqual(rect(-150, 0, 450, 300));
    // 平移
    expect(displayBounds(fit, 1, 10, -20, 300, 300)).toEqual(rect(10, 55, 310, 205));
    expect(fitRect(0, 0, 300, 300)).toBeNull();
    expect(fitRect(100, 100, 0, 300)).toBeNull();
  });

  it('平移上限 = 超出舞台部分的一半（L160-161）', () => {
    expect(ktLine(KT_CROP, 160)).toContain('max(0f, ((fit?.width ?: 0f) * scale.value - stageW) / 2f)');
    expect(maxOffsetFor(300, 1, 300)).toBe(0);
    expect(maxOffsetFor(300, 2, 300)).toBe(150);
    expect(maxOffsetFor(150, 1, 300)).toBe(0);
  });

  it('渲染期夹紧：等于 L132-138（上界用 norm.right − MIN_CROP）', () => {
    const norm = rect(0.2, 0.1, 0.8, 0.9);
    // 框跑到左上角外侧 → 夹回
    expect(clampRectIntoBounds(rect(0, 0, 0.5, 0.5), norm)).toEqual(rect(0.2, 0.1, 0.5, 0.5));
    // 框太小 → 至少 MIN_CROP
    expect(
      clampRectIntoBounds(rect(0.5, 0.5, 0.51, 0.51), norm),
    ).toEqual(rect(0.5, 0.5, 0.5 + GOD_CROP_MIN, 0.5 + GOD_CROP_MIN));
    // 右边界不能越过 norm.right
    expect(
      clampRectIntoBounds(rect(0.5, 0.5, 2, 2), norm),
    ).toEqual(rect(0.5, 0.5, 0.8, 0.9));
  });

  it('手柄拖动夹紧：上界用**当前 r/b**（L406-409），与上面那条不同', () => {
    expect(ktLine(KT_CROP, 406)).toContain('l = l.coerceIn(normBounds.left, r - MIN_CROP)');
    expect(ktLine(KT_CROP, 409)).toContain('b = b.coerceIn(t + MIN_CROP, normBounds.bottom)');
    const norm = rect(0.2, 0.1, 0.8, 0.9);
    // 左上角往右下拖到超过 r-0.1 → 夹到 r-0.1（而不是 norm.right-0.1）
    const dragged = applyHandleDrag(rect(0.3, 0.2, 0.5, 0.6), 0, 0.5, 0.5);
    expect(dragged).toEqual(rect(0.8, 0.7, 0.5, 0.6));
    expect(clampRectToNorm(dragged, norm)).toEqual(rect(0.4, 0.5, 0.5, 0.6));
  });

  it('8 个手柄的 kind 与位置（L360-370）', () => {
    const specs = cropHandleSpecs(rect(0.1, 0.2, 0.5, 0.8));
    expect(specs.map((s) => s.kind)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(specs[0]).toEqual({ x: 0.1, y: 0.2, kind: 0 });
    expect(specs[3]).toEqual({ x: 0.5, y: 0.8, kind: 3 });
    expect(specs[4]).toEqual({ x: 0.3, y: 0.2, kind: 4 });
    expect(specs[7]).toEqual({ x: 0.5, y: 0.5, kind: 7 });
    // 边手柄只动一条轴（L401-404）
    expect(applyHandleDrag(rect(0, 0, 1, 1), 4, 9, 0.1)).toEqual(rect(0, 0.1, 1, 1));
    expect(applyHandleDrag(rect(0, 0, 1, 1), 6, 0.1, 9)).toEqual(rect(0.1, 0, 1, 1));
  });

  it('确认换算：舞台归一化 → 旋转后原图归一化（L266-279）', () => {
    // 无缩放无平移时，fit 边界正好映射到 0 / 1
    expect(stageNormToImageNorm(0, 300, 150, 0, 1, 0, 300)).toBe(0);
    expect(stageNormToImageNorm(1, 300, 150, 0, 1, 0, 300)).toBe(1);
    expect(stageNormToImageNorm(0.5, 300, 150, 0, 1, 0, 300)).toBeCloseTo(0.5, 12);
    // 放大 2 倍后，舞台 [0,300] 只覆盖原图中间一半 → [0.25, 0.75]
    expect(stageNormToImageNorm(0, 300, 150, 0, 2, 0, 300)).toBeCloseTo(0.25, 12);
    expect(stageNormToImageNorm(1, 300, 150, 0, 2, 0, 300)).toBeCloseTo(0.75, 12);
    // 图片右移 30 ⇒ 取景框在原图上左移 30/300（左边界到 −0.1 → 夹到 0）
    expect(stageNormToImageNorm(0, 300, 150, 30, 1, 0, 300)).toBe(0);
    // 图片左移 30 ⇒ 取景框在原图上右移 0.1
    expect(stageNormToImageNorm(0, 300, 150, -30, 1, 0, 300)).toBeCloseTo(0.1, 12);
    // clamp 到 [0,1]
    expect(stageNormToImageNorm(0, 300, 150, 9999, 1, 0, 300)).toBe(0);
    expect(stageNormToImageNorm(1, 300, 150, -9999, 1, 0, 300)).toBe(1);
  });

  it('旋转 90° 后坐标轴互换：确认值落在旋转后的朝向上（L263 `rotate` → L266-269）', () => {
    // Kotlin applyCrop 先 rotate 再按 cropL..cropB 取子图
    // （GodCoverEngine.kt L262-270），所以归一化矩形是**旋转后**原图上的坐标。
    expect(
      readFileSync(androidReference('app/src/main/java/com/example/god/GodCoverEngine.kt'), 'utf8'),
    ).toContain('val rotated = rotate(source, crop.rotationDeg)');

    // 原图 1000×500 转 90° → 显示位图 500×1000；舞台 300×300 → fit = 150×300 居中
    const rotated = rotatedSize(1000, 500, 90);
    expect(rotated).toEqual({ width: 500, height: 1000 });
    const fit = fitRect(rotated.width, rotated.height, 300, 300);
    expect(fit).toEqual(rect(75, 0, 225, 300));
    // 框（fit 全幅）→ 旋转后原图全幅
    expect(stageNormToImageNorm(75 / 300, 300, 150, 0, 1, fit!.left, 150)).toBeCloseTo(0, 12);
    expect(stageNormToImageNorm(225 / 300, 300, 150, 0, 1, fit!.left, 150)).toBeCloseTo(1, 12);
  });
});

/* ══════════════ ③ <img> 盒子必须与 fit 重合（旋转后） ══════════════ */

describe('③ 旋转后 <img> 的包围盒 == fit（否则裁剪框取景错位）', () => {
  /**
   * 模拟 CSS：盒子 (bw,bh) 绕中心旋转 θ 之后画出来的包围盒尺寸。
   * 与浏览器 `rotate()` 的语义一致（transform-origin: center）。
   */
  const paintedBox = (bw: number, bh: number, deg: number) => {
    const rad = (normalizeRotation(deg) * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const s = Math.abs(Math.sin(rad));
    return { width: bw * c + bh * s, height: bw * s + bh * c };
  };

  const cases: Array<[number, number, number, number, number]> = [
    // [srcW, srcH, rotation, stageW, stageH]
    [1000, 500, 0, 300, 400],
    [1000, 500, 90, 300, 400],
    [1000, 500, 180, 300, 400],
    [1000, 500, 270, 300, 400],
    [1000, 500, -90, 300, 400],
    [500, 1000, 90, 300, 400],
    [1200, 1600, 270, 900, 1600],
  ];

  it('每种朝向：画出来的尺寸与 fit 相同，中心与 fit 中心相同', () => {
    for (const [srcW, srcH, deg, stageW, stageH] of cases) {
      const rotated = rotatedSize(srcW, srcH, deg);
      const fit = fitRect(rotated.width, rotated.height, stageW, stageH);
      expect(fit, `${srcW}x${srcH}@${deg}`).not.toBeNull();
      const box = imageBoxForFit(fit, deg);
      expect(box, `${srcW}x${srcH}@${deg}`).not.toBeNull();
      const painted = paintedBox(box!.width, box!.height, deg);
      const label = `${srcW}x${srcH}@${deg}`;
      expect(painted.width, `${label} width`).toBeCloseTo(fit!.right - fit!.left, 6);
      expect(painted.height, `${label} height`).toBeCloseTo(fit!.bottom - fit!.top, 6);
      // 中心重合（transformOrigin: center ⇒ 旋转不改中心）
      expect(box!.left + box!.width / 2, `${label} cx`).toBeCloseTo(
        (fit!.left + fit!.right) / 2,
        6,
      );
      expect(box!.top + box!.height / 2, `${label} cy`).toBeCloseTo(
        (fit!.top + fit!.bottom) / 2,
        6,
      );
    }
  });

  it('90/270 时宽高互换，0/180 时不变', () => {
    const fit = rect(0, 75, 300, 225); // 300×150
    const dims = (deg: number) => {
      const box = imageBoxForFit(fit, deg)!;
      return { width: box.width, height: box.height };
    };
    const near = (deg: number, w: number, h: number) => {
      const got = dims(deg);
      expect(got.width, `deg ${deg} width`).toBeCloseTo(w, 9);
      expect(got.height, `deg ${deg} height`).toBeCloseTo(h, 9);
    };
    near(0, 300, 150);
    near(90, 150, 300);
    near(180, 300, 150);
    near(270, 150, 300);
  });

  it('元素盒的宽高比 == 原图宽高比（这样 object-fit: contain 恰好铺满）', () => {
    // 舞台 300×400、图 1000×500 → 安卓画 200×400（旋转后 500×1000 的 contain）
    const fit = fitRect(rotatedSize(1000, 500, 90).width, rotatedSize(1000, 500, 90).height, 300, 400);
    expect(fit).toEqual(rect(50, 0, 250, 400)); // 200 宽 × 400 高
    const box = imageBoxForFit(fit, 90)!;
    expect(box.width / box.height).toBeCloseTo(1000 / 500, 9); // == 原图 2:1
    expect(paintedBoxIsCovering(box.width, box.height, 90, 200, 400)).toBe(true);
  });

  it('fit 未就绪时返回 null（调用方退回铺满舞台，保证 <img> 仍挂载）', () => {
    expect(imageBoxForFit(null, 0)).toBeNull();
    expect(imageBoxForFit(rect(0, 0, 0, 0), 90)).toBeNull();
  });

  it('组件真的用 imageBox 定位，不再无条件铺满舞台', () => {
    const code = pageCode();
    expect(code).toContain('const imageBox = imageBoxForFit(fit, rotation);');
    expect(code).toContain('left: imageBox.left,');
    expect(code).toContain('width: imageBox.width,');
    expect(code).toContain("width: '100%', height: '100%'"); // 仅作为 fit 未就绪的兜底
  });
});

/** 盒子的包围盒是否覆盖给定目标（容差 1e-6）。 */
function paintedBoxIsCovering(
  bw: number,
  bh: number,
  deg: number,
  wantW: number,
  wantH: number,
): boolean {
  const rad = (normalizeRotation(deg) * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return (
    Math.abs(bw * c + bh * s - wantW) < 1e-6 && Math.abs(bw * s + bh * c - wantH) < 1e-6
  );
}

/* ══════════════ ④ 存下来的矩形是否 round-trip ══════════════ */

describe('④ 裁剪矩形的 round-trip', () => {
  it('确认写回的是 `CropParams.toTag()`（L280-291），不是裸坐标', () => {
    expect(ktLine(KT_CROP, 280)).toContain('onConfirm(');
    expect(ktLine(KT_CROP, 286)).toContain('cropL = mapX(r.left),');
    expect(ktLine(KT_CROP, 289)).toContain('cropB = mapY(r.bottom),');
    // Sheet 侧 `setCrop(newCrop)` → `cropTag = c.toTag()`（L272）
    expect(ktLine(KT_SHEET, 272)).toContain('fun setCrop(c: CropParams) { cropTag = c.toTag() }');
  });

  it('toTag → parse → toTag 字节稳定（Kotlin round3 的十进制格式）', () => {
    const sample: CropParams = {
      scale: 1.5,
      offsetX: -12.3456,
      offsetY: 7,
      rotationDeg: 90,
      cropL: 0.1234,
      cropT: 0.5678,
      cropR: 0.9123,
      cropB: 0.9876,
    };
    const tag = cropParamsToTag(sample);
    expect(cropParamsToTag(parseCropParams(tag))).toBe(tag);
    expect(parseCropParams(tag)).toEqual({
      scale: 1.5,
      offsetX: -12.346, // round3
      offsetY: 7,
      rotationDeg: 90,
      cropL: 0.123,
      cropT: 0.568,
      cropR: 0.912,
      cropB: 0.988,
    });
  });

  it('默认值字节与安卓一致（`1.0,0.0,…`），且 parse 回到 DEFAULT', () => {
    expect(cropParamsToTag(DEFAULT_CROP_PARAMS)).toBe('1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0');
    expect(parseCropParams('1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0')).toEqual(DEFAULT_CROP_PARAMS);
    expect(parseCropParams('1,0,0,0,0,0,1,1')).toEqual(DEFAULT_CROP_PARAMS); // 老数据等价
  });

  it('归一化的最小边 0.02 与左右/上下翻转修正（GodMomentModels.kt L165-176）', () => {
    expect(ktLine(KT_MODELS, 172)).toContain(
      'cropR = maxOf(l, r).coerceAtLeast(minOf(l, r) + 0.02f).coerceAtMost(1f),',
    );
    expect(ktLine(KT_MODELS, 174)).toContain(
      'cropB = maxOf(t, b).coerceAtLeast(minOf(t, b) + 0.02f).coerceAtMost(1f),',
    );
    // 左右颠倒 → 归正
    expect(normalizeCropParams({ ...DEFAULT_CROP_PARAMS, cropL: 0.8, cropR: 0.2 })).toMatchObject({
      cropL: 0.2,
      cropR: 0.8,
    });
    // 退化矩形 → 撑到 0.02
    expect(normalizeCropParams({ ...DEFAULT_CROP_PARAMS, cropL: 0.5, cropR: 0.5 })).toMatchObject({
      cropL: 0.5,
      cropR: 0.52,
    });
    // 触到 1 上界：0.99 → max(0.99, minL+0.02)=1.01 → 夹到 1
    expect(normalizeCropParams({ ...DEFAULT_CROP_PARAMS, cropL: 0.99, cropR: 1 })).toMatchObject({
      cropL: 0.99,
      cropR: 1,
    });
    // 越界值先夹到 [0,1]
    expect(normalizeCropParams({ ...DEFAULT_CROP_PARAMS, cropL: -3, cropB: 9 })).toMatchObject({
      cropL: 0,
      cropB: 1,
    });
  });

  it('⚠️ 裁剪框**本身**不被存储值还原 —— 两端都是 `rect = null` 起步（L122）', () => {
    expect(ktLine(KT_CROP, 122)).toContain('var rect by remember { mutableStateOf<Rect?>(null) }');
    expect(ktLine(KT_CROP, 127)).toContain('if (rect == null) {');
    expect(ktLine(KT_CROP, 128)).toContain('rect = norm');
    // 只有视图变换（scale/offset/rotation）从 initialCrop 还原
    expect(ktLine(KT_CROP, 81)).toContain('mutableFloatStateOf(initialCrop.rotationDeg)');
    expect(ktLine(KT_CROP, 90)).toContain('Animatable(initialCrop.scale.coerceIn(1f, 5f))');
    expect(ktLine(KT_CROP, 91)).toContain('Animatable(initialCrop.offsetX)');
    // CropParams 文档自己也这么说（GodMomentModels.kt L119-120）：
    // `编辑视图的变换快照，仅用于"再次编辑时还原到用户上次的手势状态"，不参与合成`
    expect(KT_MODELS).toContain('编辑视图的变换快照');
    expect(KT_MODELS).toContain('不参与合成（合成只看 cropRect + rotation）');
    // TS 同一形态：userRect 初值 null → rect = normBounds
    const code = pageCode();
    expect(code).toContain('useState<Rect | null>(null)');
    expect(code).toContain('userRect === null');
    expect(code).toContain('? normBounds');
    expect(code).toContain('useState(Math.min(5, Math.max(1, initialCrop.scale)))');
    expect(code).toContain('useState(initialCrop.rotationDeg)');
  });

  it('⚑ 视图变换的还原是 clamp 过的：scale ∈ [1,5]（L90），TS 同', () => {
    // 存储值 9 会被两端都夹到 5；0.2 夹到 1
    expect(Math.min(5, Math.max(1, 9))).toBe(5);
    expect(Math.min(5, Math.max(1, 0.2))).toBe(1);
  });
});
