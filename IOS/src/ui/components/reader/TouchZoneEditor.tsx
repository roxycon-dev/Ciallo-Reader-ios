/**
 * TouchZoneEditor.tsx — line-by-line port of Android
 * `com/example/ui/reader/TouchZoneEditor.kt`
 * (`novel-reader/app/src/main/java/com/example/ui/reader/TouchZoneEditor.kt`, 387 lines / 366 non-blank),
 * plus the data model it is defined against: `com/example/ui/reader/TouchZones.kt`
 * (101 lines — `TouchAction` / `SwipeAction` / `TouchZone` / `hit` / `normalized` /
 * `encode` / `decode` / `swipeGuideSign`).
 *
 * REVIEW-2026-11-16：模型已迁到 **`@core/reader/touchZones`**（唯一实现）——阅读器
 * （`ReaderPage.tsx`）、漫画配置（`comicReaderConfig.ts`）与手势层
 * （`touchZoneGestures.ts`）共用同一份；本文件只保留编辑器 + 对既有 import 路径的
 * 再导出（`export … from '@core/reader/touchZones'`）。此处原有的模型拷贝已删除。
 *
 * Kotlin → TS line map (TouchZoneEditor.kt, **1.6.9** — `novel-reader/app/…`, 449 行)
 * ─────────────────────────────────────────────────────────────────────────────────
 *   L1-48    package + imports                          → React imports; Compose/Android imports SKIPPED
 *   L51-64   `fun TouchZoneEditor(zones, defaults, defaultDistanceDp, comic, vertical,
 *            onSave, onDismiss, resetZones, onRestoreDefault, viewportInWindow,
 *            onPreview, reverse, modeLabel, allowCalibration)`
 *                                                       → `TouchZoneEditorProps` (same names/order)
 *   L65-80   draft / resetRequested / visible / selectedId / selected / range / calibrating /
 *            completed / sample / controlsExpanded / toolsAtTop / trying / geometryOnly /
 *            activeHandle / moving / origin              → `useState` + `useRef` block
 *   L86      `fun edit(zone)`                           → `edit()`
 *   L87      `fun startCalibration()`                   → `startCalibration()`
 *   L88-89   `rememberUpdatedState(onPreview)` + `LaunchedEffect(draft, trying)`
 *            `latestPreview(draft?.takeIf { it.isNotEmpty() }, trying)`
 *                                                       → `previewRef` + `useEffect`（空列表 ⇒ null）
 *   L90      `DisposableEffect(Unit) { onDispose { onPreview(null, false) } }`
 *                                                       → unmount cleanup `useEffect`
 *   L91-97   `BackHandler { trying → false; geometryOnly → false; else onDismiss() }`
 *                                                       → `Escape` keydown listener (Web 无系统返回键)
 *   L98      `dim by animateFloatAsState(if (trying) 0f else .17f, spring(1f, 500f))`
 *                                                       → `.tze__dim` CSS opacity transition (.17 → 0)
 *   L99-108  `BoxWithConstraints` + `viewportInWindow` intersection → `.tze__layer` (`viewport` prop,
 *                                                       same intersect/fallback rule: empty ⇒ full)
 *   L106     `handleInset = 15.dp`                       → `ZONE_HANDLE_INSET_DP`
 *   L108     `Box(background(Color.Black.copy(alpha = dim)))` → `.tze__dim`
 *   L109-115 sibling shield (`awaitEachGesture` consumes every event) → `.tze__shield`
 *                                                       (`touch-action: none`, own stacking layer)
 *   L116-117 viewport offset + size                      → inline `left/top/width/height`
 *   L118-166 zone list: `key(zone.id)`, fill + 3dp white stroke + 1dp accent hairline +
 *            8 `ZoneHandle` grips (`ZoneHandle.entries`, 7dp 半径，横/竖 grip 2.5×1.25),
 *            label overlay (`"${i+1} · ${tap}\n${swipe}"`, 仅选中且 !moving !geometryOnly
 *            !calibrating 时显示, width clamp, scrim@.5, padding SpaceCompact)
 *                                                       → `<ZoneRect/>` + `.tze__zone*` CSS
 *   L167-171 `rememberUpdatedState(visible/selectedId/calibrating/draft/edit)`
 *                                                       → `visibleRef` / `dragRef`（拖拽期不读 render 值）
 *   L174-187 `pointerInput` + `awaitFirstDown`：`hitRadius = 25.dp`，`handle` 取
 *            `ZoneHandle.entries.minByOrNull { distance }?.takeIf { <= hitRadius }`
 *                                                       → `detectHandle()` 返回 `ZoneHandle | null`
 *   L188-194 优先级：measuring → selected 自身；handle → selected；否则 `TouchZone.hit`
 *                                                       → same
 *   L195-221 touch-slop 后才算 `dragged`（移动前不改 selection、不回写 draft）
 *                                                       → `dragRef.dragged`
 *   L212      `sample = delta.getDistance() / pixelDensity` → same
 *   L213-214  `dragTouchZone(target, handle, delta, snapDistance)`，`snapMargin = 9.dp`
 *                                                       → `dragTouchZone()`（共享纯函数）
 *   L222-223 `released && !dragged && !measuring` ⇒ 只改 `selectedId`（**不**展开工具）
 *   L224-230 `released && measuring && sample >= 12f` ⇒ 提交距离 + `completed`
 *   L231-236 `finally`：取消 ⇒ 回滚 draft / 清 sample；始终清 moving / activeHandle
 *                                                       → `handlePointerUp` / `handlePointerCancel`
 *   L240-242 `SwipeCalibrationArt` 仅在 `allowCalibration && swipe == PAGE && calibrating`
 *                                                       → `<SwipeCalibrationArt/>` (SVG)
 *   L245-257 浮动完成条（`geometryOnly || trying`）：`正在真实试读` + `完成调整`|`返回编辑`
 *                                                       → `.tze__done`
 *   L260-263 工具条在 `!geometryOnly && !trying && !moving` 时可见，`BiasAlignment(0, ±1)`
 *                                                       → `.tze__bar--tools` + `.tze__bar--top/bottom`
 *   L268-283 顶部行：关闭（`取消编辑`）/ 标题（`自定义触控分区`）/ 副标题
 *            （`试着用…` | `✓ 已记住…` | `modeLabel` | `原尺寸阅读画面 · …`）/ `保存`
 *                                                       → header in the movable toolbar
 *   L284-298 动作行：`添加分区` (< 64) / `分区动作`|`收起工具` / `试读` / `全屏调整` / `工具移到另一侧`
 *   L299-339 展开控件：`分区 n` / `置顶` / `删除分区` / `点击行为` / `滑动行为`
 *            （切走 PAGE ⇒ `distanceDp = null`，且**不再**自动开始校准）/ 距离文案 + 滑杆
 *            （仅 `distanceDp != null`）/ `校准滑动` + `使用默认距离`|`手动调整` / 说明文案 /
 *            `重置当前模式`
 *   L340-345 收起时的范围行（`calibrating || distanceDp != null` 才出现）+ `手动调整`|`重新校准`
 *                                                       → `.tze__row` / `.tze__range-row`
 *   L353-365 `ActionChoices(items, selected, label, choose)` — `FlowRow` of `FilterChip`
 *                                                       → `ActionChoices` using the shared `CategoryPill`
 *   L369-449 `SwipeCalibrationArt` Canvas                → `SwipeCalibrationArt` (SVG, same geometry)
 *
 * ── Persistence keys (Kotlin `NovelTouchZoneStore`, TouchZones.kt L64-70) ──────────
 *   SharedPreferences name `reader_touch_zones_v1`, key `novel`, JSON array of ≤ 64 zones,
 *   each `{id,l,t,r,b,tap,swipe,distance?}`. Exported as `TOUCH_ZONE_PREFS` with
 *   `encodeZones()` / `decodeZones()` so the caller owns the store — this file writes none.
 *
 * ── Unit convention ──────────────────────────────────────────────────────────────
 *   Android 用 dp 判定阈值、用 px 布局；Web 直接使用 CSS px。1x 基准下 1 CSS px ≙ 1 dp，
 *   于是 `DesignTokens.*.toPx()` 的换算退化为恒等（`density == 1`）。所有阈值
 *   （15 = 手柄内缩、25 = 手柄命中半径、9 = 吸附边距、22 = 范围端点、12 = 最短距离、
 *   360 = 最长距离、8% = 最小边长、64 = 分区上限）与 Kotlin 1.6.9 完全一致。
 *
 * ── Adaptations ────────────────────────────────────────────────────────────────
 *  * `Canvas` 手绘 → DOM（区域框、手柄）+ SVG（校准示意）。几何公式、线宽（3dp / 1dp）、
 *    圆角 10dp、配色 alpha 与 Kotlin 逐项相同。
 *  * `animateFloatAsState` 的 `zoneCreation` / `zoneSelection` spring → CSS
 *    （`tze-knob-in` 430ms、`background-color` 220ms）；`reduceMotion` 时全部关闭。
 *  * `haptics.performHapticFeedback(TextHandleMove)` → 无 Web 等价物，改为完成时的视觉闪烁
 *    （Kotlin 同一分支的 `flash` 圈 / `success` 圈），不伪造振动 API 调用。
 *  * `BackHandler` → `Escape` 键，三档与 Kotlin L91-97 相同（试读 → 全屏调整 → 关闭）。
 *  * `viewportInWindow` 用 `positionInWindow()` 求交集 → 由 `viewport` prop 直接给出同一个矩形，
 *    宽或高 ≤ 0 时回退整屏（同 L102-103）。
 *  * `LiquidSlider` → 原生 `<input type="range">`，值域 12…360、步长 1dp（显示 `roundToInt`）。
 *  * `PullOutTextButton` / `PullOutIconButton` → 共享 `AppButton` / `AppIconButton`；
 *    `FilterChip` → 共享 `CategoryPill`（同 32dp 胶囊、选中态主色）。
 *  * 未移植：`Modifier.safeDrawingPadding()`（Web 用 `env(safe-area-inset-*)`）、
 *    `Modifier.acrylicPanel` 的 GPU 图层（CSS `backdrop-filter` + Kotlin 1.6.9 的 .97 alpha）、
 *    `PullOutVisibility` 的高度动画（CSS `grid-template-rows` 过渡）。
 */

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { AppButton } from '@ui/components/AppButton';
import { AppIconButton } from '@ui/components/CustomButtons';
import { CategoryPill } from '@ui/components/Chips';
import { withAlpha } from '@core/glass/color';
import '../../../styles/touchZoneEditor.css';

