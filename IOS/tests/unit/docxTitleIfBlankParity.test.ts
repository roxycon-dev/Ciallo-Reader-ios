/**
 * DOCX titles use `ifBlank`, not `trim()` — `DocxParser.kt:45-47` (book title) and `:73`
 * (chapter title):
 *
 *     val title = paragraphs.firstOrNull { it.isHeading }?.text?.text
 *         ?.ifBlank { null }
 *         ?: fileName.substringBeforeLast('.').ifBlank { fileName }
 *     …
 *     currentTitle = paragraph.text.text.ifBlank { "第 " + (order + 1) + " 章" }
 *
 * `String.ifBlank` tests `Char.isWhitespace` (`isWhitespace || isSpaceChar`, so NBSP and
 * the ideographic space count) and returns the receiver **unchanged** otherwise. It is not
 * a trim, so a heading indented with an ideographic space keeps that space in the stored
 * title; the port's `.trim()` silently dropped it, making iOS and Android show different
 * book titles for the same file. Pinned here against DocxParser.kt via `androidReference()`.
 */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { importDocx } from '@core/parser/docxParser';
import type { FileSystemApi } from '@platform/interfaces';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/DocxParser.kt'),
  'utf8',
);

function memoryFs(): FileSystemApi {
  const files = new Map<string, Uint8Array>();
  return {
    async readFile(path: string) {
      const bytes = files.get(path);
      if (bytes === undefined) throw new Error(`ENOENT ${path}`);
      return bytes;
    },
    async writeFile(path: string, bytes: Uint8Array) {
      files.set(path, bytes);
    },
    async exists(path: string) {
      return files.has(path);
    },
    async delete(path: string) {
      files.delete(path);
    },
    async list() {
      return [...files.keys()];
    },
  } as unknown as FileSystemApi;
}

interface ImportedChapters {
  title: string;
  chapters: Array<{ title: string; content: string }>;
}

async function importDocxParagraphs(body: string, fileName = 'a.docx'): Promise<ImportedChapters> {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}</w:body>
</w:document>`;
  let bookTitle = '';
  const chapters: Array<{ title: string; content: string }> = [];
  await importDocx(
    zipSync({ 'word/document.xml': strToU8(xml), '[Content_Types].xml': strToU8('<Types/>') }),
    fileName,
    `imports/x/${fileName}`,
    {
      fs: memoryFs(),
      filesDir: 'imports/x',
      bookDao: {
        async insertBook(book: { title: string }) {
          bookTitle = book.title;
          return 1;
        },
        async insertChapters(rows: Array<{ title: string; content: string }>) {
          for (const row of rows) chapters.push({ title: row.title, content: row.content });
        },
        async updateBook(book: { title: string }) {
          bookTitle = book.title;
        },
        async deleteBook() {},
      } as never,
    },
  );
  return { title: bookTitle, chapters };
}

function heading(text: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

describe('DocxParser — titles use ifBlank, not trim (Kotlin L45-47, L73)', () => {
  it('the Kotlin anchors are the two `ifBlank` chains', () => {
    expect(KT).toContain('val title = paragraphs.firstOrNull { it.isHeading }?.text?.text');
    expect(KT).toContain('?: fileName.substringBeforeLast(\'.\').ifBlank { fileName }');
    expect(KT).toContain('currentTitle = paragraph.text.text.ifBlank { "第 " + (order + 1) + " 章" }');
  });

  it('an indented heading keeps its leading ideographic space in both titles', async () => {
    const { title, chapters } = await importDocxParagraphs(`${heading('\u3000第一章')}<w:p><w:r><w:t>正文</w:t></w:r></w:p>`);
    expect(title).toBe('\u3000第一章');
    expect(chapters[0]?.title).toBe('\u3000第一章');
  });

  it('a whitespace-only heading falls back — 第 N 章 for the chapter, file stem for the book', async () => {
    const { title, chapters } = await importDocxParagraphs(
      `${heading('\u3000 ')}<w:p><w:r><w:t>正文</w:t></w:r></w:p>`,
      '书的正文.docx',
    );
    // Kotlin: heading text is blank → `ifBlank { null }` → `fileName.substringBeforeLast('.')`.
    expect(title).toBe('书的正文');
    // The heading flushes the (empty) first chapter and then takes the `第 1 章` fallback,
    // because `order` is still 0 after the empty flush.
    expect(chapters[0]?.title).toBe('第 1 章');
  });

  it('the file-name fallback is also ifBlank (a whitespace stem is kept, not trimmed away)', async () => {
    const { title } = await importDocxParagraphs('<w:p><w:r><w:t>没有标题</w:t></w:r></w:p>', ' a .docx');
    expect(title).toBe(' a ');
  });
});
