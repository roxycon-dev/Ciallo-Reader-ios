/**
 * `.zip` routing at the local import boundary — Android `BookRepository.kt:407-428` parity.
 *
 * Android asks `recognizeBookMarkup` (which lists the ZIP central directory and looks
 * for `META-INF/container.xml`) *before* `ComicParser.isComicFile`, so a verified EPUB
 * that a user renamed to `.zip` still lands as a novel. The iOS port used to branch on
 * the extension first and handed every `.zip` to `importComic`, which turned the parity
 * fixture into a one-book "comic" whose pages were XHTML files.
 *
 * Inputs are the shared, deterministic `parity/fixtures/volume-flight-parity.epub`
 * (original synthetic book, no third-party material) plus an in-memory ZIP comic built
 * here. Everything runs on the real `importLocalBook` path with in-memory SQLite + FS —
 * no user data, no network, no emulator.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { encode } from 'fast-png';
import { describe, expect, it } from 'vitest';

import { importLocalBook } from '@platform/localBookImport';
import { InMemorySqliteDatabase, MemoryFileSystem } from '@platform/web-mock';
import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository } from '@core/library/bookRepository';
import { decodeBookSpans } from '@core/data/formattedBookText';

const PARITY_EPUB = new Uint8Array(
  readFileSync(resolve('parity/fixtures/volume-flight-parity.epub')),
);

async function fixture() {
  const db = new InMemorySqliteDatabase();
  await openAppDatabase({ db });
  return { db, repo: new BookRepository(db), fs: new MemoryFileSystem() };
}

function png(fill: number): Uint8Array {
  return encode({ width: 1, height: 1, data: new Uint8Array(4).fill(fill), channels: 4, depth: 8 });
}

describe('local .zip import honours the real container instead of the extension', () => {
  it('imports the shared parity EPUB renamed to .zip as a novel with its formatting intact', async () => {
    const { repo, fs } = await fixture();
    const book = await importLocalBook(
      { name: 'volume-flight-parity.zip', mime: 'application/zip', bytes: PARITY_EPUB },
      repo,
      fs,
    );

    // Routed through `parseEpubFromZip`, not `importComic`.
    expect(book.contentType).toBe('NOVEL');
    expect(book.sourceId).toBeNull();
    expect(book.title).toBe('整卷飞行验收');
    expect(book.author).toBe('Ciallo 对拍工坊');
    expect(book.totalChapters).toBe(2);

    const chapters = await repo.listChapters(book.id!);
    expect(chapters.map((chapter) => chapter.chapterOrder)).toEqual([0, 1]);
    expect(chapters.map((chapter) => chapter.title)).toEqual([
      '第一章 静止的星图',
      '第二章 归位的书脊',
    ]);
    // Chapter text survives verbatim, and the `<h2>` heading keeps its span so the
    // reader still styles it rather than showing a plain-text dump.
    expect(chapters[0]?.content).toContain('书架把这本书端起来的那一刻，封面先离开，整卷随后跟上。');
    expect(chapters[1]?.content).toContain('归位时用的是同一份封面快照，而不是书架上那条随时会失效的地址。');
    const spans = decodeBookSpans(chapters[0]?.formatting ?? null);
    expect(spans.length).toBeGreaterThan(0);
    expect(spans[0]).toMatchObject({ start: 0, end: '第一章 静止的星图'.length });

    // The declared cover was written out and referenced, and the source file kept.
    expect(book.coverUri).toBeTruthy();
    expect((await fs.readFile(book.coverUri!)).length).toBeGreaterThan(0);
    expect(await fs.exists(book.filePath!)).toBe(true);
  });

  it('keeps ordinary ZIP comics on the comic path and cleans up an unreadable archive', async () => {    const { repo, fs } = await fixture();
    const comicBytes = zipSync({ '001.png': png(200), '002.png': png(120) });
    const comic = await importLocalBook(
      { name: '普通漫画.zip', mime: 'application/zip', bytes: comicBytes },
      repo,
      fs,
    );
    expect(comic.contentType).toBe('COMIC');
    expect(comic.totalChapters).toBe(2);

    // A blob that is neither EPUB/DOCX nor a readable archive must not create a book,
    // and its staged file must be rolled back (same guarantee as a broken `.epub`).
    const staged = await fs.list('imports');
    await expect(
      importLocalBook(
        { name: '坏包.zip', mime: 'application/zip', bytes: strToU8('not a zip at all') },
        repo,
        fs,
      ),
    ).rejects.toThrow();
    expect(await repo.getBooksCount()).toBe(1);
    expect(await fs.list('imports')).toEqual(staged);
  });

  it('routes an HTML page named .txt to the markup importer instead of plain text', async () => {
    const { repo, fs } = await fixture();
    const html = '<!doctype html><html><head><title>伪装成文本的书</title></head>' +
      '<body><h1>第一章 嗅探</h1><p>正文被当成 HTML 解析。</p></body></html>';
    const book = await importLocalBook(
      { name: '伪装书.txt', mime: 'text/plain', bytes: strToU8(html) },
      repo,
      fs,
    );
    expect(book.contentType).toBe('NOVEL');
    expect(book.title).toBe('伪装成文本的书');
    const chapters = await repo.listChapters(book.id!);
    expect(chapters[0]?.content).toContain('正文被当成 HTML 解析。');
    // The `<title>`/`<h1>` markup itself must not leak into the reading text.
    expect(chapters[0]?.content).not.toContain('<!doctype');
    expect(chapters[0]?.content).not.toContain('<h1>');
  });
});
