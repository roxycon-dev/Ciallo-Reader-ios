/**
 * DOCX parser — port of Android `DocxParser.kt`.
 *
 * From the zip: word/document.xml (+ word/styles.xml, word/numbering.xml and
 * word/_rels/document.xml.rels), chaptered the same way `DocxParser.kt` L40 does it —
 * by handing the parts to `docxParagraphs(...)` from `DocxBookLayout.kt` (style
 * inheritance, `w:outlineLvl` headings, numbering, run flags, tables), not by scanning
 * for `w:pStyle w:val="Heading…"`. Inline images become `[IMG:path|w|h]` placeholders.
 *
 * Two documented deviations, both forced by the parser `docxBookLayout.ts` uses:
 *
 *   · `word/styles.xml` cannot reach `docxParagraphs`'s `styleIndex` — `style` is a
 *     raw-text element there, so a `<w:style>`'s `w:rPr` is opaque. The style chain is
 *     therefore resolved here (`applyDocxStyleRunProperties`) and inlined into the runs,
 *     which gives the same flags as Kotlin's `styleFlags` recursion. See that function's
 *     comment.
 *   · Heading detection is **not** resolved through the styles part, because Kotlin does
 *     not do that either: `DocxBookLayout.kt` L39-40 tests the *paragraph's* `w:pStyle`
 *     name (`startsWith("Heading", true)`) and its own `w:outlineLvl`, never the style
 *     definition's. A document whose heading level lives only in `styles.xml` (Chinese
 *     Word writes `<w:pStyle w:val="1"/>` with `<w:outlineLvl>` in the style) therefore
 *     yields no headings on Android, and must keep doing so here.
 *
 * Android deps replaced:
 *   ZipInputStream + FileOutputStream → fflate unzipSync + FileSystemApi
 *   BitmapFactory.decodeFile bounds  → probeImageSize (imageBytes.ts)
 *   ArchiveBudget streaming copy     → per-entry budget.copyEntry after unzip
 *   jsoup `Parser.xmlParser()`       → docxBookLayout's HTML-tolerant parser
 *   StyledTextBuilder / chapters(…)  → formattedBookText (same class, same splitter)
 *   Log / CancellationException      → omitted / errors propagate
 */

import { ArchiveBudget, zipSlipSafeDestination } from '@core/data/archiveBudget';
import { docxParagraphs } from '@core/data/docxBookLayout';
import { formattedBookChapters, StyledTextBuilder } from '@core/data/formattedBookText';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import type { FileSystemApi } from '@platform/interfaces';
import { unzipSync } from 'fflate';
import { probeImageSize } from './imageBytes';
import { collapseAsciiWhitespace, kotlinTrim } from './kotlinText';

export function isDocxFile(fileName: string): boolean {
  return fileName.toLowerCase().endsWith('.docx');
}

/** Narrow slice of Android BookDao used by DOCX import. */
export interface DocxBookDao {
  insertBook(book: Omit<BookRow, 'id'>): Promise<number>;
  insertChapters(chapters: Array<Omit<ChapterRow, 'id'>>): Promise<void>;
  updateBook(book: BookRow): Promise<void>;
  deleteBook(book: BookRow): Promise<void>;
}

export interface DocxImportDeps {
  fs: FileSystemApi;
  /** App files root (Android `context.filesDir`). */
  filesDir: string;
  bookDao: DocxBookDao;
}

/** Plain-text paragraph produced by `parseParagraphs` (the no-images helper). */
interface DocxParagraph {
  text: string;
  isHeading: boolean;
  /**
   * `DocxParser.kt` L75 `currentContent.breakLine(!paragraph.compact)` — `DocxBookLayout.kt`
   * L74/L91 sets `compact = number != null` (a numbered list item) for paragraphs and
   * `compact = true` for table rows. A compact paragraph is separated by ONE newline,
   * everything else by two.
   */
  compact: boolean;
}

