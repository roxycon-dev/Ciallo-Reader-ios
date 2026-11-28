/**
 * comicCropDefaultParity.test.tsx — 「手动裁边」默认值 / 复位值的持久化回归钉子。
 *
 * 权威源（Android 1.6.9 实际文件 `ui/comic/ComicReaderSheets.kt`）：
 *   - L1923–1927  初值：`config.manualCrop?.let { floatArrayOf(it[0], it[1], it[2], it[3]) }`
 *                 `?: floatArrayOf(0f, 0f, 1f, 1f)` —— **没有**手动裁边时是整幅。
 *   - L1964–1965  「重置」：`crop = floatArrayOf(0f, 0f, 1f, 1f)`。
 *
 * 被修掉的缺陷：iOS 侧曾把默认值写成 0.06/0.06/0.94/0.94。于是「打开裁边面板 →
 * 什么都不拖 → 保存」会把 6% 的边距**永久写进用户配置**，显示管线此后每页都裁掉
 * 一圈有效画面。默认值必须是恒等矩形，保存恒等矩形时管线裁不出任何像素。
 *
 * 同时钉住**不能**顺手"纠正"的另一半：用户已保存的显式裁边（包括历史版本写进去的
 * 0.06 那份）必须原样沿用 —— 那已经是用户数据，无法反推意图，任何自动改写都会
 * 丢配置。
 *
 * 覆盖范围：只碰 `comicReaderSheets.ts` / `ComicCropSheet.tsx` 的默认值与复位，
 * 钳制、触觉、命中、绘制与保存写回路径的行为不变。
 */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_CROP,
  MIN_CROP_SIZE,
  SCENE_OPTIONS,
  clampCrop,
  cropInsetsLabel,
  type ComicSheetsConfig,
} from '@core/comic/comicReaderSheets';
import { createComicReaderConfig, type ComicScene } from '@core/comic/comicReaderConfig';
import { DEFAULT_GEOMETRY, DEFAULT_TONING, process } from '@core/comic/comicImagePipeline';
import { ComicCropSheet } from '@ui/components/comic/sheets/ComicCropSheet';
import { referencePixOps } from '../port/comic/helpers/pixCodec';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderSheets.kt'),
  'utf8',
);

/* ── Kotlin 原文（只读断言，防止再被"看起来更合理"的 6% 覆盖） ── */

describe('ComicReaderSheets.kt 1923–1927 / 1964–1965：默认值与复位值', () => {
  it('Kotlin 初值 / 复位都是整幅 0/0/1/1', () => {
    expect(KT).toContain('var crop by remember(config.manualCrop) {');
    expect(KT).toContain('config.manualCrop?.let { floatArrayOf(it[0], it[1], it[2], it[3]) }');
    expect(KT).toContain('?: floatArrayOf(0f, 0f, 1f, 1f)');
    expect(KT).toContain('crop = floatArrayOf(0f, 0f, 1f, 1f)');
  });

  it('TS 侧 DEFAULT_CROP 与 Kotlin 逐值一致，且经钳制/格式化后仍是"不裁"', () => {
    expect(DEFAULT_CROP).toEqual([0, 0, 1, 1]);
    // 钳制不会把整幅框改成内缩矩形（否则默认值又会悄悄裁边）
    expect(clampCrop(DEFAULT_CROP)).toEqual([0, 0, 1, 1]);
    // 读数与「没有裁掉任何像素」一致
    expect(cropInsetsLabel(DEFAULT_CROP)).toBe('L 0% · T 0% · R 0% · B 0%');
    // 最小裁剪区语义不变
    expect(MIN_CROP_SIZE).toBe(0.05);
    // 反例（说明上面几条不是恒真）：历史默认值确实会裁边
    expect(cropInsetsLabel([0.06, 0.06, 0.94, 0.94])).toBe('L 6% · T 6% · R 6% · B 6%');
  });
});

/* ── 显示管线：恒等矩形不裁，6% 才裁 ── */

