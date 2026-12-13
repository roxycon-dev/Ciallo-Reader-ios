/**
 * Backup archive NDJSON format — port of Android `BackupArchive.kt` row encoding / parsing.
 *
 * First line: {"version":1,"schema":12}
 * Then:       {"table":"...","row":{...}}
 * filesDir path is replaced with @FILES@.
 */

import { BACKUP_TABLES } from '@core/db/schemaV12';
import { readBookmarkAnchor, takeBookmarkExtension, type BookmarkAnchor } from '@core/library/bookmarkAnchor';

export const BACKUP_HEADER = { version: 1, schema: 12 } as const;

/**
 * Kotlin `BackupArchive.kt` L22-24 — the directories under `context.filesDir` that belong
 * to the user's own library and must travel with a backup. Mirrored verbatim so an iOS
 * export is byte-compatible with an Android one (same `files/<relative>` entry names).
 *
 * Lives next to the path substitution because the platform-relative branch below needs the
 * same allowlist; `backupArchive.ts` re-exports it so existing importers keep working.
 */
const OWNED_NAMES = new Set([
  'imports',
  'epub_images',
  'docx_images',
  'fb2_images',
  'mobi_images',
  'epub_covers',
  'fb2_covers',
  'mobi_covers',
  'comic_covers',
  'download_covers',
  'god_covers',
  'sample_comic',
  'chapter_catalogs',
]);

/** Kotlin `BackupArchive.kt` L24 `owned(name)`. */
export function isOwnedFilesDir(name: string): boolean {
  return (
    OWNED_NAMES.has(name) ||
    name.startsWith('comics_') ||
    name.startsWith('restored_') ||
    name.startsWith('custom_poster_') ||
    name.startsWith('custom_background_') ||
    name.startsWith('custom_app_bg_') ||
    name.startsWith('custom_font_')
  );
}

/**
 * Explicit marker for "the `FileSystemApi` is already rooted at the platform's private
 * Data directory".
 *
 * On iOS `platform.fs` is rooted at Capacitor `Directory.Data` (== the app's Documents
 * directory) and every persisted path is stored **relative to that root** (`imports/…`,
 * `epub_covers/…`). There is no absolute `filesDir` string to substitute, so a plain
 * `''` cannot express it: empty already means "this caller configured no files root"
 * and must keep behaving that way (no scan, no placeholder rewrite). `.` is the real
 * relative path of that root — `normalizeFsPath('.') === ''` in both the in-memory and
 * native adapters — so it names the configured root without making the default
 * permissive.
 */
export const PLATFORM_DATA_FILES_ROOT = '.';

/** True for {@link PLATFORM_DATA_FILES_ROOT}. */
export function isPlatformDataFilesRoot(filesRoot: string): boolean {
  return filesRoot === PLATFORM_DATA_FILES_ROOT;
}

/**
 * The path handed to `FileSystemApi` for a configured files root. The platform Data root
 * is the empty (rooted) path; absolute Android roots are passed through unchanged.
 */
export function filesRootFsPath(filesRoot: string): string {
  if (filesRoot === '') return '';
  if (isPlatformDataFilesRoot(filesRoot)) return '';
  return filesRoot.replace(/\/+$/, '');
}

/**
 * Kotlin `BackupArchive.tables` (BackupArchive.kt lines 19..21) — the single source
 * of truth for the 12 archived tables and their **export order**. It now aliases
 * `BACKUP_TABLES` in `schemaV12.ts` instead of restating the list, so the export
 * order, the restore whitelist and the per-table column validation can never drift.
 */
export const BACKUP_TABLES_ORDER: readonly string[] = BACKUP_TABLES;

export const MAX_CONTENT_LENGTH = 256_000;
/**
 * Kotlin `BackupArchive.readBoundedLine` (BackupArchive.kt 194..203):
 *
 * ```kotlin
 * require(line.length < 512 * 1024) { "备份行过大" }
 * line.append(ch.toChar())
 * ```
 *
 * The guard runs **before** the append, so the longest line that can survive is
 * exactly `512 * 1024` chars: a 524 288-char line followed by `\n` is returned
 * normally, and only the 524 289-th character trips the guard. Hence the strict `>`
 * here — `>=` would reject the boundary line Kotlin still accepts.
 */
export const MAX_LINE_BYTES = 512 * 1024;
export const MAX_ROWS = 1_000_000;

export function encodeRowLine(table: string, row: Record<string, unknown>): string {
  const fields = { ...row };
  const extension = takeBookmarkExtension(table, fields);
  return JSON.stringify({ table, row: fields, ...extension });
}

