/**
 * Wenku 3D 书架 —— `ui/wenku/ArchiveShelf.kt`（1376 行）的 React + CSS 3D 版。
 *
 * Kotlin → TS 映射
 * ─────────────────
 * 组合层（本文件负责）
 *   L175-183   `fun ArchiveShelf(books, onBookClick, modifier, initialIndex, showChrome, scopeKey)`
 *              → `ArchiveShelfProps`（多出的 `favorites` / `onOpen` / `onLongPress` /
 *                `onIndexChange` / `reduceMotion` / `menuEntries` 是 iOS 调用点需要的扩展）
 *   L185       `books.take(60)`                              → `MAX_SHELF_BOOKS`
 *   L202-209   starting index（initial > memory > lastReadTime）→ `ArchiveShelfMemory` + `startingIndex`
 *   L210-243   `logicalFocus` Animatable / `activeIndex` / 按 scope 记忆 → `focus` state + ref
 *   L214-228   入场 reveal（520ms Linear，载入波纹上浮）        → `reveal` state + 520ms 时钟
 *   L245-252   `ShelfMetrics.of(viewport, density)`            → `ShelfMetrics.of(widthDp, 1)`
 *   L258       `shelfWarmWindow`                              → core（本层不做位图预算，见"未移植"）
 *   L303-308   `center` / `sceneOrigin`                       → `shelfCentreX(metrics)`
 *   L352-373   `centre(target)`                               → `useCallback centre`
 *   L375-408   `slotAt` / `tap`                               → core `hitTestSlot` / `resolveTap`
 *   L410-449   绘制盒 + `drawWithCache`                        → `.wenku-shelf__stage` + `layoutVisibleSlots`
 *   L451-474   语义节点（role/selected/contentDescription）     → `role="option"` + `aria-selected`
 *   L479-578   `pointerInput` 手势（横拖/惯性/取消/点击）       → `onPointerDown/Move/Up` + core 手势
 *   L581-594   `showChrome` 书讯                               → `.wenku-caption`
 *   L599-691   `ArchiveShelfCaption`                          → `ShelfCaption`
 *   L693-714   `ShelfStepButton`（36dp 圆形图标按钮）           → `.wenku-caption__step`
 *   L1097-1102 `fallbackTint`                                 → core `fallbackTint`
 *   L1105-1117 `ArchiveShelfMemory`                           → 模块级 `ArchiveShelfMemory`
 *   L1120-1138 `shelfSlotOf` / `slotOriginX` / `slotOriginY`    → core
 *   L1188-1211 `artFor`                                       → core `buildVolumeArt`
 *   L1213-1238 `buildFloor`                                   → core `floorPlan`（本层用 CSS 地面墨影代替）
 *   L1240-1337 `ShelfScenePainter.draw`                       → `layoutVisibleSlots` + `.wenku-slot/__book`
 *   L1347-1376 `shelfSemanticBox`                             → core `semanticBoxRect`（菜单锚点）
 *
 * 未移植（逐条原因）
 *   - L310-350 / `WenkuVolumeFlightBridge` 的**覆盖层绘制**由 `WenkuVolumeFlightOverlay`
 *     承担（SVG，见 E227）；本文件只负责起飞：`launchVolume` 把绘制素材、
 *     root 坐标系静止位置与一张**有界封面快照**交给 bridge。
 *     贴图为什么不能直接给 `blob:` / `file:`：Kotlin 交出去的 `cover` 是已解码的
 *     `ImageBitmap`，而 Web 侧 `<img src>` 可能是 decoder 产出的 blob URL，
 *     阅读器一挂载 / 书架一卸载就会被 revoke。故起飞时**同步**抓成
 *     `data:image/png`（`shelfCoverImage.ts`），自包含且回程可复用；
 *     canvas 被污染时才退到已解码的持久 http(s)/data URL。
 *     没有 `coverUrl` 的 TXT 书在书架上没有 `<img>`（Kotlin 用的是 `ShelfCoverArt`
 *     印刷封面），所以抓不到真实图时改用**同一份** `generatedCoverPlan` 同步生成
 *     有界自包含 SVG data URL（`generatedCoverImage`）。两者都拿不到才回落「直接打开」。
 *   - L429-448 `drawWithCache` 在**绘制阶段**读飞行进度：React 侧每帧本来就要重算槽位，
 *     故在渲染期直接读 `layoutVisibleSlots`，语义一致。
 *   - L1030-1056 `ShelfCoverStore`（LRU 位图缓存）+ `dominantEdgeColor` 取样：Web 端封面是
 *     `<img>`/CSS 渐变，不需要位图缓存；书脊包裹色退化为 `fallbackTint`（纸色系，L1097-1102）。
 *     真实封面的主色取样走 `coverArt.ts` 的 `dominantEdgeColorPlan`，需要 Canvas 读像素。
 *     `ShelfVolumeArt.cover` 的**数值身份**由 `shelfCoverTextureId(book.id)` 提供，
 *     只用于让 `volumeFlightBegin` 的 `cover != null` 判定成立，不参与几何计算。
 *   - L264-301 的「每轮最多 6 本」光栅化预算：本层不生成位图，没有预算问题
 *     （`COVER_RASTER_BUDGET` 仍导出，供调用方/测试对齐）。
 *   - L484-578 的 `VelocityTracker`（Android 1kHz 加权估计）：Web 端用最近 100ms 的
 *     pointermove 采样做线性估计，再喂同一个 `planShelfInertia`（core 已含符号取反）。
 *   - L176-597 的 `remember` / `LaunchedEffect` 编排由 React hooks 重写；`openingLocked`
 *     （L200）与 `awaitIdle` 解锁见 `openAt`。
 *   - L184 的空集合 `return`：iOS 侧调用点需要提示，故渲染 `.wenku-shelf__empty` 空态。
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react';

import {
  ShelfMetrics,
  WENKU_MOTION,
  WENKU_SHELF,
  activeBookIndex,
  buildVolumeArt,
  centreStep,
  clamp,
  classifyDrag,
  coverBitmapSize,
  fallbackTint,
  generatedCoverPlan,
  hitTestSlot,
  layoutVisibleSlots,
  planShelfInertia,
  resolveTap,
  semanticBoxRect,
  shelfCentreCurve,
  shelfCentreX,
  shelfPalette,
  shelfRowHeightPx,
  shelfSlotOf,
  shelfVolumeOf,
  startingIndex,
  volumePaintPlan,
  wenkuColors,
  wrapFocus,
} from '@core/wenku';
import type {
  GeneratedCoverPlan,
  MeasureTextWidth,
  ShelfPalette,
  ShelfVolumeArt,
  TextLayoutMetrics,
  TextMeasure,
} from '@core/wenku';
import { tr } from '@core/i18n';
import { usePrivateImageSrc } from '@ui/hooks/usePrivateImageSrc';

import { useWenkuReducedMotion } from './WenkuGlass';
import { WenkuIcon } from './WenkuIcon';
import type { WenkuSymbol } from './WenkuIcon';
import { VOLUME_HANDOFF_P, wenkuVolumeFlightBridge } from './WenkuVolumeFlightBridge';
import type { VolumeFlightBeginArgs } from './WenkuVolumeFlightBridge';
import {
  captureShelfCoverImage,
  generatedCoverImage,
  shelfCoverTextureId,
} from './shelfCoverImage';
import type { ShelfCoverImage } from './shelfCoverImage';
import { WenkuActionBar, WenkuMenuHost, WenkuShelfMoreMenu } from './WenkuMenuHost';
import type { WenkuMenuEntry } from './WenkuMenuHost';
import '../../../styles/wenku.css';

/** `books.take(60)`（ArchiveShelf.kt L185）。 */
export const MAX_SHELF_BOOKS = 60;
/** `COVER_RASTER_BUDGET`（L1086）—— Web 端不生成位图，导出供调用方/测试对齐。 */
export const COVER_RASTER_BUDGET = WENKU_SHELF.coverRasterBudget;
/** 入场 `tween(520, LinearEasing)`（L225-227）。 */
export const SHELF_REVEAL_MS = WENKU_SHELF.revealMs;
/** `SHELF_CENTRE_CURVE`（L756）+ `WenkuMotion.ENTER_MS`（L367）。 */
export const SHELF_CENTRE_MS = WENKU_MOTION.enterMs;
/** 长按判定（Android `combinedClickable` 默认 500ms）。 */
export const SHELF_LONG_PRESS_MS = 500;
/**
 * 无布局宿主的确定性视口宽度（dp）。
 *
 * Kotlin 用 `BoxWithConstraints` 拿真实宽度；jsdom / SSR / 首帧之前
 * `getBoundingClientRect()` 全是 0，`ShelfMetrics` 会退化成全 0 的几何。
 * 这里取 411（`wenkuShelfCore.test.ts` 的手算基准屏宽），保证任何宿主都有一份可算的几何。
 */
