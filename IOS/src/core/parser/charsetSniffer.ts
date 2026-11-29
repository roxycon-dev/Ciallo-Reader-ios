export type CharsetName =
  | 'utf-8'
  | 'utf-16le'
  | 'utf-16be'
  | 'utf-32le'
  | 'utf-32be'
  | 'gb18030'
  | 'big5'
  | 'shift_jis'
  | 'euc-kr'
  | 'windows-1252';

/**
 * Kotlin 1.6.11 `private const val SAMPLE_LIMIT = 1 shl 20` —— 采样上限 1 MiB。
 *
 * 为什么从 64 KiB 提到 1 MiB（Kotlin 原注释）：64 KiB 只看得到前几页，
 * 在一个带长 ASCII 前言的文件上，后面的 GBK 正文会被当成 UTF-8 解出 U+FFFD。
 */
const SAMPLE_LIMIT = 1 << 20;

/**
 * 候选编码的解码顺序。**这个顺序本身是语义的一部分**：
 * 硬优先级逐个查完之后，兜底的打分并列时要取第一个（Kotlin `maxByOrNull` 语义），
 * 所以 all-zero 分数会落到本数组的首项。
 */
const DECODE_ORDER = ['gb18030', 'big5', 'shift_jis', 'euc-kr', 'windows-1252'] as const;

/**
 * 繁体专用字（Kotlin 1.6.11 `COMMON_TRADITIONAL`）。
 * 作用是让 Big5 赢过「碰巧也能解开」的 GB18030 —— 没有它，一篇繁体文本可能被 GB18030
 * 解成一批合法但无意义的汉字，而 `common` 比例还不低。
 */
const COMMON_TRADITIONAL =
  '這們時來個國為會發經書與關長開無話歡愛讀體學說後點從業東車馬門風飛龍雲電見貝頁語問間聞陽陰隊階際陸隨險難雙雜雞離雖靈靜響頂項順須領頭題顏願類顧顯飯飲館駕驚骨髮鬥魚鳥麗黃黨齊龜';

const FREQUENT = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习便响约支般史感劳团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞國體學說這為個們時後會來發經書與關長開無話歡愛讀';

function isISOControl(code: number): boolean {
  return (code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f);
}

/**
 * Java `Character.isWhitespace(int)` restricted to code points above 127 — the
 * set Kotlin filters with (`!it.isWhitespace() && it.code > 127`). JS `/\s/`
 * also matches U+FEFF, which Java does not, so it cannot be used verbatim.
 */
function isKotlinWhitespace(code: number): boolean {
  if (code <= 127) return false;
  if (code === 0xa0 || code === 0x1680) return true;
  if (code >= 0x2000 && code <= 0x200a) return true;
  return code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
}

/**
 * Expected total byte length of a multi-byte sequence started by `b`, or 0 when
 * `b` is not a lead byte. Used to reproduce Java's `endOfInput=false` decoder
 * semantics: a trailing *incomplete* sequence is tolerated (and emits nothing),
 * a malformed byte anywhere — including near the tail — is still an error.
 */
function leadSequenceLength(label: CharsetName, b: number): number {
  if (label === 'utf-8') {
    if (b >= 0xc2 && b <= 0xdf) return 2;
    if (b >= 0xe0 && b <= 0xef) return 3;
    if (b >= 0xf0 && b <= 0xf4) return 4;
    return 0;
  }
  // gb18030 / big5 / shift_jis / euc-kr: all 2-byte lead ranges here (Kotlin's
  // CharsetSniffer never reports a truncated GB18030 4-byte sequence as UTF-8
  // either, and the sample window cut lands on a whole lead byte in practice).
  if (label === 'big5') return b >= 0xa1 && b <= 0xf9 ? 2 : 0;
  if (label === 'shift_jis') return (b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc) ? 2 : 0;
  return b >= 0x81 && b <= 0xfe ? 2 : 0;
}

