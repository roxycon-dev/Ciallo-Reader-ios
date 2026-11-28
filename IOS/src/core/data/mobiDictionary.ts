/**
 * `data/MobiDictionary.kt`（131 行）→ `src/core/data/mobiDictionary.ts`。
 *
 * MOBI 词典：优先走 `INDX`/`TAGX` 的 orth 索引（速度快、释义 offset 精确），
 * 索引缺失时回落到「扫 HTML 里的 `<idx:entry>` 元素」。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L8-28   `extractMobiEntries(source, emit)`                                  → `extractMobiEntries`
 *   L30-31  `OrthTag` / `OrthValue`                                             → 同名接口
 *   L33-111 `readMobiOrthIndex(parsed, raw, meta, emit)`                        → `readMobiOrthIndex`
 *   L113-118`mobiDictionaryEncoding(id)`                                        → `mobiDictionaryEncoding`
 *   L120-131`ByteBuffer.mobiVariableInt()`                                      → `mobiVariableInt`
 *
 * 三处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`recordCount` / `entryCount` 的区间断言带 `parsed.records.lastIndex - parsed.orthRecord`**
 *    （L41）：orth 索引记录的条数不能超过「orth 记录之后还剩多少条记录」——
 *    少了这个上界，损坏文件会让下面的 `subList` 抛 `IndexOutOfBounds`（不可控异常）。
 * 2. **`position(count)` 返回 `idxt`**（L58）：`count` 是「哨兵下标」，即最后一条的 end
 *    就是 `idxt` 本身（记录头之后紧跟 IDXT 表），而不是表里再读一项。
 * 3. **`byteCount` 的判定是 `bits == mask && bitCount(mask) > 1`**（L74）：
 *    单 bit 的 tag 永远按「值」读，多 bit 且**全满**才表示「后面跟一个变长整数长度」。
 *    这个分支决定 `entry.position()` 前进多少，写错就会把整条记录读歪。
 */
import { getAllElements, parseHtmlDocument } from '@core/source/zlibrary/parser/htmlDocument';
import { parseMobi } from '@core/parser/mobiParser';
import type { ParsedMobi } from '@core/parser/mobiParser';

/** L30 `private data class OrthTag(id, values, mask, separator)`。 */
export interface OrthTag {
  readonly id: number;
  readonly values: number;
  readonly mask: number;
  readonly separator: boolean;
}

/** L31 `private data class OrthValue(tag, amount, bytes)`。 */
export interface OrthValue {
  readonly tag: OrthTag;
  readonly amount: number;
  readonly bytes: boolean;
}

/** INDX 魔数 `0x494e4458`（"INDX"）。 */
export const INDX_MAGIC = 0x494e4458;
/** TAGX 魔数 `0x54414758`（"TAGX"）。 */
export const TAGX_MAGIC = 0x54414758;
/** IDXT 魔数 `0x49445854`（"IDXT"）。 */
export const IDXT_MAGIC = 0x49445854;
/** L19 的单条释义上限 `size in 1..131_072`。 */
export const MOBI_DEFINITION_LIMIT = 131_072;
/** L41 的条目上限 `entryCount in 1..1_000_000`。 */
export const MOBI_ENTRY_LIMIT = 1_000_000;

function requireMobi(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function int32(data: Uint8Array, offset: number): number {
  const view = new DataView(data.buffer, data.byteOffset + offset, 4);
  return view.getInt32(0, false);
}

function int16(data: Uint8Array, offset: number): number {
  const view = new DataView(data.buffer, data.byteOffset + offset, 2);
  return view.getInt16(0, false);
}

/** `Integer.bitCount(value)`。 */
export function bitCount(value: number): number {
  let v = value >>> 0;
  let count = 0;
  while (v !== 0) {
    v &= v - 1;
    count += 1;
  }
  return count;
}

/** `Integer.numberOfTrailingZeros(value)`。 */
export function numberOfTrailingZeros(value: number): number {
  if (value === 0) return 32;
  let v = value >>> 0;
  let zeros = 0;
  while ((v & 1) === 0) {
    v >>>= 1;
    zeros += 1;
  }
  return zeros;
}

/** `ByteBuffer` 的游标读投影。 */
class MobiCursor {
  position = 0;

  constructor(private readonly data: Uint8Array) {}

  get remaining(): number {
    return this.data.length - this.position;
  }

  get(): number {
    requireMobi(this.position < this.data.length, 'MOBI 索引读取越界');
    const value = this.data[this.position] ?? 0;
    this.position += 1;
    return value;
  }

  getBytes(count: number): Uint8Array {
    requireMobi(count >= 0 && this.position + count <= this.data.length, 'MOBI 索引读取越界');
    const out = this.data.subarray(this.position, this.position + count);
    this.position += count;
    return out;
  }

  /** L120-131 `ByteBuffer.mobiVariableInt()`。 */
  mobiVariableInt(): number {
    let value = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = this.get();
      value = (value * 128) + (byte & 127);
      if ((byte & 128) !== 0) {
        requireMobi(value <= 2147483647, 'Invalid MOBI index integer');
        return value;
      }
    }
    throw new Error('Invalid MOBI index integer');
  }
}

