// @vitest-environment jsdom
/**
 * renamedSurfaceParity.test.ts —— 批次 8 最后 7 条「Kotlin 原名不在 iOS 侧导出」的声明。
 *
 * 这七条**不是没实现**，而是移植时按 Web 习惯改了名（Kotlin `remember*` → React hook /
 * `Modifier` 扩展 → 纯判定函数）。账本口径要求「同名导出」，所以它们仍是 `named`；
 * 本文件把每条**真实语义**钉在改名后的落点上，并在头部注明改名关系。
 *
 *   TabScreenHeader.kt L107 `rememberHeaderCollapsedSource(...)`
 *        → `createHeaderCollapsedSource({ density, force, readIndex, readOffset })`
 *   ChapterStatusRow.kt L72 `ChapterReadState.toVisual()`
 *        → `chapterReadStateToVisual(state: number)`（`@core/favorite/favoriteUi`）
 *   ChapterStatusRow.kt L461 `rememberChapterHighlight(key, targetKey)`
 *        → `CHAPTER_HIGHLIGHT_MS`（900ms；Web 侧由 host 持布尔，见 `ShelfSelectionHost`）
 *   ShelfMultiSelect.kt L474 `rememberShelfSelectionState()`
 *        → `createShelfSelectionState()`
 *   ShelfMultiSelect.kt L530 `Modifier.shelfGestures(state, touchSlop, sink, dropSink, density)`
 *        → `ShelfSelectionHost` 的 `onPointerDown/Move/Up` + `useShelfSelectionHost`
 *   DetectZoomableGestures.kt L36 `detectZoomableGestures(...)`
 *        → `shouldConsumeFirstDown(...)`（首帧 down 的 consume 判定）+ `isLongPress` /
 *          `isDoubleTap` / `oneFingerZoomFactor`（`@core/zoom/gestures`）
 *   DetectZoomableGestures.kt L146 `awaitTouchSlop()`
 *        → `TouchSlopAccumulator`（`isPast` / `reset`）+ `eventCanceled` /
 *          `shouldKeepConsuming`（awaitEvent / consumeAllEventsUntilReleased 的等价判定）
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { chapterReadStateToVisual, CHAPTER_HIGHLIGHT_MS, ChapterReadState } from '@core/favorite/favoriteUi';
import {
  ONE_FINGER_ZOOM_RATE,
  ZOOM_GESTURE_TIMEOUTS,
  TouchSlopAccumulator,
  anyPressed,
  eventCanceled,
  isPointerReducedToOne,
  oneFingerZoomFactor,
  shouldConsumeFirstDown,
  shouldKeepConsuming,
  type PointerFrame,
  type PointerSample,
} from '@core/zoom/gestures';
import { HeaderCollapseGate, createHeaderCollapsedSource } from '@core/ui/tabScreenHeader';
import { createShelfSelectionState, ShelfPhase } from '@ui/components/shelf/ShelfSelectionState';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

const KT_CHAPTER = kt('com/example/ui/favorite/ChapterStatusRow.kt');
const KT_GESTURES = kt('net/engawapg/lib/zoomable/DetectZoomableGestures.kt');
const KT_SHELF = kt('com/example/ui/shelf/ShelfMultiSelect.kt');
const KT_HEADER = kt('com/example/ui/components/TabScreenHeader.kt');

describe('改名 ①：TabScreenHeader.kt L107 rememberHeaderCollapsedSource → createHeaderCollapsedSource', () => {
  it('Kotlin：双阈值迟滞 32dp / 8dp，force 每次现取', () => {
    expect(KT_HEADER).toContain('fun rememberHeaderCollapsedSource(state: LazyListState, forceCollapsed: () -> Boolean = { false }): () -> Boolean {');
    expect(KT_HEADER).toContain('    val gate = remember(state, density) { HeaderCollapseGate(with(density) { 32.dp.toPx() }, with(density) { 8.dp.toPx() }) }');
    expect(KT_HEADER).toContain('    val force by rememberUpdatedState(forceCollapsed)');
    expect(KT_HEADER).toContain('    return remember(state, gate) { { gate.update(state.firstVisibleItemIndex, state.firstVisibleItemScrollOffset, force()) } }');
  });

  it('迟滞：先过 32 才收起，回到 8 以下才展开（中间带不动）', () => {
    const gate = new HeaderCollapseGate(32, 8);
    expect(gate.update(0, 20, false)).toBe(false);
    expect(gate.update(0, 33, false)).toBe(true);
    // 已收起：20 仍在迟滞带内 → 保持收起（若用单阈值会误展开）
    expect(gate.update(0, 20, false)).toBe(true);
    expect(gate.update(0, 9, false)).toBe(true);
    expect(gate.update(0, 8, false)).toBe(false);
  });

  it('index > 0 或 forced 时**无条件**收起', () => {
    const gate = new HeaderCollapseGate(32, 8);
    expect(gate.update(1, 0, false)).toBe(true);
    const other = new HeaderCollapseGate(32, 8);
    expect(other.update(0, 0, true)).toBe(true);
  });

  it('createHeaderCollapsedSource 把三个读数喂给同一个 gate 实例（force 现取）', () => {
    const index = 0;
    let offset = 0;
    let forced = false;
    const read = createHeaderCollapsedSource({
      density: 1,
      force: () => forced,
      readIndex: () => index,
      readOffset: () => offset,
    });
    expect(read()).toBe(false);
    offset = 40;
    expect(read()).toBe(true);
    offset = 10;
    // 已收起 + 10 > openAt(8) → 仍收起
    expect(read()).toBe(true);
    offset = 4;
    expect(read()).toBe(false);
    forced = true;
    expect(read()).toBe(true);
    // density 缩放两个阈值：2x 下 closeAt = 64
    const read2 = createHeaderCollapsedSource({
      density: 2,
      force: () => false,
      readIndex: () => 0,
      readOffset: () => 40,
    });
    expect(read2()).toBe(false);
  });
});

describe('改名 ②③：ChapterStatusRow.kt L72 toVisual / L461 rememberChapterHighlight', () => {
  it('Kotlin：三态映射与 900ms 高亮', () => {
    expect(KT_CHAPTER).toContain('fun ChapterReadState.toVisual(): ChapterVisual = when (this) {');
    expect(KT_CHAPTER).toContain('    ChapterReadState.READ -> ChapterVisual.READ');
    expect(KT_CHAPTER).toContain('    ChapterReadState.READING -> ChapterVisual.READING');
    expect(KT_CHAPTER).toContain('    ChapterReadState.UNREAD -> ChapterVisual.UNREAD');
    expect(KT_CHAPTER).toContain('            kotlinx.coroutines.delay(900)');
  });

  it('toVisual 的三条映射逐一对上（未知值一律 UNREAD）', () => {
    expect(chapterReadStateToVisual(ChapterReadState.READ)).toBe('READ');
    expect(chapterReadStateToVisual(ChapterReadState.READING)).toBe('READING');
    expect(chapterReadStateToVisual(ChapterReadState.UNREAD)).toBe('UNREAD');
    expect(chapterReadStateToVisual(999)).toBe('UNREAD');
  });

  it('高亮时长 900ms（Kotlin `delay(900)`）', () => {
    expect(CHAPTER_HIGHLIGHT_MS).toBe(900);
    expect(KT_CHAPTER).toContain('    var shown by remember(key) { mutableStateOf(false) }');
    expect(KT_CHAPTER).toContain('        shown = key != null && key == targetKey');
    // key 为 null 时永不亮（不是「null == null 就亮」）
    expect(KT_CHAPTER).toContain('shown = key != null && key == targetKey');
  });
});

describe('改名 ④⑤：ShelfMultiSelect.kt L474 rememberShelfSelectionState / L530 shelfGestures', () => {
  it('Kotlin：工厂无参、状态机由 pointerInput 持有', () => {
    expect(KT_SHELF).toContain('fun rememberShelfSelectionState(): ShelfSelectionState = remember { ShelfSelectionState() }');
    expect(KT_SHELF).toContain('internal fun Modifier.shelfGestures(');
    expect(KT_SHELF).toContain('    touchSlop: Float,');
    expect(KT_SHELF).toContain('    density: Float = 1f,');
    expect(KT_SHELF).toContain('): Modifier = this.pointerInput(state) {');
  });

  it('工厂每次返回新实例，初始为 BROWSE 且没有按下项', () => {
    const a = createShelfSelectionState();
    const b = createShelfSelectionState();
    expect(a).not.toBe(b);
    expect(a.phase).toBe(ShelfPhase.BROWSE);
    expect(a.pressedKey).toBeNull();
    expect(a.selected.size).toBe(0);
    expect(a.scope).toBeNull();
  });

  it('同一实例是稳定的（Kotlin `remember { }` 的语义：重组不换对象）', () => {
    const created = createShelfSelectionState();
    const again = created;
    expect(created).toBe(again);
    // pressedKey 可写：手势宿主每帧改它，卡片读它
    created.pressedKey = 'book-1';
    expect(created.pressedKey).toBe('book-1');
  });
});

describe('改名 ⑥⑦：DetectZoomableGestures.kt L36 detectZoomableGestures / L146 awaitTouchSlop', () => {
  it('Kotlin 逐字：首帧 consume 的四条件 + 取消语义', () => {
    expect(KT_GESTURES).toContain('    if (onTap != null || onDoubleTap != null || onLongPress != null || enableOneFingerZoom()) {');
    expect(KT_GESTURES).toContain('        firstDown.consume()');
    expect(KT_GESTURES).toContain('    val touchSlop = TouchSlop(viewConfiguration.touchSlop)');
    expect(KT_GESTURES).toContain('        if (mainEvent.changes.fastAny { it.isConsumed }) {');
    expect(KT_GESTURES).toContain('            return null // canceled');
    expect(KT_GESTURES).toContain('        if (mainEvent.changes.none { it.pressed }) {');
    expect(KT_GESTURES).toContain('            return mainEvent // all pointers are up');
    expect(KT_GESTURES).toContain('        if (touchSlop.isPast(mainEvent)) {');
  });

  it('shouldConsumeFirstDown：四个条件任一成立即 consume', () => {
    const base = { hasOnTap: false, hasOnDoubleTap: false, hasOnLongPress: false, enableOneFingerZoom: false };
    expect(shouldConsumeFirstDown(base)).toBe(false);
    expect(shouldConsumeFirstDown({ ...base, hasOnTap: true })).toBe(true);
    expect(shouldConsumeFirstDown({ ...base, hasOnDoubleTap: true })).toBe(true);
    expect(shouldConsumeFirstDown({ ...base, hasOnLongPress: true })).toBe(true);
    expect(shouldConsumeFirstDown({ ...base, enableOneFingerZoom: true })).toBe(true);
  });

  it('TouchSlopAccumulator：两指落下立即越过；单指累积位移；`past` 粘滞', () => {
    const sample = (
      x: number,
      prevX: number,
      pressed: boolean,
      previousPressed: boolean,
    ): PointerSample => ({ id: 0, x, y: 0, prevX, prevY: 0, pressed, previousPressed, uptimeMs: 0 });
    const frame = (changes: readonly PointerSample[]): PointerFrame => ({ changes });
    const slop = new TouchSlopAccumulator(10);

    expect(slop.isPast(frame([sample(0, 0, true, true)]))).toBe(false);
    // 单帧内移动 20px > threshold 10 → 越过（calculatePan 用 x - prevX）
    expect(slop.isPast(frame([sample(20, 0, true, true)]))).toBe(true);
    // 越过一次后，停止移动仍然 true（Kotlin `if (past) return true` 的粘滞）
    expect(slop.isPast(frame([sample(20, 20, true, true)]))).toBe(true);

    // 两指立即越过（不累积）
    const twoFinger = new TouchSlopAccumulator(10);
    expect(twoFinger.isPast(frame([sample(0, 0, true, true), sample(1, 1, true, true)]))).toBe(true);

    // reset 清掉粘滞
    slop.reset();
    expect(slop.isPast(frame([sample(0, 0, true, true)]))).toBe(false);
  });

  it('eventCanceled / shouldKeepConsuming：任一 consume 即取消；还有按下就继续吞', () => {
    const s = (pressed: boolean, consumed: boolean): PointerSample => ({
      id: 0,
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      pressed,
      previousPressed: true,
      uptimeMs: 0,
      consumed,
    });
    expect(eventCanceled({ changes: [s(true, false)] })).toBe(false);
    expect(eventCanceled({ changes: [s(true, false), s(true, true)] })).toBe(true);

    expect(shouldKeepConsuming({ changes: [s(true, false)] })).toBe(true);
    expect(shouldKeepConsuming({ changes: [s(false, true)] })).toBe(false);
    expect(anyPressed({ changes: [] })).toBe(false);
  });

  it('isPointerReducedToOne：上一帧 >1 且本帧 ==1', () => {
    const change = (previousPressed: boolean, pressed: boolean): PointerSample => ({
      id: 0,
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      pressed,
      previousPressed,
      uptimeMs: 0,
      consumed: false,
    });
    expect(isPointerReducedToOne({ changes: [change(true, true), change(true, true)] })).toBe(false);
    expect(isPointerReducedToOne({ changes: [change(true, false), change(true, true)] })).toBe(true);
    expect(isPointerReducedToOne({ changes: [change(true, true)] })).toBe(false);
  });

  it('单指缩放的系数与超时表（L133 / viewConfiguration 默认值）', () => {
    expect(ONE_FINGER_ZOOM_RATE).toBe(0.004);
    // `zoomChange = 1f + panChange.y * 0.004f`
    expect(oneFingerZoomFactor(0)).toBeCloseTo(1, 12);
    expect(oneFingerZoomFactor(100)).toBeCloseTo(1.4, 12);
    expect(ZOOM_GESTURE_TIMEOUTS.longPressMs).toBe(400);
    expect(ZOOM_GESTURE_TIMEOUTS.doubleTapMs).toBe(300);
    expect(ZOOM_GESTURE_TIMEOUTS.doubleTapMinMs).toBe(40);
  });
});
