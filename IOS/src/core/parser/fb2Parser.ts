/**
 * FB2 (FictionBook) parser — port of Android `Fb2Parser.kt`.
 *
 * XML structure → title/author/chaptered body/embedded images/cover.
 * DB write shape matches EpubParser (Book + Chapter rows).
 *
 * Android deps replaced:
 *   Jsoup xmlParser      → DOMParser('application/xml') + document-order walks
 *   BitmapFactory bounds → probeImageSize (imageBytes.ts)
 *   android.util.Base64  → decodeBase64ToBytes (imageBytes.ts)
 *   ContentResolver read → caller supplies Uint8Array + FileSystemApi
 *   BookDao              → Fb2BookDao (narrow interface)
 *   Log.d/e              → omitted (core stays logging-free)
 *   CancellationException rethrow → errors propagate; no coroutine scope
 */

import {
  createFormattedBookText,
  decodeBookSpans,
  encodeBookSpans,
  formattedBookChapters,
  readBookHtml,
  StyledTextBuilder,
  type BookTextSpan,
} from '@core/data/formattedBookText';
import { MAX_CHAPTER_LENGTH } from '@core/data/splitChapterText';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import type { FileSystemApi } from '@platform/interfaces';
import { decodeBase64ToBytes, detectImageExt, probeImageSize } from './imageBytes';
import { BLOCK_TAGS } from './legadoRule';

/**
 * Kotlin `Charset.forName(name)` → WHATWG `TextDecoder` label (Fb2Parser.kt L194).
 *
 * Java resolves the full IANA alias table, so `gb18030` must map to the WHATWG
 * `gb18030` decoder, **not** to `gbk`: the two differ on 4-byte sequences
 * (U+20000..U+2A6DF and friends) and on 0x8130..0xA2FF mappings, and folding GB18030
 * into GBK silently corrupts any FB2 declaring `encoding="gb18030"`.
 * `gb2312` is a strict subset of GBK, so the WHATWG `gb2312` label (which the spec
 * defines as a synonym of the gb18030 decoder) is used verbatim here.
 */
function normalizeCharsetLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower === 'utf-8' || lower === 'utf8') return 'utf-8';
  if (lower === 'gbk' || lower === 'cp936' || lower === 'windows-936') return 'gbk';
  if (lower === 'gb18030' || lower === 'gb18030-2000') return 'gb18030';
  if (lower === 'gb2312' || lower === 'chinese' || lower === 'csgb2312') return 'gb18030';
  return name;
}

export function isFb2File(fileName: string): boolean {
  return fileName.toLowerCase().endsWith('.fb2');
}

/** Narrow slice of Android BookDao used by FB2 import. */
export interface Fb2BookDao {
  insertBook(book: Omit<BookRow, 'id'>): Promise<number>;
  insertChapters(chapters: Array<Omit<ChapterRow, 'id'>>): Promise<void>;
  updateBook(book: BookRow): Promise<void>;
  deleteBook(book: BookRow): Promise<void>;
}

export interface Fb2ImportDeps {
  fs: FileSystemApi;
  /** App files root (Android `context.filesDir`). */
  filesDir: string;
  bookDao: Fb2BookDao;
}

export interface ParsedFb2Image {
  id: string;
  bytes: Uint8Array;
  ext: string;
  width: number;
  height: number;
}

export interface ParsedFb2 {
  title: string;
  author: string;
  chapters: Fb2ChapterDraft[];
  binaryImages: ParsedFb2Image[];
  cover: { bytes: Uint8Array; ext: string } | null;
}

const FALLBACK_SPLIT_LENGTH = 5_000;

// ---------------------------------------------------------------------------
// decodeFb2Text
// ---------------------------------------------------------------------------

