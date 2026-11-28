/**
 * `WenkuVolumeFlight.kt` L84-143 `object WenkuVolumeFlightBridge` 的 React 层。
 *
 * 与 `WenkuFlightBridge.tsx`（封面飞行）**刻意分开**：两者是 Kotlin 里两个独立的 object，
 * 各有自己的 `request` / `progress` / `suppressRouteMotion`。合并会破坏
 * 「封面飞行与整卷飞行互不干扰」这条语义。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L84-92   `var request by mutableStateOf(...)`（`referentialEqualityPolicy`）
 *                              → `request`（引用相等，见 `finished()` 的判定）
 *   L95      `var progress by mutableFloatStateOf(0f)`                  → `progress`
 *   L103     `@Volatile var suppressRouteMotion: Boolean = false`       → `suppressRouteMotion`
 *   L88      `const val HANDOFF_P = 0f`                                 → `VOLUME_HANDOFF_P`
 *   L100-110 `begin(bookKey, bookId, art, restOx, restOy, onArrive)`     → `begin()`
 *   L112-118 `reverse(bookKey)`                                          → `reverse()`
 *   L120-126 `finished(current)`                                         → `finished()`
 *   L128-133 `cancel()`                                                  → `cancel()`
 *   L135-143 `suspend fun awaitIdle(bookKey)`                            → `awaitIdle()`
 *   L148-158 `publish(value)`（内部）                                    → `publish()`
 *
 * 关键语义（照搬，不要「优化」掉）
 * ──────────────────────────────
 *   1. 请求身份贯穿整次动画。每帧进度从 `progress` 读取，旧请求无法完成新动画。
 *   2. **`HANDOFF_P = 0f`**：`p = 0` 那一帧覆盖层画的和书架上一帧逐像素相同，
 *      所以让位本身看不出来。等 `p = .06` 才让位会在边上露出重影。
 *   3. **`suppressRouteMotion`**：飞行期间不播页面横向滑动（封面已盖整屏）。
 *      普通字段（非响应式）：导航那一刻读一次就够。
 */
import {
  EMPTY_VOLUME_FLIGHT_STATE,
  volumeFlightBegin,
  volumeFlightCancel,
  volumeFlightFinished,
  volumeFlightPublish,
  volumeFlightReverse,
} from '@core/wenku/flight';
import type { ShelfVolumeArt, VolumeFlightRequest, VolumeFlightState } from '@core/wenku/types';
import { wenkuFlightBridge } from './WenkuFlightBridge';

/** L88 `const val HANDOFF_P = 0f`。 */
export const VOLUME_HANDOFF_P = 0;

export interface VolumeFlightCoverImage {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

export interface WenkuVolumeFlightRequest extends VolumeFlightRequest {
  readonly coverImage?: VolumeFlightCoverImage;
  /** Opens the reader once the cover fills the viewport. */
  readonly onArrive?: (() => void | Promise<void>) | undefined;
}

export interface VolumeFlightBeginArgs {
  readonly bookKey: string;
  readonly bookId: number;
  readonly art: ShelfVolumeArt;
  readonly restOx: number;
  readonly restOy: number;
  readonly coverImage?: VolumeFlightCoverImage;
  readonly onArrive?: (() => void | Promise<void>) | undefined;
}

class WenkuVolumeFlightBridgeStore {
  private state: VolumeFlightState = EMPTY_VOLUME_FLIGHT_STATE;
  private active: WenkuVolumeFlightRequest | null = null;
  private lastCoverImage: VolumeFlightCoverImage | undefined;
  private readonly listeners = new Set<() => void>();

  /** L86-88 `var request`（`referentialEqualityPolicy`）。 */
  get request(): WenkuVolumeFlightRequest | null {
    return this.active;
  }

  /** L95 `var progress by mutableFloatStateOf(0f)`。 */
  get progress(): number {
    return this.state.progress;
  }

  /** L103 `@Volatile var suppressRouteMotion`。 */
  get suppressRouteMotion(): boolean {
    return this.state.suppressRouteMotion;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** L100-110 `begin(...)`。`art.cover == null` 时不起飞（`started = false`）。 */
  begin(args: VolumeFlightBeginArgs): boolean {
    if (this.active !== null) return false;
    const result = volumeFlightBegin(this.state, {
      bookKey: args.bookKey,
      bookId: args.bookId,
      art: args.art,
      restOx: args.restOx,
      restOy: args.restOy,
    });
    const request = result.state.request;
    if (!result.started || request === null) return false;
    const arrive = args.onArrive;
    let arrived = false;
    let arrival: void | Promise<void>;
    this.active = {
      ...request,
      ...(args.coverImage === undefined ? {} : { coverImage: args.coverImage }),
      ...(arrive === undefined ? {} : { onArrive: () => {
        if (!arrived) {
          arrived = true;
          arrival = arrive();
        }
        return arrival;
      } }),
    };
    wenkuFlightBridge.cancelAll();
    this.commit(result.state);
    return true;
  }

  isOpening(bookKey: string): boolean {
    return this.active?.bookKey === bookKey && !this.active.returning;
  }

  /** L112-118 `reverse(bookKey)`。 */
  reverse(bookKey: string): boolean {
    const result = volumeFlightReverse(this.state, bookKey);
    const request = result.state.request;
    if (!result.started || request === null) return false;
    const coverImage = this.active?.coverImage ?? this.lastCoverImage;
    this.active = { ...request, ...(coverImage === undefined ? {} : { coverImage }) };
    this.commit(result.state);
    return true;
  }

  /** L148-158 `publish(value)` —— 每帧一次。 */
  publish(value: number): void {
    if (this.active !== null) this.commit(volumeFlightPublish(this.state, value));
  }

  finished(current: WenkuVolumeFlightRequest): void {
    const request = this.state.request;
    if (this.active !== current || request === null) return;
    const next = volumeFlightFinished(this.state, request);
    this.lastCoverImage = current.returning ? undefined : current.coverImage;
    this.commit(next);
  }

  /** L128-133 `cancel()`（连 `last` 一起清）。 */
  cancel(): void {
    if (this.state.request !== null || this.state.last !== null) this.commit(volumeFlightCancel());
  }

  /**
   * L135-143 `suspend fun awaitIdle(bookKey)` —— 等这次飞行彻底结束（书架用它解锁连点保护）。
   *
   * Kotlin 是 `while (true) { if (request == null || request.bookKey != bookKey) return; delay(16) }`。
   * Web 侧改为 Promise + 轮询（不用 `setInterval`，避免测试环境里的 fake timer 交互）。
   */
  async awaitIdle(bookKey: string): Promise<void> {
    while (this.state.request !== null && this.state.request.bookKey === bookKey) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 16);
      });
    }
  }

  /** 内部：写状态 + 通知订阅者。 */
  commit(next: VolumeFlightState): void {
    if (next.request === null) this.active = null;
    if (next.last === null) this.lastCoverImage = undefined;
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  /** 仅供测试：读原始 state（不含 `onArrive`）。 */
  peek(): VolumeFlightState {
    return this.state;
  }
}

/** 进程级单例（Kotlin `object`）。 */
export const wenkuVolumeFlightBridge = new WenkuVolumeFlightBridgeStore();
