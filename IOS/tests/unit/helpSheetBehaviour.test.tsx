/**
 * Kotlin → TS map
 * ──────────────
 * `ui/help/LibraryHelpBottomSheet.kt` L218-331（快捷操作区）→ `LibraryHelpBottomSheet.tsx`。
 *
 * 这一份专测**行为**，因为上一轮的两个问题都不是文案问题：
 *  1. 「清除下载临时文件」被包在 `deleteStaleDownloadTemps !== undefined` 里，而唯一的
 *     宿主 `SettingsPage.tsx` 从没传过这个 prop ⇒ 真机上这张卡永远不出现
 *     （Kotlin L300-331 是无条件渲染）。
 *  2. 「打开书源管理」多调了一次 `onDismissRequest()`（Kotlin L234 只调
 *     `openSourceManager()`）。
 *
 * 断言：卡片始终存在；两条 toast 分支逐字 = Kotlin L311 / L312；点击动作与 Kotlin 一一对应。
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { LibraryHelpBottomSheet } from '../../src/ui/components/help/LibraryHelpBottomSheet';
import { Toast } from '../../src/ui/components/Toast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface Mounted {
  host: HTMLDivElement;
  unmount: () => void;
}

const hosts: Mounted[] = [];

afterEach(() => {
  while (hosts.length > 0) hosts.pop()?.unmount();
});

function mount(node: React.ReactNode): Mounted {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(node);
  });
  const mounted: Mounted = {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
  hosts.push(mounted);
  return mounted;
}

/** 等一轮微任务，让 `void promise.then(...)` 落定。 */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const noop = (): void => undefined;

describe('Kotlin L300-331 —— 「清除下载临时文件」始终可见', () => {
  it('宿主没有注入 sweep 时也渲染（此前真机上永远缺失）', () => {
    const m = mount(<LibraryHelpBottomSheet onDismissRequest={noop} onOpenSourceManager={noop} />);
    const card = m.host.querySelector('[data-testid="shortcut_clear_cache"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toBe('清除下载临时文件');
  });

  it('三个快捷入口都在，且顺序 = Kotlin（书源管理 / JSON 模板 / 清除临时文件）', () => {
    const m = mount(<LibraryHelpBottomSheet onDismissRequest={noop} onOpenSourceManager={noop} />);
    const ids = [...m.host.querySelectorAll('[data-testid^="shortcut_"]')].map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(ids).toEqual([
      'shortcut_open_source_manager',
      'shortcut_copy_template',
      'shortcut_clear_cache',
    ]);
  });
});

describe('Kotlin L306-315 —— 清扫结果的两条 toast', () => {
  it('清理到文件 → 「已清除 N 个下载临时文件」', async () => {
    const m = mount(
      <>
        <LibraryHelpBottomSheet
          onDismissRequest={noop}
          onOpenSourceManager={noop}
          deleteStaleDownloadTemps={async () => 3}
        />
        <Toast />
      </>,
    );
    act(() => {
      m.host.querySelector<HTMLButtonElement>('[data-testid="shortcut_clear_cache"]')?.click();
    });
    await flush();
    expect(m.host.querySelector('.toast')?.textContent).toBe('已清除 3 个下载临时文件');
  });

  it('没清理到 → 「没有可清理的下载临时文件」', async () => {
    const m = mount(
      <>
        <LibraryHelpBottomSheet
          onDismissRequest={noop}
          onOpenSourceManager={noop}
          deleteStaleDownloadTemps={async () => 0}
        />
        <Toast />
      </>,
    );
    act(() => {
      m.host.querySelector<HTMLButtonElement>('[data-testid="shortcut_clear_cache"]')?.click();
    });
    await flush();
    expect(m.host.querySelector('.toast')?.textContent).toBe('没有可清理的下载临时文件');
  });

  it('清扫抛错也要给结论（不能让按钮看起来毫无反应）', async () => {
    const m = mount(
      <>
        <LibraryHelpBottomSheet
          onDismissRequest={noop}
          onOpenSourceManager={noop}
          deleteStaleDownloadTemps={async () => {
            throw new Error('fs unavailable');
          }}
        />
        <Toast />
      </>,
    );
    act(() => {
      m.host.querySelector<HTMLButtonElement>('[data-testid="shortcut_clear_cache"]')?.click();
    });
    await flush();
    expect(m.host.querySelector('.toast')?.textContent).toBe('没有可清理的下载临时文件');
  });
});

describe('Kotlin L233-295 —— 快捷卡片的动作', () => {
  it('「打开书源管理」只调 onOpenSourceManager（不多调一次 dismiss）', () => {
    let openCalls = 0;
    let dismissCalls = 0;
    const m = mount(
      <LibraryHelpBottomSheet
        onDismissRequest={() => {
          dismissCalls += 1;
        }}
        onOpenSourceManager={() => {
          openCalls += 1;
        }}
      />,
    );
    act(() => {
      m.host.querySelector<HTMLButtonElement>('[data-testid="shortcut_open_source_manager"]')?.click();
    });
    expect(openCalls).toBe(1);
    expect(dismissCalls).toBe(0);
  });

  it('「查看JSON模板」复制模板并弹 Kotlin L253 的提示', async () => {
    const m = mount(
      <>
        <LibraryHelpBottomSheet onDismissRequest={noop} onOpenSourceManager={noop} />
        <Toast />
      </>,
    );
    act(() => {
      m.host.querySelector<HTMLButtonElement>('[data-testid="shortcut_copy_template"]')?.click();
    });
    await flush();
    expect(m.host.querySelector('.toast')?.textContent).toBe('已复制 JSON 示例模板到剪贴板');
  });

  it('关闭按钮与 Escape 都走 onDismissRequest（Kotlin L97-103 / ModalBottomSheet）', () => {
    let dismissCalls = 0;
    const m = mount(
      <LibraryHelpBottomSheet
        onDismissRequest={() => {
          dismissCalls += 1;
        }}
        onOpenSourceManager={noop}
      />,
    );
    act(() => {
      m.host.querySelector<HTMLButtonElement>('[data-testid="close_help_bottom_sheet_button"]')?.click();
    });
    expect(dismissCalls).toBe(1);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(dismissCalls).toBe(2);
  });
});

describe('Kotlin L133-213 —— 结构：欢迎卡在最前，六节/questions 数量', () => {
  it('欢迎卡 → 6 个 section 头 → 4 步 → 4 张 detail → 4 条 FAQ，顺序与 Kotlin 一致', () => {
    const m = mount(<LibraryHelpBottomSheet onDismissRequest={noop} onOpenSourceManager={noop} />);
    const headers = [...m.host.querySelectorAll('.help-section-header__title')].map(
      (el) => el.textContent,
    );
    expect(headers).toEqual([
      '1. 快速上手',
      '2. 搜索与搜索历史',
      '3. 下载与进度',
      '4. 书源管理',
      '5. 漫画阅读',
      '6. 常见问题',
    ]);
    expect(m.host.querySelectorAll('.help-step-card')).toHaveLength(4);
    expect(m.host.querySelectorAll('.help-detail-card')).toHaveLength(4);
    expect(m.host.querySelectorAll('.faq-item')).toHaveLength(4);

    // 欢迎卡在第一个 section 头之前。
    const scroll = m.host.querySelector('.library-help-sheet__scroll') as HTMLElement;
    const order = [...scroll.querySelectorAll('.library-help-welcome, .help-section-header__title')];
    expect(order[0]?.className).toContain('library-help-welcome');
  });
});
