/**
 * 自动备份的端到端接线 —— 把 `@core/backup/autoBackup` 的两个注入缝（归档端口、落点目录）
 * 接到 iOS 现有的原生归档运行时上。
 *
 * ## 为什么放在 `src/platform/` 而不是 `src/platform/ios-native/`
 *
 * 调用方是 `src/ui/pages/SettingsPage.tsx` 与 `src/App.tsx`，两边都只认 `getPlatformKind()`
 * 的**结果**，不该在 UI 层写死 `@platform/ios-native/*`（iOS 专用模块会把 WKWebView 里不存在的
 * `@capacitor/*` 插件一路拽进浏览器构建）。所以本文件是平台无关门面：默认实现按
 * `getPlatformKind() === 'ios-native'` 才动态 `import()` 原生归档运行时；浏览器/测试下
 * 要么走注入的假端口，要么**显式抛错**（见下「不静默」）。
 *
 * ## Android 权威（只读对照）
 *
 * | Kotlin | 本文件 |
 * |---|---|
 * | `MainViewModel.kt` L552 `autoBackup by lazy { AutoBackup(application, backupManager) }` | `getAutoBackupRuntime()` 单例 |
 * | `MainViewModel.kt` L479-481 `launchStartupTask("auto-backup") { offerRestoreIfNeeded() }` —— **唯一的自动触发点** | `App.tsx` 启动水合完成后的 `runAutoBackupIfDue()` |
 * | `MainViewModel.kt` L828-837 `offerRestoreIfNeeded()`：`runCatching { runIfDue() }` → `shouldOfferRestore()` → `latest()` → `markRestoreOffered()` | `runIfDue()` / `shouldOfferRestore()` / `latest()` / `markRestoreOffered()`（调用点在 `App.tsx`） |
 * | `MainViewModel.kt` L845-861 `acceptRestore()`：`autoBackup.restore(snapshot.name)` | `restoreSnapshot(snapshot)` |
 * | `TransferScreen.kt` L186-193 `AutoBackupStore(context)` + `AutoBackup(context, backup)`；`pickAutoFolder` 成功即 `autoStore.enabled = true` | `attachFolder()` / `attachDefaultFolder()` |
 * | `TransferScreen.kt` L404-431 开关写 `autoStore.enabled`、`立即备份` 走 `autoBackup.backupNow()` | `setEnabled()` / `backupNow()` |
 * | `BackupManager.exportArchive(target, ExportSelection())`（`BackupManager.kt` L29-34） | `createNativeAutoBackupArchivePort().exportArchive` = 全部分类 + `protectedAuthorized=false` |
 * | `BackupManager.importArchive(target, ImportMode.REPLACE)`（L41-64） | `importArchive(target, 'REPLACE')` = `importNativeArchive(..., 'REPLACE', signal, progress)` |
 *
 * ## 触发规则：on launch（Kotlin 唯一触发点）+ 12h 间隔，**没有** on exit、没有定时器
 *
 * Kotlin 只在 `MainViewModel.init` 的启动任务里跑一次 `runIfDue()`（L479-481）；`isDue`
 * 自己用 `now - lastSuccessAt >= INTERVAL_MS`（`AutoBackupStore.kt:173-174`，12h）节流。
 * 全仓没有 `ON_STOP` / `onDestroy` / `onTerminate` 里的 `autoBackup` 调用，也没有
 * `WorkManager` / `AlarmManager` / `setPeriodic` 参与的周期任务 —— 所以定时器
 * 与「退出时备份」都不该出现在这边（`tests/unit/autoBackupKotlinParity.test.ts` 锁住）。
 *
 * **已知差异（比 Kotlin 更积极，不是等价）**：iOS 在 `App.tsx` 的
 * `appLifecycle.subscribe` 里对**回前台**也补跑一次 `runIfDue()`。Android 的
 * `MainViewModel` 在 Activity 回到前台时**不会**重跑 `init`（ViewModel 跨配置/前后台存活），
 * 所以同一进程内「后台放 13 小时再回前台」：iOS 会备份，Android 要等到下一次冷启动。
 * 差异被 12h 节流限制在「每 12 小时最多多一份」，恢复点与 `prune()` 的语义不受影响；
 * 但它是**真实**的可观测差异，已在本轮报告里登记为缺口（`docs/PARITY_EXCEPTIONS.md`
 * 尚无对应行 —— 该文件不在本模块的改动范围内）。
 *
 * ## 目录：iOS 没有 SAF
 *
 * Kotlin 让用户选一棵 SAF 目录树并把 `content://…` 存进 SharedPreferences；iOS 没有等价物
 * （`autoBackupStore.ts` 文件头「落点差异 1」已登记）。这里固定用应用私有目录
 * `backups/auto`（`FileSystemApi` 的根，iOS = `Directory.Data` = App 的 Documents），
 * 好处是**卸载重装不会被系统清掉用户授权**，代价是重装后备份随沙盒一起消失 ——
 * 那属于「换机迁移」的范畴，由 `设备互传` / 导出备份负责。
 *
 * 临时文件放在 `backups/auto-tmp`，与备份目录分开：`AutoBackupStore.snapshots()` 会把
 * 目录里所有 `ciallo-auto-*.zip` 当备份，临时文件同目录会和 `prune()` 打架。
 *
 * ## 归档适配器的两个硬约束（来自原生插件，不是自己加的限制）
 *
 * 1. `ReaderTransferArchivePlugin.extract()` 只接受 `transfer/…` 前缀（Swift L113
 *    `guard path.hasPrefix("transfer/")`），所以恢复时先把备份拷成
 *    `transfer/<新 sessionId>.incoming` 再 `inspect()`；导入结束后删掉这份拷贝。
 * 2. `pack()` 只会产出 `transfer/<sessionId>.outgoing`（Swift L108），所以导出后要把
 *    这份文件搬到 `AutoBackup` 给的 `target`（`backups/auto-tmp/auto_backup_<n>.zip`），
 *    再让 `AutoBackupStore.write()` 按 Kotlin L81-91 的语义写进备份目录。
 *
 * ## 不静默
 *
 * 浏览器 / 非原生构建下没有 `ReaderTransferArchive` 插件。此时 `createNativeAutoBackupArchivePort()`
 * 产出的端口**一用就抛** `AUTO_BACKUP_NATIVE_UNAVAILABLE`，由 `backupNow()` 折成
 * `Outcome(false, message)` 显示在设置卡片上 —— 绝不返回「成功」假象。
 *
 * ## 适配器不许抢 `AutoBackup` 的分支（两条，均以 Kotlin 为准）
 *
 * 1. **空产物**：`AutoBackup.kt:60` 的 `if (temp.length() <= 0L)` 是唯一的空备份闸门，
 *    返回 `Outcome(false, "备份内容为空，已保留上一份")`，且**不写** `lastResult`。适配器
 *    以前在这里 `requireTransfer(bytes.length > 0, …)` 抛错，结果是落进 L69-72 的 `catch`
 *    —— 文案变成自己的、`lastResult` 被写脏，多出一条 Kotlin 没有的错误路径。现在空文件
 *    照常搬过去，交给 `AutoBackup` 判。
 * 2. **取消**：`AutoBackup.kt:70` 是 `if (e is CancellationException) throw e`，调用方
 *    （`TransferScreen.kt:427`）也只把非取消异常折进 `localError`。所以
 *    {@link AutoBackupRuntime.backupNow} 对 `AbortError` / 已 abort 的 signal **原样重抛**，
 *    不折成 `Outcome(false, …)`。
 */

