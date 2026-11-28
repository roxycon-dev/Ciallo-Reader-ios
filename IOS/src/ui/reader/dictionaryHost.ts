/**
 * 离线词典库的宿主装配 —— `data/ReaderDictionaryStore.kt:26` 的 `context` 依赖在 iOS 侧的来源。
 *
 * Kotlin 的 `ReaderDictionaryStore(context)` 从 `Context` 上取四样东西：
 *   · `app.filesDir`             → `root = filesDir/reader_dictionaries`
 *   · `app.getSharedPreferences("reader_dictionaries", MODE_PRIVATE)`
 *   · `app.contentResolver`      → `openInputStream(uri)` / `query(DISPLAY_NAME)`
 *   · `SQLiteDatabase.openDatabase`
 * 这里用 `@platform` 的 `FileSystemApi` / `SQLiteDatabase` / `DocumentPort` 拼出同一形状。
 *
 * 为什么 `ReaderDictionaryStore` 用「注入四个端口」而不是直接拿 `PlatformBundle`：
 * 词典库是**纯 core**（`src/core/data/**` 不许碰 DOM / Capacitor，见 E61），
 * 端口注入是唯一合规的形状；本文件是 `src/ui/**`，允许 `getPlatform()`。
 */
import { ReaderDictionaryStore } from '@core/data/readerDictionaryStore';
import type {
  DictionaryDirEntry,
  DictionaryFileSystem,
  DictionaryIndexDatabase,
  DictionaryIndexFactory,
  DictionaryPreferences,
  DictionarySourceFile,
} from '@core/data/readerDictionaryStore';
import type { SQLiteDatabase } from '@platform/interfaces';
import { getPlatform } from '@platform/index';

/** L28 `File(app.filesDir, "reader_dictionaries")` 的根目录名。 */
export const DICTIONARY_ROOT_DIR = 'reader_dictionaries';
/** L29 `getSharedPreferences("reader_dictionaries", MODE_PRIVATE)`。 */
export const DICTIONARY_PREFS_KEY = 'reader_dictionaries';
/** L284 `File(folder, "index.db").path`。 */
export const DICTIONARY_INDEX_FILE = 'index.db';

/** `FileSystemApi` → `DictionaryFileSystem`。 */
function createDictionaryFiles(): DictionaryFileSystem {
  const platform = getPlatform();
  const fs = platform.fs;
  return {
    exists: (path) => fs.exists(path),
    async mkdir(path) {
      // `File.mkdirs()`：目录按需创建，`FileSystemApi` 没有 mkdir —— 用零字节占位文件
      // 标记目录存在（与 `listeningHost` 的 `.keep` 同一手法），失败时忽略（写入时才真报错）。
      try {
        await fs.writeFile(`${path}/.keep`, new Uint8Array(0));
      } catch {
        // 已存在 / 宿主不支持目录标记
      }
    },
    writeFile: (path, data) => fs.writeFile(path, data),
    readFile: (path) => fs.readFile(path),
    async readText(path) {
      return new TextDecoder('utf-8', { fatal: false }).decode(await fs.readFile(path));
    },
    writeText: (path, value) => fs.writeFile(path, new TextEncoder().encode(value)),
    async list(path): Promise<readonly DictionaryDirEntry[]> {
      const names = await fs.list(path);
      const entries: DictionaryDirEntry[] = [];
      for (const name of names) {
        const isDirectory = await fs
          .exists(`${path}/${name}/.keep`)
          .catch(() => false);
        entries.push({ name, isDirectory });
      }
      return entries;
    },
    async rename(from, to) {
      if (fs.move !== undefined) {
        try {
          await fs.move(from, to);
          return true;
        } catch {
          return false;
        }
      }
      // 没有 `move` 时退化为「拷贝 + 删源」（目录场景由 `list` 逐个文件处理）
      try {
        const names = await fs.list(from);
        for (const name of names) {
          const bytes = await fs.readFile(`${from}/${name}`);
          await fs.writeFile(`${to}/${name}`, bytes);
          await fs.delete(`${from}/${name}`);
        }
        return true;
      } catch {
        return false;
      }
    },
    async deleteRecursively(path) {
      const names = await fs.list(path).catch(() => [] as string[]);
      for (const name of names) {
        await fs.delete(`${path}/${name}`).catch(() => undefined);
      }
      await fs.delete(path).catch(() => undefined);
    },
    async readRange(path, offset, length) {
      if (fs.readRange !== undefined) return fs.readRange(path, offset, length);
      const bytes = await fs.readFile(path);
      return bytes.subarray(offset, offset + length);
    },
    async length(path) {
      if (fs.size !== undefined) return fs.size(path);
      const bytes = await fs.readFile(path).catch(() => new Uint8Array(0));
      return bytes.length;
    },
  };
}