function isTrailByte(label: CharsetName, b: number): boolean {
  if (label === 'utf-8') return b >= 0x80 && b <= 0xbf;
  if (label === 'shift_jis') return (b >= 0x40 && b <= 0x7e) || (b >= 0x80 && b <= 0xfc);
  return b >= 0x40 && b <= 0xfe && b !== 0x7f;
}

/**
 * Length of the trailing byte run that forms a *proper prefix* of one
 * multi-byte sequence (i.e. the reader stopped mid-character because the input
 * ended). Returns 0 when the tail is not such a truncated sequence, so a
 * genuinely malformed tail is still rejected.
 */
function truncatedTailLength(label: CharsetName, sample: Uint8Array): number {
  const len = sample.length;
  for (let k = 1; k <= 3 && k < len; k += 1) {
    const lead = sample[len - k] ?? -1;
    if (leadSequenceLength(label, lead) !== k + 1) continue;
    let ok = true;
    for (let j = 1; j < k; j += 1) {
      if (!isTrailByte(label, sample[len - k + j] ?? -1)) {
        ok = false;
        break;
      }
    }
    if (ok) return k;
  }
  return 0;
}

/**
 * `Charset.forName(...)` on Android uses JCS / ICU tables where an undefined
 * table row is *unmappable* and `CodingErrorAction.REPORT` (Kotlin L23) turns it
 * into an exception, so `decode()` returns null for that candidate.
 *
 * The WHATWG `TextDecoder` tables used by browsers/Node instead map undefined
 * rows onto the Unicode Private Use Area (e.g. `big5` 0x81 0x40 → U+EEB8). Those
 * bytes would therefore "decode" here while Java rejects them, which is exactly
 * how `detect(0xFF × 16)` wrongly resolved to Big5. Java's Big5 / Shift_JIS /
 * EUC-KR contain no PUA mappings, so any PUA output proves the sequence was
 * unmappable → treat it as an error.
 *
 * GB18030 is deliberately absent: Java's GB18030 *does* map sequences into
 * U+E000..U+E865 (its user-defined area), so Kotlin accepts those and applies
 * only the `-5.0` `bad` penalty from `score()` (L36).
 */
const REJECTS_PUA_OUTPUT = new Set<CharsetName>(['big5', 'shift_jis', 'euc-kr']);

function hasPrivateUse(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.codePointAt(i) ?? 0;
    if (code >= 0xe000 && code <= 0xf8ff) return true;
    if (code > 0xffff) i += 1;
  }
  return false;
}

function decodeChecked(label: CharsetName, bytes: Uint8Array): string | null {
  const text = new TextDecoder(label, { fatal: true }).decode(bytes);
  if (REJECTS_PUA_OUTPUT.has(label) && hasPrivateUse(text)) return null;
  return text;
}

/**
 * Kotlin CharsetSniffer.kt L22-27: `decoder.decode(buf, out, complete && sample.size == data.size)`.
 * - `complete === true`  → `endOfInput = true`  → any dangling/invalid byte is an error.
 * - `complete === false` → `endOfInput = false` → only a trailing incomplete
 *   sequence underflows (emitting nothing); malformed input is still an error.
 */
function decodeStrict(label: CharsetName, sample: Uint8Array, complete: boolean): string | null {
  try {
    return decodeChecked(label, sample);
  } catch {
    if (complete) return null;
    const trim = truncatedTailLength(label, sample);
    if (trim <= 0) return null;
    try {
      return decodeChecked(label, sample.subarray(0, sample.length - trim));
    } catch {
      return null;
    }
  }
}

/**
 * Kotlin 1.6.11 `CharsetSniffer` 的七个统计维度（`private data class TextStats`）。
 *
 * 比例而不是计数：Kotlin `stats()` 除以 `useful`（非空白且 code > 127 的字符数）。
 * 注意 `latin` 的判据是 `code in 0x00c0..0x024f || ch in 'A'..'Z' || ch in 'a'..'z'`，
 * **含 ASCII 字母** —— 但循环开头就 `if (ch.isWhitespace() || code <= 127) continue`
 * 把它们跳过了，所以 `latin` 实际只统计 0x00c0..0x024f 这一段。
 * 逐字照搬这个（看起来矛盾但行为确定的）写法，不"顺手修正"。
 */
