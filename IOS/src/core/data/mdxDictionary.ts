/**
 * `data/MdxDictionary.kt`（155 行）→ `src/core/data/mdxDictionary.ts`。
 *
 * MDict（`.mdx`）离线词典解析：读头 → 校验 Adler32 → 解 key block 索引 → 解 record block
 * 到临时文件 → 按 offset 区间把释义发回调用方。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L15-19  `MAX_BLOCK` / `MAX_KEYS` / `MAX_EXPANDED` / `MdxKey` / `MdxBlock` → 同名常量与接口
 *   L21-121 `extractMdxEntries(source, temporary, emit)`                       → `extractMdxEntries`
 *   L123    `Long.boundedInt(limit)`                                          → `boundedInt`
 *   L124    `DataInput.mdxNumber(modern)`                                     → `MdxReader.mdxNumber`
 *   L125-126`DataInput.mdxBlock(modern)`                                      → `MdxReader.mdxBlock`
 *   L128-130`DataInputStream.skipFully(size)`                                 → `MdxReader.skipFully`
 *   L132-133`readMdxBytes(input, count, limit)`                               → `readMdxBytes`
 *   L135    `adler(bytes)`                                                    → `adler32`
 *   L137-148`unpackMdx(block, expanded)`                                      → `unpackMdx`
 *   L150-164`decodeMdxKeyInfo(block)`                                         → `decodeMdxKeyInfo`
 *
 * 四处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`MdxKey.offset` 的单调性被断言**（L78 `require(offset in lastOffset..MAX_EXPANDED)`）：
 *    MDX 的 key 索引按 offset 升序，一旦回退说明文件损坏 —— 这里保留断言（抛错而不是跳过）。
 * 2. **`unpackMdx` 校验的是「尾部 4 字节的 Adler32」**（L146
 *    `ByteBuffer.wrap(block, 4, 4).int == adler(decoded)`）：前 4 字节是压缩类型
 *    （`0` 未压缩 / `0x02000000` deflate），第 5-8 字节是解压后长度的 Adler32。
 * 3. **`decodeMdxKeyInfo` 的 seed 是「第 5-8 字节 + 0x95 0x36 0x00 0x00」**（L152），
 *    不是整个头；nibble 交换后 xor `previous`（**原值**，不是交换后的值）、`index` 与
 *    `key[index % key.length]`，三者都在 L161 的同一个表达式里，顺序无关但 `previous`
 *    必须取 `value`（原字节）。
 * 4. **`recordIndexLength == recordCount * (modern ? 16 : 8)`**（L96）：modern 每条 16 字节
 *    （compressed + expanded 各 8），旧版每条 8 字节（各 4）。这条不成立就直接抛错。
 */
import { inflateSync } from 'fflate';

/** L15 `private const val MAX_BLOCK = 16 * 1024 * 1024`。 */
export const MAX_BLOCK = 16 * 1024 * 1024;
/** L16 `private const val MAX_KEYS = 1_000_000`。 */
export const MAX_KEYS = 1_000_000;
/** L17 `private const val MAX_EXPANDED = 256L * 1024 * 1024`。 */
export const MAX_EXPANDED = 256 * 1024 * 1024;

/** L18 `private data class MdxKey(word, offset)`。 */
export interface MdxKey {
  readonly word: string;
  readonly offset: number;
}

/** L19 `private data class MdxBlock(compressed, expanded)`。 */
export interface MdxBlock {
  readonly compressed: number;
  readonly expanded: number;
}

