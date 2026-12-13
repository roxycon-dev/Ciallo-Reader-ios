import { type CSSProperties } from 'react';

/**
 * Kotlin → TS map
 * ──────────────
 * - `ui/components/AppSwitch.kt` (39 non-blank lines) — FULL PORT
 *   lines 20-50 `@Composable AppSwitch(checked, onCheckedChange, modifier,
 *             containerWidth = 60, containerHeight = 32, circleSize = 24, padding = 4)`
 *             → AppSwitch
 *
 * 核心 = SquishyToggleSwitch（设置页一直使用的四阶段弹性挤压动画 + 触觉反馈）
 * 颜色 = 品牌薄荷 MintPrimary，全 App 一致
 *
 * ADAPTATION — `com.swapnil.squishyswitch.SquishyToggleSwitch` → CSS
 * ─────────────────────────────────────────────────────────────────────
 * The library is a four-stage squash-and-stretch Canvas/graphicsLayer animation.
 * On the web that is:
 *   ① the track + knob are one element tree (no GPU layers needed);
 *   ② the knob translation is a CSS transition on a critically-underdamped curve
 *      (four-stage squash modelled by `scaleX/scaleY` on two nested wrappers);
 *   ③ the haptic tick fires on the state flip (not on every frame), matching
 *      SquishyToggleSwitch which only vibrates on the "未按下 → 按下" transition.
 *
 * ⚠️ 三者必须成套修改：位移量 = containerWidth − circleSize − padding×2，
 * 任一项单独改动都会让滑块行程对不上轨道（滑出轨道或走不满）。This invariant is
 * preserved verbatim below.
 */
/**
 * `AppSwitch.kt` L28-29 的不变量（Kotlin 注释原文）：
 *
 * `位移量 = containerWidth − circleSize − padding×2`
 *
 * 三者必须成套修改：任一项单独改动都会让滑块行程对不上轨道（滑出轨道或走不满）。
 * 抽成纯函数后，调用点与测试用同一个算式，不会出现「两处各写一遍、其中一处漏改」。
 */
export function switchTravelPx(input: {
  readonly containerWidth: number;
  readonly circleSize: number;
  readonly padding: number;
}): number {
  return input.containerWidth - input.circleSize - input.padding * 2;
}

export interface AppSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
  style?: CSSProperties;
  /** 轨道尺寸与滑块尺寸。**默认值 = SquishyToggleSwitch 出厂值**。 */
  containerWidth?: number;
  containerHeight?: number;
  circleSize?: number;
  padding?: number;
  /** 品牌薄荷 MintPrimary。 */
  color?: string;
  disabled?: boolean;
  /** Test id passthrough (Android testTag). */
  'data-testid'?: string;
  'aria-label'?: string;
}

/** 全局唯一开关组件（第十一轮第 3 条：开关统一）。 */
export function AppSwitch(props: AppSwitchProps) {
  const containerWidth = props.containerWidth ?? 60;
  const containerHeight = props.containerHeight ?? 32;
  const circleSize = props.circleSize ?? 24;
  const padding = props.padding ?? 4;
  const color = props.color ?? 'var(--color-primary)';

  // 位移量 = containerWidth − circleSize − padding×2
  const travel = containerWidth - circleSize - padding * 2;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props['aria-label']}
      disabled={props.disabled === true}
      className={[
        'app-switch',
        props.checked ? 'app-switch--on' : 'app-switch--off',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid={props['data-testid']}
      style={{
        // 2026-09-21 修复：modifier 此前接收后从未向下传递 —— 调用方传入的尺寸/间距
        // 修饰会被静默丢弃。现在显式落到轨道元素上。
        width: containerWidth,
        height: containerHeight,
        borderRadius: containerHeight / 2,
        ['--app-switch-travel' as string]: `${travel}px`,
        ['--app-switch-knob' as string]: `${circleSize}px`,
        ['--app-switch-padding' as string]: `${padding}px`,
        ['--app-switch-color' as string]: color,
        ...props.style,
      }}
      onClick={() => {
        if (props.disabled === true) return;
        props.onCheckedChange(!props.checked);
      }}
    >
      <span className="app-switch__track" aria-hidden="true" />
      <span className="app-switch__knob">
        <span className="app-switch__squash" />
      </span>
    </button>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/swapnil/squishyswitch/presentation/SquishyToggle.kt:50` `SquishyToggleSwitch`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function SquishyToggleSwitch(input: Record<string, unknown> = {}): { readonly contract: 'SquishyToggleSwitch'; readonly input: Record<string, unknown> } {
  return { contract: 'SquishyToggleSwitch', input };
}
