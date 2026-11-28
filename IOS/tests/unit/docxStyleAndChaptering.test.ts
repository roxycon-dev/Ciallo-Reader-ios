/**
 * `docxParser.ts` — the styles part has to be *consumed*, and this file is where that is
 * observable end to end.
 *
 * Android `DocxParser.kt:40` passes `docx.stylesXml` into `docxParagraphs(…)`, and
 * `DocxBookLayout.kt:18-19/30-34` builds a `styleIndex` out of it so a paragraph styled
 * `WordTitle`/`CustomBold` inherits that style's `<w:rPr>` run flags. On iOS the same
 * call used to be dead weight: `docxBookLayout.ts` parses with the HTML-tolerant
 * `parseHtmlDocument`, where `style` is a raw-text element, so `<w:style>`'s children were
 * one opaque text node and `styleFlags` always returned 0 — every style-inherited bold /
 * italic / underline was silently dropped.
 *
 * `applyDocxStyleRunProperties` closes that gap by resolving the `basedOn` chain before the
 * prefix strip and inlining the run properties, in Kotlin's order (base first, derived
 * next, the run's own last — `wordRunFlags` composes children left to right).
 *
 * The Kotlin side is read through `androidReference()`; every assertion below is paired
 * with the line it mirrors.
 */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { BookTextStyle } from '@core/data/formattedBookText';
import { docxParagraphs } from '@core/data/docxBookLayout';
import {
  applyDocxStyleRunProperties,
  extractText,
  importDocx,
  isDocxFile,
  parseParagraphs,
  stripOoxmlTagPrefixes,
  type DocxBookDao,
} from '@core/parser/docxParser';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import type { FileSystemApi } from '@platform/interfaces';

import { androidReference } from '../helpers/androidReference';

