import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { tr } from '@core/i18n';
import { getPlatform, getPlatformKind } from '@platform/index';
import { getPrivacyService } from '@platform/privacyRuntime';
import { getDeviceTransferController } from '@platform/ios-native/deviceTransferRuntime';
import { getNativeUndoInfo, undoNativeArchive, NativeUndoPendingError, type NativeUndoInfo } from '@platform/ios-native/archiveUndoRuntime';
import type { DeviceTransferController, DeviceTransferState } from '@platform/ios-native/deviceTransferController';
import { TRANSFER_CATEGORIES, type TransferCategory } from '@core/transfer/portableFormat';
/**
 * `transfer/TransferModels.kt:10-15` 的 `TransferCategory.label = tr(rawLabel)`。
 * `portableFormat.ts` 另有一份**缩短过的**标签（「书签标注神回」「背景字体」…），那是线格式投影，
 * 不是界面文案；可见的类别名一律取 `transferModels.ts` 的 `rawLabel`（与本文件同名导出逐字一致）。
 */
import { transferCategoryLabel } from '@core/transfer/transferModels';
import type { TransferImportMode } from '@core/transfer/transferSession';
import { TabScreenHeader } from '@ui/components/TabScreenHeader';
import { GlassCard } from '@ui/components/GlassCard';
import { AppButton } from '@ui/components/AppButton';
import { WenkuMorphText } from '@ui/components/wenku/WenkuTextMotion';
import { useAppStore } from '@ui/state/appStore';
import '../../styles/device-transfer.css';

const empty: DeviceTransferState = { importMode: 'MERGE', phase: 'IDLE', peers: [], progress: null, error: '', prepared: null, pairing: null, preview: null, result: null, warnings: [], requiresReload: false };
const noSubscribe = () => () => {}, emptySnapshot = () => empty;
const goBack = () => useAppStore.getState().goBack(), reloadApp = () => window.location.reload();
/**
 * 阶段文案 —— `transfer/TransferModels.kt:33-40` 的 `TransferPhase(rawLabel)` 原文：
 * `IDLE("准备互传"), PREPARING("正在准备数据"), DISCOVERING("正在发现设备"), CONNECTING("正在连接"),
 *  AWAITING_CONFIRMATION("等待确认"), TRANSFERRING("正在传输"), WAITING_TO_RESUME("等待继续传输"),
 *  VERIFYING("正在校验"), RECEIVED("数据已收到"), IMPORTING("正在导入"), COMPLETED("已完成"),
 *  CANCELLED("已取消"), FAILED("传输未完成")`。
 *
 * iOS 另有三个 `DeviceTransferController` 专有阶段（`deviceTransferController.ts:12`），
 * 各自落回 Kotlin 同一语义的那一条原文，不另造词：
 * - `PICKING_FILE` → `正在识别分享的数据`（`TransferManager.kt:517` `change(VERIFYING,"正在识别分享的数据")`）
 * - `SHARING_FILE` → `正在准备数据`（`TransferManager.kt:179` 分享/保存前先给 `TransferProgress(PREPARING)`）
 * - `AWAITING_IMPORT` → `数据已收到`（`TransferManager.kt:478` `phase=RECEIVED`）
 * `WAITING_TO_RESUME` / `CANCELLED` 在 iOS 状态机里不存在（见交付说明的「差距」）。
 */
const labels: Record<DeviceTransferState['phase'], string> = {
  IDLE: '准备互传', DISCOVERING: '正在发现设备', PREPARING: '正在准备数据',
  PICKING_FILE: '正在识别分享的数据', SHARING_FILE: '正在准备数据', CONNECTING: '正在连接',
  AWAITING_CONFIRMATION: '等待确认', AWAITING_IMPORT: '数据已收到', TRANSFERRING: '正在传输',
  VERIFYING: '正在校验', RECEIVED: '数据已收到', IMPORTING: '正在导入', COMPLETED: '已完成', FAILED: '传输未完成',
};
/**
 * `TransferScreen.kt:233` —— 阶段消息（`activeState.message`）只在
 * `phase in setOf(CONNECTING, FAILED, WAITING_TO_RESUME, RECEIVED) && message.isNotBlank()` 时出现在 hero 里。
 * iOS 没有 `WAITING_TO_RESUME`（续传态落在 `prepared.resumed`），`AWAITING_IMPORT` 就是 Kotlin 的 `RECEIVED`
 * （`TransferManager.kt:478`），所以集合正好是这三条。
 * Kotlin 只用同一条 `message` 字段承载「失败原因」与「进度提示」（`fail()` / `change()` 都写它），
 * 因此只有 `FAILED` 配 `colors.error`，其余按正文色渲染 —— 不能把 CONNECTING 的提示也涂成错误色。
 */
const heroMessagePhases: readonly DeviceTransferState['phase'][] = ['CONNECTING', 'FAILED', 'AWAITING_IMPORT'];
/** `TransferScreen.kt:247` `state.verificationCode.orEmpty().chunked(3).joinToString("  ")` —— 每三位一断，两个空格。 */
const groupedCode = (code: string): string => code.replace(/\s+/g, '').slice(0, 6).replace(/(.{3})(?=.)/g, '$1  ');
/** `TransferScreen.kt:517` `it.filter(Char::isDigit).take(6)`。 */
const pinDigits = (value: string): string => value.replace(/\D/g, '').slice(0, 6);
/**
 * `TransferScreen.kt:697` —— `when { >=1GiB "%.2f GiB"; >=1MiB "%.1f MiB"; >=1KiB "%.0f KiB"; else "$value B" }`。
 * 单位是 GiB / MiB / KiB，`"%.Nf".format` 与 `toFixed(N)` 都是四舍五入到 N 位，故逐字一致。
 */