/** Kotlin `require(condition)`：不成立即抛错（文案与 Kotlin 的失败点一一对应）。 */
function requireMdx(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** L123 `Long.boundedInt(limit)`。 */
export function boundedInt(value: number, limit: number): number {
  requireMdx(value >= 0 && value <= limit, `MDX 数值越界：${String(value)} > ${String(limit)}`);
  return value;
}

/** `java.io.RandomAccessFile` 的字节读投影（大端，与 Kotlin `readInt` / `readLong` 一致）。 */
export class MdxReader {
  private position = 0;

  constructor(private readonly bytes: Uint8Array) {}

  /** `filePointer`。 */
  get filePointer(): number {
    return this.position;
  }

  /** `length()`。 */
  get length(): number {
    return this.bytes.length;
  }

  /** `seek(long)`。 */
  seek(position: number): void {
    requireMdx(position >= 0 && position <= this.bytes.length, 'MDX 读取越界');
    this.position = position;
  }

  /** `readInt()`（大端有符号）。 */
  readInt(): number {
    this.need(4);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.position, 4);
    this.position += 4;
    return view.getInt32(0, false);
  }

  /** `readLong()`（大端有符号；MDX 里的 offset < 2^53，安全）。 */
  readLong(): number {
    this.need(8);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.position, 8);
    this.position += 8;
    return Number(view.getBigInt64(0, false));
  }

  /** `readUnsignedShort()`。 */
  readUnsignedShort(): number {
    this.need(2);
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.position, 2);
    this.position += 2;
    return view.getUint16(0, false);
  }

  /** `readUnsignedByte()`；EOF 返回 `-1`（Kotlin `DataInput.read()` 的语义）。 */
  readByteOrMinusOne(): number {
    if (this.position >= this.bytes.length) return -1;
    const value = this.bytes[this.position] ?? 0;
    this.position += 1;
    return value;
  }

  /** `skipBytes(size)` —— 返回实际跳过数。 */
  skipBytes(size: number): number {
    const actual = Math.min(size, this.bytes.length - this.position);
    this.position += actual;
    return actual;
  }

  /** L128-130 `skipFully(size)`。 */
  skipFully(size: number): void {
    requireMdx(this.skipBytes(size) === size, 'MDX 跳过字节失败');
  }

  /** `readFully(dst, off, len)`。 */
  readFully(length: number): Uint8Array {
    this.need(length);
    const out = this.bytes.subarray(this.position, this.position + length);
    this.position += length;
    return out;
  }

  /** L124 `DataInput.mdxNumber(modern)`：modern 读 8 字节，旧版读 4 字节无符号。 */
  mdxNumber(modern: boolean): number {
    if (modern) return this.readLong();
    return this.readInt() >>> 0;
  }

  /** L125-126 `DataInput.mdxBlock(modern)`。 */
  mdxBlock(modern: boolean): MdxBlock {
    return {
      compressed: boundedInt(this.mdxNumber(modern), MAX_BLOCK),
      expanded: boundedInt(this.mdxNumber(modern), MAX_BLOCK),
    };
  }

  private need(count: number): void {
    requireMdx(this.position + count <= this.bytes.length, 'MDX 读取越界');
  }
}

/** L132-133 `readMdxBytes(input, count, limit = MAX_BLOCK)`。 */
export function readMdxBytes(input: MdxReader, count: number, limit: number = MAX_BLOCK): Uint8Array {
  return input.readFully(boundedInt(count, limit));
}

/** L135 `adler(bytes) = Adler32().apply { update(bytes) }.value.toInt()`（32 位有符号）。 */
export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) | 0;
}

function readIntAt(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  return view.getInt32(0, false);
}

/**
 * L137-148 `unpackMdx(block, expanded)`。
 *
 * 前 4 字节压缩类型（`0` 原样 / `0x02000000` deflate），第 5-8 字节是 Adler32。
 */
export function unpackMdx(block: Uint8Array, expanded: number): Uint8Array {
  requireMdx(block.length >= 8, 'MDX 数据块过短');
  const kind = readIntAt(block, 0);
  let decoded: Uint8Array;
  if (kind === 0) {
    decoded = block.slice(8);
  } else if (kind === 0x02000000) {
    decoded = inflateSync(block.subarray(8));
  } else {
    throw new Error('Unsupported MDict compression');
  }
  const declared = expanded < 1 ? 1 : expanded;
  requireMdx(decoded.length === expanded, `MDX 解压长度不符：${String(decoded.length)} != ${String(declared)}`);
  requireMdx(readIntAt(block, 4) === adler32(decoded), 'MDX 校验和不符');
  return decoded;
}

/* ══════════════════ RIPEMD-128（BouncyCastle `RIPEMD128Digest`） ══════════════════ */

const RMD_R = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
  3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
  1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
] as const;

const RMD_RP = [
  5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
  6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
  15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
  8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
] as const;

const RMD_S = [
  11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
  7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
  11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
  11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
] as const;

const RMD_SP = [
  8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
  9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
  9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
  15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
] as const;

function rotl(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) | 0;
}

function rmdF(x: number, y: number, z: number): number {
  return (x ^ y ^ z) | 0;
}
function rmdG(x: number, y: number, z: number): number {
  return ((x & y) | (~x & z)) | 0;
}
function rmdH(x: number, y: number, z: number): number {
  return ((x | ~y) ^ z) | 0;
}
function rmdI(x: number, y: number, z: number): number {
  return ((x & z) | (y & ~z)) | 0;
}