interface TextStats {
  readonly common: number;
  readonly traditional: number;
  readonly kana: number;
  readonly hangul: number;
  readonly bad: number;
  readonly cjk: number;
  readonly latin: number;
}

const EMPTY_STATS: TextStats = {
  common: 0, traditional: 0, kana: 0, hangul: 0, bad: 0, cjk: 0, latin: 0,
};

/** Kotlin 1.6.11 `private fun stats(text): TextStats`。 */
function textStats(text: string): TextStats {
  let useful = 0;
  let common = 0;
  let traditional = 0;
  let kana = 0;
  let hangul = 0;
  let bad = 0;
  let cjk = 0;
  let latin = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (isKotlinWhitespace(code) || code <= 127) continue;
    useful += 1;
    if (FREQUENT.includes(ch)) common += 1;
    if (COMMON_TRADITIONAL.includes(ch)) traditional += 1;
    if (code >= 0x3040 && code <= 0x30ff) kana += 1;
    if (code >= 0xac00 && code <= 0xd7af) hangul += 1;
    if (isISOControl(code) || (code >= 0xe000 && code <= 0xf8ff)) bad += 1;
    if ((code >= 0x3400 && code <= 0x4dbf) || (code >= 0x4e00 && code <= 0x9fff)) cjk += 1;
    if (code >= 0x00c0 && code <= 0x024f) latin += 1;
  }
  if (useful === 0) return EMPTY_STATS;
  const n = useful;
  return {
    common: common / n,
    traditional: traditional / n,
    kana: kana / n,
    hangul: hangul / n,
    bad: bad / n,
    cjk: cjk / n,
    latin: latin / n,
  };
}

/** Kotlin 1.6.11 `private data class Candidate(charset, stats)` 的 `score()`。 */
function candidateScore(stats: TextStats): number {
  return (
    stats.common +
    stats.traditional * 0.8 +
    stats.kana * 2.0 +
    stats.hangul * 1.2 -
    stats.bad * 20.0 +
    stats.latin * 0.1
  );
}

/**
 * Kotlin 1.6.11 `CharsetSniffer.detect(data, complete = true)`。
 *
 * 与 1.6.9 相比的四处实质变更（都是「TXT 被误判成韩文」那个 bug 的修复）：
 *
 * ① **采样上限 1 MiB**（原 64 KiB）。原来看不到正文，长 ASCII 前言之后的 GBK 正文
 *    会被当成 UTF-8 解出 U+FFFD。
 * ② **UTF-32 BOM 先判**（须最长优先：UTF-32LE 的前两字节就是 UTF-16LE 的 BOM）。
 * ③ **ASCII 快路**：非 UTF-8 且 97% 以上是 ASCII 的样本判 `windows-1252`，
 *    不让 EUC-KR 的巧合胜出。
 * ④ **硬优先级**：GB18030 → Big5 → Shift_JIS → EUC-KR → windows-1252，
 *    各自带阈值。这条是核心 —— Android 的 "EUC-KR" 解码器其实是 UHC，
 *    几乎任何 GBK 双字节都能解开，没有这条硬偏好，GBK 小说会解出约 50% 谚文
 *    从而在打分上赢过正确答案。
 *
 * `complete` 的语义与旧版一致：只影响 `decoder.decode(…, eoi)`。
 */