describe('comicImagePipeline：manualCrop 恒等矩形不产生任何裁剪', () => {
  const ops = referencePixOps();
  const src = {
    width: 100,
    height: 100,
    data: new Uint32Array(100 * 100).fill(0xff336699),
  };

  it('0/0/1/1 → 原图尺寸；0.06/0.06/0.94/0.94 → 88×88', () => {
    const identity = process(
      src,
      { ...DEFAULT_GEOMETRY, manualCrop: [...DEFAULT_CROP] },
      DEFAULT_TONING,
      ops,
    );
    expect([identity.width, identity.height]).toEqual([100, 100]);

    const sixPct = process(
      src,
      { ...DEFAULT_GEOMETRY, manualCrop: [0.06, 0.06, 0.94, 0.94] },
      DEFAULT_TONING,
      ops,
    );
    // round(0.06*100)=6，round(0.94*100)=94 → 88×88：旧默认值的"静默裁边"就是这个
    expect([sixPct.width, sixPct.height]).toEqual([88, 88]);
  });
});

/* ── 真实挂载：默认读数 / 保存 / 已保存值沿用 / 重置 ── */

let container: HTMLDivElement;
let root: Root;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const loader = { loadCropPreview: () => Promise.resolve('blob:crop-preview') };

/** 与 `ComicReaderPage` 传给面板的那份配置同形（`toSheetsConfig`）。 */
function sheetsConfig(manualCrop: number[] | null): ComicSheetsConfig {
  const base = createComicReaderConfig({ manualCrop });
  const scene: ComicScene = SCENE_OPTIONS.find((o) => o.scene === base.scene)?.scene ?? 'NONE';
  return {
    ...base,
    manualCrop: base.manualCrop === null ? null : [...base.manualCrop],
    scene,
  };
}

interface Mounted {
  /** 底部读数文本（未出图也渲染，不依赖 jsdom 布局）。 */
  readonly readout: () => string;
  readonly button: (label: string) => HTMLButtonElement | undefined;
  /** 「保存」时交给宿主的 l/t/r/b（即写回 config 的值）。 */
  readonly applied: number[][];
}

async function mountSheet(manualCrop: number[] | null): Promise<Mounted> {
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
  const readout = () => container.querySelector('.cmcs-cropsheet__readout')?.textContent ?? '';
  const button = (label: string) =>
    [...container.querySelectorAll('.cmcs-cropsheet__btn')].find(
      (el) => el.textContent === label,
    ) as HTMLButtonElement | undefined;
  return { readout, button, applied };
}

/** 点「保存」并返回 `onApply` 收到的唯一一次 l/t/r/b。 */
async function save(sheet: Mounted): Promise<number[]> {
  await act(async () => {
    sheet.button('保存')?.click();
  });
  expect(sheet.applied, '保存必须回调 onApply').toHaveLength(1);
  return sheet.applied[0]!;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe('ComicCropSheet 挂载：默认整幅 / 已保存值原样沿用 / 重置回整幅', () => {
  it('无 manualCrop → 读数 0%；直接「保存」写回 0/0/1/1（不裁任何像素）', async () => {
    const sheet = await mountSheet(null);
    expect(sheet.readout()).toBe('L 0% · T 0% · R 0% · B 0%');
    expect(await save(sheet)).toEqual([0, 0, 1, 1]);
  });

  it('已保存的 6% 显式裁边原样沿用（历史数据不推断、不改写）', async () => {
    const saved = [0.06, 0.06, 0.94, 0.94];
    const sheet = await mountSheet(saved);
    expect(sheet.readout()).toBe('L 6% · T 6% · R 6% · B 6%');
    // 不拖动直接保存 → 写回的就是原来那份
    expect(await save(sheet)).toEqual(saved);
  });

  it('「重置」把当前编辑框复位成整幅（Kotlin 1964–1965），保存写回 0/0/1/1', async () => {
    const sheet = await mountSheet([0.06, 0.06, 0.94, 0.94]);
    expect(sheet.readout()).toBe('L 6% · T 6% · R 6% · B 6%');
    await act(async () => {
      sheet.button('重置')?.click();
    });
    expect(sheet.readout()).toBe('L 0% · T 0% · R 0% · B 0%');
    // 复位后保存：恒等矩形 —— 正是用户按「重置」的意图，覆盖旧值不是丢失数据
    expect(await save(sheet)).toEqual([0, 0, 1, 1]);
  });
});
