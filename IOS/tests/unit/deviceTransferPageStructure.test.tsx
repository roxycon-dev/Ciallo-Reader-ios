/**
 * `DeviceTransferPage` 的**结构 / 规则**复核（阶段消息面、百分比取整、结果卡标题、取消规则、完成后的
 * `sending` 复位）—— 全部对着 `transfer/TransferScreen.kt` / `TransferModels.kt` 的原文断言。
 *
 * 纪律与 `deviceTransferUiParity.test.tsx` 相同：
 *   • 期望值一律从 Kotlin 原文里读（`tests/helpers/androidReference()`），不在测试里手抄中文常量；
 *   • 只渲染真实页面 + 假 controller + 一个可由测试推进的迷你 store，不 mock 页面内部。
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DeviceTransferPage } from '@ui/pages/DeviceTransferPage';
import type { DeviceTransferController, DeviceTransferState } from '@platform/ios-native/deviceTransferController';
import { tr } from '@core/i18n';
import { androidReference } from '../helpers/androidReference';

const screen = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/TransferScreen.kt'),
  'utf8',
);
const models = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/TransferModels.kt'),
  'utf8',
);

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from, `Kotlin 原文缺锚点：${start}`).toBeGreaterThanOrEqual(0);
  expect(to, `Kotlin 原文缺结束锚点：${end}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

/**
 * `TransferScreen.kt:233` `if(activeState.phase in setOf(TransferPhase.CONNECTING, …) && activeState.message.isNotBlank())`。
 * 集合从原文读出来 —— Kotlin 加删阶段，这里的期望值自动跟着动。
 */
const HERO_MESSAGE_PHASES = (() => {
  const match = /if\(activeState\.phase in setOf\(([^)]+)\)\s*&&\s*activeState\.message\.isNotBlank\(\)\)/.exec(screen);
  expect(match, 'TransferScreen.kt:233 的阶段消息集合有了新的写法').not.toBeNull();
  return [...(match as RegExpExecArray)[1]!.matchAll(/TransferPhase\.([A-Z_]+)/g)].map((item) => item[1] as string);
})();

/**
 * Kotlin 阶段 → iOS 阶段。`AWAITING_IMPORT` 就是 Kotlin 的 `RECEIVED`（`TransferManager.kt:478`
 * `phase=RECEIVED`），`WAITING_TO_RESUME` 在 iOS 状态机里不存在（续传态落在 `prepared.resumed`）。
 */
const IOS_EQUIVALENT: Record<string, DeviceTransferState['phase']> = {
  CONNECTING: 'CONNECTING',
  FAILED: 'FAILED',
  RECEIVED: 'AWAITING_IMPORT',
};

