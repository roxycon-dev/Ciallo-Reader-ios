import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** Offset in unindented chapter source, not in the rendered DOM. */
export interface BookmarkAnchor {
  rawTextOffset: number;
  rawTextHash: string;
}

export function readBookmarkAnchor(value: unknown): BookmarkAnchor | null {
  if (!value || typeof value !== 'object') return null;
  const { rawTextOffset, rawTextHash } = value as Partial<BookmarkAnchor>;
  if (typeof rawTextOffset !== 'number' || !Number.isSafeInteger(rawTextOffset) ||
      rawTextOffset < 0 || rawTextOffset > 0x7fffffff ||
      typeof rawTextHash !== 'string' || !/^[a-f0-9]{64}$/.test(rawTextHash)) return null;
  return { rawTextOffset, rawTextHash };
}

export function bookmarkAnchor(content: string, offset: number): BookmarkAnchor | null {
  if (!content || !Number.isSafeInteger(offset) || offset < 0 || offset > content.length) return null;
  return { rawTextOffset: offset, rawTextHash: bytesToHex(sha256(new TextEncoder().encode(content))) };
}

export function bookmarkSourceOffset(content: string, value: unknown): number | null {
  const anchor = readBookmarkAnchor(value);
  if (!anchor || bookmarkAnchor(content, anchor.rawTextOffset)?.rawTextHash !== anchor.rawTextHash) return null;
  return anchor.rawTextOffset;
}

/** Both archive formats validate the original seven row keys strictly. Only
 * an optional envelope extension can carry a local anchor across versions. */
export function takeBookmarkExtension(table: string, row: Record<string, unknown>): { bookmarkAnchor?: BookmarkAnchor } {
  if (table !== 'bookmarks') return {};
  const anchor = readBookmarkAnchor(row);
  delete row.rawTextOffset;
  delete row.rawTextHash;
  return anchor ? { bookmarkAnchor: anchor } : {};
}