import { AutoBackup, type AutoBackupArchivePort, type AutoBackupOutcome } from '@core/backup/autoBackup';
import { AutoBackupStore, type AutoBackupSnapshot } from '@core/backup/autoBackupStore';
import { SettingsRepository } from '@core/settings/settingsRepository';
import type { ArchiveImportResult } from '@core/transfer/archiveImporter';
import { TRANSFER_CATEGORIES } from '@core/transfer/portableFormat';
import { requireTransfer, transferHash, TRANSFER_MAX_BYTES } from '@core/transfer/transferWire';
import { bytesToHex } from '@noble/hashes/utils.js';
import { acquireSettingsStageReceipt, releaseSettingsStageReceipt } from './ios-native/settingsStageReceipt';
import type { FileSystemApi, SQLiteDatabase } from '@platform/interfaces';
import { getPlatform, getPlatformKind, type PlatformBundle } from '@platform/index';

/** 应用私有备份目录（iOS 无 SAF，见文件头「目录」）。 */
export const AUTO_BACKUP_FOLDER = 'backups/auto';
/** 导出临时文件目录（Kotlin `context.filesDir` 的等价物）。 */
export const AUTO_BACKUP_TEMP_DIR = 'backups/auto-tmp';
/** 卡片上显示的目录名（Kotlin `treeLabel()` 的 `COLUMN_DISPLAY_NAME`）。 */
export const AUTO_BACKUP_FOLDER_LABEL = '应用备份目录';
/** 原生归档端口不可用时的显式失败文案。 */
export const AUTO_BACKUP_NATIVE_UNAVAILABLE = '当前平台没有原生归档端口，无法自动备份';

