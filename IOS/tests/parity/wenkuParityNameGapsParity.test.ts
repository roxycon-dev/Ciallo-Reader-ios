/**
 * wenkuParityNameGapsParity.test.ts —— 把「wenku 包按 Kotlin 原名补的 18 条转发」钉成门禁。
 *
 * 背景：`parityLedger.mjs` 的 gap 清单里长期躺着这 18 条（`WenkuFlightPose` /
 * `drawWenkuCoverFlight` / `ShelfOpenTimeline` …）。实现早在 `flight.ts` / `reflow.ts` /
 * `volumeRender.ts` / `coverArt.ts`，缺的只是 Kotlin 原名，于是账目把它们记成「未移植」。
 * `src/core/wenku/parityNames.ts` 现在按原名补了真实转发，本文件负责证明两件事：
 *
 *   ① **名字对得上**：每条在 `parityNames.ts` 里都有同名导出，且 Kotlin 原文那一行
 *      *确实*在声明这个名字（行号写死在表里，漂了就红 —— 用 `androidReference()` 读快照，
 *      不写死宿主机绝对路径）；
 *   ② **不是空壳**：导出的函数 / 常量与实现逐条同一引用（`toBe`）或同一输出（`toEqual`），
 *      另外用 Kotlin KDoc 里写死的数值（`travel(.12)=0`、`travel(.58)=1`、`OPEN_MS=880` …）
 *      交叉验证一遍，避免「两边一起改错」也能全绿。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';

import { clothTilePixels } from '@core/wenku/coverArt';
import {
  coverArrivalRenderState,
  coverArrivalStart,
  coverFlightFramePlan,
  coverSilhouettePlan,
  depthAt,
  heroClock,
  lift,
  paperFlightTransform,
  paperMeshPositions,
  planeEase,
  planeOffsetX,
  planeOffsetY,
  planeSlant,
  planeViewportPoints,
  reflowProgress,
  reflowItemTransform,
  splitWorkspaceLayout,
  detailPlanePlan,
  travel,
} from '@core/wenku';
import {
  CODE_ALPHA,
  ReflowEasing,
  ShelfOpenTimeline,
  ShelfVolumeArtist,
  WENKU_MESH_COLUMNS,
  WENKU_MESH_ROWS,
  WenkuCoverArrivalFrame,
  WenkuFlightPose,
  WenkuPaperMesh,
  WenkuPlanePose,
  WenkuSplitWorkspace,
  clothTile,
  drawWenkuCoverFlight,
  wenkuBlockWhile,
  wenkuCoverSilhouette,
  wenkuDetailPlane,
  wenkuHiddenDraw,
  wenkuPaperFlight,
  wenkuReflowItemLayer,
  type WenkuFlightRect,
} from '@core/wenku/parityNames';
import {
  CLOSE_COVER_IN_MS,
  CLOSE_MS,
  GEOMETRY_END,
  OPEN_MS,
  fillScale,
  planVolumeDraw,
  poseAt,
  restPivotX,
  restPivotY,
  shelfPalette,
  volumePaintPlan,
} from '@core/wenku/volumeRender';
import { WENKU_VOLUME } from '@core/wenku/tokens';
import type { FlightRect, ShelfColorsInput, ShelfVolumeArt, ShelfVolumePose } from '@core/wenku/types';

const KT = 'app/src/main/java/com/example/ui/wenku';

function ktLines(file: 'WenkuCoverFlight.kt' | 'WenkuReflow.kt' | 'ShelfVolumeRender.kt'): string[] {
  return readFileSync(androidReference(`${KT}/${file}`), 'utf8').split(/\r?\n/);
}

interface KotlinDecl {
  /** 相对 `com/example/ui/wenku` 的 Kotlin 文件。 */
  readonly file: 'WenkuCoverFlight.kt' | 'WenkuReflow.kt' | 'ShelfVolumeRender.kt';
  readonly line: number;
  /** Kotlin 原名（= `parityNames.ts` 里的导出名）。 */
  readonly name: string;
  /** 声明行必须命中的形状：`fun` / `class` / `object` / `val`。 */
  readonly shape: RegExp;
}

