/**
 * `ui/wenku/WenkuVolumeFlight.kt`（250 行）的 React 渲染层。
 *
 * 这是 3D 书架「整本书飞入阅读器」的**绘制端**。上游三块早已就位：
 *   · `@core/wenku/volumeRender`  —— `poseAt` / `fillScale` / `planVolumeDraw`
 *     （`ShelfOpenTimeline.poseAt` 与 `ShelfVolumeArtist.drawVolume` 的逐参数移植）
 *   · `@core/wenku/flight`        —— `volumeFlightBegin` / `volumeFlightPublish` /
 *     `volumeFlightPose` / `volumeFlightVisible` / `volumeFlightFinished`
 *   · `WenkuCoverFlight.tsx`      —— 封面（cover）飞行；本条是**整卷**（volume）飞行
 * 缺的只有「把一帧画出来」这一步。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L145-213 `@Composable WenkuVolumeFlightOverlay(modifier)`
 *                          → `<WenkuVolumeFlightOverlay>`
 *   L157-158 `DisposableEffect(Unit) { onDispose { cancel() } }`
 *                          → `useEffect(() => () => bridge.cancel(), [])`
 *   L160-186 `LaunchedEffect(request, reduceMotion)`：
 *              `reduceMotion` → 直接 `onArrive()` + `finished()`（不飞行）
 *              `CLOSE_MS` / `OPEN_MS` 线性时钟，`publish(value)` 每帧
 *              `value >= ARRIVE_P` 时**一次** `onArrive()`（切路由）
 *                          → `requestAnimationFrame` 线性时钟
 *   L188-201 `onGloballyPositioned { viewport = Rect(...) }`
 *                          → `ResizeObserver` + `getBoundingClientRect()`
 *   L196-201 `if (request == null) Modifier else Modifier.drawFlightVolume(...)`
 *                          → 没有请求时**只渲染空盒子**（零绘制成本）
 *   L205-249 `drawFlightVolume`：`alphaOverride` / `fillScale` / `poseAt` / `artist.draw`
 *                          → `planVolumeDraw` + `<svg>`（见下）
 *
 * 封面位图（`coverImage`）
 * ──────────────────────
 * 书架交来的 `coverImage` 是**自包含快照**（`data:image/…` 或可复用的持久 URL），
 * 绝对不是书架自己持有的 `blob:`（它会在让位那一刻 revoke）。覆盖层把它当
 * 「已解码位图的尺寸」交给 `planVolumeDraw`，于是 core 会把两条绘制路径算好：
 *   · `plan.cover.bitmap`       —— `destination` = 封面面，`source` = 整幅图
 *                                 （Android `drawBitmap(bitmap, 0,0,w,h → cover,body)`）；
 *   · `plan.spine.wrapSource`   —— 封面最左 6%..22% 的竖带（避开压暗边框）；
 *     `plan.spine.wrapDestination` 压到书脊上（Android L400-409 的「封面图连续包裹」）。
 * 两者都**逐值**用 plan 给出的矩形，渲染层不改写裁剪。SVG 侧：
 *   · 封面面用 `<image preserveAspectRatio="xMidYMid slice">` + `cover.rect` 裁剪：
 *     `slice` 是**居中裁剪**（与书架静止帧的 `centerCrop` 同一口径 —— Android 在把位图
 *     交给 `drawBitmap` 之前就裁成封面比例了，所以宽高比不一致时不能拉伸）；
 *     `cover.rect` 的裁剪则挡住 `roundToInt` 多出的 <1px，不让它溢出到倒角外；
 *   · 书脊包裹用**嵌套 `<svg viewBox={wrapSource}>`** —— 这就是 `drawBitmap`
 *     的 `src` 矩形：viewBox 之外由嵌套 svg 自动裁掉，取到的是那条竖带而不是整幅图。
 * 没有 `coverImage`（或尺寸/URL 非法）时退回纯色封面（`plan.cover.bitmap === null`），
 * 与 Kotlin `art.cover == null` 的纸色兜底同一条路径。
 *
 * 为什么用 SVG 而不是 canvas
 * ────────────────────────
 * `planVolumeDraw` 的输出是纯几何计划（quad / matrix / rect / line / gradient / text），
 * 与 `CanvasRenderingContext2D` 或 SVG 都是一一对应的。SVG 的好处是：
 *   · 不需要在 `requestAnimationFrame` 里手写 `save/restore/clip/transform` 序列，
 *     矩阵直接映射成 `transform="matrix(a,b,c,d,e,f)"`；
 *   · React 的 diff 让「只改属性、不重建成树」自动成立，每帧成本只有属性写入；
 *   · 零依赖，且 jsdom 下能直接断言 DOM 结构（canvas 在 jsdom 里没有 2D 上下文）。
 *
 * 绘制顺序与 Kotlin L337-494 **逐段一致**：
 *   顶面 → 纸页 → 纸页线 → 纸页压影 → 前口高光 → 书脊（含装订槽细节）→ 封面（含工艺层）
 *
 * 平台差异（登记于 E227）
 * ─────────────────────
 *   - `android.graphics.Canvas.drawBitmapMesh` 的曲面细分 → SVG 平面四边形；
 *     卷身的透视靠 `matrix` 的 shear/scale 表达，极限角度（`p≈0` 的书脊侧壁）比
 *     Android 的逐顶点网格略平，但轮廓与配色逐值一致。
 *   - `Typeface.MONOSPACE` / `SERIF` → CSS `font-family: ui-monospace` / `ui-serif`。
 *   - `BitmapShader` 的布料纹理 → SVG `<pattern>`（`clothTileSeed` 同源）。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';

import {
  CLOSE_COVER_IN_MS,
  CLOSE_MS,
  OPEN_MS,
  fillScale,
  planVolumeDraw,
  poseAt,
  type VolumeTextMetrics,
} from '@core/wenku/volumeRender';
import { VOLUME_ARRIVE_P } from '@core/wenku/flight';
import type {
  ColorArgb,
  FillRectPlan,
  LinearGradientPlan,
  Quad,
  RectF,
  StrokeLinePlan,
  TextRunPlan,
  VolumeDrawPlan,
} from '@core/wenku/types';

import { wenkuVolumeFlightBridge, type WenkuVolumeFlightRequest } from './WenkuVolumeFlightBridge';
import { useWenkuAccessibility } from './WenkuAccessibility';
/*
 * 视觉层由组件自己引入（`styles/mascot.css` 里的同名规则在 Web 构建中零 importer，
 * 见 `docs/REACHABILITY_AUDIT.md`）：没有 `position: fixed; inset: 0`，覆盖层测到
 * 0×0 视口，`request` 再正确也不会起飞。
 */
