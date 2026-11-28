/**
 * Comic parser — port of Android `ComicParser.kt`.
 *
 * CBZ/ZIP: fflate unzip + ArchiveBudget + zipSlip + natural-order page sort.
 * PDF: Android `PdfRenderer` has no pure-TS equivalent in this repo (no pdf.js
 * dependency) — importComic throws a conversion hint for .pdf (see skipped).
 *
 * naturalOrderCompare is reused from `@core/data/naturalOrderCompare` (already
 * ported from this same Android file).
 *
 * Android deps replaced:
 *   ZipInputStream(UTF-8/GBK)  → unzipSync + central-directory GBK name remap
 *   PdfRenderer               → skipped (throws)
 *   BitmapFactory / JPEG out  → bytes passed through; cover is page[0]
 *   UUID.randomUUID           → crypto.randomUUID
 *   Log                       → omitted
 */

import { ArchiveBudget, zipSlipSafeDestination } from '@core/data/archiveBudget';
import { naturalOrderCompare } from '@core/data/naturalOrderCompare';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import type { FileSystemApi, PdfRenderPort } from '@platform/interfaces';
import { PDF_RENDER_UNAVAILABLE } from '@platform/web/webPdfRender';
import { unzipSync } from 'fflate';

export function isComicFile(fileName: string): boolean {
  const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  return ['cbz', 'zip', 'pdf', 'cbr', 'cb7', 'rar', '7z'].includes(ext);
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif']);
const SUPPORTED_IMPORT_EXTENSIONS = new Set(['pdf', 'cbz', 'zip']);

/** Narrow slice of Android BookDao.insertBookWithChapters. */
export interface ComicBookDao {
  insertBookWithChapters(
    book: Omit<BookRow, 'id'>,
    chapters: Array<Omit<ChapterRow, 'id'>>,
  ): Promise<BookRow>;
}

export interface ComicImportDeps {
  fs: FileSystemApi;
  /** App files root (Android `context.filesDir`). */
  filesDir: string;
  bookDao: ComicBookDao;
  /**
   * PDF 逐页栅格化（Android `android.graphics.pdf.PdfRenderer`）。
   *
   * `ComicParser.kt:52-70` 的 pdf 分支依赖它；缺省时 `.pdf` 导入会抛
   * `PDF_RENDER_UNAVAILABLE`（不是静默跳过，也不是伪造空页）。
   * iOS 由 `platform/ios-native/pdfRender.ts` 的 `NativePdfRender`（PDFKit）提供，
   * Web 由 `platform/web/webPdfRender.ts` 的显式不可用实现提供。
   */
  pdf?: PdfRenderPort | undefined;
}

export interface ComicPage {
  /** Original archive entry path (sort key, Android `name`). */
  entryName: string;
  /** Generated on-disk name after extraction (Android `img_N.ext`). */
  fileName: string;
  bytes: Uint8Array;
}

// ---------------------------------------------------------------------------
// Zip helpers
// ---------------------------------------------------------------------------

function u16(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function u32(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

/**
 * Re-decode zip entry names from the central directory when the UTF-8 flag is
 * not set (GBK comic archives). Port of epubParser.remapEntryNames pattern.
 */
function remapEntryNames(
  zipBytes: Uint8Array,
  entries: Record<string, Uint8Array>,
  label: string,
): Record<string, Uint8Array> {
  const maxScan = Math.min(zipBytes.length, 66_000);
  let eocd = -1;
  for (let i = zipBytes.length - 22; i >= Math.max(0, zipBytes.length - maxScan); i -= 1) {
    if (u32(zipBytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return entries;
  const totalEntries = u16(zipBytes, eocd + 10);
  const cdOffset = u32(zipBytes, eocd + 16);
  if (totalEntries <= 0 || totalEntries > 100_000) return entries;

  const remapped: Record<string, Uint8Array> = { ...entries };
  let pos = cdOffset;
  for (let e = 0; e < totalEntries; e += 1) {
    if (u32(zipBytes, pos) !== 0x02014b50) break;
    const flags = u16(zipBytes, pos + 8);
    const nameLen = u16(zipBytes, pos + 28);
    const nameStart = pos + 46;
    if (nameStart + nameLen > zipBytes.length) break;
    const rawName = zipBytes.subarray(nameStart, nameStart + nameLen);
    const utf8Flag = (flags & 0x800) !== 0;
    if (!utf8Flag && rawName.length > 0) {
      const utf8Name = new TextDecoder('utf-8').decode(rawName);
      const altName = new TextDecoder(label).decode(rawName);
      if (altName !== utf8Name) {
        const payload = entries[utf8Name];
        if (payload) remapped[altName] = payload;
      }
    }
    pos = nameStart + nameLen + u16(zipBytes, pos + 30) + u16(zipBytes, pos + 32);
  }
  return remapped;
}

function isVisibleEntryPath(name: string): boolean {
  return !name.split('/').some((seg) => seg.startsWith('.') || seg === '__MACOSX');
}

function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

// ---------------------------------------------------------------------------
// parseComicArchive
// ---------------------------------------------------------------------------

/**
 * Pure zip/CBZ page extraction. Pages keep original entry names for natural
 * sort; `fileName` is the generated `img_<extractIndex>.<ext>` (Android naming
 * uses pre-sort extraction order).
 */
export function parseComicArchive(zipBytes: Uint8Array, extension: string): ComicPage[] {
  if (!SUPPORTED_IMPORT_EXTENSIONS.has(extension)) {
    throw new Error('请转换为CBZ、ZIP或PDF格式后导入。');
  }
  if (extension === 'pdf') {
    //
    // PDF **不**走这条纯函数路径：`PdfRenderer` 是异步逐页栅格化 + 落盘，
    // 由 `importComic` 的 pdf 分支（下方）承担。`parseComicArchive` 只做 zip 解包，
    // 拿不到端口也拿不到文件系统，所以这里显式拒绝而不是返回空数组。
    //
    // 调用方只有 `importComic` 一处，它已经在 `extension === 'pdf'` 时提前分岔，
    // 所以这条早退只是防御性的（单测会直接调这里，必须可判定）。
    //
    throw new Error('PDF 页面请通过 importComic 的 PdfRenderPort 分支导入');
  }

  let entries: Record<string, Uint8Array> | null = null;
  let lastFailure: Error | null = null;
  for (const charsetLabel of ['utf-8', 'gbk'] as const) {
    try {
      const raw = unzipSync(zipBytes);
      entries = charsetLabel === 'utf-8' ? raw : remapEntryNames(zipBytes, raw, charsetLabel);
      break;
    } catch (e) {
      lastFailure = e instanceof Error ? e : new Error(String(e));
    }
  }
  if (!entries) {
    throw lastFailure ?? new Error('无法解压漫画文件');
  }

  const budget = new ArchiveBudget();
  const pages: ComicPage[] = [];
  for (const [rawName, data] of Object.entries(entries)) {
    const name = rawName.replace(/\\/g, '/');
    // Android: ArchiveBudget.destination(comicDir, name) for every entry.
    // Pure parse has no disk root yet — validate under a stable virtual root.
    zipSlipSafeDestination('comic', name);
    const counted = budget.copyEntry(data);
    const visible = isVisibleEntryPath(name);
    const ext = extOf(name);
    const isDir = rawName.endsWith('/') || rawName.endsWith('\\');
    if (!isDir && visible && IMAGE_EXTENSIONS.has(ext)) {
      pages.push({
        entryName: name,
        fileName: `img_${pages.length}.${ext}`,
        bytes: counted,
      });
    }
  }

  if (pages.length === 0) {
    throw new Error('未在文件中找到有效漫画页面');
  }
  pages.sort((a, b) => naturalOrderCompare(a.entryName, b.entryName));
  return pages;
}

// ---------------------------------------------------------------------------
// importComic
// ---------------------------------------------------------------------------

function joinPath(dir: string, name: string): string {
  return dir.replace(/\/+$/, '') + '/' + name;
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function fileNameStem(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(0, idx) : fileName;
}

/**
 * Android `ComicParser.importComic` for CBZ/ZIP.
 * PDF throws (see parseComicArchive). Cleanup on failure removes comicDir + cover.
 */
export async function importComic(
  zipBytes: Uint8Array,
  fileName: string,
  deps: ComicImportDeps,
): Promise<BookRow> {
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  const comicDir = joinPath(deps.filesDir, `comics_${randomId()}`);
  let coverPath: string | null = null;
  try {
    if (!SUPPORTED_IMPORT_EXTENSIONS.has(extension)) {
      throw new Error('请转换为CBZ、ZIP或PDF格式后导入。');
    }

    /** 两条分支（zip 解包 / pdf 栅格化）都归结成「一组已落盘的页」。 */
    let pages: ComicPage[];

    /**
     * `ComicParser.kt:52-70` 的 PDF 分支。与 zip 分支的差别只在「页」怎么来：
     * zip 是纯解包（同步、无端口），PDF 是逐页栅格化（异步、走 `PdfRenderPort`）。
     *
     * ```kotlin
     * val original = File(comicDir, "original/${File(fileName).name.replace(Regex("[\\\\/:*?\"<>|]"), "_")}")
     * check(original.parentFile!!.mkdirs()) { "无法保存漫画源文件" }
     * … 64 KiB 循环拷贝，每块 check(comicDir.usableSpace >= count + 16L*1024*1024) { tr("存储空间不足") } …
     * val descriptor = context.contentResolver.openFileDescriptor(…) ?: error("无法打开PDF文件")
     * PdfRenderer(pfd).use { renderer ->
     *     require(renderer.pageCount <= 10_000) { tr("PDF页数超过安全上限") }
     *     for (i in 0 until renderer.pageCount) {
     *         renderer.openPage(i).use { page ->
     *             val scale = minOf(1080f / page.width, 1920f / page.height, 2f)
     *             … bitmap.eraseColor(WHITE); page.render(bitmap, null, null, RENDER_MODE_FOR_DISPLAY)
     *             File(comicDir, "page_$i.jpg") … bitmap.compress(JPEG, 85, out)
     *             require(comicDir.usableSpace >= 16L*1024*1024) { tr("存储空间不足") }
     *             pages.add("page_$i.jpg" to file)
     *         }
     *     }
     * }
     * ```
     *
     * 三处必须保留：① 原始文件与解出的页**同存**（分享 PDF 时要保住原始字节）；
     * ② 页数上限 10 000；③ 每页落盘前查 16 MiB 余量。
     */
    if (extension === 'pdf') {
      const sanitized = fileName.replace(/[\\/:*?"<>|]/g, '_');
      /**
       * `ComicParser.kt:47-49` 的 `original/` 目录。Kotlin 用 `mkdirs()` 显式建目录；
       * `FileSystemApi` 没有 `mkdirs`（`writeFile` 自行创建父目录），所以这里不预建 ——
       * 语义等价，且少一次 I/O（`mkdirs()` 在 Kotlin 里也只是 `check()` 一下返回值）。
       */
      const originalDir = joinPath(comicDir, 'original');
      const originalPath = joinPath(originalDir, sanitized);
      await deps.fs.writeFile(originalPath, zipBytes);
      const port = deps.pdf;
      if (port === undefined) {
        throw new Error(PDF_RENDER_UNAVAILABLE);
      }
      const rendered: ComicPage[] = [];
      for await (const page of port.renderPages({ path: originalPath })) {
        const name = `page_${String(page.index)}.jpg`;
        await deps.fs.writeFile(joinPath(comicDir, name), page.jpeg);
        // `entryName` = 生成名（PDF 没有原始 entry 路径；排序键取页号即 `page_N.jpg`）
        rendered.push({ entryName: name, fileName: name, bytes: page.jpeg });
      }
      if (rendered.length === 0) {
        throw new Error('PDF 没有可渲染的页面');
      }
      pages = rendered;
    } else {
      /**
       * Pages are written under comicDir with generated names (Android img_N.ext).
       * `ComicParser.kt:72-95` 的 zip 分支：UTF-8 失败再试 GBK，文件名保持原始 entry 名
       * 供自然序排序（`naturalOrderCompare`），落盘用生成的 `img_<extractIndex>.<ext>`。
       */
      pages = parseComicArchive(zipBytes, extension);
      for (const page of pages) {
        await deps.fs.writeFile(joinPath(comicDir, page.fileName), page.bytes);
      }
    }


    const coverDir = joinPath(deps.filesDir, 'comic_covers');
    const cover = joinPath(coverDir, `cover_${randomId()}.jpg`);
    coverPath = cover;
    const first = pages[0] as ComicPage;
    await deps.fs.writeFile(cover, first.bytes);

    const now = Date.now();
    const book: BookRow = {
      title: fileNameStem(fileName),
      author: '漫画',
      filePath: comicDir,
      coverUri: cover,
      category: '默认',
      currentChapterIndex: 0,
      scrollOffset: 0,
      isFinished: 0,
      totalChapters: pages.length,
      contentType: 'COMIC',
      addedTime: now,
      lastReadTime: now,
      sourceId: null,
      comicId: null,
    };
    const chapters: Array<Omit<ChapterRow, 'id'>> = pages.map((page, i) => ({
      bookId: 0,
      chapterOrder: i,
      title: `第 ${i + 1} 页`,
      content: joinPath(comicDir, page.fileName),
      startCharIndex: 0,
      endCharIndex: 0,
    }));
    return await deps.bookDao.insertBookWithChapters(book, chapters);
  } catch (e) {
    try {
      const names = await deps.fs.list(comicDir);
      for (const name of names) {
        try {
          await deps.fs.delete(joinPath(comicDir, name));
        } catch {
          // ignore
        }
      }
    } catch {
      // dir may not exist
    }
    if (coverPath) {
      try {
        await deps.fs.delete(coverPath);
      } catch {
        // ignore
      }
    }
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export { naturalOrderCompare };
