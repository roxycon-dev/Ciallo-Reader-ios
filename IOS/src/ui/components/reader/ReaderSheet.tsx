/**
 * `ui/wenku/WenkuMenuHost.kt` L1034-1092 `WenkuSheetDialog` 的可复用 Web 壳 ——
 * 供**自带标题行**的面板使用（`ReaderListeningPanel` / `ReaderSelectionSheet` /
 * `ReaderDictionarySheet`）。
 *
 * 与 `WenkuActionSheet.tsx` 的分工：
 *   · `WenkuActionSheet` = `WenkuSheetDialog` + 固定「标题 + 关闭」头 + 行列表（`更多操作`）；
 *   · 本文件 = 只有 Dialog / 遮罩 / 抓手 / 拖拽关闭，**不画标题**（Kotlin 侧
 *     `ReaderListeningPanel` 等在自己的 Column 里画头，含 42dp 图标方块与副标题）。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L1034-1092 `WenkuSheetDialog(onDismissRequest, grabber, dismissGesturesEnabled,
 *              fitKeyboard, requestDismiss, wideMaxWidth, content)` → `ReaderSheet`
 *   L114-152   `WenkuSheetBarrier = WenkuTokens.Scrim`（black @ .16）        → `.wenku-sheet__scrim`
 *   L901-973   拖拽关闭：累计 dy ≥ 预览高度 × .24 或 velocity.y > 550       → `endDrag`
 *   L979-1025  `WenkuSheetSurface`：28dp 圆角 + 12dp 顶距 + 32×3 抓手       → `.wenku-sheet` / `.wenku-sheet__grabber`
 *   `window.setDimAmount(0f)`                                                → 窗口不叠灰（遮罩由本层负责）
 *   `fitInsetTypes = navigationBars | (fitKeyboard ? ime : 0)`                → `paddingBottom` + `fitKeyboard`
 *
 * 为什么必须 portal 到 `document.body`（2026-11-25 修，E223）
 * ─────────────────────────────────────────────────────────
 * Kotlin 的 `androidx.compose.ui.window.Dialog`（L1045-1052）是**独立的顶层窗口**：
 * 它不属于调用点的 Compose 子树，因此任何祖先的 z-index / transform / clip 都管不到它，
 * 面板永远盖在顶栏、底栏、遮罩之上。
 *
 * 此前本文件直接 `return` 一层 `div`，于是面板落在**调用点的 DOM 位置**里。
 * 阅读器的三个面板（`ReaderListeningPanel` / `ReaderDictionarySheet` /
 * `ReaderSelectionSheet`）都挂在 `.rd-stage` 内部，而祖先 `.rd-content-layer` 带
 * `z-index: 1` **且** `animation: rd-content-in`（`transform` 关键帧、`fill-mode: both`）
 * —— 二者任一都会建立层叠上下文。结果面板的 `z-index: 70` 只在**该上下文内部**排序，
 * 对外等效于 `.rd-content-layer` 的 `1`，于是 `.rd-top-bar` / `.rd-bottom-bar`
 * 的 `z-index: 30` 压在遮罩与面板之上。
 *
 * 实测症状（`ios-reader-listening.png`，1179×1980）：屏幕最上方 **168px（8.5%）**
 * 是未被遮罩压暗的纸面，`diff-reader-listening.md` 的「面板遮罩下的纸面」取样带
 * 因此 Δ40（Android `#d6d6d6` / iOS `#fefefe`）。同一个病灶也让 10-dictionary /
 * 11-selection 的同一取样点从 0 变成 0 —— 那两屏是**面板打开后 chrome 已关**，
 * 顶栏不在，才侥幸没暴露。
 *
 * 修法照搬 Kotlin 的窗口语义：`createPortal(..., document.body)`。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';

import { tr } from '@core/i18n';
import {
  WENKU_SHEET_DISMISS_FRACTION,
  WENKU_SHEET_DISMISS_VELOCITY,
  WENKU_SHEET_EXIT_MS,
} from '@ui/components/wenku/WenkuActionSheet';
import { useWenkuReducedMotion } from '@ui/components/wenku/WenkuGlass';

export interface ReaderSheetProps {
  readonly onDismissRequest: () => void;
  /** Kotlin `grabber: Boolean = true`。 */
  readonly grabber?: boolean;
  /** Kotlin `dismissGesturesEnabled: Boolean = true`。 */
  readonly dismissGesturesEnabled?: boolean;
  /** Kotlin `fitKeyboard: Boolean = false`。 */
  readonly fitKeyboard?: boolean;
  /** Kotlin `requestDismiss: Boolean = false`。 */
  readonly requestDismiss?: boolean;
  /** Kotlin `wideMaxWidth: Dp = 560.dp`（落到 CSS 变量 `--adaptive-sheet-max-width`）。 */
  readonly wideMaxWidth?: number;
  readonly children: ReactNode;
  readonly className?: string;
  readonly testId?: string;
}

interface DragState {
  startY: number;
  startTime: number;
  lastY: number;
  lastTime: number;
  offset: number;
}

/**
 * 玻璃底部面板（无标题）。入场 `translateY(100%) → 0`，退场播完 `EXIT_MS` 再卸载。
 *
 * `requestDismiss` 与 `dismissGesturesEnabled` 的交互与 Kotlin 一致：
 * 前者是**调用方主动收面板**（不受手势开关约束），后者只控制遮罩/拖拽/Esc。
 */
