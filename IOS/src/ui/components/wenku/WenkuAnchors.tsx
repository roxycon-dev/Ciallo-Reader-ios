/**
 * `ui/wenku/WenkuAnchors.kt`（28 行）的 React 层。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L20-23 `@Composable fun rememberWenkuAnchor(): Pair<Rect?, (Rect) -> Unit>`
 *          → `useWenkuAnchor()`
 *   L26-28 `fun Modifier.wenkuAnchor(onAnchor: (Rect) -> Unit)`（`composed { onGloballyPositioned { … boundsInRoot() } }`）
 *          → `wenkuAnchor()`（返回 `ref` 回调）
 *
 * 谁写矩形、什么时候失效（审计口径）
 * ─────────────────────────────────
 *   · **写**：Kotlin 只有一处生产写入点 —— `NovelBookUi.kt:80-82` 的
 *     `Modifier.onGloballyPositioned { WenkuFlightSources.put(flightKey, it.boundsInRoot()) }`，
 *     即「封面每完成一次布局就写一次」。**不是** `wenkuAnchor` Modifier
 *     （`WenkuAnchors.kt` 全仓零调用方，见 `tests/parity/wenkuFiveComponentsWiring.test.ts`）。
 *     本文件的 `wenkuAnchor()` 就是那条 `onGloballyPositioned` 的等价物：挂载即测一次，
 *     之后每次「布局意义上的变化」再测。
 *   · **失效**：两侧都**不**在卸载时删除登记项 —— Kotlin `WenkuFlightSources.remove/clear`
 *     全仓零调用方，iOS 也没有调用方（`wenkuAnchor` 的 `ref(null)` 只回收观察器）。
 *     所以「拿着已消失控件的旧矩形」这件事两边同源；真正的保护在消费端：
 *     `coverFlightBegin`（`flight.ts:548-568`）在任一边退化（宽或高 ≤ 0）时**不产生请求**，
 *     `NovelDetailSheet.read()`（`LibraryPage.tsx:1521-1549`）在起飞前重测一次。
 *   · **平台差异**：Compose 的 `onGloballyPositioned` 在**每次布局遍历**后回调；
 *     Web 没有等价的「布局后回调」，只能用观察器逼近。`ResizeObserver` 覆盖尺寸变化，
 *     `scroll`（捕获）/`resize` 覆盖位置变化，`transitionend`/`animationend`（捕获）与
 *     `document.fonts.ready` 覆盖「纯 transform 动画 / 字体替换后元素位移但尺寸不变」——
 *     后者正是 `.lib-sheet` 的入场动画（`translateY(100%) → 0`）把矩形留在屏幕下方的原因。
 *
 * 为什么这份几何不进 React state：Kotlin 的注释（L16-19）说得很清楚 ——
 * 玻璃菜单从**触发控件在 Overlay 里的矩形**长出来，而 `onGloballyPositioned` 在
 * 布局阶段触发；在那里写 state 会形成「布局 → 重组 → 布局」死循环（R15 实测 ANR）。
 * 所以这里同样把锚点放在 **ref** 里，只通过显式的 `read()` 取值，不驱动重渲染。
 */
import { useCallback, useRef } from 'react';

import type { WenkuAnchorRect } from '@core/wenku/parityNames';

export type { WenkuAnchorRect };

/** Kotlin `Rect` 的读取端（`Pair<Rect?, (Rect) -> Unit>` 的 first）。 */
export interface WenkuAnchorHandle {
  /** 最近一次测得的矩形；`null` = 还没测量过（Kotlin `mutableStateOf<Rect?>(null)`）。 */
  read(): WenkuAnchorRect | null;
  /** 手动回填（对应 `Pair` 的 second，即 `onAnchor` 回调本身）。 */
  set(rect: WenkuAnchorRect): void;
  /** 挂到被测量元素上的 `ref`。 */
  readonly ref: (element: HTMLElement | null) => void;
}

function rectOf(element: Element): WenkuAnchorRect {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
}

/**
 * 唯一的测量实现（= `Modifier.wenkuAnchor` 的 `composed { onGloballyPositioned { … } }`）。
 *
 * `useWenkuAnchor` 与 `wenkuAnchor` 都走这里：Kotlin 侧的几何测量**只有一份**
 * （Modifier），`rememberWenkuAnchor` 只持有 state。此前这里有两份各自独立的观察器代码，
 * 第二份（`wenkuAnchor`）缺少 `ref(null)` 的清理，且两份对「位置变化」的覆盖也不一致。
 */
