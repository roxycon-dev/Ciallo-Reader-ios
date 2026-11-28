/**
 * WenkuReaderProgressSlider.tsx — `ui/wenku/WenkuMotion.kt` L493-525 的 React 版。
 *
 * 权威原文（Android 只读：`novel-reader@a9c3baa4`）：
 * ```kotlin
 * /** Inline reader_tools.dart scrubber. Keep drag previews separate from the commit. *\/
 * @Composable
 * internal fun WenkuReaderProgressSlider(
 *     value: Float,
 *     label: String,
 *     format: (Float) -> String,
 *     tint: Color,
 *     onValueChange: (Float) -> Unit,
 *     onCommit: () -> Unit,
 *     modifier: Modifier = Modifier,
 *     valueRange: ClosedFloatingPointRange<Float> = 0f..1f,
 *     enabled: Boolean = true,
 *     reverse: Boolean = false
 * ) {
 *     CompositionLocalProvider(LocalLayoutDirection provides if (reverse) LayoutDirection.Rtl else LayoutDirection.Ltr) {
 *         Slider(
 *             value = value.coerceIn(valueRange),
 *             onValueChange = onValueChange,
 *             onValueChangeFinished = onCommit,
 *             enabled = enabled,
 *             valueRange = valueRange,
 *             modifier = modifier.semantics {
 *                 contentDescription = label
 *                 stateDescription = format(value)
 *             },
 *             colors = SliderDefaults.colors(
 *                 thumbColor = tint,
 *                 activeTrackColor = tint,
 *                 inactiveTrackColor = tint.copy(alpha = .20f)
 *             )
 *         )
 *     }
 * }
 * ```
 *
 * Kotlin → TS 映射
 * ────────────────
 *   `value` / `valueRange`      → `value` / `valueRange`（默认 `{ start: 0, end: 1 }`）；
 *                                 `value.coerceIn(valueRange)` 见 `clampSliderValue()`。
 *   `label`                     → `aria-label`（`contentDescription`）。
 *   `format`                    → `aria-valuetext`（`stateDescription`）；调用点自己 `tr()`，
 *                                 本组件**不再**包一层（与 Kotlin 一致：`label` 是成品串）。
 *   `tint: Color`               → `tint?: string`（CSS 颜色）→ 行内 `color`；
 *                                 `.rd-chapter-slider-active` / `-thumb` 的 `background: currentColor`
 *                                 就是 `thumbColor` / `activeTrackColor`，
 *                                 `.rd-chapter-slider-inactive` 的 `color-mix(currentColor 20%)`
 *                                 就是 `inactiveTrackColor = tint.copy(alpha = .20f)`。
 *   `onValueChange`（拖拽预览） → `onValueChange`：只在输入**进行中**触发，不改宿主状态之外的东西。
 *   `onValueChangeFinished`     → `onCommit`：pointerup / pointercancel / blur / 键盘步进之后。
 *   `enabled`                   → `enabled`（默认 `true`）→ `input.disabled` + 所有输入路径的早退。
 *   `reverse`                   → `dir="rtl"`（Compose 的 `LocalLayoutDirection.Rtl` 在 DOM 侧的等价物，
 *                                 浏览器据此镜像 `input[type=range]`）。
 *   `modifier`                  → `className` / `style`。
 *
 * 与 Kotlin 的差异（均为宿主能力差异，行为一致）
 * ──────────────────────────────────────────────
 *  * `Slider` 是 Compose 的连续 Float 滑杆；DOM 的 `input[type=range]` 只能吃定点数，
 *    所以内部用 `WENKU_READER_SLIDER_TICKS = 1000` 个刻度承载整个值域（精度 = 跨度的 0.1%），
 *    对外暴露的仍是 `valueRange` 里的浮点值。既有页面实现用的就是同一套千分位换算。
 *  * `stateDescription = format(value)` 在 Kotlin 里格式化的是**未钳制**的入参
 *    （`Slider` 自己钳制后再画，二者可能不一致）；这里格式化**钳制后**的值，
 *    因为 `input` 的值与 `aria-valuetext` 必须描述同一个位置。0..1 的正常入参下两者完全相同。
 *  * Compose 的 `Slider` 自带 `ProgressBarRangeInfo(value, valueRange)` 语义，
 *    这里用 `aria-valuemin` / `aria-valuemax` / `aria-valuenow` 显式给出（原生 range 的
 *    隐式值是 0..1000 刻度，不加就会把刻度数当成逻辑值念给读屏）。
 *  * 键盘步进：Compose 连续滑杆的方向键按跨度的 1% 走，这里同值
 *    （`WENKU_READER_SLIDER_KEYBOARD_FRACTION = 0.01`，可由 `keyboardFraction` 覆盖）。
 *    Kotlin 侧一次按键也会以 `onValueChangeFinished` 收尾，所以这里「改值 + 立即提交」。
 *
 * 轨道原语：`.rd-chapter-slider*` 来自 `src/styles/reader.css`（本移植唯一的进度轨道定义，
 * `ReaderPage` 也在用）。本组件直接引入它，等价于 Kotlin 里 `Slider` 自带绘制 ——
 * 视觉常量只写一处，避免两个滑杆各抄一套数字后漂移。
 */

