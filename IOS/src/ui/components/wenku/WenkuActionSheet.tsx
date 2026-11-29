/**
 * Wenku 玻璃面板 —— `ui/wenku/WenkuActionSheet.kt` + `WenkuMenuHost.kt` L379-1092 的 CSS 版。
 *
 * Kotlin → TS 映射
 * ─────────────────
 * `WenkuActionSheet.kt` L22-50
 *   L23-30  title / onDismiss / dismissEnabled / fitKeyboard / requestDismiss
 *   L31-33  WenkuSheetDialog(onDismissRequest, dismissGesturesEnabled, fitKeyboard, requestDismiss)
 *   L35-48  WenkuLoadedContentSequence + 22dp 横向 / 14dp 纵向内边距 + 10dp 间距
 *           + 首行标题（`titleLarge` + SemiBold）+ `AppIconButton(Close)` + 内容列（8dp 间距）
 * `WenkuMenuHost.kt`
 *   L379-390  WenkuSheetHost 参数（grabber / viewportContent / wideMaxWidth = 560.dp）
 *   L490-568  Layout：宽度 `min(cap, safe.width - 24dp)`，`cap = ≥840dp → wideMaxWidth(560) /
 *             ≥600dp → 560 / 否则 440`；下沿 `safe.bottom - 8dp`；最大高
 *             `bottomEdge - safe.top - 22dp`；水平居中 place
 *   L901-973  拖拽关闭：累计 dy ≥ 面板高度 × .24 或 velocity.y > 550（WenkuTokens）
 *             回弹 `animateTo(0, ENTER_MS 420, WenkuMotion.ease)`
 *   L979-1025 WenkuSheetSurface：**四角** 28dp 圆角 + 抓取条上方 12dp + 32×3 抓取条
 *             （ink .18）+ 内容后 8dp 底部 spacer + `outline@(dark .55 / light .42)` 0.7dp 描边
 *   L1034-1092 WenkuSheetDialog：全屏容器、遮罩由宿主负责（window.setDimAmount(0f)）
 *   L114-152  WenkuSheetBarrier = WenkuTokens.Scrim（black @ .16）
 *
 * 未移植：
 *   - L379-585 `WenkuSheetHost` 的「有锚点走 SizeTransition / 无锚点走斜切平面」二选一入场
 *     （`GlassOverlayTransition`，motion_ui.dart:1139-1188）。本组件只实现 **无锚点** 分支：
 *     底部上滑 + 淡入，时钟时长取 `WenkuMotion.ENTER_MS` / `EXIT_MS`，位移曲线取
 *     `WenkuPlaneCurve`（`WenkuMenuHost.kt` L132 `CubicBezierEasing(.18,.72,.18,1)`）。
 *     入场时的 `translationX = -18dp * (1 - planeProgress)` 横向斜切在 Web 端省略
 *     （纯装饰位移，无中间态可断言）；`bottomClearance = insets.bottom + 24dp` 的额外下滑
 *     折算进 `translateY(100%)`。
 *   - L1034-1092 的 Dialog 窗口句柄、IME insets 监听与 `fitInsetTypes` 改写（平台层）。
 *     `fitKeyboard` 在 Web 端只把面板整体抬离键盘（`FIT_KEYBOARD_APPROX_PX`）。
 *   - L1100-1120 `WenkuSheetRegistry.openCount`（Android 用来抬 Tab 栏 z 序）。Web 端
 *     面板层级由 z-index 直接决定（`--wenku-sheet` = 70）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react';

import { useWenkuDark, useWenkuReducedMotion, WenkuTextButton, wenkuTint } from './WenkuGlass';
import { useAppHaptics } from '../feedback/Motion';
import { WenkuIcon } from './WenkuIcon';
import type { WenkuSymbol } from './WenkuIcon';
import { WENKU_TOKENS } from '@core/wenku/tokens';
import { tr } from '@core/i18n';

/**
 * `CustomButtons.kt` L83 `haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)`
 * —— 与 `WenkuGlass.tsx` 的 `WENKU_TAP_HAPTIC` 同一枚轻 tick（8ms / amplitude 48）。
 */
const WENKU_TAP_HAPTIC = 'SELECTION' as const;

