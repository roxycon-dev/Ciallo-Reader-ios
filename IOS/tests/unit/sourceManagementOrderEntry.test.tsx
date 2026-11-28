/**
 * sourceManagementOrderEntry.test.tsx —— 书源排序的**页面级接线**回归。
 *
 * 与 `sourceOrderSheet.test.tsx` 的分工：那个文件用替身断言面板自身的渲染与回调；
 * 这里走真实的 `SourceManager`（内存 storage，不落真实 SharedPreferences），
 * 从 `SourceManagementPage` 的入口行点进面板、选 CUSTOM、上移一行、保存，
 * 再回头检查 **manager 的排序状态 / 落盘调用 / 重排后的 `allSources`**。
 *
 * 书源是惰性的 `StubSource`：`search` 直接返回空成功，不碰网络。
 */

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { BookSource } from '@core/source/bookSource';
import { createSourceCapabilities } from '@core/source/sourceCapabilities';
import { SourceResult } from '@core/source/sourceResult';
import { SourceManager } from '@core/source/sourceManager';
import type { SourceStorage } from '@core/source/sourceManager';
import { createSourceOrdering } from '@core/source/sourceOrdering';
import type { SourceOrdering } from '@core/source/sourceOrdering';
import { NULL_SOURCE_IO, SourceManagementPage } from '@ui/pages/SourceManagementPage';

class StubSource extends BookSource {
  readonly capabilities = createSourceCapabilities({});

  constructor(
    readonly id: string,
    readonly name: string,
  ) {
    super();
  }

  async search(): Promise<SourceResult<never[]>> {
    return SourceResult.Success([]);
  }

  async getDetail(): Promise<SourceResult<never>> {
    throw new Error('unused');
  }

  async getDownloadInfo(): Promise<SourceResult<never>> {
    throw new Error('unused');
  }

  async login(): Promise<SourceResult<boolean>> {
    return SourceResult.Success(true);
  }

  async logout(): Promise<void> {}

  async isLoggedIn(): Promise<boolean> {
    return false;
  }
}

/** 只记排序相关的落盘，其余 `SourceStorage` 方法给空实现。 */
class MemoryStorage implements SourceStorage {
  ordering: SourceOrdering = createSourceOrdering();
  readonly orderingWrites: SourceOrdering[] = [];

  async getSourceOrdering(): Promise<SourceOrdering> {
    return this.ordering;
  }

  async saveSourceOrdering(ordering: SourceOrdering): Promise<void> {
    this.ordering = ordering;
    this.orderingWrites.push(ordering);
  }

  async saveSourceState(): Promise<void> {}

  async getSourceStates(): Promise<Record<string, boolean>> {
    return {};
  }

  async saveActiveSourceId(): Promise<void> {}

  async getActiveSourceId(): Promise<string | null> {
    return null;
  }

  async saveCustomSourceJson(): Promise<void> {}

  async getCustomSourceJsons(): Promise<Record<string, string>> {
    return {};
  }

  async removeCustomSourceJson(): Promise<void> {}
}

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounted: { host: HTMLDivElement; root: Root }[] = [];

afterEach(async () => {
  delete flags.IS_REACT_ACT_ENVIRONMENT;
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
});

/** 等一拍：页面的 `loadAll` 走 `setTimeout(0)`，面板退场用 rAF。 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(node);
  });
  await settle();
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
  await settle();
}

describe('SourceManagementPage → SourceOrderSheet：CUSTOM 排序落到真实 SourceManager', () => {
  it('上移一行并保存后，manager 的 ordering / 落盘 / allSources 都是新顺序', async () => {
    const storage = new MemoryStorage();
    const manager = new SourceManager(storage);
    // 注册序 a / b / c；DEFAULT 模式下这就是显示顺序。
    await manager.addSource(new StubSource('a', '源甲'));
    await manager.addSource(new StubSource('b', '源乙'));
    await manager.addSource(new StubSource('c', '源丙'));

    // 页面只做转发：三个排序方法直接接到 manager 上（装配层的真实接法）。
    const host = await mount(
      <SourceManagementPage
        io={{
          ...NULL_SOURCE_IO,
          allSources: async () => manager.allSources.value,
          activeSource: async () => manager.activeSource.value,
          enabledStates: async () => manager.enabledStates.value,
          ordering: () => manager.ordering.value,
          setSortMode: (mode) => manager.setSortMode(mode),
          saveCustomOrder: (ids) => manager.saveCustomOrder(ids),
        }}
      />,
    );

    // 入口行取的就是 manager 的当前模式。
    expect(byTestId(host, 'source-order-entry')?.textContent).toContain('默认排序');

    // 打开面板 → 切 CUSTOM（走实际的 io.setSortMode → manager.setSortMode）。
    await click(byTestId(host, 'source-order-entry'));
    await click(byTestId(host, 'source-order-mode-CUSTOM'));
    expect(manager.ordering.value.mode).toBe('CUSTOM');

    // 进入箭头列表：草稿按当前显示顺序铺开。
    await click(byTestId(host, 'source-order-reorder'));
    const rows = [...host.querySelectorAll('[data-testid="source-order-row"]')];
    expect(rows.map((row) => row.querySelector('.source-order-row__name')?.textContent)).toEqual([
      '源甲',
      '源乙',
      '源丙',
    ]);

    // 第二行上移 → 草稿变成 乙, 甲, 丙（此时还没提交）。
    await click(rows[1]!.querySelectorAll('button')[0]);
    expect(manager.ordering.value.customIds).toEqual([]);

    // 保存：面板交出的可见序列经 io.saveCustomOrder 落到 manager。
    await click(byTestId(host, 'source-order-save'));

    expect(manager.ordering.value.mode).toBe('CUSTOM');
    expect(manager.ordering.value.customIds).toEqual(['b', 'a', 'c']);
    // 落盘的是同一次保存的完整 ordering（mode + customIds 一起）。
    expect(storage.orderingWrites.at(-1)?.customIds).toEqual(['b', 'a', 'c']);
    // manager 已按新顺序重排 allSources。
    expect(manager.allSources.value.map((source) => source.id)).toEqual(['b', 'a', 'c']);
    expect(byTestId(host, 'source-order-entry')?.textContent).toContain('自定义排序');
  });
});