/* ══════════════════════════════════════════════════════════════════════════════
   Model — 唯一实现在 @core/reader/touchZones（TouchZones.kt 的逐行移植）
   ══════════════════════════════════════════════════════════════════════════════ */

/**
 * 模型（`TouchAction` / `SwipeAction` / `TouchZone` / `contains` / `normalized` /
 * `json` / `encode` / `decode` / `hit` / `swipeGuideSign`）已迁到
 * `@core/reader/touchZones` —— 阅读器（`ReaderPage.tsx`）、漫画配置
 * （`comicReaderConfig.ts`）与手势层（`touchZoneGestures.ts`）共用同一份实现，
 * 这里**不再保留第二份**。
 *
 * 下面的 import 供本文件内部使用；`export … from` 保证既有调用点
 * （`tests/unit/newSettingsScreens.test.tsx` 等从
 * `@ui/components/reader/TouchZoneEditor` 取模型的写法）继续可用。
 */
import {
  MAX_DISTANCE_DP,
  MIN_DISTANCE_DP,
  SWIPE_ACTIONS,
  SWIPE_ACTION_LABELS,
  TOUCH_ACTIONS,
  TOUCH_ACTION_LABELS,
  TOUCH_ZONE_PREFS,
  ZONE_HANDLES,
  ZONE_HANDLE_AXES,
  createTouchZone,
  dragTouchZone,
  makeUuid,
  normalizeZone,
  swipeGuideSign,
  zoneContains,
  zoneHandlePoint,
  zoneHit,
  type TouchAction,
  type TouchZone,
  type TouchZoneConfig,
  type ZoneHandle,
} from '@core/reader/touchZones';
import { tr } from '@core/i18n';

export type { SwipeAction, TouchAction, TouchZone, TouchZoneConfig } from '@core/reader/touchZones';
export {
  MAX_DISTANCE_DP,
  MIN_DISTANCE_DP,
  MIN_ZONE_EDGE,
  SWIPE_ACTIONS,
  SWIPE_ACTION_LABELS,
  TOUCH_ACTIONS,
  TOUCH_ACTION_LABELS,
  TOUCH_ZONE_PREFS,
  ZONE_HANDLES,
  applyZoneDrag,
  createTouchZone,
  decodeZones,
  dragTouchZone,
  encodeZones,
  makeUuid,
  normalizeTouchZones,
  normalizeZone,
  swipeGuideSign,
  touchZoneJson,
  zoneContains,
  zoneHandlePoint,
  zoneHit,
  zoneTapAction,
} from '@core/reader/touchZones';

/** Kotlin `Float.coerceIn(min, max)` —— 编辑器内部夹紧（模型侧同名函数未导出）。 */
function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/* ══════════════════════════════════════════════════════════════════════════════
   DesignTokens (ui/design/DesignTokens.kt) — the reader-chrome subset this file uses
   ══════════════════════════════════════════════════════════════════════════════ */

