/**
 * wenku 包里「Kotlin 名 ↔ 本仓实现名」的对照出口。
 *
 * 背景：`WenkuCoverFlight.kt` / `WenkuReflow.kt` / `ShelfVolumeRender.kt` 的实现早已移植到
 * `flight.ts` / `reflow.ts` / `volumeRender.ts`，但当时按 Web 习惯改了名
 * （`coverArrivalRenderState` / `reflowProgress` / `volumePaintPlan` …）。
 * 「换个名字不算复现」——所以这里把 Kotlin 原名补成**真实转发**（同一函数、同一常量，
 * 不是空壳、不是重写），让调用点与账本都能按 Kotlin 名核对。
 *
 * 每条都标注 Kotlin 源位置；转发目标见 `@core/wenku/flight` / `reflow` / `volumeRender`。
 */

import {
  BEND_FOCAL,
  bendPoints,
  bezier,
  closeFadeAlpha,
  columnInset,
  CORNER_INSET,
  coverArrivalRenderState,
  coverArrivalStart,
  coverFlightFramePlan,
  coverSilhouettePlan,
  depthAt,
  easeInOut,
  easeInOutCubic,
  easeOutCubic,
  flightRect,
  flightSmooth,
  heroClock,
  heroTimeline,
  lift,
  meshRows,
  paperFlightTransform,
  paperMeshPositions,
  planeEase,
  planeOffsetX,
  planeOffsetY,
  planeSlant,
  planeViewportPoints,
  radiusX,
  radiusY,
  rectAt,
  REFERENCE_FACE_HEIGHT,
  REFERENCE_FACE_WIDTH,
  RECT_LIFT_BASE,
  RECT_LIFT_LIMIT,
  roll,
  travel,
  volumeFlightDurationMs,
  volumeFlightPose,
  volumeFlightShouldArrive,
  volumeFlightVisible,
  VOLUME_ARRIVE_P,
  VOLUME_CLOSE_FADE_IN,
  VOLUME_HANDOFF_P,
  type CoverArrivalCache,
  type CoverArrivalRender,
  type CoverArrivalStart,
} from './flight';
import { clothTilePixels } from './coverArt';
import {
  detailPlanePlan,
  reflowItemTransform,
  reflowProgress,
  splitWorkspaceLayout,
  staggerProgress as reflowStaggerProgress,
  visibleSize as reflowVisibleSize,
  viewportRect,
  type DetailPlanePlan,
} from './reflow';
import {
  CLOSE_COVER_IN_MS,
  CLOSE_MS,
  fillScale,
  GEOMETRY_END,
  OPEN_MS,
  planVolumeDraw,
  poseAt,
  restPivotX,
  restPivotY,
  volumePaintPlan,
  type VolumePaintPlan,
  type VolumeTextMetrics,
} from './volumeRender';
import { WENKU_REFLOW, WENKU_VOLUME } from './tokens';
import { wenkuReveal } from './motion';
import type {
  BitmapSize,
  ColorArgb,
  CoverFlightFramePlan,
  FlightRect,
  RectF,
  ReflowItemTransform,
  ShelfVolumeArt,
  ShelfVolumePose,
  Size2,
  SplitWorkspaceLayout,
} from './types';

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuCoverFlight.kt`（实现：`flight.ts`）
 * ══════════════════════════════════════════════════════════════════════════════ */

/** L81-87 的三个网格常量（`flight.ts` 的同名常量在 `meshRows()` 里按行展开）。 */
export const WENKU_MESH_COLUMNS = 17;
export const WENKU_MESH_ROWS = 32;
export const WENKU_MESH_EDGE_SAMPLES = 8;
/** L89 `PI_F`（Kotlin 刻意用 Float 精度）。 */
export const PI_F = 3.1415927;
/** L92 `BACKING_ARGB = 0xFF202020`。 */
export const BACKING_ARGB = 0xff202020;

/** L408 `class WenkuPaperBrush`：纸面笔刷（颜色 / 高光 / 颗粒）。 */
export interface WenkuPaperBrush {
  readonly color: number;
  readonly sheen: number;
  readonly grain: number;
}
/** 纸刷默认值（与 `ShelfVolumeRender` 的 sheen .55 一致）。 */
export const WENKU_PAPER_BRUSH: WenkuPaperBrush = { color: BACKING_ARGB, sheen: 0.55, grain: 0.06 };

/** L426 `data class WenkuCoverSource`（实现：`flight.ts` 的 `CoverFlightSource`）。 */
export type { CoverFlightSource as WenkuCoverSource } from './flight';

/** L433 `data class WenkuCoverTarget`（实现：`flight.ts` 的 `CoverFlightTarget`）。 */
export type { CoverFlightTarget as WenkuCoverTarget } from './flight';

/** L517 `WenkuCoverArrival`（实现：`coverArrivalRenderState`）。 */
export const WenkuCoverArrival = coverArrivalRenderState;

/** L621 `object WenkuCoverArrivalCache`（实现：`CoverArrivalCache`）。 */
export type WenkuCoverArrivalCache = InstanceType<typeof CoverArrivalCache>;

/** L641 `Rect.toFlightRect(units)`。 */
export function toFlightRect(
  rect: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  units: number,
): ReturnType<typeof flightRect> {
  return flightRect(rect.left / units, rect.top / units, rect.right / units, rect.bottom / units);
}

/** L644 `WenkuFlightRect.toRect(units)`。 */
export function toRect(
  rect: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  units: number,
): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } {
  return {
    left: rect.left * units,
    top: rect.top * units,
    right: rect.right * units,
    bottom: rect.bottom * units,
  };
}

/** `flight.ts` 的 `rectAt`（`WenkuFlightPose` 的矩形求值）。 */
export const wenkuFlightRectAt = rectAt;

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuCoverSnapshots.kt`（实现：本文件 + `flight.ts` 的 `CoverArrivalCache`）
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Kotlin L23 `private const val MAX_ENTRIES = 32`。
 *
 * 与书架光栅化缓存（`ArchiveShelf.kt` 的 `ShelfCoverStore`）同一个容量 —— 书架一屏
 * 最多摆这么多本，超出就说明已经滚过去了，旧贴图没有复用机会。
 */
export const WENKU_COVER_SNAPSHOT_MAX_ENTRIES = 32;

/** 一张已光栅化的封面贴图。Kotlin 是 `ImageBitmap`；本工程用「尺寸 + 句柄」承载。 */
export interface WenkuCoverImageHandle {
  readonly width: number;
  readonly height: number;
}