const RMD_K = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc] as const;
const RMD_KP = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x00000000] as const;

function rmdCompress(state: Uint32Array, block: Uint8Array, offset: number): void {
  const x = new Uint32Array(16);
  const view = new DataView(block.buffer, block.byteOffset + offset, 64);
  for (let i = 0; i < 16; i += 1) x[i] = view.getUint32(i * 4, true);

  let al = state[0] ?? 0, bl = state[1] ?? 0, cl = state[2] ?? 0, dl = state[3] ?? 0;
  let ar = al, br = bl, cr = cl, dr = dl;

  // RIPEMD-128：左链用 F/G/H/I，右链用 I/H/G/F，四条 16 步并行，**没有**轮间交换。
  for (let round = 0; round < 4; round += 1) {
    for (let j = 0; j < 16; j += 1) {
      const index = round * 16 + j;
      const kl = RMD_K[round] ?? 0;
      const kr = RMD_KP[round] ?? 0;
      const f =
        round === 0 ? rmdF(bl, cl, dl) : round === 1 ? rmdG(bl, cl, dl) : round === 2 ? rmdH(bl, cl, dl) : rmdI(bl, cl, dl);
      const fp =
        round === 0 ? rmdI(br, cr, dr) : round === 1 ? rmdH(br, cr, dr) : round === 2 ? rmdG(br, cr, dr) : rmdF(br, cr, dr);
      const tl = (al + f + (x[RMD_R[index] ?? 0] ?? 0) + kl) | 0;
      al = dl;
      dl = cl;
      cl = bl;
      bl = rotl(tl, RMD_S[index] ?? 0);
      const tr = (ar + fp + (x[RMD_RP[index] ?? 0] ?? 0) + kr) | 0;
      ar = dr;
      dr = cr;
      cr = br;
      br = rotl(tr, RMD_SP[index] ?? 0);
    }
    // RIPEMD-128 四条 16 步并行、**轮间不交换**（与 RIPEMD-160 的五轮双链不同）
  }

  // 参考实现（rmd128.c）的合并：
  //   `T = h1 + cl + dr; h1 = h2 + dl + ar; h2 = h3 + al + br; h3 = h0 + bl + cr; h0 = T`
  const h0 = state[0] ?? 0;
  const h1 = state[1] ?? 0;
  const h2 = state[2] ?? 0;
  const h3 = state[3] ?? 0;
  const tmp = (h1 + cl + dr) | 0;
  state[1] = (h2 + dl + ar) | 0;
  state[2] = (h3 + al + br) | 0;
  state[3] = (h0 + bl + cr) | 0;
  state[0] = tmp;
}

/**
 * RIPEMD-128（16 字节摘要）。BouncyCastle `RIPEMD128Digest` 的等价实现。
 *
 * MDX 只用它做 key info 的解密种子，所以这里只要「同一输入 → 同一输出」，
 * 不做流式 API。
 */
export function ripemd128(input: Uint8Array): Uint8Array {
  const state = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
  const padded = new Uint8Array(((input.length + 8) >>> 6) * 64 + 64);
  padded.set(input);
  padded[input.length] = 0x80;
  const bitLength = input.length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bitLength >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bitLength / 0x100000000), true);
  for (let offset = 0; offset < padded.length; offset += 64) rmdCompress(state, padded, offset);
  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 4; i += 1) outView.setUint32(i * 4, state[i] ?? 0, true);
  return out;
}

/**
 * L150-164 `decodeMdxKeyInfo(block)` —— 就地解出 key info（原地改写 `block`）。
 *
 * seed = `block[4..8] + 0x95 0x36 0x00 0x00`；`value = block[offset]`，
 * `nibbles = (value >>> 4) | (value << 4)`，写回 `nibbles ^ previous ^ index ^ key[index % len]`。
 */
export function decodeMdxKeyInfo(block: Uint8Array): void {
  requireMdx(block.length >= 8, 'MDX key info 过短');
  const seed = new Uint8Array(8);
  seed.set(block.subarray(4, 8), 0);
  seed[4] = 0x95;
  seed[5] = 0x36;
  seed[6] = 0;
  seed[7] = 0;
  const key = ripemd128(seed);
  let previous = 0x36;
  for (let offset = 8; offset < block.length; offset += 1) {
    const index = offset - 8;
    const value = block[offset] ?? 0;
    const nibbles = ((value >>> 4) | (value << 4)) & 0xff;
    const keyByte = key[index % key.length] ?? 0;
    block[offset] = (nibbles ^ previous ^ (index & 0xff) ^ keyByte) & 0xff;
    previous = value;
  }
}