const HAIRLINE = 1; // DesignTokens.Hairline
const STROKE_STRONG = 3; // DesignTokens.StrokeStrong
const SPACE_XS = 4; // DesignTokens.SpaceXs
const SPACE_COMPACT = 6; // DesignTokens.SpaceCompact
const SPACE_SM = 8; // DesignTokens.SpaceSm
const CARD_ELEVATION = 2; // DesignTokens.CardElevation
const TYPE_CAPTION = 12; // DesignTokens.TypeCaption
/** Kotlin L106 `handleInset = with(density) { 15.dp.toPx() }` — 手柄向框内收缩的像素数。 */
export const ZONE_HANDLE_INSET_DP = 15;
/** Kotlin L176 `hitRadius = 25.dp.toPx()` — 手柄命中半径（大于角点绘制半径）。 */
const ZONE_HANDLE_HIT_RADIUS = 25;
/** Kotlin L177 `snapMargin = 9.dp.toPx()` — 拖到 9dp 内吸附到 0 / 1。 */
const ZONE_SNAP_MARGIN = 9;
/** Kotlin L139-143 `outer = 7.dp.toPx()` — 手柄绘制半径基数。 */
const ZONE_GRIP_RADIUS = 7;
const CALIBRATION_MIN_SAMPLE = 12; // L224 `sample >= 12f`
const TAP_SLOP_PX = 8; // `viewConfiguration.touchSlop`
const LABEL_OFFSET_DP = 80; // L162 `-80f * pixelDensity`
const LABEL_MIN_TOP_DP = 12; // L162 `+12f * pixelDensity`
const LABEL_MIN_WIDTH_DP = 120; // L157 `max(120f * pixelDensity, …)`

/* ══════════════════════════════════════════════════════════════════════════════
   Props
   ══════════════════════════════════════════════════════════════════════════════ */

export interface TouchZoneEditorProps {
  /** Kotlin `zones: List<TouchZone>?` — persisted value (`null` = never customised). */
  zones: TouchZoneConfig;
  /** Kotlin `defaults: List<TouchZone>`. */
  defaults: readonly TouchZone[];
  /** Kotlin `defaultDistanceDp: Float` — the reader's own threshold. */
  defaultDistanceDp: number;
  /** Kotlin `comic: Boolean = false` — hides `听书`. */
  comic?: boolean;
  /** Kotlin `vertical: Boolean = false` — vertical swipe axis. */
  vertical?: boolean;
  /** Kotlin `onSave: (List<TouchZone>?) -> Unit`. */
  onSave: (zones: TouchZoneConfig) => void;
  /** Kotlin `onDismiss: () -> Unit`. */
  onDismiss: () => void;
  /** Kotlin `resetZones: List<TouchZone> = defaults`. */
  resetZones?: readonly TouchZone[];
  /** Kotlin `onRestoreDefault: () -> Unit = {}`. */
  onRestoreDefault?: () => void;
  /** Kotlin `onPreview: (List<TouchZone>?, Boolean) -> Unit = { _, _ -> }`. */
  onPreview?: (zones: TouchZoneConfig, trying: boolean) => void;
  /** Kotlin `reverse: Boolean = false` — RTL guide direction. */
  reverse?: boolean;
  /** Kotlin `viewportInWindow: Rect?` — CSS px rect of the real reader viewport. */
  viewport?: { left: number; top: number; width: number; height: number } | null;
  /** Test seam for `UUID.randomUUID()`. */
  makeZoneId?: () => string;
  /** Theme accents (Kotlin `MaterialTheme.colorScheme`). */
  primary?: string;
  secondary?: string;
  surface?: string;
  /** Kotlin `LocalReduceMotion.current` — disables the guide loop. */
  reduceMotion?: boolean;
  /** Kotlin 1.6.9 `modeLabel: String? = null` — replaces the resting subtitle when set. */
  modeLabel?: string | null;
  /** Kotlin 1.6.9 `allowCalibration: Boolean = true` — hides the distance controls when off. */
  allowCalibration?: boolean;
}

/** The value `onPreview` reports when the editor closes (Kotlin L90). */
export const PREVIEW_NONE: TouchZoneConfig = null;

/* ══════════════════════════════════════════════════════════════════════════════
   TouchZoneEditor — Kotlin L51-349
   ══════════════════════════════════════════════════════════════════════════════ */