interface DocxContent {
  documentXml: string;
  stylesXml: string;
  numberingXml: string;
  /** rId -> 已落盘的媒体文件路径（正文插图的引用来源） */
  relTargets: Map<string, string>;
  /** rId -> 媒体字节（尺寸探测用，对应 Android 读盘前的 BitmapFactory.decodeFile） */
  relMediaBytes: Map<string, Uint8Array>;
}

const DOCX_ENTRY_BUDGET_BYTES = 16 * 1024 * 1024;

/**
 * Drop the namespace prefix from OOXML **tag** names so `docxBookLayout.ts` can see the
 * local names, and unwrap the `<w:document>` root.
 *
 * Real `.docx` parts always write `<w:p>`, `<w:rPr>`, `<a:blip>`; the port's HTML-tolerant
 * parser stops a tag name at `:` (it keeps `[A-Za-z0-9-]` only), so every element would
 * arrive as tag `w` and `wordTag()` — `normalName().substringAfter(':')` in Kotlin, which
 * yields `p` — would never match anything.
 *
 * The `<w:document>` root then has to go too: stripping leaves `<document><body>…`, and
 * this tree builder merges any `<body>` start tag onto its own synthetic `<body>`, so the
 * paragraphs would end up nested under `<document>` instead of being `<body>`'s children —
 * which is exactly what `docxParagraphs` iterates. Kotlin's jsoup XML parser keeps the real
 * `document > body > p` nesting, so unwrapping the root reproduces the same element list.
 *
 * Only `<name:local` / `</name:local` are rewritten: attribute names (`w:val`, `r:embed`,
 * `xml:space`) must keep their prefix, because `wordValue()` is the helper that strips
 * those, and text content is never touched.
 */
