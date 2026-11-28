/**
 * EPUB — archive containment for `<img src>` and the NCX/cover lookups that Kotlin runs
 * through **real paths** (`canonicalFile` / `walkTopDown` / `selectFirst`), not through a
 * single regex.
 *
 *   EpubParser.kt:768-774  `File(xhtmlFile.parentFile, decodeUrl(src.substringBefore('#')))
 *                          .canonicalFile` then
 *                          `if (!srcFile.path.startsWith(root…)) return null`
 *   EpubParser.kt:404-421  `findMatchingCoverFile` steps 3/4 compare
 *                          `file.relativeToOrNull(scope).path`, i.e. the path *inside* the
 *                          walked subtree
 *   EpubParser.kt:635-658  `navPoint` → `selectFirst("content").attr("src")` and
 *                          `selectFirst("navLabel").text()` are two INDEPENDENT searches
 *
 * `joinZipPath` clamps `..` at the archive root, so a traversal has to be detected on the
 * raw segments; comparing full archive paths instead of scope-relative ones makes the
 * case-insensitive cover walk order-dependent. Both are pinned below against
 * EpubParser.kt read through `androidReference()`.
 */
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { parseEpubFromZip } from '@core/parser/epubParser';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/EpubParser.kt'),
  'utf8',
);

const CONTAINER_XML = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

/** JPEG with a real SOF0 frame, so `BitmapFactory` / the header probe return w×h > 0. */
const JPEG_800x600 = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x02, 0x03, 0x01, 0x11, 0x00,
  0xff, 0xd9,
]);

function chapterXhtml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>章</title></head>
<body><h1>章</h1><p>正文</p></body></html>`;
}

function opfWith(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>图文书</dc:title><dc:creator>作者</dc:creator>
    ${body}
  </metadata>
  <manifest>
    <item id="chap1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="chap1"/></spine>
</package>`;
}

function epubWithChapterHtml(chapterHtml: string, extras: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(CONTAINER_XML),
    'OEBPS/content.opf': strToU8(opfWith('')),
    'OEBPS/text/chapter1.xhtml': strToU8(chapterHtml),
    ...extras,
  });
}

describe('EpubParser — `<img src>` must stay inside the container (Kotlin L768-774)', () => {
  it('the Kotlin anchor is a canonicalFile containment check that yields NO token', () => {
    expect(KT).toContain('val srcFile = File(xhtmlFile.parentFile, decodeUrl(src.substringBefore(\'#\'))).canonicalFile');
    expect(KT).toContain('if (!srcFile.path.startsWith(root.path.trimEnd(File.separatorChar) + File.separator)) return null');
    expect(KT).toContain('private val supportedImageExtensions = setOf("jpg", "jpeg", "png", "webp", "gif", "bmp")');
  });

  it('a traversal src emits no image token even when a matching entry exists', () => {
    // `../x.png` from `OEBPS/text/` resolves to `OEBPS/x.png` — legal, inside the archive.
    const inside = parseEpubFromZip(
      epubWithChapterHtml(
        '<html><body><p>x</p><img src="../x.png"/></body></html>',
        { 'OEBPS/x.png': JPEG_800x600 },
      ),
      { bookUri: 'file:///book.epub' },
    );
    expect(inside.chapters[0]?.content).toContain('[IMG:epzip:file:///book.epub!OEBPS/x.png|800|600]');

    // `../../../OEBPS/x.png` leaves the archive root; `joinZipPath` would clamp it back to
    // `OEBPS/x.png`, so only an explicit escape test keeps Android's "no token" outcome.
    const escape = parseEpubFromZip(
      epubWithChapterHtml(
        '<html><body><p>x</p><img src="../../../OEBPS/x.png"/></body></html>',
        { 'OEBPS/x.png': JPEG_800x600 },
      ),
      { bookUri: 'file:///book.epub' },
    );
    expect(escape.chapters[0]?.content ?? '').not.toContain('[IMG:');
  });
});

