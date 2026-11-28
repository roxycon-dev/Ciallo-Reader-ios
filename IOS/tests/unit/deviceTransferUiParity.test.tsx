/**
 * `DeviceTransferPage` 的**可见面**复核 —— 逐条对着 `transfer/TransferScreen.kt` 与
 * `transfer/TransferModels.kt` 的原文断言。
 *
 * 纪律：
 *   • 所有期望文案都从 Kotlin 原文里**读出来**（`tests/helpers/androidReference()`），
 *     测试里不手抄中文；Kotlin 改一个字，这里的断言自动跟着改。
 *   • 只测真实渲染的页面 + 假 controller（`DeviceTransferState` 假快照），不 mock 页面内部。
 *   • 六项复核对应任务书的 1–6：三步布局与阶段文案、配对码与双方同意按钮、进度与取消、
 *     导出选择、撤销入口、错误面分级。
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DeviceTransferPage, type TransferUndoUi } from '@ui/pages/DeviceTransferPage';
import type { DeviceTransferController, DeviceTransferState } from '@platform/ios-native/deviceTransferController';
import type { PortableArchivePreview } from '@core/transfer/portableFormat';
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
/** iOS 两个专有阶段没有自己的枚举项：它们落在 `TransferManager` 的**消息文案**上。 */
const manager = readFileSync(
  androidReference('app/src/main/java/com/example/transfer/TransferManager.kt'),
  'utf8',
);

/** `:444-449` / `:450-476` 等面板都长在同一个文件里，取「含这两行为界」的原文切片。 */
function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from, `Kotlin 原文缺锚点：${start}`).toBeGreaterThanOrEqual(0);
  expect(to, `Kotlin 原文缺结束锚点：${end}`).toBeGreaterThan(from);
  return source.slice(from, to);
}

/** 从原文里取第一个 `tr("…")` / `"…"` 的字面量，找不到就炸（而不是静默用错文案）。 */
function literal(pattern: RegExp): string {
  const match = pattern.exec(screen);
  expect(match, `Kotlin 原文缺文案：${pattern}`).not.toBeNull();
  return (match as RegExpExecArray)[1] as string;
}