export function stripOoxmlTagPrefixes(xml: string): string {
  return xml
    .replace(/<(\/?)([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)/g, '<$1$3')
    .replace(/<document\b[^>]*>/i, '')
    .replace(/<\/document>/i, '');
}

// ---------------------------------------------------------------------------
// Styles part → run properties
//
// `DocxParser.kt` L40 hands `docx.stylesXml` to `docxParagraphs`, which builds its
// style index from `wordDocument(stylesXml).getAllElements().filter { wordTag() == "style" }`
// and then resolves `style.childNamed("rpr")` / `style.childNamed("basedon")` for every
// paragraph (`DocxBookLayout.kt` L18-19, L30-34). That works on Android because jsoup's
// `Parser.xmlParser()` parses `<w:style>` as an ordinary XML element.
//
// `docxBookLayout.ts` parses the same markup with the HTML-tolerant `parseHtmlDocument`,
// where `style` is a **raw-text element** (`htmlDocument.ts` RAW_TEXT_ELEMENTS): everything
// between `<style …>` and `</style>` becomes one text node, so `childNamed(style, 'rpr')`
// always answers null and every style-derived bold/italic/underline the Android build
// inherits is lost on iOS. Renaming the element is not an option — the consumer matches the
// local name `style` — and `docxBookLayout.ts` is outside this module's ownership.
//
// So the inheritance is resolved here, before the prefix strip turns `<w:style>` into the
// raw-text `<style>`: each run receives the style chain's `<w:rPr>` children as inline,
// *preceding* run properties. `wordRunFlags` walks children in document order and each
// child sets or clears its own bits, so [base → derived → run] reproduces exactly
// `wordRunFlags(run.rPr, styleFlags(pStyle) or styleFlags(rStyle))` (Kotlin L55, L107-127):
// Kotlin's `styleFlags` recursion applies the base style's flags first, then the derived
// one's, then the run's own.
// ---------------------------------------------------------------------------

/** `w:styleId="…"` / `styleId="…"` — namespace-prefixed and unprefixed, case-insensitive. */
function localAttr(tag: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)(?:[A-Za-z_][\\w.-]*:)?${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  return re.exec(tag)?.[1] ?? null;
}

/** Inner XML of the first `<w:rPr>…</w:rPr>` of `block` ('' when absent or self-closing). */
function runPropertiesXml(block: string): string {
  const open = /<(?:\w+:)?rPr(?=[\s/>])[^>]*>/.exec(block);
  if (open === null || open[0].endsWith('/>')) return '';
  const start = open.index + open[0].length;
  const close = /<\/(?:\w+:)?rPr\s*>/g;
  close.lastIndex = start;
  const match = close.exec(block);
  return match === null ? '' : block.slice(start, match.index);
}

/** One `<w:style>` definition: its `basedOn` link and the raw children of its `rPr`. */
interface DocxStyleDefinition {
  basedOn: string | null;
  runProperties: string;
}

/** `w:styles` → styleId → definition (Kotlin `docxParagraphs`' `styleIndex`, L18-19). */
function docxStyleIndex(stylesXml: string): Map<string, DocxStyleDefinition> {
  const index = new Map<string, DocxStyleDefinition>();
  if (stylesXml === '') return index;
  // `<w:style\b` — not `<w:styles>`: no word boundary between `e` and `s`.
  for (const block of stylesXml.matchAll(/<(?:\w+:)?style\b[\s\S]*?<\/(?:\w+:)?style\s*>/g)) {
    const openTag = /<(?:\w+:)?style(?=[\s/>])[^>]*>/.exec(block[0])?.[0] ?? '';
    const id = localAttr(openTag, 'styleId');
    if (id === null || id.trim() === '') continue;
    const basedOnTag = /<(?:\w+:)?basedOn(?=[\s/>])[^>]*>/.exec(block[0])?.[0] ?? null;
    index.set(id, {
      basedOn: basedOnTag === null ? null : localAttr(basedOnTag, 'val'),
      runProperties: runPropertiesXml(block[0]),
    });
  }
  return index;
}

/**
 * The inline run properties of `id`'s style chain, **base style first** (Kotlin
 * `styleFlags`'s recursion order, L30-34). The walk stops at 8 levels, exactly like
 * `if (depth >= 8 || id.isNullOrEmpty()) return 0`, and also on a `basedOn` cycle.
 */
function docxStyleChainRunProperties(
  index: Map<string, DocxStyleDefinition>,
  id: string | null,
): string {
  if (id === null || id.trim() === '') return '';
  const parts: string[] = [];
  const visited = new Set<string>();
  let current: string | null = id;
  let depth = 0;
  while (current !== null && current !== '' && depth < 8 && !visited.has(current)) {
    visited.add(current);
    const definition = index.get(current);
    if (definition === undefined) break;
    parts.unshift(definition.runProperties);
    current = definition.basedOn;
    depth += 1;
  }
  return parts.join('');
}

/**
 * Inline every paragraph/character style's run properties into the runs that reference it
 * (see the block comment above for why this happens here rather than in `docxBookLayout`).
 *
 * Runs inside a text box (`w:txbxContent`) are left alone: a nested `<w:p>` inside a
 * `<w:drawing>` shares the outer run's element range, so the paragraph style of the outer
 * paragraph does not describe it.
 *
 * Documented limit: the paragraph match is non-greedy, so for the rare `<w:p>` that *contains*
 * another `<w:p>` (a text box) the outer match ends at the inner `</w:p>` and any run after
 * the text box keeps its own `w:rPr` but loses the paragraph-style inheritance. Text boxes
 * are already flattened into a `[IMG:…]` token or dropped by `docxParagraphs`, which is why
 * this is left as a documented limit rather than a second tree walk.
 */
export function applyDocxStyleRunProperties(documentXml: string, stylesXml: string): string {
  const index = docxStyleIndex(stylesXml);
  if (index.size === 0) return documentXml;

  return documentXml.replace(
    /<(?:\w+:)?p(?=[\s/>])[^>]*>[\s\S]*?<\/(?:\w+:)?p>/g,
    (paragraph: string) => {
      const properties = /<(?:\w+:)?pPr(?=[\s/>])[^>]*>[\s\S]*?<\/(?:\w+:)?pPr>/.exec(paragraph)?.[0] ?? '';
      const styleTag = /<(?:\w+:)?pStyle(?=[\s/>])[^>]*>/.exec(properties)?.[0];
      const paragraphStyle = styleTag === undefined ? null : localAttr(styleTag, 'val');
      const inherited = docxStyleChainRunProperties(index, paragraphStyle);

      return paragraph.replace(
        /<(?:\w+:)?r(?=[\s/>])[^>]*>[\s\S]*?<\/(?:\w+:)?r>/g,
        (run: string) => {
          if (/txbxContent/i.test(run)) return run;
          const runProperties = runPropertiesXml(run);
          const runStyleTag = /<(?:\w+:)?rStyle(?=[\s/>])[^>]*>/.exec(runProperties)?.[0];
          const runStyle = runStyleTag === undefined ? null : localAttr(runStyleTag, 'val');
          const inject = inherited + docxStyleChainRunProperties(index, runStyle);
          if (inject === '') return run;
          const open = /<(?:\w+:)?rPr(?=[\s/>])[^>]*>/.exec(run);
          if (open === null) {
            // No run properties at all: prepend a fresh block right after `<w:r …>`.
            const runOpen = /<(?:\w+:)?r(?=[\s/>])[^>]*>/.exec(run);
            if (runOpen === null) return run;
            const at = runOpen.index + runOpen[0].length;
            return `${run.slice(0, at)}<w:rPr>${inject}</w:rPr>${run.slice(at)}`;
          }
          // Self-closing `<w:rPr/>` needs a closing tag before the properties can go in.
          if (open[0].endsWith('/>')) {
            return `${run.slice(0, open.index)}<w:rPr>${inject}</w:rPr>${run.slice(open.index + open[0].length)}`;
          }
          const at = open.index + open[0].length;
          return `${run.slice(0, at)}${inject}${run.slice(at)}`;
        },
      );
    },
  );
}

/**
 * `attr="v"` / `attr='v'` out of an already-matched open tag; `null` when absent.
 *
 * Kotlin reaches these attributes through jsoup (`relation.attr("Id")`), which is
 * `Attributes.getIgnoreCase` — verified on the pinned jsoup 1.18.3. The name match is
 * therefore case-insensitive, exactly like jsoup's.
 */
function getAttr(tag: string, name: string): string | null {
  const quoted = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  if (quoted !== null) return quoted[1] ?? '';
  const single = new RegExp(`(?:^|\\s)${name}\\s*=\\s*'([^']*)'`, 'i').exec(tag);
  if (single !== null) return single[1] ?? '';
  return null;
}

/**
 * Kotlin DocxParser.kt L147 `normalName().substringAfter(':') == "relationship"`.
 * jsoup's `normalName()` is the lowercased qualified name, so the match is
 * case-insensitive and also accepts a namespace prefix (`<w:relationship>`).
 */
const DOCX_RELATIONSHIP_TAG = /<(?:[A-Za-z0-9_.-]+:)?relationship\b[^>]*>/gi;

// ---------------------------------------------------------------------------
// readDocxContent
// ---------------------------------------------------------------------------

async function readDocxContent(
  zipBytes: Uint8Array,
  imageDir: string,
  fs: FileSystemApi,
): Promise<DocxContent | null> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes);
  } catch {
    throw new Error('无法解压 DOCX 文件');
  }

  let documentXml: string | null = null;
  // Kotlin L120-121 — `stylesXml` / `numberingXml` default to "" and are only replaced
  // when the part exists. They feed `docxParagraphs`' style / numbering lookups.
  let stylesXml = '';
  let numberingXml = '';
  const rels = new Map<string, string>();
  const mediaByName = new Map<string, Uint8Array>();
  const budget = new ArchiveBudget(DOCX_ENTRY_BUDGET_BYTES);

  for (const [name, data] of Object.entries(entries)) {
    // Android: ArchiveBudget.destination(imageDir, entry.name) for every entry
    zipSlipSafeDestination(imageDir, name);
    const counted = budget.copyEntry(data);

    if (name === 'word/document.xml') {
      documentXml = new TextDecoder('utf-8').decode(counted);
    } else if (name === 'word/styles.xml') {
      // Kotlin L132-140 — same `budget.copyEntry` branch as document.xml.
      stylesXml = new TextDecoder('utf-8').decode(counted);
    } else if (name === 'word/numbering.xml') {
      numberingXml = new TextDecoder('utf-8').decode(counted);
    } else if (name === 'word/_rels/document.xml.rels') {
      const relXml = new TextDecoder('utf-8').decode(counted);
      // Kotlin `DocxParser.kt` L146-153 — jsoup XML parse, then
      // `id.isNotBlank() && target.startsWith("media/") && !TargetMode.equals("External", true)`.
      // Tag name and attribute names are matched case-insensitively (jsoup `normalName()`
      // + `attr()` are both `getIgnoreCase`), so `<relationship id=… target=…>` resolves
      // exactly like `<Relationship Id=… Target=…>`; `targetMode="external"` still drops
      // the rel because Kotlin compares the value with `ignoreCase = true`.
      // Attribute order in a `.rels` part is not fixed, so both attributes are read out of
      // each relationship open tag independently instead of with one ordered regex;
      // `includes('media/')` would also accept a `TargetMode="External"` http link that
      // merely happens to contain the substring, which Android skips.
      for (const rm of relXml.matchAll(DOCX_RELATIONSHIP_TAG)) {
        const id = getAttr(rm[0], 'Id');
        const target = getAttr(rm[0], 'Target');
        const mode = getAttr(rm[0], 'TargetMode');
        if (id === null || target === null) continue;
        if (id.trim() === '' || !target.startsWith('media/')) continue;
        if (mode !== null && mode.toLowerCase() === 'external') continue;
        rels.set(id, target);
      }
    } else if (!name.endsWith('/') && name.startsWith('word/media/')) {
      const base = name.slice(name.lastIndexOf('/') + 1);
      const path = `${imageDir.replace(/\/+$/, '')}/${base}`;
      await fs.writeFile(path, counted);
      mediaByName.set(base, counted);
      rels.set(`__file__${name}`, path);
    }
  }

  if (documentXml === null) return null;

  // rId -> 落盘图片路径 + bytes
  const resolved = new Map<string, string>();
  const relMediaBytes = new Map<string, Uint8Array>();
  for (const [rid, target] of rels) {
    if (rid.startsWith('__file__')) continue;
    const name = target.slice(target.lastIndexOf('/') + 1);
    if (mediaByName.has(name)) {
      resolved.set(rid, `${imageDir.replace(/\/+$/, '')}/${name}`);
      relMediaBytes.set(rid, mediaByName.get(name) as Uint8Array);
    }
  }
  return { documentXml, stylesXml, numberingXml, relTargets: resolved, relMediaBytes };
}

