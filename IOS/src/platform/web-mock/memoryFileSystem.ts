import type { FileSystemApi } from '@platform/interfaces';

export function normalizeFsPath(path: string): string {
  const unified = path.replace(/\\/g, '/');
  const parts: string[] = [];
  for (const seg of unified.split('/')) {
    if (seg === '' || seg === '.') {
      continue;
    }
    if (seg === '..') {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

/**
 * In-memory `FileSystemApi` (tests + browser dev).
 *
 * Modification times are tracked so `lastModified()` behaves like the native adapter
 * (`java.io.File.lastModified()` / iOS `Filesystem.stat().mtime`):
 * - `writeFile` stamps "now" (from the injectable {@link MemoryFileSystem.clock}),
 * - `move` **keeps** the source stamp — a rename does not touch the file on disk,
 * - `delete` drops the entry, so a re-write after delete gets a fresh stamp
 *   (exactly the sequence `AutoBackupStore.write` performs),
 * - `readFile` / `list` / `exists` never change it.
 */
export class MemoryFileSystem implements FileSystemApi {
  private readonly files = new Map<string, Uint8Array>();
  private readonly mtimes = new Map<string, number>();

  constructor(private readonly clock: () => number = Date.now) {}

  async size(path: string): Promise<number> { const data = this.files.get(normalizeFsPath(path)); if (!data) throw new Error('file not found'); return data.length; }

  async lastModified(path: string): Promise<number> {
    const key = normalizeFsPath(path);
    const mtime = this.mtimes.get(key);
    if (!this.files.has(key) || mtime === undefined) throw new Error(`file not found: ${key}`);
    return mtime;
  }

  async move(from: string, to: string): Promise<void> { const source = normalizeFsPath(from), target = normalizeFsPath(to), data = this.files.get(source); if (!data) throw new Error('file not found'); if (source === target) return; this.files.set(target, data); this.files.delete(source); const mtime = this.mtimes.get(source); this.mtimes.delete(source); if (mtime !== undefined) this.mtimes.set(target, mtime); }

  /** Test hook: pin a file's mtime so ordering can be asserted without wall-clock races. */
  setLastModified(path: string, mtime: number): void {
    const key = normalizeFsPath(path);
    if (!this.files.has(key)) throw new Error(`file not found: ${key}`);
    this.mtimes.set(key, mtime);
  }

  async readFile(path: string): Promise<Uint8Array> {
    const key = normalizeFsPath(path);
    const data = this.files.get(key);
    if (!data) {
      throw new Error(`file not found: ${key}`);
    }
    return data.slice();
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    const key = normalizeFsPath(path);
    this.files.set(key, data.slice());
    this.mtimes.set(key, this.clock());
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(normalizeFsPath(path));
  }

  async delete(path: string): Promise<void> {
    const key = normalizeFsPath(path);
    this.files.delete(key);
    this.mtimes.delete(key);
  }

  async list(dir: string): Promise<string[]> {
    const prefix = normalizeFsPath(dir);
    const names = new Set<string>();
    for (const key of this.files.keys()) {
      if (prefix === '') {
        const first = key.split('/')[0];
        if (first) {
          names.add(first);
        }
        continue;
      }
      if (!key.startsWith(prefix + '/')) {
        continue;
      }
      const rest = key.slice(prefix.length + 1);
      const first = rest.split('/')[0];
      if (first) {
        names.add(first);
      }
    }
    return [...names].sort();
  }

  clear(): void {
    this.files.clear();
    this.mtimes.clear();
  }
}

export function createMemoryFileSystem(clock?: () => number): MemoryFileSystem {
  return new MemoryFileSystem(clock);
}
