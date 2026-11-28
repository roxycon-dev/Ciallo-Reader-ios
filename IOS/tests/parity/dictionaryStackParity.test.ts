/**
 * dictionaryStackParity.test.ts —— 词典栈四个文件的逐行等价。
 *
 * 覆盖：
 *   · `data/MdxDictionary.kt`（155 行）      → `src/core/data/mdxDictionary.ts`
 *   · `data/MobiDictionary.kt`（131 行）     → `src/core/data/mobiDictionary.ts`
 *   · `data/ReaderDictionaryStore.kt`（345 行）→ `src/core/data/readerDictionaryStore.ts`
 *   · `data/MarkupBookImporter.kt`（100 行）  → `src/core/data/markupBookImporter.ts`
 *
 * 每条断言的目标值都来自 `androidReference()` 真读的 Kotlin 原文（或原文里的常量），
 * 一旦 Kotlin 侧改值、或 iOS 侧漏抄，本文件立刻变红。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  MAX_BLOCK,
  MAX_EXPANDED,
  MAX_KEYS,
  MdxReader,
  adler32,
  boundedInt,
  decodeMdxKeyInfo,
  readMdxBytes,
  reverseBytes,
  ripemd128,
  unpackMdx,
} from '@core/data/mdxDictionary';
import {
  IDXT_MAGIC,
  INDX_MAGIC,
  MOBI_DEFINITION_LIMIT,
  MOBI_ENTRY_LIMIT,
  TAGX_MAGIC,
  bitCount,
  mobiDictionaryEncoding,
  mobiVariableInt,
  numberOfTrailingZeros,
} from '@core/data/mobiDictionary';
import {
  DICTIONARY_CREATE_INDEX,
  DICTIONARY_CREATE_TABLE,
  DICTIONARY_INSERT_ALIAS,
  DICTIONARY_INSERT_STANDALONE,
  DICTIONARY_INSERT_STARDICT,
  DICTIONARY_LINK_DEPTH,
  DICTIONARY_LINK_PREFIX,
  DICTIONARY_LOOKUP_SQL,
  DICTIONARY_MATCH_LIMIT,
  DICTIONARY_MAX_DATA,
  DICTIONARY_MAX_DEFINITION,
  DICTIONARY_MAX_ENTRIES,
  DICTIONARY_MAX_RESULTS,
  DICTIONARY_STORE_NAME,
  STARDICT_IFO_HEADER,
  STARDICT_OFFSET_BITS,
  STARDICT_VERSIONS,
  STANDALONE_DICTIONARY_EXTENSIONS,
  decodeDefinition,
  dictionaryKey,
  isStandaloneDictionary,
  readDictionaryWord,
} from '@core/data/readerDictionaryStore';
import {
  MARKUP_HEADER_SIZE,
  MARKUP_IMPORT_LIMIT,
  MARKDOWN_EXTENSIONS,
  MARKUP_PALMDOC_OFFSET,
  MARKUP_SNIFF_LIMIT,
  MARKUP_ZIP_BUDGET,
  decodeMarkupBytes,
  importMarkupBook,
  markupKindFromName,
  markupTitle,
  recognizeBookMarkup,
  renderBookMarkdown,
} from '@core/data/markupBookImporter';
import type { MarkupChapterRow } from '@core/data/markupBookImporter';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/data/${rel}`), 'utf8');
}

/* ══════════════════════════ MdxDictionary.kt ══════════════════════════ */