/**
 * `AutoBackupArchivePort` 的加宽版：`AutoBackup` 传递取消信号，额外的
 * `progress` 是给调用方（恢复对话框）用的，不改变 `AutoBackup` 的语义。
 */
export interface AutoBackupArchivePortEx extends AutoBackupArchivePort {
  exportArchive(target: string, signal?: AbortSignal): Promise<void>;
  importArchive(
    target: string,
    mode: 'REPLACE',
    signal?: AbortSignal,
    progress?: (completed: number, total: number) => void,
  ): Promise<ArchiveImportResult>;
}

export interface AutoBackupRuntimeOptions {
  readonly db: Pick<SQLiteDatabase, 'query'>;
  readonly fs: FileSystemApi;
  readonly settings: SettingsRepository;
  readonly archive: AutoBackupArchivePort;
  readonly now?: () => number;
  readonly nanoTime?: () => number;
  readonly tempDir?: string;
}

/** 设置卡片需要的全部只读状态（一次 `Promise.all` 取齐）。 */
export interface AutoBackupCardState {
  readonly enabled: boolean;
  readonly label: string | null;
  readonly lastResult: string | null;
  readonly lastSuccessAt: number;
  readonly latest: AutoBackupSnapshot | null;
  readonly restorable: boolean;
}

/** 已经提醒过 ≠ 不能手动恢复。只在能明确确认空书架时允许覆盖。 */
async function shelfIsEmpty(db: AutoBackupRuntimeOptions['db']): Promise<boolean> {
  const rows = await db.query<{ count: number }>('SELECT COUNT(*) FROM "books"');
  return rows[0]?.count === 0;
}

async function requireEmptyShelf(db: AutoBackupRuntimeOptions['db']): Promise<void> {
  requireTransfer(await shelfIsEmpty(db), '书架不为空或状态已变化，已取消自动恢复');
}

/** Kotlin `e.message ?: "备份失败"`。 */
function messageOf(error: unknown, fallback = '备份失败'): string {
  if (error instanceof Error && error.message !== '') return error.message;
  if (typeof error === 'string' && error !== '') return error;
  return fallback;
}

/**
 * 自动备份的运行时门面：`AutoBackup`（Kotlin 的 `AutoBackup`）+ `AutoBackupStore`
 * （Kotlin 的 `AutoBackupStore`）一起暴露，UI 不用自己建它们。
 */
export class AutoBackupRuntime {
  readonly auto: AutoBackup;
  readonly store: AutoBackupStore;
  /**
   * 正在跑的自动触发（`runIfDue`）。见 {@link runIfDue} —— iOS 有两个触发点，
   * 同一毫秒内并发到达时第二个直接搭第一个的车，不再重复写一份。
   */
  private pendingAutoRun: Promise<AutoBackupOutcome | null> | null = null;

