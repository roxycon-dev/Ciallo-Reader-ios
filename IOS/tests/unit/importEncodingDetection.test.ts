/**
 * Encoding detection across the import routes — one table, every parser.
 *
 * Android detects the charset in **four** different places, each with its own sample size
 * and its own fallback, and the routes disagree on purpose:
 *
 *   · `MarkupBookImporter.kt:26`  `CharsetSniffer.detect(bytes.copyOf(min(size, 262_144)),
 *                                 size <= 262_144)` — 256 KiB sample, then `String(bytes, charset)`
 *   · `BookRepository.kt` `detectCharset` — 256 KiB sample, BOM first, then the same sniffer
 *   · `EpubParser.kt:590-618`     BOM → declared `encoding=`/`charset=` → `CharsetSniffer.detect(bytes)`
 *                                 (whole buffer), any failure → `EPUB 文本编码无法识别：<name>`
 *   · `Fb2Parser.kt:161-191`      declared `encoding=` → BOM → UTF-8-if-clean → GBK
 *   · `MobiParser.kt` `decodeMobiText`  `textEncoding` 1252 / 65001 / 65002 / else UTF-8→GBK
 *
 * The trap these tests exist for: Android reads a **256 KiB** sample in `detectCharset`, while
 * `CharsetSniffer.detect` re-slices anything wider to **64 KiB**. So the 256 KiB read only
 * ever feeds the `complete` flag, and `decodeTextWithCharsetDetection` — the plain-text
 * route's spelling — is *equivalent*, not merely close. The table pins that equivalence on
 * all three size bands, so a future rewrite of either side has to keep it deliberately.
 */
import { readFileSync } from 'node:fs';
import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';

import { decodeMarkupBytes, MARKUP_SNIFF_LIMIT } from '@core/data/markupBookImporter';
import { decodeFb2Text } from '@core/parser/fb2Parser';
import { decodeWithCharset, detect } from '@core/parser/charsetSniffer';
import { parseEpubFromZip } from '@core/parser/epubParser';
import { zipSync } from 'fflate';

import { androidReference } from '../helpers/androidReference';