/** `SQLiteDatabase` → `DictionaryIndexDatabase`（单库、无跨库事务）。 */
function wrapDatabase(db: SQLiteDatabase): DictionaryIndexDatabase {
  return {
    async execute(sql, params) {
      await db.execute(sql, params === undefined ? undefined : [...params]);
    },
    query: <T>(sql: string, params?: readonly (string | number | null | Uint8Array)[]) =>
      db.query<T>(sql, params === undefined ? undefined : [...params]),
    async transaction(operation) {
      if (db.transaction !== undefined) {
        await db.transaction(async (tx) => operation(wrapDatabase(tx as SQLiteDatabase)));
        return;
      }
      // 宿主无事务：顺序执行（与 Kotlin `beginTransaction` 的可观测差异登记在 E221）
      await operation(wrapDatabase(db));
    },
    close: () => db.close(),
  };
}

/**
 * `SQLiteDatabase.openDatabase(path, null, OPEN_READONLY | CREATE_IF_NECESSARY)` 的等价物。
 *
 * `@platform` 的 `SQLiteDatabase` 是「一个实例 = 一个文件」，所以每次 `open` 新建一个
 * 实例并 `open({ name: path })`；`readOnly` 只是记录（宿主不支持只读打开，
 * 由 `ReaderDictionaryStore` 自己保证查词路径不写）。
 */
function createIndexFactory(): DictionaryIndexFactory {
  const platform = getPlatform();
  return {
    async open(path, options) {
      void options;
      const db: SQLiteDatabase = platform.db;
      // 同一实例复用（`@capacitor-community/sqlite` 的 `open` 幂等）；
      // 若要并发打开多个词典文件，宿主需提供 `createDatabase(name)` 工厂 —— 见 E221。
      await db.open({ name: path });
      return wrapDatabase(db);
    },
  };
}

/** `SharedPreferences("reader_dictionaries")` 的 localStorage 投影。 */
function createDictionaryPreferences(storage?: Storage): DictionaryPreferences {
  const store = storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
  const read = (key: string): string | null => {
    if (store === null) return null;
    try {
      return store.getItem(`${DICTIONARY_PREFS_KEY}:${key}`);
    } catch {
      return null;
    }
  };
  const write = (key: string, value: string): void => {
    if (store === null) return;
    try {
      store.setItem(`${DICTIONARY_PREFS_KEY}:${key}`, value);
    } catch {
      // 配额满：与 Kotlin `apply()` 失败一致（下次读回落默认 true）
    }
  };
  return {
    getBoolean: (key, fallback) => {
      const raw = read(key);
      if (raw === null) return fallback;
      return raw === 'true';
    },
    putBoolean: (key, value) => write(key, value ? 'true' : 'false'),
    remove: (key) => {
      if (store === null) return;
      try {
        store.removeItem(`${DICTIONARY_PREFS_KEY}:${key}`);
      } catch {
        // 同上
      }
    },
  };
}

/** `app.filesDir` 在 Web 侧的等价路径（Capacitor 的 Filesystem 根）。 */
export function dictionaryFilesDir(): string {
  return 'files';
}

/** 建一个词典库（`ReaderDictionaryStore(context)` 的等价调用）。 */
export function createReaderDictionaryDeps(): ReaderDictionaryStore {
  const root = dictionaryFilesDir();
  return new ReaderDictionaryStore({
    files: createDictionaryFiles(),
    index: createIndexFactory(),
    preferences: createDictionaryPreferences(),
    filesDir: root,
  });
}

/**
 * L86-88 `ActivityResultContracts.OpenMultipleDocuments()` 的端口投影：
 * 把 `DocumentPort.pickFile` 的结果收敛成 `DictionarySourceFile[]`。
 */
export async function pickDictionaryFiles(): Promise<readonly DictionarySourceFile[]> {
  const picked = await getPlatform().documents.pickFile({ accept: '*/*', multiple: true });
  return picked.map((file) => ({ name: file.name, bytes: file.bytes }));
}