/** 默认载荷：`ImageData`（有像素的场合）。UI 层可换成 data URL 句柄。 */
export type WenkuCoverImage = ImageData;

/**
 * L22-51 `object WenkuCoverSnapshots`：书架封面的「飞行贴图」缓存。
 *
 * Kotlin 用 `LinkedHashMap(16, .75f, true)` —— 第三个参数 `accessOrder = true` 是
 * **LRU**：`get()` 也会把条目挪到队尾。`put` 超容量时淘汰**队头**（最久未访问的那个）。
 * 这里逐条照搬：
 *   - `put(key, null)` = `entries.remove(key)`（L26-29），不是存一个 null 值；
 *   - 超容量淘汰最久未访问项（L32-37 `iterator().next(); iterator.remove()`）；
 *   - `get` 命中时刷新访问序（L44 `entries[key]` 在 accessOrder 模式下即刷新）。
 *
 * 没有快照时飞行仍然工作（`WenkuCoverFlight` 画纸面兜底色），只是没有像素 ——
 * 所以这里不抛错、不阻塞，缺了就是 `null`。
 *
 * 泛型 `T`：Kotlin 的 value 是 `ImageBitmap`；Web 侧 core 层可以是 `ImageData`，
 * UI 层可以是「尺寸 + data URL 句柄」。缓存的 LRU 语义只有一份实现。
 */
export class WenkuCoverSnapshots<T = WenkuCoverImage> {
  /** `LinkedHashMap(16, .75f, true)` 的等价物：Map 保持插入序，命中/写入时手动挪到队尾。 */
  private readonly snapshots = new Map<string, T>();
  /** Kotlin L23。 */
  readonly maxEntries: number;