export const DEFAULT_VIEWPORT_DP = 411;

/** `Book` 里 3D 书架读到的字段（最少 `{id,title,author}`）。 */
export interface ArchiveShelfBook {
  readonly id: number;
  readonly title: string;
  readonly author: string;
  /** 真实封面：http(s) / data: / blob: / 本地绝对路径，直接喂 `<img src>`。 */
  readonly coverUrl?: string;
  readonly isComic?: boolean;
  readonly totalChapters?: number;
  readonly currentChapterIndex?: number;
  readonly lastReadTime?: number;
}

export interface ArchiveShelfProps {
  readonly books: readonly ArchiveShelfBook[];
  /** `initialIndex`：调用方指定起手书（L180）。 */
  readonly initialIndex?: number | null;
  /** `scopeKey`：书架 / 我喜欢的各记各的停位（L182 / L1105-1117）。 */
  readonly scopeKey?: string;
  /** `favorites` 板块：封面编号 `FAV-` 前缀 + 动作表换成收藏那套（L1012-1013）。 */
  readonly favorites?: boolean;
  /** iOS 签名的打开回调：`onOpen(book, index)`。 */
  readonly onOpen?: (book: ArchiveShelfBook, index: number) => void;
  /** Android 签名的打开回调（`onBookClick(book)`），与 `onOpen` 同时可用。 */
  readonly onBookClick?: (book: ArchiveShelfBook) => void | Promise<void>;
  /** 长按（≥ 500ms 且未横向拖动）。 */
  readonly onLongPress?: (book: ArchiveShelfBook, index: number) => void;
  /** 当前居中书变化（含拖动期间的每一次落位）。 */
  readonly onIndexChange?: (index: number) => void;
  /** 减少动效：等价 `a11y.reduceMotion`，跳过入场/惯性/居中动画。 */
  readonly reduceMotion?: boolean;
  /** `showChrome = true`：渲染底部书讯与上一本/下一本（L181）。 */
  readonly showChrome?: boolean;
  /** 长按动作表；不传则用 `defaultShelfMenuEntries(book, favorites)`。 */
  readonly menuEntries?: (book: ArchiveShelfBook, index: number) => readonly WenkuMenuEntry[];
  /** 业务回调：动作项被点后原样交回调用方（`key` 来自动作表）。 */
  readonly onMenuAction?: (key: string, book: ArchiveShelfBook, index: number) => void;
  /** 空态文案（Kotlin L184 直接 `return`；iOS 调用点需要提示）。 */
  readonly emptyLabel?: ReactNode;
  readonly className?: string;
  readonly testId?: string;
  /**
   * 覆盖书架视口宽度（px）。默认由 `ResizeObserver` 实测；无布局宿主
   * （jsdom / SSR）或需要固定几何时传它，core 的 `ShelfMetrics` 拿到的就是它。
   */
  readonly stageWidthVar?: number;
}

/* ══════════════════════════════════════════════════════════════════════════
 * `ArchiveShelfMemory`（ArchiveShelf.kt L1105-1117）：进程级、按作用域分开。
 * ══════════════════════════════════════════════════════════════════════════ */

const shelfMemory = new Map<string, number>();

export const ArchiveShelfMemory = {
  remember(scope: string, bookId: number): void {
    shelfMemory.set(scope, bookId);
  },
  indexFor(scope: string, books: readonly ArchiveShelfBook[]): number | null {
    const id = shelfMemory.get(scope);
    if (id === undefined) return null;
    const index = books.findIndex((book) => book.id === id);
    return index >= 0 ? index : null;
  },
  forget(scope: string): void {
    shelfMemory.delete(scope);
  },
};

/* ══════════════════════════════════════════════════════════════════════════
 * 主题 / 文本度量 / 生成封面
 * ══════════════════════════════════════════════════════════════════════════ */