  private readonly db: AutoBackupRuntimeOptions['db'];

  constructor(options: AutoBackupRuntimeOptions) {
    this.db = options.db;
    this.store = new AutoBackupStore(options.fs, options.settings);
    // 在拿到备份锁、核对快照之后重查；用户等待确认时可能已有其他导入完成。
    const archive: AutoBackupArchivePort = {
      readsSnapshotInPlace: options.archive.readsSnapshotInPlace === true,
      exportArchive: (target, signal) => options.archive.exportArchive(target, signal),
      importArchive: async (target, mode, signal) => {
        await requireEmptyShelf(this.db);
        return options.archive.importArchive(target, mode, signal);
      },
    };
    this.auto = new AutoBackup(options.db, options.fs, archive, this.store, {
      ...(options.now ? { now: options.now } : {}),
      ...(options.nanoTime ? { nanoTime: options.nanoTime } : {}),
      tempDir: options.tempDir ?? AUTO_BACKUP_TEMP_DIR,
    });
  }

  enabled(): Promise<boolean> {
    return this.auto.enabled();
  }

  setEnabled(value: boolean): Promise<void> {
    return this.auto.enable(value);
  }

  lastSuccessAt(): Promise<number> {
    return this.auto.lastSuccessAt();
  }

  lastResult(): Promise<string | null> {
    return this.auto.lastResult();
  }

  /** 备份目录的**显示名**：默认私有目录显示为「应用备份目录」。 */
  async treeLabel(): Promise<string | null> {
    const label = await this.auto.treeLabel();
    if (label === null) return null;
    return label === (AUTO_BACKUP_FOLDER.split('/').pop() ?? '') ? AUTO_BACKUP_FOLDER_LABEL : label;
  }

  /** 原始目录路径（`AutoBackupStore.tree()`）。 */
  folder(): Promise<string | null> {
    return this.store.tree();
  }

  hasFolder(): Promise<boolean> {
    return this.auto.hasFolder();
  }

  latest(): Promise<AutoBackupSnapshot | null> {
    return this.auto.latest();
  }

  snapshots(): Promise<AutoBackupSnapshot[]> {
    return this.store.snapshots();
  }

  /** Kotlin `pickAutoFolder` 成功分支：挂上目录就当作用户同意自动备份。 */
  async attachDefaultFolder(): Promise<boolean> {
    return this.auto.attachFolder(AUTO_BACKUP_FOLDER);
  }

  /** 「重置目录」—— 先解绑再挂回默认私有目录（`detachTree()` + `attachFolder()`）。 */
  async resetFolder(): Promise<boolean> {
    await this.store.detachTree();
    return this.attachDefaultFolder();
  }

  /**
   * Kotlin L42-50。**故意不吞异常**：启动/回前台那两处调用点用 `runCatching` 语义
   * 捕获（`App.tsx` 的 `runAutoBackupIfDue`），这里再吞一次会让「失败」无从观测。
   *
   * ## 为什么这里要串行化（Kotlin 不需要，iOS 需要）
   *
   * Kotlin 全仓只有**一处** `runIfDue()` 调用（`MainViewModel.kt:829`，启动任务里），
   * 天然不会并发。iOS 有**两处**：启动水合之后（`App.tsx` 的 `.then(() => runAutoBackupIfDue())`）
   * 与回前台（`appLifecycle.subscribe`）。`appLifecyclePort` 在首次订阅时会立刻补发一次
   * 当前状态，所以「冷启动 + 首帧就在前台」会让两条路径**同时**进到这里。
   *
   * 并发时 `isDue` 是各自独立求值的：两个都读到 `lastSuccessAt = 0` ⇒ 都判定到期 ⇒
   * 排进 `AutoBackup` 的私有锁排队各写一份。`AutoBackupStore.write` 的「同名先删再写」
   * 让两次落在**同一个** `ciallo-auto-<yyyyMMdd-HHmmss>.zip` 上（`fileName` 只到秒），
   * 结果不是多一份备份，而是**完整导出两遍**（含打包与 `prune()` 前的 IO）却只留下
   * 一份 —— 冷启动最卡的那几秒白白翻倍，`lastSuccessAt` 也写得毫无意义。
   *
   * 所以：本轮还没跑完时，第二个调用**直接等第一个的结果**（同一份 `Outcome`），
   * 不重复进 `AutoBackup`。这不会削弱 12h 节流语义 —— 搭车拿到的是「刚刚真的备份成功」
   * 的结果，而下一个真正独立的调用仍要重新过 `isDue`。
   */
  runIfDue(signal?: AbortSignal): Promise<AutoBackupOutcome | null> {
    if (this.pendingAutoRun !== null) return this.pendingAutoRun;
    const run = this.auto.runIfDue(signal).finally(() => {
      // 只清自己这一笔：若期间已被置空/替换，别把后来者的句柄抹掉。
      if (this.pendingAutoRun === run) this.pendingAutoRun = null;
    });
    this.pendingAutoRun = run;
    return run;
  }

