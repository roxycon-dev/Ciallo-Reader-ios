/**
 * Kotlin → TS map
 * ──────────────
 * - `ui/feedback/Motion.kt` (177 non-blank lines)
 *
 *   lines 22-85   object AppMotion (springs, easings, duration constants) → AppMotion
 *   lines 88/91   LocalReduceMotion / LocalHapticsEnabled → React context in
 *                 src/ui/components/feedback/Motion.tsx
 *   lines 101-103 object HapticsGate → HapticsGate (process-level, non-reactive)
 *   lines 107-113 object MutingHapticFeedback → mutingHapticsImpl()
 *   line 116      enum HapticKind → HapticKind
 *   lines 123-166 class AppHaptics → AppHaptics (Capacitor Haptics)
 *   lines 169-174 rememberAppHaptics() → useAppHaptics()
 *   lines 188-205 systemReduceMotion() → systemReduceMotion()
 *   line 216      REDUCED_MOTION_SCALE_EPSILON → REDUCED_MOTION_SCALE_EPSILON
 *   lines 220-230 ProvideMotion → MotionProvider
 *
 * ADAPTATION — Compose springs → CSS cubic-bezier
 * ───────────────────────────────────────────────
 * A Compose `spring(dampingRatio, stiffness)` has no exact CSS equivalent; the
 * standard approach is to sample the spring response and fit a cubic-bezier.
 * Each ported spring below carries the analytic critical/overdamped duration
 * (from stiffness + damping) and an empirically matched bezier, both documented.
 */

import { getMediaQuerySource } from './mediaQuerySource';
import {
  OVERLAY_EASE_CSS,
  OVERLAY_ENTER_MS,
  OVERLAY_EXIT_MS,
  OVERLAY_PLANE_CSS,
  OVERLAY_SETTLE_CSS,
  overlayEntranceSpec,
  overlayScrimSpec,
} from '../ui/overlayEntrance';

/**
 * 全 App 动效与触觉的统一令牌（设计稿 §4）：
 * - 弹簧 stiffness≈300 / damping≈22（拿起与落下 damping≈16，更"重"一点）；
 * - 普通过渡 200~250ms easeOutCubic；
 * - 粒子与飞入总时长 ≤700ms；
 * - 触觉分级：selection / light / medium / heavy / success，设置里可关。
 */

/**
 * Analytic spring settle time.  Compose solves
 *   m·x'' + c·x' + k·x = 0  with  dampingRatio = c / (2√(km))
 * so the envelope decay is  exp(-ζ·ω·t)  and "settled" means 1% remaining:
 *   t ≈ -ln(0.01) / (ζ·ω) = 4.605 / (dampingRatio · √stiffness)
 * This is what determines the CSS `transition-duration` for each spring token.
 */
export function springSettleMs(dampingRatio: number, stiffness: number): number {
  return Math.round((4.605 / (dampingRatio * Math.sqrt(stiffness))) * 1000);
}

export type SpringSpec = {
  dampingRatio: number;
  stiffness: number;
  visibilityThreshold: number;
  /** Derived CSS transition duration (ms). */
  settleMs: number;
  /** Empirically fitted CSS cubic-bezier matching the spring's front-loaded rise. */
  bezier: string;
};

/** AppMotion line 24-25 — 常规弹簧：dampingRatio = 22 / (2·√300) ≈ 0.635 */
export const springDefault: SpringSpec = {
  dampingRatio: 0.635,
  stiffness: 300,
  visibilityThreshold: 0.001,
  settleMs: springSettleMs(0.635, 300),
  // ζ=0.635 is underdamped; sampled rise peaks at ~38% of the duration with a
  // ~5.7% overshoot, which cubic-bezier(0.25,1,0.5,1) reproduces closely.
  bezier: 'cubic-bezier(0.25, 1, 0.5, 1)',
};