export function ReaderSheet(props: ReaderSheetProps): ReactNode {
  const reduceMotion = useWenkuReducedMotion();
  const dismissEnabled = props.dismissGesturesEnabled !== false;
  const { onDismissRequest } = props;
  const [open, setOpen] = useState(false);
  const [dragPx, setDragPx] = useState(0);
  const dragRef = useRef<DragState | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = useCallback((): void => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const requestClose = useCallback((): void => {
    if (!dismissEnabled) return;
    clearCloseTimer();
    setOpen(false);
    if (reduceMotion) {
      onDismissRequest();
      return;
    }
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      onDismissRequest();
    }, WENKU_SHEET_EXIT_MS);
  }, [dismissEnabled, onDismissRequest, reduceMotion, clearCloseTimer]);

  const requestDismiss = props.requestDismiss === true;
  useEffect(() => {
    if (!requestDismiss) return undefined;
    const id = requestAnimationFrame(() => requestClose());
    return () => cancelAnimationFrame(id);
  }, [requestDismiss, requestClose]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      requestClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [requestClose]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dismissEnabled) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      startY: event.clientY,
      startTime: event.timeStamp,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      offset: 0,
    };
    event.stopPropagation();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = dragRef.current;
    if (state === null) return;
    state.offset = Math.max(0, event.clientY - state.startY);
    state.lastY = event.clientY;
    state.lastTime = event.timeStamp;
    setDragPx(state.offset);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = dragRef.current;
    dragRef.current = null;
    if (state === null) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const height = panelRef.current?.getBoundingClientRect().height ?? 0;
    const elapsed = Math.max(1, state.lastTime - state.startTime);
    const velocity = ((state.lastY - state.startY) / elapsed) * 1000;
    if (velocity > WENKU_SHEET_DISMISS_VELOCITY || state.offset > height * WENKU_SHEET_DISMISS_FRACTION) {
      requestClose();
      return;
    }
    setDragPx(0);
  };

  const layerStyle = { ['--wenku-sheet-drag' as string]: `${String(dragPx)}px` } as CSSProperties;
  const panelStyle: CSSProperties = {};
  if (props.wideMaxWidth !== undefined) {
    (panelStyle as Record<string, string>)['--adaptive-sheet-max-width'] = `${String(props.wideMaxWidth)}px`;
  }
  /**
   * `WenkuMenuHost.kt:1052-1090 WenkuSheetDialog(fitKeyboard = true)` 的真实语义：
   * 那个参数**只**决定窗口的 `fitInsetsTypes` 里要不要并入 `Type.ime()`，
   * 也就是「额外的底部内边距 = 实际 IME 高度」。`fitKeyboard = false` 时
   * 只算 `navigationBars()`，**没有**任何固定补偿。
   *
   * 此处此前写死 `calc(240px + …)`：面板凭空高出 240px，于是
   *   `09-listening` / `10-dictionary` / `11-selection` 三屏的面板顶边
   *   分别落在 14% / 19% / 14% 屏高，而 Android 是 45% / 61% / 51%
   *   —— 面板看起来「从顶上压下来」，正文只剩一条缝。
   *
   * Web 侧没有 IME inset 的等价变量：虚拟键盘弹出时 `visualViewport.height` 收缩，
   * 面板靠 `justify-content: flex-end` 自然贴住收缩后的视口底部，不需要预留高度。
   * 因此这里**不再加任何补偿**，只保留 CSS 里 `--space-2 + --safe-bottom`
   * （= Kotlin 的 `additionalBottomInsetPx = navigationBars().bottom`）。
   */
  void props.fitKeyboard;

  /**
   * Kotlin `Dialog` 是顶层窗口（见文件头「为什么必须 portal」）——
   * 这里用 `createPortal` 把它挂到 `document.body`，脱离 `.rd-content-layer` 的
   * 层叠上下文，`z-index: 70` 才对整页生效。
   *
   * SSR / 无 DOM 环境（`document` 不存在时）退回原地渲染：函数组件在 render 阶段
   * 读 `document` 是安全的（Vitest 的 jsdom 环境里有），但没有 DOM 的纯逻辑测试
   * 不应因为这条 portal 崩掉。
   */
  const layer = (
    <div
      className="wenku-root wenku-sheet-layer"
      data-wenku-open={open ? 'true' : 'false'}
      style={layerStyle}
      data-testid={props.testId ?? 'reader-sheet'}
    >
      <button
        type="button"
        className="wenku-sheet__scrim"
        aria-label={tr('关闭面板')}
        tabIndex={-1}
        disabled={!dismissEnabled}
        data-testid="reader-sheet-scrim"
        onClick={() => requestClose()}
      />
      <div
        ref={panelRef}
        className={props.className === undefined ? 'wenku-sheet' : `wenku-sheet ${props.className}`}
        role="dialog"
        aria-modal="true"
        style={panelStyle}
      >
        {props.grabber === false ? null : (
          <div
            className="wenku-sheet__grabber"
            data-testid="reader-sheet-grabber"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
        )}
        <div className="wenku-sheet__body">{props.children}</div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return layer;
  return createPortal(layer, document.body);
}