/** `WenkuMotion.ENTER_MS`（`WenkuTokens.kt` L123）。 */
export const WENKU_SHEET_ENTER_MS = 420;
/** `WenkuMotion.EXIT_MS`（`WenkuTokens.kt` L124）。 */
export const WENKU_SHEET_EXIT_MS = 320;
/** `WenkuTokens.SheetDismissVelocity` / `SheetDismissFraction`（L84-85）。 */
export const WENKU_SHEET_DISMISS_VELOCITY = 550;
export const WENKU_SHEET_DISMISS_FRACTION = 0.24;
/** `VelocityTracker` 的视界（`androidx.compose.ui.input.pointer.util.VelocityTracker`：100ms）。 */
export const WENKU_SHEET_VELOCITY_HORIZON_MS = 100;
/** `WenkuTokens.SheetHandleWidth` / `SheetHandleHeight`（L82-83）。 */
export const WENKU_SHEET_HANDLE_WIDTH = 32;
export const WENKU_SHEET_HANDLE_HEIGHT = 3;
/** `WenkuTokens.SheetRadius = 28.dp`（L56）；`WenkuSheetSurface` 的四角同半径。 */
export const WENKU_SHEET_RADIUS_PX = 28;
/** `WenkuActionSheet.kt` L39 `padding(horizontal = 22.dp, vertical = 14.dp)`。 */
export const WENKU_SHEET_PADDING_X_PX = 22;
export const WENKU_SHEET_PADDING_Y_PX = 14;
/** L40 `Arrangement.spacedBy(10.dp)`（标题行 ↔ 内容列）。 */
export const WENKU_SHEET_SPACING_PX = 10;
/** L46 `Arrangement.spacedBy(8.dp)`（内容列内部）。 */
export const WENKU_SHEET_CONTENT_SPACING_PX = 8;
/** `WenkuMenuHost.kt` L1023 内容之后的 `Spacer(Modifier.height(8.dp))`。 */
export const WENKU_SHEET_BOTTOM_SPACER_PX = 8;
/** L1013 `Spacer(Modifier.height(12.dp))`（抓取条上方）。 */
export const WENKU_SHEET_GRABBER_TOP_PX = 12;
/** L1019 `colors.ink.copy(alpha = 0.18f)`（抓取条）。 */
export const WENKU_SHEET_GRABBER_ALPHA = 0.18;
/** L1018 抓取条 `RoundedCornerShape(2.dp)`。 */
export const WENKU_SHEET_GRABBER_RADIUS_PX = 2;
/** L1004-1006 描边：0.7dp、`outline@(dark .55 / light .42)`。 */
export const WENKU_SHEET_BORDER_PX = 0.7;
export const WENKU_SHEET_BORDER_ALPHA_DARK = 0.55;
export const WENKU_SHEET_BORDER_ALPHA_LIGHT = 0.42;
/** `WenkuTokens.Scrim`：`Color.Black.copy(alpha = 0.16f)`（`WenkuTokens.kt` L47 / L237）。 */
export const WENKU_SHEET_BARRIER_ALPHA = 0.16;
/** L553 `width = min(cap, safe.width - 24.dp)`。 */
export const WENKU_SHEET_SIDE_INSET_PX = 24;
/** L554 `bottomEdge = safe.bottom - 8.dp`。 */
export const WENKU_SHEET_BOTTOM_INSET_PX = 8;
/** L555 `maxHeight = bottomEdge - safe.top - 22.dp`。 */
export const WENKU_SHEET_TOP_CLEARANCE_PX = 22;
/** L548-552 宽度上限：`safe.width ≥ 840dp → wideMaxWidth(560dp)`、`≥ 600dp → 560dp`、否则 `440dp`。 */
export const WENKU_SHEET_WIDE_MAX_WIDTH_PX = 560;
export const WENKU_SHEET_NARROW_MAX_WIDTH_PX = 440;
export const WENKU_SHEET_WIDE_BREAKPOINT_PX = 840;
export const WENKU_SHEET_MEDIUM_BREAKPOINT_PX = 600;
/**
 * `WenkuPlaneCurve`（`WenkuMenuHost.kt` L132 `CubicBezierEasing(0.18f, 0.72f, 0.18f, 1f)`）：
 * 入场 / 退场的位移曲线。
 */