  /**
   * 设置卡片的「立即备份」。`AutoBackup.backupNow` 已经把归档异常折成
   * `Outcome(false, …)`；能从这里抛出的只剩**取消**（`AbortError`）与并发锁。
   *
   * 取消必须原样重抛：Kotlin `AutoBackup.kt:70` 是
   * `if (e is CancellationException) throw e`，调用方（`TransferScreen.kt:427`）也只把
   * 非取消异常折成 `localError`。把取消折成 `Outcome(false, "自动备份已取消")` 会让 UI 把
   * 用户主动中止显示成失败，并可能写入 `lastResult`。
   */
  async backupNow(signal?: AbortSignal): Promise<AutoBackupOutcome> {
    try {
      return await this.auto.backupNow(signal);
    } catch (error) {
      if (signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')) {
        throw error;
      }
      return { ok: false, message: messageOf(error) };
    }
  }

  /** 仅用于未预先指定目标的调用。交互确认必须传入提示时展示的快照。 */
  async restoreLatest(signal?: AbortSignal): Promise<ArchiveImportResult | null> {
    const snapshot = await this.auto.latest();
    if (snapshot === null) return null;
    return this.restoreSnapshot(snapshot, signal);
  }

  /** Kotlin `MainViewModel.acceptRestore()`：不把用户确认的备份替换成后来的新文件。 */
  async restoreSnapshot(snapshot: AutoBackupSnapshot, signal?: AbortSignal): Promise<ArchiveImportResult> {
    const result = await this.auto.restore(snapshot.name, signal, snapshot.modifiedAt);
    await this.auto.markRestoreOffered();
    return result;
  }

  shouldOfferRestore(): Promise<boolean> {
    return this.auto.shouldOfferRestore();
  }

  markRestoreOffered(): Promise<void> {
    return this.auto.markRestoreOffered();
  }

  /** 「清理旧备份」—— `prune()` 只保留 `AutoBackupStore.MAX_KEPT`（3）份。 */
  async prune(): Promise<number> {
    const before = (await this.store.snapshots()).length;
    await this.store.prune();
    const after = (await this.store.snapshots()).length;
    return before - after;
  }

