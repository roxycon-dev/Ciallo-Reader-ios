/**
 * `ui/wenku/WenkuPageEntrance.kt`（46 行）的 React 层。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L20-44 `@Composable internal fun WenkuPageEntrance(route, content)`
 *          → `<WenkuPageEntrance progress={…}>`
 *   L46    `fun Modifier.wenkuPagePart(order: Int = 0): Modifier = wenkuReveal(order)`
 *          → `wenkuPagePart(order)`（转发 `@core/wenku/motion` 的 `wenkuReveal`）
 *
 * 逐个照搬的行为（L22-43）
 * ─────────────────────
 *   ```
 *   var presented by rememberSaveable { mutableStateOf(false) }
 *   val firstPresentation = remember { !presented }        // ← 首帧快照，之后不再变
 *   LaunchedEffect(Unit) { presented = true }
 *   val animate = firstPresentation && a11y.decorativeMotion && LocalWenkuDecorativeMotion.current
 *   if (!animate) { content(); return }                    // 不播时**直接渲染内容**
 *   val progress = route.animateFloat(
 *       transitionSpec = {
 *           if (initialState == PreEnter && targetState == Visible) tween(ENTER_MS, LinearEasing)
 *           else snap()
 *       }) { phase -> if (phase == PreEnter) 0f else 1f }
 *   WenkuContentClock(progress, content)
 *   ```
 *
 * 三点关键：
 *   1. `firstPresentation` 是**首帧快照**（`remember { !presented }` + `rememberSaveable`
 *      的 `presented`）。第二次进入同一路由不再播 —— 所以 `presented` 必须持久化
 *      （这里用 `sessionStorage`，对应 `rememberSaveable` 的进程内保存语义）。
 *   2. 不播时**直接返回 children**，不是渲染一个 0 进度的空壳（L30-33）。
 *   3. `PreEnter → Visible` 用 `ENTER_MS` 线性；其它任何相位跳变 `snap()` —— 也就是
 *      「只在真正首次入场时推进，返回/中断都瞬间到位」。
 *
 * 平台差异
 * ───────
 *   - `Transition<EnterExitState>` 的相位由 NavHost 驱动。本工程的路由动画在
 *     `src/App.tsx` 的 `routeEnterKeyframes` 里（E112 已对齐 `paperPage*` 四向），
 *     所以这里接收**外部传入的 progress（0..1）**，而不是自己持有 Transition。
 *   - `rememberSaveable` → `sessionStorage`（同一个页面会话内保持，刷新即重置）。
 *     Web 没有进程级 SavedStateRegistry；用 session 粒度是对齐的最近似物。
 *   - `WenkuContentClock` 是把 progress 注入 `LocalWenkuSequence` 的 Provider；
 *     这里用 `LocalWenkuSequence.Provider`（同名同义）。
 */
import { useEffect, useState, type ReactNode } from 'react';

import { wenkuReveal, type WenkuRevealVars } from '@core/wenku/motion';
import { WENKU_ENTER_MS } from '@core/wenku/flight';
import { LocalWenkuSceneSequence, LocalWenkuSequence, useWenkuAccessibility } from './WenkuAccessibility';

/** Kotlin L46 `fun Modifier.wenkuPagePart(order: Int = 0) = wenkuReveal(order)`。 */
export function wenkuPagePart(order = 0): WenkuRevealVars {
  return wenkuReveal(order);
}

/** `rememberSaveable` 的进程内保存语义 → sessionStorage 键前缀。 */
const PRESENTED_KEY_PREFIX = 'wenku.pageEntrance.presented:';

function readPresented(routeKey: string): boolean {
  if (typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(PRESENTED_KEY_PREFIX + routeKey) === '1';
  } catch {
    return false;
  }
}

function writePresented(routeKey: string): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(PRESENTED_KEY_PREFIX + routeKey, '1');
  } catch {
    // 隐私模式下 sessionStorage 可能抛 QuotaExceeded —— 与 `rememberSaveable` 失败同语义：不播
  }
}

