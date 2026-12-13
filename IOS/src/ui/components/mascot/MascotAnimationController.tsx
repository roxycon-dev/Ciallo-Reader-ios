import { useCallback, useEffect, useState } from 'react';
import { MascotAnimationController } from '../../../core/mascot/mascotEvents';
import type { MascotEvent, MascotEventInstance } from '../../../core/mascot/mascotEvents';
import { BookCompleteAnimation } from './BookCompleteAnimation';
import { BookmarkHappyAnimation } from './BookmarkHappyAnimation';
import { DeleteSadAnimation } from './DeleteSadAnimation';
import { MoveBookAnimation } from './MoveBookAnimation';
import { useMotion } from '../feedback/Motion';
import '../../../styles/mascot-popup.css';

/**
 * Kotlin → TS map
 * ──────────────
 * - `ui/mascot/MascotAnimationController.kt` (99 lines, 85 non-blank) — FULL PORT
 *   lines 14-20  `sealed class MascotEvent`（**4 个 object**） → core MascotEvent union
 *   lines 25-32  `data class MascotEventInstance` → core, `AtomicLong` id preserved
 *   lines 37-42  `data class MotionTransform` → core
 *   lines 55-62  `object MascotAnimationController` → core subscriber set
 *   lines 68-99  `@Composable MascotOverlay(modifier)` → MascotOverlay
 *
 * ⚠️ 这里此前有第五支（`CleanComplete`）—— 原文没有这个事件（见
 * `@core/mascot/mascotEvents` 的头注释与 E211）。`when` 在 Kotlin 里是**穷尽**的
 * （四支 + `null -> {}`，没有 `else`），端口多一支就等于宣称「Android 有五个事件」。
 *
 * Interruption Strategy A, verbatim:
 *   当用户快速连续触发操作（例如 3 秒内连续添加 5 次书签或连续点击移动）时，如果使用队列策略
 *   (Queue)，动画会无限排队延迟播放，导致界面操作体验显得滞后黏性。
 *   采用【打断重播策略】，每次新事件触发时会发出一个新的 MascotEventInstance（带唯一 ID）。
 *   界面层收到新事件时，会直接打断当前未播完的旧动画，并重置入场动画从 t=0 开始为新事件播放。
 *
 * ADAPTATION — `key(currentInstance?.id)` → `key={instance.id}` on the animation
 * element, which is React's exact equivalent of the Compose `key()` block: the
 * subtree is torn down and remounted, so the animation restarts at t = 0 with no
 * leftover state.
 *
 * REVIEW 2026-10-06 (F9) — the header above documented `key={instance.id}`, but the
 * JSX never had it. Without the key React reused the mounted component when two
 * consecutive events were the same type, and the tween only restarted because
 * `useTween` happened to list `onComplete` in its deps (now removed, see
 * `BookCompleteAnimation.tsx`). The key is restored so 方案 A (打断重播) is
 * implemented by the same mechanism as Compose: a full remount at t = 0.
 */

export { MascotAnimationController };
export type { MascotEventInstance };

/**
 * 事件端口 —— Kotlin `MascotAnimationController.play(MascotEvent.X)` 的等价物。
 *
 * Kotlin 的 `MascotAnimationController` 是 `object`（进程级单例），四个事件点都在
 * **别的屏幕**里直接引用它：
 *   `MainActivity.kt:962`   删书       → DeleteBook
 *   `MainActivity.kt:966`   移书       → MoveBook
 *   `MainActivity.kt:1453`  加书签     → AddBookmark
 *   `ReaderScreen.kt:1642`  读完一本书 → BookComplete
 * 覆盖层 `MascotOverlay` 由 `App.tsx` 在根部挂一次（对应 `MainActivity.kt:2086`
 * 的 `MascotOverlay()`），页面只调这个函数 —— 覆盖层挂两次会把同一事件播两遍。
 */
export function playMascotEvent(kind: MascotEvent): void {
  MascotAnimationController.play(kind);
}

/**
 * Screen Center Duolingo-Style Floating Mascot Feedback Overlay.
 * Appears in the center of the screen with non-blocking interaction.
 */
export function MascotOverlay(props: { className?: string }) {
  // One slot: the newest instance always wins, which *is* Interruption Strategy A.
  // (Kotlin kept `latestEventInstance` + `currentInstance` and promoted inside a
  // `LaunchedEffect`; collapsing them into one observable is the same behaviour
  // without a `setState` inside an effect — React 19 `set-state-in-effect`.)
  const [current, setCurrent] = useState<MascotEventInstance | null>(null);
  const { reduceMotion } = useMotion();

  useEffect(
    () =>
      MascotAnimationController.subscribe((instance) => {
        setCurrent(instance);
      }),
    [],
  );

  // Never let a finishing frame of the previous event clear its replacement.
  const currentId = current?.id;
  const clear = useCallback((): void => {
    setCurrent((active) => active?.id === currentId ? null : active);
  }, [currentId]);

  return (
    <div className="mascot-status" role="status" aria-live="polite" aria-atomic="true">
      {current !== null ? (
        <div
          className={['mascot-overlay', props.className ?? ''].filter(Boolean).join(' ')}
          data-static={reduceMotion}
        >
          {current.event === 'DeleteBook' ? (
            <DeleteSadAnimation key={current.id} onComplete={clear} />
          ) : null}
          {current.event === 'AddBookmark' ? (
            <BookmarkHappyAnimation key={current.id} onComplete={clear} />
          ) : null}
          {current.event === 'MoveBook' ? (
            <MoveBookAnimation key={current.id} onComplete={clear} />
          ) : null}
          {current.event === 'BookComplete' ? (
            <BookCompleteAnimation key={current.id} onComplete={clear} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}