import { useRef, type CSSProperties, type ReactNode } from 'react';

import '../../../styles/reader.css';

/** Kotlin `inactiveTrackColor = tint.copy(alpha = .20f)`（`WenkuMotion.kt:521`）。 */
export const WENKU_READER_SLIDER_INACTIVE_ALPHA = 0.2;

/** DOM `<input type="range">` 的刻度数：整个值域切成 1000 份（0.1% 分辨率）。 */
export const WENKU_READER_SLIDER_TICKS = 1000;

/** 方向键一次走值域跨度的 1%（Compose 连续滑杆的键盘步进）。 */
export const WENKU_READER_SLIDER_KEYBOARD_FRACTION = 0.01;

/** Kotlin `valueRange: ClosedFloatingPointRange<Float> = 0f..1f`。 */
export interface WenkuReaderProgressRange {
  readonly start: number;
  readonly end: number;
}

/** 默认值域（与 Kotlin 的默认实参逐值一致）。 */
export const WENKU_READER_SLIDER_DEFAULT_RANGE: WenkuReaderProgressRange = { start: 0, end: 1 };

/** `value.coerceIn(valueRange)`（`WenkuMotion.kt:509`）。 */
export function clampSliderValue(value: number, range: WenkuReaderProgressRange): number {
  if (!Number.isFinite(value)) return range.start;
  return Math.min(Math.max(value, range.start), range.end);
}

/** 值 → 值域内的比例（0..1），用于 `--rd-slider-position` 与刻度换算。 */
export function sliderFraction(value: number, range: WenkuReaderProgressRange): number {
  const span = range.end - range.start;
  if (!(span > 0)) return 0;
  return (clampSliderValue(value, range) - range.start) / span;
}

/** 比例（0..1）→ 值域里的逻辑值。 */
export function sliderValueAtFraction(fraction: number, range: WenkuReaderProgressRange): number {
  const bounded = Math.min(Math.max(Number.isFinite(fraction) ? fraction : 0, 0), 1);
  return range.start + bounded * (range.end - range.start);
}

export interface WenkuReaderProgressSliderProps {
  /** Kotlin `value: Float` —— 宿主状态（预览期间由宿主换成预览值）。 */
  readonly value: number;
  /** Kotlin `label: String` —— 调用点已 `tr()` 过，落在 `aria-label`（`contentDescription`）。 */
  readonly label: string;
  /** Kotlin `format: (Float) -> String` —— 落在 `aria-valuetext`（`stateDescription`）。 */
  readonly format: (value: number) => string;
  /** Kotlin `onValueChange` —— 拖拽 / 输入过程中的预览值，**不是**提交。 */
  readonly onValueChange: (value: number) => void;
  /** Kotlin `onValueChangeFinished` —— 松手 / 取消 / 失焦 / 键盘步进之后。 */
  readonly onCommit: () => void;
  /** Kotlin `tint: Color` —— 拇指、已完成轨道实色；未完成轨道同色 20%。 */
  readonly tint?: string;
  /** Kotlin `valueRange = 0f..1f`。 */
  readonly valueRange?: WenkuReaderProgressRange;
  /** Kotlin `enabled = true`。 */
  readonly enabled?: boolean;
  /** Kotlin `reverse = false` —— `LocalLayoutDirection.Rtl`。 */
  readonly reverse?: boolean;
  /** 方向键步进占值域跨度的比例，默认 `WENKU_READER_SLIDER_KEYBOARD_FRACTION`。 */
  readonly keyboardFraction?: number;
  /** Kotlin `modifier` 的 className 部分。 */
  readonly className?: string;
  /** Kotlin `modifier` 的布局部分。 */
  readonly style?: CSSProperties;
  readonly 'data-testid'?: string;
}