/** `extractMdxEntries` 需要的宿主：源文件字节 + 临时文件写入 + 读出区间。 */
export interface MdxSource {
  readonly bytes: Uint8Array;
}

/** 临时文件（Kotlin `File temporary`）的写 / 读投影。 */
export interface MdxTemporaryFile {
  write(bytes: Uint8Array): void;
  /** `RandomAccessFile(temporary, "r").length()`。 */
  length(): number;
  /** `records.seek(start)` + `readMdxBytes(records, size, 131_072)`。 */
  read(start: number, size: number): Uint8Array;
}

function decodeText(bytes: Uint8Array, charset: string): string {
  const label = charset === 'UTF-16LE' ? 'utf-16le' : charset === 'utf-16be' ? 'utf-16be' : charset;
  return new TextDecoder(label, { fatal: false }).decode(bytes);
}

/** Kotlin `String.trim(vararg chars)` / `trimEnd(vararg chars)`（不用正则，避免控制字符。） */
function trimChars(value: string, chars: ReadonlySet<string>): string {
  let start = 0;
  let end = value.length;
  while (start < end && chars.has(value.charAt(start))) start += 1;
  while (end > start && chars.has(value.charAt(end - 1))) end -= 1;
  return value.slice(start, end);
}

function parseAttributes(header: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern = /([\w-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(header)) !== null) {
    attributes.set(match[1] ?? '', unescapeHtml(match[2] ?? ''));
  }
  return attributes;
}

/** `org.jsoup.parser.Parser.unescapeEntities(value, true)` 的子集（头属性里的实体）。 */
function unescapeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * L21-121 `extractMdxEntries(source, temporary, emit)`。
 *
 * 返回 `Title` 属性（可能为空串）。`emit(word, definition)` 对同一 offset 的多条 key 各调一次。
 */
