import { unzipSync } from 'fflate';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { FileSystemApi, PickedFile, SecureStore } from '@platform/interfaces';
import type { BookRepository } from '@core/library/bookRepository';
import { DEFAULT_CATEGORY, type BookRow } from '@core/library/bookTypes';
import { normalizeImportCategory } from '@core/app/mainViewModel';
import { contentMutationGate } from '@core/library/contentMutationGate';
import { formattedBookChapters, readBookHtml } from '@core/data/formattedBookText';
import { LEGACY_ENTRY_CAP, recoverArchivedEpubLayout } from '@core/data/legacyEpubLayout';
import { markupKindFromName, parseMarkupBook, recognizeBookMarkup } from '@core/data/markupBookImporter';
import { decodeTextWithCharsetDetection } from '@core/parser/charsetSniffer';
import { extractCleanTextFromHtmlLocal, parseEpubFromZip } from '@core/parser/epubParser';
import { importFb2 } from '@core/parser/fb2Parser';
import { importDocx } from '@core/parser/docxParser';
import { importComic } from '@core/parser/comicParser';
import { openNovelArchive } from '@core/download/novelArchive';
import type { NovelBookImporter } from '@core/download/downloadWorker';
import { importMobi } from '@core/parser/mobiParser';
import { importPdfBook } from './ios-native/pdfImport';

export const LOCAL_BOOK_ACCEPT = '.txt,.epub,.fb2,.docx,.cbz,.zip,.mobi,.azw3,.azw,.prc,.pdf,.md,.markdown,.mdown,.mkd,.html,.htm,.xhtml';

