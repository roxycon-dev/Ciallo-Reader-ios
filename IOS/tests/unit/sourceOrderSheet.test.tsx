/**
 * sourceOrderSheet.test.tsx —— 「书源排序」面板的界面回归。
 *
 * 权威源：`ui/source/SourceOrderSheet.kt` L51-175（纯数据半场见
 * `tests/parity/sourceOrderingParity.test.ts` 与 `@core/ui/sourceOrderSheet`）。
 *
 * 覆盖：
 *   (a) 入口行显示当前模式文案，点开面板；
 *   (b) 三条模式选项 + 随模式展开：DEFAULT 无附加行 / SPEED 一行说明 /
 *       CUSTOM 一条「调整顺序」；
 *   (c) 草稿列表按当前顺序铺开、只列还存在的源，首行上移与末行下移禁用；
 *   (d) 点击箭头移动草稿（不提交），「取消」回到选项页且不回调 onSave；
 *   (e) 「保存顺序」交出过滤后的可见 id 序列，模式切换走 onMode。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：
 * `react-dom/client` + `act`。
 */

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSourceOrdering } from '@core/source/sourceOrdering';
import {
  SourceOrderEntry,
  SourceOrderSheet,
} from '@ui/components/source/SourceOrderSheet';
import { NULL_SOURCE_IO, SourceManagementPage } from '@ui/pages/SourceManagementPage';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousFlags = flags.IS_REACT_ACT_ENVIRONMENT;
const mounted: { host: HTMLDivElement; root: Root }[] = [];

afterEach(async () => {
  if (previousFlags === undefined) delete flags.IS_REACT_ACT_ENVIRONMENT;
  else flags.IS_REACT_ACT_ENVIRONMENT = previousFlags;
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
});

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(node);
  });
  // `WenkuActionSheet` 的入场用 rAF；等一拍让内容可见。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return host;
}

function byTestId<T extends Element>(host: HTMLElement, testId: string): T | null {
  return host.querySelector<T>(`[data-testid="${testId}"]`);
}

async function click(element: Element | null | undefined): Promise<void> {
  expect(element, '目标元素应当存在').not.toBeNull();
  await act(async () => {
    (element as HTMLElement).click();
  });
}

const SOURCES = [
  { id: 'a', name: '源甲' },
  { id: 'b', name: '源乙' },
  { id: 'c', name: '源丙' },
];

function sheet(over: {
  ordering?: ReturnType<typeof createSourceOrdering>;
  onDismiss?: () => void;
  onMode?: (mode: 'DEFAULT' | 'CUSTOM' | 'SPEED') => void;
  onSave?: (ids: readonly string[]) => void;
}) {
  return (
    <SourceOrderSheet
      ordering={over.ordering ?? createSourceOrdering({ mode: 'DEFAULT' })}
      sources={SOURCES}
      onDismiss={over.onDismiss ?? vi.fn()}
      onMode={over.onMode ?? vi.fn()}
      onSave={over.onSave ?? vi.fn()}
    />
  );
}

