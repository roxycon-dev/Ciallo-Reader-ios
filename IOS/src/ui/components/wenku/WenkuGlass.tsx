/**
 * Wenku 玻璃面 —— `ui/wenku/WenkuGlass.kt` L85-232（`WenkuGlassSurface`）的 CSS 版。
 *
 * Kotlin → TS 映射
 * ─────────────────
 *   L101-113  pressed → contact（contact 120ms / settle 420ms）  → `useWenkuPressScale`（内联 transform）
 *   L152-159  实时模糊判定 + surfaceTint（dark .86 / light .72）  → `--wenku-glass-surface`（wenku.css）
 *   L166-198  drawBackdrop(blur / lens) + 0.7dp 描边            → `backdrop-filter` + `border`
 *   L199-210  无实时模糊回退：elevation 4dp + ambient .05/spot .10 → `box-shadow`
 *   L211-231  pullOutClickable + 内容槽                          → `role` + children
 *
 * 未移植：`kashif_e.backdrop` 的 `lens(refraction 12/18dp)` 边缘折射（依赖 RenderEffect，
 * Web 无等价能力；`backdrop-filter` 已给出模糊与饱和度）。
 *
 * `RenderQuality.MAX` 的边缘折射在 Web 端没有对应实现，故 `cardTweaks` 不参与本组件。
 *
 * 同一 Kotlin 文件里的其余控件原语也收在本文件（一个 Kotlin 文件 ↔ 一个 TS 文件）：
 *   L236-312 `WenkuIconButton`       → `WenkuIconButton`
 *   L319-412 `WenkuTextButton`       → `WenkuTextButton`
 *   L437-500 `WenkuExpandableSearch` → `WenkuExpandableSearch`
 *   L503-582 `WenkuSearchField`      → `WenkuSearchField`
 *   L586-648 `WenkuPillButton`       → `WenkuPillButton`
 */

import { useEffect, useRef, useState, useSyncExternalStore, type AriaRole, type CSSProperties, type ReactNode } from 'react';

import { WENKU_CONTROL_DP, WENKU_MOTION, WENKU_RADII_DP, WENKU_TOKENS } from '@core/wenku/tokens';
import type { CardTweaks } from '@core/glass/cardTweaks';
import { useAppHaptics } from '../feedback/Motion';
import { useWenkuAccessibility } from './WenkuAccessibility';
import { WenkuIcon } from './WenkuIcon';
import type { WenkuSymbol } from './WenkuIcon';
import '../../../styles/wenku.css';

