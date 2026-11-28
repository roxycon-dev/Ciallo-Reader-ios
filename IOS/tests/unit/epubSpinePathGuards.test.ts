/**
 * EPUB spine guards — `EpubParser.kt` L114-124, ported literally.
 *
 * The spine loop had two lenient spots that Android does not have, and both fail in the
 * direction users notice last:
 *
 *   1. **A missing spine document was skipped.** Kotlin L119-121 is
 *      `if (!xhtmlFile.exists()) error("EPUB 缺少正文文件：$href")` — a hard failure. Only a
 *      document that *exists* and is blank is skipped (L124). iOS silently imported a
 *      truncated book: the reader opened it with middle chapters missing and no notice.
 *   2. **A `../` href that leaves the container was clamped, not rejected.** Kotlin resolves
 *      `File(opfDir, href).canonicalFile` and `require(canonicalPath.startsWith(tempDir…))`
 *      → 「EPUB正文路径越界」 (L117-118). `normalizeZipPath` pops a `..` at the root instead of
 *      reporting it, so `../outside.xhtml` used to resolve to `outside.xhtml` inside the
 *      archive — harmless for a hand-made test ZIP, but it means an href that Android rejects
 *      out loud was, on iOS, silently redirected to a different archive entry.
 *
 * Everything here is a synthetic archive built in the test; the Kotlin is read through
 * `androidReference()`.
 */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { parseEpubFromZip } from '@core/parser/epubParser';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(androidReference('app/src/main/java/com/example/data/EpubParser.kt'), 'utf8');

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

/** OPF whose spine lists `hrefs` in order, one manifest item each. */
function opf(hrefs: readonly string[]): string {
  const items = hrefs
    .map((href, index) => `    <item id="ch${index}" href="${href}" media-type="application/xhtml+xml"/>`)
    .join('\n');
  const refs = hrefs.map((_, index) => `    <itemref idref="ch${index}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>脊测试</dc:title><dc:creator>作者</dc:creator>
  </metadata>
  <manifest>
${items}
  </manifest>
  <spine>
${refs}
  </spine>
</package>`;
}

function xhtml(text: string): Uint8Array {
  return strToU8(`<html><body><h1>${text}</h1><p>${text} 正文。</p></body></html>`);
}

describe('EpubParser.kt L114-124 — the spine loop fails the way Android fails', () => {
  it('the Kotlin anchors are the ones being reproduced', () => {
    expect(KT).toContain('if (!xhtmlFile.exists()) {');
    expect(KT).toContain('error("EPUB 缺少正文文件：$href")');
    expect(KT).toContain('if (rawContent.isBlank()) continue');
    expect(KT).toContain('require(xhtmlFile.canonicalPath.startsWith(tempDir.canonicalPath.trimEnd(File.separatorChar) + File.separator))');
    expect(KT).toContain('EPUB正文路径越界');
    expect(KT).toContain('val href = opfData.manifestItems[idref] ?: continue');
  });

  it('a spine entry with no manifest item is skipped, not fatal (L116 `?: continue`)', () => {
    const opfWithoutItem = opf([]).replace(
      '</spine>',
      '  <itemref idref="ghost"/>\n  </spine>',
    );
    const book = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(CONTAINER),
        'OEBPS/content.opf': strToU8(opfWithoutItem),
      }),
    );
    expect(book.chapters).toHaveLength(0);
  });

  it('a blank spine document is skipped and the next one still imports (L124)', () => {
    const book = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(CONTAINER),
        'OEBPS/content.opf': strToU8(opf(['blank.xhtml', 'real.xhtml'])),
        'OEBPS/blank.xhtml': strToU8('<html><body>   \n  </body></html>'),
        'OEBPS/real.xhtml': xhtml('真章节'),
      }),
    );
    expect(book.chapters).toHaveLength(1);
    expect(book.chapters[0]?.content).toContain('真章节');
  });

  it('a MISSING spine document is a hard failure naming the href (L119-121)', () => {
    expect(() =>
      parseEpubFromZip(
        zipSync({
          mimetype: strToU8('application/epub+zip'),
          'META-INF/container.xml': strToU8(CONTAINER),
          'OEBPS/content.opf': strToU8(opf(['gone.xhtml'])),
          // deliberately absent
        }),
      ),
    ).toThrow('EPUB 缺少正文文件：gone.xhtml');
  });

  it('an href that walks out of the archive root is rejected with 越界 (L117-118)', () => {
    expect(() =>
      parseEpubFromZip(
        zipSync({
          mimetype: strToU8('application/epub+zip'),
          'META-INF/container.xml': strToU8(CONTAINER),
          'OEBPS/content.opf': strToU8(opf(['../../outside.xhtml'])),
          // Even though a matching entry exists at the root, Android never gets that far.
          'outside.xhtml': xhtml('越界'),
        }),
      ),
    ).toThrow('EPUB正文路径越界');
  });

  it('a `..` that only rises above the OPF directory is legal and still resolves', () => {
    // `OEBPS/content.opf` + `../Text/ch1.xhtml` → `Text/ch1.xhtml`, inside the container.
    // Kotlin's `canonicalPath.startsWith(tempDir)` accepts this; rejecting every `..`
    // would break the very common `OEBPS/` + `Text/` split.
    const book = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(CONTAINER),
        'OEBPS/content.opf': strToU8(opf(['../Text/ch1.xhtml'])),
        'Text/ch1.xhtml': xhtml('同级目录'),
      }),
    );
    expect(book.chapters).toHaveLength(1);
    expect(book.chapters[0]?.content).toContain('同级目录');
  });
});