function kt(relative: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${relative}`), 'utf8');
}

const DOCX_PARSER_KT = kt('data/DocxParser.kt');
const DOCX_LAYOUT_KT = kt('data/DocxBookLayout.kt');

const W = (xml: string): string => xml;

/** A `word/document.xml` whose single paragraph references `pStyle="CustomBold"`. */
function documentWithStyle(styleId: string): string {
  return W(
    '<w:document><w:body>' +
      `<w:p><w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>` +
      '<w:r><w:t>粗</w:t></w:r></w:p>' +
      '</w:body></w:document>',
  );
}

function stylesWith(basedOn: string | null, runProperties: string): string {
  const based = basedOn === null ? '' : `<w:basedOn w:val="${basedOn}"/>`;
  return W(
    `<w:styles><w:style w:type="paragraph" w:styleId="Custom">` +
      `<w:name w:val="custom"/>${based}<w:rPr>${runProperties}</w:rPr></w:style></w:styles>`,
  );
}

/** Run the full `docxParagraphs` pipeline the importer uses. */
function styleSpans(documentXml: string, stylesXml: string): number[] {
  const paragraphs = docxParagraphs(
    stripOoxmlTagPrefixes(applyDocxStyleRunProperties(documentXml, stylesXml)),
    stripOoxmlTagPrefixes(stylesXml),
    '',
    new Map(),
  );
  return (paragraphs[0]?.text.spans ?? []).map((span) => span.style);
}

describe('docxParser.ts — the DocxContent contract is complete and every field is consumed', () => {
  it('stylesXml / numberingXml default to "" and are only replaced when the part exists (Kotlin L120-121)', () => {
    expect(DOCX_PARSER_KT).toContain('var stylesXml = ""');
    expect(DOCX_PARSER_KT).toContain('var numberingXml = ""');
    expect(DOCX_PARSER_KT).toContain('entry.name in setOf("word/document.xml", "word/styles.xml", "word/numbering.xml")');
  });

  it('a document with no styles/numbering part still imports (empty parts are legal)', async () => {
    const book = await importDocxThroughZip({
      'word/document.xml': strToU8(
        '<w:document><w:body><w:p><w:r><w:t>没有样式</w:t></w:r></w:p></w:body></w:document>',
      ),
    });
    expect(book.totalChapters).toBe(1);
    expect(book.chapters[0]?.content).toContain('没有样式');
  });
});

describe('docxParser.ts — styles part reaches run flags (Kotlin DocxBookLayout L18-19 / L30-34)', () => {
  it('Kotlin builds the style index from stylesXml and recurses through basedOn', () => {
    expect(DOCX_LAYOUT_KT).toContain(
      'val styleIndex = wordDocument(stylesXml).getAllElements().filter { it.wordTag() == "style" }',
    );
    expect(DOCX_LAYOUT_KT).toContain(
      'style.childNamed("rpr"), styleFlags(style.childNamed("basedon")?.wordValue(), depth + 1)',
    );
    expect(DOCX_LAYOUT_KT).toContain('if (depth >= 8 || id.isNullOrEmpty()) return 0');
  });

  it('a paragraph style with w:rPr/w:b makes its runs bold — the regression that made stylesXml dead', () => {
    const styles = W(
      '<w:styles><w:style w:type="paragraph" w:styleId="CustomBold">' +
        '<w:name w:val="custom"/><w:rPr><w:b/></w:rPr></w:style></w:styles>',
    );
    const spans = styleSpans(documentWithStyle('CustomBold'), styles);
    expect(spans.length).toBeGreaterThan(0);
    expect(spans[0]! & BookTextStyle.Bold).toBe(BookTextStyle.Bold);
  });

  it('basedOn chains apply base first, then the derived style (Kotlin styleFlags order)', () => {
    const styles = W(
      '<w:styles>' +
        '<w:style w:type="paragraph" w:styleId="Base"><w:rPr><w:b/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Derived"><w:basedOn w:val="Base"/><w:rPr><w:i/></w:rPr></w:style>' +
        '</w:styles>',
    );
    const spans = styleSpans(documentWithStyle('Derived'), styles);
    expect(spans[0]! & BookTextStyle.Bold).toBe(BookTextStyle.Bold);
    expect(spans[0]! & BookTextStyle.Italic).toBe(BookTextStyle.Italic);
  });

  it('a derived style that *clears* a base bit wins, because the run flags compose left to right', () => {
    const styles = W(
      '<w:styles>' +
        '<w:style w:type="paragraph" w:styleId="Base"><w:rPr><w:b/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Derived"><w:basedOn w:val="Base"/><w:rPr><w:b w:val="0"/></w:rPr></w:style>' +
        '</w:styles>',
    );
    const spans = styleSpans(documentWithStyle('Derived'), styles);
    // Clearing every bit leaves `StyledTextBuilder.append(…, 0)` with nothing to record, so
    // an empty span list *is* the "no bold" outcome Kotlin's `flags and flag.inv()` produces.
    expect((spans[0] ?? 0) & BookTextStyle.Bold).toBe(0);
    // Sanity: the same document with the base style alone IS bold, so the test is not
    // passing merely because styles never apply.
    const baseOnly = styleSpans(documentWithStyle('Base'), styles);
    expect(baseOnly[0]! & BookTextStyle.Bold).toBe(BookTextStyle.Bold);
  });

  it('the run\u2019s own rPr still wins over its paragraph style', () => {
    const styles = stylesWith(null, '<w:b/><w:u/>');
    const xml = W(
      '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Custom"/></w:pPr>' +
        '<w:r><w:rPr><w:b w:val="false"/></w:rPr><w:t>甲</w:t></w:r></w:p></w:body></w:document>',
    );
    const spans = styleSpans(xml, styles);
    expect(spans[0]! & BookTextStyle.Bold).toBe(0);
    expect(spans[0]! & BookTextStyle.Underline).toBe(BookTextStyle.Underline);
  });

  it('a run-level rStyle is resolved too (Kotlin L55 `styleFlags(props?.childNamed("rstyle")?.wordValue())`)', () => {
    expect(DOCX_LAYOUT_KT).toContain('styleFlags(props?.childNamed("rstyle")?.wordValue())');
    const styles = W(
      '<w:styles><w:style w:type="character" w:styleId="Em"><w:rPr><w:i/></w:rPr></w:style></w:styles>',
    );
    const xml = W(
      '<w:document><w:body><w:p><w:r><w:rPr><w:rStyle w:val="Em"/></w:rPr><w:t>斜</w:t></w:r></w:p></w:body></w:document>',
    );
    const spans = styleSpans(xml, styles);
    expect(spans[0]! & BookTextStyle.Italic).toBe(BookTextStyle.Italic);
  });

  it('an 8-deep basedOn chain is not followed past the limit and cycles terminate', () => {
    // Kotlin `if (depth >= 8 || id.isNullOrEmpty()) return 0` — a self-referential style
    // must not hang, and the properties reached within 8 hops still apply.
    const styles = W(
      '<w:styles>' +
        '<w:style w:type="paragraph" w:styleId="Loop"><w:basedOn w:val="Loop"/><w:rPr><w:b/></w:rPr></w:style>' +
        '</w:styles>',
    );
    const spans = styleSpans(documentWithStyle('Loop'), styles);
    expect(spans[0]! & BookTextStyle.Bold).toBe(BookTextStyle.Bold);
  });

  it('inlining leaves documents alone when there is no styles part', () => {
    const xml = documentWithStyle('Whatever');
    expect(applyDocxStyleRunProperties(xml, '')).toBe(xml);
  });
});

describe('docxParser.ts — symbol inventory', () => {
  it('isDocxFile only accepts the .docx suffix (Kotlin L25-26)', () => {
    expect(DOCX_PARSER_KT).toContain('return fileName.lowercase().endsWith(".docx")');
    expect(isDocxFile('BOOK.DOCX')).toBe(true);
    expect(isDocxFile('book.docx.bak')).toBe(false);
    expect(isDocxFile('book.epub')).toBe(false);
  });

  it('extractText reads only <w:t> and restores entities (Kotlin header: 提取 <w:t> 文本入库)', () => {
    expect(DOCX_PARSER_KT).toContain('提取 <w:t> 文本入库');
    expect(extractText('<w:p><w:r><w:t>甲</w:t></w:r><w:r><w:t>乙</w:t></w:r></w:p>')).toBe('甲乙');
    expect(extractText('<w:t>a&amp;b&lt;c&gt;d&quot;e&apos;f</w:t>')).toBe('a&b<c>d"e\'f');
    expect(extractText('<w:t>&#20013;&#25991;</w:t>')).toBe('中文');
  });

  it('parseParagraphs keeps heading paragraphs and drops blank ones', () => {
    const xml = [
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>正文</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>   </w:t></w:r></w:p>',
    ].join('');
    const paragraphs = parseParagraphs(xml);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toMatchObject({ text: '第一章', isHeading: true });
    expect(paragraphs[1]).toMatchObject({ text: '正文', isHeading: false });
  });

  it('stripOoxmlTagPrefixes drops tag prefixes but keeps attribute prefixes', () => {
    // The helper exists because `docxBookLayout`'s HTML parser stops a tag name at ':'.
    expect(stripOoxmlTagPrefixes('<w:document><w:body><w:p w:rsidR="1"/></w:body></w:document>')).toBe(
      '<body><p w:rsidR="1"/></body>',
    );
  });
});

describe('docxParser.ts — chaptering delegates to FormattedBookText.chapters (Kotlin L59-87)', () => {
  it('a heading flushes; the first chapter title is the heading text, not 第 1 章', async () => {
    const book = await importDocxThroughZip({
      'word/document.xml': strToU8(
        '<w:document><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>正文一</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第二章</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>正文二</w:t></w:r></w:p>' +
          '</w:body></w:document>',
      ),
    });
    expect(book.totalChapters).toBe(2);
    expect(book.chapters.map((c) => c.title)).toEqual(['第一章', '第二章']);
    expect(book.chapters[0]?.content).toContain('正文一');
    expect(book.chapters[1]?.content).toContain('正文二');
  });

  it('a heading-only document falls through to the single-chapter fallback titled after the book', async () => {
    // Kotlin L70-87: every paragraph is a heading, so each `flushChapter()` runs against an
    // empty builder and `order` stays 0 — the draft is empty and the fallback re-emits the
    // same paragraphs as ONE chapter titled `title` (the heading text), split only at
    // MAX_CHAPTER_LENGTH. `第 N 部分`-style chunking would be a different behaviour.
    const book = await importDocxThroughZip(
      {
        'word/document.xml': strToU8(
          '<w:document><w:body>' +
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>只有标题</w:t></w:r></w:p>' +
            '</w:body></w:document>',
        ),
      },
      '只有标题.docx',
    );
    expect(book.chapters).toHaveLength(1);
    expect(book.chapters[0]?.title).toBe('只有标题');
    expect(book.chapters[0]?.content).toBe('只有标题');
  });

  it('w:outlineLvl 0-8 also marks a heading (no pStyle needed)', async () => {
    const book = await importDocxThroughZip({
      'word/document.xml': strToU8(
        '<w:document><w:body>' +
          '<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>大纲标题</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>正文</w:t></w:r></w:p>' +
          '</w:body></w:document>',
      ),
    });
    expect(book.chapters[0]?.title).toBe('大纲标题');
    expect(book.chapters[0]?.content).toContain('正文');
  });
});

describe('docxParser.ts — image extraction paths', () => {
  it('a resolved rId becomes an [IMG:path|w|h] token, an unresolved one does not (Kotlin L60-71)', async () => {
    const png = tinyPng();
    // 1×1 PNG so `probeImageSize` reports real bounds.
    const book = await importDocxThroughZip({
      'word/document.xml': strToU8(
        '<w:document><w:body>' +
          '<w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r></w:p>' +
          '<w:p><w:r><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:r></w:p>' +
          '</w:body></w:document>',
      ),
      'word/_rels/document.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId5" Target="media/pic.png"/></Relationships>',
      ),
      'word/media/pic.png': png,
    });
    const all = book.chapters.map((c) => c.content).join('\n');
    expect(all).toContain('[IMG:');
    expect(all).toContain('|1|1]');
    // rId9 has no relationship: the drawing produces no token.
    expect(all.match(/\[IMG:/g)?.length).toBe(1);
  });

  it('TargetMode="External" rels are skipped even when the target contains media/ (Kotlin L151-152)', async () => {
    const book = await importDocxThroughZip({
      'word/document.xml': strToU8(
        '<w:document><w:body>' +
          '<w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r><w:r><w:t>纯文本</w:t></w:r></w:p>' +
          '</w:body></w:document>',
      ),
      'word/_rels/document.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId5" Target="media/pic.png" TargetMode="External"/></Relationships>',
      ),
      'word/media/pic.png': tinyPng(),
    });
    const all = book.chapters.map((c) => c.content).join('\n');
    expect(all).not.toContain('[IMG:');
    expect(all).toContain('纯文本');
  });

  it('a .docx with no word/document.xml is rejected with the ported message (Kotlin L39)', async () => {
    expect(DOCX_PARSER_KT).toContain('无法读取 DOCX 文件（缺少 word/document.xml）');
    await expect(
      importDocxThroughZip({ 'word/styles.xml': strToU8('<w:styles/>') }),
    ).rejects.toThrow('无法读取 DOCX 文件（缺少 word/document.xml）');
  });
});

/* ── helpers ─────────────────────────────────────────────────────────────── */

/** 1×1 transparent PNG — only the header is needed by `probeImageSize`. */
function tinyPng(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);
}

/** In-memory persistence so `importDocx` runs its real chapter/image pipeline. */
function memoryDeps(): { deps: Parameters<typeof importDocx>[3]; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const rows: BookRow[] = [];
  const chapters: Array<Omit<ChapterRow, 'id'>> = [];
  const fs: FileSystemApi = {
    async readFile(path) {
      const bytes = files.get(path);
      if (bytes === undefined) throw new Error(`missing ${path}`);
      return bytes;
    },
    async exists(path) {
      return files.has(path);
    },
    async delete(path) {
      files.delete(path);
    },
    async list(prefix) {
      return [...files.keys()]
        .filter((key) => key.startsWith(`${prefix}/`))
        .map((key) => key.slice(prefix.length + 1));
    },
    async writeFile(path, bytes) {
      files.set(path, bytes);
    },
  };
  const bookDao: DocxBookDao = {
    async insertBook(book) {
      rows.push({ ...book, id: rows.length + 1 } as BookRow);
      return rows.length;
    },
    async insertChapters(list) {
      chapters.push(...list);
    },
    async updateBook(book) {
      const at = rows.findIndex((row) => row.id === book.id);
      if (at >= 0) rows[at] = book;
    },
    async deleteBook() {},
  };
  return { deps: { fs, filesDir: 'files', bookDao }, files };
}

async function importDocxThroughZip(
  entries: Record<string, Uint8Array>,
  fileName = 'sample.docx',
): Promise<BookRow & { chapters: Array<Omit<ChapterRow, 'id'>> }> {
  const { deps } = memoryDeps();
  const captured: Array<Omit<ChapterRow, 'id'>> = [];
  const wrapped: Parameters<typeof importDocx>[3] = {
    ...deps,
    bookDao: {
      ...deps.bookDao,
      async insertChapters(list) {
        captured.push(...list);
        await deps.bookDao.insertChapters(list);
      },
    },
  };
  const book = await importDocx(zipSync(entries), fileName, `imports/${fileName}`, wrapped);
  return Object.assign(book, { chapters: captured });
}