/**
 * 阅读器进度滑杆（`reader_tools.dart` 的 scrubber）。**拖拽预览与提交严格分离**：
 * 输入过程中只发 `onValueChange`，松手 / 失焦 / 方向键之后才发 `onCommit`。
 */
export function WenkuReaderProgressSlider(
  props: WenkuReaderProgressSliderProps,
): ReactNode {
  const range = props.valueRange ?? WENKU_READER_SLIDER_DEFAULT_RANGE;
  const enabled = props.enabled !== false;
  /** Kotlin `Slider` 内部的 drag 状态：`onValueChangeFinished` 只在拖拽结束后发一次。 */
  const dragging = useRef(false);

  const clamped = clampSliderValue(props.value, range);
  const fraction = sliderFraction(clamped, range);
  const ticks = Math.round(fraction * WENKU_READER_SLIDER_TICKS);
  const stepFraction = props.keyboardFraction ?? WENKU_READER_SLIDER_KEYBOARD_FRACTION;

  const classNames = ['rd-chapter-slider'];
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  const style = {
    '--rd-slider-position': `${String(fraction * 100)}%`,
    ...(props.tint === undefined ? {} : { color: props.tint }),
    ...props.style,
  } as CSSProperties;

  return (
    <div
      className={classNames.join(' ')}
      style={style}
      dir={props.reverse === true ? 'rtl' : 'ltr'}
      data-wenku-reader-progress-slider=""
      data-testid={props['data-testid']}
    >
      <input
        className="rd-chapter-slider-input"
        type="range"
        min={0}
        max={WENKU_READER_SLIDER_TICKS}
        step={1}
        value={ticks}
        disabled={!enabled}
        aria-label={props.label}
        aria-valuetext={props.format(clamped)}
        aria-valuemin={range.start}
        aria-valuemax={range.end}
        aria-valuenow={clamped}
        onPointerDown={(event) => {
          if (!enabled) return;
          // Kotlin 只响应主指针；次要指针（第二根手指）不开启拖拽，也就不会提交。
          if (event.isPrimary === false) return;
          dragging.current = true;
        }}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          props.onCommit();
        }}
        onPointerCancel={() => {
          if (!dragging.current) return;
          dragging.current = false;
          props.onCommit();
        }}
        onBlur={() => {
          if (!dragging.current) return;
          dragging.current = false;
          props.onCommit();
        }}
        onChange={(event) => {
          if (!enabled) return;
          const next = sliderValueAtFraction(
            Number(event.currentTarget.value) / WENKU_READER_SLIDER_TICKS,
            range,
          );
          props.onValueChange(next);
          // 非拖拽路径（点击轨道、程序化设值）在 Kotlin 里也以 `onValueChangeFinished` 收尾。
          if (!dragging.current) props.onCommit();
        }}
        onKeyDown={(event) => {
          if (!enabled) return;
          const direction =
            event.key === 'ArrowLeft' || event.key === 'ArrowDown'
              ? -1
              : event.key === 'ArrowRight' || event.key === 'ArrowUp'
                ? 1
                : 0;
          if (direction === 0) return;
          event.preventDefault();
          const step = (range.end - range.start) * stepFraction;
          props.onValueChange(
            clampSliderValue(clamped + direction * step, range),
          );
          props.onCommit();
        }}
      />
      <span className="rd-chapter-slider-track" aria-hidden="true">
        <span className="rd-chapter-slider-active" />
        <span className="rd-chapter-slider-inactive" />
        <span className="rd-chapter-slider-thumb" />
      </span>
    </div>
  );
}

export default WenkuReaderProgressSlider;
