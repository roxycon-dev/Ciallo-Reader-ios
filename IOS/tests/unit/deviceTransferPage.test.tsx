/**
 * `DeviceTransferPage` —— 与 `transfer/TransferScreen.kt` 逐句对齐的可见交互验收。
 *
 * 口径（全部来自 Kotlin 原文，改动前先读这些锚点）：
 *   • `TransferScreen.kt:401` 发送页的入口按钮文案是「打开已有备份或分享文件」，
 *     不是早期占位实现的「打开迁移包」。
 *   • `TransferScreen.kt:450-476` 的「整机迁移」必须是**二次确认**：
 *     先点「整机迁移，替换所选数据」，再在确认面板里点「确认迁移」；
 *     配对阶段走 `pair(true, 'REPLACE')`（`:158`），导入阶段走 `import(true)`（`:154`）。
 *   • `TransferScreen.kt:453` 的确认正文是「将替换所选类别的本机内容，并暂停下载。
 *     替换书籍时也会替换其关联的标注与阅读记录。迁移前会保存回退快照。」
 *   • `TransferScreen.kt:247` 校验码 `chunked(3).joinToString("  ")` —— **每三位一断、两个空格**，
 *     所以 DOM 里是 `012  345` 而不是 `012345`。
 *   • 撤回入口文案是「撤销最近一次整机迁移」（`:321`），确认正文见 `:453` 邻域，
 *     确认按钮「确认撤销」，执行顺序是 `stop()` → `restore()` → `reload()`。
 *   • 受保护内容且本机未设 PIN 时，主按钮变成「先设置本机隐私保护」并禁用（`:461-464`）。
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DeviceTransferPage, type TransferUndoUi } from '@ui/pages/DeviceTransferPage';
import type { DeviceTransferController, DeviceTransferState } from '@platform/ios-native/deviceTransferController';

vi.mock('@platform/privacyRuntime', () => ({
  getPrivacyService: () => ({
    ready: async () => ({ enabled: false }),
    getSnapshot: () => ({ enabled: false }),
    subscribe: () => () => {},
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
});
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

async function fixture(values: Partial<DeviceTransferState> = {}, undoIO?: TransferUndoUi) {
  const state: DeviceTransferState = {
    phase: 'DISCOVERING',
    importMode: 'MERGE',
    peers: [],
    progress: null,
    error: '',
    prepared: null,
    pairing: null,
    preview: null,
    result: null,
    warnings: [],
    requiresReload: false,
    ...values,
  };
  const controller = {
    getSnapshot: () => state,
    subscribe: () => () => {},
    start: vi.fn(async () => {}),
    restart: vi.fn(async () => {}),
    stop: vi.fn(async () => state.requiresReload),
    prepare: vi.fn(async () => {}),
    sendTo: vi.fn(async () => {}),
    openFile: vi.fn(async () => {}),
    sharePrepared: vi.fn(async () => {}),
    chooseImportMode: vi.fn(),
    pair: vi.fn(),
    import: vi.fn(),
    forgetResume: vi.fn(async () => {}),
  };
  const onBack = vi.fn();
  const reload = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () =>
    root.render(
      <DeviceTransferPage
        controller={controller as unknown as DeviceTransferController}
        nativeAvailable
        onBack={onBack}
        reload={reload}
        {...(undoIO ? { undoIO } : {})}
      />,
    ),
  );
  const button = (text: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (item) => item.textContent === text || item.getAttribute('aria-label') === text,
    )!;
  return { controller, onBack, reload, host, button };
}

const click = (element: HTMLElement) => act(async () => element.click());

describe('device transfer visible human consent', () => {
  it('opens the native file picker from the documented entry point', async () => {
    const { controller, button } = await fixture();
    // TransferScreen.kt:401 —— 文案是「打开已有备份或分享文件」
    await click(button('打开已有备份或分享文件'));
    expect(controller.openFile).toHaveBeenCalledOnce();
  });

  it('does not restore the replacement snapshot until the undo dialog is confirmed', async () => {
    const restore = vi.fn<TransferUndoUi['restore']>(async () => ({ finalizationPending: false }));
    const { button, controller, host, reload } = await fixture(
      {},
      { info: async () => ({ snapshotId: 'reviewed-snapshot', createdAt: 1, needsPin: false }), restore },
    );
    expect(restore).not.toHaveBeenCalled();
    await click(button('撤销最近一次整机迁移'));
    const dialog = host.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('将恢复最近一次整机迁移前保存的快照，并重新打开应用。');
    expect(restore).not.toHaveBeenCalled();
    await click(button('确认撤销'));
    expect(controller.stop).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledWith('reviewed-snapshot', '');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('shows the persisted replacement scope only after the second confirmation', async () => {
    const { controller, host, button } = await fixture({
      phase: 'AWAITING_IMPORT',
      importMode: 'REPLACE',
      preview: {
        packageId: 'package',
        version: 2,
        categories: ['BOOKS'],
        counts: { books: 2, chapters: 20 },
        expandedBytes: 100,
        warnings: [],
        containsProtected: false,
        protectedFavorites: false,
      },
    });
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(host.textContent).toContain('已识别的内容');
    // `TransferScreen.kt:262` —— 接收卡片正文恒为合并说明；替换范围只在二次确认里出现
    expect(host.textContent).toContain('合并会保留本机已有内容。替换所选数据需要再次确认。');
    expect(host.textContent).not.toContain('将替换所选类别的本机内容');
    await click(button('整机迁移，替换所选数据'));
    const confirm = host.querySelector('[role="dialog"]');
    expect(confirm?.textContent).toContain('将替换所选类别的本机内容，并暂停下载。');
    expect(confirm?.textContent).toContain('迁移前会保存回退快照。');
    expect(controller.import).not.toHaveBeenCalled();
    await click(button('确认迁移'));
    expect(controller.import).toHaveBeenCalledWith(true);
  });

  it('keeps protected imports disabled until the receiver has enabled its own PIN', async () => {
    const { controller, host, button } = await fixture({
      phase: 'AWAITING_IMPORT',
      preview: {
        packageId: 'package',
        version: 2,
        categories: ['BOOKS'],
        counts: { books: 1 },
        expandedBytes: 100,
        warnings: [],
        containsProtected: true,
        protectedFavorites: false,
      },
    });
    // TransferScreen.kt:266-282 —— 本机没有 PIN 时主按钮换成「先设置本机隐私保护」，
    // 点它先开「设置本机隐私 PIN」面板，**不是**禁用态、也不直接导入。
    await click(button('先设置本机隐私保护'));
    expect(host.textContent).toContain('设置本机隐私 PIN');
    expect(host.textContent).toContain('受保护内容需要本机独立的 6 位 PIN。发送机的 PIN 不会迁移。');
    expect(controller.import).not.toHaveBeenCalled();
    // 取消 PIN 面板后回到接收卡片，再走「取消恢复」= `manager::cancel`
    await click(button('取消'));
    await click(button('取消恢复'));
    expect(controller.import).toHaveBeenCalledWith(false);
  });

  it('renders the grouped pair code and forwards the confirmed receiver import mode', async () => {
    const { controller, host, button } = await fixture({
      phase: 'AWAITING_CONFIRMATION',
      pairing: { code: '012345', peer: { id: 'sender', name: '另一台设备' }, incoming: true },
    });
    // TransferScreen.kt:247 —— `chunked(3).joinToString("  ")`
    expect(host.textContent).toContain('012  345');
    expect(host.textContent).not.toContain('012345');
    expect(controller.pair).not.toHaveBeenCalled();
    await click(button('校验码一致，合并接收'));
    expect(controller.pair).toHaveBeenCalledWith(true, 'MERGE');
    await click(button('整机迁移，替换所选数据'));
    await click(button('确认迁移'));
    expect(controller.pair).toHaveBeenLastCalledWith(true, 'REPLACE');
  });

  it('waits for the current library operation before leaving and reloads an imported library', async () => {
    const { controller, onBack, reload, host, button } = await fixture({
      requiresReload: true,
      phase: 'COMPLETED',
      result: { added: 2, merged: 1, skipped: 0 },
    });
    let settle!: (value: boolean) => void;
    controller.stop.mockImplementationOnce(
      () => new Promise((resolve) => { settle = resolve; }),
    );
    // state.requiresReload 时返回按钮同时充当「完成并重新打开」
    await click(button('完成并重新打开'));
    expect(onBack).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    /*
     * `TransferScreen.kt:227` 的 `WenkuMorphText(activeState.phase.label, morphOnChange = motion)`：
     * 阶段文案切换播一次 780ms 逐字符折变（`WenkuTextMotion.kt:105 TEXT_FOLD_MS`），
     * 折变期间 DOM 是旧字符与新字符混合。这里轮询到终值，不写死等待时长。
     */
    const statusText = (): string => host.querySelector('[role="status"]')?.textContent ?? '';
    for (let waited = 0; waited < 3000; waited += 100) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
      if (statusText() === '正在结束当前操作') break;
    }
    expect(statusText()).toBe('正在结束当前操作');
    await act(async () => settle(true));
    expect(reload).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });
});
