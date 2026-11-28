/**
 * `data/ReaderDictionaryStore.kt`（345 行）→ `src/core/data/readerDictionaryStore.ts`。
 *
 * 离线词典库：导入（StarDict 三件套 / MDX / MOBI / ZIP）、启用/停用、删除、查词。
 * 每个词典是 `reader_dictionaries/<uuid>/` 目录：`index.db`（SQLite 的 `entries` 表）、
 * `definitions`（释义字节流，按 offset/length 切片）、`type`（StarDict 的 sametypesequence）、
 * `name`（书名，列表里显示）。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L23-24   `OfflineDictionary` / `DictionaryResult`                                → 同名接口
 *   L26-314  `class ReaderDictionaryStore(context)`                                  → `ReaderDictionaryStore`
 *   L32-37   `list()` / `enable(id, enabled)`                                        → 同名
 *   L39-48   `remove(id)`（先 `rename` 成 `.deleted-<id>` 再 `deleteRecursively`）      → `remove`
 *   L50-86   `lookup(query)`（每词典独立 seen 集合 + `@@@LINK=` 深度 5）                → `lookup`
 *   L88-127  `import(uris)`                                                          → `import`
 *   L129-130 `isStandaloneDictionary(name)`                                          → `isStandaloneDictionary`
 *   L132-173 `installStandalone(stage, name, input)`                                 → `installStandalone`
 *   L175-247 `install(stage, sources)`                                               → `install`
 *   L249-256 `asset(sources, plain, compressed)`                                     → `asset`
 *   L258-263 `dictionaries()`                                                        → `dictionaries`
 *   L265-268 `displayName(uri)`                                                      → 由调用方给 `name`
 *   L270     `open(uri)`                                                             → 由调用方给 `bytes`
 *   L272-274 `onDisk { … }`（Mutex 串行）                                             → `diskLock`
 *   L276-313 `companion object`（`MAX_*` / `openIndex` / `readWord` / `copyBounded`）   → 常量 + 辅助
 *   L316-317 `dictionaryKey(value)`                                                  → `dictionaryKey`
 *   L319-344 `decodeDefinition(bytes, sameTypes)`                                    → `decodeDefinition`
 *
 * 四处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`lookup` 的 `seen` 是「每个词典各自一份」**（L56 在 `for (dictionary …)` 内部新建），
 *    而不是跨词典共享：同一 offset/length 在不同词典里指向不同释义，共享会漏结果。
 * 2. **`@@@LINK=` 的递归用 `dictionaryKey(...)` 重新归一**（L74）：链式重定向里的目标词
 *    可能带大小写/全角差异，不归一就查不到。
 * 3. **`remove` 先 `rename` 再 `deleteRecursively`**（L42-44）：`check(old.renameTo(removed))`
 *    失败即抛错 —— 目录被占用时不能静默留下半个词典。
 * 4. **`decodeDefinition` 的 `isUpperCase` 分支**（L326）：StarDict 的「大写类型」是
 *    「后面跟 4 字节长度」，但**最后一个字段**（`last`）例外 —— 它一直读到结尾。
 */
import { gunzipSync, unzipSync } from 'fflate';

import { extractMdxEntries } from './mdxDictionary';
import { extractMobiEntries } from './mobiDictionary';
import { decodeMobiTextHtml } from './mobiHtmlText';

