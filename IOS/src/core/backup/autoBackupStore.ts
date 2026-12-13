/**
 * 自动备份的落点与状态 —— 逐行移植 Android `com.example.data.AutoBackupStore.kt`（176 行）。
 *
 * ## Kotlin → TS 行号映射
 *
 * | Kotlin（AutoBackupStore.kt） | TS（本文件） | 说明 |
 * |---|---|---|
 * | L9-18  类注释（SAF 落点、卸载丢授权） | 本文件头 + 下方「落点差异」 | iOS 无 SAF，落点改 `FileSystemApi` 目录路径 |
 * | L19-22 `class AutoBackupStore(context)` | `class AutoBackupStore` L144-425（`constructor` L249-252） | 注入 `FileSystemApi` + `SettingsRepository` |
 * | L24-26 `enabled` get/set | `enabled()` L255-257 / `setEnabled()` L259-261 | 键 `auto_backup_enabled` |
 * | L28-30 `lastSuccessAt` | `lastSuccessAt()` L264-266 / `setLastSuccessAt()` L268-270 | 键 `auto_backup_last_at` |
 * | L32-34 `lastResult` | `lastResult()` L273-276 / `setLastResult()` L278-284 | 键 `auto_backup_last_result`；`null` ⇒ 删键 |
 * | L37-39 `restoreOffered` | `restoreOffered()` L287-289 / `setRestoreOffered()` L291-293 | 键 `auto_backup_restore_offered` |
 * | L41-43 `tree()` | `tree()` L299-302 | 树 URI → 目录路径 |
 * | L45-52 `attachTree(uri)` | `attachTree(path)` L305-314 | `takePersistableUriPermission` → 平台层书签 |
 * | L54-56 `detachTree()` | `detachTree()` L317-319 | |
 * | L59-66 `treeLabel()` | `treeLabel()` L325-330 | `COLUMN_DISPLAY_NAME` → 路径 basename |
 * | L68 `data class Snapshot` | `interface AutoBackupSnapshot` L87-91 | |
 * | L71-78 `snapshots()` | `snapshots()` L339-343 + `snapshotEntries()` L223-247 | 排序键 = **真实 mtime**（见「落点差异」3） |
 * | L81-91 `write(name, source)` | `write()` L349-360 | 同名先删再写（重写会刷新 mtime，与 provider 一致） |
 * | L93-100 `readInto(name, target)` | `readInto()` L363-375 | 拷出后要求 `length > 0` |
 * | L103-106 `prune()` | `prune()` L388-397 | 只保留 `MAX_KEPT` 份；时间不可信时整轮跳过（见「落点差异」3） |
 * | L108-111 `delete(name)` | `delete()` L400-404 | |
 * | L113-141 `childDocuments` / `deleteChild` | `listChildren()` L407-413 / `deleteChild()` L416-422 | |
 * | L130 `cursor.getLong(2)`（NULL ⇒ 0） | `UNKNOWN_MODIFIED_AT` L115 | 「时间未知」时报 0，不编造墙钟时间 |
 * | L143-145 `treeDocument(tree)` | —— | 未移植（无 `DocumentsContract`） |
 * | L147-148 `hasPermission(uri)` | —— | 未移植（无持久 URI 授权） |
 * | L150-175 `companion object` | `static readonly` L146-156 + `fileName()` L165-171 + `isDue()` L178-180 + `isSnapshotName()` L183-185 + `snapshotTime()` L197-209 | 常量与文案逐字照抄 |
 *
 * ## 落点差异（Kotlin 用 SAF，iOS 用注入的文件系统 + 设置表）
 *
 * 1. **目录**：Kotlin 把 `content://…/tree/…` URI 存进 SharedPreferences，写盘前先查
 *    `persistedUriPermissions` 是否还有写权限（卸载会丢，所以重装后要重选目录）。
 *    iOS 没有 SAF；`FileSystemApi` 也没有「权限」概念。本模块把 `tree` 记成**目录路径**，
 *    授权/书签由平台层（`platform/ios-native`）负责。因此 `attachTree` 只校验路径非空，
 *    写盘失败会走 Kotlin 自己的失败分支（`写入备份目录失败`），而不是 `还没有选择备份目录`。
 * 2. **状态**：Kotlin 用独立 SharedPreferences 文件 `auto_backup`（不参与备份）。iOS 只有
 *    一张 `app_settings` 表，故键名加 `auto_backup_` 前缀。后果可控：这些键会出现在
 *    `settings.json` 里，但两端恢复都只应用 `settingType(key) != null` 的键
 *    （BackupArchive.kt L132 `?: return@forEach`、`SettingsRepository.restoreSafeEntries`），
 *    所以它们不会跨设备生效 —— 与 Kotlin「独立 prefs 不进备份」的可观测行为一致。
 * 3. **快照时间**：Kotlin 读 `COLUMN_LAST_MODIFIED`（provider 给的真实 epoch）。
 *    iOS 侧同样读**真实 mtime**：`FileSystemApi.lastModified()`（iOS =
 *    `Filesystem.stat().mtime`，毫秒）。**不再**用文件名推算 —— 文件名是
 *    `SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US)` 的**本地墙钟**，把它当 UTC 解析
 *    （`Date.UTC`）会产生时区偏移（UTC−5 下旧文件反而「更新」），跨越 DST / 手动改时区
 *    时 `latest()` 会挑错恢复点、`prune()` 会删掉比保留份更新的备份。详见
 *    {@link AutoBackupStore.snapshotEntries}。
 *
 *    **取不到元数据时的行为（安全优先，均有确定性）**：
 *    - 宿主**没有** `lastModified` 能力（浏览器 / 老适配器）→ 退回文件名反解
 *      （`snapshotTime`）。顺序确定，但受「本地墙钟当 UTC」的偏移影响 —— 这是遗留限制，
 *      已在 `docs/PARITY_EXCEPTIONS.md` 登记；旧备份的名字与内容都不变。
 *    - 宿主**有**能力但某个文件读不到（stat 失败 / 文件已消失）→ 该条目记为
 *      「时间未知」：`modifiedAt` 报 **0**，排序时排在有真实时间的条目之后（恢复
 *      **不会**去猜它），并且**整轮 `prune()` 直接跳过删除** —— 排序不完整时宁可
 *      不清理，也不拿不可信顺序去删用户的备份。
 *      报 0 而不是文件名反解的墙钟时间，是为了让 `Snapshot.modifiedAt` 诚实：Kotlin
 *      的 `COLUMN_LAST_MODIFIED` 读不到时 `cursor.getLong(2)`（AutoBackupStore.kt:130）
 *      同样给 0，而 MainActivity.kt:580 把这个值直接渲染进恢复对话框
 *      （`DateUtils.getRelativeTimeSpanString(snapshot.modifiedAt)`）。反解值会被当成
 *      真实「最后修改时间」显示，是**编造**的元数据。
 * 4. **写盘**：Kotlin `createDocument` 在目录被删时返回 null → `false`；iOS 的
 *    Capacitor `writeFile(recursive: true)` 会把目录重建出来。差别只在「目录被外部删除」。
 */