describe('SourceOrderEntry（SourceOrderSheet.kt L64-86）', () => {
  it('显示「书源排序」与当前模式文案，点击回调一次', async () => {
    const onClick = vi.fn();
    const host = await mount(<SourceOrderEntry mode="SPEED" onClick={onClick} />);
    const entry = byTestId<HTMLButtonElement>(host, 'source-order-entry');
    expect(entry?.textContent).toContain('书源排序');
    expect(entry?.textContent).toContain('按加载速度');
    await click(entry);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('SourceOrderSheet：模式页（L115-136）', () => {
  it('DEFAULT 不展开附加行；SPEED 给说明；CUSTOM 给「调整顺序」', async () => {
    const host = await mount(sheet({}));
    // 三条选项都在，当前模式 aria-pressed。
    expect(byTestId(host, 'source-order-mode-DEFAULT')?.getAttribute('aria-pressed')).toBe('true');
    expect(byTestId(host, 'source-order-mode-CUSTOM')?.getAttribute('aria-pressed')).toBe('false');
    // DEFAULT：没有说明、没有「调整顺序」。
    expect(host.querySelector('.source-order-page__tip')).toBeNull();
    expect(byTestId(host, 'source-order-reorder')).toBeNull();

    const d = await mount(
      sheet({ ordering: createSourceOrdering({ mode: 'SPEED' }) }),
    );
    expect(d.querySelector('.source-order-page__tip')?.textContent).toBe(
      '按实际搜索的成功响应耗时排序，未测量的书源排在后面。',
    );

    const c = await mount(
      sheet({ ordering: createSourceOrdering({ mode: 'CUSTOM' }) }),
    );
    expect(byTestId(c, 'source-order-reorder')?.textContent).toContain('调整顺序');
  });

  it('只有一个源时「调整顺序」不可点（`enabled = sources.size > 1`）', async () => {
    const host = await mount(
      <SourceOrderSheet
        ordering={createSourceOrdering({ mode: 'CUSTOM' })}
        sources={[SOURCES[0]!]}
        onDismiss={vi.fn()}
        onMode={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    // 单源时 `sourceOrderExtra` 返回 'none' → 连按钮都不渲染。
    expect(byTestId(host, 'source-order-reorder')).toBeNull();
  });

  it('点模式行立即走 onMode', async () => {
    const onMode = vi.fn();
    const host = await mount(sheet({ onMode }));
    await click(byTestId(host, 'source-order-mode-SPEED'));
    expect(onMode).toHaveBeenCalledWith('SPEED');
  });
});

describe('SourceOrderSheet：箭头列表页（L137-171）', () => {
  async function openEdit(over: Parameters<typeof sheet>[0] = {}) {
    const host = await mount(
      sheet({ ordering: createSourceOrdering({ mode: 'CUSTOM' }), ...over }),
    );
    await click(byTestId(host, 'source-order-reorder'));
    return host;
  }

  it('草稿按当前顺序铺开，首行上移 / 末行下移禁用', async () => {
    const host = await openEdit();
    const rows = [...host.querySelectorAll('[data-testid="source-order-row"]')];
    expect(rows.map((row) => row.querySelector('.source-order-row__name')?.textContent)).toEqual([
      '源甲',
      '源乙',
      '源丙',
    ]);
    const moves = (row: Element) => [...row.querySelectorAll<HTMLButtonElement>('button')];
    expect(moves(rows[0]!)[0]?.disabled).toBe(true);
    expect(moves(rows[0]!)[1]?.disabled).toBe(false);
    expect(moves(rows[2]!)[1]?.disabled).toBe(true);
    // 向上 / 向下各有带源名的无障碍标签。
    expect(moves(rows[1]!)[0]?.getAttribute('aria-label')).toBe('向上移动 源乙');
    expect(moves(rows[1]!)[1]?.getAttribute('aria-label')).toBe('向下移动 源乙');
  });

  it('点击箭头只改草稿，保存才交出过滤后的可见序列', async () => {
    const onSave = vi.fn();
    const host = await openEdit({ onSave });
    const rows = [...host.querySelectorAll('[data-testid="source-order-row"]')];
    // 第二行上移 → 乙, 甲, 丙
    await click(rows[1]!.querySelectorAll('button')[0]);
    expect(
      [...host.querySelectorAll('.source-order-row__name')].map((el) => el.textContent),
    ).toEqual(['源乙', '源甲', '源丙']);
    expect(onSave).not.toHaveBeenCalled();

    await click(byTestId(host, 'source-order-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0]).toEqual(['b', 'a', 'c']);
  });

  it('「取消」回到选项页，且不回调 onSave', async () => {
    const onSave = vi.fn();
    const host = await openEdit({ onSave });
    await click(byTestId(host, 'source-order-cancel'));
    expect(byTestId(host, 'source-order-mode-page')).not.toBeNull();
    expect(byTestId(host, 'source-order-edit-page')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('草稿只渲染 id 仍存在的源（已删掉的源不留空行）', async () => {
    // customIds 里混入一个已删源的 id：初始草稿来自 applyTo，它会被排到末尾，
    // 但 `visibleOrderIds` 必须把它滤掉。
    const host = await mount(
      <SourceOrderSheet
        ordering={createSourceOrdering({ mode: 'CUSTOM', customIds: ['ghost', 'c', 'a'] })}
        sources={SOURCES}
        onDismiss={vi.fn()}
        onMode={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    await click(byTestId(host, 'source-order-reorder'));
    expect(
      [...host.querySelectorAll('.source-order-row__name')].map((el) => el.textContent),
    ).toEqual(['源丙', '源甲', '源乙']);
  });
});

/* ═══ 页面接线：入口行 + 面板 + manager 转发（SourceManagementScreen.kt L475-531） ═══ */

describe('SourceManagementPage 的书源排序接线', () => {
  it('入口行取 io.ordering() 的模式；切模式转发 io.setSortMode', async () => {
    const setSortMode = vi.fn(async () => undefined);
    const saveCustomOrder = vi.fn(async () => undefined);
    const host = await mount(
      <SourceManagementPage
        io={{
          ...NULL_SOURCE_IO,
          ordering: () => createSourceOrdering({ mode: 'SPEED' }),
          setSortMode,
          saveCustomOrder,
        }}
      />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // 挂载即对齐 manager 的模式（不是默认 DEFAULT）。
    expect(byTestId(host, 'source-order-entry')?.textContent).toContain('按加载速度');
    // 既有布局未被挤掉：导入行仍在。
    expect(host.querySelector('.source-import-row')).not.toBeNull();

    await click(byTestId(host, 'source-order-entry'));
    await click(byTestId(host, 'source-order-mode-DEFAULT'));

    expect(setSortMode).toHaveBeenCalledWith('DEFAULT');
    // 本地镜像立即生效，右侧文案跟着换。
    expect(byTestId(host, 'source-order-entry')?.textContent).toContain('默认排序');
    expect(saveCustomOrder).not.toHaveBeenCalled();
  });
});
