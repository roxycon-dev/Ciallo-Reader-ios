/**
 * `recognizeBookMarkup` — the sniffing table, pinned against synthetic byte fixtures.
 *
 * Android `MarkupBookImporter.kt:49-99` is the routing oracle for **every** local import:
 * `BookRepository.kt:407-428` asks it first and only then falls through to
 * `ComicParser.isComicFile`. A vacuous implementation (always `null`, or extension-only)
 * silently sends `a.epub`-renamed-to-`.zip` to the comic parser and a MOBI renamed to
 * `.bin` to the plain-text reader, so the table below covers every branch:
 *
 *   L50-58  extension whitelist (`txt`/`zip`/`bin`/"" → sniff, known → answer, else null)
 *   L66     `String(header, 60, 8, US_ASCII) == "BOOKMOBI"` (header must be ≥ 68 bytes)
 *   L68-69  `<FictionBook` head, or `<?xml` head that also contains `<FictionBook`
 *   L70     `<!doctype html` / `<html`
 *   L71     `header.size < 4 || header[0] != 'P' || header[1] != 'K'` → null
 *   L73-84  file path: `ZipFile` → `META-INF/container.xml` / `word/document.xml`
 *   L85-99  stream path: `ZipInputStream` + `repeat(64)` — the same two entries
 *
 * Every fixture is constructed here; there is no real book, no user data and no network.
 * Assertions that quote Kotlin read it through `androidReference()`.
 */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  MARKUP_HEADER_SIZE,
  MARKUP_PALMDOC_OFFSET,
  MARKUP_ZIP_BUDGET,
  markupKindFromName,
  recognizeBookMarkup,
} from '@core/data/markupBookImporter';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/MarkupBookImporter.kt'),
  'utf8',
);

/** ASCII/UTF-8 bytes with a `pad`-length zero-filled prefix when needed. */
function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * A ZIP whose first two bytes are `PK` but which declares no usable central directory —
 * the shape Kotlin's `ZipInputStream` branch (L85-99) is for. Built by hand so the local
 * file headers are complete and the EOCD is deliberately absent.
 */
function localHeaderZip(entryNames: readonly string[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const name of entryNames) {
    const nameBytes = bytes(name);
    const header = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true); // local file header signature
    view.setUint16(4, 20, true); // version needed
    view.setUint16(6, 0x0800, true); // UTF-8 name flag
    view.setUint16(8, 0, true); // stored
    view.setUint16(10, 0, true); // time
    view.setUint16(12, 0, true); // date
    view.setUint32(14, 0, true); // crc32
    view.setUint32(18, 0, true); // compressed size
    view.setUint32(22, 0, true); // uncompressed size
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true); // extra length
    header.set(nameBytes, 30);
    chunks.push(header);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** A MOBI/PalmDB head: 68+ bytes with `BOOKMOBI` at offset 60. */
function palmdocBytes(size = 128): Uint8Array {
  const out = new Uint8Array(size);
  const marker = bytes('BOOKMOBI');
  // A deliberately short buffer cannot hold the marker — that is the `header.size >= 68`
  // case below, so copy only what fits instead of throwing.
  const room = Math.max(0, Math.min(marker.length, size - MARKUP_PALMDOC_OFFSET));
  out.set(marker.subarray(0, room), Math.min(MARKUP_PALMDOC_OFFSET, size));
  return out;
}

interface SniffCase {
  readonly why: string;
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly expected: string | null;
}

