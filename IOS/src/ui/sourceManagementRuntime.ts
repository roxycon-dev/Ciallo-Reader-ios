import { getLibraryRuntime } from '@core/library/libraryRuntime';
import {
  importBatchFromJsonString,
  importBatchFromUrl,
  buildImportStatusText,
} from '@core/source/importer/sourceImporter';
import { JsonBookSource } from '@core/source/impl/jsonBookSource';
import { SourceLog } from '@core/source/sourceLog';
import { getPlatform } from '@platform/index';
import { NULL_SOURCE_IO, type ComicSourceImportIo, type SourceManagementIo } from '@ui/pages/SourceManagementPage';
import type { SourceManager } from '@core/source/sourceManager';
import type { HttpClient } from '@platform/interfaces';
import { getAppJsSources, installAppJsSources } from '@platform/jsSourceAssembly';
import { importedComicSourcesCanUseNetwork } from '@platform/importedComicSourceRuntime';
import { JsComicSource } from '@core/source/js/jsComicSource';
import { isImportedComicSourceId } from '@core/source/js/importedComicSources';
import { IMPORTED_SOURCE_NETWORK_UNAVAILABLE } from '@core/source/js/importedComicSourceNetwork';
import { SourceResult } from '@core/source/sourceResult';
import { getAppZLibrary } from '@platform/zLibraryAssembly';

export const comicSourceImportIo: ComicSourceImportIo = {
  get availabilityNotice() {
    return importedComicSourcesCanUseNetwork() ? undefined : IMPORTED_SOURCE_NETWORK_UNAVAILABLE;
  },
  async inspect(files) {
    const { inspectImportedComicScripts } = await import('@platform/importedComicSourceRuntime');
    return inspectImportedComicScripts(files);
  },
  async install(candidates, selectedIds) {
    const { installImportedComicScripts } = await import('@platform/importedComicSourceRuntime');
    return installImportedComicScripts(candidates, selectedIds);
  },
};

/** Source-management mutations use the same manager observed by LibraryPage. */
export function createSourceManagementIo(
  manager: SourceManager | undefined = getLibraryRuntime()?.sourceManager,
  http: HttpClient = getPlatform().http,
): SourceManagementIo {
  if (manager === undefined) throw new Error('书源管理器尚未初始化');
  let status: string | null = null;
  /**
   * Kotlin `SourceViewModel.kt` L146-187 的三条导入路径共用同一段收尾，但**失败前缀不同**：
   *
   * ```kotlin
   * // L150（importSourceFromUri） / L164（importSourceFromJsonString）
   * _importStatus.value = "导入失败: ${result.skipped.firstOrNull()?.second ?: "未找到可导入的书源"}"
   * // L179（importSourceFromUrl）
   * _importStatus.value = "网络导入失败: ${result.skipped.firstOrNull()?.second ?: "未找到可导入的书源"}"
   * ```
   *
   * 前缀进去的是 `失败` 字样，`SourceManagementScreen.kt` L344 才会把它当错误卡
   * （`it.contains("失败") || it.contains("错误")`）。所以前缀不能统一、不能用全角冒号。
   */
  const register = async (
    batch: ReturnType<typeof importBatchFromJsonString>,
    failurePrefix: string,
  ): Promise<void> => {
    if (batch.imported.length === 0) {
      status = `${failurePrefix}: ${batch.skipped[0]?.reason ?? '未找到可导入的书源'}`;
      return;
    }
    for (const entry of batch.imported) {
      await manager.registerCustomSource(
        new JsonBookSource(entry.source.config, http),
        entry.rawJson,
      );
    }
    status = buildImportStatusText(batch);
  };
  return {
    ...NULL_SOURCE_IO,
    allSources: async () => manager.allSources.value,
    activeSource: async () => manager.activeSource.value,
    enabledStates: async () => manager.enabledStates.value,
    isCustomSource: async (id) => isImportedComicSourceId(id) || manager.isCustomSource(id),
    enableSource: (id) => manager.setSourceEnabled(id, true),
    disableSource: (id) => manager.setSourceEnabled(id, false),
    async removeSource(id) {
      if (isImportedComicSourceId(id)) {
        const { uninstallImportedComicScript } = await import('@platform/importedComicSourceRuntime');
        await uninstallImportedComicScript(id);
      } else {
        await manager.unregisterSource(id);
      }
    },
    // Kotlin `SourceViewModel.kt` L36-44 → `SourceManager` L177-192。
    ordering: () => manager.ordering.value,
    setSortMode: (mode) => manager.setSortMode(mode),
    saveCustomOrder: (ids) => manager.saveCustomOrder(ids),
    importSourceFromUri: async (text) => register(importBatchFromJsonString(text), '导入失败'),
    importSourceFromJsonString: async (text) => register(importBatchFromJsonString(text), '导入失败'),
    importSourceFromUrl: async (url) => {
      // Kotlin L176 `_importStatus.value = "正在从网络获取书源..."` —— 请求发出前的进度文案。
      status = '正在从网络获取书源...';
      await register(await importBatchFromUrl(url, { client: http }), '网络导入失败');
    },
    importStatus: async () => status,
    clearImportStatus: async () => {
      status = null;
    },
    sourceLog: () => SourceLog,
    zlibraryDomain: () => getAppZLibrary(manager)?.domain() ?? NULL_SOURCE_IO.zlibraryDomain(),
    isZLibraryLoggedIn: async () => getAppZLibrary(manager)?.source.isLoggedIn() ?? false,
    nodeStore: () => getAppZLibrary(manager)?.nodes ?? NULL_SOURCE_IO.nodeStore(),
    nodeProbe: () => getAppZLibrary(manager)?.probe ?? NULL_SOURCE_IO.nodeProbe(),
    zlibraryLoginSource: () => {
      const source = getAppZLibrary(manager)?.source;
      return source ? { id: source.id, name: source.name,
        login: async (credential) => SourceResult.map(await source.login(credential), () => null),
        getRegistrationUrl: () => source.getRegistrationUrl() } : null;
    },
    jsComicSource: (id) => {
      const source = manager.getSource(id);
      return source instanceof JsComicSource ? {
        id: source.id, name: source.name,
        login: async (credential) => SourceResult.map(await source.login(credential), () => null),
        getRegistrationUrl: () => source.getRegistrationUrl(),
      } : null;
    },
    registerJsComicSource: async (id) => {
      const source = manager.getSource(id);
      if (!(source instanceof JsComicSource)) throw new Error('书源不可用');
      const result = await source.register();
      if (result.kind === 'error') throw result.exception;
    },
    refreshJsSources: async () => {
      status = null;
      try {
        const sources = getAppJsSources(manager) ?? await installAppJsSources(manager,
          manager === getLibraryRuntime()?.sourceManager ? getPlatform() : undefined);
        await sources.refresh((message) => { status = message; });
      } catch (error) {
        status = null;
        throw error;
      }
    },
  };
}
