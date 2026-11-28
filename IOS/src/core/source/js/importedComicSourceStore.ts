/**
 * `source/js/ImportedComicSources.kt:48-186` 的**持久化判定** —— 平台无关。
 *
 * Android 用 `java.io.File` + `android.util.AtomicFile` 把每个本地源存成
 * `filesDir/imported_comic_sources/<id>.json`；本文件把「哪个文件算数、怎么排序、
 * 何时覆盖、何时到上限」这套判定与文件系统解耦成 `ImportedSourceStorePort`，
 * 由平台层 `src/platform/importedComicSourceRuntime.ts` 提供文件实现。
 *
 * 逐条对应 Kotlin（行号是 1.6.9 的）：
 * ```
 * L125 load(context)      = records(context).map { it.source(context) }
 * L139-142 find(context,id)= isImportedId(id) → read(file(id)).takeIf { it?.id == id }
 * L144-149 records(context)= listFiles().filter { extension == "json" }
 *                            .sortedBy(File::getName).take(MAX_SOURCES)
 *                            .mapNotNull { read(AtomicFile(file))?.takeIf { file.name == "${it.id}.json" } }
 * L151-155 read(file)     = runCatching { decode(JSONObject(bytes.toString(UTF_8))) }.getOrNull()
 * L157-174 install(...)   = exists && !replace → null; !exists && count >= MAX → throw;
 *                           AtomicFile.startWrite/finishWrite/failWrite
 * L176-180 remove(...)    = require(isImportedId); delete(); check(!exists) { "删除漫画源失败" }
 * L48-50  record()        = key/name/version/className/hasAccount/hasSearch/script/userImported
 * ```
 *
 * 三条不显眼但会出事的地方（都在下面标了）：
 * 1. **`records()` 的上限是「先排序再截断」** —— 不是「先截断再排序」。
 *    200 个文件里若按目录枚举顺序先取 200，再排序，装的是随机的那批。
 * 2. **读失败是 `runCatching` 静默跳过**，不是抛错 —— 一个损坏文件不能让
 *    其余 199 个源都装不上。
 * 3. **文件名必须等于 `<id>.json`**，否则整条丢弃（防手工拷入顶替别的源）。
 */

import {
  IMPORTED_COMIC_SOURCES_DIR,
  ImportedSourceError,
  MAX_SCRIPT_BYTES,
  decodeImportedSource,
  importedFileMatchesDefinition,
  importedInstallDecision,
  importedSourceFileNames,
  importedSourceId,
  isImportedComicSourceId,
  type ImportedSourceDefinition,
} from './importedComicSources';

/** `L153 readImportBytes(MAX_SCRIPT_BYTES * 6 + 4096)` —— 记录 JSON 的体积上限。 */
export const MAX_RECORD_BYTES = MAX_SCRIPT_BYTES * 6 + 4096;

/**
 * 平台侧的最小文件端口（目录始终是安装目录，名字单独传）。
 *
 * `writeAtomic` **必须**是「要么旧内容、要么新内容」的替换语义；平台若没有
 * 原子替换能力，应在适配层用「同目录临时文件 + move」模拟，而不是退回普通写。
 */
export interface ImportedSourceStorePort {
  /** Kotlin `dir.listFiles()` —— 返回目录下的**文件名**（不含路径）。 */
  list(directory: string): Promise<readonly string[]>;
  /** Kotlin `AtomicFile.openRead()`；文件不存在/读失败时 reject。 */
  read(directory: string, name: string): Promise<Uint8Array>;
  /** Kotlin `AtomicFile.startWrite()/finishWrite()`。 */
  writeAtomic(directory: string, name: string, bytes: Uint8Array): Promise<void>;
  /** Kotlin `AtomicFile.delete()`；删除不存在的文件不算错误。 */
  delete(directory: string, name: string): Promise<void>;
  /** Kotlin `File.exists()` —— 用于「装完再确认」与「覆盖判定」。 */
  exists(directory: string, name: string): Promise<boolean>;
}

/** Kotlin `Definition.record()` —— 落盘 JSON 的字段与顺序。 */
export function importedSourceRecord(definition: ImportedSourceDefinition): Record<string, unknown> {
  return {
    key: definition.key,
    name: definition.name,
    version: definition.version,
    className: definition.className,
    hasAccount: definition.hasAccount,
    hasSearch: definition.hasSearch,
    script: definition.script,
    userImported: true,
  };
}

/**
 * Kotlin `decode(JSONObject)` 的记录入口：
 * `runCatching { … }.getOrNull()` 由调用方负责（本函数抛错）。
 */
export function decodeImportedSourceRecord(bytes: Uint8Array): ImportedSourceDefinition {
  if (bytes.length > MAX_RECORD_BYTES) throw new ImportedSourceError('书源脚本无效');
  const text = new TextDecoder().decode(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportedSourceError('书源脚本无效');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ImportedSourceError('书源脚本无效');
  }
  const record = parsed as Record<string, unknown>;
  return decodeImportedSource({
    key: record['key'],
    name: record['name'],
    version: record['version'],
    className: record['className'],
    script: record['script'],
    hasAccount: record['hasAccount'],
    hasSearch: record['hasSearch'],
  });
}