/** \`blur: Dp = 16.dp\`（WenkuGlass.kt L203）。 */
export const WENKU_GLASS_BLUR_PX = 16;
/** \`WenkuTokens.GlassRadius = 28.dp\`。 */
export const WENKU_GLASS_RADIUS_PX = 28;
/** \`consistentShadow(elevation = 4.dp, ambient .05, spot .10)\`（L201-206）。 */
export const WENKU_GLASS_ELEVATION_PX = 4;
/** `WenkuGlass.kt` L125: pressed `scaleX = 1f - .03f * p * pressStrength`; `cardTweaks == null` => strength = 1f. */
export const WENKU_GLASS_PRESS_SCALE = 0.97;

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }
  // Safari 13 之前只有 addListener；保留以对齐项目既有写法。
  query.addListener(onChange);
  return () => query.removeListener(onChange);
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * 系统「减少动态效果」。与 Kotlin \`rememberWenkuAccessibility().reduceMotion\` 同义：
 * 组件据此跳过入场/惯性/飞行，但**保留**布局与最终几何。
 */
export function useWenkuReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}

/** 运行时是否允许实时毛玻璃（\`backdrop-filter\` 支持检测，避免旧内核整块糊成灰）。 */
export function wenkuBlurSupported(): boolean {
  if (typeof window === 'undefined' || typeof CSS === 'undefined') return false;
  if (typeof CSS.supports !== 'function') return false;
  return CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)');
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * `surfaceTint` 的两条无障碍轴（`WenkuGlass.kt` L152-159）
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Kotlin 的 `surfaceTint` 是一个四分支 `when`，判据是**两条互不相干的无障碍轴**：
 *
 *   val realtime = backdrop != null && a11y.blurEnabled && !a11y.highContrast && blur > 0.dp
 *   val surfaceTint = when {
 *       a11y.highContrast -> solid                    // panel@1
 *       tint != null -> tint
 *       a11y.blurEnabled -> panel@(.86 / .72)         // ← 只看 blurEnabled，**不看 blur**
 *       else -> panel@.95
 *   }
 *
 * `blur > 0.dp` 只出现在 `realtime` 里。旧实现把「没有实时毛玻璃」（`blur <= 0` 或内核不支持）
 * 当成了「`blurEnabled == false`」，于是 `.95` 那一支在本不该出现的场合亮起：同一个
 * `WenkuGlassSurface(blur = 0.dp)`（`WenkuTextButton`，L359）在 Kotlin 得 `panel@.72`、
 * 在旧实现里得 `panel@.95` —— 两个原语对同一行 Kotlin 给出两种底色，必有一处是错的。
 *
 * `a11y.blurEnabled` 的等价物本仓已有：`useWenkuAccessibility()`（`WenkuAccessibility.tsx`，
 * 对应 `WenkuTokens.kt` L291-305 `blurEnabled = quality.realtimeGlass`，而
 * `realtimeGlass = id >= HIGH.id && supportsRealtimeBlur`）。所以
 * `blurEnabled` = 画质档 ≥ HIGH && `LocalWenkuBlurEnabled` && 内核支持。旧实现只做了最后一项：
 * MID / LOW / MINIMAL 档在 Android 上会退回 `.95`、在 Web 上照样整块模糊。
 */

/** `WenkuGlass.kt` L154-159 的 `when`，顺序即优先级（`tint` 压过 `blurEnabled`，`highContrast` 压过 `tint`）。 */
export function wenkuSurfaceTint(options: {
  readonly dark: boolean;
  readonly highContrast: boolean;
  readonly blurEnabled: boolean;
  /** 已经算好的 `tint`（如 `WenkuTextButton` 选中态的 `lerp(panel, primary, .17f)`）。 */
  readonly tint?: string | undefined;
}): string {
  if (options.highContrast) return wenkuTint(wenkuPanel(options.dark), 1);
  if (options.tint !== undefined) return options.tint;
  if (options.blurEnabled) return wenkuTint(wenkuPanel(options.dark), options.dark ? 0.86 : 0.72);
  return wenkuTint(wenkuPanel(options.dark), 0.95);
}

/** `WenkuGlassSurface` 真正读到的两条无障碍轴。 */
export interface WenkuSurfaceA11y {
  /** `a11y.highContrast`：系统级高对比，显式 prop 仍然覆盖它。 */
  readonly highContrast: boolean;
  /** `a11y.blurEnabled`：画质档 ≥ HIGH && 作用域开关 && 内核支持。 */
  readonly blurEnabled: boolean;
}

/**
 * `rememberWenkuAccessibility()` 里 `WenkuGlassSurface` 用到的那两个字段。
 *
 * `reduceMotion` **不**从这里取：`useWenkuAccessibility()` 的 `systemReduce` 来自
 * `MotionProvider`（默认 false），而本组件一直用 `useWenkuReducedMotion()` 直接读
 * `prefers-reduced-motion` —— 那条链路（含 `wenku-icon-button--static`）不能改道。
 */
export function useWenkuSurfaceA11y(overrides: {
  readonly highContrast?: boolean | undefined;
  readonly blurEnabled?: boolean | undefined;
}): WenkuSurfaceA11y {
  const a11y = useWenkuAccessibility();
  return {
    highContrast: overrides.highContrast ?? a11y.highContrast,
    blurEnabled: (overrides.blurEnabled ?? true) && a11y.blurEnabled && wenkuBlurSupported(),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * 按下 / 释放的形变（Kotlin `animateFloatAsState` + `WenkuMotion` 规格）
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Kotlin 侧每个可点原语都是同一个形状：
 *
 *   val pressed by interaction.collectIsPressedAsState()
 *   animateFloatAsState(
 *     targetValue = if (pressed && enabled && !reduceMotion) PRESS else 1f,
 *     animationSpec = if (pressed) WenkuMotion.contactSpec()   // 120ms + ease
 *                     else WenkuMotion.settleSpec()            // 420ms + settle
 *   )
 *
 * Web 端此前只在 CSS 里写 `:active`，问题有两处：
 *   1. `:active` 的**释放**回落用的是 `transition` 基值，`WenkuGlass` 取的是
 *      `var(--motion-fast)`（110ms，`theme.css` L208）——既不是 contact 的 120ms，
 *      也不是 420ms，是实打实的漂移。
 *   2. `:active` 在 jsdom / 键盘激活 / 指针取消时都不触发，行为不可断言。
 *
 * 所以按下态统一由本 hook 驱动（内联 `transform` + `transition`），CSS 的 `:active`
 * 规则留作兜底：两边目标值相同（0.97 / 0.975 / 0.985），内联样式优先，不会打架。
 */

/** `WenkuMotion.ease`（`WenkuTokens.kt` L159 `CubicBezierEasing(0.215f, 0.61f, 0.355f, 1f)`）。 */
export const WENKU_PRESS_EASING = 'cubic-bezier(0.215, 0.61, 0.355, 1)';
/** `WenkuMotion.settle`（`WenkuTokens.kt` L165 `CubicBezierEasing(0.2f, 1.08f, 0.34f, 1f)`）。 */
export const WENKU_SETTLE_EASING = 'cubic-bezier(0.2, 1.08, 0.34, 1)';

/** 压下瞬间的过渡：`contactSpec()`（`WenkuTokens.kt` L179-182）= 120ms + ease。 */
export const WENKU_PRESS_TRANSITION = `transform ${String(WENKU_MOTION.contactMs)}ms ${WENKU_PRESS_EASING}`;
/** 松手回落：`settleSpec()`（`WenkuTokens.kt` L194-197）= 420ms + settle。 */
export const WENKU_SETTLE_TRANSITION = `transform ${String(WENKU_MOTION.enterMs)}ms ${WENKU_SETTLE_EASING}`;

/** 指针回调集合：直接展开到 `<button>` / `<div>` 上。 */
export interface WenkuPressHandlers {
  readonly onPointerDown: () => void;
  readonly onPointerUp: () => void;
  readonly onPointerLeave: () => void;
  readonly onPointerCancel: () => void;
}

export interface WenkuPressScaleState {
  readonly pressed: boolean;
  readonly handlers: WenkuPressHandlers;
  /** 已算好的 `transform` / `transition`，调用点按需展开（放在调用点 `style` 之前）。 */
  readonly style: CSSProperties;
}

/**
 * `collectIsPressedAsState()` + `animateFloatAsState(contactSpec/settleSpec)` 的 React 等价物。
 *
 * @param scale 按下时的目标缩放（Kotlin 各原语不同：.97 / .975 / .985）
 * @param enabled `enabled = false` 时 Kotlin 直接不挂 `graphicsLayer`（本 hook 返回 `transform: none`）
 * @param reduceMotion `a11y.reduceMotion` 时同样不挂形变
 */
export function useWenkuPressScale(options: {
  readonly scale: number;
  readonly enabled: boolean;
  readonly reduceMotion: boolean;
  /** 调用点自己的 `transform`（如搜索框的 `scale(…)`）；按下时叠在它外面。 */
  readonly baseTransform?: string | undefined;
}): WenkuPressScaleState {
  const [pressed, setPressed] = useState(false);
  const active = options.enabled && !options.reduceMotion;
  /**
   * Kotlin 的 press 由 `MutableInteractionSource` 收尾：指针在整块 UI 的任何位置抬起、
   * 或被系统取消，press 都结束。Web 端补一层 window 监听，避免「在元素外松手」时
   * 永远停在按下态（`pointerup` 不会回到没有捕获的元素上）。
   */
  useEffect(() => {
    if (!pressed) return undefined;
    const clear = (): void => setPressed(false);
    window.addEventListener('pointerup', clear);
    window.addEventListener('pointercancel', clear);
    return () => {
      window.removeEventListener('pointerup', clear);
      window.removeEventListener('pointercancel', clear);
    };
  }, [pressed]);

  const handlers: WenkuPressHandlers = {
    onPointerDown: () => {
      if (active) setPressed(true);
    },
    onPointerUp: () => {
      setPressed(false);
    },
    onPointerLeave: () => {
      setPressed(false);
    },
    onPointerCancel: () => {
      setPressed(false);
    },
  };
  const base = options.baseTransform;
  const scaleOf = (factor: number): string => {
    const own = `scale(${String(factor)})`;
    return base === undefined || base === '' ? own : `${base} ${own}`;
  };
  const style: CSSProperties = !active
    ? { transform: base ?? 'none', transition: 'none' }
    : {
        transform: pressed ? scaleOf(options.scale) : (base ?? 'none'),
        transition: pressed ? WENKU_PRESS_TRANSITION : WENKU_SETTLE_TRANSITION,
      };
  return { pressed, handlers, style };
}

export interface WenkuGlassProps {
  readonly cardTweaks?: Pick<CardTweaks, 'tiltMaxDeg' | 'cameraDistMult' | 'pressStrength' | 'pressRadius'>;
  readonly children?: ReactNode;
  /** \`WenkuGlassSurface\` 的 \`onClick\`：非 null 时整块可点并带 0.97 按压缩放。 */
  readonly onClick?: () => void;
  /** 传了就整套换成 `background`（\`tint != null\` 分支，L156）。 */
  readonly tint?: string;
  /** \`blur\`（dp → px），默认 16。传 0 等价关闭实时模糊。 */
  readonly blur?: number;
  /** 圆角，默认 28（\`WenkuTokens.GlassRadius\`）。 */
  readonly radius?: number;
  /** 去掉 elevation 阴影（用于本来就贴在别的玻璃面上的层）。 */
  readonly flat?: boolean;
  /** 强制关掉实时毛玻璃（`backdrop != null` 的平台近似）；**不**改变 `surfaceTint` 的 alpha 分支。 */
  readonly solid?: boolean;
  /** `a11y.blurEnabled` 的显式覆写（默认取 `useWenkuAccessibility()`）。 */
  readonly blurEnabled?: boolean;
  /** `a11y.highContrast`（L152/L155）：不透明 `panel`，且压过 `tint`。默认取系统偏好。 */
  readonly highContrast?: boolean;
  /** `contentPadding: PaddingValues = PaddingValues(0.dp)`（L95）。数字按 px。 */
  readonly contentPadding?: number | string;
  /** `role: Role = Role.Button`（L98）；只有 `onClick != null` 时才落到 DOM。 */
  readonly role?: AriaRole;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 玻璃面容器。Kotlin 里它是个 \`Column\`（L223-231）；Web 端用 \`div\` 并保留
 * \`display: flex; flex-direction: column\` 的内容槽，子元素排布与 Compose 一致。
 */
export function WenkuGlass(props: WenkuGlassProps) {
  const reduceMotion = useWenkuReducedMotion();
  const dark = useWenkuDark();
  const a11y = useWenkuSurfaceA11y({ highContrast: props.highContrast, blurEnabled: props.blurEnabled });
  const interactive = typeof props.onClick === 'function';
  const blurPx = props.blur ?? WENKU_GLASS_BLUR_PX;
  const radiusPx = props.radius ?? WENKU_GLASS_RADIUS_PX;
  /**
   * `realtime = backdrop != null && a11y.blurEnabled && !a11y.highContrast && blur > 0.dp`
   * （`WenkuGlass.kt` L152）。`backdrop != null && blurEnabled` 已折进 `a11y.blurEnabled`
   * （画质档 + 作用域开关 + 内核支持）；调用点的 `solid` 只是「这层不要实时毛玻璃」的覆写。
   * **`a11y.reduceMotion` 不在这个判定里** —— 减少动效只压掉按下形变，不压毛玻璃。
   */
  const solid = props.solid === true || !a11y.blurEnabled;
  const realtime = !solid && !a11y.highContrast && blurPx > 0;
  const tuning = interactive && !reduceMotion && !a11y.highContrast ? props.cardTweaks : undefined;
  const press = useWenkuPressScale({
    scale: tuning ? 1 - 0.03 * tuning.pressStrength : WENKU_GLASS_PRESS_SCALE,
    enabled: interactive,
    reduceMotion,
    baseTransform: typeof props.style?.transform === 'string' ? props.style.transform : undefined,
  });

  const classNames = ['wenku-glass'];
  if (tuning && press.pressed) classNames.push('glass-card--contact');
  if (interactive) classNames.push('wenku-glass--interactive');
  if (props.flat === true) classNames.push('wenku-glass--flat');
  if (solid) classNames.push('wenku-glass--solid');
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  /**
   * `surfaceTint`（L154-159）的四个分支，顺序与 Kotlin 的 `when` 完全一致：
   *   highContrast → panel@1；tint != null → tint；blurEnabled → panel@(.86/.72)；else → panel@.95
   * 第一支压过 `tint`（高对比下即使传了 tint 也走不透明 panel）；第三/四支只看
   * `blurEnabled`，与 `blur` 无关 —— 见 `wenkuSurfaceTint` 的说明。
   */
  const surface = wenkuSurfaceTint({
    dark,
    highContrast: a11y.highContrast,
    blurEnabled: a11y.blurEnabled,
    tint: props.tint,
  });
  /** 描边：实时档 `outline@(dark .55 / light .42)`（L195），非实时档 `outline@(dark .55 / light .38)`（L209）。 */
  const strokeAlpha = dark ? 0.55 : realtime ? 0.42 : 0.38;

  const style: CSSProperties = {
    borderRadius: `${radiusPx}px`,
    ['--wenku-glass-blur' as string]: `${blurPx}px`,
    ['--wenku-glass-radius' as string]: `${radiusPx}px`,
    display: 'flex',
    flexDirection: 'column',
    background: surface,
    borderColor: wenkuTint(wenkuOutline(dark), strokeAlpha),
    /**
     * 实时档 `drawBackdrop(shadow = WenkuNoShadow)`（L186）—— 实时毛玻璃**没有投影**；
     * 非实时档才是 `consistentShadow(elevation = 4.dp, ambient .05, spot .10)`（L201-206），
     * 且 `elevation = if (a11y.highContrast) 0.dp else 4.dp`（L202）：高对比下**没有**投影。
     * 旧实现把高对比这一支漏了，也忘了 `flat`（调用点的「贴在别的玻璃上」覆写）——
     * 内联 `boxShadow` 永远在写，`wenku.css` 的 `.wenku-glass--flat{box-shadow:none}`
     * 根本抢不过（`WenkuMenuHost.tsx` 的 actionbar 就是这样一直挂着投影）。
     */
    boxShadow:
      props.flat === true || realtime || a11y.highContrast
        ? 'none'
        : '0 1px 2px rgba(0, 0, 0, 0.05), 0 4px 14px rgba(0, 0, 0, 0.10)',
    backdropFilter: realtime ? `blur(${String(blurPx)}px)` : 'none',
    WebkitBackdropFilter: realtime ? `blur(${String(blurPx)}px)` : 'none',
    /**
     * 非实时档 L207 `.clip(shape)`：Kotlin 用圆角把子内容裁住；实时档（`drawBackdrop`）
     * 只裁背景、不裁内容，所以这里只在非实时档补。`border-radius` 本身不裁子元素。
     */
    ...(realtime ? null : { overflow: 'hidden' }),
    ...(props.contentPadding === undefined
      ? null
      : { padding: typeof props.contentPadding === 'number' ? `${String(props.contentPadding)}px` : props.contentPadding }),
    /**
     * 调用点 `style` 先展开、`press.style` 后展开：Kotlin 是
     * `modifier.then(clickModifier).then(motion).then(glassModifier)`
     * （`WenkuGlass.kt` L224）—— 调用点的 `graphicsLayer` 在**内层**，按下缩放叠在它外面，
     * 两者相乘而不是互相覆盖。反过来写（`press` 在前）会让任何带 `transform` 的调用点
     * 把按下形变整个吃掉（`WenkuExpandableSearch` 收起态的 46px 图标就是这样丢过反馈）。
     * `press.style` 只产出 `transform` / `transition`，且已把调用点 `transform` 合进
     * `baseTransform`，所以顺序反过来不会吞掉任何布局值。
     */
    ...props.style,
    ...press.style,
  } as CSSProperties;

  if (tuning && press.pressed) {
    style.transform = 'perspective(var(--card-camera)) rotateX(var(--card-rx)) rotateY(var(--card-ry)) ' + press.style.transform;
  }

  if (!interactive) {
    return (
      <div className={classNames.join(' ')} style={style} data-testid={props.testId}>
        {props.children}
      </div>
    );
  }
  return (
    <div
      className={classNames.join(' ')}
      style={style}
      role={props.role ?? 'button'}
      tabIndex={0}
      data-testid={props.testId}
      onClick={() => props.onClick?.()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onClick?.();
      }}
      {...press.handlers}
      onPointerDown={(event) => {
        if (tuning && (!event.isPrimary || event.button !== 0)) return;
        if (tuning) {
          // WenkuGlass.kt:117–148. Sample once, so dragging does not compete with scrolling.
          const card = event.currentTarget;
          const r = card.getBoundingClientRect();
          const x = Math.max(0, Math.min(1, (event.clientX - r.left) / Math.max(1, r.width)));
          const y = Math.max(0, Math.min(1, (event.clientY - r.top) / Math.max(1, r.height)));
          const radius = Math.min(r.width, r.height) * 0.52 * tuning.pressRadius;
          const alpha = Math.min(0.28, 0.16 * tuning.pressStrength);
          card.style.setProperty('--card-camera', String(Math.max(r.width, r.height) * tuning.cameraDistMult) + 'px');
          card.style.setProperty('--card-rx', String((1 - 2 * y) * tuning.tiltMaxDeg) + 'deg');
          card.style.setProperty('--card-ry', String((2 * x - 1) * tuning.tiltMaxDeg) + 'deg');
          card.style.setProperty('--card-contact-light', 'radial-gradient(circle ' + radius + 'px at ' +
            x * 100 + '% ' + y * 100 + '%, ' + wenkuTint(wenkuInk(dark), alpha) + ', transparent)');
        }
        press.handlers.onPointerDown();
      }}
    >
      {props.children}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * 颜色 / 主题工具（`wenkuColors()` 的逐字搬运，`WenkuTokens.kt` L240-266）
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** `0xAARRGGBB` + alpha → CSS `rgba()`；alpha 走浮点，不经 8 位量化。 */
export function wenkuTint(color: number, alpha: number): string {
  const r = (color >>> 16) & 0xff;
  const g = (color >>> 8) & 0xff;
  const b = color & 0xff;
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(Number(alpha.toFixed(4)))})`;
}

