/**
 * Rich-text EPUB import — Android `EpubParser.kt` L103-142 parity.
 *
 * The held EPUB below exercises every piece of the production flow the Android
 * parser wires together and the port used to drop:
 *
 *   L105-112 `cssCache` + package `primary-writing-mode`  → stylesheet + mode plumbing
 *   L132     `epubStyleSheets(rawContent, xhtmlFile, tempDir, cssCache)` → a
 *            `<link rel="stylesheet">` pointing at a sheet *inside the ZIP*, one
 *            directory up from the chapter, itself pulling an `@import`
 *   L133     `readBookHtml(withImages, sheets, packageMode)` → styled spans
 *   L134-138 `richText.chapters(bookId, chapterOrder, chapterTitle)` → pre-split
 *            rows carrying `formatting` + `writingMode`
 *
 * and then asserts the same rows survive the real `importLocalBook` path
 * (`src/platform/localBookImport.ts`), which is what the reader actually sees.
 */
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { extractCleanTextFromHtmlLocal, parseEpubFromZip } from '@core/parser/epubParser';
import { BookTextStyle, decodeBookSpans } from '@core/data/formattedBookText';
import { BookRepository } from '@core/library/bookRepository';
import { openAppDatabase } from '@core/db/openDatabase';
import { importLocalBook, restoreImportedEpubLayout } from '@platform/localBookImport';
import { InMemorySqliteDatabase, MemoryFileSystem } from '@platform/web-mock';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import type { ChapterRow } from '@core/library/bookTypes';

/** Minimal but genuinely decodable JPEG: SOI + SOF0(800x600) + EOI. */
const JPEG_800x600 = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x02, 0x03, 0x01, 0x11, 0x00,
  0xff, 0xd9,
]);

const CONTAINER = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

/**
 * `meta property="rendition:writing-mode"` (the EPUB3 spelling Kotlin accepts via
 * `meta.attr("property").substringAfter(':')`) declares the package default; the
 * chapter's own stylesheet later overrides it with `vertical-rl`, so a passing
 * assertion proves both the package plumbing and the per-document cascade ran.
 */
const OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">urn:uuid:rich-1</dc:identifier>
    <dc:title>竖排样式书</dc:title>
    <dc:creator>样式作者</dc:creator>
    <meta property="rendition:writing-mode" content="horizontal-tb"/>
  </metadata>
  <manifest>
    <item id="main-css" href="styles/main.css" media-type="text/css"/>
    <item id="art" href="images/art.jpg" media-type="image/jpeg" properties="cover-image"/>
    <item id="chap1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="chap1"/></spine>
</package>`;

/**
 * The stylesheet lives at `OPS/styles/main.css` while the chapter is at
 * `OPS/text/chapter1.xhtml`, so the href has to climb one directory (`../`) and be
 * resolved against the chapter's own folder — the exact case the in-memory
 * `zipLookup` port has to get right. It also `@import`s a second sheet, which the
 * Android collector resolves recursively (L837-839) before the importing sheet.
 */
const MAIN_CSS = `@import url("extra.css");
body.vertical { writing-mode: vertical-rl; }
.under { text-decoration: underline; }
.strike { text-decoration: line-through; }
`;
const EXTRA_CSS = `.mono { font-family: "Courier New", monospace; }`;

const CHAPTER_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>第一章 竖排</title>
  <link rel="stylesheet" href="../styles/main.css"/>
</head>
<body class="vertical">
  <h1>第一章 竖排</h1>
  <p>正文 <b>粗体</b> 与 <i>斜体</i> 与 <span class="under">下划线</span> 与 <span class="mono">等宽</span>。</p>
  <p>ASCII line with bold <b>Latin</b> text.</p>
  <p>插图：<img src="../images/art.jpg" alt=""/></p>
</body>
</html>`;

function buildHeldEpub(overrides: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(CONTAINER),
    'OPS/content.opf': strToU8(OPF),
    'OPS/text/chapter1.xhtml': strToU8(CHAPTER_XHTML),
    'OPS/styles/main.css': strToU8(MAIN_CSS),
    'OPS/styles/extra.css': strToU8(EXTRA_CSS),
    'OPS/images/art.jpg': JPEG_800x600,
    ...overrides,
  });
}

/** Text of every span that carries `flag`, decoded back through `decodeBookSpans`. */
function styledText(content: string, formatting: string | null, flag: number): string[] {
  return decodeBookSpans(formatting)
    .filter((span) => (span.style & flag) !== 0)
    .map((span) => content.slice(span.start, span.end));
}