/**
 * 账本 gap 的 18 条原文位置（`node scripts/parityLedger.mjs` 的 `rel/line`）。
 * 这是**人手工核过**的表：行号漂了要重排，不是从源码里现算的。
 */
const DECLS: readonly KotlinDecl[] = [
  { file: 'WenkuCoverFlight.kt', line: 99, name: 'WenkuFlightRect', shape: /^data class WenkuFlightRect\($/ },
  { file: 'WenkuCoverFlight.kt', line: 132, name: 'WenkuFlightPose', shape: /^object WenkuFlightPose \{$/ },
  { file: 'WenkuCoverFlight.kt', line: 350, name: 'WenkuPlanePose', shape: /^object WenkuPlanePose \{$/ },
  { file: 'WenkuCoverFlight.kt', line: 389, name: 'WenkuPaperMesh', shape: /^private class WenkuPaperMesh \{$/ },
  {
    file: 'WenkuCoverFlight.kt',
    line: 527,
    name: 'WenkuCoverArrivalFrame',
    shape: /^fun WenkuCoverArrivalFrame\($/,
  },
  {
    file: 'WenkuCoverFlight.kt',
    line: 648,
    name: 'drawWenkuCoverFlight',
    shape: /^private fun DrawScope\.drawWenkuCoverFlight\($/,
  },
  {
    file: 'WenkuCoverFlight.kt',
    line: 791,
    name: 'wenkuCoverSilhouette',
    shape: /^private fun wenkuCoverSilhouette\($/,
  },
  {
    file: 'WenkuCoverFlight.kt',
    line: 823,
    name: 'wenkuPaperFlight',
    shape: /^fun Modifier\.wenkuPaperFlight\(/,
  },
  {
    file: 'WenkuReflow.kt',
    line: 96,
    name: 'ReflowEasing',
    shape: /^private val ReflowEasing: Easing = CubicBezierEasing\(0\.18f, 0\.72f, 0\.18f, 1f\)$/,
  },
  {
    file: 'WenkuReflow.kt',
    line: 362,
    name: 'wenkuReflowItemLayer',
    shape: /^private fun Modifier\.wenkuReflowItemLayer\($/,
  },
  { file: 'WenkuReflow.kt', line: 494, name: 'WenkuSplitWorkspace', shape: /^fun WenkuSplitWorkspace\($/ },
  { file: 'WenkuReflow.kt', line: 608, name: 'wenkuHiddenDraw', shape: /^private fun Modifier\.wenkuHiddenDraw\(hidden: Boolean\): Modifier =$/ },
  { file: 'WenkuReflow.kt', line: 616, name: 'wenkuDetailPlane', shape: /^private fun Modifier\.wenkuDetailPlane\($/ },
  { file: 'WenkuReflow.kt', line: 654, name: 'wenkuBlockWhile', shape: /^private fun Modifier\.wenkuBlockWhile\(blocked: \(\) -> Boolean\): Modifier = composed \{$/ },
  {
    file: 'ShelfVolumeRender.kt',
    line: 102,
    name: 'ShelfOpenTimeline',
    shape: /^internal object ShelfOpenTimeline \{$/,
  },
  {
    file: 'ShelfVolumeRender.kt',
    line: 182,
    name: 'ShelfVolumeArtist',
    shape: /^internal class ShelfVolumeArtist \{$/,
  },
  { file: 'ShelfVolumeRender.kt', line: 549, name: 'CODE_ALPHA', shape: /^internal const val CODE_ALPHA = \.62f$/ },
  { file: 'ShelfVolumeRender.kt', line: 552, name: 'clothTile', shape: /^private fun clothTile\(\): Bitmap \{$/ },
];

/* ───────────────────────────── 一本书 / 一个姿态 ───────────────────────────── */

const COLORS: ShelfColorsInput = {
  isDark: false,
  milk: 0xfffffdf6,
  outline: 0xffdad5c9,
  ink: 0xff18191c,
  inkSecondary: 0xff646b62,
};

function art(overrides: Partial<ShelfVolumeArt> = {}): ShelfVolumeArt {
  return {
    id: 7,
    coverWidth: 320,
    body: 480,
    thickness: 20,
    topInset: 12,
    tint: 0xff7fd8c8,
    material: WENKU_VOLUME.materialCloth,
    cover: null,
    number: '01',
    fileCode: 'WK-00007',
    runs: [],
    truncated: false,
    palette: shelfPalette(COLORS, 2),
    unit: 2,
    ...overrides,
  };
}

const POSE: ShelfVolumePose = {
  ox: 10,
  oy: 20,
  depthX: 0.8,
  depthY: -0.08,
  skew: 0.05,
  thicknessScale: 0.5,
  detail: 0.9,
  alpha: 0.8,
  scale: 1.4,
};

/* ══════════════════════════════════════════════════════════════════════════════
   ① Kotlin 原文那一行确实在声明这个名字
   ══════════════════════════════════════════════════════════════════════════════ */

describe('① 18 条 gap 的 Kotlin 原始位置逐行核对', () => {
  it('每条都在自己声称的那一行上（表是人手工核过的，不是现算的）', () => {
    const drift: string[] = [];
    for (const decl of DECLS) {
      const lines = ktLines(decl.file);
      const actual = lines[decl.line - 1] ?? '';
      if (!decl.shape.test(actual)) drift.push(`${decl.file}:${String(decl.line)} 应为 ${String(decl.shape)}，实为 ${JSON.stringify(actual)}`);
      if (!actual.includes(decl.name)) drift.push(`${decl.file}:${String(decl.line)} 上没有 ${decl.name}`);
    }
    expect(drift).toEqual([]);
  });

  it('表里没有重复条目，且 18 条覆盖三个文件（8 / 6 / 4）', () => {
    const names = new Set(DECLS.map((d) => d.name));
    expect(names.size).toBe(DECLS.length);
    expect(DECLS.length).toBe(18);
    const perFile = new Map<string, number>();
    for (const decl of DECLS) perFile.set(decl.file, (perFile.get(decl.file) ?? 0) + 1);
    expect([...perFile.entries()].sort()).toEqual([
      ['ShelfVolumeRender.kt', 4],
      ['WenkuCoverFlight.kt', 8],
      ['WenkuReflow.kt', 6],
    ]);
  });

  it('每条名字在 iOS 侧都是**导出的**（否则账本仍记 gap）', async () => {
    const mod: Record<string, unknown> = await import('@core/wenku/parityNames');
    // `WenkuFlightRect` 是 `data class` → TS 里只能是 `export type`（运行时没有值），
    // 它的等价性在下一条用 `expectTypeOf` 断言；其余 17 条都必须有运行时导出。
    const values = DECLS.filter((decl) => decl.name !== 'WenkuFlightRect');
    const missing = values.filter((decl) => mod[decl.name] === undefined).map((decl) => decl.name);
    expect(missing).toEqual([]);
    expect(values.length).toBe(17);
  });

  it('WenkuFlightRect 是 `FlightRect` 的别名（同一份字段，不是另一套结构体）', () => {
    expectTypeOf<WenkuFlightRect>().toEqualTypeOf<FlightRect>();
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   ② 转发 ≠ 空壳：同一个引用 / 同一份输出
   ══════════════════════════════════════════════════════════════════════════════ */

describe('② WenkuFlightPose / WenkuPlanePose 是同一批函数', () => {
  it('WenkuFlightPose 的成员逐条就是 flight.ts 里那个函数（引用相等）', () => {
    expect(WenkuFlightPose.travel).toBe(travel);
    expect(WenkuFlightPose.depthAt).toBe(depthAt);
    expect(WenkuFlightPose.heroClock).toBe(heroClock);
    expect(WenkuFlightPose.lift).toBe(lift);
    expect(WenkuFlightPose.RECT_LIFT_LIMIT).toBe(32);
    expect(WenkuFlightPose.BEND_FOCAL).toBe(300);
  });

  it('Kotlin KDoc 里的数值仍然成立（travel .12→0、.58→1、lift 峰值 18 在 .18）', () => {
    expect(WenkuFlightPose.travel(0.12)).toBeCloseTo(0, 6);
    expect(WenkuFlightPose.travel(0.58)).toBeCloseTo(1, 6);
    expect(WenkuFlightPose.lift(0.18)).toBeCloseTo(18, 3);
    expect(WenkuFlightPose.smooth(0.5)).toBeCloseTo(0.5, 6);
  });

  it('WenkuPlanePose 的成员同引用；斜切窗口顶点与 flight.ts 同值', () => {
    expect(WenkuPlanePose.ease).toBe(planeEase);
    expect(WenkuPlanePose.offsetX).toBe(planeOffsetX);
    expect(WenkuPlanePose.offsetY).toBe(planeOffsetY);
    expect(WenkuPlanePose.slant).toBe(planeSlant);
    expect(WenkuPlanePose.viewportPoints).toBe(planeViewportPoints);
    expect(WenkuPlanePose.slant(400, 180)).toBeCloseTo(180, 6); // min(180, 400*.46=184)
    expect(WenkuPlanePose.offsetX(0, 1)).toBe(-24);
    expect(WenkuPlanePose.offsetY(0)).toBe(12);
  });
});

describe('③ WenkuPaperMesh：同样的网格、同样的顶点', () => {
  it('顶点数是 (ROWS + 1) * COLUMNS * 2，与 Kotlin L390 的数组规模一致', () => {
    const mesh = new WenkuPaperMesh();
    expect(mesh.positions.length).toBe((WENKU_MESH_ROWS + 1) * WENKU_MESH_COLUMNS * 2);
    expect(WENKU_MESH_COLUMNS).toBe(17);
    expect(WENKU_MESH_ROWS).toBe(32);
    expect(mesh.positions.length).toBe(33 * 17 * 2);
  });

  it('fill() 原地写入，且与 paperMeshPositions() 逐位相同', () => {
    const mesh = new WenkuPaperMesh();
    const returned = mesh.fill(0.42, 320, 480);
    const expected = paperMeshPositions(0.42, 320, 480);
    expect(returned).toBe(mesh.positions); // 同一个数组（Kotlin 的 FloatArray 就地复用）
    expect([...mesh.positions]).toEqual(expected);
  });
});

describe('④ WenkuCoverArrivalFrame：三态与起跑判定都走 flight.ts', () => {
  const base = { frameKey: 'book-7', reduceMotion: false, everReady: false } as const;

  it('没有帧 → 内容照画（不能把封面擦白）', () => {
    const out = WenkuCoverArrivalFrame({ ...base, ready: false, presented: false, started: false });
    expect(out.hasFrame).toBe(false);
    expect(out.render).toBe('content');
    expect(out.render).toBe(coverArrivalRenderState(false, false, false));
  });

  it('everReady 一旦为真就不再退回（L540 `everReady || ready`）', () => {
    const out = WenkuCoverArrivalFrame({ ...base, everReady: true, ready: false, presented: false, started: false });
    expect(out.hasFrame).toBe(true);
  });

  it('就绪但未起跑 → hold；起跑中 → animate；已呈现 → content', () => {
    expect(
      WenkuCoverArrivalFrame({ ...base, ready: true, presented: false, started: false }).render,
    ).toBe('hold');
    expect(
      WenkuCoverArrivalFrame({ ...base, ready: true, presented: false, started: true }).render,
    ).toBe('animate');
    expect(
      WenkuCoverArrivalFrame({ ...base, ready: true, presented: true, started: true }).render,
    ).toBe('content');
  });

  it('start 与 coverArrivalStart 完全一致（减少动效直接标已呈现）', () => {
    const out = WenkuCoverArrivalFrame({ ...base, ready: true, presented: false, started: false });
    expect(out.start).toEqual(
      coverArrivalStart({ hasFrame: true, presented: false, started: false, reduceMotion: false }),
    );
    const reduce = WenkuCoverArrivalFrame({
      frameKey: null,
      everReady: false,
      ready: true,
      presented: false,
      started: false,
      reduceMotion: true,
    });
    expect(reduce.start).toEqual(
      coverArrivalStart({ hasFrame: true, presented: false, started: false, reduceMotion: true }),
    );
    expect(reduce.start.presented).toBe(true);
    expect(reduce.start.animate).toBe(false);
  });
});

describe('⑤ drawWenkuCoverFlight：一帧计划与 coverFlightFramePlan 同值', () => {
  const begin = { left: 20, top: 100, right: 140, bottom: 280 };
  const end = { left: 0, top: 0, right: 390, bottom: 844 };
  const silhouetteBounds = { left: 0, top: 760, right: 390, bottom: 844 };
  const input = {
    scrimColor: 0xff202020,
    seamless: false,
    progress: 0.3,
    begin,
    end,
    returning: false,
    departing: true,
    silhouetteBounds,
    cornerRadiusPx: 12,
    density: 2,
  } as const;

  it('与 coverFlightFramePlan 逐字段相同，并带上 Kotlin 的 scrimColor', () => {
    const plan = drawWenkuCoverFlight({ ...input });
    expect(plan).not.toBeNull();
    if (plan === null) return;
    expect(plan).toEqual({
      ...coverFlightFramePlan({
        progress: 0.3,
        seamless: false,
        departing: true,
        begin,
        end,
        silhouetteBounds,
        cornerRadiusPx: 12,
        density: 2,
      }),
      scrimColor: 0xff202020,
    });
  });

  it('四个提前 return 的等价物：起止矩形退化 → null（L663-664）', () => {
    expect(
      drawWenkuCoverFlight({ ...input, begin: { left: 5, top: 5, right: 5, bottom: 5 } }),
    ).toBeNull();
    expect(drawWenkuCoverFlight({ ...input, end: { left: 0, top: 0, right: 0, bottom: 0 } })).toBeNull();
  });

  it('returning / departing 自相矛盾 → null（不静默挑一个）', () => {
    expect(drawWenkuCoverFlight({ ...input, returning: true, departing: true })).toBeNull();
  });

  it('传入 mesh 时，同一个实例被写成本帧顶点（L758 `mesh.fill(pose, …)`）', () => {
    const mesh = new WenkuPaperMesh();
    const plan = drawWenkuCoverFlight({ ...input, mesh });
    expect(plan).not.toBeNull();
    if (plan === null) return;
    expect([...mesh.positions]).toEqual([...plan.meshPositions]);
  });
});

describe('⑥ wenkuCoverSilhouette / wenkuPaperFlight', () => {
  const bounds = { left: 0, top: 780, right: 390, bottom: 844 };

  it('轮廓与 coverSilhouettePlan 同值；起飞 ≥ .12、到达 ≤ .88 都是 null', () => {
    expect(wenkuCoverSilhouette(0.05, true, bounds, 56, 12)).toEqual(
      coverSilhouettePlan(0.05, true, bounds, 56, 12),
    );
    expect(wenkuCoverSilhouette(0.12, true, bounds, 56, 12)).toBeNull();
    expect(wenkuCoverSilhouette(0.88, false, bounds, 56, 12)).toBeNull();
    expect(wenkuCoverSilhouette(0.95, false, bounds, 56, 12)).toEqual(
      coverSilhouettePlan(0.95, false, bounds, 56, 12),
    );
    // 退化 bounds 一律 null（L798）
    expect(wenkuCoverSilhouette(0.05, true, { left: 0, top: 0, right: 0, bottom: 0 }, 56, 12)).toBeNull();
  });

  it('不激活时零位移/零旋转（Kotlin `if (!active) return this`）', () => {
    expect(wenkuPaperFlight(false)).toEqual({ translationY: 0, rotationZ: 0 });
    expect(wenkuPaperFlight(false, 0.8, 3, 0.2)).toEqual({ translationY: 0, rotationZ: 0 });
  });

  it('激活时与 paperFlightTransform 同值（strength 默认 .5）', () => {
    expect(wenkuPaperFlight(true, 0.5, 2, 0.25)).toEqual(paperFlightTransform(0.25, 0.5, 2));
    expect(wenkuPaperFlight(true)).toEqual(paperFlightTransform(0, 0.5, 1));
  });
});

describe('⑦ ReflowEasing / wenkuReflowItemLayer / WenkuSplitWorkspace', () => {
  it('ReflowEasing 就是 `ReflowEasing(clamp(raw))`（reflowProgress(raw, true)）', () => {
    for (const raw of [0, 0.13, 0.5, 0.87, 1, -0.4, 1.9]) {
      expect(ReflowEasing(raw)).toBe(reflowProgress(raw, true));
    }
    expect(ReflowEasing(0)).toBe(0);
    expect(ReflowEasing(1)).toBe(1);
    // 单调 + 中段快于线性（Cubic(.18,.72,.18,1) 的特征，不是 LinearEasing）
    expect(ReflowEasing(0.5)).toBeGreaterThan(0.5);
  });

  it('wenkuReflowItemLayer 与 reflowItemTransform 同值（有旧矩形 / 无旧矩形两条分支）', () => {
    const layout = { width: 200, height: 120 };
    const withSource = {
      active: true,
      progress: 0.4,
      source: { left: 0, top: 0, right: 200, bottom: 240 },
      live: { left: 4, top: 8, right: 204, bottom: 248 },
      layout,
      order: 3,
      density: 2,
    };
    expect(wenkuReflowItemLayer(withSource)).toEqual(reflowItemTransform(withSource));
    const withoutSource = { ...withSource, source: null, live: null, order: 3 };
    expect(wenkuReflowItemLayer(withoutSource)).toEqual(reflowItemTransform(withoutSource));
    expect(wenkuReflowItemLayer(withoutSource).translationY).toBeGreaterThan(0);
  });

  it('WenkuSplitWorkspace 与 splitWorkspaceLayout 同值（宽屏 / 窄屏 / 关闭中）', () => {
    const cases = [
      { maxWidthDp: 1200, maxHeightDp: 900, expanded: true, closing: false },
      { maxWidthDp: 800, maxHeightDp: 900, expanded: true, closing: false },
      { maxWidthDp: 1200, maxHeightDp: 900, expanded: true, closing: true },
    ];
    for (const input of cases) {
      expect(WenkuSplitWorkspace(input)).toEqual(splitWorkspaceLayout(input));
    }
    expect(WenkuSplitWorkspace(cases[0]!).wide).toBe(true);
    expect(WenkuSplitWorkspace(cases[1]!).wide).toBe(false);
  });
});

describe('⑧ wenkuHiddenDraw / wenkuDetailPlane / wenkuBlockWhile', () => {
  it('wenkuHiddenDraw(true) 不绘制，可见时原样转发', () => {
    const draw = vi.fn();
    wenkuHiddenDraw(true)(draw);
    expect(draw).not.toHaveBeenCalled();
    wenkuHiddenDraw(false)(draw);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('wenkuDetailPlane 与 detailPlanePlan 同值（p>=1 全画、p<=0 不画）', () => {
    const size = { width: 390, height: 844 };
    expect(wenkuDetailPlane(0.5, size, 2)).toEqual(detailPlanePlan(0.5, size, 2));
    expect(wenkuDetailPlane(0.5, size, 2, -1)).toEqual(detailPlanePlan(0.5, size, 2, -1));
    expect(wenkuDetailPlane(1, size, 2).visible).toBe(true);
    expect(wenkuDetailPlane(0, size, 2).visible).toBe(false);
    expect(wenkuDetailPlane(0.4, size, 2).translationX).toBeLessThan(0);
  });

  it('wenkuBlockWhile 每次按下都**重新**读状态（不在组合阶段缓存）', () => {
    let blocked = false;
    const sink = wenkuBlockWhile(() => blocked);
    expect(sink.blocked()).toBe(false);
    expect(sink.consumePress()).toBe(false);
    blocked = true;
    expect(sink.blocked()).toBe(true);
    expect(sink.consumePress()).toBe(true);
    blocked = false;
    expect(sink.consumePress()).toBe(false);
  });
});

describe('⑨ ShelfOpenTimeline / ShelfVolumeArtist / CODE_ALPHA / clothTile', () => {
  it('ShelfOpenTimeline 的四个常量与 poseAt / fillScale 就是 volumeRender.ts 那一份', () => {
    expect(ShelfOpenTimeline.OPEN_MS).toBe(OPEN_MS);
    expect(ShelfOpenTimeline.CLOSE_MS).toBe(CLOSE_MS);
    expect(ShelfOpenTimeline.CLOSE_COVER_IN_MS).toBe(CLOSE_COVER_IN_MS);
    expect(ShelfOpenTimeline.GEOMETRY_END).toBe(GEOMETRY_END);
    expect(ShelfOpenTimeline.poseAt).toBe(poseAt);
    expect(ShelfOpenTimeline.fillScale).toBe(fillScale);
    // Kotlin L104-113 的字面量
    expect(ShelfOpenTimeline.OPEN_MS).toBe(880);
    expect(ShelfOpenTimeline.CLOSE_MS).toBe(720);
    expect(ShelfOpenTimeline.CLOSE_COVER_IN_MS).toBe(120);
    expect(ShelfOpenTimeline.GEOMETRY_END).toBe(0.78);
  });

  it('ShelfVolumeArtist.paintFor 按 art.id 缓存，tint 变了才重建（L244-245 / L309）', () => {
    const artist = new ShelfVolumeArtist();
    const a = art();
    const first = artist.paintFor(a);
    expect(artist.paintFor(a)).toBe(first); // 命中缓存：同一个对象
    expect(first).toEqual(volumePaintPlan(a));
    expect(artist.size).toBe(1);

    const retinted = art({ tint: 0xffabcdef });
    const second = artist.paintFor(retinted);
    expect(second).not.toBe(first);
    expect(second).toEqual(volumePaintPlan(retinted));
    expect(artist.size).toBe(1); // 同一 id 覆盖，不新增条目

    artist.clearCache();
    expect(artist.size).toBe(0);
    expect(artist.paintFor(a)).not.toBe(first);
  });

  it('ShelfVolumeArtist.draw：alpha<=.004 不画；否则 pivot 与本帧封面面中心一致', () => {
    const artist = new ShelfVolumeArtist();
    const a = art();
    expect(artist.draw(a, { ...POSE, alpha: 0.004 })).toBeNull();

    const frame = artist.draw(a, POSE);
    expect(frame).not.toBeNull();
    if (frame === null) return;
    expect(frame.pivotX).toBe(restPivotX(a, POSE));
    expect(frame.pivotY).toBe(restPivotY(a, POSE));
    expect(frame.scale).toBe(POSE.scale);
    expect(frame.paint).toBe(artist.paintFor(a));
    expect(frame.plan).toEqual(planVolumeDraw(a, POSE, null, null));
  });

  it('CODE_ALPHA = .62f，且与 tokens 里那一份同值', () => {
    expect(CODE_ALPHA).toBe(0.62);
    expect(CODE_ALPHA).toBe(WENKU_VOLUME.codeAlpha);
  });

  it('clothTile() 就是 clothTilePixels()：48×48、确定性、seed 11', () => {
    const pixels = clothTile();
    expect(pixels).toEqual(clothTilePixels());
    expect(pixels.length).toBe(48 * 48);
    expect(clothTile()).toEqual(pixels); // 同 seed 同像素，两次调用逐位相同
    expect(WENKU_VOLUME.clothTileSeed).toBe(11);
  });
});
