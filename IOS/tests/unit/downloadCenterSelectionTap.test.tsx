/**
 * downloadCenterSelectionTap.test.tsx —— 下载中心多选态「点一次 = 切换一次」。
 *
 * 权威源：`NovelDownloadPanel.kt:297-366` 的 `DownloadTaskRow`
 *
 * ```kotlin
 * Row(Modifier.pullOutCombinedClickable(onClick = { if (selecting) onSelect() }, onLongClick = onSelect)) {
 *     …
 *     AnimatedContent(selecting) { inSelection ->
 *         if (inSelection) AppIconButton(Icons.Default.CheckCircle, tr("取消选择"), onClick = onSelect, …)
 *     }
 * }
 * ```
 *
 * Compose 的嵌套 `clickable` 会消费指针，所以点尾部勾选按钮**只**触发按钮自己的
 * `onSelect` 一次；iOS 把同一个按钮放在带 `onClick` 的行 `<div>` 里，DOM 事件会继续
 * 冒泡到行处理器 —— 同一次点击调用两次 `toggle()`（React 批处理下先加后删），
 * 表现为「勾选按钮点不动、只有点行内其它位置才有反应」。
 *
 * 这条用例钉住：按钮点击 → `onSelect` 恰好一次；行内其它位置点击 → 同样一次。
 *
 * 后半部分钉住整行的 `combinedClickable` 语义：
 *   · 长按（500ms）在**未选中**或已进入多选的行上都只 `onSelect` 一次（Kotlin
 *     `onLongClick = onSelect` 没有 `selecting` 前置条件）；
 *   · 短按只在多选态才切换（`onClick = { if (selecting) onSelect() }`）；
 *   · 越过 touchSlop 的位移（滚动）/ pointercancel / 卸载都会取消长按；
 *   · 长按之后浏览器补发的 click 被吞掉，不会「先选后取消」；
 *   · 内层按钮（暂停 / 删除 / 勾选）各自只触发自己的动作一次。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  DOWNLOAD_ROW_CLICK_SUPPRESS_MS,
  DOWNLOAD_ROW_LONG_PRESS_MS,
  DOWNLOAD_ROW_TOUCH_SLOP_PX,
  DownloadRow,
} from '@ui/components/library/DownloadCenter';
import { DownloadStatePending, pausedState, type DownloadState } from '@core/download/downloadState';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

let host: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  if (root !== null) {
    const current = root;
    await act(async () => {
      current.unmount();
    });
  }
  host?.remove();
  root = null;
  host = null;
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

/** jsdom 没有 PointerEvent 构造器的完整实现（也没有真实指针捕获），用 MouseEvent 冒充。 */
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x: number, y: number): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: 1, configurable: true });
  Object.defineProperty(event, 'pointerType', { value: 'touch', configurable: true });
  return event;
}

function rowOf(container: HTMLElement): HTMLElement {
  const row = container.querySelector<HTMLElement>('.download-center__row');
  if (row === null) throw new Error('找不到 .download-center__row');
  return row;
}

