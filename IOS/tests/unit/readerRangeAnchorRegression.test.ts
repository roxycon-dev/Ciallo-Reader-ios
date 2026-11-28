/**
 * Reader mark anchoring regressions (`src/ui/reader/readerTextCoordinates.ts`).
 *
 * Pure unit coverage for behaviour that the parity suite only samples once:
 *
 *  1. Saved `startOffset/endOffset` must win over text search, so two highlights
 *     over identical repeated text stay on their own occurrence.
 *  2. `markStyle === 'underline'` is the only underline spelling; anything else
 *     renders as a highlight.
 *  3. `firstLineIndent` shifts raw offsets into display offsets, and span ends at
 *     a paragraph start must not swallow the next paragraph's indent.
 *  4. Older rows saved before offsets existed (`null`) fall back to a *unique*
 *     text search, and stay unanchored when the text repeats.
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MARK_COLOR,
  ReaderTextCoordinates,
  addReaderMarks,
  toReaderMark,
  type HighlightLike,
} from '@ui/reader/readerTextCoordinates';

function highlight(overrides: Partial<HighlightLike> = {}): HighlightLike {
  return {
    selectedText: 'same',
    startOffset: null,
    endOffset: null,
    colorHex: '#ffee00',
    markStyle: 'highlight',
    ...overrides,
  };
}

describe('toReaderMark — saved offsets over repeated identical text', () => {
  // "same" appears at 0, 5 and 10.
  const content = 'same same same';

  it('keeps the first duplicate when it is the saved range', () => {
    const coordinates = new ReaderTextCoordinates(content, false);
    const mark = toReaderMark(highlight({ startOffset: 0, endOffset: 4 }), content, coordinates);
    expect(mark).toEqual({ start: 0, end: 4, underline: false, color: 0xffffee00 });
  });

  it('keeps the middle duplicate when it is the saved range', () => {
    const coordinates = new ReaderTextCoordinates(content, false);
    const mark = toReaderMark(highlight({ startOffset: 5, endOffset: 9 }), content, coordinates);
    expect(mark).toEqual({ start: 5, end: 9, underline: false, color: 0xffffee00 });
  });

  it('keeps the last duplicate when it is the saved range', () => {
    const coordinates = new ReaderTextCoordinates(content, false);
    const mark = toReaderMark(highlight({ startOffset: 10, endOffset: 14 }), content, coordinates);
    expect(mark).toEqual({ start: 10, end: 14, underline: false, color: 0xffffee00 });
  });

  it('rejects the saved range when the text there is a different duplicate', () => {
    // "same" at [1,5) is "ame " — the saved offsets no longer describe the text,
    // and the text itself is ambiguous, so nothing may be drawn.
    const coordinates = new ReaderTextCoordinates(content, false);
    expect(toReaderMark(highlight({ startOffset: 1, endOffset: 5 }), content, coordinates)).toBeNull();
  });

  it('rejects a repeated selection when there are no saved offsets', () => {
    const coordinates = new ReaderTextCoordinates(content, false);
    expect(toReaderMark(highlight(), content, coordinates)).toBeNull();
    expect(toReaderMark(highlight({ startOffset: null, endOffset: null }), content, coordinates)).toBeNull();
  });

  it('treats a half-saved range as unanchored', () => {
    const coordinates = new ReaderTextCoordinates(content, false);
    // start only / end only → fallback to the ambiguous text search.
    expect(toReaderMark(highlight({ startOffset: 10, endOffset: null }), content, coordinates)).toBeNull();
    expect(toReaderMark(highlight({ startOffset: null, endOffset: 14 }), content, coordinates)).toBeNull();
  });

  it('rejects inverted, empty, and out-of-bounds saved ranges', () => {
    const coordinates = new ReaderTextCoordinates(content, false);
    expect(toReaderMark(highlight({ startOffset: 9, endOffset: 5 }), content, coordinates)).toBeNull();
    expect(toReaderMark(highlight({ startOffset: 5, endOffset: 5 }), content, coordinates)).toBeNull();
    expect(toReaderMark(highlight({ startOffset: 10, endOffset: 15 }), content, coordinates)).toBeNull();
    expect(toReaderMark(highlight({ startOffset: -1, endOffset: 4 }), content, coordinates)).toBeNull();
  });
});

describe('toReaderMark — underline style', () => {
  const content = 'same same same';
  const coordinates = new ReaderTextCoordinates(content, false);

  it('maps only markStyle "underline" to underline marks', () => {
    expect(
      toReaderMark(highlight({ startOffset: 5, endOffset: 9, markStyle: 'underline' }), content, coordinates),
    ).toMatchObject({ start: 5, end: 9, underline: true });

    for (const style of ['highlight', 'Underline', 'underline ', 'bold', '', 'squiggly']) {
      expect(
        toReaderMark(highlight({ startOffset: 5, endOffset: 9, markStyle: style }), content, coordinates)
          ?.underline,
      ).toBe(false);
    }
  });

  it('keeps underline independent of color parsing', () => {
    expect(
      toReaderMark(
        highlight({ startOffset: 0, endOffset: 4, markStyle: 'underline', colorHex: 'not-a-color' }),
        content,
        coordinates,
      ),
    ).toEqual({ start: 0, end: 4, underline: true, color: DEFAULT_MARK_COLOR });
  });

  it('carries underline through addReaderMarks clipping', () => {
    const mark = toReaderMark(
      highlight({ startOffset: 5, endOffset: 9, markStyle: 'underline' }),
      content,
      coordinates,
    );
    expect(mark).not.toBeNull();
    expect(addReaderMarks([mark!], 6, 4)).toEqual([
      { start: 0, end: 3, underline: true, color: 0xffffee00 },
    ]);
  });
});

describe('ReaderTextCoordinates — first-line-indent display translation', () => {
  // Raw: "aa\nbb\ncc" → display: "\u3000\u3000aa\n\u3000\u3000bb\n\u3000\u3000cc"
  const raw = 'aa\nbb\ncc';
  const coordinates = new ReaderTextCoordinates(raw, true);

  it('counts only real paragraphs as indented', () => {
    expect(coordinates.indentCount).toBe(3);
    // Already-indented and blank lines are left alone.
    expect(new ReaderTextCoordinates('\u3000\u3000aa\n\n\u3000\u3000bb', true).indentCount).toBe(0);
    expect(new ReaderTextCoordinates('aa\nbb', false).indentCount).toBe(0);
  });

  it('translates raw offsets to display offsets by paragraph count', () => {
    expect(coordinates.display(0)).toBe(2);
    expect(coordinates.display(1)).toBe(3);
    expect(coordinates.display(3)).toBe(7);
    expect(coordinates.display(4)).toBe(8);
    expect(coordinates.display(6)).toBe(12);
  });

  it('excludes the paragraph indent itself for a span end', () => {
    expect(coordinates.display(0, false)).toBe(0);
    expect(coordinates.display(3, false)).toBe(5);
    expect(coordinates.display(6, false)).toBe(10);
  });

  it('maps display offsets back to raw offsets, collapsing inside an indent', () => {
    for (const offset of [1, 3, 4, 6]) {
      expect(coordinates.raw(coordinates.display(offset))).toBe(offset);
    }
    // Positions 0,1,5,6,11,12 sit inside indents → fall back to the line start.
    expect(coordinates.raw(0)).toBe(0);
    expect(coordinates.raw(1)).toBe(0);
    expect(coordinates.raw(5)).toBe(3);
    expect(coordinates.raw(6)).toBe(3);
    expect(coordinates.raw(11)).toBe(6);
    expect(coordinates.raw(12)).toBe(6);
  });

  it('translates a span whose end lands exactly on the next paragraph start', () => {
    expect(coordinates.displaySpan({ start: 0, end: 3, style: 1 })).toEqual({
      start: 2,
      end: 5,
      style: 1,
    });
  });

  it('translates saved mark offsets into indented display coordinates', () => {
    const mark = toReaderMark(
      highlight({
        selectedText: 'bb',
        startOffset: 3,
        endOffset: 5,
        markStyle: 'underline',
        colorHex: '#80ff0000',
      }),
      raw,
      coordinates,
    );
    // start is the paragraph start (its own indent counts), end is mid-paragraph.
    expect(mark).toEqual({ start: 7, end: 9, underline: true, color: 0x80ff0000 });
  });

  it('does not shift offsets when indentation is off', () => {
    const plain = new ReaderTextCoordinates(raw, false);
    expect(plain.indentCount).toBe(0);
    expect(plain.display(0)).toBe(0);
    expect(plain.display(5, false)).toBe(5);
    expect(plain.raw(5)).toBe(5);
    expect(plain.displaySpan({ start: 3, end: 5, style: 0 })).toEqual({ start: 3, end: 5, style: 0 });
  });
});

describe('toReaderMark — older unanchored rows', () => {
  it('anchors a unique selection by text when offsets are null', () => {
    const content = 'alpha beta gamma';
    const coordinates = new ReaderTextCoordinates(content, false);
    expect(toReaderMark(highlight({ selectedText: 'beta' }), content, coordinates)).toEqual({
      start: 6,
      end: 10,
      underline: false,
      color: 0xffffee00,
    });
  });

  it('anchors a unique selection even when a stale offset is present', () => {
    const content = 'alpha beta gamma';
    const coordinates = new ReaderTextCoordinates(content, false);
    // Offsets point at "alpha" but the row says "beta" → fall back to the text.
    expect(
      toReaderMark(highlight({ selectedText: 'beta', startOffset: 0, endOffset: 5 }), content, coordinates),
    ).toMatchObject({ start: 6, end: 10 });
  });

  it('returns null when the old text no longer exists', () => {
    const content = 'alpha beta gamma';
    const coordinates = new ReaderTextCoordinates(content, false);
    expect(toReaderMark(highlight({ selectedText: 'delta' }), content, coordinates)).toBeNull();
  });

  it('returns null for blank selections from older rows', () => {
    const content = 'alpha beta gamma';
    const coordinates = new ReaderTextCoordinates(content, false);
    expect(toReaderMark(highlight({ selectedText: '' }), content, coordinates)).toBeNull();
    expect(toReaderMark(highlight({ selectedText: '   \n\t' }), content, coordinates)).toBeNull();
  });

  it('falls back to the unique text and still applies first-line indent', () => {
    const content = 'aa\nalpha\nbb';
    const coordinates = new ReaderTextCoordinates(content, true);
    expect(toReaderMark(highlight({ selectedText: 'alpha' }), content, coordinates)).toEqual({
      start: 7,
      end: 12,
      underline: false,
      color: 0xffffee00,
    });
  });
});