describe('EPUB rich text: linked in-ZIP stylesheet + package writing mode', () => {
  it('applies the linked stylesheet and the @import it pulls in', () => {
    const parsed = parseEpubFromZip(buildHeldEpub());
    expect(parsed.chapters).toHaveLength(1);
    const chapter = parsed.chapters[0]!;

    // Both the importing sheet (`.under`) and the imported one (`.mono`) took effect.
    expect(styledText(chapter.content, chapter.formatting, BookTextStyle.Underline)).toEqual(['下划线']);
    expect(styledText(chapter.content, chapter.formatting, BookTextStyle.Code)).toEqual(['等宽']);
    // `<b>` / `<h1>` come from `tagFlags`, i.e. they must not be lost on the way through
    // `readBookHtml` now that the text is no longer `extractCleanTextFromHtml`.
    // Document order: the `<h1>` precedes the first `<p>`.
    expect(styledText(chapter.content, chapter.formatting, BookTextStyle.Bold)).toEqual([
      '第一章 竖排',
      '粗体',
      'Latin',
    ]);
    expect(styledText(chapter.content, chapter.formatting, BookTextStyle.Heading)).toEqual(['第一章 竖排']);
    expect(styledText(chapter.content, chapter.formatting, BookTextStyle.Italic)).toEqual(['斜体']);
  });

  it('resolves vertical-rl declared by an in-ZIP stylesheet on the body', () => {
    const parsed = parseEpubFromZip(buildHeldEpub());
    // Package meta says horizontal-tb; `body.vertical` (from main.css) wins because
    // `readBookHtml` tries `mode(body)` before `defaultWritingMode`.
    expect(parsed.chapters[0]?.writingMode).toBe('vertical-rl');
  });

  it('falls back to the package primary-writing-mode when no document declares one', () => {
    const withoutBodyClass = CHAPTER_XHTML.replace('<body class="vertical">', '<body>');
    const parsed = parseEpubFromZip(
      buildHeldEpub({ 'OPS/text/chapter1.xhtml': strToU8(withoutBodyClass) }),
    );
    expect(parsed.chapters[0]?.writingMode).toBe('horizontal-tb');
    // The stylesheet still styles; only the direction source changed.
    expect(styledText(parsed.chapters[0]!.content, parsed.chapters[0]!.formatting, BookTextStyle.Underline)).toEqual([
      '下划线',
    ]);
  });

  it('keeps the image token in the rich text and preserves ASCII + Chinese output', () => {
    const parsed = parseEpubFromZip(buildHeldEpub(), {
      writeImage: (name) => `imports/rich/images/${name}`,
    });
    const chapter = parsed.chapters[0]!;
    // Token shape is `[IMG:<path>|<w>|<h>]`; whitespace collapsing must not eat it.
    expect(chapter.content).toMatch(/\[IMG:[^|\]]+\|800\|600\]/);
    expect(chapter.content).toContain('正文 粗体 与 斜体 与 下划线 与 等宽。');
    expect(chapter.content).toContain('ASCII line with bold Latin text.');
    expect(chapter.content).toContain('插图：');
    // No raw markup survives.
    expect(chapter.content).not.toContain('<b>');
    expect(chapter.content).not.toContain('writing-mode');
  });

  it('does not load a stylesheet referenced outside the archive', () => {
    const outside = CHAPTER_XHTML.replace(
      '<link rel="stylesheet" href="../styles/main.css"/>',
      '<link rel="stylesheet" href="../../../../etc/passwd"/>',
    );
    const parsed = parseEpubFromZip(
      buildHeldEpub({ 'OPS/text/chapter1.xhtml': strToU8(outside) }),
    );
    // Underline/mono only existed in the sheet, so their absence proves nothing loaded.
    expect(styledText(parsed.chapters[0]!.content, parsed.chapters[0]!.formatting, BookTextStyle.Underline)).toEqual(
      [],
    );
    // Direction falls back to the package meta because `body.vertical` never applied.
    expect(parsed.chapters[0]?.writingMode).toBe('horizontal-tb');
  });

  it('numbers pre-split parts and chapters in spine order without re-splitting', () => {
    // A `<b>` inside each half proves the span offsets are rebased per part, not left
    // pointing at the original document coordinates (the failure mode of re-splitting
    // rendered text in the import layer).
    const long = `${'甲'.repeat(19_990)}<b>前半粗体</b>${'乙'.repeat(20_000)}<b>后半粗体</b>${'丙'.repeat(5_000)}`;
    const xhtml = `<html><head><title>长章</title></head><body><p>${long}</p></body></html>`;
    const parsed = parseEpubFromZip(buildHeldEpub({ 'OPS/text/chapter1.xhtml': strToU8(xhtml) }));
    // 45k chars over the 30k limit → exactly two rows, titled like
    // `FormattedBookText.chapters` ("… (续2)"), never the localBookImport "(续)".
    expect(parsed.chapters.map((chapter) => chapter.title)).toEqual(['长章', '长章 (续2)']);
    expect(parsed.chapters.map((chapter) => chapter.content.length)).toEqual([30_000, 14_998]);

    const [first, second] = parsed.chapters;
    expect(styledText(first!.content, first!.formatting, BookTextStyle.Bold)).toEqual(['前半粗体']);
    expect(styledText(second!.content, second!.formatting, BookTextStyle.Bold)).toEqual(['后半粗体']);
    // Every decoded span must be inside its own part — an unrebased span would exceed it.
    for (const chapter of parsed.chapters) {
      for (const span of decodeBookSpans(chapter.formatting)) {
        expect(span.end).toBeLessThanOrEqual(chapter.content.length);
        expect(span.start).toBeGreaterThanOrEqual(0);
        expect(span.end).toBeGreaterThan(span.start);
      }
    }
    // Direction carries into every part, not just the first. This synthetic document has
    // no `body.vertical`, so the package `rendition:writing-mode` value applies to both.
    expect(parsed.chapters.map((chapter) => chapter.writingMode)).toEqual([
      'horizontal-tb',
      'horizontal-tb',
    ]);
  });
});

