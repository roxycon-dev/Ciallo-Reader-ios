/**
 * WenkuContentPanel.tsx — `ui/wenku/WenkuGlass.kt` L679-712 的 React 版。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L681-686  `WenkuContentPanel(modifier, onClick, contentPadding = PaddingValues(16.dp),
 *             content: @Composable ColumnScope.() -> Unit)`
 *                                                              → `WenkuContentPanelProps`
 *   L687-690  `wenkuColors()` / `rememberWenkuAccessibility()` / `MutableInteractionSource` /
 *             `collectIsPressedAsState()`                        → `wenkuColorSet(isDark)` + `useWenkuPressScale`
 *   L691-695  `scale = animateFloatAsState(
 *                targetValue = if (pressed && onClick != null && !a11y.reduceMotion) 0.975f else 1f,
 *                animationSpec = if (pressed) WenkuMotion.contactSpec() else WenkuMotion.settleSpec())`
 *                                                              → `useWenkuPressScale({ scale: 0.975 })`
 *                                                                contact 120ms + ease / settle 420ms + settle
 *   L696-711  `Column(modifier.graphicsLayer{scale}.clip(WenkuTokens.shapes.Panel)
 *                .background(if (highContrast) panel else panel@.82)
 *                .border(.7.dp, outline@.42, Panel)
 *                .then(if (onClick != null) pullOutClickable(…) else Modifier)
 *                .padding(contentPadding))`
 *                                                              → `.wenku-content-panel` + 内联 `background` / `border-color` / `padding`
 *
 * 常量来源
 * ───────
 *   `WenkuTokens.PanelRadius` = 4.dp（`WenkuTokens.kt` L49）→ `WENKU_PANEL_RADIUS_PX`
 *   `panel` 亮 `0xFFFDFCFA` / 暗 `0xFF242424`（L33 / L40）→ `WENKU_TOKENS.panelLight` / `panelDark`
 *   `outline` 亮 `0xFFD9D5CA` / 暗 `0xFF3C3C3C`（`wenkuColors()` L260 / `OutlineDark` L43）
 *   `.82f` 底色 alpha（L700）、`.42f` 描边 alpha（L701）、`0.7.dp` 描边宽（L701）
 *   `contactSpec()` = 120ms + `WenkuMotion.ease`；`settleSpec()` = 420ms + `WenkuMotion.settle`
 *   （`WenkuTokens.kt` L179-197）→ `WENKU_PRESS_TRANSITION` / `WENKU_SETTLE_TRANSITION`
 *
 * 与 Kotlin 的差异
 * ───────────────
 *  * `Modifier` → `className` / `style`。
 *  * `a11y.highContrast` 在 Kotlin 里是 `rememberWenkuAccessibility()` 的系统级读取；Web 端由
 *    `useWenkuSurfaceA11y()` 复现（`prefers-contrast: more` / `forced-colors: active`，
 *    见 `WenkuAccessibility.tsx`），显式 prop `highContrast` 只作覆盖用。不传时按系统值，
 *    系统也没开就落到 `.82f` 半透明面板（Kotlin 的默认分支）。
 *  * 按压缩放改成**状态驱动**（`useWenkuPressScale`，与 Kotlin 的
 *    `collectIsPressedAsState → animateFloatAsState` 同一形状），不再只写 CSS `:active`：
 *    指针取消 / 键盘激活 / jsdom 下都能复现同一组 transform 与时长。
 */

import type { CSSProperties, ReactNode } from 'react';

import {
  useWenkuDark,
  useWenkuPressScale,
  useWenkuReducedMotion,
  useWenkuSurfaceA11y,
  wenkuTint,
  WENKU_PRESS_TRANSITION,
  WENKU_SETTLE_TRANSITION,
} from './WenkuGlass';
import { WENKU_MOTION, WENKU_RADII_DP, wenkuColorSet } from '@core/wenku/tokens';
import '../../../styles/wenku.css';

/** `WenkuTokens.PanelRadius`（`WenkuTokens.kt` L49）。 */
export const WENKU_PANEL_RADIUS_PX = WENKU_RADII_DP.panel;
/** `WenkuGlass.kt` L701 `border(0.7.dp, …)`。 */
export const WENKU_PANEL_BORDER_PX = 0.7;
/** `WenkuGlass.kt` L700 `colors.panel.copy(alpha = 0.82f)`。 */
export const WENKU_PANEL_BACKGROUND_ALPHA = 0.82;
/** `WenkuGlass.kt` L701 `colors.outline.copy(alpha = 0.42f)`。 */
export const WENKU_PANEL_BORDER_ALPHA = 0.42;
/** `WenkuGlass.kt` L684 `contentPadding: PaddingValues = PaddingValues(16.dp)`。 */
export const WENKU_PANEL_DEFAULT_PADDING_PX = 16;
/** `WenkuGlass.kt` L692 按压缩放。 */
export const WENKU_PANEL_PRESS_SCALE = 0.975;
/** `WenkuMotion.contactSpec()` 时长（`WenkuTokens.kt` L122）。 */
export const WENKU_PANEL_PRESS_MS = WENKU_MOTION.contactMs;
/** `WenkuMotion.settleSpec()` 时长（`WenkuTokens.kt` L123 `ENTER_MS`）。 */
export const WENKU_PANEL_SETTLE_MS = WENKU_MOTION.enterMs;
/** 与 `WenkuGlass.tsx` 同一份已烘好的 CSS 过渡串（contact 120ms + ease / settle 420ms + settle）。 */
export const WENKU_PANEL_PRESS_TRANSITION = WENKU_PRESS_TRANSITION;
export const WENKU_PANEL_SETTLE_TRANSITION = WENKU_SETTLE_TRANSITION;

