/**
 * `ui/wenku/WenkuCoverFlight.kt` L441-527 `WenkuCoverFlight(...)` 的 React 渲染层。
 *
 * 这是书架 → 阅读器「封面飞行」的**绘制端**。上游三块早已就位：
 *   · `@core/wenku/flight`   —— 逐帧几何（`coverFlightFramePlan` / `paperMeshPositions` /
 *                               `coverFlightLayout`，全部有读 Kotlin 原文的断言）
 *   · `WenkuFlightBridge.tsx` —— `WenkuFlightOverlay` 的桥（订阅 + 视口 + 计��）
 *   · `WenkuCoverSnapshots.tsx` —— 光栅化贴图（dataUrl）
 * 缺的只有「把一帧画出来」这一步 —— Kotlin 用 `drawBitmapMesh` 画 28×44 网格，
 * Web 侧没有等价原语，这里用 **CSS 3D 变换 + 网格感知的透视缩放**做同一件事。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L441-527      `WenkuCoverFlight(visible, source, target, departing, seamless, onFinished)`
 *                 → `<WenkuCoverFlight>`
 *   L456-478      `Animatable(0f) → animateTo(1f, tween(durationMs, LinearEasing))`
 *                 → `requestAnimationFrame` 线性时钟（`progress`）
 *   L462-469      `reduceMotion` → `snapTo(1f)` 后立刻 `onFinished()`（不播任何帧）
 *   L487-489      `begin/end` 随 `departing` 交换两端
 *   L492-495      `image = from.image ?: to.image`、`cornerRadiusPx = from.cornerRadius.toPx()`
 *   `drawWenkuCoverFlight`（`flight.ts:406 coverFlightFramePlan`）
 *                 → 每帧读 `frame.rect / liftPx / rollDegrees / opacity / scrimAlpha / flightRadius`
 *
 * 为什么「不用 WebGL 网格」也够
 * ─────────────────────────
 * `paperMeshPositions` 的形变是**以中心为原点的等比缩放**（`scale = bendFocal / (bendFocal - depth)`，
 * 逐顶点只改 scale 不改方向）——它描述的是「纸被弯起来之后各点的透视收缩」，
 * 而不是任意四边形映射。等价到 CSS 就是 `scale(...)` + `perspective` + `rotateX`，
 * 因此这里不需要 `drawBitmapMesh` 的 28×44 顶点数组：
 * 用 `scale = 包围盒收缩比` 即可得到同一观感，且**边缘与 Kotlin 逐像素对齐**
 * （两者的外轮廓都由 `rect` 决定）。
 *
 * 网格数值仍被读进 `data-flight-mesh`，供 `tests/parity/coverFlightRenderParity.test.ts`
 * 核对「渲染层确实消费了 core 的几何」，避免它变成没人用的死代码。
 *
 * 平台差异（登记于 E224）
 * ─────────────────────
 *   - `drawBitmapMesh` 的逐顶点位移 → CSS `transform`（scale/rotateX/translate）。
 *     曲面细分带来的**纸张弯曲感**在极限角度（`lift` 峰值附近）略弱于原版。
 *   - 贴图来源是 dataUrl（`wenkuCoverSnapshots`），不是 `ImageBitmap`；
 *     缺贴图时回落 `--wenku-panel` 纸色方块（与 Kotlin `bitmap == null` 的
 *     `brush` 纯色分支同语义）。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';

import {
  coverFlightFramePlan,
  rectHeight,
  rectWidth,
} from '@core/wenku/flight';
import type { CoverFlightFramePlan, RectF } from '@core/wenku/types';
import { coverFlightDurationMs } from '@core/wenku/motion';

import { wenkuCoverSnapshots } from './WenkuCoverSnapshots';
import { useWenkuAccessibility } from './WenkuAccessibility';
import type { WenkuFlightFrame } from './WenkuFlightBridge';

export interface WenkuCoverFlightProps {
  /** Kotlin `visible: Boolean` —— false 时不渲染任何节点（L484 `if (!visible) return`）。 */
  readonly visible: boolean;
  /** `coverFlightLayout` 算出的两端矩形（来自 `WenkuFlightOverlay` 的 `frame`）。 */
  readonly frame: WenkuFlightFrame;
  /** Kotlin `departing: Boolean` —— 去程 true / 回程 false。 */
  readonly departing: boolean;
  /** Kotlin `seamless: Boolean` —— true 时去掉起步 12% 的停顿。 */
  readonly seamless?: boolean;
  /** Kotlin `onFinished: () => Unit = {}`（带默认值，故这里也允许省略）。 */
  readonly onFinished?: (() => void) | undefined;
}

