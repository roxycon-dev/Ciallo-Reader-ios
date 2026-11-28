/**
 * FB2 — `<binary>` / `<image>` / `<coverpage>` attribute lookups go through **jsoup**
 * (`bin.attr("id")`, `element.attr("l:href")`, `selectFirst("binary[id=…]")`), whose
 * attribute-name handling is `Attributes.getIgnoreCase`. Verified on the pinned jsoup
 * 1.18.3 that the Android build uses:
 *
 *     Jsoup.parse("<Relationships><Relationship Id='x'/></Relationships>", "", xmlParser())
 *          .selectFirst("Relationship").attr("ID")   ==  "x"
 *     Jsoup.parse("<binary id='ABC'/><binary ID='abc'/>", "", xmlParser())
 *          .select("binary[id=abc]").size()          ==  2      // value compare also ignores case
 *
 * So on Android `<binary ID="img1">` is found by `attr("id")`, `<image l:HREF="#img1">` by
 * `attr("l:href")` (jsoup lowercases nothing but compares names ignoring case), and
 * `binary[id="IMG1"]` matches `id="img1"`. A case-sensitive DOM lookup silently drops the
 * illustration and the cover — the chapter then has no `[IMG:…]` token at all.
 *
 * Kotlin anchors: Fb2Parser.kt:66-68 (`bin.attr("id")`), :98-99 (`attr("l:href")`),
 * :122-125 (`selectFirst("coverpage image")?.attr("href")` + `selectFirst("binary[id=…]")`).
 * Kotlin is read through `androidReference()`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { parseFb2 } from '@core/parser/fb2Parser';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/data/Fb2Parser.kt'),
  'utf8',
);

/** 1×1 PNG with a real IHDR, so `probeImageSize` (Android `inJustDecodeBounds`) succeeds. */
const PNG_1x1 = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

function fb2(body: string): Uint8Array {
  return new TextEncoder().encode(
    `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description><title-info><book-title>图册</book-title></title-info></description>
  <body>${body}</body>
</FictionBook>`,
  );
}

function binaryTag(idAttribute: string, id: string): string {
  const base64 = Buffer.from(PNG_1x1).toString('base64');
  return `<binary ${idAttribute}="${id}" content-type="image/png">${base64}</binary>`;
}

describe('Fb2Parser — jsoup attribute case rules (Kotlin L66-68, L98-99, L122-125)', () => {
  it('the Kotlin anchors are jsoup attr()/select() calls', () => {
    expect(KT).toContain('val binId = bin.attr("id").trim()');
    expect(KT).toContain('val reference = element.attr("l:href").ifBlank { element.attr("href") }.trimStart(\'#\')');
    expect(KT).toContain('val coverRef = doc.selectFirst("coverpage image")?.attr("href")?.trimStart(\'#\')');
    expect(KT).toContain('doc.selectFirst("binary[id=\\"$ref\\"]")');
  });

  it('`<binary ID=…>` is still an image source (attr name is ignore-case)', () => {
    const parsed = parseFb2(
      fb2(`<section><title><p>章</p></title><p>前</p><image l:href="#img1"/></section>${binaryTag('ID', 'img1')}`),
      'a.fb2',
    );
    expect(parsed.binaryImages.length).toBe(1);
    expect(parsed.binaryImages[0]?.id).toBe('img1');
    expect(parsed.chapters[0]?.content).toContain('[IMG:img1|1|1]');
  });

  it('`l:HREF` on the image element is read like `l:href`', () => {
    const parsed = parseFb2(
      fb2(`<section><title><p>章</p></title><p>前</p><image l:HREF="#img1"/></section>${binaryTag('id', 'img1')}`),
      'a.fb2',
    );
    expect(parsed.chapters[0]?.content).toContain('[IMG:img1|1|1]');
  });

  it('a cover whose href differs in case from the binary id still resolves', () => {
    // Two independent jsoup behaviours are load-bearing here:
    //   * `selectFirst("coverpage image").attr("href")` — the **plain** `href` only; jsoup's
    //     `attr()` has no namespace-prefix fallback, so a cover written `l:href="#COVER"`
    //     yields "" on Android and no cover is extracted (see the next test).
    //   * `selectFirst("binary[id=\"$ref\"]")` — `[attr=value]` compares the value ignoring
    //     case too, which is why `#COVER` finds `<binary id="cover">`.
    const base64 = Buffer.from(PNG_1x1).toString('base64');
    const bytes = new TextEncoder().encode(
      `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description><title-info><book-title>封面书</book-title></title-info></description>
  <body><section><title><p>章</p></title><p>正文</p></section></body>
  <coverpage><image href="#cover"/></coverpage>
  <binary id="COVER" content-type="image/png">${base64}</binary>
</FictionBook>`,
    );
    const parsed = parseFb2(bytes, 'b.fb2');
    expect(parsed.cover).not.toBeNull();
    expect(parsed.cover?.ext).toBe('png');
  });

  it('a cover declared only as `l:href` is NOT picked up (attr has no prefix fallback)', () => {
    // `element.attr("l:href").ifBlank { element.attr("href") }` is the INLINE-image path
    // (Kotlin L98-99); the cover path (L122) reads `attr("href")` alone. Reproducing that
    // asymmetry matters: "improving" it would give iOS a cover Android never shows.
    const base64 = Buffer.from(PNG_1x1).toString('base64');
    const bytes = new TextEncoder().encode(
      `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description><title-info><book-title>封面书</book-title></title-info></description>
  <body><section><title><p>章</p></title><p>正文</p></section></body>
  <coverpage><image l:href="#cover"/></coverpage>
  <binary id="cover" content-type="image/png">${base64}</binary>
</FictionBook>`,
    );
    expect(parseFb2(bytes, 'c.fb2').cover).toBeNull();
  });
});