export function detect(data: Uint8Array, complete = true): CharsetName {
  // ① BOM 最长优先。
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xfe && data[2] === 0x00 && data[3] === 0x00) {
    return 'utf-32le';
  }
  if (data.length >= 4 && data[0] === 0x00 && data[1] === 0x00 && data[2] === 0xfe && data[3] === 0xff) {
    return 'utf-32be';
  }
  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    return 'utf-8';
  }
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) {
    return 'utf-16le';
  }
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
    return 'utf-16be';
  }
  const sample = data.slice(0, Math.min(data.length, SAMPLE_LIMIT));
  const pairs = Math.floor(sample.length / 2);
  if (pairs > 8) {
    let even = 0;
    let odd = 0;
    for (let i = 0; i < pairs; i += 1) {
      if (sample[i * 2] === 0) even += 1;
      if (sample[i * 2 + 1] === 0) odd += 1;
    }
    if (odd > pairs / 4 && even < pairs / 10) return 'utf-16le';
    if (even > pairs / 4 && odd < pairs / 10) return 'utf-16be';
  }
  const endOfInput = complete && sample.length === data.length;
  if (decodeStrict('utf-8', sample, endOfInput) !== null) {
    return 'utf-8';
  }

  // ③ 几乎全 ASCII 但非合法 UTF-8 → windows-1252（弯引号、破折号、带音标的名字）。
  let highBytes = 0;
  for (const byte of sample) if (byte > 0x7f) highBytes += 1;
  const asciiRatio = sample.length === 0 ? 0 : (sample.length - highBytes) / sample.length;
  if (highBytes <= 8 && asciiRatio >= 0.97) {
    return 'windows-1252';
  }

  const candidates: Array<{ name: CharsetName; stats: TextStats }> = [];
  for (const name of DECODE_ORDER) {
    const text = decodeStrict(name, sample, endOfInput);
    if (text !== null) candidates.push({ name, stats: textStats(text) });
  }
  if (candidates.length === 0) {
    throw new Error('无法可靠识别文字编码，请将文件转换为 UTF-8');
  }
  const pick = (name: CharsetName): TextStats | null =>
    candidates.find((item) => item.name === name)?.stats ?? null;

  // ④ 硬优先级（顺序不可换，理由见函数头 ④）。
  const gb = pick('gb18030');
  if (gb !== null && gb.common >= 0.15 && gb.cjk >= 0.30 && gb.bad <= 0.005) return 'gb18030';
  const big5 = pick('big5');
  if (big5 !== null && big5.traditional >= 0.15 && big5.cjk >= 0.30 && big5.bad <= 0.005) return 'big5';
  const sjis = pick('shift_jis');
  if (sjis !== null && sjis.kana >= 0.03 && sjis.bad <= 0.005) return 'shift_jis';
  const korean = pick('euc-kr');
  if (korean !== null && korean.hangul >= 0.65 && korean.bad <= 0.005) return 'euc-kr';
  const latin = pick('windows-1252');
  if (latin !== null && latin.latin >= 0.5 && latin.bad <= 0.005) return 'windows-1252';

  // 兜底：`maxByOrNull { it.second.score() }`；并列时取**第一个**（Kotlin 语义），
  // 所以 all-zero 分数会落到 `DECODE_ORDER[0]` 即 gb18030，而不是抛错。
  let best = candidates[0] as { name: CharsetName; stats: TextStats };
  for (const item of candidates) {
    if (candidateScore(item.stats) > candidateScore(best.stats)) best = item;
  }
  return best.name;
}

export function decodeTextWithCharsetDetection(data: Uint8Array): string {
  const charset = detect(data);
  return new TextDecoder(charset).decode(data);
}

/**
 * 手写 UTF-32 解码。
 *
 * 为什么必须手写：Kotlin 1.6.11 的 `detect` 会返回 `UTF-32LE` / `UTF-32BE`（BOM 最长优先判定），
 * 而 **WHATWG Encoding Standard 不含 UTF-32**，`new TextDecoder('utf-32le')` 直接抛
 * `RangeError`。不补这一段，带 UTF-32 BOM 的文件会从「能读」退化成「解码异常」。
 *
 * 非致命语义与 `String(bytes, charset)` 一致：非法码点 → U+FFFD，绝不抛。
 */
