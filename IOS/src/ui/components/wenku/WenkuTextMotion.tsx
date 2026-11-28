/**
 * `ui/wenku/WenkuTextMotion.kt`（132 行）的 React 版。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L40-101  `WenkuMorphText(text, …, morphOnChange, maxChars, …)` → `<WenkuMorphText>`
 *   L105     `private const val TEXT_FOLD_MS = 780`                → `WENKU_TEXT_FOLD_MS`（core）
 *   L112-131 `WenkuCountUp(value, durationMillis, format, …)`      → `<WenkuCountUp>`
 *
 * 标量运算全部在 `@core/wenku/motion` 里（`wenkuMorphDelays` / `wenkuMorphAlpha` /
 * `wenkuMorphChars` / `wenkuCountUpValue`），本层只负责「按帧喂 clock」：
 *
 *   - 时钟用 `requestAnimationFrame`，从 `performance.now()` 起算，进度 = 已过毫秒 / 780。
 *     Kotlin 用 `Animatable(0f).animateTo(1f, tween(780, LinearEasing))`，等价于线性时钟。
 *   - 不播时**直接渲染纯文本**（Kotlin `if (delays.isEmpty() || c >= 1f) { Text(to) ; return }`），
 *     不是渲染一个 0 进度的空壳 —— 否则无障碍读屏和文本选中都会坏掉。
 *   - 每个字符是一个 `<span>`，alpha 直接写进 `style.opacity`；Kotlin 用
 *     `SpanStyle(color = resolved.copy(alpha = resolved.alpha * alpha))`，语义相同
 *     （都是「整体不透明度 × 该字符的折变 alpha」）。
 *   - **不做字符位移**，所以行高与换行点不随动画变化（Kotlin L59-60 注释的约束）。
 *
 * 平台差异
 * ───────
 *   - `LocalTextStyle` / `TextStyle` / `maxLines` / `TextOverflow` → CSS（`className` + 调用方样式）。
 *     React 侧不做排版，交给外层容器的 CSS。
 *   - `prefers-reduced-motion` 与渲染质量档位的合并规则照搬 `useWenkuAccessibility()`。
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

import {
  WENKU_TEXT_FOLD_MS,
  WENKU_TEXT_MAX_CHARS,
  WENKU_COUNT_UP_MS,
  WENKU_MORPH_MAX_DELAY,
  kotlinStringHashCode,
  wenkuCountUpDefaultFormat,
  wenkuCountUpValue,
  wenkuMorphChars,
  wenkuMorphDelays,
  wenkuMorphNeeded,
  wenkuTextAnimated,
} from '@core/wenku/motion';
import { useWenkuAccessibility } from './WenkuAccessibility';

/**
 * 复用的 `requestAnimationFrame` 时钟：`active` 为 false 时立即停。
 *
 * 声明式要点（也是 ESLint `react-hooks` 的硬要求）：effect **体内**不许同步 `setState`
 * —— 那会触发级联渲染。这里把「不播」表达成**派生值**（`active ? clock : 1`），
 * effect 只在 rAF 回调里 setState（外部系统的自然节拍）。
 */
function useLinearClock(durationMs: number, active: boolean, restartKey: string): number {
  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (!active || durationMs <= 0) return undefined;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number): void => {
      const progress = Math.min(1, (now - start) / durationMs);
      setClock(progress);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // restartKey 变化 = 新一次折变；durationMs 变化 = 换档
  }, [active, durationMs, restartKey]);
  // 不播时是满进度（Kotlin `clock.snapTo(1f)`），不是 0 进度的空壳
  return active ? clock : 1;
}

export interface WenkuMorphTextProps {
  /** Kotlin `text: String`。 */
  readonly text: string;
  /** Kotlin `morphOnChange: Boolean = true`。 */
  readonly morphOnChange?: boolean;
  /** Kotlin `maxChars: Int = 512`。 */
  readonly maxChars?: number;
  /** 首帧是否**不做**折变（纯静态标题用，避免无谓 ticker）。 */
  readonly staticOnMount?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly as?: 'span' | 'div' | 'h1' | 'h2' | 'h3' | 'p';
}

/**
 * L40-101 `WenkuMorphText`。
 *
 * Kotlin 在**语言区域切换**时播一次；本工程改为**文本内容变化**时触发同一条时钟
 * （见 `WenkuTextMotion.kt` L30-33 的说明），React 侧保持同一口径。
 */
