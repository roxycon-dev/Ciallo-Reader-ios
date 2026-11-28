/**
 * `ui/wenku/WenkuFlightBridge.kt`（199 行）的 React 层。
 *
 * Kotlin 分三段：
 *   - L26-41   `data class WenkuFlightRequest`                     → `@core/wenku/types` 的 `CoverFlightRequest`
 *                                                                     ＋本文件同名 `type WenkuFlightRequest`
 *   - L44-91   `object WenkuFlightBridge`（begin/arrive/reverse/finished/cancel）
 *                                                                 → `@core/wenku/flight` 的 `coverFlightBegin` /
 *                                                                   `coverFlightArrive` / `coverFlightReverse` /
 *                                                                   `coverFlightFinished` / `coverFlightCancel`
 *                                                                   ＋本文件的 `wenkuFlightBridge` /
 *                                                                   `WenkuFlightBridge`（同一个单例的两个名字）
 *   - L94-135  `fitWenkuCover` / `cropCoverToAspect`               → `@core/wenku/coverArt`（`fitWenkuCover` 与
 *                                                                   `cropCoverToAspectPlan`；同名入口
 *                                                                   `cropCoverToAspect` 在本文件）
 *   - L139-198 `@Composable WenkuFlightOverlay(readerBookKey)`      → **本文件**
 *
 * Kotlin → TS 映射（本文件）
 * ────────────────────────
 *   L44-49   `var request by mutableStateOf(...)` 单例          → `wenkuFlightBridge`（模块级订阅表）
 *   L51-63   `begin(bookKey, bounds, image, radius, …)`         → `begin()`
 *   L65-67   `arrive(current, viewport)`                        → `arrive()`
 *   L69-73   `reverse(bookKey)`                                 → `reverse()`
 *   L75-79   `finished(current)` / `cancel(current)`            → `finished()` / `cancelCurrent()`
 *   L81-84   `cancel()`（全清）                                 → `cancelAll()`
 *   L139-198 `WenkuFlightOverlay`                               → `<WenkuFlightOverlay>`
 *   L146-153 `LaunchedEffect`：`arrive` → `delay(MS + 240)` → `cancel` → 组件里的定时器
 *   L155-167 `onGloballyPositioned`：视口变化即 `cancel()`        → `ResizeObserver`
 *
 * 关键语义（照搬，不要「优化」掉）
 * ──────────────────────────────
 *   1. **视口本身就是落点**（L172-174）：不等 `arrive()` 回调再画，否则动画开始前会空一帧。
 *   2. **`returnBounds` ≠ `sourceBounds`**（L36-40）：3D 书架上封面是斜切四边形，
 *      「立正」之后才是正对读者的矩形 —— 去程从后者起飞，回程落回书架位置。
 *   3. **裁比例必须先做**（L114-135 `cropCoverToAspect`）：飞行层只做等比缩放，而卡片封面是
 *      `ContentScale.Crop`；比例不一致时起飞第一帧就会看到封面比卡片小一圈 ——
 *      用户报的「位置不太对得上 / 第一帧突变」就是它。该步已在 `coverFlightLayout` 里。
 *   4. `reduceMotion` 时**直接取消**，不播任何飞行（L145-146）。
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';

import { fitWenkuCover, cropCoverToAspectPlan } from '@core/wenku/coverArt';
import {
  EMPTY_COVER_FLIGHT_STATE,
  coverFlightArrive,
  coverFlightBegin,
  coverFlightCancel,
  coverFlightFinished,
  coverFlightLayout,
  coverFlightReverse,
} from '@core/wenku/flight';
import { coverFlightDurationMs, coverReturnTween } from '@core/wenku/motion';
import type { CoverFlightRequest, CoverFlightState, BitmapSize, RectF, Size2 } from '@core/wenku/types';
import { useWenkuAccessibility } from './WenkuAccessibility';
/*
 * 视觉层由覆盖层自己引入。原先这几条规则只写在 `styles/mascot.css` 末尾，而
 * `mascot.css` 在 Web 构建里**没有任何 importer**（`docs/REACHABILITY_AUDIT.md`；
 * 构建产物里 `.wenku-flight-overlay` / `.wenku-cover-flight` 各 0 次命中）——
 * 于是这个 `Box(Modifier.fillMaxSize())` 的等价物拿不到 `position: fixed; inset: 0`，
 * 高度是 0，下面的 `getBoundingClientRect()` 永测到 0×0，`viewport` 为 null，
 * `arrive()` 不执行、`coverFlightLayout` 不求解，飞行一次都不启动。
 * 与刚修好的 3D 整卷飞行（`styles/wenkuVolumeFlight.css`）是同一个病、同一个修法。
 */
