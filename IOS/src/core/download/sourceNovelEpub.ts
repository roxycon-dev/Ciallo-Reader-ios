import { BookNotFound, NetworkError, ParseError } from '@core/source/sourceException';
import { openNovelArchive } from './novelArchive';
import { Zip, ZipPassThrough } from 'fflate';
import type { FileSystemApi, HttpClient } from '@platform/interfaces';
import type { BookSource } from '@core/source/bookSource';
import type { ComicChapter } from '@core/source/comicChapter';
import type { SourceResult } from '@core/source/sourceResult';
import { checkSourceUrl } from '@core/source/networkCalls';
import { probeImageMime, probeImageSize } from '@core/parser/imageBytes';
import { hasMissingNovelContent, validateNovelParts, type NovelPart } from '@core/source/impl/novelParts';
import { consumeChaptersInOrder, withChapterPermit } from './chapterFetchWindow';
import { abortable, throwIfAborted } from './abortable';
import { GuestNovelCheckpoint, digestHex as hash } from './guestNovelCheckpoint';

export interface GeneratedNovelSource extends BookSource {
  getChapters(id: string): Promise<SourceResult<ComicChapter[]>>;
  /** A public online reader may use a stricter transport than a pre-existing EPUB job. */
  getDownloadChapters?(id: string): Promise<SourceResult<ComicChapter[]>>;
  readonly epubImageHttp?: HttpClient;
  getEpubBookId(url: string): string;
  getNovelParts(chapterId: string, signal?: AbortSignal): Promise<NovelPart[]>;
  invalidateBook?(id: string): void;
}
export function generatedNovelSource(source: BookSource | null): source is GeneratedNovelSource {
  return !!source && 'getChapters' in source && typeof source.getChapters === 'function' && 'getEpubBookId' in source && typeof source.getEpubBookId === 'function' && 'getNovelParts' in source && typeof source.getNovelParts === 'function';
}
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
function value<T>(result: SourceResult<T>): T { if (result.kind === 'error') throw result.exception; return result.data; }


interface NovelWriteOptions {
  fs: FileSystemApi;
  http: HttpClient;
  signal?: AbortSignal;
  progress(done: number, total: number): Promise<void>;
  delayMs?: number;
  /** Only the in-app queue opts into Android's keep-readable behavior. */
  keepReadable?: boolean;
  chapterIds?: readonly string[];
  previous?: string;
}

function isContentFailure(error: unknown): boolean {
  return error instanceof ParseError || error instanceof NetworkError && /\bHTTP (404|410)\b/.test(error.message);
}

// HTTP retry/backoff belongs to the transport. Never re-request a known missing,
// private or unsupported chapter; only an incomplete parse merits another pass.
function isTransientContent(error: unknown): boolean {
  return error instanceof ParseError && /正在获取中|未返回可读正文|分页链接不连续|章节为空|大量缺字|未找到章节正文|未返回可读章节|章节内容缺失|内容加载失败/.test(error.message);
}

function readable(parts: NovelPart[]): void {
  validateNovelParts(parts);
  if (!parts.some((part) => part.kind === 'image' || part.value.trim())
    || parts.some((part) => part.kind === 'text' && hasMissingNovelContent(part.value))) {
    throw new ParseError('章节内容缺失，未保存该章');
  }
}

async function fetchChapter(source: GeneratedNovelSource, id: string, options: NovelWriteOptions) {
  const { signal, keepReadable, delayMs = 200 } = options;
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(signal);
    try {
      const parts = await abortable(source.getNovelParts(id, signal), signal);
      readable(parts);
      return parts;
    } catch (error) {
      throwIfAborted(signal);
      // Guest transport reports a missing chapter as BookNotFound, just like a missing book.
      if (keepReadable && error instanceof BookNotFound) throw new ParseError('未找到所选章节，请重试');
      if (!keepReadable || !isTransientContent(error) || attempt >= 2) throw error;
      if (delayMs > 0) await abortable(new Promise<void>((resolve) => setTimeout(resolve, delayMs * (attempt + 1))), signal);
    }
  }
}

