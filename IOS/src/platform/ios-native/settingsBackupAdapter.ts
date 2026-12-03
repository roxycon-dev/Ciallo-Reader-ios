import type { PlatformBundle } from '@platform/index';
import { getPlatform } from '@platform/index';
import type { ArchiveExportSelection } from '@core/transfer/archiveExporter';
import { TRANSFER_CATEGORIES } from '@core/transfer/portableFormat';
import type { TransferImportMode } from '@core/transfer/transferSession';
import { NativeArchiveFilePort, type PickedTransferArchive } from './archiveFilePort';
import { NativePortableArchivePort, type InspectedPortableArchive } from './portableArchivePort';
import { NativeTransferPort } from './transferPort';
import { exportNativeArchive, type PreparedNativeArchive } from './archiveExportRuntime';
import { importNativeArchive, type NativeArchiveImportResult } from './archiveImportRuntime';

/**
 * Settings 手动备份的格式路由。
 *
 * Android 1.6.13 `BackupManager.exportArchive` / `importArchive` 与
 * `TransferScreen` 的本地备份都走 `PortableArchive`；只有旧版
 * `BackupManager` 的 JSON 兼容信封仍由 `BackupService` 读取。
 * 因此 `.ciallo` / `.zip` 必须在原生侧交给 `ReaderTransferArchive`，
 * 不能先读进 JavaScript 再交给 legacy `BackupService`（后者只认识 12 张表的
 * ZIP，不认识 `manifest.json` 等便携归档条目）。
 */
export type SettingsBackupFormat = 'portable' | 'legacy' | 'unsupported';

export function settingsBackupFormat(name: string, nativeAvailable: boolean): SettingsBackupFormat {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json')) return 'legacy';
  if (lower.endsWith('.ciallo')) {
    // `.ciallo` 只存在于便携归档协议；浏览器预览没有 ReaderTransferArchive
    // 插件，必须明确报「不支持」，不能悄悄交给 legacy BackupService 去解析
    // `manifest.json` / `files/**`（那正是 Settings 把 .ciallo 送错入口的缺口）。
    return nativeAvailable ? 'portable' : 'unsupported';
  }
  if (lower.endsWith('.zip')) {
    // 原生侧先按便携归档解包校验；旧 iOS 导出产物是 JSON 信封（`.json`），
    // 浏览器预览保留历史 ZIP 兜底。无法识别时由调用方明确报错。
    return nativeAvailable ? 'portable' : 'legacy';
  }
  return 'unsupported';
}

/** Android `ExportSelection()` 的默认值：全部分类、不导出受保护内容。 */
export const SETTINGS_BACKUP_SELECTION: ArchiveExportSelection = {
  categories: [...TRANSFER_CATEGORIES],
  protectedAuthorized: false,
};

/**
 * Settings 页用到的原生备份能力。全部复用 transfer UI 已有的流式实现：
 * `NativeArchiveFilePort` 只把文件复制到应用私有目录并只回传路径/摘要，
 * `NativePortableArchivePort` 分块读取行，`exportNativeArchive` /
 * `importNativeArchive` 持有内容变更锁、回退快照和隐私 PIN 检查。
 */
export interface SettingsBackupAdapter {
  pick(sessionId?: string): Promise<PickedTransferArchive | null>;
  /** 在原生侧解包并校验清单；大文件不经过 JavaScript。 */
  inspect(path: string, archiveHash: string, stageId?: string): Promise<InspectedPortableArchive>;
  importArchive(
    archive: InspectedPortableArchive,
    mode: TransferImportMode,
    signal?: AbortSignal,
    progress?: (completed: number, total: number) => void,
  ): Promise<NativeArchiveImportResult>;
  discard(stageId: string): Promise<void>;
  exportArchive(
    selection: ArchiveExportSelection,
    options?: { pin?: string; signal?: AbortSignal },
  ): Promise<PreparedNativeArchive>;
  share(path: string, name: string): Promise<void>;
  removePicked(picked: PickedTransferArchive): Promise<void>;
  removeExported(prepared: PreparedNativeArchive): Promise<void>;
}

export function createSettingsBackupAdapter(platform: PlatformBundle = getPlatform()): SettingsBackupAdapter {
  const files = new NativeArchiveFilePort();
  const archive = new NativePortableArchivePort();
  const transfer = new NativeTransferPort();
  return {
    pick: (sessionId) => files.pick(sessionId),
    inspect: (path, archiveHash, stageId) => archive.inspect(path, archiveHash, stageId),
    importArchive: (inspected, mode, signal, progress) =>
      importNativeArchive(platform, inspected, mode, signal, progress),
    discard: (stageId) => archive.discard(stageId),
    exportArchive: (selection, options = {}) => exportNativeArchive(platform, selection, options),
    share: (path, name) => files.share(path, name),
    removePicked: async (picked) => {
      await transfer.file(picked.sessionId, true).remove();
    },
    removeExported: async (prepared) => {
      await transfer.file(prepared.sessionId, false).remove();
    },
  };
}