export const WENKU_SHEET_PLANE_EASING = 'cubic-bezier(0.18, 0.72, 0.18, 1)';
/** `WenkuMotion.ease`（`WenkuTokens.kt` L159）：拖拽回弹曲线。 */
export const WENKU_SHEET_RESTORE_EASING = 'cubic-bezier(0.215, 0.61, 0.355, 1)';
/** 入场 / 退场：`tween(ENTER_MS / EXIT_MS, LinearEasing)` 时钟 + `WenkuPlaneCurve`。 */
export const WENKU_SHEET_ENTER_TRANSITION = `transform ${String(WENKU_SHEET_ENTER_MS)}ms ${WENKU_SHEET_PLANE_EASING}`;
export const WENKU_SHEET_EXIT_TRANSITION = `transform ${String(WENKU_SHEET_EXIT_MS)}ms ${WENKU_SHEET_PLANE_EASING}`;
/** L956-971 `drag.animateTo(0f, tween(ENTER_MS, WenkuMotion.ease))`。 */
export const WENKU_SHEET_RESTORE_TRANSITION = `transform ${String(WENKU_SHEET_ENTER_MS)}ms ${WENKU_SHEET_RESTORE_EASING}`;
/**
 * 标题：`MaterialTheme.typography.titleLarge` + `FontWeight.SemiBold`。
 * `Theme.kt` L157 `typography = Typography`；`Type.kt` L71-77 把 `titleLarge` 定为
 * **17sp / 24sp / -0.2sp / SemiBold / AppFonts.Default（无衬线）**。
 * 注意 `WenkuActionSheet.kt` 只额外写了 `fontWeight = SemiBold`，字号与字体族都来自这里
 * （CSS 侧原先写的 20px / 衬线是错的）。
 */
export const WENKU_SHEET_TITLE_SP = 17;
export const WENKU_SHEET_TITLE_LINE_SP = 24;
export const WENKU_SHEET_TITLE_LETTER_SPACING_SP = -0.2;
export const WENKU_SHEET_TITLE_WEIGHT = 600;
/** L44 `AppIconButton(...)`：`CustomButtons.kt` L69 `.size(48.dp)` / L70 `glyphSize = 22.dp`。 */
export const WENKU_SHEET_CLOSE_SIZE_PX = 48;
export const WENKU_SHEET_CLOSE_GLYPH_PX = 22;
/** `CustomButtons.kt` L78 禁用档：`tint.copy(alpha = .35f)`。 */
export const WENKU_SHEET_CLOSE_DISABLED_ALPHA = 0.35;
/**
 * 关闭键**没有**盒级按压缩放。
 *
 * `WenkuActionSheet.kt` L44 用的是 `AppIconButton(icon, contentDescription, onClick, …)`
 * （`CustomButtons.kt` L59-100）：只有 `.size(48.dp).clip(CircleShape).pullOutClickable(…)`，
 * 反馈是**图标级**的 —— `LocalWenkuIconContact provides WenkuIconContact(pressed && enabled, activation)`
 * （L96），由 `WenkuIcon` 的 contact 手势吃掉。
 *
 * `.97 / 120ms / 420ms` 那组数字属于 `PullOutButtons.kt` L28-40 的 `rememberPressScale`，
 * 只被 `PullOutButton` / `PullOutTextButton` / `PullOutOutlinedButton` / `PullOutFilledTonalButton`
 * 使用，**不是**这个重载。旧实现把 `.97` 装到关闭键上（48 → 46.6px 的收缩），Kotlin 不会。
 * 因此这里把 `transform` / `transition` 钉成 `none`：既不加盒级缩放，也顺手压掉
 * `wenku.css` L864 `.wenku-sheet__close:active{transform: scale(.9)}` 这条与 Kotlin 无关的兜底。
 */
export const WENKU_SHEET_CLOSE_PRESS_SCALE = 1;
/**
 * `fitKeyboard` 的平台近似：Android 把 IME 高度塞进 `additionalBottomInsetPx`（L1085 / L457），
 * Web 端拿不到同一个权威值，这里用一档固定抬升（与旧实现同量级），并把面板整体上移。
 */
export const WENKU_SHEET_FIT_KEYBOARD_APPROX_PX = 240;

/**
 * `WenkuSheetHost` 的测量结果（`WenkuMenuHost.kt` L546-563）——纯函数，便于逐点对拍。
 *
 * @param viewportWidthPx 安全区宽度（Web：视口宽，通常就是 `window.innerWidth`）
 */
