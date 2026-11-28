/**
 * comicCropSheetMath.test.tsx —— 手动裁边面板的**几何数学 / 复位 / 已保存值 / 应用**对拍。
 *
 * 权威源（`androidReference()` → `ui/comic/ComicReaderSheets.kt`）：
 *   · L1923-1927 初值：`config.manualCrop` 原样沿用，否则 `floatArrayOf(0f, 0f, 1f, 1f)`
 *   · L1933-1949 `onCropChangeWithHaptic`：最小裁剪区 5% + 四条 `coerceIn` 的**先后顺序**
 *   · L1964-1971 `重置 / 取消 / 保存`（保存把 `crop[0..3]` 交给 `onApply`）
 *   · L2052      `semantics { contentDescription = tr("裁剪选区") }`
 *   · L2080-2103 拖动派生：`px/py` 先钳到 0..1，`left/right/top/bottom` 的 5% 夹紧，
 *                `active = 8` 的框内平移按**逐次增量**
 *   · L1986-1991 读数 `L %.0f%% · T %.0f%% · R %.0f%% · B %.0f%%`（round，不是 trunc）
 *
 * 与 `comicCropDefaultParity.test.tsx` 的分工：那一条只钉「默认值 / 复位值是不是恒等矩形」；
 * 本文件钉的是**数学**——钳制顺序、最小裁剪区、框内平移、命中半径、读数舍入。
 * 两者都真实挂载 `ComicCropSheet`，不碰 `src/core/comic/**` 的实现（只读它的导出）。
 */