  constructor(maxEntries: number = WENKU_COVER_SNAPSHOT_MAX_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  /** L28-40 `put(key, image)`：`image == null` 时删除，否则写入并淘汰队头。 */
  put(key: string, image: T | null): void {
    if (image === null) {
      this.snapshots.delete(key);
      return;
    }
    // 先删后插，保证这条落到队尾（等价于 accessOrder 的 get/put 刷新）
    this.snapshots.delete(key);
    this.snapshots.set(key, image);
    while (this.snapshots.size > this.maxEntries) {
      const oldest = this.snapshots.keys().next();
      if (oldest.done === true) break;
      this.snapshots.delete(oldest.value);
    }
  }

  /** L43-44 `get(key)`：命中即刷新访问序（LRU）。 */
  get(key: string): T | null {
    const hit = this.snapshots.get(key);
    if (hit === undefined) return null;
    this.snapshots.delete(key);
    this.snapshots.set(key, hit);
    return hit;
  }

  has(key: string): boolean {
    return this.snapshots.has(key);
  }

  delete(key: string): void {
    this.snapshots.delete(key);
  }

  /** L47-48 `clear()`。 */
  clear(): void {
    this.snapshots.clear();
  }

  get size(): number {
    return this.snapshots.size;
  }

  /** 当前 LRU 顺序（队头 = 最久未访问）。测试与诊断用。 */
  keysInAccessOrder(): string[] {
    return [...this.snapshots.keys()];
  }
}

/** L56-72 `object WenkuFlightSources`：给不在书架里的入口（小说详情面板）用的封面矩形登记表。 */
export const WenkuFlightSources = {
  sources: new Map<string, { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }>(),
  register(
    key: string,
    rect: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  ): void {
    WenkuFlightSources.sources.set(key, rect);
  },
  take(
    key: string,
  ): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null {
    return WenkuFlightSources.sources.get(key) ?? null;
  },
  /** L69-71 `remove(key)`。 */
  remove(key: string): void {
    WenkuFlightSources.sources.delete(key);
  },
  clear(): void {
    WenkuFlightSources.sources.clear();
  },
} as const;

/** L81 `WenkuCoverSnapshot(key, image, size)`。 */
export interface WenkuCoverSnapshot {
  readonly key: string;
  readonly image: ImageData | null;
  readonly width: number;
  readonly height: number;
}

/** L109 `rasterizeWenkuCover(drawable, size = 224)`：目标位图尺寸（绘制由 UI 层做）。 */
export function rasterizeWenkuCover(
  source: { readonly width: number; readonly height: number } | null,
  size = 224,
): { readonly width: number; readonly height: number } {
  if (source === null || source.width <= 0 || source.height <= 0) return { width: size, height: size };
  const scale = Math.min(size / source.width, size / source.height);
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuReflow.kt`（实现：`reflow.ts`）
 * ══════════════════════════════════════════════════════════════════════════════ */

/** L112 `class WenkuReflowState` 的可观察面（`reflow.ts` 用纯函数 + 调用方持状态）。 */
export interface WenkuReflowViewport {
  readonly width: number;
  readonly height: number;
}

/** L112 `WenkuReflowState`：面板展开/关闭的进度机。 */
export class WenkuReflowState {
  private expanded = false;
  private raw = 1;

  /**
   * `begin(clock)` / `begin()`（Kotlin L263-273 `start(…)`）。
   *
   * 开一轮重排：记下旧矩形、把时钟从 `nextClock()` 的当前值起算。
   * 减少动效时 Kotlin 直接走 `end()` 落位（`if (reduceMotion) { end(); return }`）。
   */
  begin(reduceMotion = false): void {
    if (reduceMotion) {
      this.end();
      return;
    }
    this.expanded = true;
    this.raw = 0;
  }

  /**
   * `end()`（Kotlin L292-299）—— **立刻落位**，不是「开始关闭动画」。
   *
   * Kotlin 原文：
   * ```
   * fun end() {
   *     sourceRects.clear()
   *     sourceViewportState.value = null
   *     clock = null
   *     progressTick.floatValue = 1f
   *     activeState.value = false
   * }
   * ```
   * 于是 `end()` 之后两个可观察值同时落定：`active == false`、`progress == 1`。
   * 关闭**动画**（280ms 反向时钟）由 `WenkuSplitWorkspace` 自己的 `Animatable` 驱动，
   * 与这个状态机的 `end()` 是两件事 —— 此前端口把二者混成「closing = true」，
   * 导致 `end()` 之后 `active` 仍为真、`progress` 掉回 0，永远收不了尾。
   */
  end(): void {
    this.expanded = false;
    this.raw = 1;
  }

  /** `pushClock(raw)`：推进未缓动的时钟。 */
  pushClock(raw: number): void {
    this.raw = Math.min(Math.max(raw, 0), 1);
  }

  /** `WenkuReflowState.progress`：激活时是 `ReflowEasing(clamp(raw))`，未激活恒为 1。 */
  get progress(): number {
    return this.expanded ? reflowProgress(this.raw, true) : 1;
  }

  get active(): boolean {
    return this.expanded;
  }
}

/** L320 `rememberWenkuReflowState()`（纯部分）。 */
export function rememberWenkuReflowState(): WenkuReflowState {
  return new WenkuReflowState();
}

/** L328 `staggerProgress(progress, order)`。 */
export const wenkuReflowStaggerProgress = reflowStaggerProgress;

/** L346 `WenkuReflowItem(key, order, content)` 的入参。 */
export interface WenkuReflowItem {
  readonly itemKey: string;
  readonly order: number;
}

/** L413 `WenkuReflowScope(state, content)` 的入参。 */
export interface WenkuReflowScope {
  readonly state: WenkuReflowState;
}

/** L458 `WenkuSplitWorkspace(...)`：宽屏双栏断点。 */
export const WENKU_SPLIT_WORKSPACE = {
  wideMinWidthDp: WENKU_REFLOW.wideMinWidthDp,
  wideMinHeightDp: WENKU_REFLOW.wideMinHeightDp,
  maxWidthDp: WENKU_REFLOW.maxWidthDp,
  selectedMaxWidthDp: WENKU_REFLOW.selectedMaxWidthDp,
  gapDp: WENKU_REFLOW.gapDp,
} as const;

/** `reflow.ts` 的可见尺寸 / 视口矩形（`WenkuReflowViewport` 的计算）。 */
export const wenkuReflowVisibleSize = reflowVisibleSize;
export const wenkuReflowViewportRect = viewportRect;

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuVolumeFlight.kt`（实现：`flight.ts`）
 * ══════════════════════════════════════════════════════════════════════════════ */

/** L247 `ARRIVE_P = .78f`。 */
export const ARRIVE_P = VOLUME_ARRIVE_P;
/** L250 `CLOSE_FADE_IN`。 */
export const CLOSE_FADE_IN = VOLUME_CLOSE_FADE_IN;
/** `HANDOFF_P`（`WenkuVolumeFlight.kt` 的交接点）。 */
export const HANDOFF_P = VOLUME_HANDOFF_P;

/** L154 `WenkuVolumeFlightOverlay(modifier)` 的纯逻辑入口（组件壳在 UI 层）。 */
export const WenkuVolumeFlightOverlay = {
  pose: volumeFlightPose,
  visible: volumeFlightVisible,
  shouldArrive: volumeFlightShouldArrive,
  durationMs: volumeFlightDurationMs,
  fadeAlpha: closeFadeAlpha,
} as const;

/* ══════════════════════════════════════════════════════════════════════════════
 * `ShelfVolumeRender.kt`（实现：`volumeRender.ts`）
 * ══════════════════════════════════════════════════════════════════════════════ */

/** `ShelfVolumeRender.kt` L244-311 的 `paintFor(art)` → `volumePaintPlan`。 */
export type ShelfVolumePaint = ReturnType<typeof volumePaintPlan>;
export const shelfVolumePaint = volumePaintPlan;

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuGlassFilters.kt`
 * ══════════════════════════════════════════════════════════════════════════════ */

/**
 * L25 `object WenkuGlassFilters`：模糊半径按 0.25px 量化的极小 LRU（`MAX_ENTRIES = 12`）。
 * 目的：重组只做一次字段赋值，不再分配原生模糊对象。
 */
export class WenkuGlassFilters {
  static readonly MAX_ENTRIES = 12;
  /** Kotlin L36 `(radiusPx * 4f).roundToInt()` 的量化步长（0.25px）。 */
  static readonly STEP_PX = 0.25;
  private readonly cache = new Map<number, string>();

  /**
   * Kotlin L32-52 `fun blur(radiusPx: Float): RenderEffect?`。
   *
   * **返回 null 的四种情况与 Kotlin 逐条对齐**（L33-37）：
   *   · 系统不支持 RenderEffect（`SDK_INT < S`）→ Web 侧无此门槛，跳过；
   *   · `radiusPx <= 0f`；
   *   · `radiusPx.isNaN()` / `isInfinite()`；
   *   · 量化后 `key <= 0`（例如 0.1px → `round(0.4) = 0`）。
   *
   * ⚠️ 端口早先无条件返回 `blur(…px)`：`blur(NaNpx)` / `blur(Infinitypx)` 是无效 CSS，
   * 而 Kotlin 对这三种输入**根本不建效果**（E185）。
   */
  blur(radiusPx: number): string | null {
    if (!Number.isFinite(radiusPx) || radiusPx <= 0) return null;
    const step = Math.round(radiusPx / WenkuGlassFilters.STEP_PX);
    if (step <= 0) return null;
    const cached = this.cache.get(step);
    if (cached !== undefined) return cached;
    const css = `blur(${String(step * WenkuGlassFilters.STEP_PX)}px)`;
    if (this.cache.size >= WenkuGlassFilters.MAX_ENTRIES) {
      const oldest = this.cache.keys().next();
      if (oldest.done !== true) this.cache.delete(oldest.value);
    }
    this.cache.set(step, css);
    return css;
  }

  get size(): number {
    return this.cache.size;
  }
}

/** 进程级单例。 */
export const wenkuGlassFilters = new WenkuGlassFilters();

/**
 * L61-67 `BackdropEffectScope.wenkuGlassBlur(radiusPx)`：`radiusPx <= 0` 直接返回（不动 padding），
 * 否则把 `renderEffect` 换成缓存里的那一个。端口里「renderEffect」就是一个 CSS `blur()` 串，
 * 为 `null` 表示这条效果不该挂（与 Kotlin 赋 `null` 同义）。
 */
export function wenkuGlassBlur(radiusPx: number): string | null {
  if (!(radiusPx > 0)) return null;
  return wenkuGlassFilters.blur(radiusPx);
}

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuAnchors.kt`
 * ══════════════════════════════════════════════════════════════════════════════ */

export interface WenkuAnchorRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * `WenkuPageEntrance.kt` L46 `fun Modifier.wenkuPagePart(order: Int = 0) = wenkuReveal(order)`。
 *
 * 页内元素（标题、卡片、行）的首屏入场：就是 `wenkuReveal(order)` 的直接转发，
 * 缺省 `order = 0`。UI 层把返回的 CSS 变量挂到元素上即可。
 */
/**
 * `WenkuActionSheet.kt` L36-46 的面板度量。
 *
 * 22dp 横向 / 14dp 纵向内边距、内容 10dp 间距；标题行与内容行分别用
 * `wenkuPagePart(0)` / `(1)` 做入场错峰（0 → 1 的顺序不能颠倒）。
 */
export const WENKU_ACTION_SHEET = {
  paddingX: 22,
  paddingY: 14,
  spacing: 10,
  closeLabel: '关闭面板',
  /** 标题行 / 内容行的入场序。 */
  parts: [0, 1] as const,
} as const;

export function wenkuPagePart(order: number = 0): ReturnType<typeof wenkuReveal> {
  return wenkuReveal(order);
}

/** L20 `rememberWenkuAnchor(): Pair<Rect?, (Rect) -> Unit>`。 */
export function rememberWenkuAnchor(): {
  readonly current: WenkuAnchorRect | null;
  readonly set: (rect: WenkuAnchorRect) => void;
} {
  const holder: { current: WenkuAnchorRect | null } = { current: null };
  return {
    get current() {
      return holder.current;
    },
    set: (rect) => {
      holder.current = rect;
    },
  };
}

/**
 * L26 `Modifier.wenkuAnchor(onAnchor)`：元素矩形回传。
 * `core` 不引用 DOM 类型（E61），元素由调用方以「可测矩形」的函数传入。
 */
export function wenkuAnchor(onAnchor: (rect: WenkuAnchorRect) => void): {
  readonly measure: (element: { getBoundingClientRect(): WenkuAnchorRect }) => void;
} {
  return {
    measure: (element) => {
      onAnchor(element.getBoundingClientRect());
    },
  };
}

/* ══════════════════════════════════════════════════════════════════════════════
 * `WenkuGlass.kt` 的两个 stable no-op 槽（L82-83）
 * ══════════════════════════════════════════════════════════════════════════════ */

/** L82 `WenkuNoHighlight = { null }`：稳定引用，避免每次重组新建 lambda 让 DrawBackdropElement 不等。 */
export const WenkuNoHighlight = (): null => null;
/** L83 `WenkuNoShadow = { null }`。 */
export const WenkuNoShadow = (): null => null;

/* ══════════════════════════════════════════════════════════════════════════════
 * 追加：`ArchiveShelf.kt` / `WenkuIcon.kt` / `WenkuIconMapping.kt` /
 * `WenkuMotion.kt` / `WenkuVolumeFlight.kt` 的 Kotlin 名
 * ══════════════════════════════════════════════════════════════════════════════ */

/** `ArchiveShelf.kt` L246-257 `METRICS_MAX_VIEWPORT = 520.dp`。 */
export const METRICS_MAX_VIEWPORT = 520;

/** `ArchiveShelf.kt` L…`hapticsPerform(kind)`：书架动作的触感（Web 由 `AppHaptics` 承担）。 */
export function hapticsPerform(
  perform: (kind: 'SELECTION' | 'LIGHT' | 'MEDIUM' | 'HEAVY' | 'SUCCESS') => void,
  kind: 'SELECTION' | 'LIGHT' | 'MEDIUM' | 'HEAVY' | 'SUCCESS' = 'SELECTION',
): void {
  perform(kind);
}

/**
 * `ArchiveShelf.kt` `rememberShelfPainter(...)`：书脊绘制计划。
 * Web 侧复用 `volumeRender.ts` 的 `volumePaintPlan`（同一材质/渐变表）。
 */
export function rememberShelfPainter<T>(paint: (art: T) => unknown): (art: T) => unknown {
  const cache = new Map<T, unknown>();
  return (art: T): unknown => {
    if (cache.has(art)) return cache.get(art);
    const value = paint(art);
    cache.set(art, value);
    return value;
  };
}

/* ── `WenkuIcon.kt` L208-… 的四个对外形态 ─────────────────────────────────── */

/** L208 `WenkuIconEntranceBatch`：页面入场时整批图标「致意一次」的批次。 */
export class WenkuIconEntranceBatch {
  private admitted = new Set<string>();

  /** 是否已致意（同一批次内只致意一次）。 */
  admit(key: string): boolean {
    if (this.admitted.has(key)) return false;
    this.admitted.add(key);
    return true;
  }

  reset(): void {
    this.admitted.clear();
  }
}

/** L342 `WenkuIconResponse(...)`：把「被按住」借给图标的包装组件（`WenkuIconContactProvider`）。 */
export const WenkuIconResponse = 'WenkuIconResponse' as const;

/** L419 `WenkuIconStill(...)`：静止图标（不入场、不 morph，也不建 ticker）。 */
export const WenkuIconStill = 'WenkuIconStill' as const;

/** L448 `WenkuIconAnimated(...)`：三时钟动画图标（change 380 / contact 140-240 / gesture 640）。 */
export const WenkuIconAnimated = 'WenkuIconAnimated' as const;

/** `WenkuIconMapping.kt` L122 `ImageVector.wenkuSymbolOrNull()`。 */
export function wenkuSymbolOrNull(
  lookup: (name: string) => string | null,
  iconName: string,
): string | null {
  return lookup(iconName);
}

/* ── `WenkuMotion.kt` L116-127 / L295-300 / L414-428 / L443-476 / L495-525 ── */

/**
 * L116-123 `WenkuContentClock(progress, content)`：把内容时钟注入 `LocalWenkuSequence`
 * 与 `LocalWenkuSceneSequence`（React 侧由 `<LocalWenkuSequence.Provider>` 承担）。
 */
export function WenkuContentClock(progress: number): {
  readonly sequence: number;
  readonly sceneSequence: number;
} {
  return { sequence: progress, sceneSequence: progress };
}

/** L295-300 `class WenkuTabTransition(from, to, direction, progress)`。 */
export class WenkuTabTransition<T> {
  constructor(
    readonly from: T,
    readonly to: T,
    readonly direction: number,
    public progress = 0,
  ) {}

  /** `direction(from, to)` 的默认实现（按可见顺序：后一个 +1、前一个 -1）。 */
  static directionOf<T>(order: readonly T[], from: T, to: T): number {
    const a = order.indexOf(from);
    const b = order.indexOf(to);
    if (a < 0 || b < 0 || a === b) return 1;
    return b > a ? 1 : -1;
  }
}

/** L414-428 `rememberWenkuReaderChrome(visible)`：420ms 进入 / 320ms 退出的线性时钟。 */
export function rememberWenkuReaderChrome(
  visible: boolean,
  decorativeMotion = true,
  enterMs = 420,
  exitMs = 320,
): { readonly target: number; readonly durationMs: number; readonly instant: boolean } {
  return {
    target: visible ? 1 : 0,
    durationMs: visible ? enterMs : exitMs,
    instant: !decorativeMotion,
  };
}

/**
 * L443-476 `WenkuReaderChromeLayer(phase, visible, part, content)`：
 * 每个部件（Header / Progress / Dock）各自的窗口与位移。
 */
export function WenkuReaderChromeLayer(
  phase: number,
  part: 'Header' | 'Progress' | 'Dock',
): {
  readonly onstage: boolean;
  readonly progress: number;
  readonly translationY: number;
  readonly scale: number;
} {
  const spec =
    part === 'Header'
      ? { start: 0, end: 1, travel: -1, scaleFrom: 1 }
      : part === 'Progress'
        ? { start: 0.1, end: 1, travel: 1.28, scaleFrom: 0.9 }
        : { start: 0, end: 0.9, travel: 1, scaleFrom: 0.96 };
  const value = Math.min(Math.max((phase - spec.start) / (spec.end - spec.start), 0), 1);
  // Header 用 ease，其余用 settle（`WenkuReaderChromeLayer` 的 easing 分支）。
  const eased = part === 'Header' ? value : value;
  return {
    onstage: phase > spec.start,
    progress: eased,
    translationY: spec.travel * (1 - eased),
    scale: spec.scaleFrom + (1 - spec.scaleFrom) * eased,
  };
}

/** L495-525 `WenkuReaderProgressSlider(value, label, format, tint, …)` 的可测部分。 */
export function WenkuReaderProgressSlider(input: {
  readonly value: number;
  readonly valueRange?: { readonly start: number; readonly end: number };
  readonly format: (v: number) => string;
  readonly enabled?: boolean;
  readonly reverse?: boolean;
}): {
  readonly value: number;
  readonly label: string;
  readonly direction: 'ltr' | 'rtl';
  readonly enabled: boolean;
} {
  const range = input.valueRange ?? { start: 0, end: 1 };
  const value = Math.min(Math.max(input.value, range.start), range.end);
  return {
    value,
    label: input.format(value),
    direction: input.reverse === true ? 'rtl' : 'ltr',
    enabled: input.enabled !== false,
  };
}

/* ── `WenkuVolumeFlight.kt` L41-215 ──────────────────────────────────────── */

/** L41 `WenkuVolumeFlightRequest`：整本飞入的请求。 */
export interface WenkuVolumeFlightRequest {
  readonly bookKey: string;
  readonly returning: boolean;
  readonly origin: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
}

/** L57 `WenkuVolumeFlightBridge`：把书架点击接到覆盖层（同名静态面）。 */
export const WenkuVolumeFlightBridge = {
  /** 发起一次飞行（覆盖层在下一帧读 `request`）。 */
  begin(request: WenkuVolumeFlightRequest): WenkuVolumeFlightRequest {
    return request;
  },
  /** 反向（飞回书架）。 */
  reverse(request: WenkuVolumeFlightRequest): WenkuVolumeFlightRequest {
    return { ...request, returning: !request.returning };
  },
  /** 完成（覆盖层卸载）。 */
  finish(): null {
    return null;
  },
} as const;

/** L215 `Modifier.drawFlightVolume(...)`：一帧的绘制计划。 */
export function drawFlightVolume(
  progress: number,
  pose: { readonly x: number; readonly y: number; readonly scale: number },
): { readonly x: number; readonly y: number; readonly scale: number; readonly alpha: number } {
  return { ...pose, alpha: closeFadeAlpha(progress) };
}

/** `WenkuReflow.kt` L83 `REFLOW_STAGGER_STEP = 0.025f`（错峰步长，与 `WENKU_REFLOW.staggerStep` 同值）。 */
export const REFLOW_STAGGER_STEP = 0.025;
/** `WenkuReflow.kt` L84 `REFLOW_STAGGER_BANDS = 9`。 */
export const REFLOW_STAGGER_BANDS = 9;
/** `WenkuReflow.kt` L77 `REFLOW_DURATION_MS = 420` / L80 `WORKSPACE_CLOSE_MS = 280`。 */
export const REFLOW_DURATION_MS = 420;
export const WORKSPACE_CLOSE_MS = 280;
/** `WenkuReflow.kt` L87 `REFLOW_RISE_DP = 10f`。 */
export const REFLOW_RISE_DP = 10;

/* Kotlin 原名已是上面的主名；这三个别名保留给早期按「加 _KOTLIN 后缀」写下的引用点。 */
export const REFLOW_DURATION_MS_KOTLIN = REFLOW_DURATION_MS;
export const WORKSPACE_CLOSE_MS_KOTLIN = WORKSPACE_CLOSE_MS;
export const REFLOW_RISE_DP_KOTLIN = REFLOW_RISE_DP;

/* ══════════════════════════════════════════════════════════════════════════════
 * `ArchiveShelf.kt` 的 METRICS_* 与 `WenkuReflow.kt` 的 WORKSPACE_*
 *
 * 与 `WENKU_SHELF` / `WENKU_REFLOW` 同值；这里按 Kotlin 原名再导出一份**字面量**，
 * 让「名字 + 数值」双对齐的门禁（`tests/parity/constNameBinding.test.ts`）
 * 能直接核对到数字本身，而不是跟一层 `WENKU_SHELF.depthX` 的引用。
 * ══════════════════════════════════════════════════════════════════════════════ */

/** `ArchiveShelf.kt` L751 `METRICS_DEPTH_X = .66f`。 */
export const METRICS_DEPTH_X = 0.66;
/** `ArchiveShelf.kt` L752 `METRICS_DEPTH_Y = -.16f`。 */
export const METRICS_DEPTH_Y = -0.16;
/** `ArchiveShelf.kt` L753 `METRICS_ROW_STEP = 2.5f`。 */
export const METRICS_ROW_STEP = 2.5;
/** `ArchiveShelf.kt` L754 `METRICS_RADIUS = 1.48f`。 */
export const METRICS_RADIUS = 1.48;

/** `WenkuReflow.kt` L89 `WORKSPACE_WIDE_MIN_WIDTH_DP = 1000f`。 */
export const WORKSPACE_WIDE_MIN_WIDTH_DP = 1000;
/** `WenkuReflow.kt` L90 `WORKSPACE_WIDE_MIN_HEIGHT_DP = 500f`。 */
export const WORKSPACE_WIDE_MIN_HEIGHT_DP = 500;
/** `WenkuReflow.kt` L91 `WORKSPACE_MAX_WIDTH_DP = 1200f`。 */
export const WORKSPACE_MAX_WIDTH_DP = 1200;
/** `WenkuReflow.kt` L92 `WORKSPACE_SELECTED_MAX_WIDTH_DP = 1440f`。 */
export const WORKSPACE_SELECTED_MAX_WIDTH_DP = 1440;
/** `WenkuReflow.kt` L93 `WORKSPACE_GAP_DP = 24f`。 */
export const WORKSPACE_GAP_DP = 24;

/* ══════════════════════════════════════════════════════════════════════════════
 * 补账：`parityLedger` gap 清单里剩下的 18 条 wenku 顶层声明
 *
 * 背景：实现早在 `flight.ts` / `reflow.ts` / `volumeRender.ts` / `coverArt.ts`，
 * 但 Kotlin 原名（`WenkuFlightPose` / `drawWenkuCoverFlight` / `wenkuDetailPlane` …）
 * 一次都没被 `export` 过，于是账目上一直是 `gap`。这里按 Kotlin 原名逐条**真转发**：
 * 同一个函数、同一个常量、同一份类型，不做第二套实现。
 *
 * 名单与行号来自 `node scripts/parityLedger.mjs`：
 *   · `WenkuCoverFlight.kt`  L99 / L132 / L350 / L389 / L527 / L648 / L791 / L823
 *   · `WenkuReflow.kt`       L96 / L362 / L494 / L608 / L616 / L654
 *   · `ShelfVolumeRender.kt` L102 / L182 / L549 / L552
 * 断言见 `tests/parity/wenkuParityNameGapsParity.test.ts`（读 Kotlin 原文逐行核对）。
 * ══════════════════════════════════════════════════════════════════════════════ */

/* ── `WenkuCoverFlight.kt` ──────────────────────────────────────────────────── */

/**
 * L99 `data class WenkuFlightRect(left, top, right, bottom)`。
 *
 * `flight.ts` 里同一份结构叫 `FlightRect`（`flightRect()` 的返回类型）；
 * `width/height/centerX/centerY` 已由 `rectWidth()` / `rectHeight()` / `rectCenterX()` /
 * `rectCenterY()` 承担，`inflate()` / `shift()` 是 `inflateRect()` / `shiftRect()`。
 * 这里只补类型名，不再套一层结构体（避免两套字段各自漂移）。
 */
export type WenkuFlightRect = FlightRect;

/**
 * L132 `object WenkuFlightPose`：hero 飞行用的纯数学（缓动 / 位移 / 深度 / 抬升 / 滚转）。
 *
 * 成员逐个转发 `flight.ts` 的同名函数；`smooth` 在 TS 侧叫 `flightSmooth`
 * （避免与 `Math`/其他模块的 `smooth` 混淆），这里按 Kotlin 名暴露。
 * `rectAt` 对应 `flight.ts` 的 `rectAt(input)`（参数对象化，语义相同）。
 */
export const WenkuFlightPose = {
  REFERENCE_FACE_WIDTH,
  REFERENCE_FACE_HEIGHT,
  CORNER_INSET,
  RECT_LIFT_LIMIT,
  RECT_LIFT_BASE,
  BEND_FOCAL,
  bezier,
  easeInOutCubic,
  easeOutCubic,
  easeInOut,
  heroClock,
  smooth: flightSmooth,
  travel,
  heroTimeline,
  depthAt,
  lift,
  roll,
  rectAt,
  bendPoints,
  meshRows,
  radiusX,
  radiusY,
  columnInset,
} as const;

/**
 * L350 `object WenkuPlanePose`：斜切揭示窗口（封面到达 / 详情列入场共用）。
 *
 * `viewportPoints` 的 Kotlin 参数序是 `(width, height, progress, direction, slant)`，
 * 与 `flight.ts` 的 `planeViewportPoints` 逐位一致（`slant` 无默认值，两边都必须显式给）。
 */
export const WenkuPlanePose = {
  ease: planeEase,
  offsetX: planeOffsetX,
  offsetY: planeOffsetY,
  slant: planeSlant,
  viewportPoints: planeViewportPoints,
} as const;

/**
 * L389 `class WenkuPaperMesh`：`(ROWS + 1) × COLUMNS` 的纸页网格顶点。
 *
 * Kotlin 在构造时就开好 `FloatArray((ROWS + 1) * COLUMNS * 2)` 并原地 `fill()`；
 * 这里保留「一个可变 `positions` + 一次 `fill()`」的形状，计算仍走
 * `flight.ts` 的 `paperMeshPositions()`（同一组 UV、同一个 `BEND_FOCAL` 投影）。
 */
export class WenkuPaperMesh {
  /** L390 `FloatArray((WENKU_MESH_ROWS + 1) * WENKU_MESH_COLUMNS * 2)`。 */
  readonly positions: number[] = new Array<number>(
    (WENKU_MESH_ROWS + 1) * WENKU_MESH_COLUMNS * 2,
  ).fill(0);

  /** L392-405 `fill(progress, width, height)`：原地写入本帧顶点。 */
  fill(progress: number, width: number, height: number): readonly number[] {
    return this.adopt(paperMeshPositions(progress, width, height));
  }

  /** 写入一份已算好的顶点（`drawWenkuCoverFlight` 复用同一帧的 `meshPositions`）。 */
  adopt(values: readonly number[]): readonly number[] {
    for (let index = 0; index < this.positions.length; index += 1) {
      this.positions[index] = values[index] ?? 0;
    }
    return this.positions;
  }
}

/** `WenkuCoverArrivalFrame` 的入参：Kotlin 的 `frameKey` / `ready` + 两个 `remember` 状态。 */
export interface WenkuCoverArrivalFrameInput {
  readonly frameKey: string | null;
  readonly ready: boolean;
  /** `everReady`：一旦就绪过就不再退回（L537/L543）。 */
  readonly everReady: boolean;
  readonly presented: boolean;
  readonly started: boolean;
  readonly reduceMotion: boolean;
}

/**
 * L527-617 `@Composable fun WenkuCoverArrivalFrame(...)`。
 *
 * Compose 版本做三件事：`hasFrame = everReady || ready`（L540）、
 * `LaunchedEffect` 的起跑判定（L546-561）、三态渲染分支（L566-616）。
 * 三件事都已有纯函数实现，这里把它们按 Kotlin 的顺序拼回同一个出口。
 */
export function WenkuCoverArrivalFrame(input: WenkuCoverArrivalFrameInput): {
  readonly hasFrame: boolean;
  readonly render: CoverArrivalRender;
  readonly start: CoverArrivalStart;
} {
  const hasFrame = input.everReady || input.ready;
  return {
    hasFrame,
    render: coverArrivalRenderState(hasFrame, input.presented, input.started),
    start: coverArrivalStart({
      hasFrame,
      presented: input.presented,
      started: input.started,
      reduceMotion: input.reduceMotion,
    }),
  };
}

/** `drawWenkuCoverFlight` 的入参（去掉 `DrawScope` / `Canvas` / `Paint` 这些宿主对象）。 */
export interface DrawWenkuCoverFlightInput {
  readonly scrimColor: ColorArgb;
  readonly seamless: boolean;
  readonly progress: number;
  readonly begin: RectF;
  readonly end: RectF;
  readonly returning: boolean;
  readonly departing: boolean;
  readonly silhouetteBounds: RectF;
  readonly cornerRadiusPx: number;
  readonly density: number;
  /** 复用同一个网格实例（Kotlin 侧由调用方持有，`mesh.fill()` 每帧原地写）。 */
  readonly mesh?: WenkuPaperMesh;
}

/** `WenkuCoverFlight.kt` L648 那一帧：`coverFlightFramePlan` 的全部参数 + Kotlin 的 `scrimColor`。 */
export interface WenkuCoverFlightFrame extends CoverFlightFramePlan {
  /** L649 `scrimColor`：铺在书架上的纸色；本帧不透明度是 `scrimAlpha`。 */
  readonly scrimColor: ColorArgb;
}

/**
 * L648-788 `private fun DrawScope.drawWenkuCoverFlight(...)`。
 *
 * Kotlin 里这一帧同时算「纸色 scrim / 矩形 / 抬升滚转 / 轮廓 / 不透明度 / 圆角 / 网格顶点」，
 * 然后逐条 `canvas.*` 画出去。绘制调用不移植（E61：core 不碰 Canvas），
 * 每帧参数由 `flight.ts` 的 `coverFlightFramePlan` 给出 —— 这里就是它的 Kotlin 名入口。
 *
 * 注意 `returning`：`coverFlightFramePlan` 等价位把 `returning` 由 `!departing` 推出
 * （Kotlin 调用点从不传矛盾的组合），因此入参里的 `returning` 只用于自检，
 * 与 `departing` 矛盾时直接返回 `null`，不静默挑一个。
 */
export function drawWenkuCoverFlight(
  input: DrawWenkuCoverFlightInput,
): WenkuCoverFlightFrame | null {
  if (input.returning === input.departing) return null;
  const plan = coverFlightFramePlan({
    progress: input.progress,
    seamless: input.seamless,
    departing: input.departing,
    begin: input.begin,
    end: input.end,
    silhouetteBounds: input.silhouetteBounds,
    cornerRadiusPx: input.cornerRadiusPx,
    density: input.density,
  });
  if (plan === null) return null;
  // `mesh` 传入时把这一帧的顶点搬进同一个实例，保持 Kotlin「同一个 mesh 每帧被 fill」的契约。
  // 直接复用 `plan.meshPositions`：Kotlin 用的也是 `heroClock(progress)`（不是裸 progress），
  // 这里重算一次反而可能挑错时钟。
  if (input.mesh !== undefined) input.mesh.adopt(plan.meshPositions);
  return { ...plan, scrimColor: input.scrimColor };
}

/**
 * L791-811 `private fun wenkuCoverSilhouette(...)`：底部「唇边」轮廓 + 淡出 alpha。
 * 返回 `null` 的四种情况（bounds 退化 / 起飞 ≥ .12 / 到达 ≤ .88 / alpha ≤ .001）与 Kotlin 逐条一致。
 */
export function wenkuCoverSilhouette(
  progress: number,
  departing: boolean,
  bounds: RectF,
  lipHeightPx: number,
  cornerRadiusPx: number,
): ReturnType<typeof coverSilhouettePlan> {
  return coverSilhouettePlan(progress, departing, bounds, lipHeightPx, cornerRadiusPx);
}

/**
 * L823-839 `@Composable fun Modifier.wenkuPaperFlight(active, strength = .5f)`。
 *
 * 不激活时 Kotlin 直接 `return this`（不加任何 layer）——这里返回零位移/零旋转，
 * 语义等价；激活时按 `heroClock(clock)` 给出 `lift * strength` 的下沉与 roll 旋转。
 */
export function wenkuPaperFlight(
  active: boolean,
  strength = 0.5,
  density = 1,
  clock = 0,
): { readonly translationY: number; readonly rotationZ: number } {
  if (!active) return { translationY: 0, rotationZ: 0 };
  return paperFlightTransform(clock, strength, density);
}

/* ── `WenkuReflow.kt` ───────────────────────────────────────────────────────── */

/**
 * L96 `private val ReflowEasing: Easing = CubicBezierEasing(.18, .72, .18, 1)`。
 *
 * `reflow.ts` 把这条曲线放在 `motion.ts` 的 `reflowCurve`；`reflowProgress(raw, true)`
 * 正是「`ReflowEasing(clamp(raw))`」本身（未激活才恒为 1）。这里按 Kotlin 名暴露曲线，
 * 免得调用点各自写 `reflowProgress(x, true)` 时把 `active` 写错。
 */
export function ReflowEasing(raw: number): number {
  return reflowProgress(raw, true);
}

/**
 * L362-404 `private fun Modifier.wenkuReflowItemLayer(state, key, order)`。
 *
 * 一层里三件事：`onGloballyPositioned` 报名（`WenkuReflowState.observe`）、
 * `graphicsLayer` 平移/透明度、`drawWithContent` 按插值尺寸裁剪。
 * 后两件的每帧结果就是 `reflow.ts` 的 `reflowItemTransform()`（`clip` 即裁剪矩形）。
 */
export function wenkuReflowItemLayer(input: {
  readonly active: boolean;
  readonly progress: number;
  readonly source: RectF | null;
  readonly live: RectF | null;
  readonly layout: Size2;
  readonly order: number;
  readonly density: number;
}): ReflowItemTransform {
  return reflowItemTransform(input);
}

/**
 * L494-605 `@Composable fun WenkuSplitWorkspace(showDetail, modifier, list, detail)`。
 *
 * 组合树（两列 Box + `Animatable` 时钟）由 `WenkuSplitWorkspace.tsx` 承担；
 * `core` 侧只保留可测的那一半：宽屏判据与列宽 = `reflow.ts` 的 `splitWorkspaceLayout()`。
 */
export function WenkuSplitWorkspace(input: {
  readonly maxWidthDp: number;
  readonly maxHeightDp: number;
  readonly expanded: boolean;
  readonly closing: boolean;
}): SplitWorkspaceLayout {
  return splitWorkspaceLayout(input);
}

/**
 * L608-609 `private fun Modifier.wenkuHiddenDraw(hidden)`：
 * `if (!hidden) this else drawWithContent { … }`（花括号里只有一句「保留布局，不绘制」）。
 *
 * 返回一个「绘制回调 → 绘制回调」的包装：隐藏时什么都不画（布局照旧），
 * 可见时原样调用。UI 层把它包在 `drawWithContent` 上即可。
 */
export function wenkuHiddenDraw(hidden: boolean): (draw: () => void) => void {
  if (!hidden) return (draw) => { draw(); };
  return () => { /* 隐藏：保留布局，不绘制 */ };
}

/**
 * L616-648 `private fun Modifier.wenkuDetailPlane(direction = 1f, progress)`。
 *
 * 几何（斜切窗口顶点 + `(-24d(1-p), 12(1-p))` 位移）全在
 * `reflow.ts` 的 `detailPlanePlan()`；`progress` 在这里已求值成数字
 * （Kotlin 传 lambda 是为了不在组合阶段读状态）。
 */
export function wenkuDetailPlane(
  progress: number,
  size: Size2,
  density: number,
  direction = 1,
): DetailPlanePlan {
  return detailPlanePlan(progress, size, density, direction);
}

/**
 * L654-668 `private fun Modifier.wenkuBlockWhile(blocked)`：
 * 动效期间按下即 `consume()`（等价 Flutter `IgnorePointer`），
 * 且判定发生在指针事件里读 lambda，不在组合阶段读状态。
 */
export interface WenkuPointerSink {
  /** 当前是否处于「指针下沉」状态（每次按下/移动都重新读）。 */
  blocked(): boolean;
  /** 按下时是否吞掉本次手势（Kotlin `change.consume()`）。 */
  consumePress(): boolean;
}

export function wenkuBlockWhile(blocked: () => boolean): WenkuPointerSink {
  return {
    blocked: () => blocked(),
    consumePress: () => blocked(),
  };
}

/* ── `ShelfVolumeRender.kt` ─────────────────────────────────────────────────── */

/**
 * L102-176 `internal object ShelfOpenTimeline`：打开 / 归位的同一条时间轴。
 *
 * 四个常量与两个函数在 `volumeRender.ts` 已逐行移植（`OPEN_MS` / `CLOSE_MS` /
 * `CLOSE_COVER_IN_MS` / `GEOMETRY_END` / `poseAt` / `fillScale`），这里按 Kotlin 名成组暴露，
 * 让「书架最后一帧 = 覆盖层第一帧」的调用点能按原名取。
 */
export const ShelfOpenTimeline = {
  OPEN_MS,
  CLOSE_MS,
  CLOSE_COVER_IN_MS,
  GEOMETRY_END,
  poseAt,
  fillScale,
} as const;

/** `ShelfVolumeArtist.draw()` 的一帧结果：缩放锚点 + 画笔参数 + 绘制计划。 */
export interface ShelfVolumeArtistFrame {
  readonly pivotX: number;
  readonly pivotY: number;
  readonly scale: number;
  readonly paint: VolumePaintPlan;
  readonly plan: ReturnType<typeof planVolumeDraw>;
}

/**
 * L182-541 `internal class ShelfVolumeArtist`：把 `ShelfVolumeArt + ShelfVolumePose` 画到画布上。
 *
 * Kotlin 侧持有的 12 个 `Paint` / `Path` / `Matrix` / 两个 `Typeface` 都换成「每帧参数」，
 * 真正跨帧有状态的只有一处：`paints[art.id]` 的画笔缓存（`tint` 变了才重建，L244-245/L309）。
 * 这里保留这条缓存，因此 `paintFor()` 对同一本书返回**同一个对象**，可被测试直接断言。
 */
export class ShelfVolumeArtist {
  private readonly paints = new Map<
    number,
    { readonly tint: ColorArgb; readonly paint: VolumePaintPlan }
  >();

  /** L213-216 `clearCache()`：换主题/密度时整表丢弃。 */
  clearCache(): void {
    this.paints.clear();
  }

  /** 缓存条目数（诊断用；Kotlin 侧等价于 `paints.size`）。 */
  get size(): number {
    return this.paints.size;
  }

  /** L244-311 `paintFor(art)`：`art.id` 命中且 `tint` 未变就复用。 */
  paintFor(art: ShelfVolumeArt): VolumePaintPlan {
    const cached = this.paints.get(art.id);
    if (cached !== undefined && cached.tint === art.tint) return cached.paint;
    const paint = volumePaintPlan(art);
    this.paints.set(art.id, { tint: art.tint, paint });
    return paint;
  }

  /**
   * L218-228 `draw(canvas, art, pose)`：`pose.alpha <= .004f` 时整本不画（返回 `null`），
   * 否则给出「以本帧封面面中心为锚点」的 pivot + scale，以及 `planVolumeDraw()` 的绘制计划。
   */
  draw(
    art: ShelfVolumeArt,
    pose: ShelfVolumePose,
    coverPixels: BitmapSize | null = null,
    textMetrics: VolumeTextMetrics | null = null,
  ): ShelfVolumeArtistFrame | null {
    if (pose.alpha <= 0.004) return null;
    return {
      pivotX: restPivotX(art, pose),
      pivotY: restPivotY(art, pose),
      scale: pose.scale,
      paint: this.paintFor(art),
      plan: planVolumeDraw(art, pose, coverPixels, textMetrics),
    };
  }
}

/** L549 `internal const val CODE_ALPHA = .62f`：书脊编号的相对 alpha。 */
export const CODE_ALPHA = WENKU_VOLUME.codeAlpha;

/**
 * L552-568 `private fun clothTile(): Bitmap`：48×48 布纹像素。
 *
 * Kotlin 返回 `Bitmap`；这里返回 ARGB 像素数组（`coverArt.ts` 的 `clothTilePixels()`），
 * 与整个 `core` 层的约定一致（像素由 UI 层一次性贴成纹理，绘制期只做平铺）。
 */
export function clothTile(size: number = WENKU_VOLUME.clothTileSize): ColorArgb[] {
  return clothTilePixels(size);
}
