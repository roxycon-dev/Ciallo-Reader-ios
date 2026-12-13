import { inflateSync } from 'fflate';
import type { FileSystemApi } from '@platform/interfaces';
import type { NovelPart } from '@core/source/impl/novelParts';
import { digestHex } from './guestNovelCheckpoint';

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();
const entryLimit = 32 * 1024 * 1024;
const invalid = '原有章节校验失败，已保留书架原书';
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error(invalid);
}
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/**
 * Read only the central directory and one chapter/image at a time across the iOS bridge.
 * The app writes single-disk ZIP32, no comments. Do not fall back to arbitrary EPUBs,
 * extracting paths to disk, or inflating an entire untrusted archive in memory.
 */
async function openEntries(fs: FileSystemApi, path: string) {
  const max = 512 * 1024 * 1024;
  if (fs.size) check(await fs.size(path) <= max);
  const full = fs.readRange && fs.size ? null : await fs.readFile(path);
  const size = full?.length ?? await fs.size!(path);
  check(size <= max && size >= 22);
  async function read(start: number, length: number) {
    check(start >= 0 && length >= 0 && length <= entryLimit && start + length <= size);
    const result = full ? full.subarray(start, start + length) : await fs.readRange!(path, start, length);
    check(result.length === length);
    return result;
  }
  const end = view(await read(size - 22, 22));
  check(end.getUint32(0, true) === 0x06054b50 && end.getUint32(4, true) === 0);
  const count = end.getUint16(10, true), offset = end.getUint32(16, true), length = end.getUint32(12, true);
  check(offset + length === size - 22 && count === end.getUint16(8, true));
  const central = await read(offset, length), index = view(central);
  const entries = new Map<string, number>();
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    check(cursor + 46 <= length && index.getUint32(cursor, true) === 0x02014b50);
    const nameEnd = cursor + 46 + index.getUint16(cursor + 28, true);
    const name = decoder.decode(central.subarray(cursor + 46, nameEnd));
    check(!entries.has(name));
    entries.set(name, cursor);
    cursor = nameEnd + index.getUint16(cursor + 30, true) + index.getUint16(cursor + 32, true);
  }
  check(cursor === length);
  if (!entries.has('META-INF/ciallo-source.json')) throw new Error('书架中是源站提供的整本文件，无法按章节合并，已保留原书');
  return async (name: string) => {
    const pos = entries.get(name);
    check(pos !== undefined);
    const start = index.getUint32(pos + 42, true), method = index.getUint16(pos + 10, true);
    const compressed = index.getUint32(pos + 20, true), uncompressed = index.getUint32(pos + 24, true);
    check((method === 0 || method === 8) && uncompressed > 0 && uncompressed <= entryLimit);
    const local = view(await read(start, 30));
    check(local.getUint32(0, true) === 0x04034b50 && local.getUint16(8, true) === method);
    const body = start + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    check(body + compressed <= offset);
    const bytes = await read(body, compressed);
    const data = method === 0 ? bytes : inflateSync(bytes, { out: new Uint8Array(uncompressed) });
    check(data.length === uncompressed);
    return data;
  };
}

interface ImageRecord { url: string; path: string; sha256: string }
interface ChapterRecord { url: string; textSha256: string; images: number }
interface Manifest {
  sourceId: string; bookId: string; chapters: ChapterRecord[]; images: ImageRecord[];
  missingCount?: number; complete: boolean;
}
const entities: Record<string, string> = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>' };

/** Match by stable source/book/chapter IDs, never by titles or array offsets from the new catalog. */
export async function openNovelArchive(fs: FileSystemApi, path: string, sourceId: string, bookId: string) {
  const read = await openEntries(fs, path.replace(/^file:\/\//, ''));
  const manifest = JSON.parse(decoder.decode(await read('META-INF/ciallo-source.json'))) as Manifest;
  check(manifest.sourceId === sourceId && manifest.bookId === bookId && Array.isArray(manifest.images)
    && Array.isArray(manifest.chapters) && manifest.chapters.length > 0 && manifest.chapters.length <= 30_000);
  const indexes = new Map(manifest.chapters.map((row, index) => [row.url, index]));
  const urls = new Map(manifest.images.map((row) => [row.path, row.url]));
  const images = new Map(manifest.images.map((row) => [row.url, row]));
  check(indexes.size === manifest.chapters.length && images.size === urls.size && images.size === manifest.images.length);
  return {
    ids: new Set(indexes.keys()),
    missingCount: manifest.missingCount ?? 0,
    complete: manifest.complete === true,
    async chapter(id: string): Promise<NovelPart[] | null> {
      const index = indexes.get(id);
      if (index === undefined) return null;
      const row = manifest.chapters[index]!;
      const html = decoder.decode(await read('OEBPS/chapter' + index + '.xhtml'));
      const parts: NovelPart[] = [];
      // Only accept blocks emitted by ChapterEpub / writeSourceNovelEpub. No HTML rendering.
      for (const match of html.matchAll(/<(p|h2)>([^<]*|<img [^>]+\/>)<\/\1>/g)) {
        const content = match[2]!;
        if (content.startsWith('<img ')) {
          const path = /src="([^"]+)"/.exec(content)?.[1];
          const url = path && urls.get(path);
          check(url);
          parts.push({ kind: 'image', url });
        } else {
          parts.push({ kind: 'text', ...(match[1] === 'h2' && { isHeading: true }), value: content.replace(/&(amp|lt|gt|quot|apos);/g, (_, key: string) => entities[key]!) });
        }
      }
      const plain = parts.filter((part) => part.kind === 'text').map((part) => part.value).join('\n\n');
      check(parts.length && parts.filter((part) => part.kind === 'image').length === row.images
        && await digestHex(encoder.encode(plain)) === row.textSha256);
      return parts;
    },
    async image(url: string) {
      const row = images.get(url);
      if (!row) return null;
      check(/^Images\/\d+\.(png|jpg|gif|webp)$/.test(row.path));
      const bytes = await read('OEBPS/' + row.path);
      check(await digestHex(bytes) === row.sha256);
      return bytes;
    },
  };
}
