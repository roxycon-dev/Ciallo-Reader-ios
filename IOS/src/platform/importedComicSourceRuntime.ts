/**
 * 本地导入漫画源（Android 1.6.9 `source/js/ImportedComicSources.kt`）的**平台接线**。
 *
 * core 已经有三块纯逻辑：
 *   · `importedComicSources.ts` —— 常量 / 身份 / AST 元数据校验 / 安装判定 / 网络策略；
 *   · `importedComicSourceAst.ts` —— 真正的 acorn AST 读取（**不执行脚本**）；
 *   · `importedComicSourceStore.ts` —— 目录级持久化判定（安装/覆盖/删除/上限）。
 *
 * 本文件把它们接到 iOS 宿主上，只做四件事：
 *   1. **预览** `inspectImportedComicScripts(files)` —— 先按 `MAX_BATCH` 截断、
 *      再按 `MAX_SCRIPT_BYTES` 截断读取，然后只解析 AST；
 *   2. **安装** `installImportedComicScripts(candidates, selectedIds)` —— 逐源原子替换，
 *      装完注册进**活着的** `SourceManager`（与 Android `SourceViewModel.installComicSources`
 *      同序）；
 *   3. **冷启动重载** `reloadImportedComicSources()` —— `App` 启动、仓库源注册完之后调用；
 *   4. **卸载** `uninstallImportedComicScript(id)` —— 与 Android
 *      `SourceViewModel.removeSource` 的文件删除 + `unregisterSource` 两步一致。
 *
 * 与 Android 的差异（全部「更严」，不「更松」）：
 *   · Android 的 `inspect` 走 `contentResolver.query(DISPLAY_NAME)` 拿文件名；Web 文件
 *     直接有 `File.name`，等价。
 *   · Android 去重靠 `Uri` 身份；这里用 `name + size + lastModified` 三元组，
 *     同一个文件被选两次（同一个 `File` 对象或同一份快照）只算一次。
 *   · Android `readImportBytes(MAX_SCRIPT_BYTES)` 读超会抛「压缩包解压体积超过安全上限」
 *     （复用了归档预算的错误文案）；本端在读之前就 `file.slice(0, MAX+1)`，超限直接报
 *     「JS 文件为空或超过 512 KB」，**不会把超限文件读进内存**。
 *   · Android 的 `install()` 只 `finishWrite`；本端写入后**回读校验**（能解码、
 *     文件名与内容 id 一致），校验失败即视为安装失败 —— 落盘损坏不会被当成装好了。
 *
 * 网络策略见 `core/source/js/importedComicSourceNetwork.ts` 与
 * `sourceWorker/engine.ts`：本地导入源可执行离线逻辑。当前宿主拒绝其联网和站点验证，
 * 直到原生传输能限制实际连接的地址并校验每次重定向。
 */

import type { FileSystemApi } from '@platform/interfaces';
import { getPlatform } from '@platform/index';
import { AsyncMutex } from '@core/library/contentMutationGate';
import type { BookSource } from '@core/source/bookSource';
import type { SourceManager } from '@core/source/sourceManager';
import { JsComicSource } from '@core/source/js/jsComicSource';
import {
  IMPORTED_COMIC_SOURCES_DIR,
  MAX_BATCH,
  MAX_SCRIPT_BYTES,
  ImportedSourceError,
  importedSourceId,
  inspectImportedMetadata,
  type ImportedSourceCandidate,
  type ImportedSourceDefinition,
} from '@core/source/js/importedComicSources';
import { inspectImportedScriptAst } from '@core/source/js/importedComicSourceAst';
import {
  ImportedComicSourceStore,
  type ImportedSourceStorePort,
} from '@core/source/js/importedComicSourceStore';

/* ══════════════════════════════════════════════════════════════════════════
   持久化：`FileSystemApi` → `ImportedSourceStorePort`
   ══════════════════════════════════════════════════════════════════════════ */

/** 目录里的安全文件名（Android 侧文件名恒为 `<id>.json`）。 */
const SAFE_RECORD_NAME = /^[A-Za-z0-9_.-]{1,120}\.json$/;

function assertRecordName(name: string): void {
  if (!SAFE_RECORD_NAME.test(name) || name.includes('..')) {
    throw new ImportedSourceError('书源文件名校验失败');
  }
}

/**
 * `android.util.AtomicFile` 的等价物：优先用平台的原生原子写
 * （`ReaderDocuments.writeAtomic` → `Data.write(options: .atomic)`）；
 * 没有原子写能力时退到「同目录临时文件 + move」；两者都没有时**显式抛错**
 * 而不是退回普通写 —— 普通写在中途失败会留下半个 JSON，那正是 `AtomicFile` 要防的。
 */