// ---------------------------------------------------------------------------
// parseParagraphs / extractText
//
// `importDocx` builds its paragraphs with `docxParagraphs` from
// `src/core/data/docxBookLayout.ts` (the `DocxBookLayout.kt` port), exactly like
// `DocxParser.kt:40`. The regex helpers below are the narrow equivalents of the
// private helpers that Kotlin file used to carry; they stay exported because the
// parity suite asserts `<w:t>` extraction and heading/empty-paragraph filtering.
// ---------------------------------------------------------------------------

/**
 * `DocxBookLayout.kt` L43-52/L74 `val number = numPr/numId`（`takeUnless { it.isEmpty() || it == "0" }`）
 * → `DocxParagraph(..., compact = number != null)`. Kotlin's `breakLine(!paragraph.compact)`
 * therefore puts a single newline between numbered list items and a blank line between
 * ordinary paragraphs.
 */
function hasNumbering(raw: string): boolean {
  const block = /<w:numPr\b[\s\S]*?<\/w:numPr>/i.exec(raw);
  if (block === null) return false;
  const numId = /<w:numId\b[^>]*w:val\s*=\s*"([^"]*)"/i.exec(block[0]);
  if (numId === null) return false;
  const value = (numId[1] ?? '').trim();
  return value !== '' && value !== '0';
}