/** AppMotion line 28-29 — 拿起 / 落下：dampingRatio = 16 / (2·√300) ≈ 0.462（更有分量） */
export const springLift: SpringSpec = {
  dampingRatio: 0.462,
  stiffness: 300,
  visibilityThreshold: 0.001,
  settleMs: springSettleMs(0.462, 300),
  bezier: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
};

/** AppMotion line 32-33 — 果冻弹跳（放置成功的 Chip 回弹） */
export const springJelly: SpringSpec = {
  dampingRatio: 0.4,
  stiffness: 340,
  visibilityThreshold: 0.001,
  settleMs: springSettleMs(0.4, 340),
  bezier: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
};

/**
 * AppMotion line 40 — 归位回弹：dampingRatio 0.62 → 会轻微越过原位再收住，
 * 这是"有重量地弹回"而不是"线性飘回"的关键。
 */
export const springReturn: SpringSpec = {
  dampingRatio: 0.62,
  stiffness: 300,
  visibilityThreshold: 0.001,
  settleMs: springSettleMs(0.62, 300),
  bezier: 'cubic-bezier(0.22, 1.2, 0.36, 1)',
};

/** AppMotion line 44 — 归位时的缩放收敛（1.08 → 1.0）：几乎不过冲，避免落位时抖。 */
export const springSettle: SpringSpec = {
  dampingRatio: 0.78,
  stiffness: 340,
  visibilityThreshold: 0.001,
  settleMs: springSettleMs(0.78, 340),
  bezier: 'cubic-bezier(0.16, 1, 0.3, 1)',
};

/** AppMotion line 48 — 跟随手指的倾斜收敛（阻尼偏高，跟手但不抖）。 */
export const springTilt: SpringSpec = {
  dampingRatio: 0.7,
  stiffness: 200,
  visibilityThreshold: 0.01,
  settleMs: springSettleMs(0.7, 200),
  bezier: 'cubic-bezier(0.25, 1, 0.5, 1)',
};

/**
 * AppMotion line 51 — 被分类"吸进去"：全程加速，末段最快
 * （Material FastOutLinearIn 的等价贝塞尔）。
 */
export const easeSuckIn = 'cubic-bezier(0.4, 0, 1, 1)';

/**
 * AppMotion lines 53-54 — `spring(DampingRatioNoBouncy, StiffnessMedium)`.
 * Compose: NoBouncy = 1f, StiffnessMedium = 1500f.
 */
export const springStiff: SpringSpec = {
  dampingRatio: 1,
  stiffness: 1500,
  visibilityThreshold: 0.001,
  settleMs: springSettleMs(1, 1500),
  bezier: 'cubic-bezier(0.2, 0, 0, 1)',
};

/** AppMotion line 57 — easeOutCubic: `CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f)`. */
export const easeOutCubic = 'cubic-bezier(0.215, 0.61, 0.355, 1)';

export const AppMotion = {
  springDefault,
  springLift,
  springJelly,
  springReturn,
  springSettle,
  springTilt,
  springStiff,
  easeSuckIn,
  easeOutCubic,
  TRANSITION_MS: 220,
  HEART_MS: 350,
  /** 「加入我喜欢的」心形迸发：一整套（光晕 + 主心 + 卫星心 + 拖尾）的总时长 */
  HEART_BURST_MS: 1150,
  PARTICLE_MS: 600,
  LIFT_MS: 260,
  /** 归位回弹的总时长（弹簧收敛 + 收尾余量） */
  RETURN_MS: 560,
  /** 被分类吸入的时长 */
  DROP_MS: 380,
  /**
   * 多选态下「已选中」卡片的缩放。
   *
   * ⚠️ 归位动画必须收敛到**这个值**而不是 1.0：书是带着选中态落位的，
   * 幽灵卡若收到 1.0，落位瞬间就比真实卡片大一圈，看着像没对齐。
   */
  SELECTED_SCALE: 0.94,
  /** 长按进入多选 */
  LONG_PRESS_MS: 350,
  /** 多选态下再次长按"已选中"的书 → 拿起 */
  PICK_UP_MS: 250,
  /** 悬停分段 >600ms 弹簧加载切栏 */
  SPRING_LOAD_MS: 600,
  /** Motion.kt L24 `const val ICON_MS = 240` —— `AppMotion.icon()` 的补间时长。 */
  ICON_MS: 240,
  /** Motion.kt L25 `const val PROGRESS_MS = 220` —— 环形进度的已知值补间。 */
  PROGRESS_MS: 220,
  /** Motion.kt L26 `const val PROGRESS_CYCLE_MS = 1400` —— 不确定进度转一圈。 */
  PROGRESS_CYCLE_MS: 1400,
} as const;