function measuredRef(onMeasure: (rect: WenkuAnchorRect) => void): {
  readonly ref: (element: HTMLElement | null) => void;
} {
  const cleanups: Array<() => void> = [];
  return {
    ref: (element) => {
      for (const cleanup of cleanups.splice(0)) cleanup();
      if (element === null) return;
      const measure = (): void => {
        onMeasure(rectOf(element));
      };
      // `onGloballyPositioned` 在挂载后的第一次布局就会回调 —— 这里同步测一次。
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        cleanups.push(() => {
          observer.disconnect();
        });
      }
      if (typeof window !== 'undefined') {
        // capture 阶段能收到内部滚动容器（详情抽屉、发现页网格）的 scroll。
        const onScroll = (): void => {
          measure();
        };
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onScroll);
        // 纯 transform 的入场动画：尺寸不变、位置变了 —— 只有动画结束后才测得准，
        // 而 `ResizeObserver` 与 `scroll` 都不会为它回调（`.lib-sheet` 的实测缺陷）。
        window.addEventListener('transitionend', onScroll, true);
        window.addEventListener('animationend', onScroll, true);
        cleanups.push(() => {
          window.removeEventListener('scroll', onScroll, true);
          window.removeEventListener('resize', onScroll);
          window.removeEventListener('transitionend', onScroll, true);
          window.removeEventListener('animationend', onScroll, true);
        });
      }
      // 字体替换会改变行高与基线，元素自身尺寸可能不变（换行位置变化由 ResizeObserver 覆盖，
      // 纯上移则由这次补测覆盖）。用结构化类型而不是 `FontFaceSet`，避免依赖具体 lib 版本。
      const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
      if (fonts?.ready !== undefined) {
        void fonts.ready.then(measure).catch(() => undefined);
      }
    },
  };
}

/**
 * L20-23 `rememberWenkuAnchor()`。
 *
 * 返回 `{ read, set, ref }`：`read()` 取锚点、`set()` 手动回填、`ref` 挂到触发控件上。
 * Kotlin 的 `Pair<Rect?, (Rect) -> Unit>` 只有前两项；`ref` 是 L26-28 那个 Modifier 的
 * 等价物（把两者合成一个 hook 是因为 React 没有 Modifier 链）。
 */
export function useWenkuAnchor(): WenkuAnchorHandle {
  /** 布局阶段的几何：**刻意**不放 state（见文件头「不进 React state」）。 */
  const anchor = useRef<WenkuAnchorRect | null>(null);
  const binding = useRef<ReturnType<typeof measuredRef> | null>(null);

  const set = useCallback((rect: WenkuAnchorRect): void => {
    anchor.current = rect;
  }, []);

  const read = useCallback((): WenkuAnchorRect | null => anchor.current, []);

  const ref = useCallback(
    (next: HTMLElement | null): void => {
      if (binding.current === null) {
        binding.current = measuredRef((rect) => {
          anchor.current = rect;
        });
      }
      // 卸载时不回填 null：Kotlin 的 `WenkuFlightSources` 同样保留最后一条几何（见文件头）。
      binding.current.ref(next);
    },
    [],
  );

  return { read, set, ref };
}

/**
 * L26-28 `Modifier.wenkuAnchor(onAnchor)`。
 *
 * 直接给「元素 → 回调」的函数形态：调用方在 `ref` 回调里 `onAnchor(rect)` 即可，
 * 与 Kotlin 的 Modifier 一样是「元素挂上去就测一次、之后布局变化再测」。
 *
 * ⚠️ 调用方必须记住返回值（`useMemo`/模块级）：每次渲染新建一份会让 React 先卸载
 * 再挂载同一个元素，观察器被拆了又装。Kotlin 的 `Modifier.composed` 是「每个使用点一个实例」，
 * 语义等价于「按使用点 memo 一次」。
 */
export function wenkuAnchor(onAnchor: (rect: WenkuAnchorRect) => void): {
  readonly ref: (element: HTMLElement | null) => void;
} {
  return measuredRef(onAnchor);
}