/** Android private parseParagraphs (no images) — kept for parity. */
export function parseParagraphs(xml: string): DocxParagraph[] {
  const result: DocxParagraph[] = [];
  const paraRegex = /<w:p[ >][\s\S]*?<\/w:p>/gi;
  const headingRegex = /<w:pStyle w:val="(Heading[1-6][^"]*)"\//i;
  let m: RegExpExecArray | null;
  while ((m = paraRegex.exec(xml)) !== null) {
    const raw = m[0];
    const isHeading = headingRegex.test(raw);
    const text = extractText(raw);
    if (text.trim() !== '' || isHeading) {
      result.push({ text, isHeading, compact: hasNumbering(raw) });
    }
  }
  return result;
}

export function extractText(raw: string): string {
  let sb = '';
  const tRegex = /<w:t[^>]*>([\s\S]*?)<\/w:t>/gi;
  let m: RegExpExecArray | null;
  while ((m = tRegex.exec(raw)) !== null) {
    sb += m[1] as string;
  }
  let text = sb;
  text = text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (match: string, code: string) => {
      const n = Number.parseInt(code, 10);
      // Kotlin `toIntOrNull()` yields null above Int.MAX_VALUE, keeping the source text.
      if (!Number.isFinite(n) || n > 0x7fffffff) return match;
      // Kotlin toChar(): UTF-16 code unit
      return String.fromCharCode(n);
    });
  // Kotlin L245 `text.replace(Regex("""\s+"""), " ").trim()` — Java `\s` is ASCII-only,
  // so a decoded `&nbsp;` (U+00A0) survives as NBSP here just as it does on Android.
  return kotlinTrim(collapseAsciiWhitespace(text));
}