export function createFileStorePort(fs: FileSystemApi): ImportedSourceStorePort {
  const path = (directory: string, name: string): string => `${directory}/${name}`;
  return {
    async list(directory) {
      try {
        return await fs.list(directory);
      } catch {
        // Kotlin `dir.listFiles().orEmpty()`.
        return [];
      }
    },
    async read(directory, name) {
      assertRecordName(name);
      return fs.readFile(path(directory, name));
    },
    async writeAtomic(directory, name, bytes) {
      assertRecordName(name);
      const target = path(directory, name);
      if (typeof fs.writeFileAtomic === 'function') {
        await fs.writeFileAtomic(target, bytes);
        return;
      }
      if (typeof fs.move === 'function') {
        const staging = `${directory}/.${name}.tmp`;
        await fs.writeFile(staging, bytes);
        try {
          await fs.move(staging, target);
        } catch (error) {
          await fs.delete(staging).catch(() => undefined);
          throw error;
        }
        return;
      }
      throw new ImportedSourceError('当前平台不支持原子写入，已取消安装');
    },
    async delete(directory, name) {
      assertRecordName(name);
      try {
        await fs.delete(path(directory, name));
      } catch {
        // Kotlin `AtomicFile.delete()` 对不存在的文件不报错。
      }
    },
    async exists(directory, name) {
      assertRecordName(name);
      try {
        return await fs.exists(path(directory, name));
      } catch {
        return false;
      }
    },
  };
}

/** 默认单例（挂在平台 `fs` 上）—— 测试可注入自己的 store。 */
let defaultStore: ImportedComicSourceStore | null = null;

export function getImportedComicSourceStore(): ImportedComicSourceStore {
  defaultStore ??= new ImportedComicSourceStore(
    createFileStorePort(getPlatform().fs),
    IMPORTED_COMIC_SOURCES_DIR,
  );
  return defaultStore;
}

/** Test seam：换一份 store（传 `null` 复位）。 */
export function setImportedComicSourceStore(store: ImportedComicSourceStore | null): void {
  defaultStore = store;
}

/* ══════════════════════════════════════════════════════════════════════════
   预览
   ══════════════════════════════════════════════════════════════════════════ */

/** Kotlin `e.message?.take(160) ?: tr("无法读取此文件")`。 */
function describeFailure(error: unknown): string {
  if (error instanceof ImportedSourceError) {
    const message = error.message.trim();
    if (message !== '') return message.slice(0, 160);
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message !== '') return message.slice(0, 160);
  }
  return '无法读取此文件';
}

/** `File.name.take(140)`；空名回落 Kotlin 的 `"JavaScript"`。 */
function fileLabel(file: File): string {
  const name = typeof file.name === 'string' ? file.name.trim() : '';
  return (name === '' ? 'JavaScript' : name).slice(0, 140);
}

/** 读前截断：最多只读 `MAX_SCRIPT_BYTES + 1` 字节（超 1 字节即可判定超限）。 */
async function readCapped(file: File, limit: number): Promise<Uint8Array> {
  const slice = typeof file.slice === 'function' ? file.slice(0, limit) : file;
  if (typeof slice.arrayBuffer === 'function') {
    return new Uint8Array(await slice.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error('无法读取此文件'));
    };
    reader.onload = () => {
      const result = reader.result;
      resolve(result instanceof ArrayBuffer ? new Uint8Array(result) : new Uint8Array(0));
    };
    reader.readAsArrayBuffer(slice);
  });
}

/**
 * Android `inspectScript(context, script)`：
 * `require(script.isNotBlank() && script.toByteArray().size <= MAX_SCRIPT_BYTES)`，
 * 解析 AST、`count == 1`、`version` 缺省 `1.0.0`，再走 `decode()` 的五道校验。
 *
 * **不执行脚本体**：`inspectImportedScriptAst` 只调用 `acorn.parse`。
 */
export function inspectImportedScript(script: string): ImportedSourceDefinition {
  if (script.trim() === '' || new TextEncoder().encode(script).length > MAX_SCRIPT_BYTES) {
    throw new ImportedSourceError('JS 文件为空或超过 512 KB');
  }
  const fields = inspectImportedScriptAst(script);
  return inspectImportedMetadata(fields, script);
}

/** 同一个文件被重复选中的判定键（Android 是 `Uri` 身份）。 */
function fileIdentity(file: File): string {
  const name = typeof file.name === 'string' ? file.name : '';
  const size = typeof file.size === 'number' ? file.size : -1;
  const modified = typeof file.lastModified === 'number' ? file.lastModified : -1;
  return `${name}\u0000${String(size)}\u0000${String(modified)}`;
}

