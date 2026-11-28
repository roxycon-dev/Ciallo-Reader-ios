/**
 * `ui/reader/ReaderSelection.kt` L61-94 `Modifier.readerTextLongPress(...)` 的 **DOM 挂载层**。
 *
 * 为什么必须单独一层：`readerSelection.ts` 只移植了判定**内核**
 * （`resolveLongPress` / `wordSelection`），但 `ReaderPage.tsx` 的正文块
 * （`PageBlock` / `ScrollTextBlock`）此前**完全没挂手势** —— 结果是：
 *   · iOS 阅读器长按只触发浏览器原生的蓝色选区；
 *   · `textSelection` 永远为 `null`，`ReaderSelectionSheet` 永不出现；
 *   · 于是「第 10 屏 词典」「第 11 屏 选段」在 iOS 侧不可达（Android 可达）。
 *
 * 本文件把三件事补齐：
 *   1. **长按判定**：复用 `resolveLongPress`（500ms / 8px slop，与
 *      `viewConfiguration.longPressTimeoutMillis` / `touchSlop` 同值）；
 *   2. **`TextLayoutResult` 的 DOM 替身**：Kotlin 用 `getLineForVerticalPosition` /
 *      `getLineLeft` / `getLineRight` / `getOffsetForPosition` / `getWordBoundary`，
 *      Web 侧用 `Range.getClientRects()` + `caretPositionFromPoint` 求出等价量；
 *   3. **触发后吞掉后续 pointer 事件**（Kotlin `event.changes.forEach { it.consume() }`），
 *      否则这一次长按会继续被翻页层当成点击/滑动。
 *
 * 与 Kotlin 的差异（如实登记，写入 `docs/PARITY_EXCEPTIONS.md` E222）：
 *   · `TextLayoutResult` 的「行」由 `Range.getClientRects()` 的 rect 序给出，
 *     与 Compose 的 line box 在**同一 y 命中多 rect** 时的取舍可能差一行
 *     （Kotlin 用 `getLineForVerticalPosition` 的二分，DOM 用先命中者）；
 *   · `getWordBoundary` 在 Compose 里按 ICU 分词，这里按
 *     「字母数字 + CJK 连续段」切分（与 `Intl.Segmenter` 的 word 粒度对齐，
 *     见 `@platform/web/webTextLayout`）；
 *   · 原生 `user-select` 必须在长按期间关闭，否则浏览器蓝选区会与本面板重叠。
 */
import { useCallback, useEffect, useRef } from 'react';

import {
  LONG_PRESS_TIMEOUT_MS,
  LONG_PRESS_TOUCH_SLOP_DP,
  resolveLongPress,
  type ReaderTextSelection,
  type SelectionTextLayout,
} from './readerSelection';

/** 块内文本在**章节原文**里的起点（Kotlin `offset` 实参）。 */
export interface ReaderTextBlock {
  readonly text: string;
  /** Kotlin `readerTextLongPress(text, offset, …)` 的 `offset`。 */
  readonly offset: number;
}

/** `SelectionTextLayout` 的 DOM 实现所需的宿主元素。 */
function caretFromPoint(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  // Safari / WebKit 只有 `caretRangeFromPoint`（WKWebView 目标引擎），
  // Firefox 只有 `caretPositionFromPoint`，两个都试。
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y);
    if (range !== null) return { node: range.startContainer, offset: range.startOffset };
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos !== null) return { node: pos.offsetNode, offset: pos.offset };
  }
  return null;
}

/** 把 `(node, offset)` 换算成「相对 `host` 起点」的字符偏移。 */
function textOffsetIn(host: HTMLElement, node: Node, offset: number): number | null {
  if (!host.contains(node)) return null;
  const range = document.createRange();
  range.setStart(host, 0);
  try {
    range.setEnd(node, offset);
  } catch {
    return null;
  }
  return range.toString().length;
}

/** `host` 的全部行 rect（按 top 升序，同 top 合并成一行）。 */
function lineRects(host: HTMLElement): DOMRect[] {
  const range = document.createRange();
  range.selectNodeContents(host);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  if (rects.length === 0) return [];
  rects.sort((a, b) => (Math.abs(a.top - b.top) > 1 ? a.top - b.top : a.left - b.left));
  const lines: DOMRect[] = [];
  for (const rect of rects) {
    const last = lines[lines.length - 1];
    // 同一个 line box 的多个 rect（不同 inline span）在 1px 以内视为同一行
    if (last !== undefined && Math.abs(last.top - rect.top) <= 1) {
      const left = Math.min(last.left, rect.left);
      const right = Math.max(last.right, rect.right);
      lines[lines.length - 1] = new DOMRect(left, last.top, right - left, Math.max(last.height, rect.height));
      continue;
    }
    lines.push(rect);
  }
  return lines;
}

/** `getWordBoundary(offset)` 的 DOM 替身：字母数字与 CJK 连续段。 */
const WORD_CHAR = /[\p{L}\p{N}_]/u;

export function wordBoundaryOf(text: string, offset: number): { start: number; end: number } {
  const index = Math.min(Math.max(offset, 0), Math.max(text.length - 1, 0));
  if (!WORD_CHAR.test(text[index] ?? '')) return { start: index, end: index + 1 };
  let start = index;
  while (start > 0 && WORD_CHAR.test(text[start - 1] ?? '')) start -= 1;
  let end = index + 1;
  while (end < text.length && WORD_CHAR.test(text[end] ?? '')) end += 1;
  return { start, end };
}