describe('EpubParser — cover walk is case-insensitive (Kotlin L404-421)', () => {
  it('the Kotlin anchor compares `relativeToOrNull(scope).path` OR the bare file name', () => {
    expect(KT).toContain('val relPath = file.relativeToOrNull(opfDir)?.path?.replace(\'\\\\\', \'/\')?.lowercase() ?: ""');
    expect(KT).toContain('relPath == cleanLower || file.name.lowercase() == cleanNameLower');
    expect(KT).toContain('val matchTemp = tempDir.walkTopDown().firstOrNull { file ->');
  });

  /**
   * Coverage lock, not a mismatch fix: the port matches the archive key **and** the bare
   * file name, and since `relPath == cleanLower` implies `basename == cleanNameLower` the
   * bare-name comparison subsumes Kotlin's relative-path one — the outcomes are identical
   * for every input, so no code change was made here (verified by disabling each branch).
   * The test exists so that a future "tidy-up" that drops the bare-name comparison (the
   * one that actually carries the case-insensitive walk) is caught.
   */
  it('a case-mismatched cover in a subdirectory is found in the OPF-directory walk', () => {
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>封面书</dc:title><dc:creator>作者</dc:creator>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="cover-img" href="Images/Cover.JPG" media-type="image/jpeg"/>
    <item id="chap1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="chap1"/></spine>
</package>`;
    const parsed = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(CONTAINER_XML),
        'OEBPS/content.opf': strToU8(opf),
        'OEBPS/text/chapter1.xhtml': strToU8(chapterXhtml()),
        // Same base name as the href, but in a directory the href does not name: only the
        // relative-path comparison (step 3) can find it.
        'OEBPS/images/cover.jpg': JPEG_800x600,
      }),
    );
    expect(parsed.coverHref).toBe('OEBPS/images/cover.jpg');
  });
});

describe('EpubParser — NCX navPoint fields are two independent selectFirst calls', () => {
  it('the Kotlin anchor is selectFirst(content)/selectFirst(navLabel) per navPoint', () => {
    expect(KT).toContain('val links=if(toc.extension.lowercase()=="ncx") doc.select("navPoint") else');
    expect(KT).toContain('val href=if(link.tagName()=="navPoint") link.selectFirst("content")?.attr("src") else link.attr("href")');
    expect(KT).toContain('val title=if(link.tagName()=="navPoint") link.selectFirst("navLabel")?.text() else link.text()');
  });

  it('<content> before <navLabel> still yields the chapter title', () => {
    const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/">
  <navMap>
    <navPoint id="n1" playOrder="1">
      <content src="text/chapter1.xhtml"/>
      <navLabel><text>卷首</text></navLabel>
    </navPoint>
  </navMap>
</ncx>`;
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>NCX 书</dc:title><dc:creator>作者</dc:creator>
  </metadata>
  <manifest>
    <item id="chap1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine><itemref idref="chap1"/></spine>
</package>`;
    const parsed = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(CONTAINER_XML),
        'OEBPS/content.opf': strToU8(opf),
        'OEBPS/toc.ncx': strToU8(ncx),
        // The chapter's own `<title>` must lose to the NCX label (Kotlin L692 returns the
        // TOC title whenever it is non-blank).
        'OEBPS/text/chapter1.xhtml': strToU8(
          '<html><head><title>来自 XHTML 的标题</title></head><body><p>正文</p></body></html>',
        ),
      }),
    );
    expect(parsed.chapters[0]?.title).toBe('卷首');
  });

  it('a navPoint whose FIRST <content> has no src is skipped, not rescued by a later one', () => {
    // `selectFirst("content").attr("src")` reads the first `<content>`, so a src-less one
    // yields "" and the entry is dropped (Kotlin L648-650). A "first <content src=…>"
    // scan would instead pick up the nested `<content src>` and invent a title Android
    // never assigns.
    const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/">
  <navMap>
    <navPoint id="n1">
      <navLabel><text>父节点</text></navLabel>
      <content/>
      <navPoint id="n2"><content src="text/chapter1.xhtml"/><navLabel><text>子节点</text></navLabel></navPoint>
    </navPoint>
  </navMap>
</ncx>`;
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>NCX 书</dc:title><dc:creator>作者</dc:creator>
  </metadata>
  <manifest>
    <item id="chap1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine><itemref idref="chap1"/></spine>
</package>`;
    const parsed = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(CONTAINER_XML),
        'OEBPS/content.opf': strToU8(opf),
        'OEBPS/toc.ncx': strToU8(ncx),
        'OEBPS/text/chapter1.xhtml': strToU8(
          '<html><head><title>来自 XHTML 的标题</title></head><body><p>正文</p></body></html>',
        ),
      }),
    );
    // The nested navPoint's own label wins for the same target, because the outer one
    // contributed no key at all.
    expect(parsed.chapters[0]?.title).toBe('子节点');
  });
});