const CASES: readonly SniffCase[] = [
  /* ── L50-58: extension whitelist answers without reading content ─────────── */
  { why: 'epub extension', name: 'a.epub', bytes: new Uint8Array(0), expected: 'epub' },
  { why: 'DOCX in caps', name: 'a.DOCX', bytes: new Uint8Array(0), expected: 'docx' },
  { why: 'md', name: 'a.md', bytes: new Uint8Array(0), expected: 'md' },
  { why: 'markdown', name: 'a.markdown', bytes: new Uint8Array(0), expected: 'md' },
  { why: 'mdown', name: 'a.mdown', bytes: new Uint8Array(0), expected: 'md' },
  { why: 'mkd', name: 'a.mkd', bytes: new Uint8Array(0), expected: 'md' },
  { why: 'htm', name: 'a.htm', bytes: new Uint8Array(0), expected: 'html' },
  { why: 'xhtml', name: 'a.xhtml', bytes: new Uint8Array(0), expected: 'html' },
  { why: 'fb2', name: 'a.fb2', bytes: new Uint8Array(0), expected: 'fb2' },
  { why: 'azw', name: 'a.azw', bytes: new Uint8Array(0), expected: 'mobi' },
  { why: 'azw3', name: 'a.azw3', bytes: new Uint8Array(0), expected: 'mobi' },
  { why: 'prc', name: 'a.prc', bytes: new Uint8Array(0), expected: 'mobi' },
  // `else -> return null` — an unknown extension is answered without any read at all.
  { why: 'pdf is not a markup kind', name: 'a.pdf', bytes: palmdocBytes(), expected: null },
  { why: 'unknown extension ignores the content', name: 'a.json', bytes: bytes('<html>'), expected: null },

  /* ── L66: BOOKMOBI at offset 60 (needs header.size >= 68) ────────────────── */
  { why: 'BOOKMOBI marker in a .bin', name: 'a.bin', bytes: palmdocBytes(), expected: 'mobi' },
  { why: 'BOOKMOBI marker in a .txt', name: 'a.txt', bytes: palmdocBytes(), expected: 'mobi' },
  { why: 'extension-less MOBI', name: 'BOOK', bytes: palmdocBytes(), expected: 'mobi' },
  {
    why: 'header shorter than 68 bytes cannot carry BOOKMOBI',
    name: 'a.bin',
    bytes: palmdocBytes(60),
    expected: null,
  },

  /* ── L68-69: FictionBook / XML declaration ──────────────────────────────── */
  { why: 'literal FictionBook head', name: 'a.bin', bytes: bytes('<FictionBook xmlns="x"/>'), expected: 'fb2' },
  { why: 'lowercase fictionbook head (IGNORE_CASE)', name: 'a.bin', bytes: bytes('<fictionbook>'), expected: 'fb2' },
  { why: 'BOM then FictionBook', name: 'a.bin', bytes: prefixBom('<FictionBook>'), expected: 'fb2' },
  { why: 'leading whitespace then FictionBook', name: 'a.bin', bytes: bytes('\n\n  <FictionBook>'), expected: 'fb2' },
  {
    why: '<?xml head that also contains FictionBook',
    name: 'a.txt',
    bytes: bytes('<?xml version="1.0"?><FictionBook><body/></FictionBook>'),
    expected: 'fb2',
  },
  // `<?xml` WITHOUT FictionBook is not fb2 and is not html → falls through to the PK test.
  { why: '<?xml alone is not fb2', name: 'a.txt', bytes: bytes('<?xml version="1.0"?><foo/>'), expected: null },

  /* ── L70: HTML heads ─────────────────────────────────────────────────────── */
  { why: '<!doctype html', name: 'a.txt', bytes: bytes('<!doctype html><p>x'), expected: 'html' },
  { why: '<!DOCTYPE HTML> in caps', name: 'a.txt', bytes: bytes('<!DOCTYPE HTML><p>x'), expected: 'html' },
  { why: '<html>', name: 'a.txt', bytes: bytes('<html><p>x'), expected: 'html' },
  { why: '<HTML> in caps', name: 'a.txt', bytes: bytes('<HTML><body>x'), expected: 'html' },
  { why: 'BOM then <html>', name: 'a.txt', bytes: prefixBom('<html><body>x</body></html>'), expected: 'html' },

  /* ── L71: not a PK archive → null ───────────────────────────────────────── */
  { why: 'plain prose', name: 'a.txt', bytes: bytes('第一章 普通正文'), expected: null },
  {
    why: 'PK prefix but not a zip (no EOCD, no local header)',
    name: 'a.txt',
    bytes: bytes('PK but this is not really an archive'),
    expected: null,
  },
  { why: 'one byte only', name: 'a.txt', bytes: new Uint8Array([0x50]), expected: null },
  { why: 'three bytes PK\\x03\\x04', name: 'a.txt', bytes: new Uint8Array([0x50, 0x4b, 0x03]), expected: null },

  /* ── L73-84 / L85-99: ZIP structure wins over the extension ─────────────── */
  {
    why: 'EPUB central directory',
    name: 'a.zip',
    bytes: zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8('<container/>'),
      'OEBPS/ch1.xhtml': strToU8('<html><body><p>正文</p></body></html>'),
    }),
    expected: 'epub',
  },
  {
    why: 'DOCX central directory',
    name: 'a.zip',
    bytes: zipSync({ 'word/document.xml': strToU8('<w:document/>'), '[Content_Types].xml': strToU8('<Types/>') }),
    expected: 'docx',
  },
  {
    why: 'EPUB wins when both entries are present (container.xml checked first)',
    name: 'a.zip',
    bytes: zipSync({
      'META-INF/container.xml': strToU8('<container/>'),
      'word/document.xml': strToU8('<w:document/>'),
    }),
    expected: 'epub',
  },
  {
    why: 'an ordinary image archive is not a book',
    name: 'a.zip',
    bytes: zipSync({ '001.png': new Uint8Array([0x89, 0x50]), '002.png': new Uint8Array([0x89, 0x50]) }),
    expected: null,
  },
  {
    why: 'a zip with neither marker',
    name: 'a.bin',
    bytes: zipSync({ 'readme.txt': strToU8('hi') }),
    expected: null,
  },
  {
    // The `ZipInputStream` fallback (Kotlin L85-99): a `PK` head whose central directory
    // is missing. Only the local file headers are present.
    why: 'EPUB with local headers only (stream branch)',
    name: 'a.txt',
    bytes: localHeaderZip(['META-INF/container.xml', 'OEBPS/ch1.xhtml']),
    expected: 'epub',
  },
  {
    why: 'DOCX with local headers only (stream branch)',
    name: 'a.bin',
    bytes: localHeaderZip(['[Content_Types].xml', 'word/document.xml']),
    expected: 'docx',
  },
  {
    why: 'local headers without either marker',
    name: 'a.zip',
    bytes: localHeaderZip(['001.png', '002.png']),
    expected: null,
  },
];