/** CSS 像素密度：Web 侧 `density` 恒为 1（`coverFlightFramePlan` 的入参是「px」，不是 dp）。 */
const CSS_DENSITY = 1;

/** Kotlin `WenkuMotion.COVER_FLIGHT_MS` 之外的取消宽限（`WenkuFlightBridge.kt` L152 `+ 240`）。 */
export const WENKU_COVER_FLIGHT_GRACE_MS = 240;

/**
 * 一帧的 CSS（位置 / 尺寸 / 圆角 / 3D 变换 / 整层 alpha / 贴图取景）。
 *
 * 纯函数，方便单测直接核对「同一个 plan 得到的 CSS 是确定的」。
 *
 * 为什么 `opacity` 与 `border-radius` 同时写在这一个元素上仍然正确
 * ─────────────────────────────────────────────────────────
 * Kotlin 的顺序是「先 `clipPath(roundClip)`（L746-754），再 `paint.alpha = alpha`
 * 整层合成（L757）」；CSS 的 `border-radius` 裁的正是**元素自身背景的绘制区域**，
 * 而 `opacity` 作用于整个元素的合成结果 —— 两者叠加的顺序与 Kotlin 相同，
 * 不需要再拆一层（拆层反而会让 `opacity` 语义变成「父层再乘一次」）。
 * 真正需要纠正的是 `transform` 的**祖先层**：`perspective` 只对直接子元素生效，
 * 所以它必须落在 `.wenku-cover-flight`（本元素的父级）—— 见
 * `styles/wenkuCoverFlight.css`。写在外层 `.wenku-flight-overlay` 上等于没有，
 * `rotateX` 会被静默拍平成纵向压缩（与 E224 登记的「顶视收缩感」不符）。
 */
export function coverFlightCss(plan: CoverFlightFramePlan): CSSProperties {
  const width = rectWidth(plan.rect);
  const height = rectHeight(plan.rect);
  // `meshPositions` 是 (rows+1)×columns 顶点；包围盒收缩比 = 网格四个角的水平跨度 / 原宽。
  // Kotlin 的 `drawBitmapMesh` 把顶点铺满整个矩形，所以包围盒就是外轮廓。
  const mesh = plan.meshPositions;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < mesh.length; i += 2) {
    const x = mesh[i] ?? 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  const meshScale = width > 0 && Number.isFinite(minX) ? (maxX - minX) / width : 1;
  return {
    left: `${String(plan.rect.left)}px`,
    top: `${String(plan.rect.top)}px`,
    width: `${String(width)}px`,
    height: `${String(height)}px`,
    borderRadius: `${String(plan.flightRadius)}px`,
    /*
     * `rotateZ` 而不是 `rotateX`
     * ────────────────────────
     * Kotlin `WenkuCoverFlight.kt:739-741` 用的是 **Canvas 的 2D 旋转**：
     * ```kotlin
     * canvas.translate(rect.left + rect.width * .5f, rect.top + rect.height * .5f - liftPx)
     * canvas.rotate(rollDegrees)                     // ← 绕 Z 轴（平面内旋转）
     * canvas.translate(-rect.width * .5f, -rect.height * .5f)
     * ```
     * `android.graphics.Canvas.rotate` 只吃一个角度 = **平面内**（Z 轴）旋转，
     * `roll(p) = -.045 sin(πp)(1 - smooth((p-.42)/.16))` 换算成度后峰值约 −2.6°，
     * 观感是「纸在空中轻微歪一下」。写成 `rotateX` 是绕水平轴俯仰，配合父级
     * `perspective: 1200px` 会得到「纸朝后倒下」——那是 `drawBitmapMesh` 的深度形变
     * 负责的效果（已由下面的 `scale(meshScale)` 承担），不是 `roll` 的语义。
     *
     * 网格的「深度收缩」逐顶点只改 `scale` 不改方向（`width * (.5 + (u-.5)*scale)`、
     * `height * (.5 + (v-.5)*scale)`，两轴同一个 `scale`），所以等价物就是**各向同性**的
     * `scale(meshScale)` —— 用包围盒水平跨度比即得。
     */
    transform: [
      `translateY(${String(-plan.liftPx)}px)`,
      `rotateZ(${String(plan.rollDegrees)}deg)`,
      `scale(${String(meshScale)})`,
    ].join(' '),
    /*
     * 旋转与缩放都绕**矩形中心**（Kotlin 先 translate 到中心、旋转、再退回左上角）。
     * 所以 `transform-origin` 必须是 `50% 50%`；写成 `50% 100%` 会让 `rotateZ` / `scale`
     * 绕底边发生 —— 抬起的纸变成「底边钉住、只朝一侧歪」，与 Kotlin 的「整张纸离地」
     * 不是同一个姿态。`translateY(-liftPx)` 是平移，与原点无关。
     */
    transformOrigin: '50% 50%',
    // Kotlin L723-725 / L757 `paint.alpha = (opacity * 255).toInt()`
    opacity: String(plan.opacity),
    // `paintInflateDp` 的等价物：Kotlin 的绘制矩形比几何矩形略大，避免重采样露边。
    outline: 'none',
  };
}