vi.mock('@platform/privacyRuntime', () => ({
  getPrivacyService: () => ({
    ready: async () => ({ enabled: false, hasPin: false }),
    getSnapshot: () => ({ enabled: false, hasPin: false }),
    subscribe: () => () => {},
    verify: async () => true,
    enable: async () => true,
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

const base = (values: Partial<DeviceTransferState> = {}): DeviceTransferState => ({
  importMode: 'MERGE', phase: 'DISCOVERING', peers: [], progress: null, error: '', prepared: null,
  pairing: null, preview: null, result: null, warnings: [], requiresReload: false, ...values,
});

async function fixture(values: Partial<DeviceTransferState> = {}) {
  // `useSyncExternalStore` 要求快照引用稳定：状态只在 `set` 里整体换新对象。
  let current = base(values);
  const listeners = new Set<() => void>();
  const set = (next: Partial<DeviceTransferState>): void => {
    current = { ...current, ...next };
    for (const listener of [...listeners]) listener();
  };
  const controller = {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(async () => {}),
    restart: vi.fn(async () => {}),
    stop: vi.fn(async () => false),
    prepare: vi.fn(async () => {}),
    sendTo: vi.fn(async () => {}),
    openFile: vi.fn(async () => {}),
    sharePrepared: vi.fn(async () => {}),
    chooseImportMode: vi.fn(),
    pair: vi.fn(),
    import: vi.fn(),
    forgetResume: vi.fn(async () => {}),
  };
  const onBack = vi.fn(), reload = vi.fn();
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
      />,
    ),
  );
  /** 推进快照：模拟 controller 自己那次 `update()` 触发的重渲染。 */
  const advance = async (next: Partial<DeviceTransferState>) => act(async () => set(next));
  const button = (text: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (item) => item.textContent === tr(text) || item.getAttribute('aria-label') === tr(text),
    );
  const need = (text: string): HTMLButtonElement => {
    const found = button(text);
    expect(found, `按钮不存在：${text}`).toBeDefined();
    return found as HTMLButtonElement;
  };
  const text = (): string => host.textContent ?? '';
  return { controller, onBack, reload, host, text, button, need, advance };
}

const click = (element: HTMLElement) => act(async () => element.click());

describe('device transfer hero message surface', () => {
  /*
   * `TransferScreen.kt:233` —— 阶段消息（`activeState.message`）只在四段出现，且只有失败才配错误色：
   * 同一个字段既装 `fail()` 的原因也装 `change()` 的进度提示（如 `:407`「正在发送给 X」）。
   */
  it('reads the Kotlin phase set instead of hard-coding it', () => {
    expect(HERO_MESSAGE_PHASES).toEqual(['CONNECTING', 'FAILED', 'WAITING_TO_RESUME', 'RECEIVED']);
    // iOS 侧只有这三段有对应阶段；WAITING_TO_RESUME 落在 `prepared.resumed`（已登记的差距）。
    expect(HERO_MESSAGE_PHASES.filter((phase) => phase in IOS_EQUIVALENT)).toHaveLength(3);
  });

  it('shows the stage message only in the phases Kotlin allows', async () => {
    const message = '连接已中断';
    for (const phase of ['CONNECTING', 'FAILED', 'AWAITING_IMPORT'] as DeviceTransferState['phase'][]) {
      const { text } = await fixture({ phase, error: message });
      expect(text(), `${phase} 应显示阶段消息`).toContain(message);
      // 阶段文案本身不受影响（`:228` 的 `WenkuMorphText`）
      expect(text()).toContain(tr(phase === 'AWAITING_IMPORT' ? '数据已收到' : phase === 'FAILED' ? '传输未完成' : '正在连接'));
    }
    for (const phase of ['DISCOVERING', 'TRANSFERRING', 'VERIFYING', 'IMPORTING', 'COMPLETED', 'AWAITING_CONFIRMATION'] as DeviceTransferState['phase'][]) {
      const { text } = await fixture({ phase, error: message });
      expect(text(), `${phase} 不该显示阶段消息`).not.toContain(message);
    }
  });

  it('keeps the error styling for failures and plain body text for progress hints', async () => {
    const failed = await fixture({ phase: 'FAILED', error: '连接已中断' });
    expect(failed.host.querySelector('[role="alert"]')?.textContent).toBe('连接已中断');
    expect(failed.host.querySelector('.transfer-error')?.textContent).toBe('连接已中断');
    // `:234` `Text(activeState.message, color = colors.onSurfaceVariant)` —— CONNECTING 的提示不是错误
    const connecting = await fixture({ phase: 'CONNECTING', error: '正在建立加密连接' });
    expect(connecting.text()).toContain('正在建立加密连接');
    expect(connecting.host.querySelector('[role="alert"]')).toBeNull();
    expect(connecting.host.querySelector('.transfer-error')).toBeNull();
  });
});

describe('device transfer progress rounding', () => {
  /*
   * `TransferScreen.kt:691` `(fraction * 100).toInt()` 是**截断**；`TransferModels.kt:30`
   * 的 `fraction` 只是 `completed/total` 再 `coerceIn(0f, 1f)`。`Math.round` 会多给 1%。
   */
  it('truncates like Float.toInt() instead of rounding', async () => {
    expect(models).toMatch(/val fraction: Float get\(\) = if \(totalBytes > 0\)/);
    expect(screen).toContain('derivedStateOf { (fraction * 100).toInt() }');
    const { text, host } = await fixture({ phase: 'TRANSFERRING', progress: { phase: 'TRANSFERRING', completed: 2, total: 3 } });
    expect(text()).toContain('66%');
    expect(text()).not.toContain('67%');
    expect(host.querySelector('progress')?.getAttribute('value')).toBe('66');
  });
});

describe('device transfer completion card', () => {
  /*
   * `TransferScreen.kt:290-297` 的结果卡**没有标题**：`已完成` 只由 hero 说一次（`:228`），
   * 卡片正文从「新增 N 项 · 合并 N 项 · 跳过 N 项」起。
   */
  it('does not repeat the phase label inside the result card', async () => {
    const resultCard = between(screen, 'key = "result"', 'key = "retry"');
    expect(resultCard.includes('已完成'), 'Kotlin 结果卡里出现了「已完成」标题，锚点需要重新核对').toBe(false);
    const { host } = await fixture({ phase: 'COMPLETED', result: { added: 1, merged: 0, skipped: 0 } });
    const headings = [...host.querySelectorAll('h2')].map((heading) => heading.textContent);
    expect(headings.filter((value) => value === tr('已完成'))).toHaveLength(1);
  });

  /* `:295` 普通完成分支是 `manager.reset(); sending=false` —— `sending` 不复位，「可发送到」会留在完成页。 */
  it('collapses the nearby list when the transfer finishes', async () => {
    const { need, text, advance, controller } = await fixture({ peers: [{ id: 'p1', name: '目标设备' }] });
    // 挂载时页面自己会 `controller.start()` 一次（`DeviceTransferPage` 的启动 effect）
    const started = controller.start.mock.calls.length;
    await click(need('发送数据'));
    expect(controller.start.mock.calls.length).toBe(started + 1);
    expect(text()).toContain(tr('可发送到'));
    await advance({ phase: 'COMPLETED', result: { added: 2, merged: 1, skipped: 0 } });
    await click(need('完成'));
    expect(controller.restart).toHaveBeenCalledOnce();
    expect(controller.forgetResume).not.toHaveBeenCalled();
    // 回到发现阶段（`controller.restart()` 的效果）后，`sending` 应该已经是 false
    await advance({ phase: 'DISCOVERING' });
    expect(text()).not.toContain(tr('可发送到'));
  });

  it('reloads instead of restarting when the library must be reopened', async () => {
    const { need, controller, reload, onBack } = await fixture({
      phase: 'COMPLETED', requiresReload: true, result: { added: 1, merged: 0, skipped: 0 },
    });
    // 真实 controller 的 `stop()` 返回快照上的 `requiresReload`（`deviceTransferController.ts:247`）
    controller.stop.mockResolvedValue(true);
    await click(need('完成并重新打开'));
    expect(controller.restart).not.toHaveBeenCalled();
    expect(controller.stop).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('device transfer cancel rules', () => {
  /*
   * `TransferScreen.kt:433-436`：取消行只在 `state.busy && phase != AWAITING_CONFIRMATION` 且
   * `phase != IMPORTING` 时出现，动作是 `manager.cancel()`（`TransferManager.kt:500-511`：
   * 中断在途任务 + 删掉 `outgoing.json`/`incoming.json` 两份续传检查点）。
   * iOS 的 `forgetResume()` 首行就在 `active`/`connecting`/`exportWork` 非空时 return ——
   * 恰好是这条取消行出现的那些阶段，所以必须先 `stop()` 再清检查点。
   */
  it('interrupts the running transfer before dropping the resume checkpoint', async () => {
    const { need, controller, reload } = await fixture({
      phase: 'TRANSFERRING', progress: { phase: 'TRANSFERRING', completed: 1, total: 4 },
    });
    await click(need('取消传输'));
    expect(controller.stop).toHaveBeenCalledOnce();
    expect(controller.forgetResume).toHaveBeenCalledOnce();
    expect(controller.stop.mock.invocationCallOrder[0]!).toBeLessThan(
      controller.forgetResume.mock.invocationCallOrder[0]!,
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads and leaves the checkpoint alone when stopping reports a pending library reload', async () => {
    const { need, controller, reload } = await fixture({
      phase: 'CONNECTING', progress: null,
    });
    controller.stop.mockResolvedValueOnce(true);
    await click(need('取消传输'));
    expect(controller.stop).toHaveBeenCalledOnce();
    expect(controller.forgetResume).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('withdraws the cancel row exactly where Kotlin does', async () => {
    for (const phase of ['PREPARING', 'CONNECTING', 'TRANSFERRING', 'VERIFYING'] as DeviceTransferState['phase'][]) {
      const { button, text } = await fixture({ phase });
      expect(button('取消传输'), `${phase} 应有取消行`).toBeDefined();
      expect(text()).not.toContain(tr('发送数据'));
    }
    for (const phase of ['IMPORTING', 'AWAITING_CONFIRMATION', 'DISCOVERING', 'FAILED', 'COMPLETED'] as DeviceTransferState['phase'][]) {
      const { button } = await fixture({ phase });
      expect(button('取消传输'), `${phase} 不该有取消行`).toBeUndefined();
    }
  });
});