// ---------------------------------------------------------------------------
// importDocx
// ---------------------------------------------------------------------------

function joinPath(dir: string, name: string): string {
  return dir.replace(/\/+$/, '') + '/' + name;
}

/** `fileName.substringBeforeLast('.')` — Kotlin L47's title fallback. */
function fileNameStem(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(0, idx) : fileName;
}

/**
 * Kotlin `String.ifBlank { fallback() }` — `isBlank()`, i.e. *whitespace-only*, tested with
 * `Char.isWhitespace`. It is **not** a trim: `" 第一章".ifBlank { x }` is `" 第一章"`.
 *
 * Kotlin DocxParser.kt:45-47 and :73 use `ifBlank`, so an indented heading keeps its
 * leading whitespace in the book / chapter title on Android. Calling `.trim()` here (as the
 * port did) silently rewrites those titles, so the two platforms disagree on the shelf.
 * `trim()` is deliberately not applied on either side of the comparison.
 */
function ifBlank(value: string, fallback: () => string): string {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    // ASCII whitespace plus the `Character.isSpaceChar` set (Kotlin's
    // `Char.isWhitespace()` is `isWhitespace || isSpaceChar`, which is why NBSP and the
    // ideographic space count here). U+FEFF is NOT whitespace for Java, so it is excluded.
    const whitespace =
      (code >= 0x09 && code <= 0x0d) ||
      code === 0x20 ||
      code === 0xa0 ||
      code === 0x1680 ||
      (code >= 0x2000 && code <= 0x200a) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code === 0x202f ||
      code === 0x205f ||
      code === 0x3000;
    if (!whitespace) return value;
  }
  return fallback();
}

/**
 * Kotlin `DocxParser.importDocx` orchestration.
 * targetBookId 非空 = 老书补图片迁移：不新建书、失败不删书。
 */