export function TouchZoneEditor(props: TouchZoneEditorProps): ReactElement {
  const primary = props.primary ?? '#059669';
  const secondary = props.secondary ?? '#10B981';
  const surface = props.surface ?? '#FFFFFF';
  const reduceMotion = props.reduceMotion === true;
  const resetZones = props.resetZones ?? props.defaults;
  const allowCalibration = props.allowCalibration !== false;

  // Kotlin L65-80
  const [draft, setDraft] = useState<TouchZoneConfig>(props.zones);
  const [resetRequested, setResetRequested] = useState(false);
  const visible: readonly TouchZone[] = draft ?? (resetRequested ? resetZones : props.defaults);
  const [selectedId, setSelectedId] = useState<string | null>(visible[0]?.id ?? null);
  const selected = visible.find((zone) => zone.id === selectedId) ?? null;
  const range = selected?.distanceDp ?? props.defaultDistanceDp;
  const [calibrating, setCalibrating] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [sample, setSample] = useState(0);
  const [controlsExpanded, setControlsExpanded] = useState(false);
  const [toolsAtTop, setToolsAtTop] = useState(false);
  const [trying, setTrying] = useState(false);
  // Kotlin L77 `geometryOnly` — 全屏调整：只留真实画面与一条「完成调整」浮条。
  const [geometryOnly, setGeometryOnly] = useState(false);
  // Kotlin L79 `moving` — true between touch-slop and release; hides labels and the tool bar.
  const [moving, setMoving] = useState(false);
  const [layerSize, setLayerSize] = useState({ width: 0, height: 0 });

  const layerRef = useRef<HTMLDivElement | null>(null);
  const sampleRef = useRef(0);
  const dragRef = useRef<{
    zone: TouchZone;
    handle: ZoneHandle | null;
    pointerId: number;
    clientX: number;
    clientY: number;
    measuring: boolean;
    dragged: boolean;
    multi: boolean;
    draftBeforeDrag: TouchZoneConfig;
  } | null>(null);
  const pointersRef = useRef<Set<number>>(new Set<number>());

  // Kotlin L88 `rememberUpdatedState(onPreview)` / L91 `onDismiss` captured by the handler.
  const previewRef = useRef(props.onPreview);
  const dismissRef = useRef(props.onDismiss);
  useEffect(() => {
    previewRef.current = props.onPreview;
    dismissRef.current = props.onDismiss;
  });

  // Kotlin L86 `fun edit(zone)` — `visible.map { if (it.id == zone.id) zone.normalized() else it }`.
  const edit = (zone: TouchZone): void => {
    setDraft(visible.map((item) => (item.id === zone.id ? normalizeZone(zone) : item)));
  };

  // Kotlin L87 `fun startCalibration()`.
  const startCalibration = (): void => {
    setTrying(false);
    setCalibrating(true);
    setCompleted(false);
    setSample(0);
    sampleRef.current = 0;
    setControlsExpanded(false);
  };

  // Kotlin L89 `LaunchedEffect(draft, trying) { latestPreview(draft?.takeIf { it.isNotEmpty() }, trying) }`
  // —— 注意 1.6.9 **去掉了** `resetRequested`：重置后 draft 已为 null，预览即「无自定义区」。
  // 空列表同样按 null 预览（`takeIf { it.isNotEmpty() }`），否则调用方会收到一个
  // 「有自定义区但一条都没有」的非法配置。
  useEffect(() => {
    previewRef.current?.(draft !== null && draft.length === 0 ? null : draft, trying);
  }, [draft, trying]);

  // Kotlin L90 `DisposableEffect(Unit) { onDispose { onPreview(null, false) } }`
  useEffect(() => {
    return () => {
      previewRef.current?.(null, false);
    };
  }, []);

  // Kotlin L91-97 `BackHandler { when { trying -> …; geometryOnly -> …; else -> onDismiss() } }`
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Kotlin L91-97 `when { trying -> …; geometryOnly -> …; else -> onDismiss() }`
      if (trying) setTrying(false);
      else if (geometryOnly) setGeometryOnly(false);
      else dismissRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [trying, geometryOnly]);

  // Kotlin L99 `onGloballyPositioned { origin = it.positionInWindow() }` → the layer is the
  // coordinate origin here, so only its size is needed (for the calibration art + label clamp).
  useEffect(() => {
    const element = layerRef.current;
    if (element === null) return undefined;
    const measure = (): void => {
      const rect = element.getBoundingClientRect();
      setLayerSize({ width: rect.width, height: rect.height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [trying]);

  /** Kotlin L86 `edit()` addressed by id — the drag path edits a captured `target`. */
  const editZoneById = (id: string, next: TouchZone): void => {
    setDraft(visible.map((item) => (item.id === id ? normalizeZone(next) : item)));
  };

  /**
   * Kotlin L185-187 — the nearest of the eight `ZoneHandle.entries`, kept only when it is
   * within `hitRadius` (25dp). Handles are inset 15dp **into** the rectangle so an
   * edge-hugging zone still has grabbable grips instead of knobs half off the viewport.
   */
  const detectHandle = (
    zone: TouchZone,
    pointX: number,
    pointY: number,
    width: number,
    height: number,
  ): ZoneHandle | null => {
    let best: ZoneHandle | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const handle of ZONE_HANDLES) {
      const point = zoneHandlePoint(handle, zone, { width, height }, ZONE_HANDLE_INSET_DP);
      const distance = Math.hypot(point.x - pointX, point.y - pointY);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = handle;
      }
    }
    // Kotlin `.takeIf { it.second <= hitRadius }`
    return bestDistance <= ZONE_HANDLE_HIT_RADIUS ? best : null;
  };

  /** Kotlin L174-176 `hitRadius` / `snapMargin` / `snapDistance`（比例化吸附边距）。 */
  const snapDistance = (width: number, height: number): { x: number; y: number } => ({
    x: ZONE_SNAP_MARGIN / Math.max(width, 1),
    y: ZONE_SNAP_MARGIN / Math.max(height, 1),
  });

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    pointersRef.current.add(event.pointerId);
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const localX = event.clientX - rect.left;
    const localY = event.clientY - rect.top;
    const x = localX / rect.width;
    const y = localY / rect.height;
    const previousSelected = selectedId;
    const selectedAtDown = visible.find((zone) => zone.id === previousSelected) ?? null;
    // Kotlin L184-187 — while calibrating (or with no selection) no handle can be grabbed.
    const handle =
      calibrating || selectedAtDown === null
        ? null
        : detectHandle(selectedAtDown, localX, localY, rect.width, rect.height);
    // Kotlin L190-194 — measuring wins, then the grabbed handle's own zone, then the stack.
    const target = calibrating
      ? (selectedAtDown !== null && zoneContains(selectedAtDown, x, y) ? selectedAtDown : null)
      : handle !== null
        ? selectedAtDown
        : zoneHit(visible, x, y);
    if (target === null) {
      dragRef.current = null;
      return;
    }
    dragRef.current = {
      zone: target,
      handle,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      measuring: calibrating,
      dragged: false,
      multi: false,
      draftBeforeDrag: draft,
    };
    if (typeof element.setPointerCapture === 'function') {
      element.setPointerCapture(event.pointerId);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    if (pointersRef.current.size > 1) drag.multi = true;
    if (drag.multi) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxPx = event.clientX - drag.clientX;
    const dyPx = event.clientY - drag.clientY;
    // Kotlin L202-209 — nothing is committed, and the selection does not move, until the
    // finger has actually travelled past touch slop.
    if (!drag.dragged) {
      if (Math.hypot(dxPx, dyPx) <= TAP_SLOP_PX) return;
      drag.dragged = true;
      setSelectedId(drag.zone.id);
      // Kotlin L205 `moving = !measuring` — labels and the tool bar stand down while dragging.
      setMoving(!drag.measuring);
      if (!drag.measuring && drag.handle === null) setCompleted(false);
    }
    const dx = dxPx / rect.width;
    const dy = dyPx / rect.height;
    if (drag.measuring) {
      // Kotlin L212 `sample = delta.getDistance() / pixelDensity`
      const next = Math.hypot(dxPx, dyPx);
      sampleRef.current = next;
      setSample(next);
      return;
    }
    // Kotlin L213-214 `dragTouchZone(target, handle, delta, snapDistance)` — one shared rule
    // for whole-zone moves and single-edge resizes (with 9dp edge snapping).
    editZoneById(drag.zone.id, dragTouchZone(drag.zone, drag.handle, { x: dx, y: dy }, snapDistance(rect.width, rect.height)));
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    pointersRef.current.delete(event.pointerId);
    const drag = dragRef.current;
    dragRef.current = null;
    // Kotlin L234-235 `finally { moving = false; activeHandle = null }`.
    setMoving(false);
    if (drag === null) return;
    if (drag.measuring) {
      // Kotlin L224-230 — commit the measured trip, then leave calibration mode.
      const measured = sampleRef.current;
      if (!drag.multi && drag.dragged && measured >= CALIBRATION_MIN_SAMPLE) {
        editZoneById(drag.zone.id, {
          ...drag.zone,
          distanceDp: clamp(measured, MIN_DISTANCE_DP, MAX_DISTANCE_DP),
        });
        setCalibrating(false);
        setCompleted(true);
      }
      return;
    }
    // Kotlin L222-223 — a release without movement only re-selects; it does NOT open the tool
    // panel (`selectedId = target.id` is the whole branch).
    if (!drag.multi && !drag.dragged) setSelectedId(drag.zone.id);
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>): void => {
    pointersRef.current.delete(event.pointerId);
    const drag = dragRef.current;
    dragRef.current = null;
    // Kotlin L231-236 `finally` — a cancelled drag rolls the draft back; a cancelled
    // measurement just clears the sample.
    if (drag !== null && drag.dragged && !drag.measuring) setDraft(drag.draftBeforeDrag);
    setMoving(false);
    sampleRef.current = 0;
    setSample(0);
  };

  const save = (): void => {
    previewRef.current?.(null, false);
    if (resetRequested) props.onRestoreDefault?.();
    props.onSave(draft);
    props.onDismiss();
  };

  /** Kotlin L285-291 — add, select, open the tool panel (no calibration). */
  const addZone = (): void => {
    const id = (props.makeZoneId ?? makeUuid)();
    const added = createTouchZone(id);
    setDraft([...visible, added]);
    setSelectedId(added.id);
    setCalibrating(false);
    setControlsExpanded(true);
  };

  const subtitle = calibrating
    ? tr('试着用自己最舒适的方式滑动一页')
    : completed
      ? tr('✓ 已记住你的手势 · 可继续微调')
      : props.modeLabel ?? tr('原尺寸阅读画面 · 拖动移动 / 四角缩放');
  const layerStyle: CSSProperties =
    props.viewport === null || props.viewport === undefined
      ? {}
      : {
          left: props.viewport.left,
          top: props.viewport.top,
          width: props.viewport.width,
          height: props.viewport.height,
        };
  const themeVars = {
    '--tze-primary': primary,
    '--tze-secondary': secondary,
    '--tze-surface': surface,
  } as CSSProperties;

  return (
    <div className="tze" role="dialog" aria-modal="true" aria-label={tr('自定义触控分区')} style={themeVars}>
      {/* Kotlin L92 `Box(background(Color.Black.copy(alpha = dim)))` */}
      <div
        className="tze__dim"
        style={{ opacity: trying ? 0 : 0.17 }}
        aria-hidden="true"
        data-testid="tze_dim"
      />

      {trying ? null : (
        <>
          {/* Kotlin L93-99 — sibling shield; never an ancestor gesture interceptor. */}
          <div className="tze__shield" aria-hidden="true" />
          <div
            ref={layerRef}
            className="tze__layer"
            style={layerStyle}
            role="group"
            aria-label={tr('真实阅读区域：拖动区域移动，四角缩放；校准时在选中区域滑动')}
            data-testid="tze_layer"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
            {visible.map((zone, index) => (
              <ZoneRect
                key={zone.id}
                zone={zone}
                index={index}
                active={zone.id === selectedId}
                primary={primary}
                surface={surface}
                reduceMotion={reduceMotion}
                calibrating={calibrating}
                geometryOnly={geometryOnly}
                moving={moving}
                width={layerSize.width}
                height={layerSize.height}
              />
            ))}
            {/* Kotlin L240-242 — only while calibrating; the resting rail is drawn by `ZoneRect`'s
                range endpoint through `SwipeCalibrationArt`… which Kotlin gates the same way. */}
            {allowCalibration && selected !== null && selected.swipe === 'PAGE' && calibrating ? (
              <SwipeCalibrationArt
                zone={selected}
                distance={range}
                vertical={props.vertical === true}
                width={layerSize.width}
                height={layerSize.height}
                guiding={calibrating}
                complete={completed}
                sample={sample}
                reverse={props.reverse === true}
                reduceMotion={reduceMotion}
                primary={primary}
                secondary={secondary}
                surface={surface}
              />
            ) : null}
          </div>
        </>
      )}

      {/* Kotlin L245-257 — floating 「完成调整」 chip; the only chrome in full-screen adjust mode. */}
      {geometryOnly || trying ? (
        <div className="tze__done">
          <div className="tze__done-panel">
            {trying ? <p className="tze__done-caption">{tr('正在真实试读')}</p> : null}
            <AppButton
              size="sm"
              variant="tertiary"
              onClick={() => {
                if (trying) setTrying(false);
                else setGeometryOnly(false);
              }}
            >
              {trying ? tr('返回编辑') : tr('完成调整')}
            </AppButton>
          </div>
        </div>
      ) : null}

      {/* Kotlin L260-345 — title, save, actions, and zone settings move as one panel. */}
      {trying || geometryOnly || moving ? null : (
        <div className={`tze__bar tze__bar--tools ${toolsAtTop ? 'tze__bar--top' : 'tze__bar--bottom'}`}>
          <div className="tze__bar-row">
            <AppIconButton onClick={props.onDismiss} className="tze__close">
              <span className="tze__sr-only">{tr('取消编辑')}</span>
              <CloseIcon />
            </AppIconButton>
            <div className="tze__bar-titles">
              <p className="tze__bar-title">{tr('自定义触控分区')}</p>
              <p className="tze__bar-subtitle">{subtitle}</p>
            </div>
            <AppButton variant="tertiary" size="sm" onClick={save}>
              {tr('保存')}
            </AppButton>
          </div>
          <div className="tze__bar-row tze__bar-row--actions">
            <AppButton
              size="sm"
              variant="secondary"
              disabled={visible.length >= TOUCH_ZONE_PREFS.maxZones}
              onClick={addZone}
            >
              {tr('添加分区')}
            </AppButton>
            <AppButton
              size="sm"
              variant="secondary"
              onClick={() => {
                setControlsExpanded(!controlsExpanded);
              }}
            >
              {controlsExpanded ? tr('收起工具') : tr('分区动作')}
            </AppButton>
            <AppButton
              size="sm"
              variant="secondary"
              onClick={() => {
                setCalibrating(false);
                setControlsExpanded(false);
                setTrying(true);
              }}
            >
              {tr('试读')}
            </AppButton>
            <AppIconButton
              onClick={() => {
                setCalibrating(false);
                setGeometryOnly(true);
              }}
              className="tze__expand"
            >
              <span className="tze__sr-only">{tr('全屏调整')}</span>
              <OpenInFullIcon />
            </AppIconButton>
            <AppIconButton
              onClick={() => {
                setToolsAtTop(!toolsAtTop);
              }}
              className="tze__swap"
            >
              <span className="tze__sr-only">{tr('工具移到另一侧')}</span>
              {toolsAtTop ? <VerticalAlignBottomIcon /> : <VerticalAlignTopIcon />}
            </AppIconButton>
          </div>

          {/* Kotlin L258 `PullOutVisibility(visible = controlsExpanded)`：收起时不可聚焦、不可读屏，
              但仍然保留在 DOM 里，让 `grid-template-rows` 的展开/收起有内容可动画。 */}
          <div
            className={controlsExpanded ? 'tze__controls tze__controls--open' : 'tze__controls'}
            inert={!controlsExpanded}
            aria-hidden={!controlsExpanded}
          >
            <div className="tze__controls-inner">
              {selected !== null ? (
                <>
                  <div className="tze__row">
                    <span className="tze__section-title">
                      分区 {visible.findIndex((zone) => zone.id === selected.id) + 1}
                    </span>
                    <AppButton
                      size="sm"
                      variant="tertiary"
                      onClick={() => {
                        setDraft([
                          ...visible.filter((zone) => zone.id !== selected.id),
                          selected,
                        ]);
                      }}
                    >
                      {tr('置顶')}
                    </AppButton>
                    <AppIconButton
                      onClick={() => {
                        const next = visible.filter((zone) => zone.id !== selected.id);
                        setDraft(next);
                        setSelectedId(next[next.length - 1]?.id ?? null);
                        setCalibrating(false);
                      }}
                      className="tze__delete"
                    >
                      <span className="tze__sr-only">{tr('删除分区')}</span>
                      <DeleteIcon />
                    </AppIconButton>
                  </div>

                  <p className="tze__label">{tr('点击行为')}</p>
                  <ActionChoices
                    items={TOUCH_ACTIONS.filter(
                      (action) => props.comic !== true || action !== 'LISTEN',
                    )}
                    selected={selected.tap}
                    labelOf={(action) => TOUCH_ACTION_LABELS[action]}
                    onChoose={(action) => {
                      edit({ ...selected, tap: action });
                    }}
                  />

                  <p className="tze__label">{tr('滑动行为')}</p>
                  <ActionChoices
                    items={SWIPE_ACTIONS}
                    selected={selected.swipe}
                    labelOf={(action) => SWIPE_ACTION_LABELS[action]}
                    onChoose={(action) => {
                      // Kotlin L315-318 — leaving PAGE drops the custom distance instead of
                      // keeping a stale threshold, and never starts a calibration by itself.
                      edit({
                        ...selected,
                        swipe: action,
                        distanceDp: action === 'PAGE' ? selected.distanceDp : null,
                      });
                      setCalibrating(false);
                      setCompleted(false);
                    }}
                  />

                  {allowCalibration && selected.swipe === 'PAGE' ? (
                    <>
                      {/* Kotlin L320-324 — the caption and the slider only exist once a custom
                          distance does; otherwise the row below offers calibration. */}
                      {selected.distanceDp !== null ? (
                        <>
                          <p className="tze__range-caption" data-testid="tze_range_caption">
                            {`触发距离 ${String(Math.round(range))} dp`}
                          </p>
                          <div className="tze__range-track">
                            <span
                              className="tze__range-fill"
                              aria-hidden="true"
                              style={{
                                width: `${String(
                                  ((clamp(range, MIN_DISTANCE_DP, MAX_DISTANCE_DP) - MIN_DISTANCE_DP) /
                                    (MAX_DISTANCE_DP - MIN_DISTANCE_DP)) *
                                    100,
                                )}%`,
                              }}
                            />
                            <input
                              className="tze__range"
                              type="range"
                              min={MIN_DISTANCE_DP}
                              max={MAX_DISTANCE_DP}
                              step={1}
                              value={clamp(range, MIN_DISTANCE_DP, MAX_DISTANCE_DP)}
                              aria-label="触发距离"
                              aria-valuetext={`${String(Math.round(range))} dp`}
                              onChange={(event) => {
                                edit({
                                  ...selected,
                                  distanceDp: Number(event.currentTarget.value),
                                });
                                setCompleted(false);
                              }}
                            />
                          </div>
                        </>
                      ) : null}
                      <div className="tze__row tze__range-buttons">
                        <AppButton size="sm" variant="tertiary" onClick={startCalibration}>
                          {tr('校准滑动')}
                        </AppButton>
                        {selected.distanceDp !== null ? (
                          <AppButton
                            size="sm"
                            variant="tertiary"
                            onClick={() => {
                              // Kotlin L327-328 `edit(selected.copy(distanceDp = null))`
                              edit({ ...selected, distanceDp: null });
                              setCompleted(false);
                            }}
                          >
                            {tr('使用默认距离')}
                          </AppButton>
                        ) : (
                          <AppButton
                            size="sm"
                            variant="tertiary"
                            onClick={() => {
                              // Kotlin L329-330 — seed the slider from the reader's own value.
                              edit({
                                ...selected,
                                distanceDp: clamp(
                                  range,
                                  MIN_DISTANCE_DP,
                                  MAX_DISTANCE_DP,
                                ),
                              });
                            }}
                          >
                            {tr('手动调整')}
                          </AppButton>
                        )}
                      </div>
                      <p className="tze__hint">
                        {tr('仅调整快速翻页的完成距离；慢速拖角、卷起与回退保持原样，滑动不限方向。')}
                      </p>
                    </>
                  ) : null}
                </>
              ) : null}

              <p className="tze__hint">
                {tr('拖动分区移动，拉动边或角缩放。空白处沿用当前模式的手势。')}
              </p>
              <AppButton
                size="sm"
                variant="tertiary"
                onClick={() => {
                  setDraft(null);
                  setResetRequested(true);
                  setSelectedId(resetZones[0]?.id ?? null);
                  setCalibrating(false);
                  setCompleted(false);
                }}
              >
                {tr('重置当前模式')}
              </AppButton>
            </div>
          </div>

          {/* Kotlin L340-345 — only while calibrating or after a custom distance exists. */}
          {!controlsExpanded &&
          allowCalibration &&
          selected !== null &&
          selected.swipe === 'PAGE' &&
          (calibrating || selected.distanceDp !== null) ? (
            <div className="tze__row tze__range-row">
              <span className="tze__range-caption tze__range-caption--row">
                {calibrating && sample >= CALIBRATION_MIN_SAMPLE
                  ? `本次 ${String(Math.round(sample))} dp`
                  : selected.distanceDp === null
                    ? tr('原有判定 · 可拖动范围条端点')
                    : `触发距离 ${String(Math.round(range))} dp`}
              </span>
              <AppButton
                size="sm"
                variant="tertiary"
                onClick={() => {
                  if (calibrating) setCalibrating(false);
                  else startCalibration();
                }}
              >
                {calibrating ? tr('手动调整') : tr('重新校准')}
              </AppButton>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/* ── Kotlin L297-303 `ActionChoices` — FlowRow of FilterChips. ── */
function ActionChoices<T extends string>(props: {
  items: readonly T[];
  selected: T;
  labelOf: (item: T) => string;
  onChoose: (item: T) => void;
}): ReactElement {
  return (
    <div className="tze__choices">
      {props.items.map((item) => (
        <CategoryPill
          key={item}
          label={props.labelOf(item)}
          selected={item === props.selected}
          onClick={() => {
            props.onChoose(item);
          }}
        />
      ))}
    </div>
  );
}

/* ── Kotlin L102-132 — zone rectangle (fill + 3dp white stroke + 1dp accent hairline),
       4 corner knobs, and the two-line label overlay. ── */
function ZoneRect(props: {
  zone: TouchZone;
  index: number;
  active: boolean;
  primary: string;
  surface: string;
  reduceMotion: boolean;
  /** Kotlin L135 `!calibrating` — grips disappear while measuring a swipe. */
  calibrating: boolean;
  /** Kotlin L158 `!geometryOnly` — full-screen adjust hides the labels. */
  geometryOnly: boolean;
  /** Kotlin L158 `!moving` — labels stand down while the finger is down and moving. */
  moving: boolean;
  width: number;
  height: number;
}): ReactElement {
  const { zone, active } = props;
  const label = `${String(props.index + 1)} · ${TOUCH_ACTION_LABELS[zone.tap]}\n${SWIPE_ACTION_LABELS[zone.swipe]}`;
  const zoneWidthPx = (zone.right - zone.left) * props.width;
  // Kotlin L157 `max(120f * density, min(viewport.width * .8f, (r-l) * viewport.width - 16f * density))`
  const labelWidth = Math.max(LABEL_MIN_WIDTH_DP, Math.min(props.width * 0.8, zoneWidthPx - 16));
  const centerX = ((zone.left + zone.right) / 2) * props.width;
  const labelLeft = Math.min(
    Math.max(centerX - labelWidth / 2, 0),
    Math.max(props.width - labelWidth, 0),
  );
  // Kotlin L162 `((t+b)*.5*viewport.height) - 80dp`, floored at `t*viewport.height + 12dp`
  const centerY = ((zone.top + zone.bottom) / 2) * props.height;
  const labelTop = Math.max(zone.top * props.height + LABEL_MIN_TOP_DP, centerY - LABEL_OFFSET_DP);
  // Kotlin L136-136 `if (active > .01f && !calibrating)` — all eight handles, inset 15dp.
  const showGrips = active && !props.calibrating && props.width > 0 && props.height > 0;

  return (
    <>
      <div
        className={active ? 'tze__zone tze__zone--active' : 'tze__zone'}
        style={{
          left: `${String(zone.left * 100)}%`,
          top: `${String(zone.top * 100)}%`,
          width: `${String((zone.right - zone.left) * 100)}%`,
          height: `${String((zone.bottom - zone.top) * 100)}%`,
          // Kotlin L132 `.025f + active * .065f`
          background: withAlpha(props.primary, 0.025 + (active ? 0.065 : 0)),
          borderColor: withAlpha('#FFFFFF', 0.42),
          borderWidth: STROKE_STRONG,
          // Kotlin L134 `primary@(.5f + active * .5f)` hairline, inside the 3dp white ring
          boxShadow: `inset 0 0 0 ${String(HAIRLINE)}px ${withAlpha(props.primary, active ? 1 : 0.5)}`,
          transition: props.reduceMotion ? 'none' : undefined,
        }}
        data-testid={`tze_zone_${String(props.index)}`}
        aria-hidden="true"
      />
      {showGrips
        ? ZONE_HANDLES.map((handle) => {
            const point = zoneHandlePoint(
              handle,
              zone,
              { width: props.width, height: props.height },
              ZONE_HANDLE_INSET_DP,
            );
            const [directionX, directionY] = ZONE_HANDLE_AXES[handle];
            // Kotlin L139-148 — edge handles are 2.5×1.25 pills along that edge; corners are dots.
            const outer = ZONE_GRIP_RADIUS;
            const edge = directionX === 0 || directionY === 0;
            const horizontal = directionX === 0;
            const width = edge ? (horizontal ? outer * 2.5 : outer * 1.25) : outer * 2;
            const height = edge ? (horizontal ? outer * 1.25 : outer * 2.5) : outer * 2;
            return (
              <span
                key={`grip-${handle}`}
                className={edge ? 'tze__grip tze__grip--edge' : 'tze__grip'}
                aria-hidden="true"
                data-handle={handle}
                style={{
                  left: point.x,
                  top: point.y,
                  width,
                  height,
                  background: props.surface,
                  borderColor: props.primary,
                  borderWidth: 1.5,
                  borderRadius: edge ? outer : '999px',
                }}
              >
                {edge ? null : (
                  <span className="tze__grip-core" style={{ background: props.primary }} />
                )}
              </span>
            );
          })
        : null}
      {/* Kotlin L158-165 — `selectedLayer && !moving && !geometryOnly && !calibrating`.
          Before the first measurement the layer has no size and the overlay is simply
          invisible, never removed (that would flash the label away). */}
      {active && !props.calibrating && !props.geometryOnly && !props.moving ? (
        <span
          className="tze__zone-label"
          aria-hidden="true"
          style={{
            left: labelLeft,
            top: labelTop,
            width: labelWidth,
            fontSize: TYPE_CAPTION,
            padding: SPACE_COMPACT,
            color: '#FFFFFF',
            background: withAlpha('#000000', 0.5),
          }}
        >
          {label}
        </span>
      ) : null}
    </>
  );
}

/* ── Kotlin L305-387 `SwipeCalibrationArt` — decoration only, never intercepts pointers. ── */
function SwipeCalibrationArt(props: {
  zone: TouchZone;
  distance: number;
  vertical: boolean;
  width: number;
  height: number;
  guiding: boolean;
  complete: boolean;
  sample: number;
  reverse: boolean;
  reduceMotion: boolean;
  primary: string;
  secondary: string;
  surface: string;
}): ReactElement | null {
  if (props.width <= 0 || props.height <= 0) return null;
  const { zone, vertical, width, height, primary, secondary, surface } = props;
  const centerX = ((zone.left + zone.right) / 2) * width;
  const centerY = ((zone.top + zone.bottom) / 2) * height;
  // Kotlin L329-330 `axisScale = size.height / viewportH` (or width) and `length = distance * axisScale`.
  // The layer *is* the viewport in this port, so the scale degenerates to 1 and dp ≙ px.
  const length = props.distance;
  const axisX = vertical ? 0 : 1;
  const axisY = vertical ? 1 : 0;
  const startX = centerX - axisX * (length / 2);
  const startY = centerY - axisY * (length / 2);
  const endX = centerX + axisX * (length / 2);
  const endY = centerY + axisY * (length / 2);
  // Kotlin L345 `normal = if (vertical) Offset(1f, 0f) else Offset(0f, -1f)`
  const normalX = vertical ? 1 : 0;
  const normalY = vertical ? 0 : -1;
  const bidirectional = zone.tap !== 'PREVIOUS' && zone.tap !== 'NEXT';
  const actions: readonly TouchAction[] = bidirectional ? ['PREVIOUS', 'NEXT'] : [zone.tap];

  return (
    <svg
      className={props.reduceMotion ? 'tze__art tze__art--still' : 'tze__art'}
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      aria-hidden="true"
      focusable="false"
      data-testid="tze_art"
    >
      {/* Kotlin L334-335 — accent rail + halo. */}
      <line
        x1={startX}
        y1={startY}
        x2={endX}
        y2={endY}
        stroke={withAlpha(primary, 0.12)}
        strokeWidth={14}
        strokeLinecap="round"
      />
      <line
        x1={startX}
        y1={startY}
        x2={endX}
        y2={endY}
        stroke={withAlpha(primary, 0.7)}
        strokeWidth={STROKE_STRONG}
        strokeLinecap="round"
      />
      {/* Kotlin L336-337 — start / end knobs. */}
      <circle cx={startX} cy={startY} r={SPACE_COMPACT} fill={surface} />
      <circle
        cx={startX}
        cy={startY}
        r={SPACE_COMPACT}
        fill="none"
        stroke={primary}
        strokeWidth={STROKE_STRONG}
      />
      <circle cx={endX} cy={endY} r={props.complete ? 9 : 7} fill={surface} />
      <circle cx={endX} cy={endY} r={SPACE_XS} fill="none" stroke={primary} strokeWidth={SPACE_XS} />

      {/* Kotlin L338-343 — completion flash + success ring. */}
      {props.complete ? (
        <>
          <circle
            className="tze__flash"
            cx={endX}
            cy={endY}
            r={20}
            fill="none"
            stroke={withAlpha(secondary, 0.24)}
            strokeWidth={CARD_ELEVATION}
          />
          <circle
            className="tze__success"
            cx={endX}
            cy={endY}
            r={18}
            fill="none"
            stroke={withAlpha(secondary, 0.16)}
            strokeWidth={CARD_ELEVATION}
          />
        </>
      ) : null}

      {/* Kotlin L344-362 — the two physical directions, labelled (`上一页` / `下一页`). */}
      {actions.map((action, index) => {
        const sign = swipeGuideSign(action, props.reverse);
        const laneOffset = index === 0 ? 22 : -22;
        const laneX = centerX + normalX * laneOffset;
        const laneY = centerY + normalY * laneOffset;
        const headX = laneX + axisX * ((sign * length) / 2);
        const headY = laneY + axisY * ((sign * length) / 2);
        const tailX = laneX - axisX * ((sign * length) / 2);
        const tailY = laneY - axisY * ((sign * length) / 2);
        return (
          <g key={`guide-${action}`}>
            <path
              d={`M ${String(tailX)} ${String(tailY)} Q ${String(centerX + normalX * SPACE_SM)} ${String(
                centerY + normalY * SPACE_SM,
              )} ${String(headX)} ${String(headY)}`}
              fill="none"
              stroke={withAlpha(primary, 0.5)}
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeDasharray="4 5"
            />
            <path
              d={`M ${String(headX)} ${String(headY)} L ${String(
                headX - axisX * sign * 7 + normalX * 4,
              )} ${String(headY - axisY * sign * 7 + normalY * 4)}`}
              fill="none"
              stroke={primary}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
            <path
              d={`M ${String(headX)} ${String(headY)} L ${String(
                headX - axisX * sign * 7 - normalX * 4,
              )} ${String(headY - axisY * sign * 7 - normalY * 4)}`}
              fill="none"
              stroke={primary}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
            <text
              x={laneX + normalX * 12}
              y={laneY + normalY * 12}
              fill={primary}
              fontSize={11}
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {TOUCH_ACTION_LABELS[action]}
            </text>
          </g>
        );
      })}

      {/* Kotlin L363-385 — demo swipe loop (`tween(2200)` + `delay(450)`), one per direction. */}
      {props.guiding
        ? actions.map((action, index) => {
            const sign = swipeGuideSign(action, props.reverse);
            const startDemoX = centerX - axisX * sign * (length / 2);
            const startDemoY = centerY - axisY * sign * (length / 2);
            const tipX = startDemoX + axisX * sign * length;
            const tipY = startDemoY + axisY * sign * length;
            return (
              <g key={`demo-${action}`}>
                <path
                  className={index === 0 ? 'tze__demo tze__demo--a' : 'tze__demo tze__demo--b'}
                  d={`M ${String(startDemoX)} ${String(startDemoY)} C ${String(
                    startDemoX + axisX * sign * length * 0.32 + normalX * 7,
                  )} ${String(startDemoY + axisY * sign * length * 0.32 + normalY * 7)} ${String(
                    tipX - axisX * sign * length * 0.15 + normalX * 5,
                  )} ${String(tipY - axisY * sign * length * 0.15 + normalY * 5)} ${String(tipX)} ${String(
                    tipY,
                  )}`}
                  fill="none"
                  stroke={primary}
                  strokeWidth={CARD_ELEVATION}
                  strokeLinecap="round"
                  strokeDasharray={`${String(SPACE_XS)} 5`}
                />
                <circle cx={tipX} cy={tipY} r={SPACE_XS} fill={withAlpha(primary, 0.7)} />
              </g>
            );
          })
        : null}

      {/* Kotlin L384 — live measurement read-out (`secondary` stroke, `sample * axisScale`). */}
      {props.sample > 0 ? (
        <line
          x1={centerX - axisX * (props.sample / 2)}
          y1={centerY - axisY * (props.sample / 2)}
          x2={centerX + axisX * (props.sample / 2)}
          y2={centerY + axisY * (props.sample / 2)}
          stroke={secondary}
          strokeWidth={CARD_ELEVATION}
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  );
}

function CloseIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="currentColor" aria-hidden="true">
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  );
}

/** Kotlin `Icons.Default.OpenInFull`（L294）— 全屏调整入口。 */
function OpenInFullIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="currentColor" aria-hidden="true">
      <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
    </svg>
  );
}

/** Kotlin `Icons.Default.VerticalAlignTop`（L296，`!toolsAtTop` 时显示）。 */
function VerticalAlignTopIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="currentColor" aria-hidden="true">
      <path d="M8 11h3v10h2V11h3l-4-4-4 4zM4 3v2h16V3H4z" />
    </svg>
  );
}

/** Kotlin `Icons.Default.VerticalAlignBottom`（L296，`toolsAtTop` 时显示）。 */
function VerticalAlignBottomIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="currentColor" aria-hidden="true">
      <path d="M16 13h-3V3h-2v10H8l4 4 4-4zM4 19v2h16v-2H4z" />
    </svg>
  );
}

function DeleteIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="currentColor" aria-hidden="true">
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

export default TouchZoneEditor;