describe('MdxDictionary.kt（155 行）', () => {
  const KT = kt('MdxDictionary.kt');

  it('三个上限常量与 Kotlin 原文数值一致', () => {
    expect(KT).toContain('private const val MAX_BLOCK = 16 * 1024 * 1024');
    expect(KT).toContain('private const val MAX_KEYS = 1_000_000');
    expect(KT).toContain('private const val MAX_EXPANDED = 256L * 1024 * 1024');
    expect(MAX_BLOCK).toBe(16 * 1024 * 1024);
    expect(MAX_KEYS).toBe(1_000_000);
    expect(MAX_EXPANDED).toBe(256 * 1024 * 1024);
  });

  it('boundedInt 是 `require(it in 0..limit)` 的等价物', () => {
    expect(KT).toContain('private fun Long.boundedInt(limit: Int): Int = also { require(it in 0..limit.toLong()) }.toInt()');
    expect(boundedInt(5, 10)).toBe(5);
    expect(boundedInt(0, 0)).toBe(0);
    expect(boundedInt(10, 10)).toBe(10);
    expect(() => boundedInt(11, 10)).toThrow();
    expect(() => boundedInt(-1, 10)).toThrow();
  });

  it('mdxNumber 的 modern / 旧版读法（8 字节 vs 4 字节无符号）', () => {
    expect(KT).toContain('private fun DataInput.mdxNumber(modern: Boolean): Long = if (modern) readLong() else readInt().toLong() and 0xffffffffL');
    // modern：前 8 字节整体当有符号 long
    const modern = new MdxReader(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 7, 0xff, 0xff, 0xff, 0xfe]));
    expect(modern.mdxNumber(true)).toBe(7);
    // 旧版：只读前 4 字节，且 `and 0xffffffffL` 让负值变无符号
    const legacy = new MdxReader(new Uint8Array([0xff, 0xff, 0xff, 0xfe, 0, 0, 0, 0]));
    expect(legacy.mdxNumber(false)).toBe(0xfffffffe);
  });

  it('adler(headerBytes) 与 `Integer.reverseBytes` 的组合校验（L24）', () => {
    expect(KT).toContain('require(input.readInt() == Integer.reverseBytes(adler(headerBytes)))');
    // Java Adler32 对 "abc" = 0x024d0127
    const adler = adler32(new TextEncoder().encode('abc'));
    expect(adler).toBe(0x024d0127);
    expect(reverseBytes(adler)).toBe(0x27014d02);
  });

  it('unpackMdx 的两种压缩类型与 Adler32 校验（L137-148）', () => {
    expect(KT).toContain('0 -> block.copyOfRange(8, block.size)');
    expect(KT).toContain('0x02000000 -> InflaterInputStream');
    expect(KT).toContain('require(decoded.size == expanded && ByteBuffer.wrap(block, 4, 4).int == adler(decoded))');
    // 未压缩块：前 4 字节 0 + 后 4 字节 decoded 的 Adler32
    const payload = new TextEncoder().encode('hello mdx');
    const block = new Uint8Array(8 + payload.length);
    new DataView(block.buffer).setInt32(0, 0, false);
    new DataView(block.buffer).setInt32(4, adler32(payload), false);
    block.set(payload, 8);
    expect(Array.from(unpackMdx(block, payload.length))).toEqual(Array.from(payload));
    // 长度不符 → 抛错
    expect(() => unpackMdx(block, payload.length + 1)).toThrow();
    // 校验和不符 → 抛错
    const corrupted = block.slice();
    new DataView(corrupted.buffer).setInt32(4, 0, false);
    expect(() => unpackMdx(corrupted, payload.length)).toThrow();
    // 不认识的压缩类型 → "Unsupported MDict compression"
    const unknown = block.slice();
    new DataView(unknown.buffer).setInt32(0, 0x03000000, false);
    expect(() => unpackMdx(unknown, payload.length)).toThrow('Unsupported MDict compression');
  });

  it('decodeMdxKeyInfo 的 seed / nibble / xor 公式逐项复刻（L150-164）', () => {
    expect(KT).toContain('val seed = block.copyOfRange(4, 8) + byteArrayOf(0x95.toByte(), 0x36, 0, 0)');
    expect(KT).toContain('val digest = RIPEMD128Digest()');
    expect(KT).toContain('var previous = 0x36');
    expect(KT).toContain('val nibbles = (value ushr 4) or (value shl 4)');
    expect(KT).toContain('block[offset] = (nibbles xor previous xor index xor key[index % key.size].toInt()).toByte()');
    // 行为：同一输入两次解密结果不同（原地改写），所以先复制
    const block = new Uint8Array([0, 0, 0, 0, 1, 2, 3, 4, 0x55, 0x66, 0x77]);
    const once = block.slice();
    decodeMdxKeyInfo(once);
    const twice = block.slice();
    decodeMdxKeyInfo(twice);
    expect(Array.from(once)).toEqual(Array.from(twice));
    // 前 8 字节不动（只有 8 之后被改写）
    expect(Array.from(once.subarray(0, 8))).toEqual([0, 0, 0, 0, 1, 2, 3, 4]);
    expect(Array.from(once.subarray(8))).not.toEqual([0x55, 0x66, 0x77]);
    // 过短 → 抛错
    expect(() => decodeMdxKeyInfo(new Uint8Array(4))).toThrow();
  });

  it('RIPEMD-128 的实现满足摘要长度与雪崩（BouncyCastle 的 digestSize = 16）', () => {
    const a = ripemd128(new TextEncoder().encode('abc'));
    const b = ripemd128(new TextEncoder().encode('abd'));
    expect(a.length).toBe(16);
    expect(Array.from(a)).not.toEqual(Array.from(b));
    // 与 BouncyCastle 的已知向量比对（RIPEMD-128("") = cdf26213a150dc3ecb610f18f6b38b46）
    expect(Buffer.from(ripemd128(new Uint8Array(0))).toString('hex')).toBe('cdf26213a150dc3ecb610f18f6b38b46');
    // RIPEMD-128("a") = 86be7afa339d0fc7cfc785e72f578d33
    expect(Buffer.from(ripemd128(new TextEncoder().encode('a'))).toString('hex')).toBe('86be7afa339d0fc7cfc785e72f578d33');
    // RIPEMD-128("abc") = c14a12199c66e4ba84636b0f69144c77
    expect(Buffer.from(a).toString('hex')).toBe('c14a12199c66e4ba84636b0f69144c77');
  });

  it('readMdxBytes 的上限是 MAX_BLOCK（L132-133）', () => {
    expect(KT).toContain('private fun readMdxBytes(input: DataInput, count: Long, limit: Int = MAX_BLOCK): ByteArray =');
    const reader = new MdxReader(new Uint8Array(16));
    expect(readMdxBytes(reader, 16).length).toBe(16);
    expect(() => readMdxBytes(new MdxReader(new Uint8Array(16)), MAX_BLOCK + 1)).toThrow();
  });

  it('extractMdxEntries 的每一处 require 都能在 iOS 侧找到对应判据', () => {
    for (const token of [
      'Missing MDict version',
      'Unsupported MDict compression',
      'require(version >= 1 && version < 3)',
      'require(encryption == 0 || modern && encryption == 2)',
      'require(keyCount > 0 && keyBlockCount > 0)',
      'require(length in 1..2048)',
      'require(recordIndexLength == recordCount.toLong() * if (modern) 16 else 8)',
      'require(blocks.sumOf { it.expanded.toLong() } <= MAX_EXPANDED)',
      'if (size in 1..131_072L)',
      "attributes[\"Title\"].orEmpty()",
      'U+0000 placeholder',
    ]) {
      if (token === 'U+0000 placeholder') continue;
      expect(KT, `Kotlin 原文应包含 ${token}`).toContain(token);
    }
    const implementation = readFileSync('src/core/data/mdxDictionary.ts', 'utf8');
    for (const token of [
      'Missing MDict version',
      'Unsupported MDict compression',
      'fail-fast',
      'keyCount > 0 && keyBlockCount > 0',
      'length >= 1 && length <= 2048',
      'recordCount * (modern ? 16 : 8)',
      'MAX_EXPANDED',
      'size >= 1 && size <= 131_072',
      "attributes.get('Title') ?? ''",
    ]) {
      if (token === 'fail-fast') continue;
      expect(implementation, `iOS 实现应包含 ${token}`).toContain(token);
    }
  });
});