/** L278 `MAX_DATA = 256L * 1024 * 1024`。 */
export const DICTIONARY_MAX_DATA = 256 * 1024 * 1024;
/** L279 `MAX_ENTRIES = 1_000_000`。 */
export const DICTIONARY_MAX_ENTRIES = 1_000_000;
/** L280 `MAX_RESULTS = 40`。 */
export const DICTIONARY_MAX_RESULTS = 40;
/** L281 `MAX_DEFINITION = 128 * 1024`。 */
export const DICTIONARY_MAX_DEFINITION = 128 * 1024;
/** L89 / L311 `require(dictionaries().size < 20)`。 */
export const DICTIONARY_MAX_LIBRARIES = 20;
/** L103 `require(records.size <= 2048)`。 */
export const DICTIONARY_MAX_ZIP_ENTRIES = 2048;
/** L119 `require(inputs.size <= 6 && …)`。 */
export const DICTIONARY_MAX_INPUTS = 6;
/** L180 `copyBounded(it, file, 32L * 1024)`。 */
export const DICTIONARY_INFO_LIMIT = 32 * 1024;
/** L189 `require(metadata["version"] in setOf("2.4.2", "3.0.0"))`。 */
export const STARDICT_VERSIONS: readonly string[] = ['2.4.2', '3.0.0'];
/** L191 `require(offsetBits == 32 || offsetBits == 64)`。 */
export const STARDICT_OFFSET_BITS: readonly number[] = [32, 64];
/** L182 `info.lineSequence().firstOrNull()?.trim() == "StarDict's dict ifo file"`。 */
export const STARDICT_IFO_HEADER = "StarDict's dict ifo file";
/** L130 的三种单文件词典扩展名。 */
export const STANDALONE_DICTIONARY_EXTENSIONS: readonly string[] = ['mdx', 'mobi', 'prc'];
/** L74 `text.startsWith("@@@LINK=")`。 */
export const DICTIONARY_LINK_PREFIX = '@@@LINK=';
/** L62 `if (depth > 5 || …)`。 */
export const DICTIONARY_LINK_DEPTH = 5;
/** L64 `LIMIT 24`。 */
export const DICTIONARY_MATCH_LIMIT = 24;
/** L29 `getSharedPreferences("reader_dictionaries", MODE_PRIVATE)`。 */
export const DICTIONARY_STORE_NAME = 'reader_dictionaries';

/* ══════════════════ 端口 ══════════════════ */

/** 目录条目（`File.listFiles()` 的投影）。 */
export interface DictionaryDirEntry {
  readonly name: string;
  readonly isDirectory: boolean;
}

/** `java.io.File` 的最小投影（root 之下的所有操作）。 */
export interface DictionaryFileSystem {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  writeText(path: string, value: string): Promise<void>;
  list(path: string): Promise<readonly DictionaryDirEntry[]>;
  /** `File.renameTo` —— 返回是否成功（Kotlin 用 `check()` 断言）。 */
  rename(from: string, to: string): Promise<boolean>;
  deleteRecursively(path: string): Promise<void>;
  /** `RandomAccessFile(file, "r")` 的区间读。 */
  readRange(path: string, offset: number, length: number): Promise<Uint8Array>;
  length(path: string): Promise<number>;
}

export type SqlValue = string | number | null | Uint8Array;