describe('EPUB rich text through the real local book import path', () => {
  it('persists formatting + writingMode rows and keeps the existing cover/image handling', async () => {
    const db = new InMemorySqliteDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const fs = new MemoryFileSystem();

    const inserted: ChapterRow[][] = [];
    const realInsert = repo.insertBookWithChapters.bind(repo);
    const spy = vi.spyOn(repo, 'insertBookWithChapters').mockImplementation(async (book, chapters) => {
      inserted.push(chapters);
      return realInsert(book, chapters);
    });

    const book = await importLocalBook({ name: '竖排样式书.epub', mime: '', bytes: buildHeldEpub() }, repo, fs);
    spy.mockRestore();

    expect(book.title).toBe('竖排样式书');
    expect(book.author).toBe('样式作者');
    expect(book.totalChapters).toBe(1);

    const rows = inserted[0] ?? [];
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.chapterOrder).toBe(0);
    expect(row.startCharIndex).toBe(0);
    expect(row.endCharIndex).toBe(row.content.length);
    // The two columns the reader decodes — this is the whole point of the change.
    expect(row.writingMode).toBe('vertical-rl');
    const spans = decodeBookSpans(row.formatting);
    expect(spans.length).toBeGreaterThan(0);
    expect(styledText(row.content, row.formatting ?? null, BookTextStyle.Bold)).toContain('粗体');

    // Existing behaviour that must not regress: the illustration is still written out
    // and referenced by an on-disk token, and the declared cover is still persisted.
    const tokenPath = /\[IMG:([^|\]]+)\|800\|600\]/.exec(row.content)?.[1];
    expect(tokenPath).toBeTruthy();
    expect(await fs.readFile(tokenPath!)).toEqual(JPEG_800x600);
    expect(await fs.readFile(book.coverUri!)).toEqual(JPEG_800x600);
    expect(await fs.exists(book.filePath!)).toBe(true);

    // And the book is readable back through the public chapter API — the same columns
    // `ReaderPage` reads for span colouring and for auto vertical layout.
    const chapters = await repo.listChapters(book.id!);
    expect(chapters).toHaveLength(1);
    expect(chapters[0]?.content).toContain('正文 粗体 与 斜体 与 下划线 与 等宽。');
    expect(chapters[0]?.writingMode).toBe('vertical-rl');
    expect(decodeBookSpans(chapters[0]?.formatting).length).toBeGreaterThan(0);
  });

  it('recovers an older EPUB without changing chapter text or its saved position', async () => {
    const db = new InMemorySqliteDatabase();
    await openAppDatabase({ db });
    const repo = new BookRepository(db);
    const fs = new MemoryFileSystem();
    const secure = new MemorySecureStore();
    const markup = '<html><body><p>正文 <b>粗体</b>。</p></body></html>';
    const bytes = buildHeldEpub({ 'OPS/text/chapter1.xhtml': strToU8(markup) });
    const book = await importLocalBook({ name: '旧书.epub', mime: '', bytes }, repo, fs);
    const content = extractCleanTextFromHtmlLocal(markup);
    await db.execute('UPDATE chapters SET content = ?, formatting = NULL, writingMode = NULL WHERE bookId = ?', [content, book.id!]);
    await repo.updateBookProgress(book.id!, 0, 2, false);

    await restoreImportedEpubLayout(book.id!, book.filePath!, repo, { fs, secure });

    const [chapter] = await repo.listChapters(book.id!);
    expect(chapter?.content).toBe(content);
    expect(chapter?.writingMode).toBe('horizontal-tb');
    expect(styledText(content, chapter?.formatting ?? null, BookTextStyle.Bold)).toContain('粗体');
    expect((await repo.getBookByFilePath(book.filePath!))?.scrollOffset).toBe(2);
  });
});

it.each([
  ['sample.md', '# 排版样书\n\n保留**粗体**。', null],
  ['sample.html', '<title>排版样书</title><body style="writing-mode: vertical-rl"><p>保留<strong>粗体</strong>。</p></body>', 'vertical-rl'],
] as const)('imports %s through the same shelf pipeline', async (name, input, mode) => {
  const db = new InMemorySqliteDatabase();
  await openAppDatabase({ db });
  const repo = new BookRepository(db);
  const fs = new MemoryFileSystem();

  const book = await importLocalBook({ name, mime: '', bytes: new TextEncoder().encode(input) }, repo, fs);
  const [chapter] = await repo.listChapters(book.id!);
  expect(book.title).toBe('排版样书');
  expect(chapter?.writingMode).toBe(mode);
  expect(styledText(chapter!.content, chapter?.formatting ?? null, BookTextStyle.Bold)).toContain('粗体');
});