export interface WenkuContentPanelProps {
  /** Kotlin `content: @Composable ColumnScope.() -> Unit`。 */
  readonly children?: ReactNode;
  /** Kotlin `onClick: (() -> Unit)? = null` —— 非空时整块可点并带 0.975 按压缩放。 */
  readonly onClick?: () => void;
  /** Kotlin `contentPadding: PaddingValues = PaddingValues(16.dp)`；数字按 px。 */
  readonly contentPadding?: number | string;
  /** Kotlin `a11y.highContrast`；不传时取系统偏好（`useWenkuSurfaceA11y()`）。 */
  readonly highContrast?: boolean;
  /** Kotlin `modifier` 的 className 部分。 */
  readonly className?: string;
  /** Kotlin `modifier` 的布局部分。 */
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 纸面内容面板：4px 圆角 / `panel@.82` 底 / 0.7px `outline@.42` 描边 / 16px 内边距，
 * 可点时按下缩放 0.975（contact 120ms → settle 420ms）。
 *
 * Kotlin: `ui/wenku/WenkuGlass.kt` L679-712（11 处生产引用）。
 */
export function WenkuContentPanel(props: WenkuContentPanelProps) {
  const dark = useWenkuDark();
  const reduceMotion = useWenkuReducedMotion();
  const colors = wenkuColorSet(dark);
  const panel = colors.panel;
  const outline = colors.outline;
  /**
   * `colors.panel` / `.outline`（`WenkuTokens.kt` L240-266 的亮/暗两支）。
   * `a11y.highContrast`（L700）在 Kotlin 里是系统级读取；Web 端默认取
   * `useWenkuAccessibility().highContrast`（`prefers-contrast: more` / `forced-colors: active`），
   * 显式 prop 仍可覆盖 —— 旧实现只有构建期参数，系统开关永远读不到。
   */
  const a11y = useWenkuSurfaceA11y({ highContrast: props.highContrast });
  const highContrast = a11y.highContrast;
  const background = highContrast ? wenkuTint(panel, 1) : wenkuTint(panel, WENKU_PANEL_BACKGROUND_ALPHA);

  const interactive = typeof props.onClick === 'function';
  const press = useWenkuPressScale({
    scale: WENKU_PANEL_PRESS_SCALE,
    enabled: interactive,
    reduceMotion,
    baseTransform: typeof props.style?.transform === 'string' ? props.style.transform : undefined,
  });

  const classNames = ['wenku-content-panel'];
  if (interactive) classNames.push('wenku-content-panel--interactive');
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  const padding =
    props.contentPadding === undefined
      ? `${String(WENKU_PANEL_DEFAULT_PADDING_PX)}px`
      : typeof props.contentPadding === 'number'
        ? `${String(props.contentPadding)}px`
        : props.contentPadding;

  const style = {
    // `--wenku-*` 自定义属性是 CSS 侧的钩子；直接内联 background/border 是为了
    // 在没有 `.wenku-root` 祖先的调用点（如详情页弹层）也拿得到正确纸色。
    '--wenku-panel-press': `${String(WENKU_PANEL_PRESS_SCALE)}`,
    '--wenku-panel-press-ms': `${String(WENKU_PANEL_PRESS_MS)}ms`,
    '--wenku-panel-settle-ms': `${String(WENKU_PANEL_SETTLE_MS)}ms`,
    background,
    border: `${String(WENKU_PANEL_BORDER_PX)}px solid ${wenkuTint(outline, WENKU_PANEL_BORDER_ALPHA)}`,
    padding,
    /**
     * L699 `clip(WenkuTokens.shapes.Panel)`：Kotlin 用圆角把内容裁在面板内，
     * CSS 的 `border-radius` 只圆边框、不裁子元素。这里补 `overflow: hidden`。
     */
    overflow: 'hidden',
    /** `press` 后展开（Kotlin `modifier.graphicsLayer{}` 叠在调用点 modifier 之外）。 */
    ...props.style,
    ...press.style,
  } as CSSProperties;

  if (!interactive) {
    return (
      <div
        className={classNames.join(' ')}
        style={style}
        data-wenku-content-panel=""
        data-testid={props.testId}
      >
        {props.children}
      </div>
    );
  }

  return (
    <div
      className={classNames.join(' ')}
      style={style}
      data-wenku-content-panel=""
      data-wenku-pressed={press.pressed ? 'true' : 'false'}
      data-testid={props.testId}
      role="button"
      tabIndex={0}
      onClick={() => {
        props.onClick?.();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onClick?.();
      }}
      {...press.handlers}
    >
      {props.children}
    </div>
  );
}

/** 供需要"跟随系统减少动效"的调用点复用：`WenkuGlass.kt` 的 `a11y.reduceMotion` 同一个判定。 */
export { useWenkuReducedMotion as useWenkuPanelReduceMotion };

export default WenkuContentPanel;