  /**
   * 卡片一次性取齐所有只读状态。
   *
   * **`Promise.all` 做不到「任一失败不拖垮整张卡」** —— 它只要有一个 reject 就整体
   * reject，其余五个已经读到的好值全被丢掉。调用点 `SettingsPage.refreshAutoBackup`
   * 的 `catch` 只是留痕、保留上一轮渲染值，于是「`latest()` 里某份备份 stat 抛错」
   * 会让 `enabled` / `label` / `lastSuccessAt` 一并停在旧值上（比如用户刚关掉开关，
   * 卡片还是「已开启」），而且这种半旧半新的渲染没有任何提示。
   *
   * 改成逐项兜底：每一项独立 `runCatching` 语义，失败就落安全默认值（都取「看起来
   * 像没配置」的一侧，绝不虚构成功状态）。恢复提示 `restorable` 失败按 `false`
   * 处理 —— 宁可少提示一次，也不在状态不明时弹覆盖恢复。
   *
   * 实现上刻意**不**用 `Promise.allSettled`：那会把六个异质结果塞进一个联合类型数组，
   * 取值要按下标 + 类型断言，读起来比六个 `orElse` 更难核对（`noUncheckedIndexedAccess`
   * 下还要额外处理 `undefined`）。这里的 `orElse` 把「读 + 兜底」绑成一项，类型与
   * 字段一一对应。
   */
  async cardState(): Promise<AutoBackupCardState> {
    /** 单项兜底：失败落 `fallback`，**不**把整张卡拖垮。 */
    const orElse = async <T>(read: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await read();
      } catch {
        return fallback;
      }
    };
    // 六个读互不依赖，仍然并发（`Promise.all` 现在只会看到已 resolve 的值）。
    const [enabled, label, lastResult, lastSuccessAt, latest, empty] = await Promise.all([
      orElse(() => this.enabled(), false),
      orElse(() => this.treeLabel(), null),
      orElse(() => this.lastResult(), null),
      orElse(() => this.lastSuccessAt(), 0),
      orElse(() => this.latest(), null),
      orElse(() => shelfIsEmpty(this.db), false),
    ]);
    return { enabled, label, lastResult, lastSuccessAt, latest, restorable: empty && latest !== null };
  }
}