async function fire(element: Element, event: MouseEvent): Promise<void> {
  await act(async () => {
    element.dispatchEvent(event);
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderRow(options: {
  selecting: boolean;
  checked?: boolean;
  state?: DownloadState;
  onSelect: () => void;
  onPause?: () => void;
  onRemove?: () => void;
}): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const { onSelect, onPause = () => {}, onRemove = () => {} } = options;
  await act(async () => {
    root?.render(
      <DownloadRow
        title="测试书"
        detail=""
        state={options.state ?? DownloadStatePending}
        selecting={options.selecting}
        checked={options.checked ?? false}
        cover={<span />}
        onSelect={onSelect}
        onPause={onPause}
        onResume={() => {}}
        onRetry={() => {}}
        onRemove={onRemove}
      />,
    );
  });
  return host;
}

const renderSelectingRow = (onSelect: () => void) =>
  renderRow({ selecting: true, onSelect });

describe('DownloadCenter 多选行：一次点击只切换一次', () => {
  it('尾部勾选按钮不与整行 onClick 叠加', async () => {
    const onSelect = vi.fn();
    const container = await renderSelectingRow(onSelect);

    const button = container.querySelector<HTMLButtonElement>('.download-center__row button[aria-pressed]');
    expect(button).not.toBeNull();
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledTimes(1);

    // 行内其它位置仍按 Kotlin 的 `onClick = { if (selecting) onSelect() }` 切换。
    const title = container.querySelector<HTMLElement>('.download-center__book strong');
    expect(title).not.toBeNull();
    await act(async () => {
      title?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});

describe('DownloadRow：combinedClickable 的长按 / 短按（真实挂载行 + 真定时器语义）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('常态（未进入多选）长按 500ms → onSelect 一次；短按不切换', async () => {
    const onSelect = vi.fn();
    const container = await renderRow({ selecting: false, onSelect });
    const row = rowOf(container);

    // 短按：pointerdown → pointerup → click，Kotlin `if (selecting)` 为假 → 不调用。
    await fire(row, pointer('pointerdown', 40, 40));
    await fire(row, pointer('pointerup', 40, 40));
    await fire(row.querySelector('.download-center__book strong') as Element, new MouseEvent('click', { bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();

    // 长按：到点即派发，不需要抬手。
    await fire(row, pointer('pointerdown', 40, 40));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS - 10);
    expect(onSelect).not.toHaveBeenCalled();
    await advance(20);
    expect(onSelect).toHaveBeenCalledTimes(1);

    // 抬手后浏览器补发的 click 必须被吞掉，不能再 toggle 回去。
    await fire(row, pointer('pointerup', 40, 40));
    await fire(row, new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('长按后的 click 抑制有时间窗：窗口过后多选态的合法点击仍然生效', async () => {
    const onSelect = vi.fn();
    const container = await renderRow({ selecting: true, onSelect });
    const row = rowOf(container);

    await fire(row, pointer('pointerdown', 40, 40));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 10);
    expect(onSelect).toHaveBeenCalledTimes(1);
    // 不回补发的 click，直接越过抑制窗口。
    await advance(DOWNLOAD_ROW_CLICK_SUPPRESS_MS + 10);
    await fire(row, new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('已选中行（selecting）长按同样只切换一次，不被后续 click 反选', async () => {
    const onSelect = vi.fn();
    const container = await renderRow({ selecting: true, checked: true, onSelect });
    const row = rowOf(container);

    await fire(row, pointer('pointerdown', 60, 80));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 10);
    expect(onSelect).toHaveBeenCalledTimes(1);

    await fire(row, pointer('pointerup', 60, 80));
    await fire(row, new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('多选态短按行内空白区域 → 一次；位移超过 touchSlop 后短按不算点击', async () => {
    const onSelect = vi.fn();
    const container = await renderRow({ selecting: true, onSelect });
    const row = rowOf(container);

    await fire(row, pointer('pointerdown', 10, 10));
    await fire(row, pointer('pointerup', 10, 10));
    await fire(row, new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    // 滚动：向下越过 slop → 长按计时器作废，抬手也不切换。
    await fire(row, pointer('pointerdown', 10, 10));
    await fire(row, pointer('pointermove', 10, 10 + DOWNLOAD_ROW_TOUCH_SLOP_PX + 4));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 20);
    expect(onSelect).toHaveBeenCalledTimes(1);
    await fire(row, pointer('pointerup', 10, 40));
    await fire(row, new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('slop 以内的抖动不算滚动，长按照常触发', async () => {
    const onSelect = vi.fn();
    const container = await renderRow({ selecting: false, onSelect });
    const row = rowOf(container);

    await fire(row, pointer('pointerdown', 20, 20));
    await fire(row, pointer('pointermove', 20 + DOWNLOAD_ROW_TOUCH_SLOP_PX - 1, 20));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 10);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('pointercancel 取消长按；卸载也会清掉未到点的计时器', async () => {
    const onSelect = vi.fn();
    const container = await renderRow({ selecting: false, onSelect });
    const row = rowOf(container);

    await fire(row, pointer('pointerdown', 30, 30));
    await fire(row, pointer('pointercancel', 30, 30));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 50);
    expect(onSelect).not.toHaveBeenCalled();

    // 再按一次后立刻卸载：计时器必须随组件一起消失（不能对已卸载的行派发选择）。
    await fire(row, pointer('pointerdown', 30, 30));
    await act(async () => {
      root?.unmount();
    });
    root = null;
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 50);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('内层按钮保留自己的 click：删除只删一次，不触发行选择；从按钮按下也不武装行级长按', async () => {
    const onSelect = vi.fn();
    const onRemove = vi.fn();
    const container = await renderRow({
      selecting: false,
      state: pausedState(0, 0),
      onSelect,
      onRemove,
    });
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="删除记录"]');
    expect(remove).not.toBeNull();

    // 起点在按钮上 → 行级 long press 不接管（Kotlin 内层 clickable 消费指针）。
    await fire(remove as Element, pointer('pointerdown', 5, 5));
    await advance(DOWNLOAD_ROW_LONG_PRESS_MS + 20);
    expect(onSelect).not.toHaveBeenCalled();
    await fire(remove as Element, pointer('pointerup', 5, 5));
    await act(async () => {
      remove?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