/** Add style metadata to old EPUB chapters without replacing their stored text. */
export async function restoreImportedEpubLayout(
  bookId: number,
  filePath: string,
  repo: BookRepository,
  { fs, secure }: { fs: FileSystemApi; secure: SecureStore },
): Promise<void> {
  await contentMutationGate.mutex.withLock(async () => {
    if (await repo.hasChapterFormatting(bookId)) return;
    const path = filePath.replace(/^file:\/\//, '');
    let archive: Uint8Array | undefined;
    const readArchive = async () => archive ??= await fs.readFile(path);
    let entries: Record<string, Uint8Array> | undefined;
    await recoverArchivedEpubLayout({
      async readZipEntry(name, cap) {
        if (entries === undefined) {
          let expandedBytes = 0;
          entries = unzipSync(await readArchive(), { filter(entry) {
            if (entry.name.endsWith('/') || entry.originalSize > LEGACY_ENTRY_CAP) return false;
            expandedBytes += entry.originalSize;
            if (expandedBytes > 64 * 1024 * 1024) throw new Error('EPUB 排版资源超过处理上限');
            return true;
          } });
        }
        const bytes = Object.hasOwn(entries, name) ? entries[name] : undefined;
        return bytes !== undefined && bytes.length <= cap ? bytes : null;
      },
      hasChapterFormatting: (id) => repo.hasChapterFormatting(id),
      async getChaptersByOrders(id, orders) {
        return (await repo.getChaptersByOrders(id, [...orders])).flatMap((row) =>
          row.id === undefined ? [] : [{ id: row.id, chapterOrder: row.chapterOrder, content: row.content }],
        );
      },
      setChapterFormatting: (id, rowId, content, formatting, writingMode) =>
        repo.setChapterFormatting(id, rowId, content, formatting, writingMode),
      getCachedSignature: (key) => secure.get(`ebook_layout_read.${key}`),
      putCachedSignature: (key, value) => secure.set(`ebook_layout_read.${key}`, value),
      readBookHtml,
      extractCleanText: extractCleanTextFromHtmlLocal,
    }, { id: bookId, filePath: path, isComic: false }, async () => {
      if (!/\.epub$/i.test(path) || !(await fs.exists(path))) return null;
      const digest = fs.sha256 ? await fs.sha256(path) : sha256(await readArchive());
      const size = fs.size ? await fs.size(path) : (await readArchive()).length;
      return { size, modified: bytesToHex(digest), isFile: true, extension: 'epub' };
    });
  });
}

/**
 * `ComicParser.kt:25-26 isComicFile` — `fileName.substringAfterLast('.') in
 * setOf("cbz", "zip", "pdf", "cbr", "cb7", "rar", "7z")`. `cbz`/`pdf` never reach this
 * helper (they have their own routes above); the remaining four are the ones that used to
 * fall through to the EPUB parser and fail with a confusing "无法解压 EPUB 文件".
 */
function isComicPageArchive(extension: string): boolean {
  return extension === '.zip' || extension === '.cbr' || extension === '.cb7' || extension === '.rar' || extension === '.7z';
}

/**
 * `BookRepository.kt:433-471` — the plain-text route. Android reaches it only when
 * `recognizeBookMarkup` returned `null` (nothing recognised) and `isComicFile` was false,
 * so the extension white-list that can get here is `txt` (and the `bin`/extension-less
 * entries of the sniffer, which `LOCAL_BOOK_ACCEPT` never offers).
 */
function isPlainTextRoute(extension: string): boolean {
  return extension === '.txt';
}

function localNovel(
  file: Pick<BookRow, 'title' | 'author' | 'filePath' | 'coverUri'>,
  chapterCount: number,
): Omit<BookRow, 'id'> {
  return {
    ...file,
    category: DEFAULT_CATEGORY,
    currentChapterIndex: 0,
    scrollOffset: 0,
    isFinished: 0,
    totalChapters: chapterCount,
    contentType: 'NOVEL',
    addedTime: Date.now(),
    lastReadTime: 0,
    sourceId: null,
    comicId: null,
  };
}

export function createNovelBookImporter(
  repo: BookRepository,
  fs: FileSystemApi,
  onImported: () => Promise<void>,
): NovelBookImporter {
  const importFile = async (
    path: string,
    name: string,
    sourceId: string,
    comicId: string,
  ): Promise<void> => {
    const imported = await importLocalBook(
      { name, mime: 'application/octet-stream', bytes: await fs.readFile(path) },
      repo,
      fs,
    );
    await repo.updateBook({ ...imported, sourceId, comicId });
    await onImported();
  };
  return {
    importBookFromUri: importFile,
    async importDownloadedNovel(path, book, replace) {
      const existing = await repo.getBookBySourceResource(book.sourceId, book.id);
      if (existing !== null && !replace) return;
      const parsed = await importLocalBook({ name: `${book.title}.${book.format ?? 'epub'}`, mime: '', bytes: await fs.readFile(path) }, repo, fs);
      try {
        // Read the app's manifests before entering the database transaction. Ordinary
        // and legacy EPUBs have no such manifest and use the existing title fallback.
        const ids = async (file: string) => {
          const archive = await openNovelArchive(fs, file, book.sourceId, book.id).catch(() => null);
          if (!archive) return null;
          const order = [...archive.ids];
          return order.every((id) => typeof id === 'string' && id.trim()) ? order : null;
        };
        const previousPath = existing?.filePath;
        const before = previousPath && /\.epub$/i.test(previousPath) ? await ids(previousPath) : null;
        const after = before && parsed.filePath ? await ids(parsed.filePath) : null;
        await repo.mergeDownloadedNovel(
          { ...parsed, author: book.author || parsed.author, coverUri: parsed.coverUri ?? book.cover ?? null },
          book.sourceId, book.id, replace, previousPath && before && after ? { previousPath, before, after } : undefined,
        );
      } catch (error) {
        await repo.deleteBookDb(parsed);
        if (parsed.filePath) await fs.delete(parsed.filePath);
        throw error;
      }
      await onImported();
    },
  };
}

/** Store real files and parser output; a file picker must never insert sample books. */
export async function importLocalBook(
  file: PickedFile,
  repo: BookRepository,
  fs: FileSystemApi,
  requestedCategory: string = DEFAULT_CATEGORY,
): Promise<BookRow> {
  if (file.readError !== undefined) throw new Error(file.readError);
  const name = file.name.replace(/[/\\]/g, '_');
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (!LOCAL_BOOK_ACCEPT.split(',').includes(extension))
    throw new Error('暂不支持此格式，请选择应用支持的电子书或漫画文件。');
  if (file.bytes.length === 0) throw new Error('文件为空，无法导入');
  if (file.bytes.length > 200 * 1024 * 1024) throw new Error('文件超过 200 MB，请拆分后导入。');
  const directory = `imports/${crypto.randomUUID()}`;
  const path = `${directory}/${name}`;
  const assets: string[] = [path];
  const writes: Promise<void>[] = [];
  const trackedFs: FileSystemApi = {
    readFile: (target) => fs.readFile(target), exists: (target) => fs.exists(target),
    delete: (target) => fs.delete(target), list: (target) => fs.list(target),
    async writeFile(target, bytes) { assets.push(target); await fs.writeFile(target, bytes); },
  };
  try {
    // A provider can create the destination and then fail (e.g. out of space).
    // Do not turn the just-chunked picker data back into one full-size Base64
    // bridge message. Write the first block normally to create/truncate the file.
    const block = 512 * 1024;
    if (fs.appendFile && file.bytes.length > block) {
      await fs.writeFile(path, file.bytes.subarray(0, block));
      for (let offset = block; offset < file.bytes.length; offset += block) {
        await fs.appendFile(path, file.bytes.subarray(offset, offset + block));
      }
    } else {
      await fs.writeFile(path, file.bytes);
    }
    return await contentMutationGate.mutex.withLock(async () => {
      const requested = normalizeImportCategory(requestedCategory);
      const categoryExists = requested === DEFAULT_CATEGORY || (await repo.getCategoryByName(requested)) !== null;
      const category = categoryExists ? requested : DEFAULT_CATEGORY;
      const bookDao: Pick<BookRepository, 'insertBook' | 'insertChapters' | 'updateBook' | 'deleteBook' | 'insertBookWithChapters'> = {
        insertBook: (book) => repo.insertBook({ ...book, category }),
        insertChapters: (chapters) => repo.insertChapters(chapters),
        updateBook: (book) => repo.updateBook({ ...book, category }),
        deleteBook: (book) => repo.deleteBook(book),
        insertBookWithChapters: (book, chapters) => repo.insertBookWithChapters({ ...book, category }, chapters),
      };
      const deps = { fs: trackedFs, filesDir: directory, bookDao };
      if (extension === '.pdf') return importPdfBook(path, name, bookDao, (pages) => assets.push(...pages));
      if (extension === '.cbz') return importComic(file.bytes, name, deps);
      // Android `BookRepository.kt:407-428` runs `recognizeBookMarkup` for **every** file it
      // is handed and branches on *its* answer before `ComicParser.isComicFile` is reached:
      //
      //     val recognized = recognizeBookMarkup(context, effectiveUri, fileName)
      //     if (recognized in setOf("md", "html")) … importMarkupBook …
      //     if (recognized == "epub") … EpubParser … if (recognized == "mobi") … etc.
      //     if (ComicParser.isComicFile(fileName)) … ComicParser …
      //
      // `recognizeBookMarkup` returns the extension whitelist's answer when the extension is
      // known (`epub`/`docx`/`md`/`html`/`fb2`/`mobi`) and only sniffs content for
      // `txt`/`zip`/`bin`/extension-less files. So a *renamed* file is routed by what it
      // contains, and a file whose extension lies is still read correctly — e.g. an EPUB
      // saved as `book.txt`, or a DOCX saved as `book.zip`, is an EPUB/DOCX on Android.
      // Gating the sniff to `zip`/`txt` (as an earlier port did) sent those to the plain-text
      // and comic routes instead, and `.bin`/extension-less input never sniffed at all.
      const kind = await recognizeBookMarkup({ name, bytes: file.bytes }) ?? markupKindFromName(name);
      if (kind === 'docx') return { ...await importDocx(file.bytes, name, path, deps), category };
      if (kind === 'fb2') return { ...await importFb2(file.bytes, name, path, deps), category };
      if (kind === 'mobi') return { ...await importMobi(file.bytes, name, path, deps), category };
      if (kind === 'md' || kind === 'html') {
        const { title, text } = await parseMarkupBook({ name, bytes: file.bytes }, kind === 'md');
        const chapters = formattedBookChapters(text, 0, 0, title);
        return bookDao.insertBookWithChapters(
          localNovel({ title, author: '未知作者', filePath: path, coverUri: null }, chapters.length),
          chapters,
        );
      }
      // `ComicParser.isComicFile` — Kotlin tests `substringAfterLast('.')` against
      // `cbz/zip/pdf/cbr/cb7/rar/7z`, so an ordinary page archive (a ZIP holding neither
      // EPUB nor DOCX structure) that arrived under one of those names becomes comic pages.
      //
      // ⚠ 顺序即语义：`recognizeBookMarkup` **先**判出 `epub` 时（`BookRepository.kt:407-428`
      // 的 `recognized == "epub"` 分支）必须直接进 EPUB 解析器，**不能**被扩展名 `.zip`
      // 的漫画分支截走 —— 用户把一本 EPUB 改名成 `.zip` 仍是小说。旧写法把漫画分支放在
      // 这一行之前，于是这类文件被当成「一页一本的漫画」。
      if (kind !== 'epub' && isComicPageArchive(extension)) return importComic(file.bytes, name, deps);
      // `kind === 'epub'` (including a `.zip`/`.txt`/`.bin` that really is one) falls through
      // to the EPUB parser below; `isEpubFile` is never consulted, exactly like Android L411.
      if (kind !== 'epub' && isPlainTextRoute(extension)) {
        // `BookRepository.kt` `detectCharset` reads a 256 KiB sample and passes
        // `bytesRead < buffer.size` as the sniffer's second argument. Delegating to
        // `decodeTextWithCharsetDetection` is **equivalent**, and the reason is worth
        // recording because it looks like a lost 192 KiB: `CharsetSniffer.detect` re-slices
        // to `min(size, 65536)` internally and computes `endOfInput = complete && sample ==
        // data`, so the 256 KiB read only ever decides the flag. For a file ≤64 KiB both
        // spellings pass `complete = true`; above 64 KiB both end up with `endOfInput =
        // false`. A book that is ASCII for 64 KiB and GBK afterwards is therefore sniffed
        // as UTF-8 on Android **too** — that is the Kotlin behaviour this port must keep,
        // not a bug to fix here.
        const text = decodeTextWithCharsetDetection(file.bytes);
        if (text.trim() === '') throw new Error('文件中没有可阅读的正文');
        return repo.importTextBook(path, text.split(/\r?\n/), {
          category, displayTitle: name.replace(/\.[^.]+$/, ''),
        });
      }
      let illustration = 0;
      let coverUri: string | null = null;
      const parsed = parseEpubFromZip(file.bytes, {
        writeImage(imageName, bytes) {
          const imagePath = `${directory}/images/${++illustration}_${imageName.replace(/[/\\]/g, '_')}`;
          assets.push(imagePath);
          writes.push(fs.writeFile(imagePath, bytes));
          return imagePath;
        },
        writeCover(entryPath, bytes) {
          const extension = /\.(png|jpe?g|webp|gif)$/i.exec(entryPath)?.[1] ?? 'jpg';
          coverUri = `${directory}/cover.${extension}`;
          assets.push(coverUri);
          writes.push(fs.writeFile(coverUri, bytes));
        },
      });
      await Promise.all(writes);
      // Android `EpubParser` already emits `FormattedBookText.chapters(...)` rows:
      // pre-split, with `formatting` spans and the resolved `writingMode`. Splitting
      // again here would drop those spans (offsets no longer line up) and re-title the
      // continuations, so the parser's rows are inserted verbatim and only the running
      // `chapterOrder` / character window are recomputed.
      const chapters = parsed.chapters;
      if (chapters.length === 0) throw new Error('EPUB 中没有可阅读的正文');
      let offset = 0;
      return bookDao.insertBookWithChapters(
        localNovel({
          title: parsed.title ?? name.replace(/\.[^.]+$/, ''),
          author: parsed.author ?? '未知作者',
          filePath: path,
          coverUri,
        }, chapters.length),
        chapters.map((chapter, chapterOrder) => {
          const startCharIndex = offset;
          offset += chapter.content.length;
          return {
            ...chapter,
            bookId: 0,
            chapterOrder,
            startCharIndex,
            endCharIndex: offset,
          };
        }),
      );
    });
  } catch (error) {
    // A parser error or the first rejected EPUB write does not cancel the other
    // writes. Drain them before cleanup so a late write cannot recreate a file.
    await Promise.allSettled(writes);
    await Promise.all(assets.map((asset) => fs.delete(asset).catch(() => {})));
    throw error;
  }
}