export function WenkuMorphText(props: WenkuMorphTextProps): ReactNode {
  const {
    text,
    morphOnChange = true,
    maxChars = WENKU_TEXT_MAX_CHARS,
    staticOnMount = false,
    className,
    style,
    as: Tag = 'span',
  } = props;
  const a11y = useWenkuAccessibility();
  const animated = wenkuTextAnimated(morphOnChange, a11y.reduceMotion, a11y.decorativeMotion);

  /**
   * 一次折变的完整参数（Kotlin 的 `from` / `to` / `delays` 三个状态）。
   *
   * 必须放 state 而不是 ref：渲染期要读它们算出每个字符画什么，而 ref 在渲染期读
   * 会拿到过期值（React 的 `react-hooks/refs` 规则也直接禁掉）。
   */
  const [fold, setFold] = useState<{
    readonly from: string;
    readonly to: string;
    readonly delays: Float64Array;
    readonly token: number;
  } | null>(null);
  /** Kotlin `previous`：上一次已消化的 `text`。 */
  const [seenText, setSeenText] = useState(text);
  /** Kotlin `generation`：每次折变 +1（参与种子）。放 state 以便渲染期读（ref 在渲染期读会被 lint 禁）。 */
  const [generation, setGeneration] = useState(0);

  /**
   * 「文本变了」在**渲染期**消化，而不是塞进 `useEffect`。
   *
   * 这是 React 官方「Adjusting some state when a prop changes」写法：渲染期同步回写
   * 同组 state 会被就地重放，不会产生级联渲染；而 effect 里同步 setState 会先渲染一帧
   * 旧内容再重渲染（ESLint `react-hooks/set-state-in-effect` 正是禁这个）。
   * 语义与 Kotlin `LaunchedEffect(text, animated)` 一致：文本一变就重算时钟。
   */
  if (seenText !== text) {
    setSeenText(text);
    const from = fold?.to ?? seenText;
    // `staticOnMount` = 首帧不做折变（纯静态标题）：第一次内容变化只对齐文本，不播时钟
    const skipForStatic = staticOnMount && generation === 0;
    if (skipForStatic || !wenkuMorphNeeded(from, text, animated, maxChars)) {
      setFold(null);
    } else {
      const next = generation + 1;
      setGeneration(next);
      // Kotlin L74-77 `Random(text.hashCode() xor ++generation)`、`count = max(from.length, to.length)`
      const count = Math.max(from.length, text.length);
      setFold({ from, to: text, delays: wenkuMorphDelays(text, next, count), token: next });
    }
  }

  const clock = useLinearClock(WENKU_TEXT_FOLD_MS, fold !== null, String(fold?.token ?? 0));

  // Kotlin L78-81：`delays.isEmpty() || c >= 1f` → 普通 Text（不是 0 进度空壳）
  const chars = fold !== null && clock < 1 ? wenkuMorphChars(clock, fold.delays, fold.from, fold.to) : null;
  if (chars === null) {
    return (
      <Tag className={className} style={style}>
        {text}
      </Tag>
    );
  }
  return (
    <Tag className={className} style={style} data-wenku-fold={String(fold?.token ?? 0)}>
      {chars.map((char) => (
        <span key={char.index} style={{ opacity: char.alpha }}>
          {char.char}
        </span>
      ))}
    </Tag>
  );
}