/** L113-118 `mobiDictionaryEncoding(id)`。 */
export function mobiDictionaryEncoding(id: number): string {
  if (id === 65001) return 'utf-8';
  if (id === 65002) return 'utf-16le';
  if (id === 1252) return 'windows-1252';
  throw new Error('Unsupported MOBI dictionary character set');
}

function decodeWith(bytes: Uint8Array, charset: string): string {
  return new TextDecoder(charset, { fatal: false }).decode(bytes);
}

/**
 * L8-28 `extractMobiEntries(source, emit)`。
 *
 * 返回书名。`parsed.encryptionType != 0 || parsed.failureReason != null` 直接抛错
 * （Kotlin 的两条 `require`）。
 */
export function extractMobiEntries(bytes: Uint8Array, emit: (word: string, definition: string) => void): string {
  const parsed = parseMobi(bytes, true);
  requireMobi(parsed !== null, 'MOBI 词典解析失败');
  const value = parsed as ParsedMobi;
  requireMobi(value.encrypted === false && value.failureReason === null, 'MOBI 词典受保护或正文损坏');
  const raw = value.dictionaryText;
  requireMobi(raw !== null, 'MOBI 词典缺少正文');
  const metadata = value.records[value.orthRecord];
  if (metadata !== undefined) {
    readMobiOrthIndex(value, raw as Uint8Array, metadata, emit);
  } else {
    const document = parseHtmlDocument(value.html ?? '');
    const elements = getAllElements(document);
    for (const node of elements) {
      if (localName(node.tagName) !== 'entry') continue;
      const headword = getAllElements(node).find((child) => localName(child.tagName) === 'orth');
      if (headword === undefined) continue;
      const attr = headword.attr('value');
      const word = attr.trim() !== '' ? attr : headword.text();
      const html = node.html();
      emit(word, html);
      for (const inflection of getAllElements(node)) {
        if (localName(inflection.tagName) !== 'iform') continue;
        const alias = inflection.attr('value');
        if (alias.trim() !== '') emit(alias, html);
      }
    }
  }
  return value.title ?? '';
}

/** `node.normalName().substringAfter(':')` —— 去掉 `idx:` 前缀。 */
function localName(tag: string): string {
  const colon = tag.indexOf(':');
  return colon < 0 ? tag : tag.slice(colon + 1);
}

/**
 * L33-111 `readMobiOrthIndex(parsed, raw, meta, emit)`。
 *
 * 逐条记录读 `INDX` 头 → `TAGX` 控制字节表 → `IDXT` 偏移表 → 每条 entry 的控制字节
 * 与变长整数，最后按 tag id（`1` = offset、`2` = size）取出释义区间。
 */