export function extractMdxEntries(
  source: MdxSource,
  temporary: MdxTemporaryFile,
  emit: (word: string, definition: string) => void,
): string {
  const input = new MdxReader(source.bytes);
  const headerBytes = readMdxBytes(input, input.readInt(), 256 * 1024);
  requireMdx(input.readInt() === (reverseBytes(adler32(headerBytes)) | 0), 'MDX 头校验和不符');
  const header = trimChars(decodeText(headerBytes, 'UTF-16LE'), new Set(['\u0000', '\ufeff']));
  const attributes = parseAttributes(header);
  const versionText = attributes.get('GeneratedByEngineVersion');
  const version = versionText === undefined ? Number.NaN : Number.parseFloat(versionText);
  requireMdx(Number.isFinite(version), 'Missing MDict version');
  requireMdx(version >= 1 && version < 3, 'Unsupported MDict version');
  const modern = version >= 2;
  const encryptionText = attributes.get('Encrypted');
  const encryption =
    encryptionText === undefined
      ? 0
      : encryptionText.toLowerCase() === 'no'
        ? 0
        : (Number.parseInt(encryptionText, 10) || 1);
  requireMdx(encryption === 0 || (modern && encryption === 2), 'Unsupported MDict encryption');
  const encoding = (attributes.get('Encoding') ?? '').toUpperCase();
  const charset =
    encoding === 'UTF-16' || encoding === 'UTF-16LE'
      ? 'UTF-16LE'
      : encoding === 'GB2312' || encoding === 'GBK'
        ? 'gb18030'
        : encoding === ''
          ? 'utf-8'
          : encoding;
  const wide = charset === 'UTF-16LE' || charset === 'UTF-16BE';

  const headerStart = input.filePointer;
  const keyBlockCount = boundedInt(input.mdxNumber(modern), MAX_KEYS);
  const keyCount = boundedInt(input.mdxNumber(modern), MAX_KEYS);
  requireMdx(keyCount > 0 && keyBlockCount > 0, 'MDX key 数量非法');
  const keyInfoSize = modern ? boundedInt(input.mdxNumber(true), MAX_BLOCK) : 0;
  const keyInfoCompressed = input.mdxNumber(modern);
  const keyDataLength = input.mdxNumber(modern);
  if (modern) {
    const expected = input.readInt();
    input.seek(headerStart);
    const checksumHeader = readMdxBytes(input, 40);
    requireMdx(adler32(checksumHeader) === expected, 'MDX 索引校验和不符');
    input.skipBytes(4);
  }
  const indexBytes = readMdxBytes(input, keyInfoCompressed);
  if (encryption === 2) decodeMdxKeyInfo(indexBytes);
  const keyInfo = modern ? unpackMdx(indexBytes, keyInfoSize) : indexBytes;

  const index = new MdxReader(keyInfo);
  const keyBlocks: MdxBlock[] = [];
  for (let i = 0; i < keyBlockCount; i += 1) {
    index.mdxNumber(modern);
    for (let repeat = 0; repeat < 2; repeat += 1) {
      const count = modern ? index.readUnsignedShort() + 1 : index.readByteOrMinusOne();
      requireMdx(count >= 0, 'MDX key 块头损坏');
      index.skipFully(count * (wide ? 2 : 1));
    }
    keyBlocks.push(index.mdxBlock(modern));
  }
  requireMdx(index.readByteOrMinusOne() === -1, 'MDX key 索引尾部有多余数据');
  requireMdx(
    keyBlocks.reduce((sum, block) => sum + block.compressed, 0) === keyDataLength,
    'MDX key 数据长度不符',
  );

  const keys: MdxKey[] = [];
  let lastOffset = 0;
  for (const block of keyBlocks) {
    const decoded = unpackMdx(readMdxBytes(input, block.compressed), block.expanded);
    const words = new MdxReader(decoded);
    const total = decoded.length;
    while (words.filePointer < total) {
      requireMdx(keys.length < keyCount, 'MDX key 数量超出声明');
      const offset = modern ? words.readLong() : words.readInt() >>> 0;
      requireMdx(offset >= lastOffset && offset <= MAX_EXPANDED, 'MDX offset 非单调');
      lastOffset = offset;
      const start = words.filePointer;
      while (words.filePointer < total) {
        const first = words.readByteOrMinusOne();
        const second = wide ? words.readByteOrMinusOne() : 0;
        if (first === 0 && second === 0) break;
      }
      const length = words.filePointer - start - (wide ? 2 : 1);
      requireMdx(length >= 1 && length <= 2048, 'MDX key 长度非法');
      keys.push({ word: decodeText(decoded.subarray(start, start + length), charset), offset });
    }
  }
  requireMdx(keys.length === keyCount, 'MDX key 数量与声明不符');

  const recordCount = boundedInt(input.mdxNumber(modern), MAX_KEYS);
  requireMdx(input.mdxNumber(modern) === keyCount, 'MDX record 与 key 数量不符');
  const recordIndexLength = input.mdxNumber(modern);
  const recordLength = input.mdxNumber(modern);
  requireMdx(recordIndexLength === recordCount * (modern ? 16 : 8), 'MDX record 索引长度不符');
  const blocks: MdxBlock[] = [];
  for (let i = 0; i < recordCount; i += 1) blocks.push(input.mdxBlock(modern));
  requireMdx(
    blocks.reduce((sum, block) => sum + block.expanded, 0) <= MAX_EXPANDED,
    'MDX 解压总量超出预算',
  );
  requireMdx(
    blocks.reduce((sum, block) => sum + block.compressed, 0) === recordLength,
    'MDX record 数据长度不符',
  );
  for (const block of blocks) temporary.write(unpackMdx(readMdxBytes(input, block.compressed), block.expanded));

  requireMdx(lastOffset <= temporary.length(), 'MDX 记录文件过短');
  let position = 0;
  while (position < keys.length) {
    const start = (keys[position] as MdxKey).offset;
    let next = position + 1;
    while (next < keys.length && (keys[next] as MdxKey).offset === start) next += 1;
    const end = keys[next] === undefined ? temporary.length() : (keys[next] as MdxKey).offset;
    const size = end - start;
    if (size >= 1 && size <= 131_072) {
      const definition = trimChars(decodeText(temporary.read(start, size), charset), new Set(['\u0000']));
      for (let i = position; i < next; i += 1) emit((keys[i] as MdxKey).word, definition);
    }
    position = next;
  }
  return attributes.get('Title') ?? '';
}

/** `Integer.reverseBytes(value)`。 */
export function reverseBytes(value: number): number {
  return (
    (((value & 0xff) << 24) | ((value & 0xff00) << 8) | ((value >>> 8) & 0xff00) | ((value >>> 24) & 0xff)) | 0
  );
}