import type { FileSystemApi } from '@platform/interfaces';
import type { SettingsRepository } from '@core/settings/settingsRepository';

/** Kotlin L154 `PREFS_NAME = "auto_backup"`。 */
export const AUTO_BACKUP_PREFS_NAME = 'auto_backup';

/**
 * Kotlin L155-159 的五个键，加 `auto_backup_` 前缀以在单一 `app_settings` 表里去重
 * （Kotlin 靠独立 prefs 文件去重）。键名逐字对应：`enabled` / `tree` / `last_at` /
 * `last_result` / `restore_offered`。
 */
export const AUTO_BACKUP_SETTING_KEYS = {
  enabled: `${AUTO_BACKUP_PREFS_NAME}_enabled`,
  tree: `${AUTO_BACKUP_PREFS_NAME}_tree`,
  lastAt: `${AUTO_BACKUP_PREFS_NAME}_last_at`,
  lastResult: `${AUTO_BACKUP_PREFS_NAME}_last_result`,
  restoreOffered: `${AUTO_BACKUP_PREFS_NAME}_restore_offered`,
} as const;

/** Kotlin L68 `data class Snapshot(val name: String, val modifiedAt: Long)`。 */
export interface AutoBackupSnapshot {
  readonly name: string;
  /** 文件时间戳（毫秒）。来源见文件头「落点差异 3」。 */
  readonly modifiedAt: number;
}

/** Kotlin L173 `isDue(enabled, hasTree, lastSuccessAt, now)` 的入参。 */
export interface AutoBackupDueArgs {
  readonly enabled: boolean;
  readonly hasTree: boolean;
  readonly lastSuccessAt: number;
  readonly now: number;
}

const SNAPSHOT_NAME_RE = /^ciallo-auto-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.zip$/;