import '../../../styles/wenkuVolumeFlight.css';

export { VOLUME_ARRIVE_P };

/** 归位时封面盖住阅读器所需的时间比例（`ShelfOpenTimeline.CLOSE_COVER_IN_MS / CLOSE_MS`）。 */
export const VOLUME_CLOSE_FADE_IN = CLOSE_COVER_IN_MS / CLOSE_MS;

/** `ColorArgb`（0xAARRGGBB，无符号 32 位）→ CSS `rgba()`。 */
export function argbCss(color: ColorArgb, alphaScale = 1): string {
  const value = color >>> 0;
  const a = ((value >>> 24) & 0xff) / 255;
  const r = (value >>> 16) & 0xff;
  const g = (value >>> 8) & 0xff;
  const b = value & 0xff;
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(Number((a * alphaScale).toFixed(4)))})`;
}

/** `Quad` → SVG `points` 串。 */
export function quadPoints(quad: Quad): string {
  return quad.points.map((point) => `${String(point.x)},${String(point.y)}`).join(' ');
}

/** `Matrix3`（`{ values: 9 元 }`）是 3×3 行主序；取前两行作 SVG `matrix(a b c d e f)`。 */
export function matrixCss(matrix: { readonly values: readonly number[] }): string {
  const [a = 1, c = 0, e = 0, b = 0, d = 1, f = 0] = matrix.values;
  return `matrix(${[a, b, c, d, e, f].map((v) => Number(v.toFixed(6))).join(' ')})`;
}

/** `LinearGradientPlan` 的两端坐标 + 色标（调用方给唯一 id）。 */
function gradientDefs(id: string, gradient: LinearGradientPlan): ReactElement {
  return (
    <linearGradient
      id={id}
      gradientUnits="userSpaceOnUse"
      x1={gradient.x0}
      y1={gradient.y0}
      x2={gradient.x1}
      y2={gradient.y1}
    >
      {gradient.stops.map((stop, index) => (
        <stop
          key={index}
          offset={`${String(Number((stop.position * 100).toFixed(3)))}%`}
          stopColor={argbCss(stop.color)}
        />
      ))}
    </linearGradient>
  );
}

function strokeLine(plan: StrokeLinePlan, key: string): ReactElement {
  return (
    <line
      key={key}
      x1={plan.segment.x0}
      y1={plan.segment.y0}
      x2={plan.segment.x1}
      y2={plan.segment.y1}
      stroke={argbCss(plan.color, plan.alpha)}
      strokeWidth={plan.width}
      strokeLinecap="round"
    />
  );
}

function fillRect(plan: FillRectPlan, key: string): ReactElement {
  return (
    <rect
      key={key}
      x={plan.rect.left}
      y={plan.rect.top}
      width={Math.max(0, plan.rect.right - plan.rect.left)}
      height={Math.max(0, plan.rect.bottom - plan.rect.top)}
      fill={argbCss(plan.color, plan.alpha)}
    />
  );
}

/**
 * `request.coverImage` → 可画的 `src`。
 *
 * 契约（见 `WenkuVolumeFlightBridge.tsx`）：`coverImage.src` 是**自包含的 data URL 快照**
 * 或**可复用的持久 URL**。书架自己持有的 `blob:` 在路由切换后的某一刻会被 revoke，
 * 归位时再读就是空白 —— 所以这里显式拒绝它，宁可退回纯色封面。
 */
export function coverImageSrc(request: Pick<WenkuVolumeFlightRequest, 'coverImage'>): string | null {
  const raw = request.coverImage?.src;
  if (raw === undefined) return null;
  const src = raw.trim();
  if (src.length === 0) return null;
  if (src.slice(0, 5).toLowerCase() === 'blob:') return null;
  return src;
}

/** 位图尺寸（`planVolumeDraw` 的 `coverPixels`）；尺寸非法时等价于「没有贴图」。 */
function coverImagePixels(
  request: WenkuVolumeFlightRequest,
): { readonly width: number; readonly height: number } | null {
  const image = request.coverImage;
  if (image === undefined || coverImageSrc(request) === null) return null;
  if (!Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
    return null;
  }
  return { width: image.width, height: image.height };
}

function textRun(plan: TextRunPlan, key: string): ReactElement {
  return (
    <text
      key={key}
      x={plan.x}
      y={plan.y}
      fontSize={plan.size}
      letterSpacing={plan.letterSpacing}
      fill={argbCss(plan.color, plan.alpha)}
      fontFamily={plan.monospace ? 'ui-monospace, monospace' : 'ui-serif, serif'}
      fontWeight={plan.bold ? 700 : 400}
    >
      {plan.text}
    </text>
  );
}

/** 一个 `RectF` → SVG 的 x/y/width/height。 */
function rectAttrs(rect: RectF): { x: number; y: number; width: number; height: number } {
  return {
    x: rect.left,
    y: rect.top,
    width: Math.max(0, rect.right - rect.left),
    height: Math.max(0, rect.bottom - rect.top),
  };
}

export interface WenkuVolumeFlightOverlayProps {
  /** 视口（`onGloballyPositioned` 的等价物；缺省时用覆盖层自身的 `getBoundingClientRect`）。 */
  readonly className?: string;
  /** Kotlin `modifier` 的 CSS 部分。 */
  readonly style?: CSSProperties;
}

/**
 * L145-213 `WenkuVolumeFlightOverlay`。
 *
 * **无条件挂载**（Kotlin `Box(modifier.fillMaxSize())`）：没有请求时它是一张空盒子，
 * 不产生任何绘制。这一点很关键 —— 书架删掉覆盖层的那一刻飞行就会中断。
 */
export function WenkuVolumeFlightOverlay(props: WenkuVolumeFlightOverlayProps): ReactElement {
  const { reduceMotion } = useWenkuAccessibility();
  const host = useRef<HTMLDivElement | null>(null);
  const [, setTick] = useState(0);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);

  // L157 `DisposableEffect(Unit) { onDispose { WenkuVolumeFlightBridge.cancel() } }`
  useEffect(() => {
    const unsubscribe = wenkuVolumeFlightBridge.subscribe(() => setTick((value) => value + 1));
    return () => {
      unsubscribe();
      wenkuVolumeFlightBridge.cancel();
    };
  }, []);

  // L188-194 `onGloballyPositioned { if (size > 0) viewport = Rect(positionInRoot, size) }`
  useEffect(() => {
    const element = host.current;
    if (element === null) return undefined;
    const measure = (): void => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setViewport({ width: rect.width, height: rect.height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const request = wenkuVolumeFlightBridge.request;
  const progress = wenkuVolumeFlightBridge.progress;

  // L160-186 `LaunchedEffect(request, reduceMotion)`
  useEffect(() => {
    if (request === null) return undefined;
    let disposed = false;
    let raf = 0;
    const isCurrent = (): boolean => !disposed && wenkuVolumeFlightBridge.request === request;
    const arrive = async (): Promise<void> => {
      if (isCurrent()) await request.onArrive?.();
    };
    const finish = (): void => {
      if (isCurrent()) wenkuVolumeFlightBridge.finished(request);
    };
    if (reduceMotion) {
      void arrive().then(finish, finish);
      return () => { disposed = true; };
    }
    const duration = request.returning ? CLOSE_MS : OPEN_MS;
    const from = request.returning ? 1 : 0;
    const to = request.returning ? 0 : 1;
    let arrived = false;
    let start = performance.now();
    const tick = (now: number): void => {
      if (!isCurrent()) return;
      const elapsed = now - start;
      const linear = duration <= 0 ? 1 : Math.min(1, elapsed / duration);
      const value = from + (to - from) * linear;
      if (!request.returning && !arrived && value >= VOLUME_ARRIVE_P) {
        arrived = true;
        // Keep the cover over the viewport while the web reader loads its local chapter.
        wenkuVolumeFlightBridge.publish(VOLUME_ARRIVE_P);
        const resume = (): void => {
          if (!isCurrent()) return;
          start = performance.now() - VOLUME_ARRIVE_P * duration;
          raf = requestAnimationFrame(tick);
        };
        void arrive().then(resume, resume);
        return;
      }
      wenkuVolumeFlightBridge.publish(value);
      if (linear < 1) {
        raf = requestAnimationFrame(tick);
        return;
      }
      finish();
    };
    raf = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
    };
  }, [request, reduceMotion]);

  // 空盒子：`request === null` 时不进绘制分支（Kotlin `if (request == null) Modifier`）
  if (request === null || viewport === null || reduceMotion) {
    return <div ref={host} className={props.className ?? 'wenku-volume-flight-overlay'} style={props.style} />;
  }

  return (
    <div ref={host} className={props.className ?? 'wenku-volume-flight-overlay'} style={props.style}>
      <VolumeFlightFrame request={request} progress={progress} viewport={viewport} />
    </div>
  );
}

interface VolumeFlightFrameProps {
  readonly request: WenkuVolumeFlightRequest;
  readonly progress: number;
  readonly viewport: { readonly width: number; readonly height: number };
}

/** L205-249 `drawFlightVolume` 的一帧。 */
function VolumeFlightFrame(props: VolumeFlightFrameProps): ReactElement | null {
  const { request, progress, viewport } = props;

  /**
   * 位图尺寸只在**请求身份**变了时才重算：`publish()` 每帧都会让 `progress` 变化，
   * 但 `coverImage` 的引用与尺寸在整趟飞行里是不变量（桥保证快照跨归位复用）。
   */
  const coverPixels = useMemo(() => coverImagePixels(request), [request]);
  const coverSrc = useMemo(() => coverImageSrc(request), [request]);

  const plan = useMemo<VolumeDrawPlan | null>(() => {
    const p = Math.min(1, Math.max(0, progress));
    /**
     * L213-218：归位时 `alphaOverride` 用前 `CLOSE_FADE_IN` 的时间从阅读器侧淡入。
     * ```kotlin
     * val q = 1f - p
     * val t = (q / CLOSE_FADE_IN).coerceIn(0f, 1f)
     * t * t * (3f - 2f * t)     // smoothstep
     * ```
     */
    const alphaOverride = request.returning
      ? (() => {
          const q = 1 - p;
          const t = Math.min(1, Math.max(0, q / VOLUME_CLOSE_FADE_IN));
          return t * t * (3 - 2 * t);
        })()
      : null;
    const targetScale = fillScale(request.art, viewport.width, viewport.height);
    const pose = poseAt({
      p,
      art: request.art,
      restOx: request.restOx,
      restOy: request.restOy,
      targetCenterX: viewport.width * 0.5,
      targetCenterY: viewport.height * 0.5,
      targetScale,
      alphaOverride,
    });
    return planVolumeDraw(request.art, pose, coverPixels, textMetrics());
  }, [request, progress, viewport, coverPixels]);

  if (plan === null || !plan.visible) return null;

  /** 覆盖层用一层 `translate(pivot) scale(scale) translate(-pivot)` 把整卷落到屏幕上。 */
  const outerTransform = [
    `translate(${String(plan.pivotX)} ${String(plan.pivotY)})`,
    `scale(${String(plan.scale)})`,
    `translate(${String(-plan.pivotX)} ${String(-plan.pivotY)})`,
    `translate(${String(plan.originX)} ${String(plan.originY)})`,
  ].join(' ');

  const spineGradId = `vol-spine-${request.bookKey}`;
  const spineClipId = `vol-spine-clip-${request.bookKey}`;
  const shadeGradId = `vol-shade-${request.bookKey}`;
  const coverClipId = `vol-cover-${request.bookKey}`;
  const sheenGradId = `vol-sheen-${request.bookKey}`;

  /**
   * 真正会被画出来的那张封面。`plan.cover.bitmap === null` 等价于 Kotlin 的
   * `art.cover == null`（没贴图 → 纸色封面），此时不该对外声称「这一趟带了封面」。
   */
  const drawnSrc = plan.cover.bitmap === null ? null : coverSrc;
  /**
   * 书脊包裹用的嵌套 `<svg>` 要靠 `viewBox` 表达 `BitmapDrawRegion.source`，
   * 而 `viewBox` 的宽高必须 > 0（否则整段不画）。plan 里 `wrapSource` 只在
   * 位图 > 8×8 且确有封面时才非空，两个 `?? 0` 只是类型收敛。
   */
  const wrapSource = plan.spine.wrapSource;
  const wrapDestination = plan.spine.wrapDestination;
  const wrapDrawable =
    drawnSrc !== null &&
    wrapSource !== null &&
    wrapDestination !== null &&
    wrapSource.right > wrapSource.left &&
    wrapDestination.right > wrapDestination.left &&
    wrapDestination.bottom > wrapDestination.top;

  return (
    <svg
      className="wenku-volume-flight__svg"
      width="100%"
      height="100%"
      viewBox={`0 0 ${String(viewport.width)} ${String(viewport.height)}`}
      aria-hidden="true"
      data-volume-key={request.bookKey}
      data-volume-progress={progress.toFixed(4)}
      /* 互操作可观察面：方向 + 这一趟带的封面（自包含 data URL / 可复用 URL，绝不为 blob） */
      data-volume-direction={request.returning ? 'return' : 'open'}
      data-volume-cover={drawnSrc ?? undefined}
    >
      <defs>
        {gradientDefs(spineGradId, plan.spine.fillGradient)}
        {gradientDefs(shadeGradId, plan.spine.shadeGradient)}
        <clipPath id={`vol-page-${request.bookKey}`}>
          <polygon points={quadPoints(plan.pageClip)} />
        </clipPath>
        {/* 书脊圆角裁剪：Kotlin `clipPath(spinePath)` 之后再画填充/包裹/收光 */}
        <clipPath id={spineClipId}>
          <rect
            {...rectAttrs(plan.spine.rect)}
            rx={plan.spine.radius}
            ry={plan.spine.radius}
          />
        </clipPath>
        {/* 封面面裁剪：`drawBitmap` 的 `dst = rect(0,0,round(cover),round(body))`，
            `roundToInt` 可能比封面矩形多出 <1px —— 与 Kotlin 一样让它落在封面框内。 */}
        {coverSrc !== null ? (
          <clipPath id={coverClipId}>
            <rect {...rectAttrs(plan.cover.rect)} />
          </clipPath>
        ) : null}
        {/* 覆膜亮面的渐变（`MATERIAL_GLOSS` 才非空） */}
        {plan.cover.sheen === null ? null : gradientDefs(sheenGradId, plan.cover.sheen.gradient)}
      </defs>
      <g transform={outerTransform}>
        {/* ① 顶面（书脊上沿） */}
        <polygon
          points={quadPoints(plan.topFace.quad)}
          fill={argbCss(plan.topFace.color, plan.topFace.alpha)}
        />
        {/* ② 纸页 */}
        <polygon
          points={quadPoints(plan.pageFace.quad)}
          fill={argbCss(plan.pageFace.color, plan.pageFace.alpha)}
        />
        {/* ③ 纸页线 + ④ 纸页压影（裁在 pageClip 里，与 Kotlin `clipPath(pagePath)` 同） */}
        <g clipPath={`url(#vol-page-${request.bookKey})`}>
          {plan.pageLines.map((line, index) => strokeLine({ ...line, alpha: line.alpha / 255 }, `pl-${String(index)}`))}
          {plan.pageShades.map((shade, index) => fillRect(shade, `ps-${String(index)}`))}
        </g>
        {/* ⑤ 前口高光 */}
        {strokeLine(plan.foreEdgeHairline, 'fore-edge')}
        {/* ⑥ 书脊：matrix 变换后的圆角矩形 + 封面包裹 + 两道渐变 + 细节
            Kotlin 顺序（L396-413）：圆角裁剪 → 渐变底 → 封面竖带包裹 → 柱面收光 → 细节 */}
        <g transform={matrixCss(plan.spine.matrix)}>
          <g clipPath={`url(#${spineClipId})`}>
            <rect
              {...rectAttrs(plan.spine.rect)}
              rx={plan.spine.radius}
              ry={plan.spine.radius}
              fill={`url(#${spineGradId})`}
              opacity={plan.spine.fillAlpha}
            />
            {/*
             * 封面图沿书脊连续包裹（`ShelfVolumeRender.kt` L400-409）：
             * `source = (w*.06, 0, max(w*.22,2), h)` → `destination = (0,0,round(t),round(body))`。
             * 嵌套 `<svg>` 的 `viewBox` 就是 `source`，落在 `viewBox` 外的部分由它自己裁掉 ——
             * 等价于 `drawBitmap(src, dst)`，而不是把整幅封面压扁塞进书脊。
             */}
            {wrapDrawable && wrapSource !== null && wrapDestination !== null && coverPixels !== null ? (
              <svg
                x={wrapDestination.left}
                y={wrapDestination.top}
                width={Math.max(0, wrapDestination.right - wrapDestination.left)}
                height={Math.max(0, wrapDestination.bottom - wrapDestination.top)}
                viewBox={`${String(wrapSource.left)} ${String(wrapSource.top)} ${String(
                  wrapSource.right - wrapSource.left,
                )} ${String(wrapSource.bottom - wrapSource.top)}`}
                preserveAspectRatio="none"
                opacity={plan.spine.wrapAlpha}
                overflow="hidden"
              >
                <image
                  href={drawnSrc ?? undefined}
                  width={coverPixels.width}
                  height={coverPixels.height}
                  preserveAspectRatio="none"
                />
              </svg>
            ) : null}
            <rect
              {...rectAttrs(plan.spine.rect)}
              rx={plan.spine.radius}
              ry={plan.spine.radius}
              fill={`url(#${shadeGradId})`}
              opacity={plan.spine.shadeAlpha}
            />
            {plan.spine.details.headBands.map((band, index) => fillRect(band, `sb-${String(index)}`))}
            {plan.spine.details.separators.map((separator, index) =>
              strokeLine(separator, `ss-${String(index)}`),
            )}
            {plan.spine.details.numberText === null
              ? null
              : textRun(plan.spine.details.numberText, 'spine-number')}
          </g>
        </g>
        {/* ⑦ 装订槽中心线 */}
        {strokeLine(plan.hingeCenterLine, 'hinge')}
        {/* ⑧ 封面：matrix 变换后的矩形 + 底色 + 满版印刷（真封面）+ 压影 + 铰链 + 倒角 + 编号 */}
        <g transform={matrixCss(plan.cover.matrix)}>
          <rect
            {...rectAttrs(plan.cover.rect)}
            fill={argbCss(plan.cover.baseColor, plan.cover.baseAlpha)}
          />
          {/*
           * 满版印刷：`drawBitmap(bitmap, src=整幅, dst=(0,0,round(cover),round(body)))`。
           * plan 已经算好 `source` / `destination`（`planVolumeDraw` 的 `cover.bitmap`）；
           * 这里只把 `source` 映射成 `viewBox`、把 `destination` 映射成矩形 —— 不改写裁剪。
           * 和静止书架一样居中裁剪。Android 在把原图交给 `drawBitmap` 前完成裁剪。
           */}
          {coverSrc !== null && plan.cover.bitmap !== null ? (
            <image
              className="wenku-volume-flight__cover-image"
              href={coverSrc}
              x={plan.cover.bitmap.destination.left}
              y={plan.cover.bitmap.destination.top}
              width={Math.max(0, plan.cover.bitmap.destination.right - plan.cover.bitmap.destination.left)}
              height={Math.max(0, plan.cover.bitmap.destination.bottom - plan.cover.bitmap.destination.top)}
              preserveAspectRatio="xMidYMid slice"
              opacity={plan.cover.bitmap.alpha}
              clipPath={`url(#${coverClipId})`}
            />
          ) : null}
          {/*
           * 覆膜亮面（`ShelfVolumeRender.kt` L439-459 `MATERIAL_GLOSS`）：
           * `canvas.rotate(-14f)` 之后用一条横向渐变画 `rect(-.2c,-b,1.2c,2b)`。
           * `plan.cover.sheen` 已经把角度/矩形/渐变/alpha 都算好，这里只做「绕封面中心
           * 旋转 14°」这层变换 —— 旋转中心与 Kotlin 一致取封面面中心。
           */}
          {plan.cover.sheen === null ? null : (
            <g
              transform={`rotate(${String(plan.cover.sheen.rotationDeg)} ${String(
                plan.cover.rect.left + (plan.cover.rect.right - plan.cover.rect.left) * 0.5,
              )} ${String(
                plan.cover.rect.top + (plan.cover.rect.bottom - plan.cover.rect.top) * 0.5,
              )})`}
            >
              <rect
                {...rectAttrs(plan.cover.sheen.rect)}
                fill={`url(#${sheenGradId})`}
                opacity={Number((plan.cover.sheen.alpha / 255).toFixed(4))}
              />
            </g>
          )}
          {plan.cover.shades.map((shade, index) => fillRect(shade, `cs-${String(index)}`))}
          {plan.cover.hingeRects.map((hinge, index) => fillRect(hinge, `ch-${String(index)}`))}
          {plan.cover.chamfers.map((chamfer, index) => strokeLine(chamfer, `cc-${String(index)}`))}
          {textRun(plan.cover.codeText, 'code')}
        </g>
      </g>
    </svg>
  );
}

/**
 * `ShelfVolumeArtist.drawVolume` 的 `textMetrics` 参数。
 *
 * 书脊编号只需要「按字号估宽」——Kotlin 用 `Paint.measureText` + `FontMetrics`，
 * Web 侧用等宽近似（编号恒为拉丁数字，等宽误差 < 2%），并且**只在 `detail > 0` 时**被读。
 */
function textMetrics(): VolumeTextMetrics {
  return {
    measure: (text, sizePx, letterSpacing) => text.length * (sizePx * 0.6 + letterSpacing),
    ascent: (sizePx) => -sizePx * 0.8,
    descent: (sizePx) => sizePx * 0.2,
  };
}