const bytes = (value: number): string =>
  value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GiB`
  : value >= 1024 ** 2 ? `${(value / 1024 ** 2).toFixed(1)} MiB`
  : value >= 1024 ? `${(value / 1024).toFixed(0)} KiB`
  : `${value} B`;
export interface TransferUndoUi { info(): Promise<NativeUndoInfo | null>; restore(snapshotId: string, pin?: string): Promise<{ finalizationPending: boolean }>; }
const nativeUndo: TransferUndoUi = { info: getNativeUndoInfo, restore: undoNativeArchive };
export interface DeviceTransferPageProps { controller?: DeviceTransferController; nativeAvailable?: boolean; onBack?: () => void; reload?: () => void; undoIO?: TransferUndoUi; }
export function DeviceTransferPage({ controller: injected, nativeAvailable = getPlatformKind() === 'ios-native', onBack = goBack, reload = reloadApp, undoIO }: DeviceTransferPageProps) {
  const [controller, setController] = useState(injected ?? null), [localError, setLocalError] = useState(''), [leaving, setLeaving] = useState(false);
  const [categories, setCategories] = useState<TransferCategory[]>([...TRANSFER_CATEGORIES]), [includeProtected, setIncludeProtected] = useState(false), [authorizedPin, setAuthorizedPin] = useState('');
  const [pin, setPin] = useState(''), [pinAgain, setPinAgain] = useState(''), [pinPurpose, setPinPurpose] = useState<'send' | 'receive' | null>(null), [pinBusy, setPinBusy] = useState(false), [pinError, setPinError] = useState('');
  const [sending, setSending] = useState(false), [showCategories, setShowCategories] = useState(false), [replaceConfirm, setReplaceConfirm] = useState(false);
  const [privacy, setPrivacy] = useState({ enabled: false, hasPin: false });
  const [undoInfo, setUndoInfo] = useState<NativeUndoInfo | null>(null), [undoConfirm, setUndoConfirm] = useState(false), [undoBusy, setUndoBusy] = useState(false), [undoPin, setUndoPin] = useState('');
  const state = useSyncExternalStore(controller?.subscribe ?? noSubscribe, controller?.getSnapshot ?? emptySnapshot), dialog = useRef<HTMLDivElement>(null), errorDialog = useRef<HTMLDivElement>(null);
  const available = nativeAvailable || injected !== undefined;
  const undo = undoIO ?? nativeUndo;
  const pairing = state.pairing, pendingImport = state.phase === 'AWAITING_IMPORT', importing = state.phase === 'IMPORTING';
  /**
   * 忙碌判据照抄 `TransferModels.kt:54-55` `TransferSessionState.busy`：
   * `phase in setOf(PREPARING, CONNECTING, AWAITING_CONFIRMATION, TRANSFERRING, VERIFYING, IMPORTING)`。
   * **`RECEIVED` 不在里面** —— iOS 的 `AWAITING_IMPORT` 就是 Kotlin 的 `RECEIVED`（`TransferManager.kt:478`），
   * 所以「已识别的内容」既不该出 `:433-438` 的取消行，也不该被当成正在传输。
   * 两个 iOS 专有阶段按语义归位：`PICKING_FILE` = `VERIFYING`（`TransferManager.kt:517`）、
   * `SHARING_FILE` = `PREPARING`（`TransferManager.kt:179`）。
   * `requiresReload` 不是 Kotlin 的阶段，它是「书库已变、必须先重载」的本地闸门，单独叠加在 busy 上。
   */
  const busy = (['PREPARING', 'PICKING_FILE', 'SHARING_FILE', 'CONNECTING', 'AWAITING_CONFIRMATION', 'TRANSFERRING', 'VERIFYING', 'IMPORTING'] as DeviceTransferState['phase'][]).includes(state.phase) || state.requiresReload;
  /**
   * `TransferScreen.kt:305` —— 发送/接收入口、类别选择、附近设备、备份卡片整块只在
   * `!state.busy && state.phase !in setOf(RECEIVED, COMPLETED, WAITING_TO_RESUME)` 时出现。
   * iOS 侧 `RECEIVED` 与 `AWAITING_IMPORT` 同义（都来自 `TransferManager.kt:478` 的 `phase=RECEIVED`），
   * 且没有 `WAITING_TO_RESUME`（续传态落在 `prepared.resumed`），故这里显式排除这两条：
   * 完成卡片或「已识别的内容」出现时不能再并排渲染一整套「发送数据 / 传输内容 / 备份」入口。
   */
  const entry = !busy && state.phase !== 'RECEIVED' && state.phase !== 'AWAITING_IMPORT' && state.phase !== 'COMPLETED';
  /** `TransferScreen.kt:266` 与 `:461` —— 预览含受保护内容，而本机还没开隐私 PIN。 */
  const needsPin = state.preview?.containsProtected === true && !privacy.enabled;
  useEffect(() => {
    if (!available) return;
    let mounted = true, current: DeviceTransferController | null = injected ?? null;
    void (async () => {
      current ??= await getDeviceTransferController(); if (!mounted) return;
      setController(current); await current.start();
    })().catch((reason: unknown) => { if (mounted) setLocalError(reason instanceof Error ? reason.message : '无法开启设备互传'); });
    return () => { mounted = false; if (current) void current.stop().then((needsReload) => { if (needsReload) reload(); }); };
  }, [available, injected, reload]);
  useEffect(() => {
    const service = getPrivacyService();
    const apply = (): void => { const snapshot = service.getSnapshot(); setPrivacy({ enabled: snapshot.enabled, hasPin: snapshot.hasPin }); };
    void service.ready().then(apply).catch(() => {});
    return service.subscribe(apply);
  }, []);
  useEffect(() => { if (controller && !injected && !busy) void controller.openFile(true); }, [controller, injected, busy, state]);
  useEffect(() => {
    if (!nativeAvailable || injected && !undoIO) return;
    let mounted = true; void undo.info().then((info) => { if (mounted) setUndoInfo(info); }).catch((reason: unknown) => { if (mounted) setLocalError(reason instanceof Error ? reason.message : '无法读取恢复快照'); });
    return () => { mounted = false; };
  }, [nativeAvailable, injected, undoIO, undo, state.result]);
  useEffect(() => {
    if (!controller || !nativeAvailable || injected) return;
    let paused = false;
    return getPlatform().appLifecycle.subscribe((foreground) => {
      if (!foreground) { controller.lockAuthorization(); if (controller.systemFileSheetOpen) return; paused = true; void controller.stop().catch(() => {}); }
      else if (paused) { paused = false; void (async () => { if (await controller.stop()) reload(); else await controller.start(); })().catch((reason: unknown) => setLocalError(reason instanceof Error ? reason.message : '恢复互传失败')); }
    });
  }, [controller, nativeAvailable, injected, reload]);
  const run = (work: Promise<unknown>) => { void work.catch((reason: unknown) => setLocalError(reason instanceof Error ? reason.message : '操作未完成')); };
  /**
   * `TransferScreen.kt:204` `closePage = { if (localProgress == null) onBack() }` 配合
   * `TransferManager.kt:501` `cancel()` 首行 `if(state.value.phase==IMPORTING) return`：
   *   • `PREPARING` / `IMPORTING` —— 就是 Kotlin `localProgress` 覆盖的两段
   *     （`:179` 导出、`:489` 撤销、`:423` 自动备份、导入）。本机正在写盘/写库，不给离开通道。
   *   • `PICKING_FILE` / `SHARING_FILE` —— iOS 专有的**系统文件面板**阶段，Kotlin 侧同刻是
   *     `OpenDocument` / `ACTION_SEND` 拉起的系统 Activity（`TransferScreen.kt:195` / `:397`）。
   *     此时离开页面会把面板一起撕掉，故与 `controller.systemFileSheetOpen` 同一口径挡住。
   * 传输/配对阶段不在其列：Kotlin 那两段允许退出（前台服务继续跑），iOS 侧离开即
   * `controller.stop()`，属已登记的差距。
   */
  const canLeave = !(['PREPARING', 'PICKING_FILE', 'SHARING_FILE', 'IMPORTING'] as DeviceTransferState['phase'][]).includes(state.phase);
  const back = async () => { setLeaving(true); try { if (await controller?.stop()) reload(); else onBack(); } catch (reason) { setLocalError(reason instanceof Error ? reason.message : '暂时无法退出'); setLeaving(false); } };
  /**
   * `TransferManager.kt:500-511` `cancel()` 的 iOS 组合：`if(phase==IMPORTING) return` 之后
   * 取消本地决策、`task?.cancel()`、关掉 socket，然后删掉 `outgoing.json` / `incoming.json`
   * 与它们的半截缓存（下次打开不会再冒「上次传输尚未完成」）。
   *
   * 不能只调 `controller.forgetResume()`：它的首行是
   * `if (requiresReload || active || fileWork || exportWork || connecting) return;`，
   * 而这条取消行只在 `busy`（PREPARING/CONNECTING/TRANSFERRING/VERIFYING…）时出现 ——
   * 恰恰是 `active` / `connecting` / `exportWork` 非空的那几段，点了等于没点。
   * 所以顺序是「先 `stop()` 让在途任务真正落地（它内部会 await `active`/`connecting`），
   * 再 `forgetResume()` 清检查点」；`stop()` 报需要重载时按 `:204` 的规矩直接重载。
   */
  const cancelTransfer = async (): Promise<void> => {
    if (!controller) return;
    if (await controller.stop()) { reload(); return; }
    await controller.forgetResume();
  };
  const toggle = (category: TransferCategory) => setCategories((current) => current.includes(category) ? current.filter((value) => value !== category) : [...current, category]);
  const closePin = () => { setPinPurpose(null); setPin(''); setPinAgain(''); setPinError(''); };
  const openPin = (purpose: 'send' | 'receive') => { setPin(''); setPinAgain(''); setPinError(''); setPinPurpose(purpose); };
  /**
   * `TransferScreen.kt:506-565` 的 PIN 面板。`unlock = purpose == "send"`：
   * 发送侧只验一次（`backup.authorizeProtectedExport` → iOS `PrivacyService.verify`），
   * 接收侧两次输入必须一致再 `onEnablePrivacy(pin)`（`require(pin == pinAgain) { tr("两次 PIN 不一致") }`、
   * `check(onEnablePrivacy(pin)) { "PIN 设置失败" }`）。
   */
  const submitPin = async () => {
    if (pinBusy || pinPurpose === null) return;
    const service = getPrivacyService(); setPinBusy(true); setPinError('');
    try {
      if (pinPurpose === 'send') {
        if (!await service.verify(pin)) { setPinError(tr('验证失败')); return; }
        // `TransferScreen.kt:547` `selected = backup.authorizeProtectedExport(pin, selected)` 是**同步**授权：
        // pin 当场被吃掉，`ExportSelection.protectedAuthorized` 从此对整个会话为 true。
        // iOS 侧授权发生在 `prepare(selection, pin)`（`archiveExportRuntime.ts:19` 会再验一次），
        // 所以这一份 PIN 必须留到导出为止 —— 提前清空会让受保护导出必然报「隐私 PIN 不正确」。
        setAuthorizedPin(pin); setIncludeProtected(true); closePin();
      } else {
        if (pin !== pinAgain) { setPinError(tr('两次 PIN 不一致')); return; }
        if (!await service.enable(pin)) { setPinError(tr('PIN 设置失败')); return; }
        closePin();
      }
    } catch (reason) { setPinError(reason instanceof Error ? reason.message : tr('验证失败')); }
    finally { setPinBusy(false); }
  };
  const exportSelection = () => ({ categories, protectedAuthorized: includeProtected });  /**
   * `TransferManager.kt:231` `startSend(peer, selection)`：Android 是「选择 + 导出 + 连接」一次动作，
   * 页面没有独立的「准备发送」步骤。iOS 的 `prepare` / `sendTo` / `sharePrepared` 拆成两段，
   * 这里串起来，保证用户只点一次，且导出失败后不再发第二个请求。
   */
  const prepareThen = async (next: (pin?: string) => Promise<void>): Promise<void> => {
    if (!controller) return;
    /*
     * Kotlin 的 `selected.protectedAuthorized` 是**页面级**记忆：`authorizeProtectedExport` 之后
     * 整个会话里再导出几次都不用重输 PIN，只有用户主动「点击排除」才回退（`:354`）。
     * iOS 把授权下沉到 `prepare(selection, pin)`（`archiveExportRuntime.ts:19` 每次都会再验），
     * 所以这份 PIN 必须保留到会话失效为止，不能在第一次导出后就丢掉。
     * 「失效」的信号是快照上的 `prepared.requiresPin`：`controller.lockAuthorization()`（切后台、离开页面）
     * 会把它置 true —— 那一刻起旧 PIN 不再算数，直接从渲染期的快照算，不额外存一份状态。
     */
    const authorized = includeProtected && state.prepared?.requiresPin !== true && authorizedPin !== '' ? authorizedPin : undefined;
    await controller.prepare(exportSelection(), authorized);
    const snapshot = controller.getSnapshot();
    if (snapshot.prepared === null || snapshot.phase === 'FAILED') return;
    await next(authorized);
  };
  /**
   * `TransferScreen.kt:450-476` 的「整机迁移」二次确认：配对阶段走 `manager.confirm(true, REPLACE)`，
   * 导入阶段走 `importShared(REPLACE)`；受保护且本机无 PIN 时先开 PIN 面板（`:461-464`）。
   */
  const startImport = (next: TransferImportMode): void => {
    if (!controller) return;
    if (needsPin) { openPin('receive'); return; }
    if (state.localImport) controller.chooseImportMode(next);
    controller.import(true);
  };
  const confirmReplace = (): void => {
    setReplaceConfirm(false);
    if (pairing !== null) { controller?.pair(true, 'REPLACE'); return; }
    startImport('REPLACE');
  };
  const restoreSnapshot = async () => {
    if (!undoInfo || undoBusy) return; setUndoBusy(true); setLocalError('');
    try { await controller?.stop(); await undo.restore(undoInfo.snapshotId, undoPin); setUndoPin(''); reload(); }
    catch (reason) { setUndoPin(''); setUndoBusy(false); if (reason instanceof NativeUndoPendingError) reload(); else setLocalError(reason instanceof Error ? reason.message : '恢复快照失败'); }
  };
  /**
   * `TransferScreen.kt:691` `val percentage by remember { derivedStateOf { (fraction * 100).toInt() } }`，
   * `fraction`（`TransferModels.kt:30`）= `completed/total` 再 `coerceIn(0f, 1f)`。
   * `Float.toInt()` 是**截断**，不是四舍五入：2/3 在 Android 上是 66%，`Math.round` 会给 67%。
   * 这里跟原文一样截断并夹到 0–100。
   */
  const percent = state.progress && state.progress.total > 0 ? Math.min(100, Math.max(0, Math.floor(state.progress.completed / state.progress.total * 100))) : 0;
  const previewCounts = state.preview?.counts ?? {}, previewTotal = Object.values(previewCounts).reduce((sum, count) => sum + count, 0);
  /**
   * 错误面分两级，**不是同一个面板**（对齐 `TransferScreen.kt` 的两条独立通道）：
   *   ① 传输本身失败 → `state.phase == FAILED` 时 `state.message` 落在阶段卡里（Kotlin `activeState.message`
   *      只在 `CONNECTING/FAILED/WAITING_TO_RESUME/RECEIVED` 显示），配「继续传输 / 取消本次任务」；
   *   ② 本机操作失败（导出、打开文件、分享、恢复快照、退出、PIN）→ `localError`，走独立的
   *      「操作提示」面板（`TransferScreen.kt:444-449`），**与配对/接收/确认面板并存**：
   *      Kotlin 里 `localError` 是 `TransferSheet`，`pinPurpose` / `replaceConfirm` / `showUndo` 各自也是
   *      独立 sheet，两者会同时显示。早期实现把 `localError` 塞进同一个 `dialogBody` 链的首位，
   *      于是任何本机失败都会把用户正在看的配对码或「已识别的内容」顶掉 —— 这里拆成两个面板。
   */
  const dialogBody: ReactNode = pinPurpose !== null ? <>
    <h2 id="transfer-dialog-title">{pinPurpose === 'send' ? tr('解锁受保护内容') : tr('设置本机隐私 PIN')}</h2>
    <p>{pinPurpose === 'send' ? tr('验证本机 6 位 PIN 后，受保护内容才会加入本次发送。') : tr('受保护内容需要本机独立的 6 位 PIN。发送机的 PIN 不会迁移。')}</p>
    <label className="transfer-field">{tr('6 位 PIN')}<input aria-label={tr('6 位 PIN')} type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} disabled={pinBusy} onChange={(event) => { setPin(pinDigits(event.currentTarget.value)); setPinError(''); }} /></label>
    {pinPurpose === 'receive' && <label className="transfer-field">{tr('再次输入 PIN')}<input aria-label={tr('再次输入 PIN')} type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pinAgain} disabled={pinBusy} onChange={(event) => { setPinAgain(pinDigits(event.currentTarget.value)); setPinError(''); }} /></label>}
    {pinError !== '' && <p className="transfer-error" role="alert">{pinError}</p>}
    <div className="transfer-actions">
      {/* `TransferScreen.kt:539` `enabled = !pinBusy && pin.length == 6 && (unlock || pinAgain.length == 6)` */}
      <AppButton onClick={() => run(submitPin())} disabled={pinBusy || pin.length !== 6 || (pinPurpose === 'receive' && pinAgain.length !== 6)}>{pinBusy ? tr('正在验证…') : tr('确认')}</AppButton>
      <AppButton variant="secondary" onClick={closePin} disabled={pinBusy}>{tr('取消')}</AppButton>
    </div>
  </> : replaceConfirm ? <>
    <h2 id="transfer-dialog-title">{tr('确认整机迁移')}</h2>
    <p>{tr('将替换所选类别的本机内容，并暂停下载。替换书籍时也会替换其关联的标注与阅读记录。迁移前会保存回退快照。')}</p>
    <div className="transfer-actions">
      <AppButton variant="destructive" onClick={confirmReplace}>{tr('确认迁移')}</AppButton>
      <AppButton variant="secondary" onClick={() => setReplaceConfirm(false)}>{tr('取消')}</AppButton>
    </div>
  </> : undoConfirm ? <>
    <h2 id="transfer-dialog-title">{tr('撤销整机迁移')}</h2>
    <p>{tr('将恢复最近一次整机迁移前保存的快照，并重新打开应用。')}</p>
    {undoInfo?.needsPin && <label className="transfer-field">{tr('6 位 PIN')}<input aria-label="撤销整机迁移的隐私 PIN" type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={undoPin} onChange={(event) => setUndoPin(pinDigits(event.currentTarget.value))} disabled={undoBusy} /></label>}
    <div className="transfer-actions">
      {/* `TransferScreen.kt:486` `if (backup.hasMigrationUndo() && !manager.state.value.busy)` —— 忙碌时根本不执行，
          这里提前反映成禁用态，而不是点了没反应。PIN 只在 `needsPin`（本机已开隐私保护）时出现，
          且必须满 6 位才可确认（`TransferScreen.kt:539` 同一条 `pin.length == 6` 规则）。 */}
      <AppButton variant="destructive" disabled={undoBusy || busy || leaving || (undoInfo?.needsPin === true && undoPin.length !== 6)} onClick={() => run(restoreSnapshot())}>{tr('确认撤销')}</AppButton>
      <AppButton variant="secondary" disabled={undoBusy} onClick={() => { setUndoConfirm(false); setUndoPin(''); }}>{tr('取消')}</AppButton>
    </div>
  </> : pairing !== null ? <>
    {/* `TransferScreen.kt:245-253`：`两台设备显示相同的校验码` / 分组校验码 / 设备名 / 三个动作。 */}
    <h2 id="transfer-dialog-title">{tr('两台设备显示相同的校验码')}</h2>
    <strong className="transfer-code">{groupedCode(pairing.code)}</strong>
    <p>{pairing.peer.name}</p>
    <Warnings values={state.preview?.warnings ?? []} />
    <div className="transfer-actions">
      {/* `TransferScreen.kt:251` `if(state.incoming)tr("校验码一致，合并接收") else … tr("校验码一致，发送")` */}
      <AppButton onClick={() => controller?.pair(true, 'MERGE')}>{pairing.incoming ? tr('校验码一致，合并接收') : tr('校验码一致，发送')}</AppButton>
      {pairing.incoming && <AppButton variant="secondary" onClick={() => setReplaceConfirm(true)}>{tr('整机迁移，替换所选数据')}</AppButton>}
      {/* `TransferScreen.kt:253` `PullOutTextButton(onClick={manager.confirm(false)}) {Text(tr("取消"))}` */}
      <AppButton variant="tertiary" onClick={() => controller?.pair(false, 'MERGE')}>{tr('取消')}</AppButton>
    </div>
  </> : pendingImport ? <>
    {/* `TransferScreen.kt:256-289` RECEIVED 卡片：「已识别的内容」+ `summary(preview)` +
        合并说明 + 警告 + 合并 / 整机迁移 / 取消恢复。
        `summary()`（`:698`）只有两段：`X 本书 · Y 项收藏` 与 `N 条数据 · 解包约 Z`；
        Kotlin **没有**在这里列类别名，所以这里也不列 —— 替换范围只在 `:453` 的面板里出现。 */}
    <h2 id="transfer-dialog-title">{tr('已识别的内容')}</h2>
    <p>{state.preview === null ? tr('正在检查内容') : `${previewCounts.books ?? 0} 本书 · ${previewCounts.favorites ?? 0} 项收藏`}</p>
    {state.preview !== null && <p>{`${previewTotal} 条数据 · 解包约 ${bytes(state.preview.expandedBytes)}`}</p>}
    {/* `TransferScreen.kt:262` —— 这张卡片的正文**恒为合并说明**；替换范围只在
        二次确认面板（`:453`）里出现，不要用 importMode 切换这里的文案。 */}
    <p>{tr('合并会保留本机已有内容。替换所选数据需要再次确认。')}</p>
    <Warnings values={state.preview?.warnings ?? []} />
    <div className="transfer-actions">
      <AppButton onClick={() => startImport('MERGE')}>{needsPin ? tr('先设置本机隐私保护') : tr('合并到本机')}</AppButton>
      <AppButton variant="secondary" onClick={() => setReplaceConfirm(true)}>{tr('整机迁移，替换所选数据')}</AppButton>
      <AppButton variant="tertiary" onClick={() => controller?.import(false)}>{tr('取消恢复')}</AppButton>
    </div>
  </> : null;
  /** `TransferScreen.kt:444-449` 的独立面板：只装本机操作错误，不参与上面那条阶段面板链。 */
  const errorBody: ReactNode = localError !== '' ? <>
    <h2 id="transfer-error-title">{tr('操作提示')}</h2>
    <p className="transfer-error" role="alert">{localError}</p>
    <div className="transfer-actions"><AppButton onClick={() => setLocalError('')}>{tr('知道了')}</AppButton></div>
  </> : null;
  const modal = dialogBody !== null || errorBody !== null;
  // 两个面板并存时焦点给阶段面板（用户正在看的那个）；只有本机错误时给错误面板。
  useEffect(() => { if (modal) (dialog.current ?? errorDialog.current)?.focus({ preventScroll: true }); }, [modal]);
  return <section className="device-transfer-page" aria-label={tr('设备互传')}>
    {/* `GlassManagementTopBar.kt:90` `AppIconButton(Icons.AutoMirrored.Filled.ArrowBack, tr("返回"), onClick = onBack)`；
        `TransferScreen.kt:214` 的副标题原文是 `SYSTEM / DATA TRANSFER`（顶层 `:215` 另有「传输记录」动作，
        iOS 的 `DeviceTransferController` 没有 `history()`，见差距）。 */}
    <TabScreenHeader title={tr('设备互传')} subtitle="SYSTEM / DATA TRANSFER" leading={<button type="button" className="transfer-back" aria-label={tr('返回')} disabled={leaving || undoBusy || !canLeave} onClick={() => run(back())}>‹</button>} />
    <main className="transfer-content" inert={modal}>
      {/* `TransferScreen.kt:224-242` hero：`WenkuMorphText(activeState.phase.label, …, morphOnChange = motion)` + 进度。 */}
      <GlassCard>
        <h2 role="status" aria-live="polite"><WenkuMorphText text={leaving ? tr('正在结束当前操作') : tr(labels[state.phase])} /></h2>
        {pairing !== null && <p>{pairing.peer.name}</p>}
        {heroMessagePhases.includes(state.phase) && state.error !== '' && (state.phase === 'FAILED'
          ? <p className="transfer-error" role="alert">{state.error}</p>
          : <p>{state.error}</p>)}
        {state.progress && state.progress.total > 0 && <>
          <progress aria-label="迁移进度" max={100} value={percent} />
          {/* `TransferScreen.kt:690-694`：`"$percentage%"` 只在 `progress.totalBytes > 0 && phase != COMPLETED`
              时画在插画上（完成卡片里没有百分比）。
              `TransferScreen.kt:238`：`if(phase==IMPORTING)"${completed} / ${total} 项数据" else "${bytes(completed)} / ${bytes(total)}"`。 */}
          {state.phase !== 'COMPLETED' && <p>{`${percent}%`}</p>}
          <p>{state.phase === 'IMPORTING' ? `${state.progress.completed} / ${state.progress.total} 项数据` : `${bytes(state.progress.completed)} / ${bytes(state.progress.total)}`}</p>
        </>}
      </GlassCard>
      {!available ? <GlassCard><p role="status">附近设备互传需要安装后的 iOS 应用和本地网络权限。</p></GlassCard> : <>
        {state.phase === 'COMPLETED' && <GlassCard>
          {/* `TransferScreen.kt:290-297` 结果卡片。原版这张卡**没有标题**：`已完成` 只由 hero 的
              `WenkuMorphText(activeState.phase.label)`（`:228`）说一次，卡片正文直接从
              `新增 N 项 · 合并 N 项 · 跳过 N 项` 起。这里不再重复一个 `<h2>已完成</h2>`。
              （`:293` 的 `if(!state.incoming) "对方已收到 ✓   对方已导入 ✓"` 需要 peer 回执位，
              iOS 快照里没有 `incoming`/`peerReceived`/`peerImported` —— 见交付说明的「差距」。） */}
          {state.result && <p>新增 {state.result.added} 项 · 合并 {state.result.merged} 项 · 跳过 {state.result.skipped} 项</p>}
          <Warnings values={state.warnings} />
          <div className="transfer-actions">
            {/* `TransferScreen.kt:295` `WenkuTextButton(text=if(manager.needsRestart())"完成并重新打开" else tr("完成"), onClick={if(manager.needsRestart())restart()else {manager.reset();sending=false}})`
                —— 普通完成分支除了 `manager.reset()` 还要把 `sending` 落回 false（`:150` 的 `rememberSaveable`），
                否则「可发送到」整块会一直挂在已完成的页面上。 */}
            <AppButton disabled={leaving || !controller} onClick={() => {
              if (!controller) return;
              if (state.requiresReload) { run(back()); return; }
              setSending(false); run(controller.restart());
            }}>{state.requiresReload ? tr('完成并重新打开') : tr('完成')}</AppButton>
          </div>
        </GlassCard>}
        {state.phase === 'FAILED' && <GlassCard>
          {/* `TransferScreen.kt:298-304` 重试卡片只在 `phase in {WAITING_TO_RESUME, FAILED}` 出现；
              iOS 没有 `WAITING_TO_RESUME`，所以只有 `FAILED`。`requiresReload` 不是 Kotlin 的阶段，
              它落在 `:290-297` 的结果卡片里（`完成并重新打开`），不在这里另起一张「传输未完成」。
              `改用附近直连` 需要 `peer.p2pAddress`，iOS 状态里没有该字段。 */}
          <h2>{tr('传输未完成')}</h2>
          <div className="transfer-actions">
            <AppButton disabled={leaving || !controller} onClick={() => { if (controller) run(controller.restart()); }}>{tr('继续传输')}</AppButton>
            <AppButton variant="secondary" disabled={leaving || !controller} onClick={() => { if (controller) run(controller.forgetResume()); }}>{tr('取消本次任务')}</AppButton>
          </div>
        </GlassCard>}
        {entry && <>
          {/* `TransferScreen.kt:306-311` 发送 / 接收（`discover()` 与「接收数据」都只做 `manager.enable(true); manager.scan()`） */}
          <div className="transfer-actions">
            <AppButton disabled={!controller || leaving} onClick={() => { setSending(true); if (controller) run(controller.start()); }}>{tr('发送数据')}</AppButton>
            <AppButton variant="secondary" disabled={!controller || leaving} onClick={() => { setSending(false); if (controller) run(controller.start()); }}>{tr('接收数据')}</AppButton>
          </div>
          <GlassCard>
            {/* `TransferScreen.kt:312-356` 传输内容 */}
            <h2>{tr('传输内容')}</h2>
            <div className="transfer-actions">
              {/* `TransferScreen.kt:316-321` `if (showDetails) tr("收起") else if (全部) tr("全部 · 调整") else tr("调整")` */}
              <AppButton variant="tertiary" size="sm" disabled={leaving} onClick={() => setShowCategories((value) => !value)}>
                {showCategories ? tr('收起') : categories.length === TRANSFER_CATEGORIES.length ? tr('全部 · 调整') : tr('调整')}
              </AppButton>
            </div>
            {showCategories && <fieldset className="transfer-categories" disabled={busy || leaving || !controller}><legend className="sr-only">迁移类别</legend>
              {TRANSFER_CATEGORIES.map((category) => <label key={category}><input type="checkbox" checked={categories.includes(category)} onChange={() => toggle(category)} /><span>{transferCategoryLabel(category)}</span></label>)}
            </fieldset>}
            {/* `TransferScreen.kt:352` `"已选 ${size} 类 · "+"${books} 本书 · ${favorites} 项收藏 · 内容约 ${bytes(...)}"` */}
            {/* `TransferScreen.kt:352` —— `"已选 ${size} 类 · " + (estimate?.let { "…" } ?: "正在计算数量与体积…")`：
                估算段**恒在**，没有 prepared 时落的也是 Kotlin 那句「正在计算数量与体积…」，不是空串。 */}
            <p className="transfer-summary">已选 {categories.length} 类 · {state.prepared ? `${state.prepared.counts.books ?? 0} 本书 · ${state.prepared.counts.favorites ?? 0} 项收藏 · 内容约 ${bytes(state.prepared.size)}` : tr('正在计算数量与体积…')}</p>
            {/* `TransferManager.kt:131` `change(WAITING_TO_RESUME,"上次传输尚未完成，点击继续")` */}
            {state.prepared?.resumed === true && <>
              <p>{tr('上次传输尚未完成，点击继续')}</p>
              {/* `TransferScreen.kt:302` `PullOutTextButton(onClick={manager.cancel()}) {Text(tr("取消本次任务"))}` */}
              <div className="transfer-actions"><AppButton variant="secondary" size="sm" disabled={busy || leaving || !controller} onClick={() => { if (controller) run(controller.forgetResume()); }}>{tr('取消本次任务')}</AppButton></div>
            </>}
            <Warnings values={state.prepared?.warnings ?? []} />
            {/* `TransferScreen.kt:354` `if(PrivacyManager(context).hasPin())` 的受保护内容开关 */}
            {privacy.hasPin && <div className="transfer-actions">
              {/* `:354` `if(selected.protectedAuthorized) selected=selected.copy(protectedAuthorized=false) else {pin="";pinPurpose="send"}` */}
              <AppButton variant="secondary" size="sm" disabled={busy || leaving} onClick={() => { if (includeProtected) { setIncludeProtected(false); setAuthorizedPin(''); } else openPin('send'); }}>
                {includeProtected ? tr('已解锁受保护内容 · 点击排除') : tr('解锁并加入受保护内容')}
              </AppButton>
            </div>}
          </GlassCard>
          {sending && <GlassCard>
            {/* `TransferScreen.kt:357-379` `可发送到` / 设备卡 / `重新发现设备` */}
            <h2>{tr('可发送到')}</h2>
            {!state.peers.length ? <p>{tr('未发现设备。请打开对方的设备互传，或连接同一 Wi-Fi / 热点。')}</p> : <ul className="transfer-peers">{state.peers.map((peer) => <li key={peer.id}>
              {/* `TransferScreen.kt:362-364` `onClick = if (selected.categories.isNotEmpty()) { manager.startSend(peer, selected) } else null` */}
              <AppButton variant="secondary" fullWidth disabled={!controller || busy || leaving || !categories.length} onClick={() => run(prepareThen((authorized) => controller!.sendTo(peer.id, authorized)))}>{peer.name}</AppButton>
            </li>)}</ul>}
            <div className="transfer-actions"><AppButton variant="tertiary" size="sm" disabled={!controller || busy || leaving} onClick={() => { if (controller) run(controller.start()); }}>{tr('重新发现设备')}</AppButton></div>
          </GlassCard>}
          <GlassCard>
            {/* `TransferScreen.kt:388-403` 备份与分享文件 */}
            <h2>{tr('备份与分享文件')}</h2>
            <p>{tr('将所选书籍、阅读记录和偏好保存为 Ciallo 备份。打开已有文件后可先查看内容。')}</p>
            <div className="transfer-actions">
              {/* `TransferScreen.kt:392` `enabled=selected.categories.isNotEmpty()` */}
              <AppButton disabled={!controller || busy || leaving || !categories.length} onClick={() => run(prepareThen((authorized) => controller!.sharePrepared(authorized)))}>{tr('分享数据包')}</AppButton>
              {/* `TransferScreen.kt:401` `打开已有备份或分享文件` */}
              <AppButton variant="secondary" disabled={!controller || busy || leaving} onClick={() => { if (controller) run(controller.openFile()); }}>{tr('打开已有备份或分享文件')}</AppButton>
              {/* `TransferScreen.kt:402` `if (backup.hasMigrationUndo()) WenkuTextButton(tr("撤销最近一次整机迁移"))` */}
              {undoInfo && <AppButton variant="tertiary" disabled={busy || leaving} onClick={() => { setUndoConfirm(true); setLocalError(''); }}>{tr('撤销最近一次整机迁移')}</AppButton>}
            </div>
          </GlassCard>
        </>}
        {/* `TransferScreen.kt:433-438`：`state.busy && state.phase != AWAITING_CONFIRMATION` 时出现，
            且 `if(state.phase!=TransferPhase.IMPORTING)` 才有 `manager.cancel()` —— 导入阶段连取消都没有。
            同排的「收起，后台继续」不移植：Kotlin 靠前台服务让页面收起后继续跑，
            iOS 没有后台互传服务，离开页面即 `controller.stop()`（见交付说明的「差距」）。
            `!state.requiresReload`：iOS 用 `requiresReload` 表示「已提交、必须重新载入」，那不是 Kotlin 的阶段。 */}
        {busy && state.phase !== 'AWAITING_CONFIRMATION' && !importing && !state.requiresReload && <div className="transfer-actions">
          {/* `TransferScreen.kt:436` `PullOutTextButton(onClick={manager.cancel()}) {Text(tr("取消传输"))}`
              —— 这一行只在 `busy` 里出现，所以在途任务必须真的被掐断（见 `cancelTransfer` 的注释）。 */}
          <AppButton variant="secondary" disabled={leaving || !controller} onClick={() => run(cancelTransfer())}>{tr('取消传输')}</AppButton>
        </div>}
      </>}
    </main>
    {modal && <div className="transfer-modal">
      {/* 阶段面板链（PIN / 整机迁移确认 / 撤销 / 配对码 / 已识别的内容） */}
      {dialogBody !== null && <div className="transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-dialog-title" tabIndex={-1} ref={dialog} onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (pinPurpose !== null) { if (!pinBusy) closePin(); }
          else if (replaceConfirm) setReplaceConfirm(false);
          else if (undoConfirm) { if (!undoBusy) { setUndoConfirm(false); setUndoPin(''); } }
          else if (pairing !== null) controller?.pair(false, 'MERGE');
          else if (pendingImport) controller?.import(false);
        }
        if (event.key === 'Tab') { const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')], first = controls[0], last = controls.at(-1); if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
      }}>{dialogBody}</div>}
      {/* `TransferScreen.kt:444-449`「操作提示」：与本机操作错误一一对应，独立于上面那条链。 */}
      {errorBody !== null && <div className="transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-error-title" tabIndex={-1} ref={errorDialog} onKeyDown={(event) => {
        if (event.key === 'Escape') setLocalError('');
        if (event.key === 'Tab') { const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')], first = controls[0], last = controls.at(-1); if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }
      }}>{errorBody}</div>}
    </div>}
  </section>;
}
function Warnings({ values }: { values: readonly string[] }) { return <>{values.slice(0, 20).map((warning, index) => <p key={index}>{warning}</p>)}{values.length > 20 && <p>另有 {values.length - 20} 条提示。</p>}</>; }