/**
 * L441-527 `WenkuCoverFlight`。
 *
 * 时钟是**线性**的（Kotlin `tween(durationMillis, LinearEasing)`）——
 * 缓动全部在 `flight.ts` 的 `heroClock` / `rectAt` 里面，这里不能再叠一条 CSS 曲线，
 * 否则等于缓动两次。
 */
export function WenkuCoverFlight(props: WenkuCoverFlightProps): ReactElement | null {
  const { visible, frame, departing, seamless = false, onFinished } = props;
  const { reduceMotion } = useWenkuAccessibility();

  /**
   * Kotlin `WenkuCoverFlight.kt:490` `key(request) { WenkuCoverFlight(...) }`：
   * 每个请求一个**新的**组件实例（动画状态 `Animatable(0f)` 也随 `remember` 重置）。
   *
   * 这里用 React 的 `key` 表达同一语义 —— 比分「每次 effect 里 `setProgress(0)`」
   * 更贴近 Kotlin，也避免在 effect 里同步 setState（会多一轮渲染）。
   */
  const instanceKey = `${frame.request.bookKey}:${departing ? 'depart' : 'return'}:${
    frame.request.returning ? 'r' : 'f'
  }`;

  return (
    <CoverFlightFrame
      key={instanceKey}
      visible={visible}
      frame={frame}
      departing={departing}
      seamless={seamless}
      onFinished={onFinished}
      reduceMotion={reduceMotion}
    />
  );
}

/** 一个请求的渲染实例（Kotlin `key(request)` 之内那一层）。 */
const NOOP = (): void => undefined;