/**
 * Android `ImportedComicSources.inspect(context, files)` +
 * `SourceViewModel.previewComicSources` 的**全部**语义：
 *
 * ```kotlin
 * files.distinct().take(MAX_BATCH).map { uri -> … }
 * // 预览完成后按 key 去重：同一批次第二次出现的源标成「同一批次已包含这个源」
 * overflow = (files.distinct().size - MAX_BATCH).coerceAtLeast(0)
 * ```
 *
 * 顺序保证：先 `distinct`、再 `take(20)`、再逐条读 —— **只读前 20 个文件**，
 * 溢出的文件连打开都不打开。
 */
export async function inspectImportedComicScripts(
  files: readonly File[],
): Promise<{ candidates: readonly ImportedSourceCandidate[]; overflow: number }> {
  const seen = new Set<string>();
  const unique: File[] = [];
  for (const file of files) {
    const id = fileIdentity(file);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(file);
  }
  const overflow = Math.max(0, unique.length - MAX_BATCH);
  const batch = unique.slice(0, MAX_BATCH);
  const store = getImportedComicSourceStore();
  const candidates: ImportedSourceCandidate[] = [];
  for (const file of batch) {
    const fileName = fileLabel(file);
    try {
      const bytes = await readCapped(file, MAX_SCRIPT_BYTES + 1);
      if (bytes.length === 0) throw new ImportedSourceError('JS 文件为空或超过 512 KB');
      if (bytes.length > MAX_SCRIPT_BYTES) throw new ImportedSourceError('JS 文件为空或超过 512 KB');
      let script: string;
      try {
        // Kotlin `Charsets.UTF_8.newDecoder().decode(...)` —— 严格解码，坏字节直接失败。
        script = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new ImportedSourceError('请选择 UTF-8 编码的 JS 文件');
      }
      // Kotlin `.removePrefix("\uFEFF")`
      if (script.startsWith('\uFEFF')) script = script.slice(1);
      const definition = inspectImportedScript(script);
      const installed = await store.find(importedSourceId(definition.key));
      candidates.push({
        fileName,
        definition,
        error: null,
        installedVersion: installed?.version ?? null,
      });
    } catch (error) {
      candidates.push({
        fileName,
        definition: null,
        error: describeFailure(error),
        installedVersion: null,
      });
    }
  }
  return { candidates: markDuplicateCandidates(candidates), overflow };
}

/** `SourceViewModel.previewComicSources` 的批次内去重：保留第一条，其余报重复。 */
function markDuplicateCandidates(
  candidates: readonly ImportedSourceCandidate[],
): ImportedSourceCandidate[] {
  const keys = new Set<string>();
  return candidates.map((candidate) => {
    const key = candidate.definition?.key;
    if (key === undefined) return candidate;
    if (!keys.has(key)) {
      keys.add(key);
      return candidate;
    }
    return {
      fileName: candidate.fileName,
      definition: null,
      error: '同一批次已包含这个源',
      installedVersion: null,
    };
  });
}

/* ══════════════════════════════════════════════════════════════════════════
   宿主挂钩（装配处注入：`platform/jsSourceAssembly.ts`）
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 安装/冷启动需要的两个东西：**活的** `SourceManager`，以及一个「定义 → JsComicSource」
 * 的工厂（工厂要闭包住平台 HTTP、cookie jar、引擎等一堆依赖，只有装配处拿得到）。
 *
 * 为什么不在本文件里自己拼 `JsComicSource`：那会把 `jsSourceAssembly` 的整套依赖
 * 复制一份，两份必然漂移。装配处注入一次，两个入口共用。
 */
export interface ImportedComicSourceHost {
  readonly restrictedSourceHttp?: boolean;
  readonly manager: SourceManager;
  /** Kotlin `Definition.source(context)` —— 用 `runtimeKey` 作独立运行期身份。 */
  create(definition: ImportedSourceDefinition): JsComicSource;
}

let host: ImportedComicSourceHost | null = null;
const importedSourceMutations = new AsyncMutex();

export function importedComicSourcesCanUseNetwork(): boolean {
  return host?.restrictedSourceHttp === true;
}

export function setImportedComicSourceHost(next: ImportedComicSourceHost | null): void {
  host = next;
}

function requireHost(): ImportedComicSourceHost {
  if (host !== null) return host;
  // 装配发生在 `installAppJsSources()`（`App.tsx` 的启动序列），页面可能先挂载。
  // 这里**显式抛错**而不是自己拼一套依赖：两份装配必然漂移（见本文件头「宿主挂钩」）。
  throw new ImportedSourceError('本地漫画源运行期尚未装配');
}

