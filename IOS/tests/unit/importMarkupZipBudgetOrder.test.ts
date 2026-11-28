/**
 * `recognizeBookMarkup` — the ZIP streaming branch (`MarkupBookImporter.kt:85-99`) checks
 * the entry **name first** and only then charges `ArchiveBudget.copyEntry`:
 *
 *     ZipInputStream(stream).use { zip ->
 *         val budget = ArchiveBudget(8L * 1024 * 1024, 24L * 1024 * 1024, 64)
 *         repeat(64) {
 *             when (zip.nextEntry?.name ?: return@use null) {
 *                 "META-INF/container.xml" -> return@use "epub"
 *                 "word/document.xml" -> return@use "docx"
 *             }
 *             budget.copyEntry(zip)
 *         }
 *         null
 *     }
 *
 * So the entry that identifies the container is **exempt** from the budget: a ZIP whose
 * first entry is a 10 MiB `META-INF/container.xml` still answers `epub`, while a 10 MiB
 * entry *before* it exhausts the 8 MiB per-entry cap and the whole scan gives up (`null`,
 * i.e. "not recognisable"). Charging the budget before looking at the name would flip the
 * first case to `null` — and that answer is what routes a renamed file
 * (`BookRepository.kt:407-428`), so the file would fall through to the comic/plain-text
 * branches instead of the EPUB parser.
 *
 * Kotlin is read through `androidReference()`; the fixtures are hand-built local file
 * headers with no central directory (the shape only `ZipInputStream` can read).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { MARKUP_ZIP_BUDGET, recognizeBookMarkup } from '@core/data/markupBookImporter';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/MarkupBookImporter.kt'),
  'utf8',
);

interface LocalEntry {
  name: string;
  /** Declared uncompressed size, i.e. what `budget.copyEntry` charges. */
  declaredSize: number;
}

/**
 * A `PK\x03\x04`-prefixed buffer made only of local file headers (no payload, no EOCD),
 * so the central-directory reader cannot help and the streaming scan is the only path.
 */
function localHeaderZip(entries: readonly LocalEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const header = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true); // local file header signature
    view.setUint16(4, 20, true); // version needed
    view.setUint16(6, 0x0800, true); // UTF-8 name flag
    view.setUint16(8, 0, true); // stored
    view.setUint32(14, 0, true); // crc32
    view.setUint32(18, 0, true); // compressed size 0 → "find next signature" walk
    view.setUint32(22, entry.declaredSize, true); // uncompressed size (the budget charge)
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

const MiB = 1024 * 1024;

describe('recognizeBookMarkup — budget is charged after the name check (Kotlin L85-99)', () => {
  it('the Kotlin anchor charges `budget.copyEntry` only after the `when (name)`', () => {
    expect(KT).toContain('when (zip.nextEntry?.name ?: return@use null) {');
    expect(KT).toContain('"META-INF/container.xml" -> return@use "epub"');
    expect(KT).toContain('"word/document.xml" -> return@use "docx"');
    expect(KT).toContain('budget.copyEntry(zip)');
    expect(KT).toContain('val budget = ArchiveBudget(8L * 1024 * 1024, 24L * 1024 * 1024, 64)');
    expect(MARKUP_ZIP_BUDGET.entryLimit).toBe(8 * MiB);
  });

  it('a container entry larger than the per-entry cap is still recognised', async () => {
    // 9 MiB > `entryLimit` (8 MiB): the name is matched before the charge, so the answer
    // is still epub — exactly what Android's `return@use "epub"` does.
    const bytes = localHeaderZip([
      { name: 'META-INF/container.xml', declaredSize: 9 * MiB },
      { name: 'OEBPS/ch1.xhtml', declaredSize: 1024 },
    ]);
    await expect(recognizeBookMarkup({ name: 'a.txt', bytes })).resolves.toBe('epub');
  });

  it('an oversized entry BEFORE the container entry makes the archive unrecognisable', async () => {
    // The first entry busts the cap, so `budget.copyEntry` throws inside `runCatching` and
    // the scan returns null — the container entry is never reached on Android either.
    const bytes = localHeaderZip([
      { name: 'OEBPS/huge.bin', declaredSize: 9 * MiB },
      { name: 'META-INF/container.xml', declaredSize: 128 },
    ]);
    await expect(recognizeBookMarkup({ name: 'a.txt', bytes })).resolves.toBeNull();
  });

  it('the cumulative cap still stops a scan of many mid-size entries', async () => {
    // 8 × 4 MiB = 32 MiB > `totalLimit` (24 MiB), each entry under `entryLimit`.
    const entries: LocalEntry[] = [];
    for (let i = 0; i < 8; i += 1) entries.push({ name: `word/media/${String(i)}.png`, declaredSize: 4 * MiB });
    entries.push({ name: 'word/document.xml', declaredSize: 64 });
    await expect(recognizeBookMarkup({ name: 'a.bin', bytes: localHeaderZip(entries) })).resolves.toBeNull();
  });

  it('DOCX is recognised the same way, and only within the first 64 entries', async () => {
    await expect(
      recognizeBookMarkup({
        name: 'a.zip',
        bytes: localHeaderZip([{ name: 'word/document.xml', declaredSize: 9 * MiB }]),
      }),
    ).resolves.toBe('docx');

    // Kotlin `repeat(64)`: the 65th local header is never inspected.
    const past = (index: number): LocalEntry[] => {
      const entries: LocalEntry[] = [];
      for (let i = 0; i < index; i += 1) entries.push({ name: `junk/${String(i)}.txt`, declaredSize: 0 });
      entries.push({ name: 'word/document.xml', declaredSize: 0 });
      return entries;
    };
    await expect(
      recognizeBookMarkup({ name: 'a.zip', bytes: localHeaderZip(past(63)) }),
    ).resolves.toBe('docx');
    await expect(
      recognizeBookMarkup({ name: 'a.zip', bytes: localHeaderZip(past(64)) }),
    ).resolves.toBeNull();
  });
});