function prefixBom(text: string): Uint8Array {
  const body = bytes(text);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf], 0);
  out.set(body, 3);
  return out;
}

describe('recognizeBookMarkup — Kotlin anchors (MarkupBookImporter.kt L49-99)', () => {
  it('the extension whitelist and its `else -> return null` are verbatim', () => {
    expect(KT).toContain('"epub" -> return "epub"');
    expect(KT).toContain('"docx" -> return "docx"');
    expect(KT).toContain('"md", "markdown", "mdown", "mkd" -> return "md"');
    expect(KT).toContain('"htm", "html", "xhtml" -> return "html"');
    expect(KT).toContain('"fb2" -> return "fb2"');
    expect(KT).toContain('"mobi", "azw", "azw3", "prc" -> return "mobi"');
    expect(KT).toContain('"txt", "zip", "bin", "" -> Unit');
    expect(KT).toContain('else -> return null');
    // `substringAfterLast('.', "")` — extension-less input yields "" and IS sniffed.
    expect(KT).toContain('fileName.substringAfterLast(\'.\', "").lowercase()');
    expect(markupKindFromName('README')).toBe('scan');
  });

  it('the magic tests keep their original order and literals', () => {
    expect(KT).toContain('if (header.size >= 68 && String(header, 60, 8, Charsets.US_ASCII) == "BOOKMOBI") return "mobi"');
    expect(KT).toContain('head.startsWith("<FictionBook", true)');
    expect(KT).toContain('head.startsWith("<?xml", true)');
    expect(KT).toContain('head.startsWith("<!doctype html", true) || head.startsWith("<html", true)');
    expect(KT).toContain('if (header.size < 4 || header[0] != 80.toByte() || header[1] != 75.toByte()) return null');
    expect(KT).toContain('zip.getEntry("META-INF/container.xml") != null -> "epub"');
    expect(KT).toContain('zip.getEntry("word/document.xml") != null -> "docx"');
    expect(KT).toContain('val budget = ArchiveBudget(8L * 1024 * 1024, 24L * 1024 * 1024, 64)');
    expect(KT).toContain('repeat(64)');
    // The 1024-byte header read the whole table is built on.
    expect(KT).toContain('val bytes = ByteArray(1024)');
    expect(MARKUP_HEADER_SIZE).toBe(1024);
    expect(MARKUP_PALMDOC_OFFSET).toBe(60);
    expect(MARKUP_ZIP_BUDGET).toEqual({ entryLimit: 8 * 1024 * 1024, totalLimit: 24 * 1024 * 1024, entries: 64 });
  });

  it('the sniff window is exactly the first 1024 bytes — a marker past it is invisible', async () => {
    // A `BOOKMOBI` that starts at offset 1024 is not read, because Kotlin's header buffer
    // is `ByteArray(1024)` (and offset 60 within it must match anyway).
    const out = new Uint8Array(2048);
    out.set(bytes('BOOKMOBI'), 1024);
    expect(await recognizeBookMarkup({ name: 'a.bin', bytes: out })).toBeNull();
  });
});

describe('recognizeBookMarkup — table over synthetic fixtures', () => {
  for (const testCase of CASES) {
    it(`${testCase.name} → ${String(testCase.expected)} (${testCase.why})`, async () => {
      await expect(recognizeBookMarkup({ name: testCase.name, bytes: testCase.bytes })).resolves.toBe(
        testCase.expected,
      );
    });
  }

  it('a plain unrecognised blob always answers null, whatever the sniffable extension', async () => {
    const blob = new Uint8Array(4096);
    for (let i = 0; i < blob.length; i += 1) blob[i] = (i * 37 + 11) % 256;
    for (const name of ['x.txt', 'x.zip', 'x.bin', 'x']) {
      await expect(recognizeBookMarkup({ name, bytes: blob })).resolves.toBeNull();
    }
  });

  it('the function is not vacuous: every non-null answer is reached by content, not the name', async () => {
    // `.txt` is the sniffing extension — these only resolve from bytes.
    const contentDriven: Array<[string, Uint8Array, string | null]> = [
      ['a.txt', palmdocBytes(), 'mobi'],
      ['a.txt', bytes('<FictionBook>'), 'fb2'],
      ['a.txt', bytes('<html>'), 'html'],
      ['a.txt', zipSync({ 'META-INF/container.xml': strToU8('<c/>') }), 'epub'],
      ['a.txt', zipSync({ 'word/document.xml': strToU8('<d/>') }), 'docx'],
      ['a.txt', bytes('just words'), null],
    ];
    for (const [name, payload, expected] of contentDriven) {
      expect(await recognizeBookMarkup({ name, bytes: payload })).toBe(expected);
    }
  });
});