function kt(relative: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/${relative}`), 'utf8');
}

const BOOK_REPOSITORY_KT = kt('data/BookRepository.kt');

/** GBK bytes for `第二章` — used wherever a non-UTF-8 stretch is needed. */
const GBK_CHAPTER = new Uint8Array([0xb5, 0xda, 0xb6, 0xfe, 0xd5, 0xc2]);
/** GBK bytes for `中文正文` (six characters' worth of double-byte sequences). */
const GBK_BODY = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4, 0xd5, 0xfd, 0xce, 0xc4]);

const GBK_DECODER = new TextDecoder('gbk');
const UTF8_DECODER = new TextDecoder('utf-8');

describe('BookRepository.kt detectCharset — the 1 MiB sample is the contract（1.6.11）', () => {
  it('the Kotlin sample size and the `complete` flag are what the port reproduces', () => {
    // 1.6.11：256 KiB → 1 MiB（`ByteArray(1 shl 20)`），且改成循环读满。
    expect(BOOK_REPOSITORY_KT).toContain('val buffer = ByteArray(1 shl 20)');
    expect(BOOK_REPOSITORY_KT).toContain('while (bytesRead < buffer.size)');
    expect(BOOK_REPOSITORY_KT).toContain('if (bytesRead <= 0) return java.nio.charset.StandardCharsets.UTF_8');
    expect(BOOK_REPOSITORY_KT).toContain('CharsetSniffer.detect(data, bytesRead < buffer.size)');
    // 1.6.11 **删掉了** BOM 分支 —— 注释原文：`CharsetSniffer owns BOM, UTF-16/UTF-32, UTF-8
    // and legacy encoding decisions.` 所以这里断言「BOM 判定不再重复出现在 BookRepository」。
    expect(BOOK_REPOSITORY_KT).toContain('CharsetSniffer owns BOM');
    expect(BOOK_REPOSITORY_KT).not.toContain('data[0] == 0xEF.toByte()');
  });

  it('the same first-1 MiB window resolves identically for a short file', () => {
    const gbk = concat([GBK_CHAPTER, strToU8('\n'), GBK_BODY]);
    // Whole buffer is under the sample limit, so both agree…
    expect(detect(gbk)).toBe('gb18030');
    expect(GBK_DECODER.decode(gbk)).toContain('第二章');
  });

  it('1 MiB 窗口比旧的 64 KiB 窗口更宽：正文在 64 KiB 之后仍能被看见', () => {
    // 这条替代了旧版的「64 KiB 窗口」断言。旧测试的前提（detect 内部再切 64 KiB）
    // 在 1.6.11 已不成立 —— `SAMPLE_LIMIT = 1 shl 20`。
    //
    // 但**注意**：1.6.11 还引入了 ASCII 快路（`highBytes <= 8 && asciiRatio >= 0.97`
    // → windows-1252）。所以「64 KiB ASCII 前缀 + 一小段 GBK」这类样本现在会被判成
    // windows-1252，而不是 gb18030 —— 这是上游为「长 ASCII 前言 + GBK 正文」这类真实
    // 文件做的取舍：**高位字节太少时就是不该猜中文**。要用足够长的 GBK 正文才算中文。
    const longGbkBody = new Uint8Array(2048);
    for (let i = 0; i < longGbkBody.length; i += 2) {
      longGbkBody[i] = 0xd6; // 「中」
      longGbkBody[i + 1] = 0xd0;
    }
    const gbkLate = concat([new Uint8Array(64 * 1024).fill(0x41), strToU8('\n'), longGbkBody]);
    // 高位字节远超 8 个 → 不走 ASCII 快路 → GBK 有足够证据胜出
    expect(detect(gbkLate, false)).toBe('gb18030');
    // 而只有极小一段 GBK 时，1.6.11 明确判成西欧文本（上游取舍，不是 bug）。
    // 用 `complete = true`：`complete = false` 时尾部的畸形字节会被当成「还没结束」
    // 而放行 UTF-8（Kotlin `decoder.decode(…, endOfInput = false)` 的语义）——
    // 真实调用点 `BookRepository` 传的是 `bytesRead < buffer.size`，短文件即为 true。
    const tinyGbkLate = concat([new Uint8Array(64 * 1024).fill(0x41), strToU8('\n'), GBK_CHAPTER]);
    expect(detect(tinyGbkLate, true)).toBe('windows-1252');
  });

  it('`decodeTextWithCharsetDetection` and `detect(sample, complete)` agree on every size band', () => {
    // Android 区分的三个尺寸带，逐带比较两种写法。相等性是 `localBookImport` 依赖的性质。
    //
    // 1.6.11 把采样窗口从 256 KiB 提到 **1 MiB**（`SAMPLE_LIMIT = 1 shl 20`），
    // 所以这里的带边界与 `complete` 判据都跟着改成 1 MiB；否则「256 KiB 全 ASCII 的
    // 样本 + 256 KiB 之后的 GBK」这类输入会让两条路径给出不同答案（测试原本就靠这个
    // 边界活着，窗口一改就假红）。
    const MIB = 1 << 20;
    const bands: Uint8Array[] = [
      concat([strToU8('第一章\n正文')]),                              // 远小于 1 MiB
      concat([new Uint8Array(70_000).fill(0x41), strToU8('\n尾')]),  // 64 KiB – 1 MiB
      concat([new Uint8Array(MIB + 64 * 1024).fill(0x41), GBK_BODY]), // ≥ 1 MiB
    ];
    for (const bytes of bands) {
      const complete = bytes.length < MIB;
      const sample = bytes.subarray(0, Math.min(bytes.length, MIB));
      const androidCharset = detect(sample, complete);
      expect(androidCharset).toBe(detect(bytes));
      expect(decodeWithCharset(bytes, androidCharset)).toBe(decodeWithCharset(bytes, detect(bytes)));
    }
  });

  it('BOM wins in every route because `detect` checks it before anything else', () => {
    const bomUtf8 = concat([new Uint8Array([0xef, 0xbb, 0xbf]), strToU8('中文')]);
    expect(detect(bomUtf8)).toBe('utf-8');
    const bomUtf16le = concat([new Uint8Array([0xff, 0xfe]), new Uint8Array([0x2d, 0x4e])]);
    expect(detect(bomUtf16le)).toBe('utf-16le');
    const bomUtf16be = concat([new Uint8Array([0xfe, 0xff]), new Uint8Array([0x4e, 0x2d])]);
    expect(detect(bomUtf16be)).toBe('utf-16be');
  });
});

describe('MarkupBookImporter.kt L26-27 — sniff a 256 KiB sample, decode the whole file', () => {
  const KT = kt('data/MarkupBookImporter.kt');

  it('the Kotlin call shape is the one the port makes', () => {
    expect(KT).toContain('CharsetSniffer.detect(bytes.copyOf(minOf(bytes.size, 262_144)), bytes.size <= 262_144)');
    expect(MARKUP_SNIFF_LIMIT).toBe(262_144);
  });

  it('a UTF-8 BOM is stripped after decoding (L27 removePrefix)', () => {
    const withBom = concat([new Uint8Array([0xef, 0xbb, 0xbf]), strToU8('# 章\n\n正文')]);
    expect(decodeMarkupBytes(withBom).startsWith('# 章')).toBe(true);
  });

  it('a GBK Markdown file decodes as GBK, not as U+FFFD', () => {
    const gbk = concat([GBK_CHAPTER, strToU8('\n\n'), GBK_BODY]);
    const text = decodeMarkupBytes(gbk);
    expect(text).toContain('第二章');
    expect(text).toContain('中文正文');
    expect(text).not.toContain('\uFFFD');
  });

  it('a file much larger than the sample still decodes fully with the sampled charset', () => {
    // 300 KiB of ASCII keeps the sniffer on UTF-8 (`complete = false`), and the tail that
    // lies past the sample must still come back verbatim — not truncated, not dropped.
    const head = new Uint8Array(300 * 1024).fill(0x41);
    const tail = strToU8('\n尾行');
    const bytes = concat([head, tail]);
    const text = decodeMarkupBytes(bytes);
    expect(text.length).toBe(head.length + 1 + 2);
    expect(text.endsWith('尾行')).toBe(true);
  });
});

