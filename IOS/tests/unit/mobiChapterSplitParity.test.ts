/**
 * MOBI chapter splitting — `MobiParser.kt:838-893 splitHtmlIntoChapters`.
 *
 * Three rules that look like accidents but are the Android behaviour, so the port keeps
 * them (`src/core/parser/mobiParser.ts:1000-1081`):
 *
 *   1. L844-869 — a coarse split on `pagebreak`/`hr`, then within each section every
 *      `<h1>`..`<h6>` becomes its OWN segment: the heading tag alone is pushed with the
 *      cleaned title as `hint`, and the body after it becomes a separate hint-less
 *      segment. One `<h1>+<p>` pair therefore yields **two** chapters.
 *   2. L876 — a hint-less segment is titled `第 ${chapters.size + 1} 章`, i.e. numbered by
 *      the chapters already emitted, not by segment index.
 *   3. L884-890 — only when the whole book collapsed to ONE chapter of more than 5000
 *      chars (and exactly one raw segment) does the fixed-length fallback kick in, and it
 *      re-titles every part `第 N 部分` (replaying the spans through `chapters(…, 5000)`).
 *
 * Kotlin is read through `androidReference()`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { splitHtmlIntoChapters } from '@core/parser/mobiParser';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/MobiParser.kt'),
  'utf8',
);

describe('MobiParser.splitHtmlIntoChapters — Kotlin anchors (L838-893)', () => {
  it('the split regexes and the numbering rules are the Kotlin ones', () => {
    expect(KT).toContain('"""(?i)<(?:mbp:pagebreak|pagebreak|hr)[^>]*>"""');
    expect(KT).toContain('"""(?is)<(h[1-6])([^>]*)>(.*?)</\\1>"""');
    expect(KT).toContain('rawSegments.add(cleanHeadingText(m.groupValues[3]) to m.value)');
    expect(KT).toContain('val title = hint.ifBlank { "第 ${chapters.size + 1} 章" }');
    expect(KT).toContain('if (chapters.size == 1 && chapters[0].content.length > 5000 && rawSegments.size == 1)');
    expect(KT).toContain('return text.chapters(bookId, 0, "第 1 部分", 5000).mapIndexed { index, part ->');
    expect(KT).toContain('part.copy(title = "第 ${index + 1} 部分")');
  });

  it('an empty / whitespace-only body yields no chapters', () => {
    expect(splitHtmlIntoChapters('')).toEqual([]);
    expect(splitHtmlIntoChapters('   \n ')).toEqual([]);
  });

  it('a heading becomes its own chapter and the body is numbered separately', () => {
    const chapters = splitHtmlIntoChapters('<html><body><h1>第一章 开端</h1><p>正文甲</p></body></html>');
    // Two segments: the `<h1>` (titled from its text) and the `<p>` (titled 第 2 章).
    expect(chapters.map((c) => c.title)).toEqual(['第一章 开端', '第 2 章']);
    expect(chapters[0]?.content).toBe('第一章 开端');
    expect(chapters[1]?.content).toBe('正文甲');
  });

  it('a pagebreak / hr starts a new section, and `<hr>` text is not emitted', () => {
    const chapters = splitHtmlIntoChapters('<p>甲</p><hr/><p>乙</p>');
    expect(chapters.map((c) => c.title)).toEqual(['第 1 章', '第 2 章']);
    expect(chapters.map((c) => c.content)).toEqual(['甲', '乙']);
    // `mbp:pagebreak` is matched case-insensitively as well.
    const pagebreak = splitHtmlIntoChapters('<p>甲</p><MBP:PAGEBREAK/><p>乙</p>');
    expect(pagebreak.map((c) => c.content)).toEqual(['甲', '乙']);
  });

  it('the 5 000-char fallback only fires for a single >5 000-char chapter, and re-titles', () => {
    const long = 'a'.repeat(6_000);
    const chapters = splitHtmlIntoChapters(`<p>${long}</p>`);
    expect(chapters.map((c) => c.title)).toEqual(['第 1 部分', '第 2 部分']);
    expect(chapters[0]?.content.length).toBe(5_000);
    expect(chapters[1]?.content.length).toBe(1_000);

    // Exactly 5 000 chars does NOT trip `> 5000`.
    const exact = splitHtmlIntoChapters(`<p>${'a'.repeat(5_000)}</p>`);
    expect(exact.map((c) => c.title)).toEqual(['第 1 章']);

    // Two short sections keep 第 N 章 titles even though the text is long overall.
    const twoSections = splitHtmlIntoChapters(`<p>${long}</p><hr/><p>${long}</p>`);
    expect(twoSections.map((c) => c.title)).toEqual(['第 1 章', '第 2 章']);
  });

  it('headings inside a section keep document order with the interleaved body', () => {
    const chapters = splitHtmlIntoChapters('<p>引</p><h2>甲</h2><p>一</p><h2>乙</h2><p>二</p>');
    expect(chapters.map((c) => c.title)).toEqual(['第 1 章', '甲', '第 3 章', '乙', '第 5 章']);
    expect(chapters.map((c) => c.content)).toEqual(['引', '甲', '一', '乙', '二']);
  });
});