function readDocumentDark(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

/** 主题跟着 `<html data-theme>`（theme.css L142-160 的夜间 token）。 */
function useDocumentDark(): boolean {
  const [dark, setDark] = useState<boolean>(readDocumentDark);
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return undefined;
    const observer = new MutationObserver(() => setDark(readDocumentDark()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

let measureCanvas: CanvasRenderingContext2D | null | undefined;

function canvasContext(): CanvasRenderingContext2D | null {
  if (measureCanvas !== undefined) return measureCanvas;
  measureCanvas = null;
  try {
    if (typeof document === 'undefined') return measureCanvas;
    // 没有 Canvas 2D 实现（jsdom / 极简宿主）时直接走字符串估算，别去踩 getContext 的 not-implemented 日志。
    if (typeof CanvasRenderingContext2D === 'undefined') return measureCanvas;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (context !== null && typeof context.measureText === 'function') measureCanvas = context;
  } catch {
    measureCanvas = null;
  }
  return measureCanvas;
}

/** `WENKU_COVER_ART.titleLineSpacing = 1.12`（tokens.ts L365）。 */
const COVER_LINE_SPACING = 1.12;

/** 无 Canvas 时的确定性退避：CJK 1em、ASCII .55em。 */
function estimateAdvance(text: string, sizePx: number, letterSpacing: number): number {
  const context = canvasContext();
  if (context !== null) {
    context.font = `600 ${sizePx}px 'Noto Serif SC', 'Songti SC', Georgia, serif`;
    const width = context.measureText(text).width;
    if (Number.isFinite(width) && width > 0) return width + text.length * letterSpacing * sizePx;
  }
  let units = 0;
  for (const glyph of text) {
    units += glyph.charCodeAt(0) > 0x2e80 ? 1 : 0.55;
  }
  return units * sizePx + text.length * letterSpacing * sizePx;
}

const measureTextWidth: MeasureTextWidth = (text, sizePx, letterSpacing) =>
  estimateAdvance(text, sizePx, letterSpacing);

/** `StaticLayout` 的替代：`generatedCoverPlan` 只用高度/行数做「最多 4 行」判定。 */
const measureTextRun: TextMeasure = (
  text: string,
  textSizePx: number,
  widthPx: number,
  maxLines: number,
): TextLayoutMetrics => {
  const width = Math.max(widthPx, 1);
  const lines = Math.max(1, Math.ceil(estimateAdvance(text, textSizePx, 0) / width));
  return {
    height: lines * textSizePx * COVER_LINE_SPACING,
    lineCount: Math.min(lines, maxLines),
  };
};

interface CoverPlanBundle {
  readonly plan: GeneratedCoverPlan;
  readonly width: number;
  readonly height: number;
}

function coverPlanFor(
  book: ArchiveShelfBook,
  width: number,
  height: number,
  dark: boolean,
): CoverPlanBundle {
  const plan = generatedCoverPlan(
    {
      title: book.title,
      author: book.author,
      tag: book.isComic === true ? 'COMIC' : 'TXT',
      dark,
      widthPx: width,
      heightPx: height,
    },
    measureTextRun,
    measureTextWidth,
  );
  return { plan, width: plan.width, height: plan.height };
}

function argbCss(color: number): string {
  const a = ((color >>> 24) & 0xff) / 255;
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

interface GradientLike {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly stops: readonly { readonly color: number; readonly position: number }[];
}

function gradientCss(gradient: GradientLike): string {
  const angle =
    (Math.atan2(gradient.y1 - gradient.y0, gradient.x1 - gradient.x0) * 180) / Math.PI + 90;
  const stops = gradient.stops
    .map((stop) => `${argbCss(stop.color)} ${(stop.position * 100).toFixed(2)}%`)
    .join(', ');
  return `linear-gradient(${Number(angle.toFixed(2))}deg, ${stops})`;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 手势小工具
 * ══════════════════════════════════════════════════════════════════════════ */

/** Compose `viewConfiguration.touchSlop` 的 Web 等价（8px）。 */
const TOUCH_SLOP_PX = 8;

/** `HapticFeedbackType.TextHandleMove`（L539/L551）。 */
function hapticTick(): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(12);
  } catch {
    // 宿主禁用振动时静默（等价 Android `LocalHapticsEnabled = false`）。
  }
}

interface VelocitySample {
  readonly x: number;
  readonly t: number;
}

/**
 * 用 rAF 自带的时间戳推进一条 0..1 的线性时钟。
 *
 * 用时间戳而不是 `performance.now()`：真机上两者等价，但 WebView 之外
 * （jsdom / 被 fake-timer 接管的宿主）只有 rAF 的时间戳跟着动画时钟走。
 */
function runTween(
  handle: { current: number | null },
  durationMs: number,
  onFrame: (fraction: number) => void,
  onDone: () => void,
): void {
  let start: number | null = null;
  const step = (now: number): void => {
    if (start === null) start = now;
    const fraction = clamp((now - start) / Math.max(durationMs, 1), 0, 1);
    onFrame(fraction);
    if (fraction < 1) {
      handle.current = requestAnimationFrame(step);
      return;
    }
    handle.current = null;
    onDone();
  };
  handle.current = requestAnimationFrame(step);
}

/** 最近 100ms 的线性估计（替代 Android `VelocityTracker` 的加权最小二乘）。 */
function velocityX(samples: readonly VelocitySample[]): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  if (last === undefined) return 0;
  let oldest = last;
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    const sample = samples[i];
    if (sample === undefined) continue;
    oldest = sample;
    if (last.t - sample.t >= 100) break;
  }
  const dt = last.t - oldest.t;
  if (dt <= 0) return 0;
  return ((last.x - oldest.x) / dt) * 1000;
}

/**
 * 默认动作表：Android 书架多选操作栏（HomeScreen.kt L2004-2086）
 * + 「更多」面板（L491-507）。收藏板块换成收藏那套（`取消喜欢` / `检查更新`）。
 */
export function defaultShelfMenuEntries(
  favorites: boolean,
): WenkuMenuEntry[] {
  const more: WenkuMenuEntry = {
    key: 'more',
    label: tr('更多'),
    icon: 'More',
    separated: true,
  };
  if (favorites) {
    return [
      { key: 'open', label: tr('打开'), icon: 'Book' },
      { key: 'move', label: tr('移动'), icon: 'Folder' },
      { key: 'share', label: tr('分享'), icon: 'Share' },
      { key: 'unfavorite', label: tr('取消喜欢'), icon: 'Bookmark', destructive: true },
      more,
    ];
  }
  return [
    { key: 'move', label: tr('移动'), icon: 'Folder' },
    { key: 'share', label: tr('分享'), icon: 'Share' },
    { key: 'delete', label: tr('删除下载'), icon: 'Delete', destructive: true },
    more,
  ];
}

/** 「更多」面板的项（HomeScreen.kt L491-507）。 */
export function shelfMoreRows(
  favorites: boolean,
): readonly { readonly key: string; readonly label: string; readonly icon: WenkuSymbol }[] {
  if (favorites) {
    return [
      { key: 'check-update', label: tr('检查更新'), icon: 'Refresh' },
      { key: 'clear-selection', label: tr('取消全选'), icon: 'CloseCircle' },
    ];
  }
  return [
    { key: 'mark-finished', label: tr('标记为已读完'), icon: 'Check' },
    { key: 'clear-selection', label: tr('取消全选'), icon: 'CloseCircle' },
  ];
}

/* ══════════════════════════════════════════════════════════════════════════
 * 组件
 * ══════════════════════════════════════════════════════════════════════════ */

interface SlotRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface ActiveMenu {
  readonly index: number;
  /** 菜单要操作的那本书；列表同步后靠它重新定位，不能信旧下标。 */
  readonly bookId: number;
  readonly anchor: SlotRect;
}

/**
 * 3D 书架。
 *
 * `key` 只跟**作用域**走（书架 / 我喜欢的），与 Kotlin `logicalFocus = remember { Animatable(starting) }`
 * （L210）同义：挂载时取一次种，之后数据库发射、新增书籍都**不重挂载** ——
 * 否则入场 reveal 会重放、用户滑到的位置会被弹回（L229-233 明确要求保留）。
 */
export function ArchiveShelf(props: ArchiveShelfProps): ReactElement {
  const identity = [props.scopeKey ?? 'shelf', String(props.favorites === true)].join('|');
  return <ArchiveShelfBody key={identity} {...props} />;
}

function ArchiveShelfBody(props: ArchiveShelfProps): ReactElement {
  const systemReduceMotion = useWenkuReducedMotion();
  const reduceMotion = props.reduceMotion === true || systemReduceMotion;
  const dark = useDocumentDark();
  const scopeKey = props.scopeKey ?? 'shelf';
  const favorites = props.favorites === true;
  const optionPrefix = useId();
  const fixedWidth = props.stageWidthVar;

  /* ── L185：最多 60 本 ── */
  const books = useMemo(() => props.books.slice(0, MAX_SHELF_BOOKS), [props.books]);

  /* ── L202-209 + L210：起手书（initialIndex > 记忆 > 最近阅读），**每个挂载作用域只取一次种**。
     Kotlin 是 `starting = remember(shelfBooks, initialIndex)` 喂给
     `logicalFocus = remember { Animatable(starting) }`——后者没有 key，
     所以之后数据库发射（增删/改时间）都不会改写用户当下的停位。
     空书架期间（数据还没回来）不算「进入作用域」（Kotlin L184 提前 return），
     等第一本书到位再取种。 */
  const computeSeed = useCallback(
    (list: readonly ArchiveShelfBook[]): number | null =>
      list.length === 0
        ? null
        : startingIndex(
            list.map((book) => ({ id: book.id, lastReadTime: book.lastReadTime ?? 0 })),
            props.initialIndex === undefined ? null : props.initialIndex,
            ArchiveShelfMemory.indexFor(scopeKey, list),
          ),
    [props.initialIndex, scopeKey],
  );
  /** 是否已经取过种（空书架 = 还没进入作用域）。 */
  const seededRef = useRef(books.length > 0);
  const [focus, setFocus] = useState<number>(() => computeSeed(books) ?? 0);
  const focusRef = useRef<number>(focus);
  /** 入场时钟（0..1）。`reduceMotion` / 空集合时由 `reveal` 派生为 1。 */
  const [animatedReveal, setAnimatedReveal] = useState<number>(0);
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    horizontal: boolean;
    moved: boolean;
    longPressTimer: ReturnType<typeof setTimeout> | null;
    samples: VelocitySample[];
  } | null>(null);

  const applyFocus = useCallback((value: number) => {
    focusRef.current = value;
    setFocus(value);
  }, []);

  /* 挂载时书架还空（数据没回来）：第一本书到位的那一次才算「进入作用域」，补一次取种；
     之后再怎么发射都只保留用户的实时停位（L229-233）。 */
  useEffect(() => {
    if (seededRef.current || books.length === 0) return;
    seededRef.current = true;
    const late = computeSeed(books);
    if (late !== null && late !== focusRef.current) applyFocus(late);
  }, [books, computeSeed, applyFocus]);

  const cancelFrame = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, []);

  /* ── L229-233：集合变小时折回（不重置用户的停位） ── */
  useEffect(() => {
    if (books.length === 0) return;
    const wrapped = wrapFocus(focusRef.current, books.length);
    if (wrapped !== focusRef.current) applyFocus(wrapped);
  }, [books.length, applyFocus]);

  /* ── L214-228：入场 reveal（520ms Linear；减少动效/空集合直接 1） ──
     `reveal` 由状态派生：effect 只负责推时钟，不在同步阶段写 state。
     与 Kotlin 一致，时钟只在「进入作用域」时起一次（空 → 有书、或 reduceMotion 变化），
     集合增删不重放，否则每次数据库发射书架都会整体重演一遍。 */
  const hasBooks = books.length > 0;
  const reveal = reduceMotion || !hasBooks ? 1 : animatedReveal;
  useEffect(() => {
    cancelFrame();
    if (reduceMotion || !hasBooks) return undefined;
    runTween(
      frameRef,
      SHELF_REVEAL_MS,
      (fraction) => setAnimatedReveal(fraction),
      () => setAnimatedReveal(1),
    );
    return () => cancelFrame();
  }, [reduceMotion, hasBooks, cancelFrame]);

  useEffect(() => () => cancelFrame(), [cancelFrame]);

  /* ── L245-252：视口宽度 → ShelfMetrics（`minOf(maxWidth, 520.dp)`） ── */
  useLayoutEffect(() => {
    const node = stageRef.current;
    if (node === null || fixedWidth !== undefined) return undefined;
    const read = (): void => {
      const rect = node.getBoundingClientRect();
      const width = Math.round(rect.width > 0 ? rect.width : 0);
      setMeasuredWidth((previous) => (previous === width ? previous : width));
    };
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [books.length, fixedWidth]);

  const viewportDp =
    fixedWidth !== undefined && fixedWidth > 0
      ? fixedWidth
      : measuredWidth > 0
        ? measuredWidth
        : DEFAULT_VIEWPORT_DP;

  const metrics = useMemo(
    () => ShelfMetrics.of(Math.min(viewportDp, WENKU_SHELF.maxViewportDp), 1),
    [viewportDp],
  );

  const palette: ShelfPalette = useMemo(
    () => shelfPalette(wenkuColors(dark), metrics.density),
    [metrics, dark],
  );

  const rowHeightPx = shelfRowHeightPx(metrics);
  const bitmap = coverBitmapSize(metrics);

  /* ── L1188-1211：每本书的绘制素材（封面贴图在 Web 端由 <img>/CSS 提供，故 cover = null） ── */
  const arts = useMemo<ShelfVolumeArt[]>(
    () =>
      books.map((book, index) =>
        buildVolumeArt(
          shelfVolumeOf(index, {
            id: book.id,
            title: book.title,
            author: book.author,
            isComic: book.isComic === true,
            totalChapters: book.totalChapters ?? 0,
            lastReadTime: book.lastReadTime ?? 0,
          }),
          metrics,
          fallbackTint(book.id),
          null,
          palette,
        ),
      ),
    [books, metrics, palette],
  );

  const activeIndex = books.length === 0 ? 0 : activeBookIndex(focus, books.length);
  const active = books[activeIndex];

  /* ── L241-243：按作用域记住停在哪一本 + 通知调用方 ── */
  const onIndexChange = props.onIndexChange;
  useEffect(() => {
    if (active === undefined) return;
    ArchiveShelfMemory.remember(scopeKey, active.id);
    onIndexChange?.(activeIndex);
  }, [active, activeIndex, scopeKey, onIndexChange]);

  /* ── L352-373：`centre(target)` ── */
  const centre = useCallback(
    (target: number) => {
      const count = books.length;
      if (count < 2) return;
      const step = centreStep(focusRef.current, target, count);
      if (step === null || step.skip) return;
      hapticTick();
      cancelFrame();
      if (reduceMotion) {
        applyFocus(wrapFocus(target, count));
        return;
      }
      const from = focusRef.current;
      const to = step.destination;
      runTween(
        frameRef,
        SHELF_CENTRE_MS,
        (fraction) => applyFocus(from + (to - from) * shelfCentreCurve(fraction)),
        () => applyFocus(wrapFocus(to, count)),
      );
    },
    [books.length, reduceMotion, applyFocus, cancelFrame],
  );

  /* ── L317-360：打开一本（同一渲染器、同一条时间轴） ── */
  const onOpen = props.onOpen;
  const onBookClick = props.onBookClick;

  /**
   * Kotlin `ArchiveShelf.kt:315-360`：`launchVolume` + `openBook` 两段。
   *
   * ```kotlin
   * fun launchVolume(book, index): Boolean {
   *     if (book.isComic) return false
   *     val art = scene.artAt(index) ?: return false
   *     val restOx = slotOriginX(metrics, logicalFocus.value, shelfBooks.size, index) + sceneOrigin[0]
   *     val restOy = slotOriginY(...) + sceneOrigin[1]
   *     return WenkuVolumeFlightBridge.begin(bookKey, bookId, art, restOx, restOy,
   *         onArrive = { onBookClick(book) })
   * }
   *
   * fun openBook(book) {
   *     val index = shelfBooks.indexOf(book)
   *     if (index < 0) { onBookClick(book); return }
   *     ArchiveShelfMemory.remember(scopeKey, book.id)
   *     if (openingLocked) return
   *     // 起飞失败（没有封面贴图 / 素材还没准备好 / 减少动效）：直接进阅读器，不能出现「点了没反应」
   *     if (a11y.reduceMotion || !launchVolume(book, index)) { onBookClick(book); return }
   *     openingLocked = true
   *     scope.launch { WenkuVolumeFlightBridge.awaitIdle(bookKey); openingLocked = false }
   * }
   * ```
   *
   * 三个要点不能「优化」掉：
   *   ① `onArrive` **只**调 `onBookClick`（不是 `onOpen`）—— `onOpen` 是 iOS 侧
   *      `ArchiveShelfCaption` 那条「书讯打开行」的独立回调（L141-142 的
   *      「Android 签名的打开回调」），Kotlin 的 `onBookClick` 才是导航入口；
   *   ② `openingLocked` 守卫 + `awaitIdle` 解锁：连点不会把两本书同时拿起来；
   *   ③ 起飞**失败**必须回落成直接进阅读器，不能点了没反应。
   */
  const openingLocked = useRef(false);
  const openAt = useCallback(
    (index: number): void => {
      const book = books[index];
      // `if (index < 0) { onBookClick(book); return }` —— 取不到书就没有可点的目标
      if (book === undefined) return;
      hapticTick();
      /*
       * Kotlin L336/L337 的**顺序**：先 `ArchiveShelfMemory.remember(...)`，再查锁。
       * 锁只挡「再拿第二本」，不该连带把「回到书架该停在哪本」这件事也跳过去 ——
       * 飞行途中再点一下，Android 仍然会把记忆更新成这一本。
       */
      ArchiveShelfMemory.remember(scopeKey, book.id);
      if (openingLocked.current) return;
      /** `launchVolume` 的等价物：返回是否真的起飞。 */
      const launchVolume = (): boolean => {
        // `if (book.isComic) return false` —— 漫画走 comic_reader，没有落点
        if (book.isComic === true) return false;
        const art = arts[index];
        if (art === undefined) return false;
        /*
         * `restOx` / `restOy` 是「书左上后角在 root 坐标系里的静止位置」。
         * Kotlin 用 `slotOriginX/Y(...) + sceneOrigin[...]`（行内坐标 + 画布在 root 里的位置）；
         * Web 侧直接从书架槽位的 DOM 读 `getBoundingClientRect()` —— 两者都是**布局期**的
         * 真实 root 坐标。同一本书可能出现在几个副本里，按逻辑焦点选最近的槽位。
         */
        const stage = stageRef.current;
        if (stage === null) return false;
        const slotIndex = shelfSlotOf(metrics, focusRef.current, books.length, index);
        const host = stage.querySelector<HTMLElement>(`[data-wenku-slot="${String(slotIndex)}"]`);
        if (host === null) return false;
        const rect = host.getBoundingClientRect();
        /*
         * 起飞贴图 = 这一槽位里**已经解码**的那张 `<img>`（`usePrivateImageSrc` 解析后的
         * 实际像素）。同步抓成有界 data URL：blob/私有路径的生命周期归书架所有，
         * 不能直接外泄给覆盖层；真实图抓不到（未解码 / 无 canvas / 污染且非持久 URL）
         * 时退到生成封面（见下），两者都为 `null` 才由 `volumeFlightBegin` 返回
         * `started: false` 走直接打开。
         * 往返复用：`coverImage` 挂在请求上，回程 `reverse` 复制同一份请求。
         *
         * `layoutVisibleSlots` 会把同一本书铺进多个槽位（书号对 count 取模），远处的
         * 副本 `loading="lazy"` 可能还没解码 —— 所以按顺序试，取第一张真正解码好的；
         * 只要有一张在，就该起飞，不能因为先撞上离屏副本而退化成「直接打开」。
         *
         * **没有 `coverUrl` 的 TXT 书**（Kotlin `ArchiveShelf.kt:259-293` 的
         * `ShelfCoverArt` 印刷封面）在书架上根本不存在 `<img>`：只抓图会让这一类
         * 书的飞行凭空消失。所以真实图抓不到时，用**书架自己那张**印刷封面
         * （同一个 `coverPlanFor` → `generatedCoverPlan`）同步生成有界自包含
         * SVG data URL —— 顺序是「先真实图，后生成封面」，两者都拿不到才不起飞。
         */
        const coverImage = ((): ShelfCoverImage | null => {
          const primary = captureShelfCoverImage(host.querySelector('img'));
          if (primary !== null) return primary;
          const slots = stage.querySelectorAll<HTMLElement>(
            `[data-testid="wenku-shelf-slot"][data-book-index="${String(index)}"]`,
          );
          for (const slot of slots) {
            if (slot === host) continue;
            const shot = captureShelfCoverImage(slot.querySelector('img'));
            if (shot !== null) return shot;
          }
          const generated = coverPlanFor(book, bitmap.width, bitmap.height, dark);
          return generatedCoverImage(generated.plan);
        })();
        const flightArt: ShelfVolumeArt =
          coverImage === null
            ? art
            : { ...art, cover: shelfCoverTextureId(book.id) };
        const args: VolumeFlightBeginArgs = {
          bookKey: String(book.id),
          bookId: book.id,
          art: flightArt,
          restOx: rect.left,
          restOy: rect.top,
          ...(coverImage === null ? {} : { coverImage }),
          // `onArrive = { onBookClick(book) }` —— 只有这一个回调
          onArrive: () => onBookClick?.(book),
        };
        return wenkuVolumeFlightBridge.begin(args);
      };
      // `if (a11y.reduceMotion || !launchVolume(book, index)) { onBookClick(book); return }
      if (reduceMotion || !launchVolume()) {
        onOpen?.(book, index);
        onBookClick?.(book);
        return;
      }
      openingLocked.current = true;
      // `awaitIdle` 之后解锁：连点不会把两本书同时拿起来
      void wenkuVolumeFlightBridge.awaitIdle(String(book.id)).then(() => {
        openingLocked.current = false;
      });
    },
    [books, onOpen, onBookClick, scopeKey, arts, metrics, reduceMotion, bitmap.width, bitmap.height, dark],
  );

  /* ── 长按：菜单锚点取该书的语义盒（L1347-1376） ── */
  const [menu, setMenu] = useState<ActiveMenu | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreTarget, setMoreTarget] = useState<{ bookId: number | null; index: number }>(
    { bookId: null, index: 0 },
  );
  const onLongPress = props.onLongPress;
  const longPressAt = useCallback(
    (index: number) => {
      const book = books[index];
      if (book === undefined) return;
      hapticTick();
      const box = semanticBoxRect(metrics, focusRef.current, books.length, index);
      setMenu({
        index,
        bookId: book.id,
        anchor: { left: box.left, top: box.top, width: box.width, height: box.height },
      });
      onLongPress?.(book, index);
    },
    [books, metrics, onLongPress, setMenu],
  );

  /* ── 手势上下文：pointer 回调从 ref 读最新值（等价 Kotlin `pointerInput(key)` 重建） ──
     在 effect 里镜像，而不是渲染期写 ref：渲染必须保持纯，手势回调总在 commit 之后触发。 */
  const gestureContext = useRef({
    metrics,
    books,
    centre,
    openAt,
    longPressAt,
    reduceMotion,
    focus,
  });
  useEffect(() => {
    gestureContext.current = { metrics, books, centre, openAt, longPressAt, reduceMotion, focus };
  });

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const node = event.currentTarget;
    node.focus({ preventScroll: true });
    cancelFrame();
    const downX = event.clientX;
    const downY = event.clientY;
    const gesture = {
      pointerId: event.pointerId,
      startX: downX,
      startY: downY,
      lastX: downX,
      horizontal: false,
      moved: false,
      longPressTimer: null as ReturnType<typeof setTimeout> | null,
      samples: [{ x: downX, t: event.timeStamp }] as VelocitySample[],
    };
    gesture.longPressTimer = setTimeout(() => {
      if (gestureRef.current !== gesture) return;
      gesture.longPressTimer = null;
      gestureRef.current = null;
      const context = gestureContext.current;
      const count = context.books.length;
      if (count === 0) return;
      const rect = node.getBoundingClientRect();
      const slot = hitTestSlot(
        context.metrics,
        { x: downX - rect.left, y: downY - rect.top },
        context.focus,
        count,
      );
      const index =
        slot === null ? activeBookIndex(context.focus, count) : context.metrics.bookIndexOf(slot, count);
      context.longPressAt(index);
    }, SHELF_LONG_PRESS_MS);
    gestureRef.current = gesture;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;
    const context = gestureContext.current;
    gesture.samples.push({ x: event.clientX, t: event.timeStamp });
    if (gesture.samples.length > 24) gesture.samples.shift();
    const classification = classifyDrag(
      event.clientX - gesture.startX,
      event.clientY - gesture.startY,
      TOUCH_SLOP_PX,
      gesture.horizontal,
      gesture.lastX,
      event.clientX,
    );
    if (classification.moved && !gesture.moved) {
      gesture.moved = true;
      if (gesture.longPressTimer !== null) {
        clearTimeout(gesture.longPressTimer);
        gesture.longPressTimer = null;
      }
    }
    if (classification.phase === 'cancelled') {
      gesture.horizontal = false;
      return;
    }
    if (classification.phase !== 'horizontal') return;
    gesture.horizontal = true;
    if (event.cancelable) event.preventDefault();
    const movement = event.clientX - gesture.lastX;
    gesture.lastX = classification.lastX;
    applyFocus(focusRef.current - movement / context.metrics.pitchPx);
  };

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.longPressTimer !== null) {
      clearTimeout(gesture.longPressTimer);
      gesture.longPressTimer = null;
    }
    const context = gestureContext.current;
    const m = context.metrics;
    const count = context.books.length;
    if (count === 0) return;

    /* L393-408 `tap(point)` */
    if (!gesture.moved && !cancelled) {
      const node = stageRef.current;
      if (node === null) return;
      const rect = node.getBoundingClientRect();
      const action = resolveTap(
        m,
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        focusRef.current,
        count,
        activeBookIndex(focusRef.current, count),
      );
      if (action.kind === 'open') openAt(action.bookIndex);
      else if (action.kind === 'openActive') openAt(activeBookIndex(focusRef.current, count));
      else if (action.kind === 'centre') centre(action.bookIndex);
      return;
    }
    if (cancelled || !gesture.horizontal) return;

    /* L530-575：松手后的惯性 + 落位 */
    hapticTick();
    if (context.reduceMotion) {
      applyFocus(Math.round(focusRef.current));
      return;
    }
    const plan = planShelfInertia({
      fromFocus: focusRef.current,
      pointerVelocityX: velocityX(gesture.samples),
      pitchPx: m.pitchPx,
      density: m.density,
    });
    if (plan.snap) {
      applyFocus(wrapFocus(plan.targetFocus, count));
      return;
    }
    const from = focusRef.current;
    const to = plan.targetFocus;
    runTween(
      frameRef,
      plan.durationMs,
      (fraction) => applyFocus(from + (to - from) * plan.progressAt(fraction)),
      () => applyFocus(wrapFocus(to, count)),
    );
  };

  /**
   * 覆盖层正在飞的那本书（Kotlin `WenkuVolumeFlightBridge.request?.bookId`）。
   *
   * `hideFlying` + `flyingBookId` 让 `layoutVisibleSlots` 把这一本标成 `hidden` ——
   * 也就是「书架这一帧不再画它」。`HANDOFF_P = 0f` 的意义就在这里：
   * `p = 0` 那一帧覆盖层画的和书架上一帧逐像素相同，所以让位本身看不出来。
   */
  const [flying, setFlying] = useState(() => ({
    bookId: wenkuVolumeFlightBridge.request?.bookId ?? null,
    progress: wenkuVolumeFlightBridge.progress,
  }));
  useEffect(
    () =>
      wenkuVolumeFlightBridge.subscribe(() => {
        const bookId = wenkuVolumeFlightBridge.request?.bookId ?? null;
        const progress = wenkuVolumeFlightBridge.progress;
        setFlying((previous) => previous.bookId === bookId &&
          (previous.progress > VOLUME_HANDOFF_P) === (progress > VOLUME_HANDOFF_P)
          ? previous : { bookId, progress });
      }),
    [],
  );

  /* ── L1240-1337：本帧可见槽位（core 负责几何/剔除/让位） ── */
  const visibleSlots = useMemo(() => {
    if (books.length === 0) return [];
    return layoutVisibleSlots(
      metrics,
      {
        logicalFocus: focus,
        entrance: reveal,
        frameNanos: 0,
        reduceMotion,
        flyingBookId: flying.bookId,
        flyingProgress: flying.progress,
      },
      books.map((book) => ({ id: book.id })),
      metrics.viewportPx,
    );
  }, [metrics, focus, reveal, books, reduceMotion, flying]);

  /* ── 动作表：`open` 由书架自己处理，`more` 切到「更多」面板，其余交回调用方 ──
     菜单打开期间列表可能被数据库同步改写：按 bookId 重新定位，不能沿用旧下标。 */
  const menuIndex = menu === null ? -1 : books.findIndex((book) => book.id === menu.bookId);
  const customEntries = props.menuEntries;
  const onMenuAction = props.onMenuAction;
  const menuEntries = useMemo<WenkuMenuEntry[]>(() => {
    if (menuIndex < 0) return [];
    const book = books[menuIndex];
    if (book === undefined) return [];
    const index = menuIndex;
    const base = customEntries?.(book, index) ?? defaultShelfMenuEntries(favorites);
    return base.map((entry) => ({
      ...entry,
      onSelect: () => {
        if (entry.key === 'more') {
          setMoreTarget({ bookId: book.id, index });
          setMoreOpen(true);
          return;
        }
        if (entry.key === 'open') openAt(index);
        onMenuAction?.(entry.key, book, index);
        setMenu(null);
      },
    }));
  }, [
    menuIndex,
    books,
    customEntries,
    favorites,
    openAt,
    onMenuAction,
    setMenu,
    setMoreOpen,
    setMoreTarget,
  ]);

  const classNames = ['wenku-root', 'wenku-shelf'];
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);
  const testId = props.testId ?? 'wenku-archive-shelf';

  if (books.length === 0) {
    return (
      <div className={classNames.join(' ')} data-testid={testId} data-wenku-empty="true">
        <div className="wenku-shelf__empty" data-testid="wenku-archive-shelf-empty">
          <div className="wenku-shelf__empty-glyph">
            <WenkuIcon symbol="Shelf" size={40} />
          </div>
          {props.emptyLabel ?? tr('书架还是空的')}
        </div>
      </div>
    );
  }

  const total = books.length;
  const semanticIndices = new Set([activeIndex, (activeIndex + total - 1) % total, (activeIndex + 1) % total]);
  const semanticSlots = new Set([...semanticIndices].map((index) => shelfSlotOf(metrics, focus, total, index)));
  const optionId = (index: number) => `${optionPrefix}-book-${index}`;

  return (
    <div
      className={classNames.join(' ')}
      data-testid={testId}
      data-wenku-count={total}
      data-wenku-active-index={activeIndex}
      data-reduce-motion={reduceMotion ? 'true' : 'false'}
      data-wenku-favorites={favorites ? 'true' : 'false'}
    >
      <div
        ref={stageRef}
        className="wenku-shelf__stage"
        style={{ height: `${Math.round(rowHeightPx)}px` }}
        data-testid="wenku-archive-shelf-stage"
        tabIndex={0}
        role="listbox"
        aria-label={tr('3D 书架')}
        aria-activedescendant={optionId(activeIndex)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finishGesture(event, false)}
        onPointerCancel={(event) => finishGesture(event, true)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' && total > 1) {
            event.preventDefault();
            centre(activeIndex - 1);
          } else if (event.key === 'ArrowRight' && total > 1) {
            event.preventDefault();
            centre(activeIndex + 1);
          } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openAt(activeIndex);
          }
        }}
      >
        {visibleSlots.map((slot) => {
          const book = books[slot.bookIndex];
          const art = arts[slot.bookIndex];
          if (book === undefined || art === undefined) return null;
          const paint = volumePaintPlan(art);
          const isActive = slot.bookIndex === activeIndex;
          const style = {
            ['--wenku-slot-x' as string]: `${slot.x.toFixed(2)}px`,
            ['--wenku-slot-y' as string]: `${slot.y.toFixed(2)}px`,
            ['--wenku-slot-floor-x' as string]: `${slot.floorX.toFixed(2)}px`,
            ['--wenku-slot-floor-y' as string]: `${slot.floorY.toFixed(2)}px`,
            ['--wenku-book-w' as string]: `${art.coverWidth.toFixed(2)}px`,
            ['--wenku-book-h' as string]: `${art.body.toFixed(2)}px`,
            ['--wenku-book-thickness' as string]: `${paint.thickness.toFixed(2)}px`,
            ['--wenku-book-skew' as string]: '0.1',
            ['--wenku-book-unit' as string]: art.unit.toFixed(2),
            ['--wenku-book-page-w' as string]: `${(paint.thickness * 1.6).toFixed(2)}px`,
            opacity: clamp(slot.ink, 0.02, 1),
          } as CSSProperties;
          return (
            <div
              key={`${String(slot.slot)}-${String(book.id)}`}
              className="wenku-slot"
              data-wenku-slot={slot.slot}
              data-book-index={slot.bookIndex}
              data-book-id={book.id}
              data-testid="wenku-shelf-slot"
              data-wenku-hidden={slot.hidden ? 'true' : 'false'}
              style={style}
            >
              <div className="wenku-book__shadow" aria-hidden="true" data-testid="wenku-book-shadow" />
              <BookVolume
                book={book}
                index={slot.bookIndex}
                art={art}
                paint={paint}
                palette={palette}
                dark={dark}
                bitmap={bitmap}
                active={isActive}
                domId={semanticSlots.has(slot.slot) ? optionId(slot.bookIndex) : undefined}
                onActivate={() => openAt(slot.bookIndex)}
                onLongPress={() => longPressAt(slot.bookIndex)}
              />
            </div>
          );
        })}
      </div>

      {props.showChrome === false ? null : (
        <ShelfCaption
          book={active}
          index={activeIndex}
          count={total}
          onPrevious={total > 1 ? () => centre(activeIndex - 1) : null}
          onNext={total > 1 ? () => centre(activeIndex + 1) : null}
          onOpen={() => openAt(activeIndex)}
        />
      )}

      <WenkuMenuHost
        visible={menu !== null}
        anchor={menu === null ? null : menu.anchor}
        entries={menuEntries}
        onDismiss={() => setMenu(null)}
        onHidden={() => {
          setMenu(null);
          setMoreOpen(false);
        }}
        testId="wenku-shelf-menu"
        {...(menuIndex < 0 || books[menuIndex] === undefined
          ? null
          : { title: books[menuIndex]?.title ?? '' })}
      />

      <WenkuActionBar
        visible={menu !== null && !moreOpen}
        actions={menuEntries.filter((entry) => entry.key !== 'more')}
        testId="wenku-shelf-action-bar"
      />

      <WenkuShelfMoreMenu
        visible={moreOpen}
        rows={shelfMoreRows(favorites).map((row) => ({
          label: row.label,
          icon: row.icon,
          onSelect: () => {
            setMoreOpen(false);
            setMenu(null);
            // 「更多」面板可能跨越一次列表同步：按 bookId 取回当下的那本书。
            const target =
              moreTarget.bookId === null
                ? undefined
                : books.find((book) => book.id === moreTarget.bookId);
            if (target === undefined) return;
            onMenuAction?.(row.key, target, books.indexOf(target));
          },
        }))}
        onDismiss={() => setMoreOpen(false)}
      />
    </div>
  );
}