export function wenkuSheetWidthCss(viewportWidthPx: number): string {
  const cap =
    viewportWidthPx >= WENKU_SHEET_MEDIUM_BREAKPOINT_PX
      ? WENKU_SHEET_WIDE_MAX_WIDTH_PX
      : WENKU_SHEET_NARROW_MAX_WIDTH_PX;
  return `min(${String(cap)}px, calc(100vw - ${String(WENKU_SHEET_SIDE_INSET_PX)}px))`;
}

/**
 * `maxHeightPx = max(0, bottomEdge - safe.top - 22dp)`，其中 `bottomEdge = safe.bottom - 8dp`。
 * Web 侧安全区在 `--safe-top` / `--safe-bottom` 里，故写成 calc（合计保留 30px）。
 */
export function wenkuSheetMaxHeightCss(): string {
  const reserve = WENKU_SHEET_TOP_CLEARANCE_PX + WENKU_SHEET_BOTTOM_INSET_PX;
  return `calc(100vh - var(--safe-top, 0px) - var(--safe-bottom, 0px) - ${String(reserve)}px)`;
}

/** `safe.bottom - 8dp`：面板下沿离安全区底边的距离。 */
export function wenkuSheetBottomOffsetCss(fitKeyboard: boolean): string {
  const extra = fitKeyboard ? WENKU_SHEET_FIT_KEYBOARD_APPROX_PX : 0;
  return `calc(var(--safe-bottom, 0px) + ${String(WENKU_SHEET_BOTTOM_INSET_PX + extra)}px)`;
}

export interface WenkuActionSheetProps {
  readonly title: string;
  readonly onDismiss: () => void;
  /** `dismissEnabled`：false 时遮罩点击 / 返回 / 拖拽都不关闭（L26）。 */
  readonly dismissEnabled?: boolean;
  /** `fitKeyboard`：留出 IME 高度（Web 端表现为面板整体抬升）。 */
  readonly fitKeyboard?: boolean;
  /**
   * `centerVertically`：面板垂直居中（`WenkuSheetDialog(centerVertically = …)`）。
   * 移动端登录这类需要键盘配合的窗口用它，普通动作表仍贴底。
   */
  readonly centerVertically?: boolean;
  /** `requestDismiss`：调用方主动收面板（L28）。 */
  readonly requestDismiss?: boolean;
  /** `grabber`：顶部 32×3 抓取条（默认开）。 */
  readonly grabber?: boolean;
  /** 面板正文。错峰浮现只作用于标题行 / 内容列（Kotlin `wenkuPagePart(0)` / `wenkuPagePart(1)`）。 */
  readonly children?: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}

interface DragSample {
  readonly t: number;
  readonly y: number;
}

interface DragState {
  startY: number;
  startTime: number;
  lastY: number;
  lastTime: number;
  offset: number;
  /** 指针采样序列，给收尾速度用（Kotlin 侧是 `VelocityTracker.addPosition`）。 */
  samples: DragSample[];
}

/**
 * `VelocityTracker.calculateVelocity().y` 的等价物：**最近 100ms 窗口**内的位移速率。
 *
 * Kotlin（`WenkuMenuHost.kt` L924-931）把每个指针事件都 `tracker.addPosition(…)` 喂进去，
 * L948 取 `tracker.calculateVelocity().y`（Compose 的 `VelocityTracker` 用 100ms 视界做最小二乘
 * 拟合，约等于 Dart 的 `details.primaryVelocity`）。旧实现用「整段手势首尾位移 / 总时长」的均值：
 * 快速甩出后按住不动（最后 300ms 静止）时均值仍有速度 → 误关闭；慢拖之后临门一甩则被判成慢速 →
 * 误回弹。两种错法在 Kotlin 都不会发生。
 *
 * 这里退化成窗口内首尾差值（足够复现判定结果，不引最小二乘）；窗口内采样不足两点时
 * 回落整段均值，保证极短手势（jsdom / 单帧拖动）仍可判定。
 */
export function wenkuSheetDragVelocity(samples: readonly DragSample[]): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  if (last === undefined) return 0;
  const windowStart = last.t - WENKU_SHEET_VELOCITY_HORIZON_MS;
  const window = samples.filter((sample) => sample.t >= windowStart);
  const first = window[0];
  const tail = window[window.length - 1];
  if (first !== undefined && tail !== undefined && window.length >= 2) {
    const dt = tail.t - first.t;
    if (dt > 0) return ((tail.y - first.y) / dt) * 1000;
  }
  const head = samples[0];
  const dt = last.t - (head?.t ?? last.t);
  if (dt <= 0) return 0;
  return ((last.y - (head?.y ?? last.y)) / dt) * 1000;
}