function decodeUtf32(data: Uint8Array, littleEndian: boolean): string {
  const out: string[] = [];
  // 4 字节对齐；尾部不足 4 字节按 U+FFFD 补一个（与 Java 的 malformed 处理同向）。
  const usable = data.length - (data.length % 4);
  for (let i = 0; i < usable; i += 4) {
    const b0 = data[i] as number;
    const b1 = data[i + 1] as number;
    const b2 = data[i + 2] as number;
    const b3 = data[i + 3] as number;
    const cp = littleEndian
      ? (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0
      : ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    // 合法范围：≤ 0x10FFFF 且不在代理区 0xD800..0xDFFF。
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      out.push('\uFFFD');
      continue;
    }
    out.push(String.fromCodePoint(cp));
  }
  if (usable < data.length) out.push('\uFFFD');
  return out.join('');
}

/**
 * Kotlin `String(bytes, charset)` — a **non-fatal** decode: bytes the charset cannot
 * represent become U+FFFD instead of throwing.
 *
 * `MarkupBookImporter.kt:26-27` sniffs the charset from a 256 KiB *sample* and then
 * decodes the whole file with it (`String(bytes, charset)`), so the caller must be
 * able to reuse the sniffer's answer instead of sniffing the full buffer again.
 */
export function decodeWithCharset(data: Uint8Array, charset: string): string {
  const label = charset.toLowerCase();
  if (label === 'utf-32le' || label === 'utf-32' || label === 'utf32le') return decodeUtf32(data, true);
  if (label === 'utf-32be' || label === 'utf32be') return decodeUtf32(data, false);
  return new TextDecoder(charset).decode(data);
}

/**
 * Kotlin `Charset.forName(name)` aliases → WHATWG `TextDecoder` labels.
 *
 * Java resolves the full IANA alias table, which `TextDecoder` does not: `GB2312`,
 * `CP936`, `SJIS`, `MS_KANJI`, `EUC_CN`, `csbig5` … are all valid Java charsets but
 * are not WHATWG labels. These are the names that actually appear in EPUB `content.opf`
 * / XHTML `<?xml encoding=…?>` / FB2 headers.
 */
const JAVA_CHARSET_LABELS: Record<string, string> = {
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'unicode-1-1-utf-8': 'utf-8',
  'utf-16': 'utf-16',
  'utf-16le': 'utf-16le',
  'utf-16be': 'utf-16be',
  'x-utf-16le': 'utf-16le',
  'x-utf-16be': 'utf-16be',
  gbk: 'gbk',
  cp936: 'gbk',
  'windows-936': 'gbk',
  gb2312: 'gbk',
  'euc-cn': 'gbk',
  'x-euc-cn': 'gbk',
  'iso-ir-58': 'gbk',
  gb18030: 'gb18030',
  'gb18030-2000': 'gb18030',
  big5: 'big5',
  'big5-hkscs': 'big5',
  'cn-big5': 'big5',
  csbig5: 'big5',
  shift_jis: 'shift_jis',
  sjis: 'shift_jis',
  ms_kanji: 'shift_jis',
  'ms-kanji': 'shift_jis',
  'windows-31j': 'shift_jis',
  csshiftjis: 'shift_jis',
  'x-sjis': 'shift_jis',
  'euc-jp': 'euc-jp',
  'euc-kr': 'euc-kr',
  euc_kr: 'euc-kr',
  korean: 'euc-kr',
  ks_c_5601_1987: 'euc-kr',
  'ks_c_5601-1987': 'euc-kr',
  'windows-949': 'euc-kr',
  'x-euc-kr': 'euc-kr',
  ibm949: 'euc-kr',
};

/** `null` when Java would throw `UnsupportedCharsetException`. */
export function javaCharsetLabel(name: string): string | null {
  const key = name.toLowerCase().replace(/_/g, '-');
  const mapped = JAVA_CHARSET_LABELS[key];
  if (mapped !== undefined) return mapped;
  try {
    // WhatWG Encoding Standard labels (iso-8859-*, windows-125x, koi8-*, ...).
    new TextDecoder(name);
    return name;
  } catch {
    return null;
  }
}