/** `VolumePaintPlan`（core `volumePaintPlan`）的只读视图。 */
type VolumePaint = ReturnType<typeof volumePaintPlan>;

/* ══════════════════════════════════════════════════════════════════════════
 * 单本：书脊 + 页块 + 封面（ShelfVolumeRender.kt L313-495）
 * ══════════════════════════════════════════════════════════════════════════ */

function BookVolume(props: {
  readonly book: ArchiveShelfBook;
  readonly index: number;
  readonly art: ShelfVolumeArt;
  readonly paint: VolumePaint;
  readonly palette: ShelfPalette;
  readonly dark: boolean;
  readonly bitmap: { readonly width: number; readonly height: number };
  readonly active: boolean;
  readonly domId: string | undefined;
  readonly onActivate: () => void;
  readonly onLongPress: () => void;
}): ReactElement {
  const { book, art, paint, palette } = props;
  const cover = useMemo(
    () => coverPlanFor(book, props.bitmap.width, props.bitmap.height, props.dark),
    [book, props.bitmap.width, props.bitmap.height, props.dark],
  );

  const author = book.author.trim() === '' ? tr('未知作者') : book.author;
  const label = `《${book.title}》，${author}${props.active ? tr('，当前选中') : ''}`;
  const coverPath = book.coverUrl !== undefined && book.coverUrl.trim() !== '' ? book.coverUrl : null;
  /*
   * 应用私有路径（`file://` / `epzip:` / 导入源媒体）不能当 `<img src>` 用：WKWebView
   * 读不了相对路径，也不会替我们走 `readerImageResolver`。`usePrivateImageSrc` 是
   * `Book` 封面那条既有通路 —— 公开 URL（http/https/data/blob/capacitor）原样返回，
   * 私有路径才换成 decoder 产出的 blob。飞行起飞时抓的正是这张**已解码**的图
   * （见 `shelfCoverImage.ts`），所以这里必须与页面其它封面走同一个解析器，
   * 否则书架上的图和飞出去的那张会不是同一份像素。
   *
   * 解析还没回来（`null`）时先画 `generatedCoverPlan` 的渐变封面：既避免 `src=""`
   * 让 WebView 去请求宿主页面本身，也不会在书架上留一个永远裂开的 `<img>`。
   */
  const coverSrc = usePrivateImageSrc(coverPath);
  /**
   * 真实封面**没画出来**时，仍要把那张印刷封面显示在底下。
   *
   * 这里的「没画出来」包括两种：
   *   - **坏图**：`error` 事件，或已 `complete` 却 `naturalWidth === 0`；
   *   - **未解码**：commit 之后仍然 `complete === false` / 0 宽（lazy 副本、
   *     解析器刚换过 src）。判据读 `<img>` 的 DOM 状态，但只在 commit 之后的
   *     探针与事件回调里读，渲染期保持纯。
   *
   * 判定成立就渲染 `CoverArt`（同一个 `generatedCoverPlan`），把 `<img>` 压在它
   * 上面：解码完成后图片自然盖住印刷封面；坏图则隐藏 `<img>`，让印刷封面露出。
   * 槽位几何、手势与起飞都不受影响（只多一层同尺寸的封面）。
   */
  const [coverIssue, setCoverIssue] = useState<{ src: string; broken: boolean } | null>(null);
  const coverBlank = coverSrc !== null && coverIssue?.src === coverSrc;
  const coverBroken = coverBlank && coverIssue?.broken === true;
  const coverImgRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    if (coverSrc === null) return undefined;
    const node = coverImgRef.current;
    if (node === null) return undefined;
    let alive = true;
    const markBlank = (broken: boolean): void => {
      if (alive) setCoverIssue({ src: coverSrc, broken });
    };
    const markPainted = (): void => {
      if (alive) setCoverIssue((previous) => (previous?.src === coverSrc ? null : previous));
    };
    const probe = (): void => {
      if (!alive) return;
      // 已解码且宽度有效 = 这一帧真的画得出来；否则先让印刷封面顶上。
      if (node.complete === true && node.naturalWidth > 0) markPainted();
      else markBlank(node.complete === true && node.naturalWidth === 0);
    };
    const onLoad = (): void => {
      if (!alive) return;
      if (node.naturalWidth > 0) markPainted();
      else markBlank(true);
    };
    const onError = (): void => markBlank(true);
    const timer = setTimeout(probe, 0);
    node.addEventListener('load', onLoad);
    node.addEventListener('error', onError);
    return () => {
      alive = false;
      clearTimeout(timer);
      node.removeEventListener('load', onLoad);
      node.removeEventListener('error', onError);
    };
  }, [coverSrc]);

  return (
    <div
      className="wenku-book"
      role={props.domId === undefined ? undefined : 'option'}
      id={props.domId}
      aria-hidden={props.domId === undefined ? true : undefined}
      aria-selected={props.domId === undefined ? undefined : props.active}
      aria-label={props.domId === undefined ? undefined : label}
      tabIndex={props.domId === undefined ? undefined : -1}
      data-wenku-book="true"
      data-testid="wenku-book"
      data-book-id={book.id}
      data-book-index={props.index}
      data-wenku-material={art.material}
      style={
        {
          ['--wenku-spine-color' as string]: argbCss(art.tint),
          ['--wenku-number-ink' as string]: argbCss(palette.ink),
          ['--wenku-band-color' as string]: argbCss(art.tint),
          ['--wenku-cover-base' as string]: argbCss(
            art.cover === null ? paint.paper : paint.boardTop,
          ),
          ['--wenku-cover-highlight' as string]: argbCss(palette.highlight),
          ['--wenku-page-color' as string]: argbCss(paint.paper),
          ['--wenku-page-line' as string]: argbCss(paint.pageLine),
          ['--wenku-page-line-w' as string]: `${paint.pageLineWidth.toFixed(2)}px`,
          ['--wenku-paper' as string]: argbCss(palette.paper),
          background: argbCss(art.tint),
        } as CSSProperties
      }
      onClick={(event) => {
        // 点击由 stage 的 `pointerInput` 统一裁决（`resolveTap`），这里只吞掉冒泡，
        // 避免"打开一次 → click 又打开一次"（Kotlin 只有一层 pointerInput）。
        event.stopPropagation();
        if (props.domId !== undefined && event.detail === 0) props.onActivate();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onLongPress();
      }}
    >
      <div className="wenku-book__spine" style={{ background: gradientCss(paint.spineFill) }}>
        <span
          className="wenku-book__spine-shade"
          style={{ background: gradientCss(paint.spineShade) }}
          aria-hidden="true"
        />
        <span className="wenku-book__band wenku-book__band--head" aria-hidden="true" />
        <span className="wenku-book__number" data-testid="wenku-book-number">
          {art.number}
        </span>
        <span className="wenku-book__band wenku-book__band--tail" aria-hidden="true" />
      </div>
      <div className="wenku-book__face" data-wenku-material={art.material}>
        <div className="wenku-book__pages" aria-hidden="true">
          <div className="wenku-book__page-lines" />
        </div>
        {/*
         * 渲染顺序 = 叠放顺序：印刷封面在下，真实封面在上。
         *   · 没有真实封面 → 只有印刷封面；
         *   · 真实封面未解码 / 裂图 → 印刷封面先顶上，`<img>` 裂图时隐藏。
         * 只多一层同尺寸封面，槽位/手势/起飞几何都不变。
         */}
        {coverSrc === null || coverBlank ? (
          <CoverArt plan={cover.plan} width={cover.width} height={cover.height} />
        ) : null}
        {coverSrc === null ? null : (
          <img
            ref={coverImgRef}
            src={coverSrc}
            alt=""
            decoding="async"
            loading="lazy"
            draggable={false}
            data-testid="wenku-book-cover"
            data-wenku-cover-blank={coverBlank ? 'true' : 'false'}
            /*
             * 印刷封面是 `position: absolute; inset: 0`（wenku.css），定位元素默认画在
             * 静态元素之上；这里把 `<img>` 也定位并抬一层，保证解码完成后它盖住
             * 印刷封面（否则兜底封面会反过来遮住真实图）。尺寸仍是封面面本身。
             */
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              ...(coverBroken ? { visibility: 'hidden' as const } : {}),
            }}
          />
        )}
        <div className="wenku-book__hinge" aria-hidden="true" />
        <span className="wenku-book__code" data-testid="wenku-book-code">
          {art.fileCode}
        </span>
      </div>
    </div>
  );
}