export function parseRowLine(line: string): { table: string; row: Record<string, unknown>; bookmarkAnchor?: BookmarkAnchor } {
  const obj = JSON.parse(line) as { table?: unknown; row?: unknown; bookmarkAnchor?: unknown };
  if (typeof obj.table !== 'string' || typeof obj.row !== 'object' || obj.row === null) {
    throw new Error('无效的备份行');
  }
  const anchor = obj.table === 'bookmarks' ? readBookmarkAnchor(obj.bookmarkAnchor) : null;
  return { table: obj.table, row: obj.row as Record<string, unknown>, ...(anchor ? { bookmarkAnchor: anchor } : {}) };
}

/**
 * Split NDJSON text on LF; reject lines over the max line budget.
 *
 * Kotlin `readBoundedLine` terminates on char 10 only and treats every other byte —
 * including `\r` — as part of the line, so a CRLF archive keeps the `\r` inside the
 * record. Both `org.json.JSONObject` and `JSON.parse` tolerate trailing whitespace, so
 * this stays round-trip-safe either way; keeping it is what the Kotlin source does.
 */
export function parseBoundedLines(text: string): string[] {
  const raw = text.split('\n');
  const lines: string[] = [];
  const last = raw.length - 1;
  for (let i = 0; i < raw.length; i += 1) {
    const line = raw[i] ?? '';
    if (i === last && line === '') break;
    if (line.length > MAX_LINE_BYTES) {
      throw new Error('备份行过大');
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Export side: absolute files-dir prefix → `@FILES@` (Kotlin
 * `c.getString(i).replace(root, "@FILES@")`).
 *
 * Platform-relative mode ({@link PLATFORM_DATA_FILES_ROOT}) has no absolute prefix to
 * replace. Its DB values are already root-relative (`imports/…`), so only values that
 * name an owned top-level directory/file are prefixed with the placeholder — this keeps
 * an iOS backup restorable on Android (where the placeholder becomes the absolute
 * filesDir) without rewriting titles/notes that merely contain a slash.
 */
export function replaceFilesPath(value: string, filesRoot: string, placeholder = '@FILES@'): string {
  if (filesRoot === '') return value;
  if (isPlatformDataFilesRoot(filesRoot)) return prefixPlatformRelativePath(value, placeholder);
  return value.split(filesRoot).join(placeholder);
}

/**
 * A root-relative value is an owned on-disk path when its first segment is an owned
 * directory/file name. Absolute paths, traversal and values already carrying the
 * placeholder are never candidates.
 */
function isOwnedRelativePath(path: string, placeholder: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  if (
    normalized === '' ||
    normalized.startsWith('/') ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.startsWith(`${placeholder}/`)
  ) {
    return false;
  }
  return isOwnedFilesDir(normalized.split('/')[0] ?? '');
}

function prefixPlatformRelativePath(value: string, placeholder: string): string {
  // Chapter bodies embed image references as `[IMG:<path>|w|h]`; rewriting only a value
  // that *starts* with an owned directory would leave inline EPUB images device-relative
  // and break an iOS→Android restore. Rewrite those tokens in place, never prose.
  const prefixed = value.replace(/\[IMG:([^|\]]+)/g, (match, path: string) =>
    isOwnedRelativePath(path, placeholder) ? `[IMG:${placeholder}/${path}` : match,
  );
  return isOwnedRelativePath(prefixed, placeholder) ? `${placeholder}/${prefixed}` : prefixed;
}

/**
 * Restore side of {@link replaceFilesPath} — Kotlin `BackupArchive.restore` line 175:
 * `is String -> value.replace("@FILES@", root)`.
 *
 * Without it the placeholder written at export time survives into the database as a
 * literal `@FILES@/…` path and every cover / import reference is dead on disk.
 * `filesRoot === ''` means the caller has no real root to point at (the `BackupService`
 * default), so the value is left untouched instead of being rewritten to a bare suffix.
 *
 * Platform-relative mode rewrites the placeholder to the empty prefix, turning an
 * Android `@FILES@/imports/x` into the iOS root-relative `imports/x`.
 */
export function restoreFilesPath(value: string, filesRoot: string, placeholder = '@FILES@'): string {
  if (filesRoot === '') return value;
  if (isPlatformDataFilesRoot(filesRoot)) {
    return value.split(`${placeholder}/`).join('').split(placeholder).join('');
  }
  return value.split(placeholder).join(filesRoot);
}