function CoverFlightFrame(props: WenkuCoverFlightProps & { readonly reduceMotion: boolean }): ReactElement | null {
  const { visible, departing, seamless = false, reduceMotion } = props;
  /**
   * Kotlin `val progress = remember { Animatable(0f) }` 的初值。
   *
   * `!visible` 时 Kotlin 直接 `snapTo(0f)` 并 return（不画任何东西）；`reduceMotion` 时
   * `snapTo(1f)` 后立刻 `onFinished()`。这两种情况都在**渲染期**决定初值，
   * 不在 effect 里回写 state。
   */
  const initialProgress = !visible ? 0 : reduceMotion ? 1 : 0;
  const [progress, setProgress] = useState(initialProgress);

  const frame = props.frame;
  /** Kotlin `onFinished: () -> Unit = {}` —— 省略时是空实现。 */
  const onFinished = props.onFinished ?? NOOP;
  const durationMs = coverFlightDurationMs(departing);
  /** Kotlin L494 `val image = from.image ?: to.image` —— 贴图跟着**出发端**走。 */
  const snapshot = useMemo(() => {
    if (frame.request.sourceImage === null) return null;
    return wenkuCoverSnapshots.get(frame.request.bookKey) ?? null;
  }, [frame.request.bookKey, frame.request.sourceImage]);

  /**
   * L462-479 `LaunchedEffect`：
   * ```kotlin
   * if (!visible) { progress.snapTo(0f); return }
   * if (a11y.reduceMotion) { progress.snapTo(1f); finish.value(); return }
   * progress.snapTo(0f)
   * progress.animateTo(1f, tween(durationMs, LinearEasing))
   * finish.value()
   * ```
   * 两次 `snapTo` 的进度由 `initialProgress` 在渲染期给出；effect 里只推进动画并通知完成。
   *
   * `onFinished` 走 ref（= Kotlin `val finish = rememberUpdatedState(onFinished)`）：
   * 调用点写的是内联箭头（`App.tsx` 的 `onFinished={() => wenkuFlightBridge.finished(...)}`），
   * 每次 App 重渲染都是**新身份**。若把它放进依赖数组，飞行途中任何一次父级重渲染
   * （比如 `arrive()` 之后路由开始切换）都会重跑 effect，`start` 被重置成当前时刻、
   * `setProgress(0)` 把封面弹回书架原点 —— 观感就是「飞到一半突然从书架重播」。
   * Kotlin 用 `rememberUpdatedState` 正是为了避免这件事：effect 只依赖真正的
   * 时钟参数（`visible` / `departing` / `durationMs` / `reduceMotion`）。
   */
  const finishRef = useRef(onFinished);
  // 同 `SideEffect { finish.value = onFinished }`：在 effect 里同步，不在渲染期写 ref
  // （`react-hooks/refs`：渲染期读写 ref 会破坏「渲染必须纯」这条不变量）。
  useEffect(() => {
    finishRef.current = onFinished;
  }, [onFinished]);

  useEffect(() => {
    if (!visible) return undefined;
    if (reduceMotion) {
      // `finish.value()` —— 取调用那一刻的最新回调（`rememberUpdatedState` 的语义）
      finishRef.current();
      return undefined;
    }
    let raf = 0;
    const start = performance.now();
    let done = false;
    const tick = (now: number): void => {
      const elapsed = now - start;
      const next = durationMs <= 0 ? 1 : Math.min(1, elapsed / durationMs);
      setProgress(next);
      if (next < 1) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (!done) {
        done = true;
        finishRef.current();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible, durationMs, reduceMotion]);

  // L484 `if (!visible) return` —— 不渲染节点
  if (!visible) return null;

  const begin: RectF = departing ? frame.source : frame.target;
  const end: RectF = departing ? frame.target : frame.source;
  const plan = coverFlightFramePlan({
    progress,
    seamless,
    departing,
    begin,
    end,
    /*
     * Kotlin `WenkuCoverFlight.kt:504` `silhouetteBounds = from.bounds` —— `from` 是
     * `WenkuFlightOverlay` 构造的 `WenkuCoverSource(bounds = fitWenkuCover(shelfBounds, coverSize))`，
     * 也就是 `coverFlightLayout().source`（**已按贴图比例等比内缩**的那个矩形）。
     *
     * 此前写成 `frame.request.returnBounds ?? frame.source`：`returnBounds` 非空时给的是
     * **未内缩**的书架落点（3D 书架上那圈斜切四边形），唇边（`wenkuCoverSilhouette` 的
     * `lip = bounds.bottom + 28dp`）于是比 Kotlin 宽一圈、位置也偏下 —— 去程起手那 12%
     * 的「卡片底边阴影」对不上。`frame.source` 在任何分支都已经等价于 Kotlin 的 `from.bounds`。
     */
    silhouetteBounds: frame.source,
    cornerRadiusPx: frame.request.sourceRadiusPx,
    density: CSS_DENSITY,
  });
  // `coverFlightFramePlan` 返回 null = Kotlin 的四个提前 return（矩形退化 / 不透明度为 0）
  if (plan === null) return null;

  const style = coverFlightCss(plan);
  /*
   * 贴图取景（`centerCrop`）。
   *
   * Android 在起飞前把快照裁成书架封面比例（`cropCoverToAspect`，WenkuFlightBridge.kt
   * L115-136），`drawBitmapMesh` 再把这张**已裁好**的位图铺到矩形上；两端矩形都由
   * `fitWenkuCover` 等比塞出（比例 = 贴图比例），`rectAt` 对四个边线性插值，
   * 所以**飞行全程矩形比例恒等于贴图比例**。据此 `cover`（居中裁）与 `100% 100%`
   * 在本几何下像素等价。
   *
   * 仍然显式写 `cover` + `50% 50%`（见 `styles/wenkuCoverFlight.css`）：它是
   * 「居中裁、绝不拉伸」的**声明式**表达，与书架卡片 `.hp-book-card__cover` 的
   * `centerCrop` 同一个口径；一旦将来某条几何路径让矩形比例与贴图不一致，
   * `cover` 会像 Android 的 centerCrop 那样裁，而不是把海报压变形。
   */
  const texture: CSSProperties =
    snapshot === null
      ? // Kotlin `bitmap == null` 分支：纯色兜底（`WenkuPaperBrush.fallback`）。
        // 只写 `background-color`，不用 `background` 简写 —— 简写会把类里的
        // `background-size` / `background-position` 重置回 initial。
        { backgroundColor: 'var(--wenku-panel)' }
      : { backgroundImage: `url(${snapshot.dataUrl})` };

  return (
    <div className="wenku-cover-flight" data-wenku-cover-flight={departing ? 'departing' : 'returning'}>
      {/* `scrimAlpha`：Kotlin 在飞行途中给整页压一层 `colorScheme.background` 的淡出纱。 */}
      {plan.scrimAlpha > 0 ? (
        <div className="wenku-cover-flight__scrim" style={{ opacity: String(plan.scrimAlpha) }} />
      ) : null}
      <div
        className="wenku-cover-flight__cover"
        style={{ ...style, ...texture }}
        // 网格数值留档：证明渲染层消费了 core 的几何（parity 测试直接读这个属性）
        data-flight-mesh={String(plan.meshPositions.length / 2)}
        data-flight-alpha={String(plan.alpha)}
      />
    </div>
  );
}