/** `enter`（入场）→ `drag`（跟手）→ `restore`（回弹）/ `exit`（反向转场）。 */
export type WenkuSheetPhase = 'enter' | 'drag' | 'restore' | 'exit';

/** 每个相位对应的 transform 过渡（Kotlin 三处 `tween` 的字面值）。 */
export function wenkuSheetTransition(phase: WenkuSheetPhase): string {
  switch (phase) {
    case 'drag':
      return 'transform 0ms linear';
    case 'restore':
      return WENKU_SHEET_RESTORE_TRANSITION;
    case 'exit':
      return WENKU_SHEET_EXIT_TRANSITION;
    case 'enter':
    default:
      return WENKU_SHEET_ENTER_TRANSITION;
  }
}

/** `window.innerWidth`：只在客户端可用；SSR 下退到 600（= 560 档）。 */
function readViewportWidth(): number {
  if (typeof window === 'undefined') return WENKU_SHEET_MEDIUM_BREAKPOINT_PX;
  return window.innerWidth;
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(readViewportWidth);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = (): void => setWidth(readViewportWidth());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

/**
 * 玻璃底部面板。可见性由「挂载」表达：父组件卸载即收起——但为了让 320ms 的退场能被看到，
 * 本组件在 `requestDismiss` / 拖拽关闭时会先播完退场再调 `onDismiss`。
 */
export function WenkuActionSheet(props: WenkuActionSheetProps) {
  const reduceMotion = useWenkuReducedMotion();
  const dark = useWenkuDark();
  const viewportWidth = useViewportWidth();
  const dismissEnabled = props.dismissEnabled !== false;
  const centerVertically = props.centerVertically === true;
  const { onDismiss } = props;
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<WenkuSheetPhase>('enter');
  const [dragPx, setDragPx] = useState(0);
  const dragRef = useRef<DragState | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = (): void => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  // 入场：挂载后下一帧置 open，让 translateY(100%) → 0 的过渡真正发生。
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const requestClose = useCallback(() => {
    if (!dismissEnabled) return;
    clearCloseTimer();
    setPhase('exit');
    setOpen(false);
    if (reduceMotion) {
      onDismiss();
      return;
    }
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      onDismiss();
    }, WENKU_SHEET_EXIT_MS);
  }, [dismissEnabled, onDismiss, reduceMotion]);

  // `requestDismiss`（L28）：调用方要求收起。走 rAF 起播退场，避免在 effect 里同步 setState。
  const requestDismiss = props.requestDismiss === true;
  useEffect(() => {
    if (!requestDismiss) return undefined;
    const id = requestAnimationFrame(() => requestClose());
    return () => cancelAnimationFrame(id);
  }, [requestDismiss, requestClose]);

  useEffect(() => () => clearCloseTimer(), []);

  // Android 的返回键 = Esc。
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      requestClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [requestClose]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dismissEnabled) return;
    const target = event.currentTarget;
    // 指针捕获只是「手滑出面板仍持续跟手」的加固；jsdom / 无 pointerId 时降级不影响手势。
    try {
      target.setPointerCapture?.(event.pointerId);
    } catch {
      /* InvalidPointerId：忽略，走普通 pointermove */
    }
    dragRef.current = {
      startY: event.clientY,
      startTime: event.timeStamp,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      offset: 0,
      /** `tracker.resetTracking()` + 首个 `addPosition`（L924-925）。 */
      samples: [{ t: event.timeStamp, y: event.clientY }],
    };
    setPhase('drag');
    event.stopPropagation();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = dragRef.current;
    if (state === null) return;
    const delta = event.clientY - state.startY;
    state.offset = Math.max(0, delta);
    state.lastY = event.clientY;
    state.lastTime = event.timeStamp;
    state.samples.push({ t: event.timeStamp, y: event.clientY });
    setDragPx(state.offset);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = dragRef.current;
    dragRef.current = null;
    if (state === null) return;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      /* 同上：捕获没成功时 release 也会抛，忽略 */
    }
    const height = panelRef.current?.getBoundingClientRect().height ?? 0;
    /** `tracker.calculateVelocity().y`（L948）—— 抬起事件本身也是一次采样。 */
    state.samples.push({ t: event.timeStamp, y: event.clientY });
    const velocity = wenkuSheetDragVelocity(state.samples);
    const passed =
      velocity > WENKU_SHEET_DISMISS_VELOCITY || state.offset > height * WENKU_SHEET_DISMISS_FRACTION;
    if (passed) {
      requestClose();
      return;
    }
    // 回弹：`animateTo(0f, tween(ENTER_MS, WenkuMotion.ease))`（L956-971）。
    setPhase('restore');
    setDragPx(0);
  };

  const layerStyle: CSSProperties = {
    ['--wenku-sheet-drag' as string]: `${String(dragPx)}px`,
    ...(centerVertically ? { justifyContent: 'center' } : null),
  } as CSSProperties;

  const haptics = useAppHaptics();
  const closeDisabled = !dismissEnabled;
  const ink = dark ? WENKU_TOKENS.inkDark : WENKU_TOKENS.inkLight;
  const outline = dark ? WENKU_TOKENS.outlineDark : WENKU_TOKENS.outlineLight;

  /** `Column(fillMaxWidth, paneTitle, verticalScroll, padding(horizontal = 22.dp, vertical = 14.dp))`。 */
  const bodyStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: `${String(WENKU_SHEET_SPACING_PX)}px`,
    paddingTop: `${String(WENKU_SHEET_PADDING_Y_PX)}px`,
    paddingBottom: `${String(WENKU_SHEET_PADDING_Y_PX)}px`,
    paddingLeft: `${String(WENKU_SHEET_PADDING_X_PX)}px`,
    paddingRight: `${String(WENKU_SHEET_PADDING_X_PX)}px`,
    /**
     * `WenkuActionSheet.kt` L38 `.verticalScroll(rememberScrollState())`：正文是**滚动容器**，
     * 超出 `WenkuSheetHost` 给的 `maxHeightPx`（L555）时自己滚，而不是把面板撑破。
     * Web 端要滚就得先让它在 flex 列里可以被压小（`min-height: 0`），否则 `auto` 的高度下限
     * 会是内容高度、`overflow-y` 永远不触发。
     */
    flex: '1 1 auto',
    minHeight: 0,
    overflowY: 'auto',
  };
  /** L46 内容列：`spacedBy(8.dp)`；与标题行之间由 body 的 10dp 负责。 */
  const contentStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: `${String(WENKU_SHEET_CONTENT_SPACING_PX)}px`,
    paddingTop: 0,
  };
  /**
   * `WenkuActionSheet.kt` L42 的 `Row(...)` 没有 `horizontalArrangement`：标题靠
   * `weight(1f)` 吃掉全部余量，图标与标题之间**没有**额外间距。
   * `wenku.css` L830 的 `gap: var(--space-2)` 是 CSS 侧自加的 8px，这里压回 0。
   */
  const headStyle: CSSProperties = { gap: 0 };
  const titleStyle: CSSProperties = {
    fontSize: `${String(WENKU_SHEET_TITLE_SP)}px`,
    lineHeight: `${String(WENKU_SHEET_TITLE_LINE_SP)}px`,
    letterSpacing: `${String(WENKU_SHEET_TITLE_LETTER_SPACING_SP)}px`,
    fontWeight: WENKU_SHEET_TITLE_WEIGHT,
    fontFamily: 'var(--font-sans)',
    color: wenkuTint(ink, 1),
    /**
     * `Text(title, Modifier.weight(1f), style = titleLarge, …)`（L43）没有
     * `maxLines` / `overflow` ⇒ 长标题**换行**，不省略。`wenku.css` L842-844 的
     * `white-space: nowrap; text-overflow: ellipsis` 会把长标题截成一行。
     */
    whiteSpace: 'normal',
    overflow: 'visible',
    textOverflow: 'clip',
  };
  const panelStyle: CSSProperties = {
    width: wenkuSheetWidthCss(viewportWidth),
    maxHeight: wenkuSheetMaxHeightCss(),
    borderRadius: `${String(WENKU_SHEET_RADIUS_PX)}px`,
    marginBottom: wenkuSheetBottomOffsetCss(props.fitKeyboard === true),
    paddingBottom: `${String(WENKU_SHEET_BOTTOM_SPACER_PX)}px`,
    /** Kotlin 的 `Stroke(hairlinePx)` 画在路径**内侧**；`box-sizing` 让 0.7px 描边不撑大盒子。 */
    boxSizing: 'border-box',
    /**
     * `WenkuSheetSurface`（`WenkuMenuHost.kt` L996-1024）是一个 `Column`：
     * `drawWithCache { clipPath(path) { drawRect(panel); drawContent() } }` ——
     * **整块面板（抓取条 + 正文）都被 28dp 圆角路径裁住**。CSS 的 `border-radius`
     * 只圆边框、不裁子元素，所以这里补 `overflow: hidden`；同时把面板做成 flex 列，
     * 让正文（`flex: 1 1 auto; min-height: 0`）在 `maxHeight` 内自己滚 —— 与
     * `Column` + `verticalScroll` 的测量结果一致。缺这两条时，长内容会把面板撑出
     * 圆角矩形、覆盖到描边外面。
     */
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    background: wenkuTint(dark ? WENKU_TOKENS.panelDark : WENKU_TOKENS.panelLight, 1),
    border: `${String(WENKU_SHEET_BORDER_PX)}px solid ${wenkuTint(
      outline,
      dark ? WENKU_SHEET_BORDER_ALPHA_DARK : WENKU_SHEET_BORDER_ALPHA_LIGHT,
    )}`,
    /** 表面只有 panel 填充 + 0.7dp 描边（L999-1007），没有投影。 */
    boxShadow: 'none',
    /**
     * `animated = !a11y.reduceMotion && decorative`（`WenkuMenuHost.kt` L394）：关掉动效时
     * L432-434 `clock.snapTo(1f)` / L439 `clock.snapTo(0f)` —— 直接到终态，没有任何时长。
     * 旧实现无论如何都写死 420/320ms，`prefers-reduced-motion` 的 `transition-duration: 1ms`
     * （`wenku.css` L956-962）又被内联样式盖掉，于是减少动效下照样播完整个转场。
     */
    transition: reduceMotion ? 'none' : wenkuSheetTransition(phase),
    /**
     * 退场位移 = `(size.height + bottomClearancePx) * (1 - planeProgress)`（L502），
     * 其中 `bottomClearancePx = insets.bottom + 24.dp`（L459）。只写 `100%` 会少滑
     * 「底部安全区 + 24dp」，退场后半帧就看不见了。
     */
    transform: open
      ? `translateY(${String(dragPx)}px)`
      : 'translateY(calc(100% + var(--safe-bottom, 0px) + 24px))',
  };
  const scrimStyle: CSSProperties = {
    /** `WenkuSheetBarrier.copy(alpha = .16 * progress)`（L466-467）。 */
    background: `rgba(0, 0, 0, ${String(WENKU_SHEET_BARRIER_ALPHA)})`,
    opacity: open ? 1 : 0,
    transition: reduceMotion
      ? 'none'
      : `opacity ${String(phase === 'exit' ? WENKU_SHEET_EXIT_MS : WENKU_SHEET_ENTER_MS)}ms ${WENKU_SHEET_PLANE_EASING}`,
  };
  const closeStyle: CSSProperties = {
    width: `${String(WENKU_SHEET_CLOSE_SIZE_PX)}px`,
    height: `${String(WENKU_SHEET_CLOSE_SIZE_PX)}px`,
    borderRadius: '50%',
    background: 'transparent',
    /** `LocalContentColor`（onSurface）+ 禁用档 `.35f`。 */
    color: wenkuTint(ink, closeDisabled ? WENKU_SHEET_CLOSE_DISABLED_ALPHA : 1),
    /** 盒级不动，见 `WENKU_SHEET_CLOSE_PRESS_SCALE` 的说明。 */
    transform: 'none',
    transition: 'none',
  };

  return (
    <div
      className="wenku-root wenku-sheet-layer"
      data-wenku-open={open ? 'true' : 'false'}
      data-wenku-sheet-phase={phase}
      style={layerStyle}
      data-testid={props.testId ?? 'wenku-action-sheet'}
    >
      <button
        type="button"
        className="wenku-sheet__scrim"
        aria-label={tr('关闭面板')}
        tabIndex={-1}
        disabled={closeDisabled}
        style={scrimStyle}
        data-testid="wenku-action-sheet-scrim"
        onClick={() => requestClose()}
      />
      <div
        ref={panelRef}
        className={props.className === undefined ? 'wenku-sheet' : `wenku-sheet ${props.className}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        style={panelStyle}
      >
        {props.grabber === false ? null : (
          <div
            className="wenku-sheet__grabber"
            data-testid="wenku-action-sheet-grabber"
            style={{
              display: 'flex',
              justifyContent: 'center',
              paddingTop: `${String(WENKU_SHEET_GRABBER_TOP_PX)}px`,
              /** `WenkuSheetSurface` 里抓取条是固定的 `Spacer(12.dp) + Box(32×3)`，不会被挤压。 */
              flexShrink: 0,
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        )}
        <div className="wenku-sheet__body" style={bodyStyle}>
          <div className="wenku-sheet__head wenku-sheet__part" style={headStyle}>
            <h3 className="wenku-sheet__title" style={titleStyle}>
              {props.title}
            </h3>
            <button
              type="button"
              className="wenku-sheet__close"
              aria-label={tr('关闭面板')}
              disabled={closeDisabled}
              data-testid="wenku-action-sheet-close"
              style={closeStyle}
              onClick={() => {
                if (closeDisabled) return;
                /** `CustomButtons.kt` L83：按下即 `performHapticFeedback(TextHandleMove)`。 */
                haptics.perform(WENKU_TAP_HAPTIC);
                requestClose();
              }}
            >
              <WenkuIcon symbol="Close" size={WENKU_SHEET_CLOSE_GLYPH_PX} />
            </button>
          </div>
          <div className="wenku-sheet__content" style={contentStyle}>
            {props.children}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * `MoreActionSheet`（`ui/shelf/ShelfSelectionHost.kt` L546-561）：
 * `WenkuActionSheet(title) { actions.forEach { WenkuTextButton(title, onClick, modifier = fillMaxWidth(),
 * wenkuSymbol = symbol, color = if (symbol == Delete) colorScheme.error else Unspecified) } }`。
 *
 * 所以每一行**就是 `WenkuTextButton`**（22dp 圆角 / 48dp 最小高 / 10|14dp 内边距 / 18dp glyph /
 * 14sp Medium / 选中 Bold / 按下 .97），不是另起一套整行样式：
 * 旧实现用 `.wenku-sheet__row`（15px 文字、`--radius-md` 圆角、`ink@4%` 底、无描边、
 * 按下 .98、glyph 20）自造行，与 Kotlin 的按钮原语三处数值都不同；
 * 而且 `.wenku-sheet__part` 让**每一行**各自错峰浮现，Kotlin 只给标题行 / 内容列
 * （`wenkuPagePart(0)` / `wenkuPagePart(1)`，L42 / L46）做揭示，行本身没有。
 */
export interface WenkuActionSheetRow {
  readonly label: string;
  readonly icon?: WenkuSymbol;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly onSelect?: () => void;
}

/** `MaterialTheme.colorScheme.error` 在 CSS 侧的对位（`wenku.css` L34 `--wenku-danger`）。 */
export const WENKU_ACTION_SHEET_DESTRUCTIVE_COLOR = 'var(--wenku-danger)';

export function WenkuActionSheetList(props: {
  readonly rows: readonly WenkuActionSheetRow[];
  readonly title?: string;
  readonly onDismiss: () => void;
  readonly dismissEnabled?: boolean;
  readonly testId?: string;
}): ReactElement {
  return (
    <WenkuActionSheet
      title={props.title ?? tr('更多操作')}
      onDismiss={props.onDismiss}
      {...(props.dismissEnabled === undefined ? null : { dismissEnabled: props.dismissEnabled })}
      {...(props.testId === undefined ? null : { testId: props.testId })}
    >
      {props.rows.map((row, index) => (
        <WenkuTextButton
          key={`${row.label}-${index}`}
          text={row.label}
          onClick={() => row.onSelect?.()}
          enabled={row.disabled !== true}
          {...(row.icon === undefined ? null : { symbol: row.icon })}
          {...(row.destructive === true ? { color: WENKU_ACTION_SHEET_DESTRUCTIVE_COLOR } : null)}
          style={{ width: '100%' }}
          testId="wenku-action-sheet-row"
        />
      ))}
    </WenkuActionSheet>
  );
}