import '../../../styles/wenkuCoverFlight.css';

/** Kotlin L152 `delay(WenkuMotion.COVER_FLIGHT_MS.toLong() + 240)`。 */
export const WENKU_FLIGHT_CANCEL_GRACE_MS = 240;

/**
 * L44-49 `object WenkuFlightBridge` 的订阅容器。
 *
 * Kotlin 用 Compose 的 `mutableStateOf` + `referentialEqualityPolicy()`：只有**引用**
 * 变化才通知（同一个对象的字段变化不重绘）。这里用最小的订阅表复现同一语义 ——
 * reducer 是纯函数、每次都产出新对象，所以引用比较天然成立。
 */
class WenkuFlightBridgeStore {
  private state: CoverFlightState = EMPTY_COVER_FLIGHT_STATE;
  private readonly listeners = new Set<() => void>();

  get snapshot(): CoverFlightState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private commit(next: CoverFlightState): void {
    // Kotlin `referentialEqualityPolicy()`：引用没变就不通知
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  /** L51-63 `begin(bookKey, bounds, image, radius, returnBounds, seamless)`。 */
  begin(input: {
    readonly bookKey: string;
    readonly bounds: RectF;
    readonly image: Size2 | null;
    readonly radiusPx: number;
    readonly returnBounds?: RectF | null;
    readonly seamless?: boolean;
  }): void {
    this.commit(
      coverFlightBegin(this.state, {
        bookKey: input.bookKey,
        bounds: input.bounds,
        image: input.image,
        radiusPx: input.radiusPx,
        returnBounds: input.returnBounds ?? null,
        seamless: input.seamless ?? false,
      }),
    );
  }

  /** L65-67 `arrive(current, viewport)`。 */
  arrive(request: CoverFlightRequest, viewport: RectF): void {
    this.commit(coverFlightArrive(this.state, request, viewport));
  }

  /** L69-73 `reverse(bookKey)`。 */
  reverse(bookKey: string): void {
    this.commit(coverFlightReverse(this.state, bookKey));
  }

  /** L75-77 `finished(current)`。 */
  finished(request: CoverFlightRequest): void {
    this.commit(coverFlightFinished(this.state, request));
  }

  /** L79-80 `cancel(current)` —— 只取消**这一个**请求。 */
  cancelCurrent(request: CoverFlightRequest): void {
    if (this.state.request !== request) return;
    this.commit({ ...this.state, request: null });
  }

  /** L81-84 `cancel()`（无参重载）—— 连 `last` 一起清。 */
  cancelAll(): void {
    this.commit(coverFlightCancel());
  }
}

/** 进程级单例（Kotlin `object`）。 */
export const wenkuFlightBridge = new WenkuFlightBridgeStore();

/**
 * Kotlin L44-49 `object WenkuFlightBridge` —— 与 Kotlin **同名**的落点。
 *
 * 同一个单例的第二个名字：Kotlin 是 `object`（自带唯一实例），这里就是
 * `wenkuFlightBridge` 本身，成员一一对应：
 *   L51-63 `begin(...)`            → `begin(...)`
 *   L65-67 `arrive(current, …)`    → `arrive(...)`
 *   L69-73 `reverse(bookKey)`      → `reverse(...)`
 *   L75-77 `finished(current)`     → `finished(...)`
 *   L79-80 `cancel(current)`       → `cancelCurrent(...)`
 *   L81-84 `cancel()`（无参）      → `cancelAll()`
 *
 * 之所以两个名字都留：`wenkuFlightBridge` 已被现有调用点使用，而
 * `WenkuFlightBridge` 是 Kotlin 声明名（「名字 + 语义」双对齐时才不必解释改名）。
 */
export const WenkuFlightBridge = wenkuFlightBridge;

/**
 * Kotlin L26-41 `data class WenkuFlightRequest`。
 *
 * 字段一一对应，唯一改名是单位：Kotlin `sourceRadius: Dp` 在 TS 侧是 `sourceRadiusPx`
 * （Web 没有 `Dp` 类型，px 是唯一长度单位；值由宿主用 density 换算后传入）。
 */
export type WenkuFlightRequest = CoverFlightRequest;

export interface WenkuFlightFrame {
  readonly request: CoverFlightRequest;
  readonly source: RectF;
  readonly target: RectF;
}

export interface WenkuFlightOverlayProps {
  /** Kotlin `readerBookKey: String?` —— 阅读器当前的书；`null` 表示还没挂上。 */
  readonly readerBookKey: string | null;
  /** 把一帧飞行画出来（UI 层负责 CSS / WebGL）。 */
  readonly renderCover: (frame: WenkuFlightFrame) => ReactElement | null;
}

/**
 * L139-198 `WenkuFlightOverlay(readerBookKey)`。
 *
 * 无条件渲染覆盖层容器（Kotlin `Box(Modifier.fillMaxSize())`），由它：
 *   - 用 `ResizeObserver` 记录视口（对应 `onGloballyPositioned`）；
 *   - 视口尺寸变化时 `cancelAll()`（L162-163：折叠、旋转、分屏都会让书架几何失效）；
 *   - 去程立刻 `arrive(viewport)` 并排一个 `MS + 240` 的取消定时器（L146-153）。
 *
 * `readerBookKey` 只作为 effect 的依赖参与计时（Kotlin 注释：不等它到位再画，
 * 否则观众会看到「转身结束 → 空白一瞬 → 封面才出现」）。
 */
export function WenkuFlightOverlay(props: WenkuFlightOverlayProps): ReactElement {
  const { readerBookKey, renderCover } = props;
  const { reduceMotion } = useWenkuAccessibility();
  const host = useRef<HTMLDivElement | null>(null);
  const [, setTick] = useState(0);
  const [viewport, setViewport] = useState<RectF | null>(null);
  /**
   * 上一次的**矩形**（只用来判断「要不要因缩放/折叠/分屏而取消」）。
   *
   * Kotlin `WenkuFlightBridge.kt:159-165`：
   * ```kotlin
   * if (viewport != null && viewport != bounds) WenkuFlightBridge.cancel()
   * viewport = bounds
   * ```
   * `Rect` 的 `equals` 比较**四个边界**（含 left/top）。此前只比宽高：安全区变化
   * （iPhone 横竖屏、状态栏高度）会让整个根视口平移而宽高不变，Kotlin 会取消这次飞行，
   * iOS 会继续拿旧落点画。
   *
   * 不能用 `setViewport` 的 updater 做这件事：updater 必须是纯函数，React 会在
   * StrictMode / 并发重渲染时重复调用它，而 `cancelAll()` 是有副作用的 ——
   * 那样会在渲染期触发 bridge 通知，并重复取消。用 ref 记录后，比较与取消都发生在
   * 测量回调里，语义不变、副作用只跑一次。
   */
  const lastRect = useRef<RectF | null>(null);

  // 订阅 bridge：request 变了就重渲染
  useEffect(() => wenkuFlightBridge.subscribe(() => setTick((value) => value + 1)), []);

  // L143-144 `DisposableEffect(Unit) { onDispose { WenkuFlightBridge.cancel() } }`
  useEffect(() => () => wenkuFlightBridge.cancelAll(), []);

  // L155-167 `onGloballyPositioned`：记录视口；矩形变化即取消
  useEffect(() => {
    const element = host.current;
    if (element === null) return undefined;
    const measure = (): void => {
      const rect = element.getBoundingClientRect();
      // L159-160 `if (size.width > 0 && size.height > 0)`：量不到就什么都不做，
      // 等 `ResizeObserver` 下一帧再来。覆盖层是 `position: fixed; inset: 0`，
      // 只要视觉层进了产物就一定有尺寸（见本文件顶部的 import 说明）。
      if (rect.width <= 0 || rect.height <= 0) return;
      const bounds: RectF = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      const previous = lastRect.current;
      // L162-163：折叠、旋转、分屏都会让书架几何失效（Rect 四边界逐一比较）
      if (
        previous !== null &&
        (previous.left !== bounds.left ||
          previous.top !== bounds.top ||
          previous.right !== bounds.right ||
          previous.bottom !== bounds.bottom)
      ) {
        wenkuFlightBridge.cancelAll();
      }
      lastRect.current = bounds;
      setViewport(bounds);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const current = wenkuFlightBridge.snapshot.request;

  // L145-153：reduceMotion 直接取消；去程立刻 arrive 并在 MS + 240 后取消
  useEffect(() => {
    if (reduceMotion) {
      wenkuFlightBridge.cancelAll();
      return undefined;
    }
    if (current === null || current.returning) return undefined;
    if (viewport !== null) wenkuFlightBridge.arrive(current, viewport);
    const ms = coverFlightDurationMs(true) + WENKU_FLIGHT_CANCEL_GRACE_MS;
    const timer = setTimeout(() => wenkuFlightBridge.cancelCurrent(current), ms);
    return () => clearTimeout(timer);
  }, [readerBookKey, current, viewport, reduceMotion]);

  const frame = useMemo<WenkuFlightFrame | null>(() => {
    if (current === null || viewport === null) return null;
    /*
     * L172 `if (reduceMotion) return@Box` —— **组合期**就不进绘制分支。
     *
     * 只靠下面那条 `LaunchedEffect` 里的 `cancelAll()` 不够：effect 在首次绘制
     * **之后**才跑，而 `begin()` 是在点击回调里同步提交的，中间隔着一次提交。
     * Kotlin 是「组合即判定」（L168/172 两道提前 return），所以这里也必须
     * 在渲染期挡掉，否则减少动效下仍可能画出一帧封面 —— 那正是 E 任务书要求
     * 「一帧都不画」的反例。`cancelAll()` 仍保留，负责把 bridge 状态收干净
     * （`request -> null`），让覆盖层回到 idle。
     */
    if (reduceMotion) return null;
    // L172-176 `val target = request.targetBounds ?: root`：视口本身就是落点
    const layout = coverFlightLayout(current, viewport);
    return { request: current, source: layout.source, target: layout.destination };
  }, [current, viewport, reduceMotion]);

  // 覆盖层永不卸载（否则书架删掉它的那一刻飞行会中断）；没有请求时只留空容器
  return (
    <div ref={host} className="wenku-flight-overlay" data-wenku-flight={frame === null ? 'idle' : 'active'}>
      {frame !== null ? renderCover(frame) : null}
    </div>
  );
}

/** 回程时长（`WenkuMotion.COVER_RETURN_MS` 的等价物）。 */
export const WENKU_COVER_RETURN_MS = coverReturnTween().durationMs;

/** 供调用方预裁贴图比例（Kotlin `fitWenkuCover` 的转发）。 */
export { fitWenkuCover };

/**
 * Kotlin L115-136 `cropCoverToAspect(image, bounds)` —— 把封面居中裁到 `bounds` 的比例。
 *
 * 飞行层只做「整张图等比缩放」，而列表卡片的封面是 `ContentScale.Crop`（铺满、裁掉溢出）。
 * 两者比例不一致时，起飞第一帧就会看到封面比卡片小一圈、位置也对不上；这里在起飞前
 * 把贴图裁成卡片比例，之后 `fitWenkuCover` 得到的就是卡片本身的矩形，首帧严丝合缝。
 *
 * 逐条对齐 Kotlin 的四个分支（顺序不能换）：
 *   L116 `if (image == null) return null`
 *   L117 `if (bounds.width <= 0f || bounds.height <= 0f) return image`
 *   L119 `if (source.width <= 0 || source.height <= 0) return image`
 *   L122 `if (abs(targetAspect - sourceAspect) / sourceAspect < .02f) return image`（不裁）
 * 其余情况裁出居中的 `cropWidth × cropHeight`（`(source.height * targetAspect).toInt()`
 * 这类取整与 `coerceIn(1, …)` 都在 `cropCoverToAspectPlan` 里逐字实现）。
 *
 * `Bitmap.createBitmap(...)` 是平台调用：本函数只返回裁好之后的**尺寸**，
 * 真正的裁剪由宿主用 `OffscreenCanvas` / `drawImage` 按 `cropCoverToAspectPlan` 的矩形执行。
 */
export function cropCoverToAspect(image: BitmapSize | null, bounds: RectF): BitmapSize | null {
  if (image === null) return null;
  const boundsWidth = bounds.right - bounds.left;
  const boundsHeight = bounds.bottom - bounds.top;
  if (boundsWidth <= 0 || boundsHeight <= 0) return image;
  if (image.width <= 0 || image.height <= 0) return image;
  const plan = cropCoverToAspectPlan(image, { width: boundsWidth, height: boundsHeight });
  // null = 比例已经在 2% 以内（Kotlin L122 直接 `return image`）
  if (plan === null) return image;
  return {
    width: plan.crop.right - plan.crop.left,
    height: plan.crop.bottom - plan.crop.top,
  };
}
