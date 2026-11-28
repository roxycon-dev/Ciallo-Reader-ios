/**
 * EPUB — the two places where Kotlin reaches the archive through **jsoup** rather than
 * through its namespace-unaware `XmlPullParser`, and where jsoup's real case rules decide
 * whether a book imports at all:
 *
 *   EpubParser.kt:56-60  `Jsoup.parse(encryption.readText(), "", xmlParser())` then
 *                        `document.select("EncryptionMethod").all { node.attr("Algorithm") in … }`
 *   EpubParser.kt:147-153  `.rels`-style attribute reads via jsoup `attr(...)`
 *
 * jsoup's `Evaluator.Tag` compares `normalName()` (lowercased) and `Attributes.get()` is
 * `getIgnoreCase`, so **both the tag name and the attribute name are case-insensitive**
 * (and `[attr=value]` compares the value case-insensitively too). Verified against the
 * pinned jsoup 1.18.3 from the Android build's Gradle cache:
 *
 *     Jsoup.parse("<encryption><encryptionmethod/></encryption>", "", xmlParser())
 *          .select("EncryptionMethod").size()  == 1
 *     …selectFirst("Relationship").attr("ID") == the value of `Id=…`
 *
 * The previous port matched `/<EncryptionMethod\b[^>]*>/g` exactly and looked the
 * attribute up exactly, so a lowercase `<encryptionmethod algorithm="aes256-cbc">` slipped
 * through the DRM gate and an `ALGORITHM=`/`algorithm=` spelling of an *allowed* algorithm
 * was read as `""` — which is not in the allow-list, i.e. a legitimate book was rejected as
 * DRM. Both directions are pinned below against EpubParser.kt read through
 * `androidReference()`.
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

const OPF_XML = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>加密书</dc:title>
    <dc:creator>作者</dc:creator>
  </metadata>
  <manifest>
    <item id="chap1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine>
    <itemref idref="chap1"/>
  </spine>
</package>`;

const CHAPTER1_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第一章</title></head>
<body><h1>第一章</h1><p>正文</p></body>
</html>`;

/** Kotlin L58 — the two algorithms the DRM gate lets through. */
const ALLOWED = 'http://www.idpf.org/2008/embedding';
const FORBIDDEN = 'http://www.w3.org/2001/04/xmlenc#aes256-cbc';

function build(extra: Record<string, Uint8Array>): Uint8Array {
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(CONTAINER_XML),
    'OEBPS/content.opf': strToU8(OPF_XML),
    'OEBPS/chapter1.xhtml': strToU8(CHAPTER1_XHTML),
    ...extra,
  });
}

function encryptionXml(methodTag: string, algorithmAttribute: string, algorithm: string): Uint8Array {
  return strToU8(`<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <EncryptedData>
    <${methodTag} ${algorithmAttribute}="${algorithm}"/>
  </EncryptedData>
</encryption>`);
}

describe('EpubParser — DRM gate uses jsoup case rules (Kotlin L56-60)', () => {
  it('the Kotlin anchor is a jsoup select + attr, i.e. case-insensitive on both sides', () => {
    expect(KT).toContain('val encryption=File(tempDir,"META-INF/encryption.xml")');
    expect(KT).toContain('org.jsoup.Jsoup.parse(encryption.readText(),"",org.jsoup.parser.Parser.xmlParser())');
    expect(KT).toContain('document.select("EncryptionMethod").all { node ->');
    expect(KT).toContain('node.attr("Algorithm") in setOf(');
    expect(KT).toContain('"http://www.idpf.org/2008/embedding","http://ns.adobe.com/pdf/enc#RC"');
    expect(KT).toContain('"EPUB 正文受 DRM 加密，无法导入"');
  });

  it('an allowed algorithm in ANY attribute/tag case still imports', () => {
    const variants: Array<[string, string]> = [
      ['EncryptionMethod', 'Algorithm'],
      ['EncryptionMethod', 'algorithm'],
      ['EncryptionMethod', 'ALGORITHM'],
      ['encryptionmethod', 'Algorithm'],
      ['ENCRYPTIONMETHOD', 'ALGORITHM'],
    ];
    for (const [tag, attribute] of variants) {
      const parsed = parseEpubFromZip(
        build({ 'META-INF/encryption.xml': encryptionXml(tag, attribute, ALLOWED) }),
      );
      expect(parsed.chapters.length, `${tag} ${attribute}`).toBe(1);
    }
  });

  it('a forbidden algorithm in ANY attribute/tag case is still rejected', () => {
    const variants: Array<[string, string]> = [
      ['EncryptionMethod', 'Algorithm'],
      ['EncryptionMethod', 'algorithm'],
      ['encryptionmethod', 'algorithm'],
      ['encryptionmethod', 'ALGORITHM'],
    ];
    for (const [tag, attribute] of variants) {
      expect(
        () =>
          parseEpubFromZip(
            build({ 'META-INF/encryption.xml': encryptionXml(tag, attribute, FORBIDDEN) }),
          ),
        `${tag} ${attribute}`,
      ).toThrow('EPUB 正文受 DRM 加密，无法导入');
    }
  });

  it('a method element with no Algorithm attribute is DRM (attr → "" ∉ allow-list)', () => {
    expect(() =>
      parseEpubFromZip(
        build({
          'META-INF/encryption.xml': strToU8(
            '<encryption><EncryptionMethod /></encryption>',
          ),
        }),
      ),
    ).toThrow('EPUB 正文受 DRM 加密，无法导入');
  });

  it('a NON-method element spelled like a method is not a false positive', () => {
    // `<EncryptionMethodX>` must not be read as `<EncryptionMethod …>` — the tag match has
    // to be anchored at a word boundary, or every book with an unrelated
    // `<…Method…>` element would be rejected as DRM.
    const parsed = parseEpubFromZip(
      build({
        'META-INF/encryption.xml': strToU8(
          `<encryption><EncryptionMethodExtra Algorithm="${FORBIDDEN}"/></encryption>`,
        ),
      }),
    );
    expect(parsed.chapters.length).toBe(1);
  });
});