export function getImportedComicSourceHost(): ImportedComicSourceHost | null {
  return host;
}

/* ══════════════════════════════════════════════════════════════════════════
   安装 / 卸载 / 冷启动
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * Android `SourceViewModel.installComicSources(ids)`：
 *
 * ```kotlin
 * for (candidate in preview.candidates) {
 *     val definition = candidate.definition?.takeIf { it.id in ids } ?: continue
 *     val source = ImportedComicSources.install(app, definition, replace = candidate.installedVersion != null)
 *         ?: error(tr("这个源已安装"))
 *     sourceManager.registerSource(source)
 *     installed++
 * }
 * ```
 *
 * 逐条失败累计、不中断整批（与 Android 一致）；`failed` 是**条数**，
 * 文案由调用方决定（父任务接进 `SourceManagementPage` 后按 Android 的
 * 「已导入 N 个漫画源，M 个失败」拼）。
 *
 * 原子性口径：**每个源**是一次原子替换；整批不是事务 —— Android 也不是，
 * 中途失败时前面装好的源保持已装（这是用户可观察且可恢复的状态）。
 */
export async function installImportedComicScripts(
  candidates: readonly ImportedSourceCandidate[],
  selectedIds: ReadonlySet<string>,
): Promise<{ installed: number; failed: number }> {
  const target = requireHost();
  const store = getImportedComicSourceStore();
  return importedSourceMutations.withLock(async () => {
    let installed = 0;
    let failed = 0;
    for (const candidate of candidates) {
      const definition = candidate.definition;
      if (definition === null) continue;
      const id = importedSourceId(definition.key);
      if (!selectedIds.has(id)) continue;
      try {
        const previousSource = target.manager.getSource(id);
        const source = target.create(definition);
        const outcome = await store.install(definition, candidate.installedVersion !== null);
        if (outcome === 'skipped') {
          failed += 1;
          continue;
        }
        await target.manager.registerSource(source);
        if (previousSource instanceof JsComicSource) previousSource.retireImportedSource();
        installed += 1;
      } catch {
        failed += 1;
      }
    }
    return { installed, failed };
  });
}

/**
 * Android `SourceViewModel.removeSource(id)` 的导入源半边：
 * 先 `ImportedComicSources.remove()`（删文件 + 确认删掉），再 `unregisterSource`。
 *
 * 删除文件失败就**不**注销 —— 否则列表里没了、磁盘上还在，重启后会「复活」。
 */
export async function uninstallImportedComicScript(id: string): Promise<void> {
  const target = requireHost();
  const store = getImportedComicSourceStore();
  await importedSourceMutations.withLock(async () => {
    const previousSource = target.manager.getSource(id);
    await store.remove(id);
    await target.manager.unregisterSource(id);
    if (previousSource instanceof JsComicSource) previousSource.retireImportedSource();
  });
}

/** 冷启动：把磁盘上所有能解析的本地源注册进管理器，返回注册条数。 */
export async function reloadImportedComicSources(): Promise<number> {
  const target = requireHost();
  const store = getImportedComicSourceStore();
  const definitions = await store.records();
  let registered = 0;
  for (const definition of definitions) {
    const id = importedSourceId(definition.key);
    const existing = target.manager.getSource(id);
    // 已经注册过（例如页面先手动装过一次）：不重复构造引擎。
    if (existing instanceof JsComicSource && existing.version === definition.version) continue;
    try {
      await target.manager.registerSource(target.create(definition));
      if (existing instanceof JsComicSource) existing.retireImportedSource();
      registered += 1;
    } catch {
      // 单个源装配失败不能挡住其余源（Kotlin `mapNotNull` + runCatching 同义）。
    }
  }
  return registered;
}

/** 已安装的本地源定义（按文件名序，最多 `MAX_SOURCES`）—— UI/导出用。 */
export async function listImportedComicSources(): Promise<ImportedSourceDefinition[]> {
  return await getImportedComicSourceStore().records();
}

/** `<id> → version`，供预览面板的「替换现有版本」分支兜底。 */
export async function importedInstalledVersions(): Promise<Map<string, string>> {
  return await getImportedComicSourceStore().installedVersions();
}

/** 管理器里是否已有该 id（Android `existing.containsKey(id)`）。 */
export function importedSourceRegistered(manager: SourceManager, id: string): boolean {
  const source = manager.getSource(id);
  return source !== null && source !== undefined;
}

/** `BookSource` 是否是本地导入源（结构判据：id 形状，不依赖 `instanceof`）。 */
export function isImportedComicSource(source: BookSource): boolean {
  return source instanceof JsComicSource && source.isUserImported;
}
