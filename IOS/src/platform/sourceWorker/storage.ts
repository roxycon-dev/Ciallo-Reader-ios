import type { FileStoragePort, KeyValueStorage } from '@core/source/js/jsPlatform';
import type { FileSystemApi } from '@platform/interfaces';
import type { EnginePreferences } from './engine';

export function preferencePort(store: EnginePreferences): KeyValueStorage {
  const put = (key: string, value: string): void => store.update({ ...store.values, [key]: value });
  return {
    getString: (key) => store.values[key] ?? null,
    getBoolean: (key, fallback) => key in store.values ? store.values[key] === 'true' : fallback,
    getInt: (key, fallback) => key in store.values ? Number(store.values[key]) : fallback,
    putString: put, putBoolean: (key, value) => put(key, String(value)), putInt: (key, value) => put(key, String(value)),
    remove: (key) => { const values = { ...store.values }; delete values[key]; store.update(values); },
    clear: () => store.update({}),
  };
}

/** Synchronous script-cache view with awaited writes to the app-private filesystem. */
export async function sourceFileStorage(fs: FileSystemApi, assets: Record<string, string>): Promise<FileStoragePort & { flush(): Promise<void> }> {
  const files = new Map<string, Uint8Array>();
  const failures = new Map<string, unknown>();
  let writes = Promise.resolve();
  let cacheBytes = 0;
  const load = async (name: string): Promise<void> => {
    const path = `js_sources/${name}`;
    const maximum = name === 'index.json' ? 1024 * 1024 : 512 * 1024;
    try {
      // Check before asking Capacitor to base64 encode a potentially large file.
      if (fs.size && await fs.size(path) > maximum) return;
      const bytes = await fs.readFile(path);
      if (bytes.length > maximum || cacheBytes + bytes.length > 32 * 1024 * 1024) return;
      cacheBytes += bytes.length;
      files.set(path, bytes);
    } catch { /* A missing or corrupt entry must not hide the other scripts. */ }
  };
  await load('index.json');
  const index = files.get('js_sources/index.json');
  let names: string[] | null = null;
  if (index) {
    try {
      const rows: unknown = JSON.parse(new TextDecoder().decode(index));
      if (Array.isArray(rows) && rows.length <= 500) {
        names = rows.flatMap((row: unknown) => {
          const file = row && typeof row === 'object' && 'fileName' in row ? row.fileName : null;
          return typeof file === 'string' ? [file] : [];
        });
      }
    } catch { /* A damaged index will be reseeded from the app bundle. */ }
  }
  // Read the active definitions first. Inactive versions from an interrupted
  // update cannot push the current scripts out of the file or memory budget.
  if (!names) names = (await fs.list('js_sources').catch(() => [])).map((name) => name.replace(/^js_sources\//, ''));
  const scripts = [...new Set(names.filter((name) => /^[\w.-]+\.js$/.test(name) && !name.includes('..')))].slice(0, 500);
  for (let start = 0; start < scripts.length; start += 4) {
    await Promise.all(scripts.slice(start, start + 4).map(load));
  }
  const persist = (path: string, action: () => Promise<void>): void => {
    writes = writes.then(async () => {
      try {
        if (path === 'js_sources/index.json' && [...failures.keys()].some((key) => key !== path)) throw new Error('书源脚本未完整保存，未提交新索引');
        await action(); failures.delete(path);
      } catch (error) { failures.set(path, error); }
    });
  };
  const write = (path: string, bytes: Uint8Array): void => {
    const index = path === 'js_sources/index.json';
    const nextBytes = cacheBytes - (files.get(path)?.length ?? 0) + bytes.length;
    if (bytes.length > (index ? 1024 * 1024 : 512 * 1024) || nextBytes > (index ? 32 : 31) * 1024 * 1024) throw new Error('书源缓存超过内存容量上限');
    const snapshot = bytes.slice();
    cacheBytes = nextBytes;
    files.set(path, snapshot);
    persist(path, () => fs.writeFileAtomic ? fs.writeFileAtomic(path, snapshot) : fs.writeFile(path, snapshot));
  };
  return {
    filesDir: () => '', cacheDir: () => 'cache',
    exists: (path) => files.has(path.replace(/^\//, '')),
    readBytes: (path) => files.get(path.replace(/^\//, ''))?.slice() ?? null,
    readText: (path) => { const bytes = files.get(path.replace(/^\//, '')); return bytes ? new TextDecoder().decode(bytes) : null; },
    writeBytes: (path, bytes) => write(path.replace(/^\//, ''), bytes),
    writeText: (path, text) => write(path.replace(/^\//, ''), new TextEncoder().encode(text)),
    delete(path) { const normalized = path.replace(/^\//, ''); cacheBytes -= files.get(normalized)?.length ?? 0; files.delete(normalized); persist(normalized, () => fs.delete(normalized)); },
    mkdirs() {}, length: (path) => files.get(path.replace(/^\//, ''))?.byteLength ?? 0,
    toFileUrl: (path) => `file://${path}`, readAsset: (path) => assets[path] ?? null,
    listFiles: (directory) => [...files.keys()].filter((path) => path.startsWith(`${directory.replace(/^\//, '')}/`)),
    flush: async () => { await writes; if (failures.size) throw [...failures.values()][0]; },
  };
}

/**
 * The reader's temporary chapter images can exceed the 512 KiB script limit.
 * Keep their write queue and memory budget independent of the source index.
 * A file URL only becomes usable after the native write has succeeded.
 */
export function sourceImageStorage(fs: FileSystemApi, assets: Record<string, string>): FileStoragePort {
  const budget = 16 * 1024 * 1024;
  const files = new Map<string, Uint8Array>();
  const pending = new Map<string, Promise<void>>();
  let allocated = 0;
  let writes = Promise.resolve();
  let lastWrite = writes;
  const remove = (path: string) => {
    allocated -= files.get(path)?.byteLength ?? 0;
    files.delete(path);
  };
  const check = (path: string) => {
    if (!/^cache\/ehimg\/[\da-f]{1,8}\.img$/.test(path)) throw new Error('章节图片缓存路径无效');
  };
  const write = (path: string, data: Uint8Array) => {
    check(path);
    const active = pending.get(path);
    if (active) { lastWrite = active; return; }
    if (!data.length || data.length > budget) throw new Error('章节图片超过缓存上限');
    remove(path);
    while (files.size && (allocated + data.length > budget || files.size + pending.size >= 64)) {
      remove(files.keys().next().value!);
    }
    if (allocated + data.length > budget || pending.size >= 64) throw new Error('章节图片缓存繁忙');
    const bytes = data.slice();
    allocated += bytes.byteLength;
    lastWrite = writes.then(async () => {
      try {
        if (fs.writeFileAtomic) await fs.writeFileAtomic(path, bytes);
        else await fs.writeFile(path, bytes);
        files.set(path, bytes);
      } catch (error) {
        allocated -= bytes.byteLength;
        throw error;
      } finally { pending.delete(path); }
    });
    pending.set(path, lastWrite);
    // The reader can fall back immediately. A failure must not poison the
    // next image's independent write, or reach the source-install queue.
    writes = lastWrite.catch(() => {});
  };
  return {
    filesDir: () => '', cacheDir: () => 'cache', mkdirs() {},
    readAsset: (path) => assets[path] ?? null,
    exists: (path) => files.has(path),
    length: (path) => files.get(path)?.byteLength ?? 0,
    readBytes: (path) => files.get(path)?.slice() ?? null,
    readText: (path) => files.has(path) ? new TextDecoder().decode(files.get(path)) : null,
    writeBytes: write, writeText: (path, value) => write(path, new TextEncoder().encode(value)),
    listFiles: (dir) => [...files.keys()].filter((path) => path.startsWith(dir + '/')),
    toFileUrl: (path) => `file://${path}`,
    delete(path) {
      check(path);
      writes = writes.then(async () => { remove(path); await fs.delete(path).catch(() => {}); });
      lastWrite = writes;
    },
    flush: () => lastWrite,
  };
}