describe('EpubParser.kt L590-618 — BOM → declared encoding → sniffer', () => {
  const KT = kt('data/EpubParser.kt');

  it('the Kotlin order and the failure message are reproduced', () => {
    expect(KT).toContain('(?:xml.*encoding|charset)\\s*=\\s*["\']?([a-zA-Z0-9_-]+)["\']?');
    expect(KT).toContain('String(bytes, CharsetSniffer.detect(bytes))');
    expect(KT).toContain('EPUB 文本编码无法识别：');
  });

  it('an XHTML chapter declaring gb18030 decodes with GB18030, not UTF-8', () => {
    const container = `<?xml version="1.0"?><container><rootfiles>` +
      `<rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
    const opf = `<?xml version="1.0" encoding="UTF-8"?><package><metadata>` +
      `<dc:title>编码</dc:title></metadata><manifest>` +
      `<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest>` +
      `<spine><itemref idref="c1"/></spine></package>`;
    const gbkBody = concat([GBK_BODY]);
    const xhtmlBytes = concat([
      strToU8('<?xml version="1.0" encoding="GB18030"?><html><body><p>'),
      gbkBody,
      strToU8('</p></body></html>'),
    ]);
    const book = parseEpubFromZip(
      zipSync({
        mimetype: strToU8('application/epub+zip'),
        'META-INF/container.xml': strToU8(container),
        'content.opf': strToU8(opf),
        'c1.xhtml': xhtmlBytes,
      }),
    );
    expect(book.chapters[0]?.content).toContain('中文正文');
  });
});

describe('Fb2Parser.kt L161-191 — declared encoding first, then BOM, then UTF-8/GBK', () => {
  const KT = kt('data/Fb2Parser.kt');

  it('the Kotlin decision order is the ported one', () => {
    // L164-167: `Regex("""<\?xml[^>]*encoding=["']([a-zA-Z0-9_-]+)["']""", RegexOption.IGNORE_CASE)`.
    expect(KT).toContain('encoding=["\']([a-zA-Z0-9_-]+)["\']');
    expect(KT).toContain('encMatch?.groupValues?.get(1)?.let { name ->');
    expect(KT).toContain('return String(bytes, Charset.forName(name))');
    expect(KT).toContain('bytes[0] == 0xEF.toByte()');
    expect(KT).toContain('Charset.forName("GBK")');
  });

  it('an FB2 declaring windows-1251 decodes through the declared label', () => {
    const bytes = concat([
      strToU8('<?xml version="1.0" encoding="windows-1251"?><FictionBook><body><section><p>'),
      new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), // "Привет" in cp1251
      strToU8('</p></section></body></FictionBook>'),
    ]);
    expect(decodeFb2Text(bytes)).toContain('Привет');
  });

  it('an FB2 with no declaration that is clean UTF-8 stays UTF-8', () => {
    const bytes = strToU8('<FictionBook><body><section><p>仓央嘉措</p></section></body></FictionBook>');
    expect(decodeFb2Text(bytes)).toContain('仓央嘉措');
  });

  it('an FB2 with no declaration and broken UTF-8 falls back to GBK', () => {
    const bytes = concat([
      strToU8('<FictionBook><body><section><p>'),
      GBK_BODY,
      strToU8('</p></section></body></FictionBook>'),
    ]);
    const text = decodeFb2Text(bytes);
    expect(text).toContain('中文正文');
    expect(text).not.toContain('\uFFFD');
  });

  it('a UTF-8 BOM is honoured when the declaration is absent', () => {
    const bytes = concat([
      new Uint8Array([0xef, 0xbb, 0xbf]),
      strToU8('<FictionBook><body><section><p>序章</p></section></body></FictionBook>'),
    ]);
    expect(decodeFb2Text(bytes)).toContain('序章');
  });
});

describe('decodeWithCharset — a non-fatal decode, like Kotlin String(bytes, charset)', () => {
  it('undecodable bytes become U+FFFD instead of throwing', () => {
    expect(() => decodeWithCharset(new Uint8Array([0xff, 0xfe, 0xfd]), 'utf-16le')).not.toThrow();
    expect(UTF8_DECODER.decode(new Uint8Array([0xff]))).toBe('\uFFFD');
  });
});

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