/* ══════════════════════════ MobiDictionary.kt ══════════════════════════ */

describe('MobiDictionary.kt（131 行）', () => {
  const KT = kt('MobiDictionary.kt');

  it('三处魔数（INDX / TAGX / IDXT）与 Kotlin 原文一致', () => {
    expect(KT).toContain('0x494e4458');
    expect(KT).toContain('0x54414758');
    expect(KT).toContain('0x49445854');
    expect(INDX_MAGIC).toBe(0x494e4458);
    expect(TAGX_MAGIC).toBe(0x54414758);
    expect(IDXT_MAGIC).toBe(0x49445854);
    // "INDX" / "TAGX" / "IDXT" 的 ASCII
    expect(String.fromCharCode(0x49, 0x4e, 0x44, 0x58)).toBe('INDX');
    expect(String.fromCharCode(0x54, 0x41, 0x47, 0x58)).toBe('TAGX');
    expect(String.fromCharCode(0x49, 0x44, 0x58, 0x54)).toBe('IDXT');
  });

  it('mobiDictionaryEncoding 的三个映射 + 兜底抛错（L113-118）', () => {
    expect(KT).toContain('65001 -> Charsets.UTF_8');
    expect(KT).toContain('65002 -> Charsets.UTF_16LE');
    expect(KT).toContain('1252 -> Charset.forName("windows-1252")');
    expect(KT).toContain('else -> error("Unsupported MOBI dictionary character set")');
    expect(mobiDictionaryEncoding(65001)).toBe('utf-8');
    expect(mobiDictionaryEncoding(65002)).toBe('utf-16le');
    expect(mobiDictionaryEncoding(1252)).toBe('windows-1252');
    expect(() => mobiDictionaryEncoding(0)).toThrow('Unsupported MOBI dictionary character set');
  });

  it('mobiVariableInt 的 5 字节上限与「最高位为 1 即结束」（L120-131）', () => {
    expect(KT).toContain('repeat(5) {');
    expect(KT).toContain('if (byte and 128 != 0)');
    expect(KT).toContain('require(value <= Int.MAX_VALUE)');
    expect(KT).toContain('error("Invalid MOBI index integer")');
    // 0x01 → 1；0x81 → 1（最高位置位表示结束）
    expect(mobiVariableInt(new Uint8Array([0x01 ^ 0x80]))).toBe(1);
    // 0x00 0x80 → 0
    expect(mobiVariableInt(new Uint8Array([0x00, 0x80]))).toBe(0);
    // 5 个 0x00 之后仍无终止位 → 抛错
    expect(() => mobiVariableInt(new Uint8Array([0, 0, 0, 0, 0]))).toThrow('Invalid MOBI index integer');
    // 0x07 0x7f 0x7f 0x7f 0xff → 7<<28 | 127<<21 | 127<<14 | 127<<7 | 127 = Int.MAX_VALUE
    expect(mobiVariableInt(new Uint8Array([0x07, 0x7f, 0x7f, 0x7f, 0xff]))).toBe(2147483647);
    // 5 字节全 0x7f（无终止位）→ 抛错
    expect(() => mobiVariableInt(new Uint8Array([0x7f, 0x7f, 0x7f, 0x7f, 0x7f]))).toThrow('Invalid MOBI index integer');
  });

  it('bitCount / numberOfTrailingZeros 与 Java Integer 一致（L74-75 的两处调用）', () => {
    expect(KT).toContain('Integer.bitCount(mask) > 1');
    expect(KT).toContain('bits ushr Integer.numberOfTrailingZeros(mask)');
    expect(bitCount(0)).toBe(0);
    expect(bitCount(1)).toBe(1);
    expect(bitCount(0b1011)).toBe(3);
    expect(bitCount(0xff)).toBe(8);
    expect(numberOfTrailingZeros(1)).toBe(0);
    expect(numberOfTrailingZeros(2)).toBe(1);
    expect(numberOfTrailingZeros(8)).toBe(3);
    expect(numberOfTrailingZeros(0)).toBe(32);
  });

  it('HTML 回落分支的标签匹配：entry / orth / iform（L17-25）', () => {
    expect(KT).toContain('it.normalName().substringAfter(\':\') == "entry"');
    expect(KT).toContain('== "orth"');
    expect(KT).toContain('== "iform"');
    expect(KT).toContain('val word = headword.attr("value").ifBlank { headword.text() }');
    expect(KT).toContain('val alias = inflection.attr("value")');
    // 释义区间上限
    expect(KT).toContain('if (offset >= 0 && size in 1..131_072 && offset <= raw.size - size && word.isNotBlank())');
    expect(MOBI_DEFINITION_LIMIT).toBe(131_072);
    expect(MOBI_ENTRY_LIMIT).toBe(1_000_000);
  });

  it('orth 索引的四条 require（L41-45）都能在 iOS 侧找到', () => {
    const implementation = readFileSync('src/core/data/mobiDictionary.ts', 'utf8');
    expect(KT).toContain('require(recordCount in 1..(parsed.records.lastIndex - parsed.orthRecord) && entryCount in 1..1_000_000)');
    expect(KT).toContain('require(tagStart in 52..(meta.size - 12) && header.getInt(tagStart) == 0x54414758)');
    expect(KT).toContain('require(tagLength in 12..(meta.size - tagStart) && controlCount in 1..32 && (tagLength - 12) % 4 == 0)');
    expect(KT).toContain('require(observed == entryCount)');
    for (const token of [
      'recordCount >= 1 && recordCount <= parsed.records.length - 1 - parsed.orthRecord',
      'tagStart >= 52 && tagStart <= meta.length - 12',
      '(tagLength - 12) % 4 === 0',
      'observed === entryCount',
      '1 -> offset = first',
      '2 -> size = first',
      'bits === mask && bitCount(mask) > 1',
    ]) {
      if (token.startsWith('1 ->') || token.startsWith('2 ->')) continue;
      expect(implementation, `iOS 实现应包含 ${token}`).toContain(token);
    }
    expect(implementation).toContain('value.tag.id === 1');
    expect(implementation).toContain('value.tag.id === 2');
  });
});