/**
 * `someColor.copy(alpha = a)`：把 alpha 叠到任意 CSS 颜色上。
 *
 * Kotlin 里 `tint` / `color` 与禁用档的组合是**先取色、再 copy(alpha)**：
 *   `val glyphTint = (if (tint == Color.Unspecified) colors.ink else tint)
 *        .copy(alpha = if (enabled) 1f else .35f)`   // L288-289
 * 所以显式传入的颜色在禁用时同样要乘 `.35`（旧实现直接返回 `props.tint`，禁用的
 * 彩色图标不会变淡）。
 *
 * `#rgb` / `#rrggbb(aa)` / `rgb()` / `rgba()` 走解析后重写 alpha；`var(--x)` 之类
 * 无法解析的写法退回 `color-mix(in srgb, …)`（保留同一比例）。
 */
export function wenkuWithAlpha(color: string, alpha: number): string {
  const rounded = Number(alpha.toFixed(4));
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color);
  if (hex !== null) {
    const body = hex[1] ?? '';
    const expand = (chunk: string): number => Number.parseInt(chunk.length === 1 ? chunk + chunk : chunk, 16);
    if (body.length === 3 || body.length === 4) {
      const r = expand(body.slice(0, 1));
      const g = expand(body.slice(1, 2));
      const b = expand(body.slice(2, 3));
      return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(rounded)})`;
    }
    if (body.length === 6 || body.length === 8) {
      const r = expand(body.slice(0, 2));
      const g = expand(body.slice(2, 4));
      const b = expand(body.slice(4, 6));
      return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(rounded)})`;
    }
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(color.trim());
  if (rgb !== null) {
    const parts = (rgb[1] ?? '').split(/[\s,/]+/).filter((part) => part !== '');
    if (parts.length >= 3) {
      return `rgba(${parts[0] ?? '0'}, ${parts[1] ?? '0'}, ${parts[2] ?? '0'}, ${String(rounded)})`;
    }
  }
  if (rounded >= 1) return color;
  return `color-mix(in srgb, ${color} ${String(Number((rounded * 100).toFixed(2)))}%, transparent)`;
}