/** Where a snapshot's `modifiedAt` came from — drives sorting safety and `prune()`. */
type SnapshotTimeSource = 'mtime' | 'name' | 'unknown';

/**
 * `modifiedAt` reported for an entry the host could not stat.
 *
 * Kotlin `AutoBackupStore.kt:130` reads the column with `cursor.getLong(2)`, which yields
 * `0` for a NULL `COLUMN_LAST_MODIFIED`, and `MainActivity.kt:580` renders that number
 * straight into the restore dialog. Reporting the name-derived wall clock instead would
 * present fabricated metadata as a real modification time, so unknown stays `0`; the
 * ordering rank is carried separately by {@link SnapshotTimeSource}.
 */
const UNKNOWN_MODIFIED_AT = 0;

interface SnapshotEntry extends AutoBackupSnapshot {
  readonly timeSource: SnapshotTimeSource;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir.replace(/\/+$/, '')}/${name}`;
}

/**
 * Kotlin L77 `sortedByDescending { it.modifiedAt }` — newest first.
 *
 * Entries whose mtime could not be read have no comparable rank: they sort **after**
 * every dated entry (`Number.NEGATIVE_INFINITY`) instead of at `0`, so an unreadable
 * stat can never make an old file outrank a newer one.
 *
 * ## Tie-break — code-unit order, and the one place Kotlin is deliberately *not* copied
 *
 * Kotlin leaves ties alone: `sortedByDescending` is a **stable** sort, so equal
 * `modifiedAt` keeps the provider's `childDocuments()` query order. iOS has no provider
 * query order to inherit, so this comparator must impose one — but it has to be
 * *host-independent*, never the host `locale`.
 *
 * `String.prototype.localeCompare` was wrong for exactly that reason: it is
 * ICU/locale-sensitive, so the same directory could order two ties differently per
 * device (an `sv-SE` host collates `ciallo-auto-a.zip` before `ciallo-auto-B.zip`, a
 * codepoint host the other way round). `Locale.US` / `SimpleDateFormat` in
 * {@link AutoBackupStore.fileName} define how names are *written*, never how they sort.
 * Comparing with `<` / `>` is UTF-16 code-unit order — the same total order
 * `java.lang.String.compareTo` gives Kotlin, identical on every host.
 *
 * The direction matches the primary key (`newest first`) because the name is itself
 * chronological: `yyyyMMdd-HHmmss` sorts lexicographically in wall-clock order, so the
 * larger name is the later snapshot. `latest()` is `snapshots()[0]`, so a tie must
 * resolve toward the newer name rather than the older one. (Two snapshots written in the
 * same second cannot coexist — the name would be identical, and `write()` deletes the
 * previous file before creating the next.)
 */
function compareSnapshotsNewestFirst(left: SnapshotEntry, right: SnapshotEntry): number {
  const leftTime = left.timeSource === 'unknown' ? Number.NEGATIVE_INFINITY : left.modifiedAt;
  const rightTime = right.timeSource === 'unknown' ? Number.NEGATIVE_INFINITY : right.modifiedAt;
  if (leftTime !== rightTime) return rightTime - leftTime;
  if (left.name === right.name) return 0;
  return left.name < right.name ? 1 : -1;
}

export class AutoBackupStore {
  /** Kotlin L151 `FILE_PREFIX = "ciallo-auto-"`。 */
  static readonly FILE_PREFIX = 'ciallo-auto-';
  /** Kotlin L152 `FILE_SUFFIX = ".zip"`。 */
  static readonly FILE_SUFFIX = '.zip';
  /** Kotlin L153 `MIME = "application/zip"`（iOS 的 `writeFile` 按扩展名判断，保存备用）。 */
  static readonly MIME = 'application/zip';
  /** Kotlin L154 `PREFS_NAME`。 */
  static readonly PREFS_NAME = AUTO_BACKUP_PREFS_NAME;
  /** Kotlin L162 `MAX_KEPT = 3` —— 「保留份数：够覆盖一次误操作，又不至于把目录塞满」。 */
  static readonly MAX_KEPT = 3;
  /** Kotlin L165 `INTERVAL_MS = 12 * 60 * 60 * 1000L` —— 「自动备份的最小间隔」。 */
  static readonly INTERVAL_MS = 12 * 60 * 60 * 1000;

  /**
   * Kotlin L167-171 `fileName(now)` —— `SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US)`。
   *
   * `yyyy` 在 `SimpleDateFormat` 里是**零填充到至少四位**的日历年，所以公元 1000 年以前
   * 的时钟也要补零（否则名字退化成 `ciallo-auto-999...`，连 {@link snapshotTime} 的
   * `\d{4}` 都匹配不上）。月/日/时/分/秒本身就是两位定宽。
   */
  static fileName(now: number): string {
    const date = new Date(now);
    const stamp =
      `${String(date.getFullYear()).padStart(4, '0')}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
      `-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
    return `${AutoBackupStore.FILE_PREFIX}${stamp}${AutoBackupStore.FILE_SUFFIX}`;
  }

  /**
   * Kotlin L173-174
   * `enabled && hasTree && now - lastSuccessAt >= INTERVAL_MS` —— 一分不差地保留三个合取项。
   * 注意 Kotlin 的 `isDue` 里**没有** Wi-Fi / 电量 / 充电条件（见 `autoBackup.ts` 文件头）。
   */
  static isDue(args: AutoBackupDueArgs): boolean {
    return args.enabled && args.hasTree && args.now - args.lastSuccessAt >= AutoBackupStore.INTERVAL_MS;
  }

  /** 名字是否属于本应用（Kotlin L75 `startsWith(FILE_PREFIX) && endsWith(FILE_SUFFIX)`）。 */
  static isSnapshotName(name: string): boolean {
    return name.startsWith(AutoBackupStore.FILE_PREFIX) && name.endsWith(AutoBackupStore.FILE_SUFFIX);
  }

  /**
   * **遗留回退**：从文件名反解时间戳；解不出给 0。
   *
   * 名字里的 `yyyyMMdd-HHmmss` 是**本地墙钟**（{@link fileName} 用
   * `getFullYear/getHours/…`，对齐 Kotlin 的 `SimpleDateFormat` 默认时区），这里却按
   * **UTC** 解析 —— 因此结果比真实时刻偏移一个时区量（含 DST）。它**只**用于宿主没有
   * `FileSystemApi.lastModified` 能力的场景（浏览器 / 老适配器），且只作为**排序的确定性
   * 兜底**，不代表文件真实修改时间。有 mtime 时一律以 mtime 为准（见
   * {@link AutoBackupStore.snapshotEntries}），绝不拿它跟 mtime 混排。
   */
  static snapshotTime(name: string): number {
    const match = SNAPSHOT_NAME_RE.exec(name);
    if (match === null) return 0;
    const [, year, month, day, hour, minute, second] = match;
    return Date.UTC(
      Number(year ?? 0),
      Number(month ?? 1) - 1,
      Number(day ?? 1),
      Number(hour ?? 0),
      Number(minute ?? 0),
      Number(second ?? 0),
    );
  }

  /**
   * 目录里属于本应用的备份，按时间从新到旧 —— iOS 版的「目录直接子项」。
   *
   * 时间来源逐条判定，三条路径各自确定：
   * 1. 宿主有 `lastModified` 且读成功 → 真实 mtime（`timeSource: 'mtime'`），
   *    与 Kotlin `COLUMN_LAST_MODIFIED` 一致，不受时区 / DST 影响。
   * 2. 宿主有 `lastModified` 但该文件读失败 → `modifiedAt: 0`、`timeSource: 'unknown'`
   *    （Kotlin `cursor.getLong(2)` 读 NULL 列同样是 0，见 {@link UNKNOWN_MODIFIED_AT}），
   *    排到最后，`prune()` 会因此放弃整轮删除（见 {@link prune}）。
   * 3. 宿主没有该能力 → 文件名反解（`timeSource: 'name'`），确定性但有偏移；
   *    这是遗留限制，不新增任何公开 API / 配置项。
   */
  private async snapshotEntries(folder: string): Promise<SnapshotEntry[]> {
    const children = (await this.listChildren(folder)).filter((name) =>
      AutoBackupStore.isSnapshotName(name),
    );
    const stat = this.fs.lastModified?.bind(this.fs);
    const entries: SnapshotEntry[] = [];
    for (const name of children) {
      if (stat === undefined) {
        entries.push({ name, modifiedAt: AutoBackupStore.snapshotTime(name), timeSource: 'name' });
        continue;
      }
      try {
        const modifiedAt = await stat(joinPath(folder, name));
        if (Number.isFinite(modifiedAt) && modifiedAt > 0) {
          entries.push({ name, modifiedAt, timeSource: 'mtime' });
        } else {
          entries.push({ name, modifiedAt: UNKNOWN_MODIFIED_AT, timeSource: 'unknown' });
        }
      } catch {
        // 文件在这两次调用之间被删 / stat 不可用：不猜时间，标记为未知。
        entries.push({ name, modifiedAt: UNKNOWN_MODIFIED_AT, timeSource: 'unknown' });
      }
    }
    return entries.sort(compareSnapshotsNewestFirst);
  }

  constructor(
    private readonly fs: FileSystemApi,
    private readonly settings: SettingsRepository,
  ) {}

  /** Kotlin L24-26。 */
  async enabled(): Promise<boolean> {
    return this.settings.getBoolean(AUTO_BACKUP_SETTING_KEYS.enabled, false);
  }

  async setEnabled(value: boolean): Promise<void> {
    await this.settings.setBoolean(AUTO_BACKUP_SETTING_KEYS.enabled, value);
  }

  /** Kotlin L28-30。 */
  async lastSuccessAt(): Promise<number> {
    return this.settings.getLong(AUTO_BACKUP_SETTING_KEYS.lastAt, 0);
  }

  async setLastSuccessAt(value: number): Promise<void> {
    await this.settings.setLong(AUTO_BACKUP_SETTING_KEYS.lastAt, value);
  }

  /** Kotlin L32-34 —— `prefs.getString(KEY_LAST_RESULT, null)`，`null` 用删键表达。 */
  async lastResult(): Promise<string | null> {
    const value = await this.settings.getString(AUTO_BACKUP_SETTING_KEYS.lastResult, '');
    return value === '' ? null : value;
  }

  async setLastResult(value: string | null): Promise<void> {
    if (value === null) {
      await this.settings.remove(AUTO_BACKUP_SETTING_KEYS.lastResult);
      return;
    }
    await this.settings.setString(AUTO_BACKUP_SETTING_KEYS.lastResult, value);
  }

  /** Kotlin L37-39 —— 「每个安装只主动提示一次恢复」。 */
  async restoreOffered(): Promise<boolean> {
    return this.settings.getBoolean(AUTO_BACKUP_SETTING_KEYS.restoreOffered, false);
  }

  async setRestoreOffered(value: boolean): Promise<void> {
    await this.settings.setBoolean(AUTO_BACKUP_SETTING_KEYS.restoreOffered, value);
  }

  /**
   * Kotlin L41-43 —— `prefs.getString(KEY_TREE, null)?.let { Uri.parse }?.takeIf(::hasPermission)`。
   * 授权校验见文件头「落点差异 1」：iOS 在平台层，这里只判空。
   */
  async tree(): Promise<string | null> {
    const value = await this.settings.getString(AUTO_BACKUP_SETTING_KEYS.tree, '');
    return value === '' ? null : value;
  }

  /** Kotlin L45-52 —— `takePersistableUriPermission(READ|WRITE)` + 存 URI，失败返回 false。 */
  async attachTree(path: string): Promise<boolean> {
    const normalized = path.trim().replace(/\/+$/, '');
    if (normalized === '') return false;
    try {
      await this.settings.setString(AUTO_BACKUP_SETTING_KEYS.tree, normalized);
      return true;
    } catch {
      return false;
    }
  }

  /** Kotlin L54-56。 */
  async detachTree(): Promise<void> {
    await this.settings.remove(AUTO_BACKUP_SETTING_KEYS.tree);
  }

  /**
   * Kotlin L59-66 —— 「目录显示名（用户选择的文件夹名），取不到时给个中性说明」。
   * `COLUMN_DISPLAY_NAME` 是树文档的显示名，等价于路径最后一段。
   */
  async treeLabel(): Promise<string | null> {
    const folder = await this.tree();
    if (folder === null) return null;
    const base = folder.split('/').pop() ?? '';
    return base.trim() === '' ? null : base;
  }

  /**
   * Kotlin L71-78 —— 「目录里属于本应用的备份，按时间从新到旧」。
   *
   * `modifiedAt` 只报宿主给出的东西：真实 mtime，或宿主没有该能力时的文件名反解值
   * （遗留兜底），或 **0**（读不到元数据，Kotlin `cursor.getLong` 读 NULL 列也是 0 ——
   * 见 {@link UNKNOWN_MODIFIED_AT}）。绝不把反解值冒充成「读不到时的 mtime」。
   */
  async snapshots(): Promise<AutoBackupSnapshot[]> {
    const folder = await this.tree();
    if (folder === null) return [];
    return (await this.snapshotEntries(folder)).map(({ name, modifiedAt }) => ({ name, modifiedAt }));
  }

  /**
   * Kotlin L81-91 —— 「写一份备份；同名文件先删，避免系统自动改名堆出 "-1"」。
   * `createDocument` 返回 null / 打开输出流失败都折成 `false`（iOS 侧由异常折成 `false`）。
   */
  async write(name: string, source: string): Promise<boolean> {
    try {
      const folder = await this.tree();
      if (folder === null) return false;
      if (this.fs.copyFile && this.fs.move) {
        // Publish only complete archives. A copy error must not remove a previous
        // backup with the same timestamp or leave a truncated .zip in latest().
        const destination = joinPath(folder, name);
        const partial = destination + '.part';
        if (await this.fs.exists(partial)) return false;
        try {
          await this.fs.copyFile(source, partial);
          await this.fs.move(partial, destination);
          return true;
        } finally {
          await this.fs.delete(partial).catch(() => {});
        }
      }
      const bytes = await this.fs.readFile(source);
      await this.deleteChild(folder, name);
      await this.fs.writeFile(joinPath(folder, name), bytes);
      return true;
    } catch {
      return false;
    }
  }

  /** Only an existing direct child can be opened in place by a read-only native import. */
  async snapshotPath(name: string): Promise<string | null> {
    if (!AutoBackupStore.isSnapshotName(name) || /[\\/\0]/.test(name)) return null;
    const folder = await this.tree();
    if (folder === null || !(await this.listChildren(folder)).includes(name)) return null;
    return joinPath(folder, name);
  }

  /** Kotlin L93-100 —— 读不出来或读到空文件都返回 `false`（`target.length() > 0L`）。 */
  async readInto(name: string, target: string): Promise<boolean> {
    try {
      const folder = await this.tree();
      if (folder === null) return false;
      const children = await this.listChildren(folder);
      if (!children.includes(name)) return false;
      if (this.fs.copyFile && this.fs.size) {
        await this.fs.copyFile(joinPath(folder, name), target);
        return (await this.fs.size(target)) > 0;
      }
      const bytes = await this.fs.readFile(joinPath(folder, name));
      await this.fs.writeFile(target, bytes);
      return bytes.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Kotlin L103-106 —— 「只保留最近 MAX_KEPT 份；排在后面的旧备份删掉」。
   *
   * **安全阀**：只要有一份备份的时间读不出来（`timeSource: 'unknown'`），本轮**一个
   * 文件都不删**并返回 `false`。排序里这份排在最后，若照常 `slice(MAX_KEPT)`，它会被
   * 当成「最旧」删掉 —— 而它可能恰恰是刚写进来、stat 正好失败的**最新**备份。少清理
   * 一轮的代价只是目录多几个文件；删错一份用户数据则不可恢复。
   *
   * 返回值只表示「本轮是否真的按时间做了清理」（`false` = 因时间不可信而整轮跳过）；
   * `AutoBackup.backupLocked` 不依赖它 —— Kotlin 的 `prune()` 也没有返回值。
   */
  async prune(): Promise<boolean> {
    const folder = await this.tree();
    if (folder === null) return false;
    const entries = await this.snapshotEntries(folder);
    if (entries.some((entry) => entry.timeSource === 'unknown')) return false;
    for (const snapshot of entries.slice(AutoBackupStore.MAX_KEPT)) {
      await this.deleteChild(folder, snapshot.name);
    }
    return true;
  }

  /** Kotlin L108-111。 */
  async delete(name: string): Promise<void> {
    const folder = await this.tree();
    if (folder === null) return;
    await this.deleteChild(folder, name);
  }

  /** Kotlin L115-135 `childDocuments` —— 目录直接子项的名字；读不到按空列表。 */
  private async listChildren(folder: string): Promise<string[]> {
    try {
      return await this.fs.list(folder);
    } catch {
      return [];
    }
  }

  /** Kotlin L137-141 `deleteChild` —— 同名子项存在才删，删失败静默（`runCatching`）。 */
  private async deleteChild(folder: string, name: string): Promise<void> {
    const children = await this.listChildren(folder);
    if (!children.includes(name)) return;
    try {
      await this.fs.delete(joinPath(folder, name));
    } catch {
      // Kotlin `runCatching { DocumentsContract.deleteDocument(...) }` —— 失败不抛出。
    }
  }
}

export function createAutoBackupStore(
  fs: FileSystemApi,
  settings: SettingsRepository,
): AutoBackupStore {
  return new AutoBackupStore(fs, settings);
}