/**
 * 用宿主元素构造 `SelectionTextLayout`。
 *
 * `host` 必须**只包含这一块正文**（Kotlin 里一个 `BasicText` 就是一块），
 * 因为字符偏移是「相对该块」算的，`sourceOffset` 由 `props.offset` 补上。
 */
export function domSelectionLayout(host: HTMLElement, text: string): SelectionTextLayout {
  let cachedLines: DOMRect[] | null = null;
  let cachedWidth = -1;
  const lines = (): DOMRect[] => {
    const width = host.getBoundingClientRect().width;
    if (cachedLines === null || cachedWidth !== width) {
      cachedLines = lineRects(host);
      cachedWidth = width;
    }
    return cachedLines;
  };

  return {
    lineForVerticalPosition(y: number): number {
      const rects = lines();
      if (rects.length === 0) return 0;
      for (let i = 0; i < rects.length; i += 1) {
        const rect = rects[i] as DOMRect;
        if (y >= rect.top && y <= rect.bottom) return i;
      }
      // 落在行间空白：取最近的一行（Kotlin 的 getLineForVerticalPosition 同样不返回 -1）
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let i = 0; i < rects.length; i += 1) {
        const rect = rects[i] as DOMRect;
        const distance = Math.min(Math.abs(y - rect.top), Math.abs(y - rect.bottom));
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      return best;
    },
    lineLeft(line: number): number {
      return lines()[line]?.left ?? host.getBoundingClientRect().left;
    },
    lineRight(line: number): number {
      return lines()[line]?.right ?? host.getBoundingClientRect().right;
    },
    offsetForPosition(position): number {
      const caret = caretFromPoint(position.x, position.y);
      if (caret === null) return 0;
      const offset = textOffsetIn(host, caret.node, caret.offset);
      return offset ?? 0;
    },
    wordBoundary(offset: number) {
      return wordBoundaryOf(text, offset);
    },
  };
}

export interface ReaderTextLongPressOptions {
  /** Kotlin `text` 实参（这一块的纯文本）。 */
  readonly text: string;
  /** Kotlin `offset` 实参（块在章节原文中的起点）。 */
  readonly offset: number;
  /** Kotlin `onSelect`；`null` 时**不挂手势**（`if (onSelect == null) return this`）。 */
  readonly onSelect: ((selection: ReaderTextSelection) => void) | null;
}

export interface ReaderTextLongPressHandlers {
  readonly onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void;
  readonly onContextMenu: (event: React.MouseEvent<HTMLElement>) => void;
}

/**
 * L61-94 的 React 版本。返回值直接展开到正文块元素上。
 *
 * 未挂载（`onSelect === null`）时返回**空对象**，与 Kotlin「原样返回 `this`」一致。
 */
export function useReaderTextLongPress(options: ReaderTextLongPressOptions): ReaderTextLongPressHandlers {
  const { text, offset, onSelect } = options;
  const down = useRef<{ x: number; y: number; at: number; id: number } | null>(null);
  const timer = useRef(0);
  const fired = useRef(false);
  const host = useRef<HTMLElement | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== 0) {
      window.clearTimeout(timer.current);
      timer.current = 0;
    }
  }, []);

  useEffect(() => clear, [clear]);

  const empty: ReaderTextLongPressHandlers = {
    onPointerDown: () => undefined,
    onPointerMove: () => undefined,
    onPointerUp: () => undefined,
    onPointerCancel: () => undefined,
    onContextMenu: () => undefined,
  };

  if (onSelect === null) return empty;

  const trigger = (target: HTMLElement, x: number, y: number): void => {
    const layout = domSelectionLayout(target, text);
    const outcome = resolveLongPress({
      elapsedMs: LONG_PRESS_TIMEOUT_MS,
      movedPx: 0,
      timeoutMs: LONG_PRESS_TIMEOUT_MS,
      touchSlopPx: LONG_PRESS_TOUCH_SLOP_DP,
      text,
      offset,
      layout,
      position: { x, y },
      onSelect,
    });
    if (!outcome.triggered || outcome.selection === null) return;
    fired.current = true;
    // 关掉浏览器原生选区：否则蓝底选区会与本面板同时存在（Android 无此现象）
    window.getSelection()?.removeAllRanges();
    onSelect(outcome.selection);
  };

  return {
    onPointerDown: (event) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      host.current = event.currentTarget;
      down.current = { x: event.clientX, y: event.clientY, at: Date.now(), id: event.pointerId };
      fired.current = false;
      clear();
      const target = event.currentTarget;
      const { clientX, clientY } = event;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        trigger(target, clientX, clientY);
      }, LONG_PRESS_TIMEOUT_MS);
    },
    onPointerMove: (event) => {
      const start = down.current;
      if (start === null || start.id !== event.pointerId) return;
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
      // L74-81：超出 touchSlop 就 break（放弃长按），与 Kotlin 的循环退出条件一致
      if (moved > LONG_PRESS_TOUCH_SLOP_DP) {
        clear();
        down.current = null;
      }
    },
    onPointerUp: (event) => {
      const start = down.current;
      if (start === null || start.id !== event.pointerId) return;
      clear();
      down.current = null;
      // 触发过选段：吞掉这一次抬起，避免被翻页层当成点击
      if (fired.current) {
        event.stopPropagation();
        fired.current = false;
      }
    },
    onPointerCancel: () => {
      clear();
      down.current = null;
      fired.current = false;
    },
    onContextMenu: (event) => {
      // 移动端长按会触发 contextmenu（WebKit 的 callout）；面板已接管，必须阻止
      if (fired.current) event.preventDefault();
    },
  };
}