export function createAutoBackupRuntime(options: AutoBackupRuntimeOptions): AutoBackupRuntime {
  return new AutoBackupRuntime(options);
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 原生归档适配器 —— `AutoBackupArchivePort` 的 iOS 实现
 * ═══════════════════════════════════════════════════════════════════════════ */

function randomSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 没有原生归档插件的平台（浏览器 / 测试里忘了注入假端口）一律显式失败。 */
function requireNativeArchive(): void {
  if (getPlatformKind() !== 'ios-native') throw new Error(AUTO_BACKUP_NATIVE_UNAVAILABLE);
}

/** 搬运一个文件；`move` 可用就免掉一次「整包进 JS 内存」。 */
async function moveOrCopy(fs: FileSystemApi, from: string, to: string): Promise<void> {
  const move = fs.move?.bind(fs);
  if (move !== undefined) {
    try {
      await move(from, to);
      return;
    } catch {
      // 目标目录不存在 / rename 跨卷失败 —— 退回复制，不改变语义。
    }
  }
  // First run may not have an auto-tmp directory yet. Never fall back to
  // loading a multi-GB archive into WKWebView if a native copy fails.
  if (fs.copyFile) return fs.copyFile(from, to);
  const bytes = await fs.readFile(from);
  // 空产物**不**在这里抛：Kotlin `AutoBackup.kt:60` 的 `if (temp.length() <= 0L)` 是唯一
  // 的空备份闸门，它返回 `Outcome(false, "备份内容为空，已保留上一份")` 且**不动**
  // `lastResult`。在这里抛会落进 `catch`（L69-72），把文案换成异常消息并写入
  // `lastResult`，等于多出一条 Kotlin 没有的错误路径。
  await fs.writeFile(to, bytes);
}

/**
 * `AutoBackupArchivePort` 的 iOS 实现。
 *
 * - 导出：`exportNativeArchive(platform, { categories: 全部, protectedAuthorized: false })`
 *   —— 逐字对齐 Kotlin `ExportSelection()` 的默认值，**受保护内容不会进自动备份**；
 *   产物搬走后立刻删掉 `transfer/<id>.outgoing`，避免原件留在传输目录里被 `设备互传` 看到。
 * - 导入：备份拷成 `transfer/<新 id>.incoming` → `inspect()` 校验清单与摘要 →
 *   `importNativeArchive(..., 'REPLACE', signal, progress)`（内部走 `TransferImportJournal`
 *   事务与回滚）→ 删掉拷贝、丢弃暂存目录。
 */
export function createNativeAutoBackupArchivePort(
  platform: PlatformBundle = getPlatform(),
): AutoBackupArchivePortEx {
  return {
    readsSnapshotInPlace: true,
    async exportArchive(target: string, signal?: AbortSignal): Promise<void> {
      requireNativeArchive();
      requireTransfer(typeof target === 'string' && target.length > 0, '自动备份目标路径无效');
      const { exportNativeArchive } = await import('./ios-native/archiveExportRuntime');
      const prepared = await exportNativeArchive(platform, {
        categories: [...TRANSFER_CATEGORIES],
        protectedAuthorized: false,
      }, signal ? { signal } : {});
      try {
        await moveOrCopy(platform.fs, prepared.path, target);
      } finally {
        await platform.fs.delete(prepared.path).catch(() => {});
      }
    },

    async importArchive(
      target: string,
      mode: 'REPLACE',
      signal?: AbortSignal,
      progress?: (completed: number, total: number) => void,
    ): Promise<ArchiveImportResult> {
      requireNativeArchive();
      requireTransfer(typeof target === 'string' && target.length > 0, '自动备份路径无效');
      const [{ importNativeArchive }, { NativePortableArchivePort }] = await Promise.all([
        import('./ios-native/archiveImportRuntime'),
        import('./ios-native/portableArchivePort'),
      ]);
      const fs = platform.fs;
      const archive = new NativePortableArchivePort();
      const sessionId = randomSessionId(), stageId = randomSessionId();
      const staged = `transfer/${sessionId}.incoming`;
      // Reserve the exact incoming and extraction paths before either can
      // exist. The same cold-start recovery handles Settings and auto restore.
      await acquireSettingsStageReceipt(fs, stageId, sessionId);
      try {
        let hash: string;
        if (fs.copyFile && fs.size && fs.sha256) {
          const size = await fs.size(target);
          requireTransfer(size > 0, '备份内容为空');
          requireTransfer(Number.isSafeInteger(size) && size <= TRANSFER_MAX_BYTES, '备份文件过大');
          await fs.copyFile(target, staged);
          hash = bytesToHex(await fs.sha256(staged));
        } else {
          const bytes = await fs.readFile(target);
          requireTransfer(bytes.length > 0, '备份内容为空');
          await fs.writeFile(staged, bytes);
          hash = transferHash(bytes);
        }
        const inspected = await archive.inspect(staged, hash, stageId);
        // 大归档复制、校验耗时较长，进入原生导入（含 PIN 检查）之前再确认。
        await requireEmptyShelf(platform.db);
        const imported = await importNativeArchive(platform, inspected, mode, signal, progress);
        return imported.result;
      } finally {
        // A cleanup failure must not turn a committed import into a reported
        // failure. Keep the receipt for a retry after journal recovery instead.
        try {
          await archive.discard(stageId);
          await releaseSettingsStageReceipt(fs, stageId);
        } catch (error) {
          console.warn('[auto-backup] 暂存清理失败，将在下次启动重试', error);
        }
      }
    },
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 单例 + 注入缝
 * ═══════════════════════════════════════════════════════════════════════════ */

let cached: AutoBackupRuntime | null = null;
let injected: AutoBackupRuntime | null = null;

/** 用当前平台装配默认运行时（db / fs / 设置表 / 原生归档适配器）。 */
export function defaultAutoBackupRuntime(): AutoBackupRuntime {
  const platform = getPlatform();
  return createAutoBackupRuntime({
    db: platform.db,
    fs: platform.fs,
    settings: new SettingsRepository(platform.db),
    archive: createNativeAutoBackupArchivePort(platform),
  });
}

/**
 * 注入点（测试 / 未来换落地实现）：`null` 表示回到「按平台装配」。
 * 与 `resetPlatformCache()` 同一套约定 —— 显式换实例，不靠环境变量。
 */
export function setAutoBackupRuntime(runtime: AutoBackupRuntime | null): void {
  injected = runtime;
  cached = null;
}

export function resetAutoBackupRuntime(): void {
  injected = null;
  cached = null;
}

export function getAutoBackupRuntime(): AutoBackupRuntime {
  if (injected !== null) return injected;
  if (cached === null) cached = defaultAutoBackupRuntime();
  return cached;
}