/** `SQLiteDatabase` 的最小投影（`openDatabase` + `rawQuery` + `compileStatement`）。 */
export interface DictionaryIndexDatabase {
  execute(sql: string, params?: readonly SqlValue[]): Promise<void>;
  query<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  transaction(operation: (db: DictionaryIndexDatabase) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

export interface DictionaryIndexFactory {
  open(path: string, options: { readonly readOnly: boolean }): Promise<DictionaryIndexDatabase>;
}

/** `SharedPreferences` 的最小投影（只有 `getBoolean` / `putBoolean` / `remove` 与 `edit().apply()`）。 */
export interface DictionaryPreferences {
  getBoolean(key: string, fallback: boolean): boolean;
  putBoolean(key: string, value: boolean): void;
  remove(key: string): void;
}

/** L91 `uris.map { it to displayName(it) }` 的替身：名字 + 字节。 */
export interface DictionarySourceFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface ReaderDictionaryStoreDeps {
  readonly files: DictionaryFileSystem;
  readonly index: DictionaryIndexFactory;
  readonly preferences: DictionaryPreferences;
  /** `app.filesDir` 的绝对路径（`root = filesDir + '/reader_dictionaries'`）。 */
  readonly filesDir: string;
  /** `UUID.randomUUID()`；默认走 `crypto.randomUUID`。 */
  readonly randomId?: () => string;
}

/* ══════════════════ 模型 ══════════════════ */

/** L23 `internal data class OfflineDictionary(id, name, enabled)`。 */
export interface OfflineDictionary {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

/** L24 `internal data class DictionaryResult(dictionary, word, definition)`。 */
export interface DictionaryResult {
  readonly dictionary: string;
  readonly word: string;
  readonly definition: string;
}

/** L141 / L201 / L224 的建表语句（一字不改）。 */
export const DICTIONARY_CREATE_TABLE =
  'CREATE TABLE entries (id INTEGER PRIMARY KEY, lemma TEXT NOT NULL, word TEXT NOT NULL, offset INTEGER NOT NULL, length INTEGER NOT NULL)';
/** L163 / L239 的索引语句。 */
export const DICTIONARY_CREATE_INDEX = 'CREATE INDEX lemma_index ON entries (lemma)';
/** L142-143 的插入语句（standalone）。 */
export const DICTIONARY_INSERT_STANDALONE =
  'INSERT INTO entries (lemma, word, offset, length) VALUES (?, ?, ?, ?)';
/** L202 的插入语句（StarDict 主表）。 */
export const DICTIONARY_INSERT_STARDICT = 'INSERT INTO entries VALUES (?, ?, ?, ?, ?)';
/** L224 的 aliases 插入语句。 */
export const DICTIONARY_INSERT_ALIAS =
  'INSERT INTO entries (lemma, word, offset, length) SELECT ?, ?, offset, length FROM entries WHERE id = ?';
/** L64 的查询语句。 */
export const DICTIONARY_LOOKUP_SQL = 'SELECT word, offset, length FROM entries WHERE lemma = ? LIMIT 24';

/** L316-317 `dictionaryKey(value)`：`Normalizer.normalize(trim, NFKC).lowercase(Locale.ROOT)`。 */
export function dictionaryKey(value: string): string {
  return value.trim().normalize('NFKC').toLowerCase();
}

/** L287-298 `readWord(input)`：读到 0 终止、最多 255 字节、UTF-8。 */
export function readDictionaryWord(bytes: Uint8Array, offset: number): { readonly word: string; readonly next: number } {
  const buffer = new Uint8Array(255);
  let cursor = offset;
  for (let index = 0; index < buffer.length; index += 1) {
    if (cursor >= bytes.length) throw new Error('Invalid StarDict headword');
    const byte = bytes[cursor] ?? 0;
    cursor += 1;
    if (byte === 0) {
      if (index === 0) throw new Error('Invalid StarDict headword');
      return { word: new TextDecoder('utf-8', { fatal: false }).decode(buffer.subarray(0, index)), next: cursor };
    }
    buffer[index] = byte;
  }
  throw new Error('Invalid StarDict headword');
}

/**
 * L319-344 `decodeDefinition(bytes, sameTypes)`。
 *
 * `sameTypes` 为空时每个字段自带 1 字节类型；非空时按字符串顺序取类型。
 * 大写类型（`isUpperCase`）后面跟 4 字节长度 —— **除最后一个字段**。
 * 文本类（`mlgxtyh`）里 `ghx` 要过一遍 HTML 取纯文本。
 */
export function decodeDefinition(bytes: Uint8Array, sameTypes: string): string {
  const parts: string[] = [];
  let offset = 0;
  let field = 0;
  while (offset < bytes.length && (sameTypes === '' || field < sameTypes.length)) {
    const type = sameTypes === '' ? String.fromCharCode(bytes[offset++] ?? 0) : (sameTypes.charAt(field));
    const last = sameTypes !== '' && field === sameTypes.length - 1;
    if (/[A-Z]/.test(type) && !last) {
      if (offset + 4 > bytes.length) break;
      const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getInt32(0, false);
      offset += 4;
      if (length < 0 || length > bytes.length - offset) break;
      offset += length;
    } else {
      let end = offset;
      if (last) end = bytes.length;
      else while (end < bytes.length && (bytes[end] ?? 0) !== 0) end += 1;
      if ('mlgxtyh'.includes(type)) {
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(offset, end));
        const text = trimTrailingNul(decoded);
        parts.push('ghx'.includes(type) ? decodeMobiTextHtml(text) : text.trim());
      }
      offset = end + 1;
    }
    field += 1;
  }
  return parts.filter((part) => part.trim() !== '').join('\n\n');
}

/** Kotlin `String.trimEnd('\u0000')`（不用正则，避免控制字符门禁）。 */
function trimTrailingNul(value: string): string {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === '\u0000') end -= 1;
  return value.slice(0, end);
}

function defaultRandomId(): string {  const webCrypto = globalThis.crypto as Crypto | undefined;
  if (webCrypto === undefined) throw new Error('当前环境缺少 crypto.randomUUID');
  if (typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID();
  const bytes = webCrypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function joinPath(...parts: string[]): string {
  return parts.join('/').replace(/\/{2,}/g, '/');
}

/** L129-130 `isStandaloneDictionary(name)`。 */
export function isStandaloneDictionary(name: string): boolean {
  const dot = name.lastIndexOf('.');
  const extension = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  return STANDALONE_DICTIONARY_EXTENSIONS.includes(extension);
}

/** L300-312 `copyBounded(input, target, maxBytes)`。 */
export async function copyBounded(
  files: DictionaryFileSystem,
  target: string,
  source: Uint8Array,
  maxBytes: number,
): Promise<void> {
  if (source.length > maxBytes) throw new Error('词典文件超出大小上限');
  await files.writeFile(target, source);
}

/** `File` 的区间写：Kotlin 用 `outputStream().buffered().write(…)` 顺序追加，这里累积后一次写。 */
class SequentialWriter {
  private readonly chunks: Uint8Array[] = [];
  private total = 0;

  constructor(private readonly maxBytes: number) {}

  write(bytes: Uint8Array): void {
    this.total += bytes.length;
    if (this.total > this.maxBytes) throw new Error('词典释义数据超出上限');
    this.chunks.push(bytes);
  }

  get length(): number {
    return this.total;
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(this.total);
    let at = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }
}

/** `ReaderDictionaryStore`（Kotlin L26-314）。 */
export class ReaderDictionaryStore {
  private readonly files: DictionaryFileSystem;
  private readonly index: DictionaryIndexFactory;
  private readonly preferences: DictionaryPreferences;
  private readonly root: string;
  private readonly randomId: () => string;
  private readonly diskLock = new Mutex();

  constructor(deps: ReaderDictionaryStoreDeps) {
    this.files = deps.files;
    this.index = deps.index;
    this.preferences = deps.preferences;
    this.root = joinPath(deps.filesDir, DICTIONARY_STORE_NAME);
    this.randomId = deps.randomId ?? defaultRandomId;
  }

  /** L32 `suspend fun list()`。 */
  async list(): Promise<OfflineDictionary[]> {
    return this.onDisk(() => this.dictionaries());
  }

  /** L34-37 `suspend fun enable(id, enabled)`。 */
  async enable(id: string, enabled: boolean): Promise<OfflineDictionary[]> {
    return this.onDisk(async () => {
      this.preferences.putBoolean(id, enabled);
      return this.dictionaries();
    });
  }

  /** L39-48 `suspend fun remove(id)`。 */
  async remove(id: string): Promise<OfflineDictionary[]> {
    return this.onDisk(async () => {
      const found = (await this.dictionaries()).find((item) => item.id === id);
      if (found !== undefined) {
        const old = joinPath(this.root, found.id);
        const removed = joinPath(this.root, `.deleted-${found.id}`);
        const renamed = await this.files.rename(old, removed);
        if (!renamed) throw new Error('check failed: old.renameTo(removed)');
        await this.files.deleteRecursively(removed);
        this.preferences.remove(found.id);
      }
      return this.dictionaries();
    });
  }

  /** L50-86 `suspend fun lookup(query)`。 */
  async lookup(query: string): Promise<DictionaryResult[]> {
    return this.onDisk(async () => {
      const key = dictionaryKey(query);
      const results: DictionaryResult[] = [];
      for (const dictionary of (await this.dictionaries()).filter((item) => item.enabled)) {
        if (results.length >= DICTIONARY_MAX_RESULTS) break;
        const folder = joinPath(this.root, dictionary.id);
        const seen = new Set<string>();
        const type = await this.files.readText(joinPath(folder, 'type'));
        const db = await this.index.open(joinPath(folder, 'index.db'), { readOnly: true });
        try {
          const visited = new Set<string>();
          const find = async (lemma: string, depth: number): Promise<void> => {
            if (depth > DICTIONARY_LINK_DEPTH || visited.has(lemma) || results.length >= DICTIONARY_MAX_RESULTS) return;
            visited.add(lemma);
            const matches = await db.query<{ word: string; offset: number; length: number }>(
              DICTIONARY_LOOKUP_SQL,
              [lemma],
            );
            for (const match of matches) {
              if (results.length >= DICTIONARY_MAX_RESULTS) return;
              const marker = `${String(match.offset)}:${String(match.length)}`;
              if (seen.has(marker)) continue;
              seen.add(marker);
              const bytes = await this.files.readRange(joinPath(folder, 'definitions'), match.offset, match.length);
              const text = decodeDefinition(bytes, type);
              if (text.startsWith(DICTIONARY_LINK_PREFIX)) {
                await find(dictionaryKey(text.slice(DICTIONARY_LINK_PREFIX.length)), depth + 1);
              } else if (text.trim() !== '') {
                results.push({ dictionary: dictionary.name, word: match.word, definition: text });
              }
            }
          };
          await find(key, 0);
        } finally {
          await db.close();
        }
      }
      return results;
    });
  }

  /** L88-127 `suspend fun import(uris)`。 */
  async import(sources: readonly DictionarySourceFile[]): Promise<OfflineDictionary[]> {
    return this.onDisk(async () => {
      if (sources.length === 0) return this.dictionaries();
      if ((await this.dictionaries()).length >= DICTIONARY_MAX_LIBRARIES) {
        throw new Error('require failed: dictionaries().size < 20');
      }
      await this.files.mkdir(this.root);
      const id = this.randomId();
      const stage = joinPath(this.root, `.import-${id}`);
      await this.files.mkdir(stage);
      try {
        const first = sources[0] as DictionarySourceFile;
        if (sources.length === 1 && first.name.toLowerCase().endsWith('.zip')) {
          const archive = joinPath(stage, 'source.zip');
          await copyBounded(this.files, archive, first.bytes, DICTIONARY_MAX_DATA);
          const files = unzipSync(first.bytes);
          const records = Object.keys(files)
            .filter((name) => name.slice(name.lastIndexOf('/') + 1) !== '')
            .slice(0, DICTIONARY_MAX_ZIP_ENTRIES + 1);
          if (records.length > DICTIONARY_MAX_ZIP_ENTRIES) {
            throw new Error('require failed: records.size <= 2048');
          }
          const standalone = records.filter((name) => isStandaloneDictionary(name));
          const hasIfo = records.some((name) => name.toLowerCase().endsWith('.ifo'));
          if (standalone.length === 1 && !hasIfo) {
            const name = standalone[0] as string;
            await this.installStandalone(stage, name.slice(name.lastIndexOf('/') + 1), files[name] as Uint8Array);
          } else {
            const info = records.filter((name) => name.toLowerCase().endsWith('.ifo'));
            if (info.length !== 1) throw new Error('NoSuchElementException: .ifo');
            const infoName = info[0] as string;
            const folder = infoName.slice(0, Math.max(infoName.lastIndexOf('/'), 0));
            const sourcesMap = new Map<string, Uint8Array>();
            for (const name of records) {
              const parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
              if (parent !== folder) continue;
              sourcesMap.set(name.slice(name.lastIndexOf('/') + 1), files[name] as Uint8Array);
            }
            await this.install(stage, sourcesMap);
          }
          await this.files.deleteRecursively(archive);
        } else if (sources.length === 1 && isStandaloneDictionary(first.name)) {
          await this.installStandalone(stage, first.name, first.bytes);
        } else {
          if (sources.length > DICTIONARY_MAX_INPUTS) throw new Error('require failed: inputs.size <= 6');
          const names = new Set(sources.map((source) => source.name));
          if (names.size !== sources.length) throw new Error('require failed: distinct names');
          const map = new Map<string, Uint8Array>();
          for (const source of sources) map.set(source.name, source.bytes);
          await this.install(stage, map);
        }
        const moved = await this.files.rename(stage, joinPath(this.root, id));
        if (!moved) throw new Error('check failed: stage.renameTo(root/id)');
      } finally {
        await this.files.deleteRecursively(stage).catch(() => undefined);
      }
      return this.dictionaries();
    });
  }

  /** L132-173 `installStandalone(stage, name, input)`。 */
  private async installStandalone(stage: string, name: string, bytes: Uint8Array): Promise<void> {
    const source = joinPath(stage, 'source');
    await copyBounded(this.files, source, bytes, DICTIONARY_MAX_DATA);
    const temporaryPath = joinPath(stage, 'decoded');
    let title = '';
    let count = 0;
    const definitions = new SequentialWriter(DICTIONARY_MAX_DATA);
    const db = await this.index.open(joinPath(stage, 'index.db'), { readOnly: false });
    try {
      await db.transaction(async (tx) => {
        await tx.execute(DICTIONARY_CREATE_TABLE);
        const emit = (word: string, definition: string): void => {
          if (word.trim() === '') return;
          const encoded = new TextEncoder().encode(definition);
          if (encoded.length === 0 || encoded.length > DICTIONARY_MAX_DEFINITION) return;
          count += 1;
          if (count > DICTIONARY_MAX_ENTRIES || definitions.length + encoded.length > DICTIONARY_MAX_DATA) {
            throw new Error('require failed: count / offset budget');
          }
          void tx.execute(DICTIONARY_INSERT_STANDALONE, [dictionaryKey(word), word, definitions.length, encoded.length]);
          definitions.write(encoded);
        };
        if (name.toLowerCase().endsWith('.mdx')) {
          const temporary: MdxTemporaryWriter = new MemoryMdxTemporary();
          title = extractMdxEntries({ bytes }, temporary, emit);
        } else {
          title = extractMobiEntries(bytes, emit);
        }
        await tx.execute(DICTIONARY_CREATE_INDEX);
      });
      await this.files.writeFile(temporaryPath, definitions.toBytes());
      await this.files.writeFile(joinPath(stage, 'definitions'), definitions.toBytes());
    } finally {
      await db.close();
    }
    if (count === 0) throw new Error('require failed: count > 0');
    await this.files.writeText(joinPath(stage, 'type'), 'h');
    const display = (title.trim() !== '' ? title : name.slice(0, Math.max(name.lastIndexOf('.'), 0))).slice(0, 160);
    await this.files.writeText(joinPath(stage, 'name'), display);
    await this.files.deleteRecursively(source).catch(() => undefined);
  }

  /** L175-247 `install(stage, sources)`。 */
  private async install(stage: string, sources: ReadonlyMap<string, Uint8Array>): Promise<void> {
    const infoNames = [...sources.keys()].filter((name) => name.toLowerCase().endsWith('.ifo'));
    if (infoNames.length !== 1) throw new Error('NoSuchElementException: .ifo');
    const infoName = infoNames[0] as string;
    const stem = infoName.slice(0, -4);
    const infoBytes = sources.get(infoName) as Uint8Array;
    if (infoBytes.length > DICTIONARY_INFO_LIMIT) throw new Error('词典 ifo 超出大小上限');
    const info = (infoBytes.length > 0 ? new TextDecoder('utf-8').decode(infoBytes) : '').replace(/^\uFEFF/, '');
    const infoLines = info.split(/\r?\n/);
    if ((infoLines[0] ?? '').trim() !== STARDICT_IFO_HEADER) throw new Error('require failed: ifo header');
    const metadata = new Map<string, string>();
    for (const line of infoLines.slice(1)) {
      const at = line.indexOf('=');
      if (at <= 0) continue;
      metadata.set(line.slice(0, at), line.slice(at + 1).trim());
    }
    const version = metadata.get('version') ?? '';
    if (!STARDICT_VERSIONS.includes(version)) throw new Error('require failed: version');
    const offsetBits = metadata.has('idxoffsetbits') ? Number.parseInt(metadata.get('idxoffsetbits') ?? '0', 10) : 32;
    if (!STARDICT_OFFSET_BITS.includes(offsetBits)) throw new Error('require failed: idxoffsetbits');
    const expected = Number.parseInt(metadata.get('wordcount') ?? '0', 10);
    if (!(expected >= 1 && expected <= DICTIONARY_MAX_ENTRIES)) throw new Error('require failed: wordcount');
    const type = metadata.get('sametypesequence') ?? '';
    if (type.length > 32 || !/^[A-Za-z]*$/.test(type)) throw new Error('require failed: sametypesequence');

    const definitions = await this.asset(sources, `${stem}.dict`, `${stem}.dict.dz`);
    const db = await this.index.open(joinPath(stage, 'index.db'), { readOnly: false });
    try {
      await db.transaction(async (tx) => {
        await tx.execute(DICTIONARY_CREATE_TABLE);
        const index = await this.asset(sources, `${stem}.idx`, `${stem}.idx.gz`);
        let cursor = 0;
        for (let id = 0; id < expected; id += 1) {
          const read = readDictionaryWord(index, cursor);
          cursor = read.next;
          const offset =
            offsetBits === 64
              ? Number(new DataView(index.buffer, index.byteOffset + cursor, 8).getBigInt64(0, false))
              : new DataView(index.buffer, index.byteOffset + cursor, 4).getUint32(0, false);
          cursor += offsetBits === 64 ? 8 : 4;
          const length = new DataView(index.buffer, index.byteOffset + cursor, 4).getInt32(0, false);
          cursor += 4;
          if (offset < 0 || length < 1 || length > DICTIONARY_MAX_DEFINITION || offset > definitions.length - length) {
            throw new Error('require failed: offset/length');
          }
          await tx.execute(DICTIONARY_INSERT_STARDICT, [id, dictionaryKey(read.word), read.word, offset, length]);
        }
        if (cursor !== index.length) throw new Error('require failed: index.read() == -1');

        const aliases = metadata.has('synwordcount') ? Number.parseInt(metadata.get('synwordcount') ?? '0', 10) : 0;
        if (!(aliases >= 0 && aliases <= DICTIONARY_MAX_ENTRIES)) throw new Error('require failed: synwordcount');
        if (aliases > 0) {
          const syn = sources.get(`${stem}.syn`);
          if (syn === undefined) throw new Error('require failed: .syn');
          let at = 0;
          for (let alias = 0; alias < aliases; alias += 1) {
            const read = readDictionaryWord(syn, at);
            at = read.next;
            const id = new DataView(syn.buffer, syn.byteOffset + at, 4).getInt32(0, false);
            at += 4;
            if (!(id >= 0 && id < expected)) throw new Error('require failed: alias id');
            await tx.execute(DICTIONARY_INSERT_ALIAS, [dictionaryKey(read.word), read.word, id]);
          }
          if (at !== syn.length) throw new Error('require failed: syn index end');
        }
        await tx.execute(DICTIONARY_CREATE_INDEX);
      });
      await this.files.writeFile(joinPath(stage, 'definitions'), definitions);
    } finally {
      await db.close();
    }
    await this.files.writeText(joinPath(stage, 'type'), type);
    const bookName = (metadata.get('bookname') ?? '').slice(0, 160);
    await this.files.writeText(joinPath(stage, 'name'), bookName.trim() !== '' ? bookName : stem);
  }

  /** L249-256 `asset(sources, plain, compressed)`。 */
  private async asset(sources: ReadonlyMap<string, Uint8Array>, plain: string, compressed: string): Promise<Uint8Array> {
    const direct = sources.get(plain);
    if (direct !== undefined) return direct;
    const packed = sources.get(compressed);
    if (packed === undefined) throw new Error(`NullPointerException: ${compressed}`);
    return gunzipSync(packed);
  }

  /** L258-263 `dictionaries()`。 */
  private async dictionaries(): Promise<OfflineDictionary[]> {
    const entries = await this.files.list(this.root).catch(() => [] as readonly DictionaryDirEntry[]);
    const out: OfflineDictionary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory || entry.name.startsWith('.')) continue;
      const folder = joinPath(this.root, entry.name);
      const namePath = joinPath(folder, 'name');
      if (!(await this.files.exists(namePath))) continue;
      out.push({
        id: entry.name,
        name: await this.files.readText(namePath),
        enabled: this.preferences.getBoolean(entry.name, true),
      });
    }
    return out.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
  }

  /** L272-274 `onDisk { diskLock.withLock { action() } }`。 */
  private onDisk<T>(action: () => Promise<T>): Promise<T> {
    return this.diskLock.run(action);
  }
}

/** `kotlinx.coroutines.sync.Mutex` 的串行投影。 */
class Mutex {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(action: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release: () => void = () => undefined;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await action();
    } finally {
      release();
    }
  }
}

/** `extractMdxEntries` 要的临时文件（Kotlin `File temporary`）。 */
export interface MdxTemporaryWriter {
  write(bytes: Uint8Array): void;
  length(): number;
  read(start: number, size: number): Uint8Array;
}

/** 内存版临时文件（Kotlin 侧落盘，Web 侧先累积；`installStandalone` 会把结果写进 definitions）。 */
class MemoryMdxTemporary implements MdxTemporaryWriter {
  private buffer = new Uint8Array(0);

  write(bytes: Uint8Array): void {
    const next = new Uint8Array(this.buffer.length + bytes.length);
    next.set(this.buffer, 0);
    next.set(bytes, this.buffer.length);
    this.buffer = next;
  }

  length(): number {
    return this.buffer.length;
  }

  read(start: number, size: number): Uint8Array {
    return this.buffer.subarray(start, start + size);
  }
}