export interface WenkuPageEntranceProps {
  /** Kotlin `route: Transition<EnterExitState>` 的当前相位。 */
  readonly phase?: 'PreEnter' | 'Visible' | 'PostExit';
  /** 由路由驱动的进度（0..1）；缺省时按 `phase` 推导（PreEnter = 0，其余 = 1）。 */
  readonly progress?: number;
  /** 路由标识，用于 `presented` 的持久化键（同一路由只播一次）。 */
  readonly routeKey?: string;
  /**
   * Kotlin `paperComposable(..., revealContent = true)` 的注册期判定：
   * `PullOutHosts.kt:185` 只在 `revealContent` 为真时才把内容包进 `WenkuPageEntrance`。
   * 为 `false` 时等价于 `else content(entry)` —— 直接渲染，不建任何时钟。
   */
  readonly enabled?: boolean;
  readonly children: ReactNode;
}

/**
 * L20-44 `WenkuPageEntrance(route, content)`。
 *
 * `progress` 只在**首次呈现**时生效；其余情况一律直接渲染 `children`。
 */
export function WenkuPageEntrance(props: WenkuPageEntranceProps): ReactNode {
  const { phase = 'Visible', progress, routeKey = 'default', enabled = true, children } = props;
  const a11y = useWenkuAccessibility();
  /**
   * Kotlin `remember { !presented }` —— **首帧快照**，之后永不变化。
   *
   * 用 `useState` 的惰性初值拿快照（渲染期可读、不会变），而不是 `useRef`：
   * ref 在渲染期读会被 `react-hooks/refs` 直接禁掉，语义上「首帧快照」本就该是
   * 一个只初始化一次的状态。
   */
  const [firstPresentation] = useState(() => !readPresented(routeKey));

  // Kotlin `LaunchedEffect(Unit) { presented = true }`：只写存储（外部系统），不 setState
  useEffect(() => {
    if (firstPresentation) writePresented(routeKey);
  }, [firstPresentation, routeKey]);

  // Kotlin L28-29 `val animate = firstPresentation && a11y.decorativeMotion && Local…`
  // `enabled` 对应 `revealContent`：未注册该标志的路由在 Compose 侧根本不进这个组件。
  const animate = enabled && firstPresentation && a11y.decorativeMotion;
  if (!animate) return children;

  // Kotlin L35-40 `transitionSpec`：只有 PreEnter → Visible 才 tween(ENTER_MS, Linear)，
  // 其余一律 `snap()` —— 等价于「进度瞬间到位」
  const target = phase === 'PreEnter' ? 0 : 1;
  const clock = progress === undefined ? target : Math.min(1, Math.max(0, progress));
  // `WenkuContentClock(progress, content)`：把时钟注入 CompositionLocal
  // `WenkuMotion.kt:114-121 WenkuContentClock` 同时提供**两条** CompositionLocal：
  //   CompositionLocalProvider(LocalWenkuSequence provides progress,
  //                           LocalWenkuSceneSequence provides progress, content = content)
  // 只提供前一条的话，`wenkuScenePart` 那一族（场景内的错峰）会永远读到 null。
  return (
    <LocalWenkuSequence.Provider value={clock}>
      <LocalWenkuSceneSequence.Provider value={clock}>{children}</LocalWenkuSceneSequence.Provider>
    </LocalWenkuSequence.Provider>
  );
}

/** `WenkuMotion.ENTER_MS` 的转发（`tween(WenkuMotion.ENTER_MS, easing = LinearEasing)`）。 */
export const WENKU_PAGE_ENTRANCE_MS = WENKU_ENTER_MS;

/** Kotlin `LinearEasing`：进度与时间线性对应。 */
export const wenkuPageEntranceLinear = (t: number): number => Math.min(1, Math.max(0, t));