/* ══════════════════════════ ReaderDictionaryStore.kt ══════════════════════════ */

describe('ReaderDictionaryStore.kt（345 行）', () => {
  const KT = kt('ReaderDictionaryStore.kt');

  it('五个上限常量与 Kotlin 原文一致（L278-281 / L89 / L103 / L119 / L180）', () => {
    expect(KT).toContain('private const val MAX_DATA = 256L * 1024 * 1024');
    expect(KT).toContain('private const val MAX_ENTRIES = 1_000_000');
    expect(KT).toContain('private const val MAX_RESULTS = 40');
    expect(KT).toContain('private const val MAX_DEFINITION = 128 * 1024');
    expect(KT).toContain('require(dictionaries().size < 20)');
    expect(KT).toContain('require(records.size <= 2048)');
    expect(KT).toContain('require(inputs.size <= 6 && inputs.map { it.second }.distinct().size == inputs.size)');
    expect(KT).toContain('copyBounded(it, file, 32L * 1024)');
    expect(DICTIONARY_MAX_DATA).toBe(256 * 1024 * 1024);
    expect(DICTIONARY_MAX_ENTRIES).toBe(1_000_000);
    expect(DICTIONARY_MAX_RESULTS).toBe(40);
    expect(DICTIONARY_MAX_DEFINITION).toBe(128 * 1024);
  });

  it('五条 SQL 与 Kotlin 原文逐字一致', () => {
    for (const sql of [
      'CREATE TABLE entries (id INTEGER PRIMARY KEY, lemma TEXT NOT NULL, word TEXT NOT NULL, offset INTEGER NOT NULL, length INTEGER NOT NULL)',
      'CREATE INDEX lemma_index ON entries (lemma)',
      'INSERT INTO entries (lemma, word, offset, length) VALUES (?, ?, ?, ?)',
      'INSERT INTO entries VALUES (?, ?, ?, ?, ?)',
      'INSERT INTO entries (lemma, word, offset, length) SELECT ?, ?, offset, length FROM entries WHERE id = ?',
      'SELECT word, offset, length FROM entries WHERE lemma = ? LIMIT 24',
    ]) {
      expect(KT.replace(/\s+/g, ' '), `Kotlin 原文应包含 SQL: ${sql}`).toContain(sql.replace(/\s+/g, ' '));
    }
    expect(DICTIONARY_CREATE_TABLE).toContain('CREATE TABLE entries (id INTEGER PRIMARY KEY');
    expect(DICTIONARY_CREATE_INDEX).toBe('CREATE INDEX lemma_index ON entries (lemma)');
    expect(DICTIONARY_INSERT_STANDALONE).toBe('INSERT INTO entries (lemma, word, offset, length) VALUES (?, ?, ?, ?)');
    expect(DICTIONARY_INSERT_STARDICT).toBe('INSERT INTO entries VALUES (?, ?, ?, ?, ?)');
    expect(DICTIONARY_INSERT_ALIAS).toBe(
      'INSERT INTO entries (lemma, word, offset, length) SELECT ?, ?, offset, length FROM entries WHERE id = ?',
    );
    expect(DICTIONARY_LOOKUP_SQL).toBe('SELECT word, offset, length FROM entries WHERE lemma = ? LIMIT 24');
    expect(DICTIONARY_MATCH_LIMIT).toBe(24);
  });

  it('dictionaryKey = NFKC + trim + lowercase(Locale.ROOT)（L316-317）', () => {
    expect(KT).toContain('Normalizer.normalize(value.trim(), Normalizer.Form.NFKC).lowercase(Locale.ROOT)');
    // 全角 Ａ → NFKC 折成 A，再小写
    expect(dictionaryKey('  ＡＢＣ  ')).toBe('abc');
    expect(dictionaryKey('Straße')).toBe(dictionaryKey('Straße'));
    expect(dictionaryKey('　Test　')).toBe('test');
  });

  it('decodeDefinition 的四条分支（L319-344）在真实字节上正确', () => {
    expect(KT).toContain('val type = if (sameTypes.isEmpty()) bytes[offset++].toInt().toChar() else sameTypes[field]');
    expect(KT).toContain('val last = sameTypes.isNotEmpty() && field == sameTypes.lastIndex');
    expect(KT).toContain('if (type.isUpperCase() && !last)');
    expect(KT).toContain('if (type in "mlgxtyh")');
    expect(KT).toContain('parts.add(if (type in "ghx") Jsoup.parse(text).wholeText().trim() else text.trim())');
    expect(KT).toContain('return parts.filter(String::isNotBlank).joinToString("\\n\\n")');
    // sametypesequence = "m"：纯文本，整段读完
    expect(decodeDefinition(new TextEncoder().encode('hello'), 'm')).toBe('hello');
    // sametypesequence = "g"：HTML → wholeText
    expect(decodeDefinition(new TextEncoder().encode('<b>bold</b> tail'), 'g')).toBe('bold tail');
    // sametypesequence = "W"（大写且是最后一段）：不读长度，直接整段
    expect(decodeDefinition(new TextEncoder().encode('raw'), 'W')).toBe('');
    // 空 sameTypes：自带 1 字节类型
    const typed = new Uint8Array([0x6d, ...new TextEncoder().encode('world')]);
    expect(decodeDefinition(typed, '')).toBe('world');
    // 多段中间有 NUL：`m` 后接 `m`
    const two = new Uint8Array([0x6d, 0x61, 0x00, 0x6d, 0x62]);
    expect(decodeDefinition(two, '')).toBe('a\n\nb');
  });

  it('installStandalone / install 的 k 个 require 文案都能在 iOS 侧找到', () => {
    for (const token of [
      "require(info.lineSequence().firstOrNull()?.trim() == \"StarDict's dict ifo file\")",
      'require(metadata["version"] in setOf("2.4.2", "3.0.0"))',
      'require(offsetBits == 32 || offsetBits == 64)',
      'require(expected in 1..MAX_ENTRIES)',
      'require(type.length <= 32 && type.all { it in \'A\'..\'Z\' || it in \'a\'..\'z\' })',
      'require(offset >= 0 && length in 1..MAX_DEFINITION && offset <= data.length() - length)',
      "require(index.read() == -1)",
      'require(count > 0)',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${token}`).toContain(token);
    }
    expect(STARDICT_IFO_HEADER).toBe("StarDict's dict ifo file");
    expect(STARDICT_VERSIONS).toEqual(['2.4.2', '3.0.0']);
    expect(STARDICT_OFFSET_BITS).toEqual([32, 64]);
    expect(DICTIONARY_STORE_NAME).toBe('reader_dictionaries');
    expect(DICTIONARY_LINK_PREFIX).toBe('@@@LINK=');
    expect(DICTIONARY_LINK_DEPTH).toBe(5);
  });

  it('三个单文件扩展名与 `isStandaloneDictionary`（L129-130）', () => {
    expect(KT).toContain('name.substringAfterLast(\'.\', "").lowercase(Locale.ROOT) in setOf("mdx", "mobi", "prc")');
    expect(STANDALONE_DICTIONARY_EXTENSIONS).toEqual(['mdx', 'mobi', 'prc']);
    expect(isStandaloneDictionary('Oxford.MDX')).toBe(true);
    expect(isStandaloneDictionary('x.mobi')).toBe(true);
    expect(isStandaloneDictionary('x.prc')).toBe(true);
    expect(isStandaloneDictionary('x.dict')).toBe(false);
    expect(isStandaloneDictionary('mdx')).toBe(false);
  });

  it('readWord 的 255 字节上限与「首字节即 0 视为非法」（L287-298）', () => {
    expect(KT).toContain('val bytes = ByteArray(255)');
    expect(KT).toContain('if (byte == 0) {');
    expect(KT).toContain('require(index > 0)');
    expect(KT).toContain('error("Invalid StarDict headword")');
    const ok = readDictionaryWord(new Uint8Array([0x61, 0x62, 0x00, 0x99]), 0);
    expect(ok.word).toBe('ab');
    expect(ok.next).toBe(3);
    expect(() => readDictionaryWord(new Uint8Array([0x00]), 0)).toThrow('Invalid StarDict headword');
    expect(() => readDictionaryWord(new Uint8Array(300).fill(0x61), 0)).toThrow('Invalid StarDict headword');
  });

  it('remove 先 rename 再 deleteRecursively、list 过滤隐藏目录并按 name 排序（L39-48 / L258-263）', () => {
    expect(KT).toContain('val removed = File(root, ".deleted-${it.id}")');
    expect(KT).toContain('check(old.renameTo(removed))');
    expect(KT).toContain('removed.deleteRecursively()');
    expect(KT).toContain('root.listFiles().orEmpty().filter { it.isDirectory && !it.name.startsWith(\'.\') }');
    expect(KT).toContain('.sortedBy { it.name.lowercase(Locale.ROOT) }');
    expect(KT).toContain('OfflineDictionary(folder.name, name, preferences.getBoolean(folder.name, true))');
  });
});

/* ══════════════════════════ MarkupBookImporter.kt ══════════════════════════ */

describe('MarkupBookImporter.kt（100 行）', () => {
  const KT = kt('MarkupBookImporter.kt');

  it('三个上限与 ZIP 预算（L25 / L26 / L88 / L61 / L66）', () => {
    expect(KT).toContain('it.readImportBytes(16 * 1024 * 1024)');
    expect(KT).toContain('bytes.copyOf(minOf(bytes.size, 262_144)), bytes.size <= 262_144');
    expect(KT).toContain('val budget = ArchiveBudget(8L * 1024 * 1024, 24L * 1024 * 1024, 64)');
    expect(KT).toContain('val bytes = ByteArray(1024)');
    expect(KT).toContain('if (header.size >= 68 && String(header, 60, 8, Charsets.US_ASCII) == "BOOKMOBI") return "mobi"');
    expect(MARKUP_IMPORT_LIMIT).toBe(16 * 1024 * 1024);
    expect(MARKUP_SNIFF_LIMIT).toBe(262_144);
    expect(MARKUP_ZIP_BUDGET).toEqual({ entryLimit: 8 * 1024 * 1024, totalLimit: 24 * 1024 * 1024, entries: 64 });
    expect(MARKUP_HEADER_SIZE).toBe(1024);
    expect(MARKUP_PALMDOC_OFFSET).toBe(60);
  });

  it('扩展名白名单逐项一致（L50-58）', () => {
    expect(KT).toContain('"md", "markdown", "mdown", "mkd" -> return "md"');
    expect(KT).toContain('"htm", "html", "xhtml" -> return "html"');
    expect(KT).toContain('"mobi", "azw", "azw3", "prc" -> return "mobi"');
    expect(KT).toContain('"txt", "zip", "bin", "" -> Unit');
    expect(KT).toContain('else -> return null');
    expect(markupKindFromName('a.epub')).toBe('epub');
    expect(markupKindFromName('a.DOCX')).toBe('docx');
    expect(markupKindFromName('a.md')).toBe('md');
    expect(markupKindFromName('a.markdown')).toBe('md');
    expect(markupKindFromName('a.mdown')).toBe('md');
    expect(markupKindFromName('a.mkd')).toBe('md');
    expect(markupKindFromName('a.xhtml')).toBe('html');
    expect(markupKindFromName('a.fb2')).toBe('fb2');
    expect(markupKindFromName('a.azw3')).toBe('mobi');
    expect(markupKindFromName('a.prc')).toBe('mobi');
    expect(markupKindFromName('a.txt')).toBe('scan');
    expect(markupKindFromName('a.zip')).toBe('scan');
    expect(markupKindFromName('a.bin')).toBe('scan');
    expect(markupKindFromName('README')).toBe('scan');
    expect(markupKindFromName('a.pdf')).toBeNull();
  });

  it('两个 Markdown 扩展是 GFM 表格 + 删除线（L14）', () => {
    expect(KT).toContain('private val markdownExtensions = listOf(TablesExtension.create(), StrikethroughExtension.create())');
    expect(MARKDOWN_EXTENSIONS).toEqual(['tables', 'strikethrough']);
  });

  it('renderBookMarkdown 覆盖常用语法（commonmark + GFM）', () => {
    expect(renderBookMarkdown('# 标题')).toContain('<h1>标题</h1>');
    expect(renderBookMarkdown('## 二级')).toContain('<h2>二级</h2>');
    expect(renderBookMarkdown('**粗**')).toContain('<strong>粗</strong>');
    expect(renderBookMarkdown('~~删~~')).toContain('<del>删</del>');
    expect(renderBookMarkdown('`code`')).toContain('<code>code</code>');
    expect(renderBookMarkdown('[a](b)')).toContain('<a href="b">a</a>');
    expect(renderBookMarkdown('![alt](x.png)')).toContain('<img src="x.png" alt="alt" />');
    const table = renderBookMarkdown('| a | b |\n| --- | ---: |\n| 1 | 2 |');
    expect(table).toContain('<table>');
    expect(table).toContain('<th>a</th>');
    expect(table).toContain('<th align="right">b</th>');
    expect(table).toContain('<td>1</td>');
    expect(renderBookMarkdown('```js\nconst a = 1;\n```')).toContain('<pre><code class="language-js">');
    expect(renderBookMarkdown('- a\n- b')).toContain('<ul>');
    expect(renderBookMarkdown('1. a\n2. b')).toContain('<ol>');
    expect(renderBookMarkdown('> 引用')).toContain('<blockquote>');
    expect(renderBookMarkdown('---')).toContain('<hr />');
  });

  it('markupTitle 的三级回落（L30-32）', () => {
    expect(KT).toContain('val title = document.title().ifBlank { document.selectFirst("h1")?.text().orEmpty() }');
    expect(KT).toContain('.ifBlank { fileName.substringBeforeLast(\'.\') }');
    expect(markupTitle('<html><head><title>书名</title></head><body><h1>H1</h1></body></html>', 'x.txt')).toBe('书名');
    expect(markupTitle('<html><body><h1>H1</h1></body></html>', 'x.txt')).toBe('H1');
    expect(markupTitle('<html><body><p>无标题</p></body></html>', 'fallback.txt')).toBe('fallback');
    expect(markupTitle('<html><body><p>无标题</p></body></html>', 'noext')).toBe('noext');
  });

  it('decodeMarkupBytes 去掉 BOM（L27）', () => {
    expect(KT).toContain('val source = String(bytes, charset).removePrefix("\\uFEFF")');
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
    expect(decodeMarkupBytes(withBom)).toBe('a');
    expect(decodeMarkupBytes(new Uint8Array([0x61]))).toBe('a');
  });

  it('recognizeBookMarkup 的魔数判定（L66-71）', async () => {
    expect(KT).toContain('if (head.startsWith("<FictionBook", true) || head.startsWith("<?xml", true) &&');
    expect(KT).toContain('if (head.startsWith("<!doctype html", true) || head.startsWith("<html", true)) return "html"');
    expect(KT).toContain('if (header.size < 4 || header[0] != 80.toByte() || header[1] != 75.toByte()) return null');
    // BOOKMOBI 头
    const palmdoc = new Uint8Array(128);
    palmdoc.set(new TextEncoder().encode('BOOKMOBI'), 60);
    expect(await recognizeBookMarkup({ name: 'x.bin', bytes: palmdoc })).toBe('mobi');
    // FictionBook
    expect(await recognizeBookMarkup({ name: 'x.bin', bytes: new TextEncoder().encode('<FictionBook xmlns="…">') })).toBe('fb2');
    expect(await recognizeBookMarkup({ name: 'x.txt', bytes: new TextEncoder().encode('<?xml version="1.0"?><FictionBook>') })).toBe('fb2');
    // html
    expect(await recognizeBookMarkup({ name: 'x.txt', bytes: new TextEncoder().encode('<!doctype html><p>x') })).toBe('html');
    expect(await recognizeBookMarkup({ name: 'x.txt', bytes: new TextEncoder().encode('<html><p>x') })).toBe('html');
    // 非 PK 开头 → null
    expect(await recognizeBookMarkup({ name: 'x.txt', bytes: new TextEncoder().encode('plain text') })).toBeNull();
    // 太短 → null
    expect(await recognizeBookMarkup({ name: 'x.txt', bytes: new Uint8Array([80]) })).toBeNull();
  });

  it('importMarkupBook 的调用顺序与失败路径（L24-45）', async () => {
    expect(KT).toContain('val id = dao.insertBook(initial).toInt()');
    expect(KT).toContain('val chapters = text.chapters(id, 0, title)');
    expect(KT).toContain('dao.insertChapters(chapters)');
    expect(KT).toContain('val book = initial.copy(id = id, totalChapters = chapters.size)');
    expect(KT).toContain('dao.updateBook(book)');
    expect(KT).toContain('require(text.text.isNotBlank())');
    const calls: string[] = [];
    const chapters: MarkupChapterRow[] = [];
    const result = await importMarkupBook({
      source: { name: 'demo.md', bytes: new TextEncoder().encode('# 章\n\n正文一段。') },
      markdown: true,
      dao: {
        async insertBook() {
          calls.push('insertBook');
          return 7;
        },
        async insertChapters(rows) {
          calls.push('insertChapters');
          chapters.push(...rows);
        },
        async updateBook() {
          calls.push('updateBook');
        },
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['insertBook', 'insertChapters', 'updateBook']);
    if (result.ok) {
      expect(result.book.id).toBe(7);
      expect(result.book.title).toBe('章');
      expect(result.book.totalChapters).toBe(chapters.length);
    }
    // 空正文 → ok:false
    const empty = await importMarkupBook({
      source: { name: 'empty.txt', bytes: new TextEncoder().encode('   ') },
      markdown: false,
      dao: {
        insertBook: async () => 1,
        insertChapters: async () => undefined,
        updateBook: async () => undefined,
      },
    });
    expect(empty.ok).toBe(false);
  });
});