export function readMobiOrthIndex(
  parsed: ParsedMobi,
  raw: Uint8Array,
  meta: Uint8Array,
  emit: (word: string, definition: string) => void,
): void {
  requireMobi(meta.length >= 52, 'MOBI orth 索引头过短');
  requireMobi(int32(meta, 0) === INDX_MAGIC, 'MOBI orth 索引魔数不符');
  const tagStart = int32(meta, 4);
  const recordCount = int32(meta, 24);
  const entryCount = int32(meta, 36);
  const labelEncodingId = int32(meta, 28);
  const labelCharset = mobiDictionaryEncoding(labelEncodingId === -1 ? 1252 : labelEncodingId);
  const bodyCharset = mobiDictionaryEncoding(parsed.dictionaryEncoding);
  requireMobi(
    recordCount >= 1 && recordCount <= parsed.records.length - 1 - parsed.orthRecord && entryCount >= 1 && entryCount <= MOBI_ENTRY_LIMIT,
    'MOBI orth 索引记录数非法',
  );
  requireMobi(tagStart >= 52 && tagStart <= meta.length - 12, 'MOBI orth 索引 TAGX 偏移非法');
  requireMobi(int32(meta, tagStart) === TAGX_MAGIC, 'MOBI orth 索引 TAGX 魔数不符');
  const tagLength = int32(meta, tagStart + 4);
  const controlCount = int32(meta, tagStart + 8);
  requireMobi(
    tagLength >= 12 && tagLength <= meta.length - tagStart && controlCount >= 1 && controlCount <= 32 && (tagLength - 12) % 4 === 0,
    'MOBI orth 索引 TAGX 长度非法',
  );
  const tags: OrthTag[] = [];
  for (let at = tagStart + 12; at < tagStart + tagLength; at += 4) {
    tags.push({
      id: meta[at] ?? 0,
      values: meta[at + 1] ?? 0,
      mask: meta[at + 2] ?? 0,
      separator: (meta[at + 3] ?? 0) === 1,
    });
  }

  let observed = 0;
  const start = parsed.orthRecord + 1;
  const records = parsed.records.slice(start, start + recordCount);
  for (const record of records) {
    requireMobi(record.length >= 28, 'MOBI orth 记录过短');
    requireMobi(int32(record, 0) === INDX_MAGIC, 'MOBI orth 记录魔数不符');
    const idxt = int32(record, 20);
    const count = int32(record, 24);
    requireMobi(count >= 0 && count <= Math.min(entryCount - observed, Math.floor(record.length / 2)), 'MOBI orth 计数非法');
    requireMobi(
      idxt >= 28 && idxt + 4 + count * 2 <= record.length && int32(record, idxt) === IDXT_MAGIC,
      'MOBI orth IDXT 非法',
    );
    const position = (index: number): number =>
      index === count ? idxt : int16(record, idxt + 4 + index * 2) & 0xffff;
    for (let item = 0; item < count; item += 1) {
      const entryStart = position(item);
      const entryEnd = position(item + 1);
      requireMobi(entryStart >= 28 && entryStart < entryEnd && entryEnd <= idxt, 'MOBI orth 条目区间非法');
      const entry = new MobiCursor(record.subarray(entryStart, entryEnd));
      const length = entry.get();
      const word = decodeWith(entry.getBytes(length), labelCharset);
      const control = entry.getBytes(controlCount);
      let controlByte = 0;
      const values: OrthValue[] = [];
      for (const tag of tags) {
        if (tag.separator) {
          controlByte += 1;
          continue;
        }
        const mask = tag.mask;
        const bits = (control[controlByte] ?? 0) & mask;
        if (bits === 0) continue;
        const byteCount = bits === mask && bitCount(mask) > 1;
        const amount = byteCount ? entry.mobiVariableInt() : bits >>> numberOfTrailingZeros(mask);
        values.push({ tag, amount, bytes: byteCount });
      }
      let offset = -1;
      let size = 0;
      for (const value of values) {
        const valueStart = entry.position;
        let first = -1;
        if (value.bytes) {
          requireMobi(value.amount <= entry.remaining, 'MOBI orth 值越界');
          while (entry.position - valueStart < value.amount) {
            const number = entry.mobiVariableInt();
            if (first < 0) first = number;
          }
          requireMobi(entry.position - valueStart === value.amount, 'MOBI orth 值长度不符');
        } else {
          const total = value.amount * value.tag.values;
          requireMobi(total <= entry.remaining, 'MOBI orth 值越界');
          for (let index = 0; index < total; index += 1) {
            const number = entry.mobiVariableInt();
            if (index === 0) first = number;
          }
        }
        if (value.tag.id === 1) offset = first;
        else if (value.tag.id === 2) size = first;
      }
      if (
        offset >= 0 &&
        size >= 1 &&
        size <= MOBI_DEFINITION_LIMIT &&
        offset <= raw.length - size &&
        word.trim() !== ''
      ) {
        emit(word, decodeWith(raw.subarray(offset, offset + size), bodyCharset));
      }
    }
    observed += count;
  }
  requireMobi(observed === entryCount, 'MOBI orth 条目数与声明不符');
}

/** 供测试直接驱动 `mobiVariableInt` 语义（Kotlin 是 `ByteBuffer` 扩展，这里包一层）。 */
export function mobiVariableInt(bytes: Uint8Array, offset = 0): number {
  return new MobiCursor(bytes.subarray(offset)).mobiVariableInt();
}