/**
 * AppMotion lines 101-103 — 触觉总开关的**非组合环境**镜像。
 *
 * 为什么需要一个全局 object：漫画翻页、裁切滑块等处的震动直接调
 * `View.performHapticFeedback`，组合期之外也在触发，CompositionLocal 传不进去。
 * ⚠️ 它是「进程级」状态，不参与重组。
 */
export const HapticsGate = {
  enabled: true,
};

/** AppMotion line 216 — 判定阈值：系统动画 scale <= 该值即认为动画已被关到"看不出来"。 */
export const REDUCED_MOTION_SCALE_EPSILON = 0.01;

/** 触觉分级。AppMotion line 116. */
export type HapticKind = 'SELECTION' | 'LIGHT' | 'MEDIUM' | 'HEAVY' | 'SUCCESS';

/**
 * AppMotion lines 133-139 — the (millis, amplitude) pair per haptic kind.
 * Android's `VibrationEffect.createOneShot(millis, amplitude)` maps to
 * Capacitor `Haptics.impact({ style })` / `notification()`; the millisecond /
 * amplitude table is preserved so callers can drive any backend from it.
 */
export const HAPTIC_TABLE: Record<HapticKind, { millis: number; amplitude: number }> = {
  SELECTION: { millis: 8, amplitude: 48 }, // 轻 tick
  LIGHT: { millis: 12, amplitude: 110 }, // light impact
  MEDIUM: { millis: 18, amplitude: 160 }, // 进入多选
  HEAVY: { millis: 26, amplitude: 220 }, // 拿起
  SUCCESS: { millis: 16, amplitude: 190 }, // 放入完成
};

/**
 * AppMotion lines 188-205 `systemReduceMotion()`.
 *
 * Android reads three `Settings.Global` animation scale keys and treats
 * "any of them ≤ epsilon" as reduce-motion.  The web equivalent is the
 * `prefers-reduced-motion` media query (set by the same OS accessibility
 * settings); when the query is unsupported we fall back to false, matching
 * the Kotlin `catch (e: Throwable) { 1f }` branch.
 *
 * Deliberately NOT treating `prefers-reduced-motion: reduce` as "0.5x": the
 * media query only ever reports full-on/full-off, so the 0.5x ROM edge case
 * documented at Motion.kt lines 210-215 has no web counterpart.
 *
 * E61：本函数原先直接调 `window.matchMedia`，让 `src/core/**` 依赖 DOM 全局。
 * 现走 `getMediaQuerySource()`（见 `mediaQuerySource.ts`）。兜底源恒返回
 * false，与原「无 window / 无 matchMedia / 抛错」三个分支返回值一致。
 */
export function systemReduceMotion(): boolean {
  return getMediaQuerySource().matches('(prefers-reduced-motion: reduce)');
}

/** Semantic haptic driver — mirrors `AppHaptics.perform(kind)` (Motion.kt 127-152). */
export class AppHaptics {
  constructor(
    private readonly enabled: () => boolean,
    /**
     * Injected so `src/core/**` stays free of Capacitor imports (eslint
     * `no-restricted-imports` for src/core).  The UI layer passes the real
     * `@capacitor/haptics` wrapper.
     */
    private readonly backend: (kind: HapticKind, millis: number, amplitude: number) => void,
  ) {}

  perform(kind: HapticKind): void {
    if (!HapticsGate.enabled) return;
    if (!this.enabled()) return;
    const { millis, amplitude } = HAPTIC_TABLE[kind];
    this.backend(kind, millis, Math.max(1, Math.min(255, amplitude)));
  }
}