function enumLabels(source: string, header: string): Record<string, string> {
  const body = between(source, header, 'val label');
  const labels: Record<string, string> = {};
  for (const match of body.matchAll(/([A-Z_]+)\("([^"]+)"\)/g)) labels[match[1] as string] = match[2] as string;
  expect(Object.keys(labels).length).toBeGreaterThan(0);
  return labels;
}

const PHASE = enumLabels(models, 'enum class TransferPhase');
const CATEGORY = enumLabels(models, 'enum class TransferCategory');

/** 从 `TransferManager.kt` 取 `change(TransferPhase.X, "…")` 的消息原文。 */
function messageOf(pattern: RegExp): string {
  const match = pattern.exec(manager);
  expect(match, `TransferManager.kt 缺文案：${pattern}`).not.toBeNull();
  return (match as RegExpExecArray)[1] as string;
}
/** `:517` `change(TransferPhase.VERIFYING, "正在识别分享的数据")` —— iOS 的 `PICKING_FILE`。 */
const PICKING_LABEL = messageOf(/change\(TransferPhase\.VERIFYING, "([^"]+)"/);

/**
 * `:247` `state.verificationCode.orEmpty().chunked(3).joinToString("  ")` —— 分组符从原文读。
 *
 * 注意同一个文件的 `:128`（`TransferHost` 的收件提示 sheet）用的是**一个**空格，
 * 页面卡片（`:247`）是**两个**。这里锚定 `state.verificationCode`，读到的必须是卡片那一条。
 */
const CODE_SEPARATOR = literal(/state\.verificationCode\.orEmpty\(\)\.chunked\(3\)\.joinToString\("([^"]*)"\)/);
/** `:251` incoming 分支 = 「校验码一致，合并接收」，outgoing 带码分支 = 「校验码一致，发送」。 */
const CONSENT_INCOMING = literal(/if\(state\.incoming\)tr\("([^"]+)"\)/);
const CONSENT_OUTGOING = literal(/tr\("确认提示，继续发送"\) else tr\("([^"]+)"\)/);
const PAIR_TITLE = literal(/Text\(tr\("(两台设备[^"]+)"\)/);
const REPLACE_BODY = literal(/Text\(tr\("(将替换所选类别[^"]+)"\)/);
const RECEIVED_MERGE_BODY = literal(/Text\(tr\("(合并会保留本机已有内容[^"]+)"\)/);
const UNDO_BODY = literal(/Text\(tr\("(将恢复最近一次整机迁移前保存的快照[^"]+)"\)/);
const UNDO_ENTRY = literal(/WenkuTextButton\(tr\("(撤销最近一次整机迁移)"/);
const OPEN_FILE = literal(/WenkuTextButton\(tr\("(打开已有备份或分享文件)"/);
const ALL_ADJUST = literal(/tr\("(全部 · 调整)"\)/);
const RESUME_HINT = literal(/:"(正在计算数量与体积…)"/);

const h = vi.hoisted(() => ({ privacy: { enabled: false, hasPin: false } }));
vi.mock('@platform/privacyRuntime', () => ({
  getPrivacyService: () => ({
    ready: async () => ({ ...h.privacy }),
    getSnapshot: () => ({ ...h.privacy }),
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
beforeEach(() => {
  h.privacy = { enabled: false, hasPin: false };
});

const preview = (overrides: Partial<PortableArchivePreview> = {}): PortableArchivePreview => ({
  packageId: 'package', version: 2, categories: ['BOOKS'], counts: { books: 2, favorites: 1 },
  expandedBytes: 2048, warnings: [], containsProtected: false, protectedFavorites: false, ...overrides,
});

async function fixture(values: Partial<DeviceTransferState> = {}, undoIO?: TransferUndoUi) {
  const state: DeviceTransferState = {
    importMode: 'MERGE', phase: 'DISCOVERING', peers: [], progress: null, error: '', prepared: null,
    pairing: null, preview: null, result: null, warnings: [], requiresReload: false, ...values,
  };
  const controller = {
    getSnapshot: () => state,
    subscribe: () => () => {},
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
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () =>
    root.render(
      <DeviceTransferPage
        controller={controller as unknown as DeviceTransferController}
        nativeAvailable
        onBack={vi.fn()}
        reload={vi.fn()}
        {...(undoIO ? { undoIO } : {})}
      />,
    ),
  );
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
  const dialogs = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[role="dialog"]')];
  return { controller, host, button, need, text, dialogs };
}

const click = (element: HTMLElement) => act(async () => element.click());
const typeInto = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('device transfer screen — step layout and per-phase copy', () => {
  /*
   * `TransferScreen.kt` 的 LazyVerticalGrid 是**三段固定顺序**：
   *   ① 224-242 hero（阶段文案 + peer + 进度）
   *   ② 243-304 阶段卡：pair(243) → received(256) → result(290) → retry(298)
   *   ③ 305-432 操作区：actions/selection/nearby/availability/backup，整块由
   *      `!state.busy && phase !in {RECEIVED, COMPLETED, WAITING_TO_RESUME}` 把门
   * 最后 433-438 是 busy 时的取消行。
   */
  const cases: {
    phase: DeviceTransferState['phase'];
    /** 该阶段的**可见**文案来源；iOS 专有阶段没有枚举项，直接给 Kotlin 消息原文。 */
    label: string;
    values?: Partial<DeviceTransferState>;
    stepOne: boolean;
    cancelRow: boolean;
  }[] = [
    { phase: 'DISCOVERING', label: PHASE.DISCOVERING as string, stepOne: true, cancelRow: false },
    {
      phase: 'AWAITING_CONFIRMATION', label: PHASE.AWAITING_CONFIRMATION as string, stepOne: false, cancelRow: false,
      values: { pairing: { code: '012345', peer: { id: 'sender', name: '另一台设备' }, incoming: true } },
    },
    // iOS 的 AWAITING_IMPORT = Kotlin 的 RECEIVED（`TransferManager.kt:478` `phase=RECEIVED`）
    { phase: 'AWAITING_IMPORT', label: PHASE.RECEIVED as string, stepOne: false, cancelRow: false, values: { preview: preview() } },
    {
      phase: 'TRANSFERRING', label: PHASE.TRANSFERRING as string, stepOne: false, cancelRow: true,
      values: { progress: { phase: 'TRANSFERRING', completed: 512, total: 2048 } },
    },
    // `:433-436` 取消行 = `state.busy && phase != AWAITING_CONFIRMATION` 且 `phase != IMPORTING`：
    // busy 覆盖 PREPARING / CONNECTING / AWAITING_CONFIRMATION / TRANSFERRING / VERIFYING / IMPORTING，
    // 所以这几段可见、那两段不可见（配对由配对卡自己的「取消」负责，导入连取消都没有）。
    { phase: 'PREPARING', label: PHASE.PREPARING as string, stepOne: false, cancelRow: true },
    { phase: 'CONNECTING', label: PHASE.CONNECTING as string, stepOne: false, cancelRow: true },
    { phase: 'VERIFYING', label: PHASE.VERIFYING as string, stepOne: false, cancelRow: true },
    // iOS 专有阶段按语义归位：PICKING_FILE = VERIFYING 的「正在识别分享的数据」（`TransferManager.kt:517`），
    // SHARING_FILE = PREPARING（`TransferManager.kt:179`）
    { phase: 'PICKING_FILE', label: PICKING_LABEL, stepOne: false, cancelRow: true },
    { phase: 'SHARING_FILE', label: PHASE.PREPARING as string, stepOne: false, cancelRow: true },
    {
      phase: 'IMPORTING', label: PHASE.IMPORTING as string, stepOne: false, cancelRow: false,
      values: { progress: { phase: 'IMPORTING', completed: 3, total: 10 } },
    },
    { phase: 'COMPLETED', label: PHASE.COMPLETED as string, stepOne: false, cancelRow: false, values: { result: { added: 1, merged: 0, skipped: 0 } } },
    // FAILED 不是 `busy`（`TransferModels.kt:54-55` 的 busy 集合里没有它），
    // 所以 `:305` 的操作区照常出现，和 `:298` 的重试卡并存 —— 原版就是这样。
    { phase: 'FAILED', label: PHASE.FAILED as string, stepOne: true, cancelRow: false, values: { error: '连接已中断' } },
  ];

  it('shows exactly the copy of the step the phase belongs to', async () => {
    for (const item of cases) {
      const { host, text } = await fixture({ phase: item.phase, ...item.values });
      // ① hero 的阶段文案 = `TransferPhase(rawLabel)`（iOS 的 AWAITING_IMPORT 落在 RECEIVED 同一条原文）
      const status = host.querySelector('[role="status"]')?.textContent ?? '';
      expect(status, `phase ${item.phase} 的阶段文案`).toBe(tr(item.label));
      // ③ 操作区的三段标题
      for (const marker of ['发送数据', '传输内容', '备份与分享文件']) {
        if (item.stepOne) expect(text(), `${item.phase} 应显示「${marker}」`).toContain(tr(marker));
        else expect(text(), `${item.phase} 不该显示「${marker}」`).not.toContain(tr(marker));
      }
      // ② 四张阶段卡各自只在自己的阶段出现
      expect(text().includes(tr(PAIR_TITLE))).toBe(item.phase === 'AWAITING_CONFIRMATION');
      expect(text().includes(tr(RECEIVED_MERGE_BODY))).toBe(item.phase === 'AWAITING_IMPORT');
      expect(text().includes(tr('已完成'))).toBe(item.phase === 'COMPLETED');
      expect(text().includes(tr('传输未完成'))).toBe(item.phase === 'FAILED');
      // 434-438 取消行
      expect(text().includes(tr('取消传输'))).toBe(item.cancelRow);
    }
  });

  it('keeps the completion card free of the busy cancel row and of the entry block', async () => {
    const { text, button } = await fixture({
      phase: 'COMPLETED', requiresReload: true, result: { added: 2, merged: 1, skipped: 0 },
    });
    expect(text()).toContain(tr('完成并重新打开'));
    expect(text()).not.toContain(tr('取消传输'));
    expect(text()).not.toContain(tr('发送数据'));
    expect(button('完成')).toBeUndefined();
  });

  it('locks the back control only while this device is writing', async () => {
    // `TransferScreen.kt:204` `closePage = { if (localProgress == null) onBack() }`：
    // 导出/识别/导入（含撤销）进行中不给离开通道；纯传输与终止阶段可以走。
    const locked: DeviceTransferState['phase'][] = ['PREPARING', 'PICKING_FILE', 'SHARING_FILE', 'IMPORTING'];
    const open: DeviceTransferState['phase'][] = ['DISCOVERING', 'AWAITING_CONFIRMATION', 'TRANSFERRING', 'COMPLETED', 'FAILED'];
    for (const phase of [...locked, ...open]) {
      const { host } = await fixture({ phase });
      const backButton = host.querySelector<HTMLButtonElement>('.transfer-back');
      expect(backButton, `${phase} 应有返回按钮`).not.toBeNull();
      expect((backButton as HTMLButtonElement).disabled, `${phase} 的返回按钮禁用态`).toBe(locked.includes(phase));
    }
  });
});

describe('device transfer screen — pair code and explicit consent', () => {
  it('groups the code in threes with the Kotlin separator and offers receiver consent', async () => {
    const { text, need, controller, button } = await fixture({
      phase: 'AWAITING_CONFIRMATION',
      pairing: { code: '012345', peer: { id: 'sender', name: '另一台设备' }, incoming: true },
    });
    const grouped = ['012', '345'].join(CODE_SEPARATOR);
    expect(CODE_SEPARATOR.length, '`chunked(3).joinToString` 的分组符是**两个**空格').toBe(2);
    expect(text()).toContain(grouped);
    expect(text()).not.toContain('012345');
    expect(text()).toContain(tr(PAIR_TITLE));
    expect(text()).toContain('另一台设备');
    expect(text()).toContain(tr(CONSENT_INCOMING));
    expect(button(CONSENT_OUTGOING)).toBeUndefined();
    await click(need(CONSENT_INCOMING));
    expect(controller.pair).toHaveBeenCalledWith(true, 'MERGE');
    // `:252` `if(state.incoming)PullOutTextButton { 整机迁移，替换所选数据 }`
    await click(need('整机迁移，替换所选数据'));
    expect(text()).toContain(tr(REPLACE_BODY));
    expect(controller.pair).toHaveBeenCalledTimes(1);
  });

  it('offers sender consent without the replace action', async () => {
    const { text, need, controller, button } = await fixture({
      phase: 'AWAITING_CONFIRMATION',
      pairing: { code: '654321', peer: { id: 'receiver', name: '收件设备' }, incoming: false },
    });
    expect(text()).toContain(['654', '321'].join(CODE_SEPARATOR));
    expect(text()).toContain(tr(CONSENT_OUTGOING));
    expect(button(CONSENT_INCOMING)).toBeUndefined();
    expect(button('整机迁移，替换所选数据')).toBeUndefined();
    await click(need(CONSENT_OUTGOING));
    expect(controller.pair).toHaveBeenCalledWith(true, 'MERGE');
    // `:253` 取消 = `manager.confirm(false)`
    await click(need('取消'));
    expect(controller.pair).toHaveBeenLastCalledWith(false, 'MERGE');
  });
});

describe('device transfer screen — progress stages and cancel availability', () => {
  it('prints percentage and humanised bytes while transferring', async () => {
    const { text, host } = await fixture({
      phase: 'TRANSFERRING',
      progress: { phase: 'TRANSFERRING', completed: 512, total: 2048 },
    });
    // `:238` 非 IMPORTING 走 `bytes(completed) / bytes(total)`；`:697` 的 KiB 档是 `"%.0f"`，没有小数
    expect(text()).toContain('512 B / 2 KiB');
    // `:690-694` 百分比只在 `phase != COMPLETED` 时出现在插画上
    expect(text()).toContain('25%');
    expect(host.querySelector('progress')?.getAttribute('value')).toBe('25');
    expect(text()).toContain(tr(PHASE.TRANSFERRING as string));
  });

  it('counts imported items instead of bytes and withdraws cancel during import', async () => {
    const { text, button } = await fixture({
      phase: 'IMPORTING', progress: { phase: 'IMPORTING', completed: 3, total: 10 },
    });
    expect(text()).toContain('3 / 10 项数据');
    expect(text()).not.toContain('KiB');
    // `:436` `if(state.phase!=TransferPhase.IMPORTING)PullOutTextButton{ manager.cancel() }`
    expect(button('取消传输')).toBeUndefined();
  });

  it('drops the percentage once the transfer is complete', async () => {
    const { text } = await fixture({
      phase: 'COMPLETED', result: { added: 1, merged: 0, skipped: 0 },
      progress: { phase: 'TRANSFERRING', completed: 2048, total: 2048 },
    });
    expect(text()).toContain('2 KiB / 2 KiB');
    expect(/\b100%/.test(text())).toBe(false);
  });
});

describe('device transfer screen — export selection', () => {
  it('lists the Kotlin categories with their raw labels', async () => {
    const { need, text, host } = await fixture();
    expect(tr(ALL_ADJUST)).toBe(need(ALL_ADJUST).textContent);
    await click(need(ALL_ADJUST));
    expect(need('收起')).toBeDefined();
    const boxes = [...host.querySelectorAll<HTMLInputElement>('.transfer-categories input[type="checkbox"]')];
    expect(boxes).toHaveLength(Object.keys(CATEGORY).length);
    expect(boxes.every((box) => box.checked)).toBe(true);
    for (const label of Object.values(CATEGORY)) expect(text()).toContain(tr(label));
  });

  it('falls back to 调整 when a category is removed and disables export when none remain', async () => {
    const { need, text, host } = await fixture({ peers: [{ id: 'p1', name: '目标设备' }] });
    // 折叠/展开会**重挂**整个 fieldset，所以每次都要重新取节点，不能缓存上一轮的 input。
    const boxes = (): HTMLInputElement[] => [...host.querySelectorAll<HTMLInputElement>('.transfer-categories input[type="checkbox"]')];
    await click(need(ALL_ADJUST));
    expect(boxes()).toHaveLength(7);
    await click(boxes()[0] as HTMLInputElement);
    // `:317` `if (showDetails) tr("收起") else if (全部) tr("全部 · 调整") else tr("调整")` ——
    // 展开着的时候标题恒为「收起」，收起后才看得到「调整」。
    expect(need('收起')).toBeDefined();
    await click(need('收起'));
    expect(need('调整')).toBeDefined();
    expect(text()).toContain('已选 6 类');
    await click(need('调整'));
    for (const box of boxes()) if (box.checked) await click(box);
    expect(text()).toContain('已选 0 类');
    expect(need('收起')).toBeDefined();
    await click(need('收起'));
    expect(need('调整')).toBeDefined();
    // `:352` 估算是恒在的一段，缺省落在「正在计算数量与体积…」
    expect(text()).toContain(tr(RESUME_HINT));
    // `:392` / `:400` `enabled = selected.categories.isNotEmpty()`
    expect(need('分享数据包').disabled).toBe(true);
    // `:362-364` 类别为空时 peer 卡片 onClick = null
    await click(need('发送数据'));
    expect(need('目标设备').disabled).toBe(true);
    expect(need(OPEN_FILE).disabled).toBe(false);
  });

  it('shows the protected-content unlock entry only when this device has a PIN', async () => {
    const locked = await fixture();
    expect(locked.button('解锁并加入受保护内容')).toBeUndefined();
    h.privacy = { enabled: true, hasPin: true };
    const { need, text, controller } = await fixture();
    await click(need('解锁并加入受保护内容'));
    // `:506-565` PIN 面板：unlock = purpose == "send" → 只验一次
    expect(text()).toContain(tr('解锁受保护内容'));
    expect(text()).toContain(tr('验证本机 6 位 PIN 后，受保护内容才会加入本次发送。'));
    expect(need('确认').disabled).toBe(true);
    expect(controller.sharePrepared).not.toHaveBeenCalled();
  });

  it('hands the verified PIN to the export step that actually authorizes it', async () => {
    h.privacy = { enabled: true, hasPin: true };
    const { need, controller, host } = await fixture();
    await click(need('解锁并加入受保护内容'));
    // 面板里的两个输入都是数字键盘、6 位上限、密码型（`:515-534`）
    const field = host.querySelector<HTMLInputElement>('input[autocomplete="off"]');
    expect(field).not.toBeNull();
    expect((field as HTMLInputElement).type).toBe('password');
    expect((field as HTMLInputElement).inputMode).toBe('numeric');
    expect((field as HTMLInputElement).maxLength).toBe(6);
    await typeInto(field as HTMLInputElement, '123456');
    expect(need('确认').disabled).toBe(false);
    await click(need('确认'));
    // `:547` 授权成功后按钮变成「已解锁受保护内容 · 点击排除」
    expect(need('已解锁受保护内容 · 点击排除')).toBeDefined();
    controller.prepare.mockResolvedValueOnce(undefined);
    // `useSyncExternalStore` 要求快照**引用稳定**：换成常量对象，别每次 getSnapshot 都新建。
    const preparedState: DeviceTransferState = {
      importMode: 'MERGE', phase: 'DISCOVERING', peers: [], progress: null, error: '',
      prepared: { size: 1, counts: {}, warnings: [], resumed: false, requiresPin: false },
      pairing: null, preview: null, result: null, warnings: [], requiresReload: false,
    };
    controller.getSnapshot = () => preparedState;
    await click(need('分享数据包'));
    // `archiveExportRuntime.ts:19` 会拿这份 PIN 再验一次；提前清空则受保护导出必然失败
    expect(controller.prepare).toHaveBeenCalledWith(
      { categories: expect.any(Array), protectedAuthorized: true },
      '123456',
    );
    expect(controller.sharePrepared).toHaveBeenCalledWith('123456');
    // `:354` Kotlin 的 `protectedAuthorized` 是页面级记忆：同一会话再导出不需要重输 PIN
    await click(need('分享数据包'));
    expect(controller.prepare).toHaveBeenLastCalledWith(
      { categories: expect.any(Array), protectedAuthorized: true },
      '123456',
    );
    // 主动「点击排除」= `protectedAuthorized=false`，随后导出不再带 PIN
    await click(need('已解锁受保护内容 · 点击排除'));
    await click(need('分享数据包'));
    expect(controller.prepare).toHaveBeenLastCalledWith(
      { categories: expect.any(Array), protectedAuthorized: false },
      undefined,
    );
  });
});

describe('device transfer screen — undo entry', () => {
  it('hides the undo entry when the backup has no migration snapshot', async () => {
    const { button } = await fixture();
    expect(button(UNDO_ENTRY)).toBeUndefined();
    const empty = await fixture({}, { info: async () => null, restore: vi.fn(async () => ({ finalizationPending: false })) });
    expect(empty.button(UNDO_ENTRY)).toBeUndefined();
  });

  it('confirms with the Kotlin copy and only restores after the dialog', async () => {
    const restore = vi.fn<TransferUndoUi['restore']>(async () => ({ finalizationPending: false }));
    const { need, dialogs, controller, host } = await fixture(
      {},
      { info: async () => ({ snapshotId: 'snap-9', createdAt: 1, needsPin: false }), restore },
    );
    // `:402` 只是入口按钮：没点之前正文不该出现在页面上
    expect(host.textContent ?? '').not.toContain(tr(UNDO_BODY));
    await click(need(UNDO_ENTRY));
    const [dialog] = dialogs();
    expect(dialog?.textContent).toContain(tr('撤销整机迁移'));
    expect(dialog?.textContent).toContain(tr(UNDO_BODY));
    expect(restore).not.toHaveBeenCalled();
    // `needsPin == false` → 不渲染 PIN 字段
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(need('确认撤销').disabled).toBe(false);
    await click(need('确认撤销'));
    expect(controller.stop).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledWith('snap-9', '');
  });

  it('requires a six-digit PIN when this device enabled privacy protection', async () => {
    const restore = vi.fn<TransferUndoUi['restore']>(async () => ({ finalizationPending: false }));
    const { need, host } = await fixture(
      {},
      { info: async () => ({ snapshotId: 'snap-9', createdAt: 1, needsPin: true }), restore },
    );
    await click(need(UNDO_ENTRY));
    const pin = host.querySelector<HTMLInputElement>('input[inputmode="numeric"]');
    expect(pin).not.toBeNull();
    expect(need('确认撤销').disabled).toBe(true);
    await typeInto(pin as HTMLInputElement, '12345');
    expect(need('确认撤销').disabled).toBe(true);
    await typeInto(pin as HTMLInputElement, '1234567');
    expect((pin as HTMLInputElement).value).toBe('123456');
    expect(need('确认撤销').disabled).toBe(false);
    expect(restore).not.toHaveBeenCalled();
  });
});

describe('device transfer screen — error surfaces stay separate', () => {
  it('keeps a transfer-level failure inside the stage card', async () => {
    const { text, dialogs, button } = await fixture({ phase: 'FAILED', error: '连接已中断' });
    expect(text()).toContain(tr(PHASE.FAILED as string));
    expect(text()).toContain('连接已中断');
    // `:298-304` 重试卡：继续传输 / 取消本次任务
    expect(button('继续传输')).toBeDefined();
    expect(button('取消本次任务')).toBeDefined();
    // `:444-449`「操作提示」只用于本机操作失败，传输失败不该借用它
    expect(dialogs()).toHaveLength(0);
    expect(text()).not.toContain(tr('操作提示'));
  });

  it('reports a local export failure in its own panel without leaving the page', async () => {
    const { controller, need, text, dialogs } = await fixture();
    controller.prepare.mockRejectedValueOnce(new Error('磁盘已满'));
    await click(need('分享数据包'));
    const [panel] = dialogs();
    expect(panel?.textContent).toContain(tr('操作提示'));
    expect(panel?.textContent).toContain('磁盘已满');
    // 阶段文案不变、入口区块仍在（面板是叠加的，不是替换）
    expect(text()).toContain(tr(PHASE.DISCOVERING as string));
    expect(text()).toContain(tr('备份与分享文件'));
    await click(need('知道了'));
    expect(dialogs()).toHaveLength(0);
  });

  it('shows the pairing panel and the local-error panel at the same time', async () => {
    const { need, text, dialogs, controller } = await fixture(
      { phase: 'AWAITING_CONFIRMATION', pairing: { code: '012345', peer: { id: 'sender', name: '另一台设备' }, incoming: true } },
      { info: async () => { throw new Error('无法读取恢复快照'); }, restore: vi.fn(async () => ({ finalizationPending: false })) },
    );
    // Kotlin 里 `localError` / `pinPurpose` / `replaceConfirm` / `showUndo` 各自是独立 sheet，
    // 二者并存是原版行为；合成一条 dialogBody 链会让本机错误顶掉用户正在看的配对码。
    expect(dialogs()).toHaveLength(2);
    const titles = dialogs().map((panel) => panel.textContent ?? '');
    expect(titles.some((value) => value.includes(tr(PAIR_TITLE)))).toBe(true);
    expect(titles.some((value) => value.includes(tr('操作提示')))).toBe(true);
    expect(text()).toContain(['012', '345'].join(CODE_SEPARATOR));
    await click(need(CONSENT_INCOMING));
    expect(controller.pair).toHaveBeenCalledWith(true, 'MERGE');
    await click(need('知道了'));
    expect(dialogs()).toHaveLength(1);
  });
});