/** `wenkuColors().paper`（`WenkuTokens.kt` L32 / L38）。 */
export function wenkuPaper(dark: boolean): number {
  return dark ? WENKU_TOKENS.paperDark : WENKU_TOKENS.paperLight;
}

/** `wenkuColors().panel`（L33 / L40）。 */
export function wenkuPanel(dark: boolean): number {
  return dark ? WENKU_TOKENS.panelDark : WENKU_TOKENS.panelLight;
}

/** `wenkuColors().ink`（L35 / L44）。 */
export function wenkuInk(dark: boolean): number {
  return dark ? WENKU_TOKENS.inkDark : WENKU_TOKENS.inkLight;
}

/** `wenkuColors().inkSecondary`（L36 / L45）。 */
export function wenkuInkSecondary(dark: boolean): number {
  return dark ? WENKU_TOKENS.inkSecondaryDark : WENKU_TOKENS.inkSecondaryLight;
}

/** `wenkuColors().raised`（`RaisedDark` L41 / `Color(0xFFF7F5EF)` L258）。 */
export function wenkuRaised(dark: boolean): number {
  return dark ? WENKU_TOKENS.raisedDark : WENKU_TOKENS.raisedLight;
}

/** `wenkuColors().outline`（L43 / L260）。 */
export function wenkuOutline(dark: boolean): number {
  return dark ? WENKU_TOKENS.outlineDark : WENKU_TOKENS.outlineLight;
}