export async function importDocx(
  zipBytes: Uint8Array,
  fileName: string,
  filePath: string,
  deps: DocxImportDeps,
  targetBookId: number | null = null,
): Promise<BookRow> {
  try {
    // Android readDocxContent(context, uri, bookId=0) — image dir uses 0 until book insert
    const imageDir = joinPath(deps.filesDir, 'docx_images/0');
    const docx = await readDocxContent(zipBytes, imageDir, deps.fs);
    if (!docx) {
      throw new Error('无法读取 DOCX 文件（缺少 word/document.xml）');
    }
    const xml = docx.documentXml;

    // Kotlin L40 — `docxParagraphs(docx.documentXml, docx.stylesXml, docx.numberingXml,
    // docx.relTargets)`. That helper owns heading detection (`Heading*` style **or**
    // `w:outlineLvl 0..8`), numbering, run-level flags and table rows; scanning for
    // `w:pStyle w:val="Heading1"` instead loses every chapter in a document that styles
    // its titles ("标题 1" writes `<w:pStyle w:val="1"/>` plus `<w:outlineLvl w:val="0"/>`).
    // Android resolves each `[IMG:…]` size with `BitmapFactory.decodeFile(path)`; the port
    // keeps the bytes addressed by the same on-disk path so the probe is equivalent.
    const mediaByPath = new Map<string, Uint8Array>();
    for (const [rid, mediaPath] of docx.relTargets) {
      const bytes = docx.relMediaBytes.get(rid);
      if (bytes !== undefined) mediaByPath.set(mediaPath, bytes);
    }
    // `docx.stylesXml` is really consumed: `applyDocxStyleRunProperties` resolves the
    // `w:style` chain (`basedOn` + `w:rPr`) and inlines it into the referencing runs, which
    // is what makes `docxParagraphs`' `styleFlags` work under the HTML-tolerant parser
    // (block comment at that function explains the raw-text `style` element). It is still
    // handed to `docxParagraphs` as well — the two paths OR the same bits, and the inline
    // copy is the one that survives today's parser.
    // `docx.numberingXml` needs no help: `num`/`abstractNum`/`lvl`/`numFmt` are ordinary
    // elements for that parser, so list numbering already resolves.
    const styledDocumentXml = applyDocxStyleRunProperties(xml, docx.stylesXml);
    const paragraphs = docxParagraphs(
      stripOoxmlTagPrefixes(styledDocumentXml),
      stripOoxmlTagPrefixes(docx.stylesXml),
      stripOoxmlTagPrefixes(docx.numberingXml),
      docx.relTargets,
      (mediaPath) => {
        const bytes = mediaByPath.get(mediaPath);
        return bytes === undefined ? null : probeImageSize(bytes);
      },
    );
    if (paragraphs.length === 0) {
      throw new Error('DOCX 文件中未找到有效正文内容');
    }

    // Kotlin L45-47 — `paragraphs.firstOrNull { it.isHeading }?.text?.text?.ifBlank { null }
    //   ?: fileName.substringBeforeLast('.').ifBlank { fileName }`.
    // Every step is `ifBlank`, not `trim()`: an indented heading keeps its leading
    // whitespace (see `ifBlank`), and only a whitespace-ONLY name falls back.
    const heading = paragraphs.find((p) => p.isHeading);
    const title = ifBlank(heading?.text.text ?? '', () => ifBlank(fileNameStem(fileName), () => fileName));

    const initialBook: BookRow = {
      title,
      author: '未知作者',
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

    // Kotlin `DocxParser.kt` L59-87 — the splitting loop verbatim:
    //
    //   var order = 0; var currentTitle = "第 1 章"; var currentContent = StyledTextBuilder()
    //   fun flushChapter() { chapters.addAll(currentContent.build().chapters(bookId, order, currentTitle))
    //                        order = chapters.size; currentContent = StyledTextBuilder() }
    //   for (paragraph in paragraphs) {
    //       if (paragraph.isHeading) { flushChapter(); currentTitle = text.ifBlank { "第 " + (order+1) + " 章" } }
    //       else { currentContent.breakLine(!paragraph.compact); currentContent.append(paragraph.text) }
    //   }
    //   flushChapter()
    //
    // `FormattedBookText.chapters(...)` owns the 30 000-char split and the `(续N)` titles,
    // so the port delegates to the same helper instead of slicing text itself. Three
    // details that a naive rewrite gets wrong: a heading ALWAYS flushes (no
    // "does this document have headings" gate — an all-heading document therefore falls
    // through to the one-chapter fallback below), a compact (numbered/table) paragraph is
    // separated by ONE newline, and the fallback is a single chapter titled `title`
    // split at the default 30 000 limit rather than `第 N 部分` chunks of 5 000.
    const draft: Array<Omit<ChapterRow, 'id'>> = [];
    let order = 0;
    let currentTitle = '第 1 章';
    let currentContent = new StyledTextBuilder();

    const flushChapter = (): void => {
      for (const part of formattedBookChapters(currentContent.build(), bookId, order, currentTitle)) {
        draft.push({
          bookId: part.bookId,
          chapterOrder: part.chapterOrder,
          title: part.title,
          content: part.content,
          startCharIndex: part.startCharIndex,
          endCharIndex: part.endCharIndex,
          formatting: part.formatting ?? null,
          writingMode: part.writingMode ?? null,
        });
      }
      order = draft.length;
      currentContent = new StyledTextBuilder();
    };

    for (const para of paragraphs) {
      if (para.isHeading) {
        flushChapter();
        // Kotlin L73 — `paragraph.text.text.ifBlank { "第 " + (order + 1) + " 章" }`:
        // again `ifBlank`, so a heading written with leading spaces keeps them.
        currentTitle = ifBlank(para.text.text, () => `第 ${order + 1} 章`);
      } else {
        currentContent.breakLine(!para.compact);
        // Kotlin `currentContent.append(paragraph.text)` — the FormattedBookText overload,
        // i.e. the run-level spans travel into the chapter's `formatting` column.
        currentContent.appendFormatted(para.text);
      }
    }
    flushChapter();

    if (draft.length === 0) {
      // Kotlin L80-87 — no heading structure at all: every paragraph, blank-line separated,
      // becomes one chapter named after the book and split only at MAX_CHAPTER_LENGTH.
      const fallback = new StyledTextBuilder();
      for (const para of paragraphs) {
        fallback.breakLine(true);
        fallback.appendFormatted(para.text);
      }
      for (const part of formattedBookChapters(fallback.build(), bookId, 0, title)) {
        draft.push({
          bookId: part.bookId,
          chapterOrder: part.chapterOrder,
          title: part.title,
          content: part.content,
          startCharIndex: part.startCharIndex,
          endCharIndex: part.endCharIndex,
          formatting: part.formatting ?? null,
          writingMode: part.writingMode ?? null,
        });
      }
    }

    const chapters = draft;

    if (chapters.length === 0) {
      if (targetBookId === null) {
        await deps.bookDao.deleteBook({ ...initialBook, id: bookId });
      }
      throw new Error('DOCX 文件中未找到有效正文内容');
    }

    await deps.bookDao.insertChapters(chapters);
    const finalBook: BookRow = {
      ...initialBook,
      id: bookId,
      totalChapters: chapters.length,
    };
    await deps.bookDao.updateBook(finalBook);
    return finalBook;
  } catch (t) {
    const msg = t instanceof Error ? t.message : '';
    if (
      msg === 'DOCX 文件中未找到有效正文内容' ||
      msg === '无法读取 DOCX 文件（缺少 word/document.xml）' ||
      msg === '无法解压 DOCX 文件'
    ) {
      throw t instanceof Error ? t : new Error(msg || 'DOCX 解析失败');
    }
    throw new Error(msg || 'DOCX 解析失败');
  }
}