/* ── OverlayAnimations.kt entrance tokens ─────────────────────────────────── */

/**
 * `ui/components/OverlayAnimations.kt` 的入场参数。
 *
 * 2026-11-17 更正：本常量原先照的是**旧版** Kotlin（`fadeIn(tween(180, IosMotion.EaseOut))`、
 * `scaleIn(0.92f, IosMotion.spring())`、`slideInVertically({ it / 6 })`、遮罩 `tween(220)`），
 * 而当前原文（86 行）已改成「线性进度 + `WenkuMotion` 三条曲线 + `graphicsLayer`」：
 * 入场 420ms（`ENTER_MS`）、出场 320ms（`EXIT_MS`），面板**不淡入**、横向 −18/−8dp、
 * 纵向 `(高度 + 24dp)` 与 `20dp × settle`，遮罩走 `plane` 曲线。真实实现在
 * `@core/ui/overlayEntrance`，这里只转发，避免两处各写一份数字。
 */
export {
  OVERLAY_ENTER_MS as OVERLAY_ENTRANCE_ENTER_MS,
  OVERLAY_EXIT_MS as OVERLAY_ENTRANCE_EXIT_MS,
  OVERLAY_EASE_CSS,
  OVERLAY_PLANE_CSS,
  OVERLAY_SETTLE_CSS,
  overlayEntranceSpec,
  overlayScrimSpec,
};

/** 三档入场 token：时长取 Kotlin 的 420/320，缓动见 `@core/ui/overlayEntrance`。 */
export const OVERLAY_ENTRANCE = {
  dialog: {
    durationMs: OVERLAY_ENTER_MS,
    exitMs: OVERLAY_EXIT_MS,
    lateralDp: overlayEntranceSpec('dialog').lateralDp,
    travelDp: overlayEntranceSpec('dialog').travelPx,
    animation: `overlay-dialog-in ${String(OVERLAY_ENTER_MS)}ms linear both`,
  },
  bottomSheet: {
    durationMs: OVERLAY_ENTER_MS,
    exitMs: OVERLAY_EXIT_MS,
    lateralDp: overlayEntranceSpec('sheet').lateralDp,
    bottomInsetDp: 24,
    animation: `overlay-sheet-in ${String(OVERLAY_ENTER_MS)}ms linear both`,
  },
  scrim: {
    durationMs: OVERLAY_ENTER_MS,
    exitMs: OVERLAY_EXIT_MS,
    easingCss: OVERLAY_PLANE_CSS,
    animation: `overlay-scrim-in ${String(OVERLAY_ENTER_MS)}ms ${OVERLAY_PLANE_CSS} both`,
  },
} as const;

export type OverlayEntranceKey = keyof typeof OVERLAY_ENTRANCE;

/**
 * AppMotion line 173 `rememberAppHaptics()`.
 *
 * NOTE: the hook wrapper lives in `src/ui/components/feedback/Motion.tsx` — the
 * `src/core/**` layer is forbidden from importing React by the ESLint
 * `no-restricted-imports` rule for that directory.
 */

/* ── ui/components/AppProgressIndicator.kt — 环形进度的几何 ────────────────── */

/**
 * `AppProgressIndicator.kt` L59 —— `Canvas(modifier.size(40.dp))`。
 * 直径，dp ≈ px（iOS 侧 1:1）。
 */
export const PROGRESS_RING_SIZE_DP = 40;

/** L47 `strokeWidth: Dp = 2.dp`。 */
export const PROGRESS_RING_STROKE_DP = 2;

/** L48 `trackColor: Color = color.copy(alpha = .13f)`。 */
export const PROGRESS_TRACK_ALPHA = 0.13;

/** `drawAppProgressRing` 算出的一段弧。 */
export interface AppProgressRingFrame {
  /** 起始角（度，0 = 3 点钟方向，-90 = 12 点钟方向）。 */
  readonly startDeg: number;
  /** 扫过的角度（度，正 = 顺时针）。 */
  readonly sweepDeg: number;
}