export function decodeFb2Text(bytes: Uint8Array): string {
  const sample = bytes.subarray(0, Math.min(bytes.length, 2048));
  const header = new TextDecoder('iso-8859-1').decode(sample);
  const encMatch = /<\?xml[^>]*encoding=["']([a-zA-Z0-9_-]+)["']/i.exec(header);
  try {
    const named = encMatch?.[1];
    if (named) {
      const lower = named.toLowerCase();
      if (lower === 'utf-8' || lower === 'utf8') {
        return new TextDecoder('utf-8').decode(bytes);
      }
      return new TextDecoder(normalizeCharsetLabel(named)).decode(bytes);
    }
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(bytes.subarray(3));
    }
    const utf8 = new TextDecoder('utf-8').decode(bytes);
    if (!utf8.includes('\uFFFD')) {
      return utf8;
    }
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch {
      return utf8;
    }
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

// ---------------------------------------------------------------------------
// addChaptersWithSplit (Fb2Parser variant — newline-aware, image-token safe)
// ---------------------------------------------------------------------------

/** Android Chapter draft without Room id (bookId assigned at import time). */
export interface Fb2ChapterDraft {
  chapterOrder: number;
  title: string;
  content: string;
  /** `chapters.formatting` — span encoding (`start,end,style;…`), null when plain. */
  formatting: string | null;
  /** `chapters.writingMode` — `vertical-rl` / `vertical-lr` / `horizontal-tb` / null. */
  writingMode: string | null;
}

/**
 * Android `FormattedBookText.chapters(...)` over one draft body: splits at
 * `MAX_CHAPTER_LENGTH` (image-token aware) and renumbers from `startOrder`.
 */
export function addChaptersWithSplit(
  chapters: Fb2ChapterDraft[],
  startOrder: number,
  title: string,
  content: string,
  spans: readonly BookTextSpan[] = [],
  writingMode: string | null = null,
): void {
  const formatted = createFormattedBookText(content, spans, writingMode);
  for (const part of formattedBookChapters(formatted, 0, startOrder, title)) {
    chapters.push({
      chapterOrder: part.chapterOrder,
      title: part.title,
      content: part.content,
      formatting: part.formatting ?? null,
      writingMode: part.writingMode ?? null,
    });
  }
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

/**
 * Android parses with `jsoup.parser.Parser.xmlParser()` (L45), which never throws: an
 * unescaped `&`, a stray `<`, or an HTML-only entity such as `&nbsp;` (very common in
 * converted FB2s) is repaired or kept as text. `DOMParser('application/xml')` fails the
 * whole document on any of those — one `&` and the book was rejected as
 * "不是有效的 FB2 文件", which Android imports happily.
 *
 * The repair below covers the single most common cause: an ampersand that does not start
 * a well-formed XML reference. Everything else keeps jsoup's "best effort" outcome of
 * parsing what it can.
 */
function repairXmlEntities(text: string): string {
  return text.replace(/&(?![a-zA-Z][a-zA-Z0-9]*;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;');
}

function parseXmlDocument(text: string): Document | null {
  for (const candidate of [text, repairXmlEntities(text)]) {
    const doc = new DOMParser().parseFromString(candidate, 'application/xml');
    const err = doc.querySelector('parsererror');
    if (!err && doc.documentElement) return doc;
  }
  return null;
}

function walkElements(root: Element | Document, out: Element[] = []): Element[] {
  const el = root instanceof Element ? root : root.documentElement;
  if (!el) return out;
  const visit = (node: Element): void => {
    out.push(node);
    const children = node.children;
    for (let i = 0; i < children.length; i += 1) {
      visit(children[i] as Element);
    }
  };
  visit(el);
  return out;
}

/**
 * jsoup `Element.attr(name)` — `Attributes.getIgnoreCase`, so the attribute name is
 * matched case-insensitively (verified on the pinned jsoup 1.18.3: `attr("ID")` reads
 * `Id="x"`, and it does so under `xmlParser()` too). `getAttribute` alone is exact-case,
 * which is not what `bin.attr("id")` / `element.attr("href")` do on Android.
 */
function attrIgnoreCase(element: Element, name: string): string {
  const direct = element.getAttribute(name);
  if (direct !== null) return direct;
  const wanted = name.toLowerCase();
  for (const attribute of Array.from(element.attributes)) {
    if (attribute.name.toLowerCase() === wanted) return attribute.value;
  }
  return '';
}

/** jsoup `select("tag")` matches the tag name case-insensitively. */
function isTag(element: Element, tag: string): boolean {
  return element.tagName.toLowerCase() === tag;
}

function firstByTag(root: Element | Document, tag: string): Element | null {
  for (const el of walkElements(root)) {
    if (isTag(el, tag)) return el;
  }
  return null;
}

function allByTag(root: Element | Document, tag: string): Element[] {
  return walkElements(root).filter((el) => isTag(el, tag));
}

/**
 * jsoup `Element.text()` — `StringUtil.normaliseWhitespace` over the concatenated text,
 * with a space inserted where a block-level element (jsoup `Tags.isBlock`) starts and
 * ends. `textContent` alone keeps the source newlines, so `<title><p>第一\n章</p></title>`
 * would become "第一\n章" here while Android stores "第一 章" and the reader renders the
 * chapter title on one line.
 */
function elementText(el: Element | null): string {
  if (el === null) return '';
  let acc = '';
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      acc += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const block = BLOCK_TAGS.has(element.tagName.toLowerCase());
    if (block) acc += ' ';
    for (const child of Array.from(element.childNodes)) walk(child);
    if (block) acc += ' ';
  };
  walk(el);
  return acc.replace(/[\t\n\f\r ]+/g, ' ').trim();
}

/** Kotlin L98-99 `element.attr("l:href").ifBlank { element.attr("href") }.trimStart('#')`. */
function imageReference(element: Element): string {
  // `ifBlank`, not `?:` — an empty `l:href=""` must fall through to the plain `href`,
  // which is what Kotlin's `ifBlank` does. `??` would stop at the empty string.
  // Both lookups are jsoup `attr()` calls, i.e. case-insensitive attribute names.
  const qualified = attrIgnoreCase(element, 'l:href');
  const raw = qualified.trim() !== '' ? qualified : attrIgnoreCase(element, 'href');
  // Kotlin `trimStart('#')` drops leading '#' characters only (no whitespace trimming).
  return raw.replace(/^#+/, '');
}

/**
 * Kotlin L94 `section.select("p, image, subtitle, v, text-author")` — the tags the
 * FB2 body walk renders (plus `image` for inline illustrations).
 */
const SECTION_TEXT_TAGS: ReadonlySet<string> = new Set(['p', 'image', 'subtitle', 'v', 'text-author']);

/** Kotlin L95 `element.parents().firstOrNull { it.normalName() == "section" }`. */
function nearestSectionAncestor(el: Element): Element | null {
  let node = el.parentElement;
  while (node !== null) {
    if (node.tagName.toLowerCase() === 'section') return node;
    node = node.parentElement;
  }
  return null;
}

/** Kotlin L96 `element.parents().any { it.normalName() == "title" }`. */
function hasAncestorTag(el: Element, tag: string): boolean {
  let node = el.parentElement;
  while (node !== null) {
    if (node.tagName.toLowerCase() === tag) return true;
    node = node.parentElement;
  }
  return false;
}

// ---------------------------------------------------------------------------
// parseFb2
// ---------------------------------------------------------------------------

/**
 * Pure FB2 parse. Chapter image tokens use `[IMG:<binaryId>|<w>|<h>]`;
 * `importFb2` rewrites them to on-disk paths after images are written.
 */
export function parseFb2(bytes: Uint8Array, fileName: string): ParsedFb2 {
  const text = decodeFb2Text(bytes);
  if (!text.toLowerCase().includes('<fictionbook')) {
    throw new Error('不是有效的 FB2 文件');
  }
  // 裸 `&` 会让 XML 解析器整篇失败；Android 的 jsoup xmlParser 会容错（见 repairXmlEntities）。
  const doc = parseXmlDocument(text);
  if (!doc) {
    throw new Error('不是有效的 FB2 文件');
  }

  const title =
    elementText(firstByTag(doc, 'book-title')) ||
    (() => {
      const idx = fileName.lastIndexOf('.');
      const stem = idx >= 0 ? fileName.slice(0, idx) : fileName;
      return stem.trim() !== '' ? stem : fileName;
    })();
  const author = elementText(firstByTag(doc, 'author')) || '未知作者';

  // 内嵌图片：<binary id> 全部提取；正文占位符按 id 引用
  const binaryImages: ParsedFb2Image[] = [];
  const binaryById = new Map<string, ParsedFb2Image>();
  for (const bin of allByTag(doc, 'binary')) {
    const binId = attrIgnoreCase(bin, 'id').trim();
    const base64 = (bin.textContent ?? '').replace(/\s/g, '');
    if (binId === '' || base64 === '') continue;
    const binBytes = decodeBase64ToBytes(base64);
    if (!binBytes) continue;
    const size = probeImageSize(binBytes);
    if (!size || size.width <= 0 || size.height <= 0) continue;
    const ext = detectImageExt(binBytes) ?? 'jpg';
    const img: ParsedFb2Image = {
      id: binId,
      bytes: binBytes,
      ext,
      width: size.width,
      height: size.height,
    };
    binaryImages.push(img);
    if (!binaryById.has(binId)) binaryById.set(binId, img);
  }

  // 只取第一个 <body>（正文），跳过 notes/comments 等附加 body
  const body = firstByTag(doc, 'body');
  const sections = body ? allByTag(body, 'section') : [];
  const chapters: Fb2ChapterDraft[] = [];
  let order = 0;

  if (sections.length > 0) {
    // Kotlin L88-109 — 每个 section 用 StyledTextBuilder 逐元素累积，img 占位符与
    // 正文段落按文档顺序交错；`readBookHtml` 给每个块元素带回 span。
    sections.forEach((section, index) => {
      const sectionTitle =
        elementText(firstByTag(section, 'title')) || `第 ${index + 1} 章`;
      const builder = new StyledTextBuilder();
      for (const el of walkElements(section)) {
        const tag = el.tagName.toLowerCase();
        if (!SECTION_TEXT_TAGS.has(tag)) continue;
        if (nearestSectionAncestor(el) !== section) continue;
        if (hasAncestorTag(el, 'title')) continue;
        builder.breakLine(tag !== 'v');
        if (tag === 'image') {
          const img = binaryById.get(imageReference(el));
          if (img) {
            builder.append(`[IMG:${img.id}|${img.width}|${img.height}]`, 0);
          }
        } else {
          builder.appendFormatted(readBookHtml(el.outerHTML));
        }
      }
      const sectionText = builder.build();
      if (sectionText.text.trim() === '') return;
      for (const part of formattedBookChapters(sectionText, 0, order, sectionTitle)) {
        chapters.push({
          chapterOrder: part.chapterOrder,
          title: part.title,
          content: part.content,
          formatting: part.formatting ?? null,
          writingMode: part.writingMode ?? null,
        });
      }
      order = chapters.length;
    });
  } else if (body) {
    // Kotlin L110-112 — 无 section：整本书体按 readBookHtml 转换后固定 5000 字兜底分章
    const flatText = readBookHtml(body.outerHTML);
    for (const part of formattedBookChapters(flatText, 0, 0, title, FALLBACK_SPLIT_LENGTH)) {
      chapters.push({
        chapterOrder: part.chapterOrder,
        title: part.title,
        content: part.content,
        formatting: part.formatting ?? null,
        writingMode: part.writingMode ?? null,
      });
    }
  }

  // coverpage → binary[id]
  let cover: { bytes: Uint8Array; ext: string } | null = null;
  try {
    const coverpage = firstByTag(doc, 'coverpage');
    const coverImage = coverpage ? firstByTag(coverpage, 'image') : null;
    // Kotlin L122 `doc.selectFirst("coverpage image")?.attr("href")?.trimStart('#')` —
    // plain `href` only (no `l:href` fallback here, unlike the inline-image path).
    const coverRef = (coverImage === null ? '' : attrIgnoreCase(coverImage, 'href')).replace(/^#/, '').trim();
    if (coverRef !== '') {
      // Kotlin L124 `doc.selectFirst("binary[id=\"$ref\"]")`. jsoup's `[attr=value]`
      // matches the **value** case-insensitively too (verified on jsoup 1.18.3, XML
      // parser: `select("binary[id=abc]")` also returns `<binary id='ABC'>`), and
      // `selectFirst` takes the first hit in document order. An exact `===` would miss a
      // cover whose `href` case differs from the `binary` id, which Android accepts.
      const lowerRef = coverRef.toLowerCase();
      const binaryEl = allByTag(doc, 'binary').find(
        (b) => attrIgnoreCase(b, 'id').toLowerCase() === lowerRef,
      );
      const base64 = (binaryEl?.textContent ?? '').replace(/\s/g, '');
      if (base64 !== '') {
        const coverBytes = decodeBase64ToBytes(base64);
        if (coverBytes && probeImageSize(coverBytes)) {
          cover = { bytes: coverBytes, ext: detectImageExt(coverBytes) ?? 'jpg' };
        }
      }
    }
  } catch {
    // Android runCatching around cover extraction
  }

  return { title, author, chapters, binaryImages, cover };
}

// ---------------------------------------------------------------------------
// importFb2
// ---------------------------------------------------------------------------

function joinPath(dir: string, name: string): string {
  return dir.replace(/\/+$/, '') + '/' + name;
}

async function deleteDirFiles(fs: FileSystemApi, dir: string): Promise<void> {
  try {
    const names = await fs.list(dir);
    for (const name of names) {
      try {
        await fs.delete(joinPath(dir, name));
      } catch {
        // ignore individual failures
      }
    }
  } catch {
    // list may throw on missing dir
  }
}

/**
 * Rewrite `[IMG:id|w|h]` tokens to on-disk paths (Android writes the final path
 * straight into the token). Because the path is longer/shorter than the id, the
 * returned `mapOffset` lets the caller shift the encoded spans that were computed
 * against the tokenised text.
 *
 * A token whose image never reached disk is **removed**, not left as `[IMG:<id>|w|h]`:
 * Kotlin L100-102 only appends a placeholder when `binaryImages[reference]` exists, and
 * that map is filled inside the same `runCatching` as `f.writeBytes` (L69-79) — a failed
 * write means the `<image>` element produces no text at all. Keeping the raw binary id
 * would hand the reader a path that cannot be opened.
 */
function bindImagePaths(
  text: string,
  pathById: Map<string, string>,
): { text: string; mapOffset: (offset: number) => number } {
  const segments: Array<{ oldEnd: number; delta: number }> = [];
  let out = '';
  let offset = 0;
  let delta = 0;
  const re = /\[IMG:([^|\]]+)\|(\d+)\|(\d+)]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const id = match[1] as string;
    const p = pathById.get(id);
    const replacement = p ? `[IMG:${p}|${match[2] as string}|${match[3] as string}]` : '';
    out += text.slice(offset, match.index) + replacement;
    delta += replacement.length - match[0].length;
    segments.push({ oldEnd: match.index + match[0].length, delta });
    offset = match.index + match[0].length;
  }
  out += text.slice(offset);
  const mapOffset = (value: number): number => {
    let shift = 0;
    for (const segment of segments) {
      if (segment.oldEnd <= value) shift = segment.delta;
      else break;
    }
    return value + shift;
  };
  return { text: out, mapOffset };
}

/** Shift `start,end,style;…` through `mapOffset`, dropping spans that collapse. */
function remapFormatting(
  formatting: string | null,
  mapOffset: (offset: number) => number,
): string | null {
  if (formatting === null) return null;
  const spans = decodeBookSpans(formatting);
  return encodeBookSpans(
    spans
      .map((span) => ({ start: mapOffset(span.start), end: mapOffset(span.end), style: span.style }))
      .filter((span) => span.end > span.start),
  );
}

/**
 * Android `Fb2Parser.importFb2` orchestration.
 * targetBookId 非空 = 老书补图片迁移：不新建书、失败不删书（调用方事务收尾）。
 */
export async function importFb2(
  bytes: Uint8Array,
  fileName: string,
  filePath: string,
  deps: Fb2ImportDeps,
  targetBookId: number | null = null,
): Promise<BookRow> {
  try {
    const parsed = parseFb2(bytes, fileName);

    const initialBook: BookRow = {
      title: parsed.title,
      author: parsed.author,
      filePath,
      coverUri: null,
      category: '默认',
      currentChapterIndex: 0,
      scrollOffset: 0,
      isFinished: 0,
      totalChapters: 0,
      contentType: 'NOVEL',
      addedTime: Date.now(),
      lastReadTime: Date.now(),
      sourceId: null,
      comicId: null,
    };
    const bookId = targetBookId ?? (await deps.bookDao.insertBook(initialBook));

    // 内嵌图片落盘：Kotlin L63/L76 `fb2_images/<bookId>` + `inline_<n>_<nanoTime>.<ext>`.
    // The Android name comes from `binaryImages.size` + `System.nanoTime()`, not from the
    // binary id, so the port keeps that shape (an id is not a safe file name and re-imports
    // must not silently reuse the same target).
    const fb2ImageDir = joinPath(deps.filesDir, `fb2_images/${bookId}`);
    const pathById = new Map<string, string>();
    const baseTime = Date.now();
    for (const img of parsed.binaryImages) {
      const path = joinPath(fb2ImageDir, `inline_${pathById.size}_${baseTime}.${img.ext}`);
      try {
        await deps.fs.writeFile(path, img.bytes);
        pathById.set(img.id, path);
      } catch {
        // runCatching around write — the `<image>` element then emits no token
      }
    }

    const chapters: Array<Omit<ChapterRow, 'id'>> = parsed.chapters.map((ch) => {
      const bound = bindImagePaths(ch.content, pathById);
      return {
        bookId,
        chapterOrder: ch.chapterOrder,
        title: ch.title,
        content: bound.text,
        startCharIndex: 0,
        endCharIndex: 0,
        formatting: remapFormatting(ch.formatting, bound.mapOffset),
        writingMode: ch.writingMode,
      };
    });
    if (chapters.length === 0) {
      if (targetBookId === null) {
        await deps.bookDao.deleteBook({ ...initialBook, id: bookId });
      }
      await deleteDirFiles(deps.fs, fb2ImageDir);
      throw new Error('FB2 文件中未找到有效正文内容');
    }

    let coverUri: string | null = null;
    try {
      if (parsed.cover) {
        const coverDir = joinPath(deps.filesDir, 'fb2_covers');
        const destCover = joinPath(
          coverDir,
          `cover_${bookId}_${Date.now()}.${parsed.cover.ext}`,
        );
        await deps.fs.writeFile(destCover, parsed.cover.bytes);
        coverUri = destCover;
      }
    } catch {
      // Android runCatching around cover write
    }

    await deps.bookDao.insertChapters(chapters);
    const finalBook: BookRow = {
      ...initialBook,
      id: bookId,
      coverUri,
      totalChapters: chapters.length,
    };
    await deps.bookDao.updateBook(finalBook);
    return finalBook;
  } catch (t) {
    if (t instanceof Error && t.message === 'FB2 文件中未找到有效正文内容') {
      throw t;
    }
    throw new Error(t instanceof Error && t.message ? t.message : 'FB2 解析失败');
  }
}

export { MAX_CHAPTER_LENGTH };