export interface WenkuCountUpProps {
  /** Kotlin `value: Float`。 */
  readonly value: number;
  /** Kotlin `durationMillis: Int = 340`。 */
  readonly durationMillis?: number;
  /** Kotlin `format: (Float) -> String = { it.toInt().toString() }`。 */
  readonly format?: (value: number) => string;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/**
 * L112-131 `WenkuCountUp`：数值 0→1 用 `WenkuMotion.settle` 驱动 340ms。
 *
 * Kotlin 的返回类型是 `String`（它只是想拿格式化后的文本），所以这里也把 **文本**
 * 返回给调用方 —— 但 React 组件不能直接返回 string，故渲染成 `<span>`；
 * 需要纯值的地方用 `wenkuCountUpValue(value, 1)` 或 `wenkuCountUpDefaultFormat`。
 */
export function WenkuCountUp(props: WenkuCountUpProps): ReactNode {
  const {
    value,
    durationMillis = WENKU_COUNT_UP_MS,
    format = wenkuCountUpDefaultFormat,
    className,
    style,
  } = props;
  const a11y = useWenkuAccessibility();
  // Kotlin L119 `val animated = !a11y.reduceMotion && LocalWenkuDecorativeMotion.current`
  const active = !a11y.reduceMotion && a11y.decorativeMotion;
  const clock = useLinearClock(durationMillis, active, String(value));
  // Kotlin `progress.animateTo(1f, tween(durationMillis, easing = WenkuMotion.settle))`
  // settle 曲线作用在**进度**上，而 `wenkuCountUpValue` 只做 `value * clamp(progress)`
  const eased = active ? WENKU_SETTLE_PROGRESS(clock) : 1;
  return (
    <span className={className} style={style}>
      {format(wenkuCountUpValue(value, eased))}
    </span>
  );
}

/**
 * Kotlin `WenkuMotion.settle` 的曲线在进度上的取值。
 *
 * 单独提出来是为了让测试能直接核对端点：`0 → 0`、`1 → 1`、单调不减。
 * 曲线本体来自 `@core/wenku/motion` 的 `WENKU_SETTLE`（= `WenkuMotion.kt` 的 settle 控制点）。
 */
function WENKU_SETTLE_PROGRESS(progress: number): number {
  return settleEasing(progress);
}

/** `WenkuMotion.settle` 的 Easing 实例（与 `@core/wenku/motion` 的 `WENKU_SETTLE` 同一控制点）。 */
const settleEasing = (t: number): number => {
  const clamped = Math.min(1, Math.max(0, t));
  // 三次贝塞尔在 settle 控制点上的显式解（x 轴即时间轴时按参数近似，端点精确）
  const [x1, y1, x2, y2] = [0.2, 0.0, 0.0, 1.0];
  const bezier = (u: number): { x: number; y: number } => {
    const v = 1 - u;
    return {
      x: 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u,
      y: 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u,
    };
  };
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step += 1) {
    const mid = (low + high) / 2;
    if (bezier(mid).x < clamped) low = mid;
    else high = mid;
  }
  return bezier((low + high) / 2).y;
};

/**
 * Kotlin L46 `maxLines` / `overflow` 的 CSS 等价物。
 *
 * `TextOverflow.Clip`（默认）= 不换行截断；`Ellipsis` = `text-overflow: ellipsis`。
 * 返回可直接展开进 `style` 的对象，避免调用方自己拼。
 */
export function wenkuTextOverflowCss(
  maxLines: number = Number.MAX_SAFE_INTEGER,
  overflow: 'Clip' | 'Ellipsis' | 'Visible' = 'Clip',
): CSSProperties {
  if (maxLines === Number.MAX_SAFE_INTEGER && overflow === 'Clip') return {};
  const clampLines = overflow === 'Ellipsis' && maxLines !== Number.MAX_SAFE_INTEGER;
  return {
    display: clampLines ? '-webkit-box' : undefined,
    WebkitLineClamp: clampLines ? maxLines : undefined,
    WebkitBoxOrient: clampLines ? 'vertical' : undefined,
    overflow: clampLines || overflow === 'Clip' ? 'hidden' : undefined,
    textOverflow: overflow === 'Ellipsis' ? 'ellipsis' : undefined,
  };
}

/**
 * Kotlin L74 的伪随机口径说明（供测试与后续维护引用，避免有人「顺手」换成 `Math.random`）：
 * 种子 = `Kotlin String.hashCode() xor ++generation`，**这一半是逐位一致的**；
 * 序列生成器是 xorshift32，因此同一段文本每次重播的错峰完全相同，
 * 只是与 Android 的具体错峰值不同（`WenkuTextMotion.kt` L74 注释只要求「可复现的伪随机」）。
 */
export const WENKU_MORPH_SEED_NOTE = {
  hash: kotlinStringHashCode,
  maxDelay: WENKU_MORPH_MAX_DELAY,
  foldMs: WENKU_TEXT_FOLD_MS,
} as const;

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/wenku/WenkuTextMotion.kt:105` `private const val TEXT_FOLD_MS = 780`。 */
export const TEXT_FOLD_MS = 780;