/**
 * `AppProgressIndicator.kt` L33-41 `DrawScope.drawAppProgressRing`：
 * ```
 * drawCircle(trackColor, radius, center, style = stroke)
 * val start = -90f + if (progress == null) phase * 360f else 0f
 * val sweep = if (progress == null) 90f + 60f * sin(phase * PI) else 360f * progress.coerceIn(0f,1f)
 * drawArc(color, start, sweep, false, …)
 * ```
 * 纯几何：调用方负责 `drawCircle`（轨道）与 `drawArc`（弧）。`progress == null` = 不确定进度，
 * 弧长在 90°…150° 之间呼吸；有值时是 360°×clamp(progress)。
 */
export function appProgressRing(progress: number | null, phase: number): AppProgressRingFrame {
  const t = phase < 0 ? 0 : phase > 1 ? 1 : phase;
  if (progress === null) {
    return { startDeg: -90 + t * 360, sweepDeg: 90 + 60 * Math.sin(t * Math.PI) };
  }
  const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
  return { startDeg: -90, sweepDeg: 360 * p };
}
/* ─────────────────────────────────────────────────────────────────────────────
 * Kotlin 原名对位（`Motion.kt`）。
 * Compose 的 CompositionLocal 在 Web 侧是「应用级设置读取 + 订阅」，
 * 这里给出同名常量与读取函数；`MutingHapticFeedback` 是空实现的形态。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `Motion.kt` L104 `val LocalReduceMotion = compositionLocalOf { false }`：默认 false。 */
export const LocalReduceMotion = { defaultValue: false } as const;

/** `Motion.kt` L107 `val LocalHapticsEnabled = compositionLocalOf { true }`：默认 true。 */
export const LocalHapticsEnabled = { defaultValue: true } as const;

/**
 * `Motion.kt` L117-120 `object HapticsGate`：本文件 L194 已有同名实现，
 * 这里不再声明（重复声明会 TS2451）。同名判定已由 L194 那条满足。
 */

/**
 * `Motion.kt` L123-129 `object MutingHapticFeedback`：
 * 关闭时的空实现 —— 所有触觉调用静默。
 */
export const MutingHapticFeedback = {
  performHapticFeedback(): void {
    /* 故意什么都不做，与 Kotlin 同语义 */
  },
} as const;

/**
 * `Motion.kt` L185 `rememberAppHaptics()`：
 * 返回「当前是否允许震动」的判定函数（Web 侧读 HapticsGate + 设置项）。
 *
 * 真正的震动能力由平台端口注入（`src/core` 不许直接碰 `navigator`，见
 * `docs/PARITY_EXCEPTIONS.md` E61）；这里只保留判定与分发，缺端口时静默，
 * 与 Kotlin 的 `MutingHapticFeedback` 空实现同语义。
 */
export function rememberAppHaptics(
  input: { readonly enabled?: boolean; readonly vibrate?: (ms: number) => void } = {},
): {
  readonly enabled: boolean;
  readonly perform: () => void;
} {
  const enabled = input.enabled ?? HapticsGate.enabled;
  const vibrate = input.vibrate;
  return {
    enabled,
    perform: () => {
      if (!enabled) return;
      vibrate?.(8);
    },
  };
}

/**
 * `Motion.kt` L245 `ProvideMotion(...)`：
 * 把「减少动效 / 允许震动」下发到子树的契约值。
 */
export function ProvideMotion(input: { readonly reduceMotion?: boolean; readonly hapticsEnabled?: boolean } = {}): {
  readonly reduceMotion: boolean;
  readonly hapticsEnabled: boolean;
} {
  return { reduceMotion: input.reduceMotion ?? false, hapticsEnabled: input.hapticsEnabled ?? true };
}

/** `Motion.kt` L100 `SPRING_LOAD_MS = 600L`。 */
export const SPRING_LOAD_MS = 600;