import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ComicCropSheet } from '@ui/components/comic/sheets/ComicCropSheet';
import { createComicReaderConfig, type ComicScene } from '@core/comic/comicReaderConfig';
import {
  CROP_FRAME_HANDLE,
  CROP_HANDLE_HIT_SCALE,
  CROP_HANDLE_RADIUS_PX,
  DEFAULT_CROP,
  MIN_CROP_SIZE,
  SCENE_OPTIONS,
  applyCropFrameDrag,
  applyCropHandleDrag,
  clampCrop,
  cropHandleOrFrameFromPoint,
  cropInsetsLabel,
  type ComicSheetsConfig,
} from '@core/comic/comicReaderSheets';
import { setAppLanguage } from '@core/i18n/locale';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderSheets.kt'),
  'utf8',
).replace(/\r\n/g, '\n');

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. Kotlin 原文（默认值 / 钳制顺序 / 复位 / 读数 / 无障碍名）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicReaderSheets.kt:1923-1994 —— 裁边面板的原文', () => {
  it('初值：已保存的原样沿用，否则整幅 0/0/1/1', () => {
    expect(KT).toContain('var crop by remember(config.manualCrop) {');
    expect(KT).toContain('config.manualCrop?.let { floatArrayOf(it[0], it[1], it[2], it[3]) }');
    expect(KT).toContain('?: floatArrayOf(0f, 0f, 1f, 1f)');
  });

  it('钳制的四条 coerceIn 按 left→top→right→bottom 的**先后顺序**（顺序即语义）', () => {
    const start = KT.indexOf('raw[0] = raw[0].coerceIn(0f, (raw[2] - 0.05f).coerceAtLeast(0f))');
    expect(start).toBeGreaterThan(0);
    const block = KT.slice(start, start + 520);
    const order = [
      'raw[0] = raw[0].coerceIn(0f, (raw[2] - 0.05f).coerceAtLeast(0f))',
      'raw[1] = raw[1].coerceIn(0f, (raw[3] - 0.05f).coerceAtLeast(0f))',
      'raw[2] = raw[2].coerceIn(raw[0] + 0.05f, 1f)',
      'raw[3] = raw[3].coerceIn(raw[1] + 0.05f, 1f)',
    ];
    let previous = -1;
    for (const line of order) {
      const at = block.indexOf(line);
      expect(at, `缺少钳制行：${line}`).toBeGreaterThan(previous);
      previous = at;
    }
  });

  it('重置写回整幅；保存把四边交给 onApply', () => {
    expect(KT).toContain('crop = floatArrayOf(0f, 0f, 1f, 1f)');
    expect(KT).toContain('onApply(crop[0], crop[1], crop[2], crop[3])');
    expect(KT).toContain('PullOutTextButton(onClick = com.example.ui.components.paperDismiss(onDismiss)) { Text(tr("取消")');
  });

  it('读数格式是 %.0f%% 的 round 语义，右/下取 1 - 值', () => {
    expect(KT).toContain('"L %.0f%% · T %.0f%% · R %.0f%% · B %.0f%%".format(');
    expect(KT).toContain('crop[0] * 100, crop[1] * 100, (1 - crop[2]) * 100, (1 - crop[3]) * 100');
  });

  it('画布的 contentDescription 过 tr("裁剪选区")', () => {
    expect(KT).toContain('.semantics { contentDescription = tr("裁剪选区") }');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 纯数学：与 Kotlin 的 Float 语义逐值对齐（含顺序敏感的用例）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('clampCrop（L1935-1938）', () => {
  it('最小裁剪区是 5%，且常量来自 Kotlin 的 0.05f', () => {
    expect(MIN_CROP_SIZE).toBe(0.05);
    const collapsed = clampCrop([0.5, 0.5, 0.5, 0.5]);
    expect(collapsed[2] - collapsed[0]).toBeCloseTo(MIN_CROP_SIZE, 10);
    expect(collapsed[3] - collapsed[1]).toBeCloseTo(MIN_CROP_SIZE, 10);
  });

  it('矩形永远不会反转（left ≤ right - 5%、top ≤ bottom - 5%）', () => {
    const inverted = clampCrop([0.9, 0.9, 0.1, 0.1]);
    expect(inverted[0]).toBeLessThanOrEqual(inverted[2] - MIN_CROP_SIZE + 1e-12);
    expect(inverted[1]).toBeLessThanOrEqual(inverted[3] - MIN_CROP_SIZE + 1e-12);
  });

  it('永远不越出 0..1', () => {
    for (const raw of [
      [-0.4, -0.4, 1.4, 1.4],
      [2, 2, -1, -1],
      [0, 0, 1, 1],
    ]) {
      const out = clampCrop(raw);
      for (const value of out) {
        expect(Number.isFinite(value), JSON.stringify(raw)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it('NaN 会原样传播（Kotlin `Float.coerceIn` 的三段比较同样让 NaN 穿过去，两边一致）', () => {
    // Kotlin: `if (this < min) min else if (this > max) max else this` → NaN 两个比较都 false → 返回 NaN
    const out = clampCrop([Number.NaN, Number.NaN, Number.NaN, Number.NaN]);
    expect(out.every((value) => Number.isNaN(value))).toBe(true);
  });

  it('顺序敏感：left 先按旧 right 夹紧，right 再按**已夹紧的** left 上推', () => {
    // Kotlin 同一段里先左后右 ⇒ 右边界最终 = max(raw[2], clampedLeft + 5%)
    const raw = [0.95, 0, 0.2, 1];
    const out = clampCrop(raw);
    expect(out[0]).toBeCloseTo(0.15, 10); // 0.2 - 0.05
    expect(out[2]).toBeCloseTo(0.2, 10); // 被抬回 left + 5%
    // 若实现顺序写反（先右后左），left 会被夹到 0.15 之外或 right 停在 0.95
    expect(out[2]).toBeLessThanOrEqual(1);
    expect(out[2] - out[0]).toBeCloseTo(MIN_CROP_SIZE, 10);
  });

  it('恒等矩形原样返回（默认值不会因为钳制被悄悄内缩）', () => {
    expect(clampCrop(DEFAULT_CROP)).toEqual([0, 0, 1, 1]);
  });
});

describe('applyCropHandleDrag（L2080-2103 四角 / 四边）', () => {
  const crop: [number, number, number, number] = [0.2, 0.2, 0.8, 0.8];

  it('八个 handle 各自只动它负责的那条/两条边', () => {
    expect(applyCropHandleDrag(crop, 0, 0.1, 0.15)).toEqual([0.1, 0.15, 0.8, 0.8]);
    expect(applyCropHandleDrag(crop, 1, 0.9, 0.1)).toEqual([0.2, 0.1, 0.9, 0.8]);
    expect(applyCropHandleDrag(crop, 2, 0.1, 0.9)).toEqual([0.1, 0.2, 0.8, 0.9]);
    expect(applyCropHandleDrag(crop, 3, 0.9, 0.9)).toEqual([0.2, 0.2, 0.9, 0.9]);
    expect(applyCropHandleDrag(crop, 4, 0.5, 0.1)).toEqual([0.2, 0.1, 0.8, 0.8]);
    expect(applyCropHandleDrag(crop, 5, 0.5, 0.9)).toEqual([0.2, 0.2, 0.8, 0.9]);
    expect(applyCropHandleDrag(crop, 6, 0.1, 0.5)).toEqual([0.1, 0.2, 0.8, 0.8]);
    expect(applyCropHandleDrag(crop, 7, 0.9, 0.5)).toEqual([0.2, 0.2, 0.9, 0.8]);
  });

  it('落点先钳到 0..1（Kotlin L2080-2081 的 coerceIn）', () => {
    expect(applyCropHandleDrag(crop, 0, -5, -5)).toEqual([0, 0, 0.8, 0.8]);
    expect(applyCropHandleDrag(crop, 3, 5, 5)).toEqual([0.2, 0.2, 1, 1]);
  });

  it('派生基准是最新 crop（交替拖动不回退）', () => {
    const first = applyCropHandleDrag(crop, 6, 0.3, 0.5);
    const second = applyCropHandleDrag(first, 7, 0.7, 0.5);
    expect(second[0]).toBeCloseTo(0.3, 10);
    expect(second[2]).toBeCloseTo(0.7, 10);
  });

  it('不改入参（Kotlin `val n = currentCrop.copyOf()`）', () => {
    const snapshot = [...crop];
    applyCropHandleDrag(crop, 0, 0.5, 0.5);
    expect(crop).toEqual(snapshot);
  });
});

describe('applyCropFrameDrag（L2097-2102 `active = 8`）', () => {
  const crop: [number, number, number, number] = [0.2, 0.3, 0.6, 0.7];

  it('按逐次增量平移，框体尺寸守恒', () => {
    const moved = applyCropFrameDrag(crop, 0.1, -0.05);
    expect(moved[0]).toBeCloseTo(0.3, 12);
    expect(moved[2]).toBeCloseTo(0.7, 12);
    expect(moved[1]).toBeCloseTo(0.25, 12);
    expect(moved[3]).toBeCloseTo(0.65, 12);
    expect(moved[2] - moved[0]).toBeCloseTo(crop[2] - crop[0], 12);
  });

  it('越界即停（Kotlin `coerceIn(-n[0], 1f - n[2])`）', () => {
    expect(applyCropFrameDrag(crop, -9, 0)[0]).toBe(0);
    expect(applyCropFrameDrag(crop, 9, 0)[2]).toBe(1);
    expect(applyCropFrameDrag(crop, 0, -9)[1]).toBe(0);
    expect(applyCropFrameDrag(crop, 0, 9)[3]).toBe(1);
  });
});

describe('cropHandleOrFrameFromPoint / 命中半径（L2043 / L2069-2074）', () => {
  it('命中半径 = 14 × 1.6（`handleR = SpaceComfortable`）', () => {
    expect(KT).toContain('val handleR = DesignTokens.SpaceComfortable');
    expect(CROP_HANDLE_RADIUS_PX).toBe(14);
    expect(CROP_HANDLE_HIT_SCALE).toBe(1.6);
  });

  it('命中优先级：角 → 边 → 框内', () => {
    const crop = [0.2, 0.2, 0.8, 0.8];
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 200, 200)).toBe(0);
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 500, 200)).toBe(4);
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 500, 500)).toBe(CROP_FRAME_HANDLE);
    expect(cropHandleOrFrameFromPoint(crop, 1000, 1000, 30, 30)).toBe(-1);
  });
});

describe('cropInsetsLabel（L1986-1989）', () => {
  it('round 而不是 trunc：0.005 → 1%，0.994 → 1%', () => {
    expect(cropInsetsLabel([0.005, 0.005, 0.995, 0.995])).toBe('L 1% · T 1% · R 1% · B 1%');
    // 若实现用 Math.trunc，0.005 * 100 = 0.5 会截成 0
    expect(cropInsetsLabel([0.004, 0.004, 0.996, 0.996])).toBe('L 0% · T 0% · R 0% · B 0%');
  });

  it('右/下是 1 - 值（框从右往左缩时读数变大）', () => {
    expect(cropInsetsLabel([0, 0, 0.8, 0.6])).toBe('L 0% · T 0% · R 20% · B 40%');
  });

  it('整幅恒等矩形读数是四个 0', () => {
    expect(cropInsetsLabel(DEFAULT_CROP)).toBe('L 0% · T 0% · R 0% · B 0%');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. 真实挂载：默认 / 复位 / 已保存值 / 应用 / 无障碍名
 * ═══════════════════════════════════════════════════════════════════════════ */

let container: HTMLDivElement;
let root: Root;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const loader = { loadCropPreview: () => Promise.resolve('blob:crop-preview') };

function sheetsConfig(manualCrop: number[] | null): ComicSheetsConfig {
  const base = createComicReaderConfig({ manualCrop });
  const scene: ComicScene = SCENE_OPTIONS.find((o) => o.scene === base.scene)?.scene ?? 'NONE';
  return {
    ...base,
    manualCrop: base.manualCrop === null ? null : [...base.manualCrop],
    scene,
  };
}

interface Sheet {
  readonly readout: () => string;
  readonly button: (label: string) => HTMLButtonElement | undefined;
  readonly applied: number[][];
  readonly canvas: () => HTMLElement;
}

async function mountSheet(manualCrop: number[] | null): Promise<Sheet> {
  const applied: number[][] = [];
  await act(async () => {
    root.render(
      <ComicCropSheet
        page={{ id: 'p1' }}
        loader={loader}
        config={sheetsConfig(manualCrop)}
        onDismiss={() => {}}
        onApply={(l, t, r, b) => applied.push([l, t, r, b])}
      />,
    );
  });
  return {
    readout: () => container.querySelector('.cmcs-cropsheet__readout')?.textContent ?? '',
    button: (label) =>
      [...container.querySelectorAll<HTMLButtonElement>('.cmcs-cropsheet__btn')].find(
        (el) => el.textContent === label,
      ),
    applied,
    canvas: () => {
      const node = container.querySelector<HTMLElement>('.cmcs-cropcanvas');
      expect(node, '裁剪画布应当渲染').not.toBeNull();
      return node!;
    },
  };
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('ComicCropSheet 挂载：默认整幅 / 复位 / 已保存值 / 应用', () => {
  it('首次打开（无 manualCrop）→ 读数 0%，直接保存写回 0/0/1/1', async () => {
    const sheet = await mountSheet(null);
    expect(sheet.readout()).toBe('L 0% · T 0% · R 0% · B 0%');
    await act(async () => sheet.button('保存')?.click());
    expect(sheet.applied).toEqual([[0, 0, 1, 1]]);
  });

  it('已保存的裁边原样沿用（用户数据不被「纠正」）', async () => {
    const saved = [0.1, 0.2, 0.85, 0.9];
    const sheet = await mountSheet(saved);
    expect(sheet.readout()).toBe('L 10% · T 20% · R 15% · B 10%');
    await act(async () => sheet.button('保存')?.click());
    expect(sheet.applied).toEqual([saved]);
  });

  it('「重置」把编辑框复位成整幅，随后保存写回 0/0/1/1', async () => {
    const sheet = await mountSheet([0.1, 0.2, 0.85, 0.9]);
    expect(sheet.readout()).toBe('L 10% · T 20% · R 15% · B 10%');
    await act(async () => sheet.button('重置')?.click());
    expect(sheet.readout()).toBe('L 0% · T 0% · R 0% · B 0%');
    await act(async () => sheet.button('保存')?.click());
    expect(sheet.applied).toEqual([[0, 0, 1, 1]]);
  });

  it('三个按钮的顺序与文案：重置 / 取消 / 保存（Kotlin L1964-1971）', async () => {
    const sheet = await mountSheet(null);
    expect([...container.querySelectorAll('.cmcs-cropsheet__btn')].map((el) => el.textContent)).toEqual([
      '重置',
      '取消',
      '保存',
    ]);
    expect(sheet.button('保存')?.className).toContain('cmcs-cropsheet__btn--primary');
  });

  it('裁剪画布的无障碍名是 Kotlin 的 tr("裁剪选区")，英文界面跟着走', async () => {
    // jsdom 没有布局：`CropStage` 的 `draw` 要 `box` 与 `ratio` 同时就位才渲染 `CropOverlay`。
    // 两步都是把浏览器的「解码 + 布局」时序补齐，不改组件行为（同 comicHapticsWiring）。
    const STAGE = 200;
    for (const prop of ['clientWidth', 'clientHeight'] as const) {
      Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => STAGE });
    }
    try {
      const canvasLabel = async (): Promise<string | null> => {
        await mountSheet(null);
        const img = container.querySelector<HTMLImageElement>('.cmcs-cropstage__img');
        expect(img, '预览图应已渲染').not.toBeNull();
        Object.defineProperty(img, 'naturalWidth', { configurable: true, value: STAGE });
        Object.defineProperty(img, 'naturalHeight', { configurable: true, value: STAGE });
        await act(async () => {
          img!.dispatchEvent(new Event('load'));
        });
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        const canvas = container.querySelector('.cmcs-cropcanvas');
        expect(canvas, '裁剪画布应已渲染').not.toBeNull();
        return canvas!.getAttribute('aria-label');
      };

      expect(await canvasLabel()).toBe('裁剪选区');
      setAppLanguage('en');
      try {
        expect(await canvasLabel()).toBe('Crop selection');
      } finally {
        setAppLanguage('zh');
      }
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    }
  });

  it('page 为 null 时整块不渲染（Kotlin L1915 `if (page == null) return`）', async () => {
    await act(async () => {
      root.render(
        <ComicCropSheet
          page={null}
          loader={loader}
          config={sheetsConfig(null)}
          onDismiss={() => {}}
          onApply={() => {}}
        />,
      );
    });
    expect(container.querySelector('.cmcs-cropsheet')).toBeNull();
  });

  it('已保存裁边应用到显示管线：0/0/1/1 不裁任何像素，0.1/0.1/0.9/0.9 裁到 80%', async () => {
    // 「保存 → 应用到页面渲染」那一跳的语义（管线本身不在本轮所有权内，只读其导出）
    const { process, DEFAULT_GEOMETRY, DEFAULT_TONING } = await import('@core/comic/comicImagePipeline');
    const { referencePixOps } = await import('../port/comic/helpers/pixCodec');
    const ops = referencePixOps();
    const src = { width: 100, height: 100, data: new Uint32Array(100 * 100).fill(0xff336699) };

    const identity = process(src, { ...DEFAULT_GEOMETRY, manualCrop: [0, 0, 1, 1] }, DEFAULT_TONING, ops);
    expect([identity.width, identity.height]).toEqual([100, 100]);

    const inset = process(src, { ...DEFAULT_GEOMETRY, manualCrop: [0.1, 0.1, 0.9, 0.9] }, DEFAULT_TONING, ops);
    expect([inset.width, inset.height]).toEqual([80, 80]);
  });
});