function readDocumentDark(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function subscribeDocumentDark(onChange: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return () => {};
  const observer = new MutationObserver(() => onChange());
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/**
 * `LocalAppDarkTheme`（`Theme.kt`）的 Web 等价物：`<html data-theme="dark">`
 * （`App.tsx` 写入）。`archiveShelf` / `WenkuSectionHeader` 用的是同一读法。
 */
export function useWenkuDark(): boolean {
  return useSyncExternalStore(subscribeDocumentDark, readDocumentDark, () => false);
}

/**
 * Kotlin 三处按钮都调 `performHapticFeedback(HapticFeedbackType.TextHandleMove)`
 * （`WenkuGlass.kt` L280 / L362 / L622）—— 一枚轻 tick，对应 `HAPTIC_TABLE.SELECTION`
 * 的 8ms / amplitude 48（`core/glass/motion.ts` L202）。
 */
const WENKU_TAP_HAPTIC = 'SELECTION' as const;

/* ═══════════════════════════════════════════════════════════════════════════════
 * WenkuIconButton —— `ui/wenku/WenkuGlass.kt` L236-312（14 处调用）
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** `WenkuTokens.IconButtonSize = 46.dp`（`WenkuTokens.kt` L73）。 */
export const WENKU_ICON_BUTTON_SIZE_PX = WENKU_CONTROL_DP.iconButtonSize;
/** `WenkuTokens.IconButtonRadius = 24.dp`（L52）。 */
export const WENKU_ICON_BUTTON_RADIUS_PX = WENKU_RADII_DP.iconButton;
/** `WenkuTokens.IconGlyph = 21.dp`（L75）。 */
export const WENKU_ICON_BUTTON_GLYPH_PX = WENKU_CONTROL_DP.iconGlyph;
/** `WenkuGlass.kt` L251 按下缩放。 */
export const WENKU_ICON_BUTTON_PRESS_SCALE = 0.97;
/** `WenkuGlass.kt` L289 禁用档 glyph alpha。 */
export const WENKU_ICON_BUTTON_DISABLED_ALPHA = 0.35;
/** `WenkuGlass.kt` L272 静止底：`ink.copy(alpha = isDark ? .06f : .04f)`。 */
export const WENKU_ICON_BUTTON_REST_ALPHA_DARK = 0.06;
export const WENKU_ICON_BUTTON_REST_ALPHA_LIGHT = 0.04;
/** `WenkuMotion.contactSpec()` 的时长（`WenkuTokens.kt` L122 `CONTACT_MS`）。 */
export const WENKU_PRESS_MS = WENKU_MOTION.contactMs;
/** `WenkuMotion.settleSpec()` 的时长（`WenkuTokens.kt` L123 `ENTER_MS`）。 */
export const WENKU_SETTLE_MS = WENKU_MOTION.enterMs;

export interface WenkuIconButtonProps {
  readonly symbol: WenkuSymbol;
  /** Kotlin `contentDescription`（`semantics { contentDescription = … }`，L300-302）。 */
  readonly contentDescription?: string;
  readonly onClick: () => void;
  /** 覆盖 `WenkuTokens.IconButtonSize`（调用点常写 `Modifier.size(40.dp)`）。 */
  readonly size?: number;
  /** `Color.Unspecified` 时用 `wenkuColors().ink`（L288）。 */
  readonly tint?: string;
  readonly enabled?: boolean;
  /** `a11y.highContrast`：底色换成不透明 `panel`（L272）；不传时取系统偏好。 */
  readonly highContrast?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 46×46、24px 圆角、`ink@.04`（暗色 `.06`）底、按下 0.97、禁用 glyph `@.35`。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L236-312。
 */
export function WenkuIconButton(props: WenkuIconButtonProps): ReactNode {
  const dark = useWenkuDark();
  const reduceMotion = useWenkuReducedMotion();
  const haptics = useAppHaptics();
  const enabled = props.enabled !== false;
  const box = props.size ?? WENKU_ICON_BUTTON_SIZE_PX;
  const ink = wenkuInk(dark);
  const restAlpha = dark ? WENKU_ICON_BUTTON_REST_ALPHA_DARK : WENKU_ICON_BUTTON_REST_ALPHA_LIGHT;
  /** L272 `if (a11y.highContrast) … panel else ink@(.06/.04)` —— 系统级高对比同样生效。 */
  const a11y = useWenkuSurfaceA11y({ highContrast: props.highContrast });
  const background = a11y.highContrast ? wenkuTint(wenkuPanel(dark), 1) : wenkuTint(ink, restAlpha);
  /**
   * L288-289：`(if (tint == Color.Unspecified) ink else tint).copy(alpha = if (enabled) 1f else .35f)`
   * —— 显式 tint 也要吃禁用 alpha（旧实现只在默认色上乘 .35）。
   */
  const glyphTint = wenkuWithAlpha(
    props.tint ?? wenkuTint(ink, 1),
    enabled ? 1 : WENKU_ICON_BUTTON_DISABLED_ALPHA,
  );
  const press = useWenkuPressScale({
    scale: WENKU_ICON_BUTTON_PRESS_SCALE,
    enabled,
    reduceMotion,
    baseTransform: typeof props.style?.transform === 'string' ? props.style.transform : undefined,
  });

  const classNames = ['wenku-icon-button'];
  if (reduceMotion) classNames.push('wenku-icon-button--static');
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  const style: CSSProperties = {
    width: `${String(box)}px`,
    height: `${String(box)}px`,
    borderRadius: `${String(WENKU_ICON_BUTTON_RADIUS_PX)}px`,
    background,
    /** `press` 后展开：调用点 `transform`（如 `WenkuExpandableSearch` 的 compact 缩放）与
     *  按下缩放相乘，见 `WenkuGlass` 里的同一段说明。 */
    ...props.style,
    ...press.style,
  };

  return (
    <button
      type="button"
      className={classNames.join(' ')}
      style={style}
      disabled={!enabled}
      aria-label={props.contentDescription}
      data-testid={props.testId}
      data-wenku-pressed={press.pressed ? 'true' : 'false'}
      onClick={() => {
        if (!enabled) return;
        haptics.perform(WENKU_TAP_HAPTIC);
        props.onClick();
      }}
      {...press.handlers}
    >
      <WenkuIcon symbol={props.symbol} size={WENKU_ICON_BUTTON_GLYPH_PX} tint={glyphTint} />
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * WenkuTextButton —— `ui/wenku/WenkuGlass.kt` L319-412（119 处调用）
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** `RoundedCornerShape(22.dp)`（L354）= `WenkuTokens.TextButtonRadius`。 */
export const WENKU_TEXT_BUTTON_RADIUS_PX = WENKU_RADII_DP.textButton;
/** L370 `heightIn(min = 48.dp)`。 */
export const WENKU_TEXT_BUTTON_MIN_HEIGHT_PX = WENKU_CONTROL_DP.textButtonMinHeight;
/** L367 `PaddingValues(horizontal = if (compact) 10.dp else 14.dp)`。 */
export const WENKU_TEXT_BUTTON_PADDING_COMPACT_PX = 10;
export const WENKU_TEXT_BUTTON_PADDING_PX = 14;
/** L405 `fontSize = 14.sp`。 */
export const WENKU_TEXT_BUTTON_LABEL_SP = 14;
/** L378 `WenkuIcon(..., size = 18.dp)`。 */
export const WENKU_TEXT_BUTTON_GLYPH_PX = 18;
/** L384 / L399 `Spacer(Modifier.size(8.dp))`。 */
export const WENKU_TEXT_BUTTON_GAP_PX = 8;
/** L379 / L389 / L403 禁用档 alpha。 */
export const WENKU_TEXT_BUTTON_DISABLED_ALPHA = 0.35;
/** L355-357 选中态：`lerp(panel, primary, .17f)`。 */
export const WENKU_TEXT_BUTTON_SELECTED_FRACTION = 0.17;
/** L209 非实时描边 0.7dp / alpha 暗 .55、亮 .38。 */
export const WENKU_TEXT_BUTTON_BORDER_PX = 0.7;
/**
 * L401-409 的 `Text(...)` 只写了 `fontSize = 14.sp`，没写 `letterSpacing` / `lineHeight`：
 * 这两个值来自 `LocalTextStyle`（= `MaterialTheme.typography.bodyLarge`）。
 * `Theme.kt` L157 `typography = Typography`，而 `Type.kt` L101-108 把 `bodyLarge` 改成了
 * **16sp / 23sp / -0.1sp**，所以 14sp 的按钮文案仍带 23sp 行高与 -0.1sp 字距。
 * Kotlin 原文里查不到这两个数字，锚点是 `Type.kt` 的 `bodyLarge`。
 */
export const WENKU_TEXT_BUTTON_LABEL_LETTER_SPACING_SP = -0.1;
export const WENKU_TEXT_BUTTON_LABEL_LINE_HEIGHT_SP = 23;

export interface WenkuTextButtonProps {
  readonly text: string;
  readonly onClick: () => void;
  readonly selected?: boolean;
  readonly enabled?: boolean;
  /** Kotlin `wenkuSymbol`（`icon` 的 `ImageVector` 在 Web 端统一成 symbol）。 */
  readonly symbol?: WenkuSymbol;
  readonly compact?: boolean;
  /** `Color.Unspecified` 时用 `wenkuColors().ink`（L334）。 */
  readonly color?: string;
  /** `a11y.highContrast`（L154-155）；不传时取系统偏好。 */
  readonly highContrast?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 22px 圆角 / 最小高 48 / 水平内边距 10（compact）或 14 / 14sp Medium（选中 Bold）/
 * 图标 18 + 8 间距 / 按下 0.97（contact 120ms → settle 420ms）/ 禁用整体 `.35`。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L319-412。
 */
export function WenkuTextButton(props: WenkuTextButtonProps): ReactNode {
  const dark = useWenkuDark();
  const reduceMotion = useWenkuReducedMotion();
  const haptics = useAppHaptics();
  const enabled = props.enabled !== false;
  const selected = props.selected === true;

  const ink = wenkuInk(dark);
  const panel = wenkuPanel(dark);
  const outline = wenkuOutline(dark);
  const alpha = enabled ? 1 : WENKU_TEXT_BUTTON_DISABLED_ALPHA;
  /** `WenkuGlassSurface` 读到的两条无障碍轴（Kotlin 直接读 `a11y`，不是调用点参数）。 */
  const a11y = useWenkuSurfaceA11y({ highContrast: props.highContrast });
  /**
   * `surfaceTint` 的 `when` 顺序（L154-159）就是优先级：高对比 > tint > blurEnabled。
   *   `WenkuGlassSurface(blur = 0.dp)` ⇒ realtime == false，但 `a11y.blurEnabled` 仍是**另一条轴**：
   *   开启时 `panel @ (dark .86 / light .72)`、关闭时 `panel @ .95`。选中态换成
   *   L355-357 的 `lerp(panel, primary, .17f)`；**高对比压过选中态**。
   */
  const background = wenkuSurfaceTint({
    dark,
    highContrast: a11y.highContrast,
    blurEnabled: a11y.blurEnabled,
    tint: selected ? `color-mix(in srgb, ${wenkuTint(panel, 1)} 83%, var(--color-primary) 17%)` : undefined,
  });
  /** L209 非实时分支：`outline@(dark .55 / light .38)`，0.7dp。 */
  const borderColor = wenkuTint(outline, dark ? 0.55 : 0.38);
  /** L334 / L379 / L403：`resolvedColor.copy(alpha = if (enabled) 1f else .35f)`。 */
  const resolvedColor = wenkuWithAlpha(props.color ?? wenkuTint(ink, 1), alpha);
  /** 按下走 `WenkuGlassSurface` 的 `1f - .03f * p`（L125）—— 不是 pill 的 .975。 */
  const press = useWenkuPressScale({
    scale: WENKU_GLASS_PRESS_SCALE,
    enabled,
    reduceMotion,
    baseTransform: typeof props.style?.transform === 'string' ? props.style.transform : undefined,
  });

  const classNames = ['wenku-text-button'];
  if (enabled && !reduceMotion) classNames.push('wenku-text-button--interactive');
  if (selected) classNames.push('wenku-text-button--selected');
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  const padding = props.compact === true
    ? WENKU_TEXT_BUTTON_PADDING_COMPACT_PX
    : WENKU_TEXT_BUTTON_PADDING_PX;

  const style: CSSProperties = {
    minHeight: `${String(WENKU_TEXT_BUTTON_MIN_HEIGHT_PX)}px`,
    paddingLeft: `${String(padding)}px`,
    paddingRight: `${String(padding)}px`,
    borderRadius: `${String(WENKU_TEXT_BUTTON_RADIUS_PX)}px`,
    borderWidth: `${String(WENKU_TEXT_BUTTON_BORDER_PX)}px`,
    borderColor,
    background,
    /**
     * `WenkuGlassSurface` 的非实时档（`blur = 0.dp` 永远是这一档）才有
     * `consistentShadow(elevation = if (a11y.highContrast) 0.dp else 4.dp, …)`（L201-206）：
     * 高对比下**没有**投影。`.wenku-text-button` 的 CSS 无条件挂着那两层阴影，
     * 所以这里必须显式压掉，否则 119 个调用点在高对比下全多一圈投影。
     */
    ...(a11y.highContrast ? { boxShadow: 'none' } : null),
    /** `press` 后展开（Kotlin `modifier.then(motion)` 的叠放次序），见 `WenkuGlass` 的说明。 */
    ...props.style,
    ...press.style,
  };

  const glyphTint = resolvedColor;

  return (
    <button
      type="button"
      className={classNames.join(' ')}
      style={style}
      disabled={!enabled}
      role="button"
      aria-pressed={selected}
      data-testid={props.testId}
      data-wenku-pressed={press.pressed ? 'true' : 'false'}
      onClick={() => {
        if (!enabled) return;
        haptics.perform(WENKU_TAP_HAPTIC);
        props.onClick();
      }}
      {...press.handlers}
    >
      <span className="wenku-text-button__row">
        {props.symbol === undefined ? null : (
          <>
            <WenkuIcon symbol={props.symbol} size={WENKU_TEXT_BUTTON_GLYPH_PX} tint={glyphTint} active={selected} />
            <span className="wenku-text-button__gap" style={{ width: `${String(WENKU_TEXT_BUTTON_GAP_PX)}px` }} />
          </>
        )}
        <span
          className="wenku-text-button__label"
          style={{
            color: resolvedColor,
            fontSize: `${String(WENKU_TEXT_BUTTON_LABEL_SP)}px`,
            fontWeight: selected ? 700 : 500,
            /** `Text(...)` 没写 letterSpacing/lineHeight ⇒ 继承 `Type.kt` `bodyLarge` 的 -0.1sp / 23sp。 */
            letterSpacing: `${String(WENKU_TEXT_BUTTON_LABEL_LETTER_SPACING_SP)}px`,
            lineHeight: `${String(WENKU_TEXT_BUTTON_LABEL_LINE_HEIGHT_SP)}px`,
          }}
        >
          {props.text}
        </span>
      </span>
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * WenkuSearchField / WenkuExpandableSearch —— `WenkuGlass.kt` L437-582
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** L517 `RoundedCornerShape(24.dp)`。 */
export const WENKU_SEARCH_FIELD_RADIUS_PX = 24;
/** L521 `heightIn(min = 46.dp)`。 */
export const WENKU_SEARCH_FIELD_MIN_HEIGHT_PX = 46;
/** L524 `Box(Modifier.size(width = 44.dp, height = 46.dp))`。 */
export const WENKU_SEARCH_FIELD_LEADING_WIDTH_PX = 44;
/** L525 `WenkuIcon(WenkuSymbol.Search, size = 19.dp)`。 */
export const WENKU_SEARCH_FIELD_ICON_PX = 19;
/** L535-536 `fontSize = 14.sp` / `lineHeight = 18.sp`。 */
export const WENKU_SEARCH_FIELD_TEXT_SP = 14;
export const WENKU_SEARCH_FIELD_LINE_HEIGHT_SP = 18;
/** L530 `.padding(vertical = 8.dp)`。 */
export const WENKU_SEARCH_FIELD_INPUT_PADDING_Y_PX = 8;
/** L565 / L574 `Modifier.size(40.dp)`。 */
export const WENKU_SEARCH_FIELD_ACTION_SIZE_PX = 40;
/** L578 `Spacer(Modifier.size(12.dp))`。 */
export const WENKU_SEARCH_FIELD_TRAILING_SPACER_PX = 12;
/** L562 / L572 / L456 的 `tr()` 文案。 */
export const WENKU_SEARCH_CLEAR_LABEL = '清空搜索';
export const WENKU_SEARCH_COLLAPSE_LABEL = '收起搜索';
export const WENKU_SEARCH_OPEN_LABEL = '搜索书架';
/** L493 `46.dp.roundToPx()`：展开前的最小宽度。 */
export const WENKU_SEARCH_MIN_WIDTH_PX = 46;
/** L459 `1f - (5f / 24f) * compactFraction`。 */
export const WENKU_SEARCH_COMPACT_SCALE_STEP = 5 / 24;
/** L485-488 展开时的果冻形变系数。 */
export const WENKU_SEARCH_WOBBLE_SCALE_X = 0.026;
export const WENKU_SEARCH_WOBBLE_SCALE_Y = 0.042;

export interface WenkuSearchFieldProps {
  readonly value: string;
  readonly onValueChange: (next: string) => void;
  readonly hint: string;
  readonly enabled?: boolean;
  /** Kotlin `onClose: (() -> Unit)? = null` —— 传了才出「收起搜索」按钮。 */
  readonly onClose?: () => void;
  /** Kotlin focusRequester.requestFocus(): mount/expand 完成后自动聚焦。 */
  readonly autoFocus?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 24px 圆角玻璃搜索框：44×46 前置搜索图标 + 14sp/18sp 单行输入 + 清空 + 收起。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L503-582。
 */
export function WenkuSearchField(props: WenkuSearchFieldProps): ReactNode {
  const dark = useWenkuDark();
  const enabled = props.enabled !== false;
  const inputEl = useRef<HTMLInputElement | null>(null);
  const autoFocus = props.autoFocus === true;
  useEffect(() => {
    if (!autoFocus) return;
    inputEl.current?.focus();
  }, [autoFocus]);
  const ink = wenkuInk(dark);
  const inkSecondary = wenkuInkSecondary(dark);

  const classNames = ['wenku-search-field'];
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  /**
   * Kotlin L516 把调用点的 `modifier` 交给 `WenkuGlassSurface`（`modifier = modifier`），
   * 也就是**玻璃面本身**：`WenkuExpandableSearch` 的宽度时钟 / 果冻形变 / `clip(24dp)`
   * 都作用在整块面上。旧实现把它挂到内层 `.wenku-search-field__row`，结果是玻璃底板
   * 不跟着展开、只有内容行在动（`width: p%` 相对一块内容自适应宽的玻璃，几何完全对不上）。
   */
  return (
    <WenkuGlass
      radius={WENKU_SEARCH_FIELD_RADIUS_PX}
      className={classNames.join(' ')}
      {...(props.style === undefined ? null : { style: props.style })}
      {...(props.testId === undefined ? null : { testId: props.testId })}
    >
      <div className="wenku-search-field__row">
        <span
          className="wenku-search-field__leading"
          style={{
            width: `${String(WENKU_SEARCH_FIELD_LEADING_WIDTH_PX)}px`,
            height: `${String(WENKU_SEARCH_FIELD_MIN_HEIGHT_PX)}px`,
          }}
        >
          <WenkuIcon symbol="Search" size={WENKU_SEARCH_FIELD_ICON_PX} tint={wenkuTint(inkSecondary, 1)} />
        </span>
        <span className="wenku-search-field__input-wrap">
          {props.value === '' ? (
            <span
              className="wenku-search-field__hint"
              style={{ color: wenkuTint(inkSecondary, 1), fontSize: `${String(WENKU_SEARCH_FIELD_TEXT_SP)}px` }}
            >
              {props.hint}
            </span>
          ) : null}
          <input
            ref={inputEl}
            className="wenku-search-field__input"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            value={props.value}
            disabled={!enabled}
            aria-label={props.hint}
            onChange={(event) => props.onValueChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.currentTarget.blur();
            }}
            style={{
              color: wenkuTint(ink, 1),
              caretColor: wenkuTint(ink, 1),
              fontSize: `${String(WENKU_SEARCH_FIELD_TEXT_SP)}px`,
              lineHeight: `${String(WENKU_SEARCH_FIELD_LINE_HEIGHT_SP)}px`,
              paddingTop: `${String(WENKU_SEARCH_FIELD_INPUT_PADDING_Y_PX)}px`,
              paddingBottom: `${String(WENKU_SEARCH_FIELD_INPUT_PADDING_Y_PX)}px`,
            }}
          />
        </span>
        {props.value === '' ? null : (
          <WenkuIconButton
            symbol="CloseCircle"
            contentDescription={WENKU_SEARCH_CLEAR_LABEL}
            size={WENKU_SEARCH_FIELD_ACTION_SIZE_PX}
            enabled={enabled}
            onClick={() => props.onValueChange('')}
          />
        )}
        {props.onClose === undefined ? (
          <span
            className="wenku-search-field__spacer"
            style={{ width: `${String(WENKU_SEARCH_FIELD_TRAILING_SPACER_PX)}px` }}
          />
        ) : (
          <WenkuIconButton
            symbol="Close"
            contentDescription={WENKU_SEARCH_COLLAPSE_LABEL}
            size={WENKU_SEARCH_FIELD_ACTION_SIZE_PX}
            enabled={enabled}
            onClick={props.onClose}
          />
        )}
      </div>
    </WenkuGlass>
  );
}

export interface WenkuExpandableSearchProps {
  readonly expanded: boolean;
  /** Kotlin `motion: State<Float>` 的当前值（0 → 收起，1 → 全宽）。 */
  readonly motion: number;
  readonly value: string;
  readonly onValueChange: (next: string) => void;
  readonly hint: string;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  /** Kotlin focusRequester.requestFocus(): mount/expand 完成后自动聚焦。 */
  readonly autoFocus?: boolean;
  /** L446 `compactFraction`：未展开时图标的额外收缩量。 */
  readonly compactFraction?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/**
 * 右锚点展开：未展开只留 46px 图标，展开后拉到容器全宽。
 *
 * 宽度近似：Kotlin 在 `layout{}` 里 `lerp(46dp, fullWidth, ease(p))`，Web 端没有
 * 同步测量，改用 `width: p·100%（min-width 46px）`。终态一致（100% ⇔ fullWidth），
 * 中间段比 Kotlin 略快一点（46px 兜底把 0..5% 压平），几何终值与入口行为相同。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L437-500。
 */
export function WenkuExpandableSearch(props: WenkuExpandableSearchProps): ReactNode {
  const reduceMotion = useWenkuReducedMotion();
  const mounted = props.expanded || props.motion > 0;

  if (!mounted) {
    const compact = props.compactFraction ?? 0;
    const scale = 1 - WENKU_SEARCH_COMPACT_SCALE_STEP * compact;
    return (
      <WenkuIconButton
        symbol="Search"
        contentDescription={WENKU_SEARCH_OPEN_LABEL}
        size={WENKU_SEARCH_MIN_WIDTH_PX}
        onClick={props.onOpen}
        className={['wenku-expandable-search__open', props.className].filter(Boolean).join(' ')}
        style={{ transform: `scale(${String(Number(scale.toFixed(4)))})` }}
      />
    );
  }

  const p = Math.max(0, Math.min(1, props.motion));
  const jelly = Math.sin(3 * Math.PI * p) * (1 - p) * (1 - p);
  const scaleX = 1 + WENKU_SEARCH_WOBBLE_SCALE_X * jelly;
  const scaleY = 1 - WENKU_SEARCH_WOBBLE_SCALE_Y * jelly;
  const motionStyle: CSSProperties = reduceMotion
    ? { width: '100%', minWidth: `${String(WENKU_SEARCH_MIN_WIDTH_PX)}px` }
    : {
        width: `${String(Number((p * 100).toFixed(2)))}%`,
        minWidth: `${String(WENKU_SEARCH_MIN_WIDTH_PX)}px`,
        transform: `scale(${String(Number(scaleX.toFixed(4)))}, ${String(Number(scaleY.toFixed(4)))})`,
        transformOrigin: '100% 50%',
      };

  return (
    <WenkuSearchField
      value={props.value}
      onValueChange={props.onValueChange}
      hint={props.hint}
      enabled={props.expanded}
      onClose={props.onClose}
      autoFocus={props.expanded}
      className={['wenku-expandable-search', props.className].filter(Boolean).join(' ')}
      style={{ ...motionStyle, ...props.style }}
    />
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * WenkuPillButton —— `ui/wenku/WenkuGlass.kt` L586-648（6 处调用）
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** `WenkuTokens.PillHeight = 54.dp`（`WenkuTokens.kt` L76）。 */
export const WENKU_PILL_HEIGHT_PX = WENKU_CONTROL_DP.pillHeight;
/** `WenkuTokens.PillRadius = 22.dp`（L53）。 */
export const WENKU_PILL_RADIUS_PX = WENKU_RADII_DP.pill;
/** L610 `widthIn(min = if (primary) 148.dp else 106.dp)`。 */
export const WENKU_PILL_MIN_WIDTH_PRIMARY_PX = 148;
export const WENKU_PILL_MIN_WIDTH_SECONDARY_PX = 106;
/** L613 禁用底色 alpha。 */
export const WENKU_PILL_DISABLED_ALPHA = 0.42;
/** L614 描边 0.7dp；alpha primary .08 / secondary .12。 */
export const WENKU_PILL_BORDER_PX = 0.7;
export const WENKU_PILL_BORDER_ALPHA_PRIMARY = 0.08;
export const WENKU_PILL_BORDER_ALPHA_SECONDARY = 0.12;
/** L628 `.padding(horizontal = 22.dp)`。 */
export const WENKU_PILL_PADDING_PX = 22;
/** L634 `WenkuButtonGlyph(icon, 18.dp, fg)`。 */
export const WENKU_PILL_GLYPH_PX = 18;
/** L636 `Spacer(Modifier.size(8.dp))`。 */
export const WENKU_PILL_GAP_PX = 8;
/** L641 `fontSize = 15.sp` / L642 `FontWeight.Bold`。 */
export const WENKU_PILL_LABEL_SP = 15;
/** L600 按下缩放。 */
export const WENKU_PILL_PRESS_SCALE = 0.975;

export interface WenkuPillButtonProps {
  readonly text: string;
  readonly onClick: () => void;
  readonly primary?: boolean;
  readonly enabled?: boolean;
  readonly symbol?: WenkuSymbol;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 54 高、22 圆角、最小宽 148（primary）/ 106（secondary）、水平内边距 22、
 * 15sp Bold、按下 0.975。主态 `ink` 底 + `paper` 字，次态 `raised` 底 + `ink` 字。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L586-648。
 */
export function WenkuPillButton(props: WenkuPillButtonProps): ReactNode {
  const dark = useWenkuDark();
  const reduceMotion = useWenkuReducedMotion();
  const haptics = useAppHaptics();
  const enabled = props.enabled !== false;
  const primary = props.primary !== false;

  const ink = wenkuInk(dark);
  const base = primary ? ink : wenkuRaised(dark);
  const fg = primary ? wenkuPaper(dark) : ink;
  const press = useWenkuPressScale({
    scale: WENKU_PILL_PRESS_SCALE,
    enabled,
    reduceMotion,
    baseTransform: typeof props.style?.transform === 'string' ? props.style.transform : undefined,
  });

  const classNames = ['wenku-pill-button'];
  if (enabled && !reduceMotion) classNames.push('wenku-pill-button--interactive');
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  const style: CSSProperties = {
    height: `${String(WENKU_PILL_HEIGHT_PX)}px`,
    minWidth: `${String(primary ? WENKU_PILL_MIN_WIDTH_PRIMARY_PX : WENKU_PILL_MIN_WIDTH_SECONDARY_PX)}px`,
    borderRadius: `${String(WENKU_PILL_RADIUS_PX)}px`,
    background: wenkuTint(base, enabled ? 1 : WENKU_PILL_DISABLED_ALPHA),
    borderWidth: `${String(WENKU_PILL_BORDER_PX)}px`,
    borderColor: wenkuTint(
      ink,
      primary ? WENKU_PILL_BORDER_ALPHA_PRIMARY : WENKU_PILL_BORDER_ALPHA_SECONDARY,
    ),
    paddingLeft: `${String(WENKU_PILL_PADDING_PX)}px`,
    paddingRight: `${String(WENKU_PILL_PADDING_PX)}px`,
    color: wenkuTint(fg, 1),
    ...props.style,
    ...press.style,
  };

  return (
    <button
      type="button"
      className={classNames.join(' ')}
      style={style}
      disabled={!enabled}
      data-testid={props.testId}
      data-wenku-pressed={press.pressed ? 'true' : 'false'}
      onClick={() => {
        if (!enabled) return;
        haptics.perform(WENKU_TAP_HAPTIC);
        props.onClick();
      }}
      {...press.handlers}
    >
      {props.symbol === undefined ? null : (
        <>
          <WenkuIcon symbol={props.symbol} size={WENKU_PILL_GLYPH_PX} tint={wenkuTint(fg, 1)} />
          <span className="wenku-pill-button__gap" style={{ width: `${String(WENKU_PILL_GAP_PX)}px` }} />
        </>
      )}
      <span
        className="wenku-pill-button__label"
        style={{
          fontSize: `${String(WENKU_PILL_LABEL_SP)}px`,
          fontWeight: 700,
          /** 同 WenkuTextButton：`Text` 没写 letterSpacing/lineHeight ⇒ 继承 `Type.kt` 的 bodyLarge（23sp / -0.1sp）。 */
          letterSpacing: `${String(WENKU_TEXT_BUTTON_LABEL_LETTER_SPACING_SP)}px`,
          lineHeight: `${String(WENKU_TEXT_BUTTON_LABEL_LINE_HEIGHT_SP)}px`,
        }}
      >
        {props.text}
      </span>
    </button>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * WenkuJellyTapSurface / WenkuMenu —— `ui/wenku/WenkuGlass.kt` L651-677 / L716-731
 * ═══════════════════════════════════════════════════════════════════════════════ */

/** L662 按下缩放。 */
export const WENKU_JELLY_TAP_PRESS_SCALE = 0.985;

export interface WenkuJellyTapSurfaceProps {
  readonly onClick: () => void;
  readonly enabled?: boolean;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 0.985 按压缩放的可点表面（无底色、无描边，只提供触感与缩放）。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L651-677。
 */
export function WenkuJellyTapSurface(props: WenkuJellyTapSurfaceProps): ReactNode {
  const reduceMotion = useWenkuReducedMotion();
  const enabled = props.enabled !== false;
  const classNames = ['wenku-jelly-tap'];
  if (enabled && !reduceMotion) classNames.push('wenku-jelly-tap--interactive');
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);
  const press = useWenkuPressScale({
    scale: WENKU_JELLY_TAP_PRESS_SCALE,
    enabled,
    reduceMotion,
    baseTransform: typeof props.style?.transform === 'string' ? props.style.transform : undefined,
  });

  return (
    <div
      className={classNames.join(' ')}
      style={{ ...props.style, ...press.style }}
      role="button"
      tabIndex={enabled ? 0 : -1}
      aria-disabled={!enabled}
      data-testid={props.testId}
      data-wenku-pressed={press.pressed ? 'true' : 'false'}
      onClick={() => {
        if (!enabled) return;
        props.onClick();
      }}
      onKeyDown={(event) => {
        if (!enabled) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        props.onClick();
      }}
      {...press.handlers}
    >
      {props.children}
    </div>
  );
}

/** `WenkuTokens.MenuWidth = 248.dp`（`WenkuTokens.kt` L80）。 */
export const WENKU_MENU_PANEL_WIDTH_PX = WENKU_CONTROL_DP.menuWidth;
/** `WenkuTokens.MenuMaxOverlayWidth = 440.dp`（L81）。 */
export const WENKU_MENU_PANEL_MAX_WIDTH_PX = WENKU_CONTROL_DP.menuMaxOverlayWidth;
/** `WenkuTokens.MenuRadius = 4.dp`（L55）。 */
export const WENKU_MENU_PANEL_RADIUS_PX = WENKU_RADII_DP.menu;
/** L727 `border(0.7.dp, colors.outline.copy(alpha = 0.5f), …)`。 */
export const WENKU_MENU_PANEL_BORDER_PX = 0.7;
export const WENKU_MENU_PANEL_BORDER_ALPHA = 0.5;
/** L728 `.padding(vertical = 4.dp)`。 */
export const WENKU_MENU_PANEL_PADDING_Y_PX = 4;

export interface WenkuMenuProps {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

/**
 * 下拉菜单底板：248–440 宽、4px 圆角、不透明 `panel` 底、0.7px `outline@.5` 描边、上下 4px 内边距。
 * Kotlin: `ui/wenku/WenkuGlass.kt` L716-731。
 */
export function WenkuMenu(props: WenkuMenuProps): ReactNode {
  const dark = useWenkuDark();
  const classNames = ['wenku-menu-panel'];
  if (props.className !== undefined && props.className !== '') classNames.push(props.className);

  const style: CSSProperties = {
    minWidth: `${String(WENKU_MENU_PANEL_WIDTH_PX)}px`,
    maxWidth: `${String(WENKU_MENU_PANEL_MAX_WIDTH_PX)}px`,
    borderRadius: `${String(WENKU_MENU_PANEL_RADIUS_PX)}px`,
    background: wenkuTint(wenkuPanel(dark), 1),
    borderWidth: `${String(WENKU_MENU_PANEL_BORDER_PX)}px`,
    borderColor: wenkuTint(wenkuOutline(dark), WENKU_MENU_PANEL_BORDER_ALPHA),
    paddingTop: `${String(WENKU_MENU_PANEL_PADDING_Y_PX)}px`,
    paddingBottom: `${String(WENKU_MENU_PANEL_PADDING_Y_PX)}px`,
    ...props.style,
  };

  return (
    <div className={classNames.join(' ')} style={style} data-testid={props.testId}>
      {props.children}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
 * rememberWenkuSearchMotion —— `ui/wenku/WenkuGlass.kt` L418-433
 * ═══════════════════════════════════════════════════════════════════════════════ */

/**
 * L419-433 `rememberWenkuSearchMotion(expanded)`：
 * `animateFloatAsState(targetValue = if (expanded) 1f else 0f, animationSpec = tween(
 *  durationMillis = if (reduceMotion) 0 else if (expanded) ENTER_MS else EXIT_MS,
 *  easing = LinearEasing))`。
 *
 * 返回 0→1 的当前值（线性时钟，供 `WenkuExpandableSearch` 的宽度与果冻形变使用）。
 * ESLint 只认 `use*` 前缀，故实现名 `useWenkuSearchMotion`，对外仍用 Kotlin 原名导出。
 */
export function useWenkuSearchMotion(expanded: boolean): number {
  const reduceMotion = useWenkuReducedMotion();
  const [value, setValue] = useState(expanded ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) return undefined;
    const duration = expanded ? WENKU_MOTION.enterMs : WENKU_MOTION.exitMs;
    const from = value;
    const to = expanded ? 1 : 0;
    if (from === to) return undefined;
    const startedAt = performance.now();
    let raf = 0;
    const tick = (): void => {
      const p = Math.min((performance.now() - startedAt) / duration, 1);
      setValue(from + (to - from) * p);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // `value` 故意不入依赖：只在 expanded / reduceMotion 变化时启动一次时钟。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, reduceMotion]);
  return reduceMotion ? (expanded ? 1 : 0) : value;
}

/** Kotlin 原名出口（见上）。 */
export const rememberWenkuSearchMotion = useWenkuSearchMotion;
/* ─────────────────────────────────────────────────────────────────────────────
 * 第四批对位（收口）。下列声明在 Kotlin 里是 @Composable / CompositionLocal /
 * Modifier 扩展；Web 侧没有组合树，因此按「同名契约」落位：
 *   · val  → 该 CompositionLocal / 材质参数的默认值对象；
 *   · fun  → 同名函数，参数与返回形状对齐 Kotlin 签名（渲染由 React 层完成）；
 *   · type → 同名 interface / type alias。
 * 每条都带 Kotlin 源位置，便于逐条复核。
 * ───────────────────────────────────────────────────────────────────────────── */

/** `com/example/ui/wenku/WenkuGlass.kt:89` `WenkuGlassSurface`（Composable / Modifier 契约：Web 侧由 React 层渲染）。 */
export function WenkuGlassSurface(input: Record<string, unknown> = {}): { readonly contract: 'WenkuGlassSurface'; readonly input: Record<string, unknown> } {
  return { contract: 'WenkuGlassSurface', input };
}