/** Ordered streaming, with a dense spine even when a source returns broken chapters. */
export async function writeSourceNovelEpub(source: GeneratedNovelSource, downloadUrl: string, path: string,
  options: NovelWriteOptions): Promise<void> {
  const { fs, signal } = options; throwIfAborted(signal);
  const id = source.getEpubBookId(downloadUrl), book = value(await abortable(source.getDetail(id), signal));
  const directoryRequest = () => source.getDownloadChapters ? source.getDownloadChapters(id) : source.getChapters(id);
  const directory = value(await abortable(directoryRequest(), signal));
  if (!directory.length || directory.length > 30_000 || new Set(directory.map((c) => c.id)).size !== directory.length) throw new Error('源站目录为空、重复或过大');
  if (options.previous?.replace(/^file:\/\//, '') === path.replace(/^file:\/\//, '')) throw new Error('不能覆盖书架原书');
  const previous = options.previous ? await openNovelArchive(fs, options.previous, source.id, id) : null;
  const required = previous?.ids ?? new Set<string>();
  const selected = options.chapterIds ? new Set(options.chapterIds) : null;
  const toc = directory.filter((chapter) => required.has(chapter.id) || (!chapter.external && (!selected || selected.has(chapter.id))));
  const ids = new Set(toc.map((chapter) => chapter.id));
  if (!toc.length || selected?.size === 0 || [...required, ...(selected ?? [])].some((key) => !ids.has(key))) {
    throw new Error('目录已变化，请刷新目录后重试，书架原书已保留');
  }
  const written: ComicChapter[] = [];
  let firstFailure: unknown;
  const checkpoint = new GuestNovelCheckpoint(fs, path);
  const restored = await checkpoint.initialize(path, source.id, downloadUrl, toc);
  await options.progress(restored, toc.length);
  throwIfAborted(signal);
  await fs.writeFile(path, new Uint8Array());
  let writes = Promise.resolve(), failure: Error | null = null, size = 0;
  const zip = new Zip((error, bytes) => {
    if (error) { failure = error; return; }
    if (!bytes.length) return;
    writes = writes.then(async () => {
      throwIfAborted(signal); size += bytes.length; if (size > 512 * 1024 * 1024) throw new Error('小说文件超过 512 MiB，未生成超大下载');
      if (fs.appendFile) await fs.appendFile(path, bytes);
      else { const old = await fs.readFile(path), joined = new Uint8Array(old.length + bytes.length); joined.set(old); joined.set(bytes, old.length); await fs.writeFile(path, joined); }
    });
    void writes.catch(() => {});
  });
  const entry = async (name: string, bytes: Uint8Array): Promise<void> => {
    throwIfAborted(signal); if (failure) throw failure;
    const item = new ZipPassThrough(name); zip.add(item);
    if (!bytes.length) item.push(bytes, true);
    for (let offset = 0; offset < bytes.length; offset += 256 * 1024) { const end = Math.min(offset + 256 * 1024, bytes.length); item.push(bytes.subarray(offset, end), end === bytes.length); await writes; }
  };
  const text = (name: string, text: string): Promise<void> => entry(name, encode(text));
  const records: Array<Record<string, unknown>> = [], images: Array<Record<string, unknown>> = [], assets = new Map<string, { path: string; mime: string }>();
  try {
    await text('mimetype', 'application/epub+zip');
    await text('META-INF/container.xml', '<?xml version="1.0" encoding="utf-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    // The queue uses Android's 12-entry sliding window. Direct strict exports retain
    // their single-entry checkpoint boundary and final live-directory verification.
    const prepare = (index: number, child: AbortSignal) => withChapterPermit(source.id, child, async () => {
      const chapter = toc[index]!;
      const cached = await previous?.chapter(chapter.id) ?? await checkpoint.chapter(index);
      throwIfAborted(child);
      if (cached) return { parts: cached };
      let parts: NovelPart[];
      try {
        parts = await fetchChapter(source, chapter.id, { ...options, signal: child });
      } catch (error) {
        throwIfAborted(child);
        if (!options.keepReadable || required.has(chapter.id) || !isContentFailure(error)) throw error;
        return { error };
      }
      throwIfAborted(child);
      await checkpoint.saveChapter(index, parts);
      const delay = options.delayMs ?? 200;
      if (delay > 0) await abortable(new Promise<void>((resolve) => setTimeout(resolve, delay)), child);
      return { parts };
    });
    await consumeChaptersInOrder(toc.length, options.keepReadable ? 12 : 1, signal, prepare, async (index, result) => {
      const chapter = toc[index]!;
      try {
        if (!result.parts) throw result.error;
        const parts = result.parts;
        readable(parts);
        const plain = parts.filter((part) => part.kind === 'text').map((part) => part.value).join('\n\n');
        let body = '';
        for (const part of parts) {
          throwIfAborted(signal);
          if (part.kind === 'text') {
            const tag = part.isHeading ? 'h2' : 'p';
            body += `<${tag}>${xml(part.value)}</${tag}>`;
            continue;
          }
          let asset = assets.get(part.url);
          if (!asset) {
            checkSourceUrl(part.url);
            const old = await previous?.image(part.url);
            let image = old ? null : await checkpoint.image(part.url);
            if (!image) {
              let bytes = old;
              if (!bytes) {
                const response = await withChapterPermit(source.id, signal, () => abortable((source.epubImageHttp ?? options.http).request({
                  url: part.url, headers: { Referer: chapter.id, 'User-Agent': 'Mozilla/5.0' },
                  maxResponseBytes: 16 * 1024 * 1024, ...(signal ? { signal } : {}),
                }), signal));
                throwIfAborted(signal);
                if (response.status < 200 || response.status >= 300) throw new NetworkError('插图下载失败 HTTP ' + response.status);
                bytes = response.body;
              }
              if (bytes.length > 16 * 1024 * 1024) throw new ParseError('插图超过大小限制');
              const probe = probeImageSize(bytes), mime = probeImageMime(bytes);
              const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' } as Record<string, string>)[mime ?? ''];
              if (!probe || probe.width <= 0 || probe.height <= 0 || !extension || !mime) throw new ParseError('插图损坏，未保存该章');
              image = { bytes, mime, extension, sha256: await hash(bytes) };
              if (!old) await checkpoint.saveImage(part.url, image);
            }
            asset = { path: `Images/${assets.size}.${image.extension}`, mime: image.mime };
            await entry(`OEBPS/${asset.path}`, image.bytes); assets.set(part.url, asset);
            images.push({ url: part.url, path: asset.path, sha256: image.sha256 });
          }
          body += `<p><img src="${xml(asset.path)}" alt="插图"/></p>`;
        }
        await text(`OEBPS/chapter${written.length}.xhtml`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${xml(chapter.title)}</title></head><body><h1>${xml(chapter.title)}</h1>${body}</body></html>`);
        records.push({ url: chapter.id, title: chapter.title, textSha256: await hash(encode(plain)), characters: plain.length, paragraphs: parts.filter((part) => part.kind === 'text').length, images: parts.filter((part) => part.kind === 'image').length });
        written.push(chapter);
      } catch (error) {
        throwIfAborted(signal);
        if (!options.keepReadable || required.has(chapter.id) || !isContentFailure(error)) throw error;
        firstFailure ??= error;
      }
      await options.progress(Math.max(restored, index + 1), toc.length);
    });
    if (!written.length || (firstFailure && written.length === required.size)) {
      throw firstFailure ?? new Error('未获得可保存的章节');
    }
    if (!options.keepReadable) {
      source.invalidateBook?.(id);
      const latest = value(await abortable(directoryRequest(), signal));
      if (JSON.stringify(directory.map((c) => [c.id, c.title])) !== JSON.stringify(latest.map((c) => [c.id, c.title]))) throw new Error('下载期间源站目录变化，请重试；未导入旧目录的残缺书籍');
    }
    const nav = written.map((chapter, i) => `<li><a href="chapter${i}.xhtml">${xml(chapter.title)}</a></li>`).join('');
    await text('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol>${nav}</ol></nav></body></html>`);
    const manifest = written.map((_, i) => `<item id="c${i}" href="chapter${i}.xhtml" media-type="application/xhtml+xml"/>`).join('') + [...assets.values()].map((asset, i) => `<item id="img${i}" href="${xml(asset.path)}" media-type="${asset.mime}"/>`).join('');
    await text('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">${xml(source.id + ':' + id)}</dc:identifier><dc:title>${xml(book.title)}</dc:title><dc:creator>${xml(book.author)}</dc:creator><dc:language>zh</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${manifest}</manifest><spine>${written.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`);
    await text('META-INF/ciallo-source.json', JSON.stringify({ sourceId: source.id, bookId: id, chapters: records, images, missingCount: toc.length - written.length, complete: written.length === directory.length }));
    zip.end(); await writes; if (failure) throw failure; throwIfAborted(signal);
  } catch (error) { zip.terminate(); await writes.catch(() => {}); await fs.delete(path); throw error; }
}