/** `generatedCoverPlan` 的 DOM 等价：背景/斜向光/边框/图标/书名/分隔线/作者/格式标签。 */
function CoverArt({
  plan,
  width,
  height,
}: {
  readonly plan: GeneratedCoverPlan;
  readonly width: number;
  readonly height: number;
}): ReactElement {
  const pct = (value: number, total: number): string =>
    total <= 0 ? '0%' : `${Number(((value / total) * 100).toFixed(3))}%`;
  return (
    <div
      className="wenku-cover-art"
      data-testid="wenku-cover-art"
      style={{ background: `${gradientCss(plan.lightGradient)}, ${gradientCss(plan.backgroundGradient)}` }}
    >
      <div
        className="wenku-cover-art__border"
        style={
          {
            ['--wenku-art-border-w' as string]: `${plan.border.width.toFixed(2)}px`,
            ['--wenku-art-border' as string]: argbCss(plan.border.color),
          } as CSSProperties
        }
      />
      <div
        className="wenku-cover-art__icon"
        style={
          {
            left: pct(plan.icon.rect.left, width),
            top: pct(plan.icon.rect.top, height),
            width: pct(plan.icon.rect.right - plan.icon.rect.left, width),
            height: pct(plan.icon.rect.bottom - plan.icon.rect.top, height),
            ['--wenku-art-icon-stroke' as string]: `${plan.icon.strokeWidth.toFixed(2)}px`,
            ['--wenku-art-icon' as string]: argbCss(plan.icon.color),
            ['--wenku-art-icon-radius' as string]: `${plan.icon.radius.toFixed(2)}px`,
          } as CSSProperties
        }
      />
      <div
        className="wenku-cover-art__title"
        data-testid="wenku-cover-art-title"
        style={{
          left: pct(plan.title.translateX, width),
          top: pct(plan.title.translateY, height),
          width: pct(plan.title.widthPx, width),
          fontSize: `${plan.title.textSize.toFixed(2)}px`,
          lineHeight: plan.title.lineSpacingMultiplier,
          color: argbCss(plan.title.color),
        }}
      >
        {plan.title.text}
      </div>
      <div
        className="wenku-cover-art__rule"
        style={
          {
            left: pct(plan.rule.segment.x0, width),
            top: pct(plan.rule.segment.y0, height),
            width: pct(plan.rule.segment.x1 - plan.rule.segment.x0, width),
            ['--wenku-art-rule-w' as string]: `${plan.rule.width.toFixed(2)}px`,
            ['--wenku-art-rule' as string]: argbCss(plan.rule.color),
          } as CSSProperties
        }
      />
      <div
        className="wenku-cover-art__author"
        style={{
          left: pct(plan.author.x, width),
          top: pct(plan.author.y - plan.author.textSize, height),
          fontSize: `${plan.author.textSize.toFixed(2)}px`,
          letterSpacing: `${plan.author.letterSpacing}em`,
          color: argbCss(plan.author.color),
          maxWidth: pct(plan.author.maxWidthPx, width),
        }}
      >
        {plan.author.text}
      </div>
      <div
        className="wenku-cover-art__tag"
        style={{
          left: pct(plan.tag.x, width),
          top: pct(plan.tag.y - plan.tag.textSize, height),
          fontSize: `${plan.tag.textSize.toFixed(2)}px`,
          letterSpacing: `${plan.tag.letterSpacing}em`,
          color: argbCss(plan.tag.color),
        }}
      >
        {plan.tag.text}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
 * 书讯（ArchiveShelf.kt L603-714）
 * ══════════════════════════════════════════════════════════════════════════ */

function ShelfCaption(props: {
  readonly book: ArchiveShelfBook | undefined;
  readonly index: number;
  readonly count: number;
  readonly onPrevious: (() => void) | null;
  readonly onNext: (() => void) | null;
  readonly onOpen: () => void;
}): ReactElement | null {
  if (props.book === undefined) return null;
  const author = props.book.author.trim() === '' ? tr('未知作者') : props.book.author;
  const chapters = props.book.totalChapters ?? 0;
  const meta =
    chapters > 0
      ? `${author} · ${String(Math.min((props.book.currentChapterIndex ?? 0) + 1, chapters))} / ${String(chapters)}`
      : author;
  return (
    <div className="wenku-caption" data-testid="wenku-shelf-caption">
      <button
        type="button"
        className="wenku-caption__open"
        data-testid="wenku-caption-open"
        onClick={props.onOpen}
      >
        <span className="wenku-caption__grow">
          <span className="wenku-caption__title" data-testid="wenku-caption-title">
            {props.book.title}
          </span>
          <span className="wenku-caption__meta" data-testid="wenku-caption-meta">
            {meta}
          </span>
        </span>
        <WenkuIcon symbol="External" size={20} className="wenku-caption__out" />
      </button>
      {props.count > 1 ? (
        <div className="wenku-caption__steps">
          <button
            type="button"
            className="wenku-caption__step"
            aria-label={tr('上一本')}
            data-testid="wenku-caption-prev"
            disabled={props.onPrevious === null}
            onClick={() => props.onPrevious?.()}
          >
            <WenkuIcon symbol="ArrowLeft" size={17} />
          </button>
          <span className="wenku-caption__counter" data-testid="wenku-caption-counter">
            {`${String(props.index + 1).padStart(2, '0')} / ${String(props.count).padStart(2, '0')}`}
          </span>
          <button
            type="button"
            className="wenku-caption__step"
            aria-label={tr('下一本')}
            data-testid="wenku-caption-next"
            disabled={props.onNext === null}
            onClick={() => props.onNext?.()}
          >
            <WenkuIcon symbol="ArrowRight" size={17} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** 中心 x（L303）：外部做飞行起点对齐时用。 */
export function wenkuShelfCentreX(metrics: ShelfMetrics): number {
  return shelfCentreX(metrics);
}
