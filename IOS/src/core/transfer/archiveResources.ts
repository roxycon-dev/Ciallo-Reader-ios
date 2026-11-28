import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { portableEntryPath, type PortableEntry, type PortableRow } from './portableFormat';
import { requireTransfer } from './transferWire';
import { importedCoverSourceScope, restoredCoverRow } from './importedCoverReference';

/** `PortableArchive.kt:109` / `ArchiveImporter.kt:62` — the four payload paths. */
const payloadColumns = ['filePath', 'coverUri', 'localThumbPath', 'coverPath'] as const;
/** `ArchiveImporter.kt:61` `text.replace("@FILES@", files)` applies to every string
 * column, so an embedded placeholder is a path too. */
const placeholder = /@FILES@\/([^\s"'<>()[\]{}\\]*)/g;

/** Incoming paths can resolve only to files in the inspected archive. A sender
 * cannot point an imported book at an existing receiver document or key store. */
export class ArchiveResources {
  private readonly files = new Map<string, PortableEntry>();
  private readonly directories = new Set<string>();
  constructor(entries: ReadonlyMap<string, PortableEntry>, private readonly filesRoot: string) {
    portableEntryPath(`files/${filesRoot}`);
    for (const [path, entry] of entries) {
      if (!path.startsWith('files/')) continue;
      portableEntryPath(path); requireTransfer(entry.path === path, '资源清单键不一致');
      const relative = path.slice(6); this.files.set(relative, entry);
      let parent = relative.lastIndexOf('/');
      while (parent > 0) { this.directories.add(relative.slice(0, parent)); parent = relative.lastIndexOf('/', parent - 1); }
    }
  }
  private relative(path: string): string | null {
    const value = path.startsWith('file://') ? path.slice(7) : path;
    const androidFiles = /^\/data\/(?:data\/[^/]+|user(?:_de)?\/\d+\/[^/]+)\/files\/(.+)$/.exec(value)?.[1];
    // Some Room 15 comic rows contain Android's other spelling of the app-files root.
    // An absolute name still resolves only when its app-relative member is in the archive.
    const relative = value.startsWith('@FILES@/') ? value.slice(8) : androidFiles ?? value;
    try { portableEntryPath(`files/${relative}`); return relative; } catch { return null; }
  }
  hash(path: string): string | null { const relative = this.relative(path); return relative === null ? null : this.files.get(relative)?.sha256 ?? null; }
  originalIdentity(path: string): string | null {
    const relative = this.relative(path); if (relative === null) return null;
    const file = this.files.get(relative); return file ? `file:${file.sha256}` : null;
  }
  directoryIdentity(path: string, book: PortableRow): string | null {
    const relative = this.relative(path); if (relative === null) return null;
    if (!this.directories.has(relative)) return null;
    const hash = sha256.create(), encoder = new TextEncoder(), prefix = `${relative}/`;
    const files = [...this.files.entries()].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    for (const [key, entry] of files) hash.update(encoder.encode(`${key.slice(prefix.length)}${entry.sha256}`));
    hash.update(encoder.encode(book.contentType as string));
    if (book.totalChapters === 0) hash.update(encoder.encode(`${book.title}\0${book.author}\0${String(book.filePath).replace(/^file:\/\//, '')}`));
    return `body:${bytesToHex(hash.digest())}`;
  }
  relocate(path: string, allowRemote = true): string {
    if (allowRemote && /^https?:\/\//.test(path)) return path;
    const relative = this.relative(path);
    return relative !== null && (this.files.has(relative) || this.directories.has(relative)) ? `${this.filesRoot}/${relative}` : '';
  }
  body(content: string, contentType: string): string {
    if (contentType === 'COMIC' && content.trim() && !content.includes('[IMG:')) return this.relocate(content.trim());
    return content.replace(/\[IMG:([^\]]+)]/g, (_match, path: string) => { const relocated = this.relocate(path); return relocated ? `[IMG:${relocated}]` : ''; });
  }
  /** Export writes the placeholder into **every** string column
   * (`PortableArchive.kt:107-113` `row.put(key, converted.replace(root, "@FILES@"))`)
   * and import replaces it in every string column again (`ArchiveImporter.kt:60-64`).
   * Rewriting only the four payload paths therefore left a literal `@FILES@/…` — a
   * path that exists on neither device — in columns such as `favorites.coverUrl`,
   * `god_moments.coverSource` and `reading_records`-style text. Each occurrence still
   * resolves through the same manifest lookup as a payload path, so an absolute name
   * that is not in the archive disappears instead of naming a receiver file. */
  private replacePlaceholders(value: string): string {
    const whole = this.relocate(value);
    if (whole) return whole;
    return value.replace(placeholder, (_match, relative: string) => this.relocate(relative));
  }
  row(row: PortableRow): PortableRow {
    const output = { ...restoredCoverRow(row) };
    for (const key of payloadColumns) {
      const value = output[key];
      if (typeof value !== 'string') continue;
      if (key === 'coverUri' && isImportedMediaReference(value) && importedCoverSourceScope(row.sourceId) !== null) continue;
      output[key] = this.relocate(value, key !== 'filePath');
    }
    for (const [key, value] of Object.entries(output)) {
      if (typeof value !== 'string' || !value.includes('@FILES@')) continue;
      // The four payload paths were relocated (or deliberately blanked) above.
      if ((payloadColumns as readonly string[]).includes(key)) continue;
      output[key] = this.replacePlaceholders(value);
    }
    return output;
  }
}