/** 安装结果：与 Kotlin `install()` 的 `null` / 非 null 两种返回一一对应。 */
export type ImportedInstallOutcome = 'installed' | 'skipped';

/**
 * 本地源安装目录的仓库。一个实例对应一个目录，无内部缓存 —— 每次读盘，
 * 与 Kotlin 一致（`records()` 每次都 `listFiles()`，进程间改动也能看到）。
 */
export class ImportedComicSourceStore {
  constructor(
    private readonly port: ImportedSourceStorePort,
    private readonly directory: string = IMPORTED_COMIC_SOURCES_DIR,
  ) {}

  get dir(): string {
    return this.directory;
  }

  /** Kotlin `records(context)`。读失败/内容不合法/文件名不匹配的整条跳过。 */
  async records(): Promise<ImportedSourceDefinition[]> {
    const names = importedSourceFileNames(await this.port.list(this.directory));
    const out: ImportedSourceDefinition[] = [];
    for (const name of names) {
      const definition = await this.readDefinition(name);
      if (definition === null) continue;
      out.push(definition);
    }
    return out;
  }

  /** Kotlin `find(context, id)`：非导入 id 直接 null，读到的东西 id 对不上也 null。 */
  async find(id: string): Promise<ImportedSourceDefinition | null> {
    if (!isImportedComicSourceId(id)) return null;
    const definition = await this.readDefinition(`${id}.json`);
    if (definition === null) return null;
    return importedSourceId(definition.key) === id ? definition : null;
  }

  /** 预览用的 `<id> → version` 视图（`find(context, definition.id)?.version`）。 */
  async installedVersions(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const definition of await this.records()) {
      out.set(importedSourceId(definition.key), definition.version);
    }
    return out;
  }

  /**
   * Kotlin `install(context, definition, replace)`：
   * 已装且 `replace == false` → `'skipped'`；未装且已满 → 抛「已达到本地漫画源数量上限」。
   *
   * 落盘是**单文件原子替换**（`AtomicFile`/`writeFileAtomic`）——
   * 不做批量事务：这与 Android 一致，安装是逐源进行的，一个失败不影响其他。
   */
  async install(
    definition: ImportedSourceDefinition,
    replace: boolean,
  ): Promise<ImportedInstallOutcome> {
    const id = importedSourceId(definition.key);
    const name = `${id}.json`;
    const alreadyInstalled = await this.port.exists(this.directory, name);
    const decision = importedInstallDecision(
      alreadyInstalled ? 0 : await this.installedFileCount(),
      alreadyInstalled,
      replace,
    );
    if (decision === 'skip') return 'skipped';
    const bytes = new TextEncoder().encode(JSON.stringify(importedSourceRecord(definition)));
    if (bytes.length > MAX_RECORD_BYTES) throw new ImportedSourceError('书源脚本无效');
    const previous = alreadyInstalled ? await this.port.read(this.directory, name) : null;
    await this.port.writeAtomic(this.directory, name, bytes);
    const stored = await this.readDefinition(name);
    if (stored === null || stored.script !== definition.script || stored.version !== definition.version || stored.name !== definition.name) {
      if (previous === null) await this.port.delete(this.directory, name);
      else await this.port.writeAtomic(this.directory, name, previous);
      throw new ImportedSourceError('书源安装校验失败');
    }
    return 'installed';
  }

  /** Kotlin `remove(context, id)`：删完必须确认文件真的不在了。 */
  async remove(id: string): Promise<void> {
    if (!isImportedComicSourceId(id)) throw new ImportedSourceError('书源不存在');
    const name = `${id}.json`;
    try {
      await this.port.delete(this.directory, name);
    } catch {
      // 平台删除失败（只读卷、权限、原生插件报错）统一成 Kotlin 的文案 ——
      // 调用方只需要知道「没删掉，别注销」，不该看到平台内部的错误字符串。
      throw new ImportedSourceError('删除漫画源失败');
    }
    if (await this.port.exists(this.directory, name)) {
      throw new ImportedSourceError('删除漫画源失败');
    }
  }

  /**
   * Kotlin `dir.listFiles().count { it.extension == "json" }` ——
   * 计数看的是**目录里的全部 .json**，不是「能解析的条数」：损坏文件同样占名额，
   * 这样上限判定与磁盘占用一致，也不会因为一个坏文件而多装一个。
   */
  private async installedFileCount(): Promise<number> {
    const names = await this.port.list(this.directory);
    let count = 0;
    for (const name of names) if (name.endsWith('.json')) count += 1;
    return count;
  }

  /** Kotlin `read(file)?.takeIf { file.name == "${it.id}.json" }`。 */
  private async readDefinition(name: string): Promise<ImportedSourceDefinition | null> {
    if (!name.endsWith('.json')) return null;
    let bytes: Uint8Array;
    try {
      bytes = await this.port.read(this.directory, name);
    } catch {
      return null;
    }
    try {
      const definition = decodeImportedSourceRecord(bytes);
      return importedFileMatchesDefinition(name, importedSourceId(definition.key))
        ? definition
        : null;
    } catch {
      // Kotlin `runCatching { … }.getOrNull()` —— 损坏的记录不阻断其他源。
      return null;
    }
  }
}
