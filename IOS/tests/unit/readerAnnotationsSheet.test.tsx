/**
 * readerAnnotationsSheet.test.tsx — `ReaderAnnotationsSheet` 的界面回归。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/ReaderScreen.kt` L4199-4309
 * （Android 1.6.9），逐段对应：
 *
 *   (a) 有批注时「范围批注」段出现：标题 + 选段 + 笔记，点选段触发 `onSelectHighlight`；
 *   (b) 无批注时该段整体不出现，书签段照旧；
 *   (c) 书签段标题带数量，「无书签」空态与 `.rd-bookmark-*` 既有标记保持不变；
 *   (d) 删除按钮是选择按钮的**兄弟**而非子节点（HTML 不允许 `<button>` 嵌套），
 *       两个删除键分别把对应行交给 `onDeleteHighlight` / `onDeleteBookmark`；
 *   (e) 遮罩点击 → `onClose`，面板内部点击不冒泡关闭。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：`react-dom/client` + `act`。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Bookmark } from '@core/library/bookTypes';
import type { HighlightRow } from '@core/library/readingSessionTypes';
import { ReaderAnnotationsSheet } from '@ui/components/reader/ReaderAnnotationsSheet';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: React.ReactNode): Promise<Mounted> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = { host, root };
  mounted.push(entry);
  await act(async () => {
    root.render(node);
  });
  return entry;
}

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
});

function bookmark(over: Partial<Bookmark>): Bookmark {
  return {
    id: 1,
    bookId: 7,
    chapterIndex: 0,
    scrollOffset: 0,
    title: '第一章',
    snippet: '开头一句',
    createdTime: 0,
    ...over,
  };
}

function highlight(over: Partial<HighlightRow>): HighlightRow {
  return {
    id: 1,
    bookId: 7,
    chapterIndex: 0,
    selectedText: '选中的一段文字',
    note: '',
    colorHex: '#ffe58a',
    createdTime: 0,
    ...over,
  };
}

function sheet(props: Partial<Parameters<typeof ReaderAnnotationsSheet>[0]> = {}): React.ReactElement {
  return (
    <ReaderAnnotationsSheet
      bookmarks={[]}
      highlights={[]}
      onSelectBookmark={() => undefined}
      onDeleteBookmark={() => undefined}
      onSelectHighlight={() => undefined}
      onDeleteHighlight={() => undefined}
      onClose={() => undefined}
      {...props}
    />
  );
}

describe('ReaderAnnotationsSheet（ReaderScreen.kt:4199-4309）', () => {
  it('范围批注段：选段 + 笔记，点击交给 onSelectHighlight', async () => {
    const onSelectHighlight = vi.fn();
    const { host } = await mount(
      sheet({
        highlights: [
          highlight({ id: 11, selectedText: '第一处选段', note: '我的笔记' }),
          highlight({ id: 12, selectedText: '第二处选段' }),
        ],
        onSelectHighlight,
      }),
    );

    expect(host.textContent).toContain('范围批注');
    expect(host.textContent).toContain('第一处选段');
    expect(host.textContent).toContain('我的笔记');

    const mains = host.querySelectorAll<HTMLButtonElement>('.rd-ann-main');
    expect(mains).toHaveLength(2);
    await act(async () => {
      mains[1]?.click();
    });
    expect(onSelectHighlight).toHaveBeenCalledTimes(1);
    expect(onSelectHighlight.mock.calls[0]?.[0]).toMatchObject({ id: 12 });
  });

  it('没有批注时整段不出现，只有书签记录', async () => {
    const { host } = await mount(sheet({ bookmarks: [bookmark({})] }));

    expect(host.textContent).not.toContain('范围批注');
    expect(host.querySelector('.rd-ann-annotations')).toBeNull();
    expect(host.textContent).toContain('书签记录 (1)');
  });

  it('书签段沿用既有标记，空态显示「无书签」', async () => {
    const { host } = await mount(sheet());

    expect(host.textContent).toContain('书签记录 (0)');
    expect(host.querySelector('.rd-empty')?.textContent).toBe('无书签');
    expect(host.querySelector('.rd-bookmark-list')).toBeNull();
  });

  it('删除键与选择键是兄弟按钮，分别删除对应行', async () => {
    const onDeleteHighlight = vi.fn();
    const onDeleteBookmark = vi.fn();
    const { host } = await mount(
      sheet({
        highlights: [highlight({ id: 21 })],
        bookmarks: [bookmark({ id: 31 })],
        onDeleteHighlight,
        onDeleteBookmark,
      }),
    );

    // HTML 不允许按钮嵌套：每个「选择」按钮里不含任何 button。
    for (const main of host.querySelectorAll('.rd-ann-main, .rd-bookmark-main')) {
      expect(main.querySelector('button')).toBeNull();
    }

    const deletes = host.querySelectorAll<HTMLButtonElement>('button.rd-icon-btn');
    expect(deletes).toHaveLength(2);
    for (const button of deletes) expect(button.getAttribute('aria-label')).toBe('删除');

    await act(async () => {
      deletes[0]?.click();
      deletes[1]?.click();
    });
    expect(onDeleteHighlight.mock.calls[0]?.[0]).toMatchObject({ id: 21 });
    expect(onDeleteBookmark.mock.calls[0]?.[0]).toMatchObject({ id: 31 });
  });

  it('书签行点击选择，遮罩点击关闭，面板内部点击不关闭', async () => {
    const onSelectBookmark = vi.fn();
    const onClose = vi.fn();
    const { host } = await mount(
      sheet({ bookmarks: [bookmark({ id: 41 })], onSelectBookmark, onClose }),
    );

    await act(async () => {
      host.querySelector<HTMLButtonElement>('.rd-bookmark-main')?.click();
    });
    expect(onSelectBookmark.mock.calls[0]?.[0]).toMatchObject({ id: 41 });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      host.querySelector<HTMLElement>('.rd-sheet')?.click();
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      host.querySelector<HTMLElement>('.rd-sheet-backdrop')?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
