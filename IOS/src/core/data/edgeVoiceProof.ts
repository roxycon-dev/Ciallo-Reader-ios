/**
 * `data/EdgeVoiceProof.kt`（188 行）→ `src/core/data/edgeVoiceProof.ts`。
 *
 * 微软 Edge Read Aloud v2 线格式的**客户端证明**：`Sec-MS-GEC` 令牌。
 * 算法由 `rany2/edge-tts` 的 Dart 版本改写而来（Kotlin 头注 L1-3 已注明）。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L11      `const val CLIENT = "6A5AA1D4EAFF4E9FB37E23D68491D6F4"`   → `EDGE_VOICE_PROOF_CLIENT`
 *   L12      `const val VERSION = "2-143.0.3650.75"`                    → `EDGE_VOICE_PROOF_VERSION`
 *   L13-53   `initial` / `working` / `schedule` / `roundConstants` / `coefficients` → 同名 `Int32Array`
 *   L55-62   `value(now)`                                               → `edgeVoiceProofValue`
 *   L64-66   `hex(bytes)`                                               → `hexUpper`
 *   L68-71   `rotate` / `rotate16` / `sigma0` / `sigma1`                → 同名
 *   L73-77   `expand(words, start)`                                     → `expand`
 *   L79-104  `compress(state, words, start)`                            → `compress`
 *   L106-133 `digest(input)`                                            → `digest`
 *   L135-187 `checksum(input, digest)`                                  → `checksum`
 *
 * 三处必须逐位照抄的地方
 * ────────────────────
 * 1. **`compress` 的 `start` 不只是循环起点**（L89）：`start == 14 && i == 14` 时用
 *    `0xc9dc06a7` 替换轮常量 —— 这是「预压一轮」的骨架，写死成 `roundConstants[i]`
 *    会让 `digest` 前 8 字节全错。
 * 2. **`digest` 里 `words[16..29]` 用 `schedule[]` 而不是 `expand()`**（L111-115）：
 *    这段手工展开的 14 个 word 与 `sigma` 常量 xor（`i == 16` 与 `i == 29` 各有一个
 *    特例掩码），`words[30]` 再单独算一次 —— 直接 `expand(words, 16)` 结果不同。
 * 3. **`checksum` 的 `terms` / `offsets` 长度必须偶数**（L165 `step 2`）：前 14 条来自
 *    `coefficients`（固定偶数），后面按 `((input.size + 8) / 8)` 个 word 追加 ——
 *    `input` 是 `window*10_000_000 + CLIENT` 的 ASCII，长度 43-44，
 *    `((43 + 8) / 8) == 6`、`((44 + 8) / 8) == 6`，都是偶数，所以 14 + 6 = 20 恒为偶数。
 *    这里显式断言，避免将来改 CLIENT 长度时静默越界。
 *
 * Kotlin 的 `Int` 是 32 位补码：JS 里所有加法用 `| 0`（或 `Math.imul` 做乘法）保持回绕。
 */

/** L11 `CLIENT`。 */
export const EDGE_VOICE_PROOF_CLIENT = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
/** L12 `VERSION`。 */
export const EDGE_VOICE_PROOF_VERSION = '2-143.0.3650.75';
/** L56-57 `seconds = now / 1000 + 11644473600L`、`window = seconds - seconds % 300`。 */
export const EDGE_VOICE_PROOF_EPOCH_OFFSET = 11644473600;
export const EDGE_VOICE_PROOF_WINDOW_SECONDS = 300;
/** L58 `window * 10_000_000L`。 */
export const EDGE_VOICE_PROOF_TICKS = 10_000_000;

/* 鈹€鈹€ L13-16 `initial` 鈹€鈹€ */
const INITIAL: readonly number[] = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];
/* 鈹€鈹€ L17-20 `working` 鈹€鈹€ */
const WORKING: readonly number[] = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a, 0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];
/* 鈹€鈹€ L21-26 `schedule` 鈹€鈹€ */
const SCHEDULE: readonly number[] = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33, 0xd258b060, 0x72766564,
];
/* 鈹€鈹€ L27-44 `roundConstants` 鈹€鈹€ */
const ROUND_CONSTANTS: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
/* 鈹€鈹€ L45-53 `coefficients` 鈹€鈹€ */
const COEFFICIENTS: readonly number[] = [
  0xe82e91b1, 0xb32700d0, 0x44de24c6, 0x88dff51d, 0x3beb65bc, 0x29514038, 0xc89c5933, 0xb328cbdf,
  0x8d1ec211, 0xd405b4d5, 0x314ef5d5, 0x26e55f3c, 0xe92491b1, 0x607801c6, 0xf0a5b9d5, 0x82b2c1fb,
  0x06064cf3, 0xfa51a3da, 0xda79fa60, 0x207cc464, 0xbed20560, 0x3c3c74f3, 0x89f9c9f8, 0xd2d14b61,
  0x35fa38c6, 0xbb04a2c1, 0xcb49e3c6, 0xc5626167,
];

/** L68 `Integer.rotateRight(value, bits)`。 */
export function rotateRight(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) | 0;
}

/** L69 `Integer.rotateLeft(value, 16)`。 */
export function rotate16(value: number): number {
  return ((value << 16) | (value >>> 16)) | 0;
}

/** L70 `sigma0(value) = rotate(value, 7) xor rotate(value, 18) xor (value ushr 3)`。 */
export function sigma0(value: number): number {
  return (rotateRight(value, 7) ^ rotateRight(value, 18) ^ (value >>> 3)) | 0;
}

/** L71 `sigma1(value) = rotate(value, 17) xor rotate(value, 19) xor (value ushr 10)`。 */
export function sigma1(value: number): number {
  return (rotateRight(value, 17) ^ rotateRight(value, 19) ^ (value >>> 10)) | 0;
}

/** L73-77 `expand(words, start)`。 */
export function expand(words: Int32Array, start: number): void {
  for (let i = start; i < words.length; i += 1) {
    words[i] =
      (sigma1(words[i - 2] as number) +
        (words[i - 7] as number) +
        sigma0(words[i - 15] as number) +
        (words[i - 16] as number)) |
      0;
  }
}

/** L79-104 `compress(state, words, start)`。 */
export function compress(state: Int32Array, words: Int32Array, start: number): Int32Array {
  let a = state[0] as number;
  let b = state[1] as number;
  let c = state[2] as number;
  let d = state[3] as number;
  let e = state[4] as number;
  let f = state[5] as number;
  let g = state[6] as number;
  let h = state[7] as number;
  for (let i = start; i <= 63; i += 1) {
    const constant = start === 14 && i === 14 ? 0xc9dc06a7 : (ROUND_CONSTANTS[i] as number);
    const first =
      (h +
        (rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)) +
        ((e & f) ^ (~e & g)) +
        constant +
        (words[i] as number)) |
      0;
    const second =
      (rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)) + ((a & b) | (c & (a | b)));
    h = g;
    g = f;
    f = e;
    e = (d + first) | 0;
    d = c;
    c = b;
    b = a;
    a = (first + second) | 0;
  }
  return Int32Array.from([a, b, c, d, e, f, g, h]);
}

/** L106-133 `digest(input)`。 */
export function edgeVoiceProofDigest(input: Uint8Array): Uint8Array {
  const words = new Int32Array(64);
  const prefix = new DataView(input.buffer, input.byteOffset, input.byteLength);
  // L109 `words[14] = prefix.int ushr 8`（无符号右移）
  words[14] = prefix.getInt32(0, false) >>> 8;
  // L110 `words[15] = prefix.getInt(3)`
  words[15] = prefix.getInt32(3, false);
  for (let i = 16; i <= 29; i += 1) {
    const upper = sigma1(words[i - 2] as number) ^ (i === 16 ? 0x000b92c0 : 0);
    const lower = sigma0(words[i - 15] as number) ^ (i === 29 ? 0x059c0b80 : 0);
    words[i] =
      ((SCHEDULE[i - 16] as number) + upper + (words[i - 7] as number) + lower) | 0;
  }
  words[30] =
    (sigma1(words[28] as number) +
      (words[23] as number) +
      sigma0(words[15] as number) +
      (words[14] as number) +
      0xc9dc06a7 -
      (ROUND_CONSTANTS[14] as number)) |
    0;
  expand(words, 31);
  const head = compress(Int32Array.from(WORKING), words, 14);
  const state = new Int32Array(8);
  for (let i = 0; i < 8; i += 1) state[i] = ((INITIAL[i] as number) + (head[i] as number)) | 0;

  const messageLength = 57 + input.length;
  const length = input.length - 7;
  const pad = mod(55 - messageLength, 64);
  const capacity = length + 1 + pad + 8;
  const tail = new Uint8Array(capacity);
  tail.set(input.subarray(7, 7 + length), 0);
  tail[length] = 0x80;
  const tailView = new DataView(tail.buffer);
  const bitLength = messageLength * 8;
  tailView.setInt32(capacity - 8, Math.floor(bitLength / 0x100000000) | 0, false);
  tailView.setUint32(capacity - 4, bitLength >>> 0, false);
  // Kotlin `putLong(index, messageLength * 8L)` 是大端 64 位；上面拆成高/低两个 int。
  let cursor = 0;
  while (cursor < capacity) {
    for (let i = 0; i < 16; i += 1) {
      words[i] = tailView.getInt32(cursor + i * 4, false);
    }
    cursor += 64;
    expand(words, 16);
    const result = compress(state, words, 0);
    for (let i = 0; i < state.length; i += 1) state[i] = ((state[i] as number) + (result[i] as number)) | 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) outView.setInt32(i * 4, state[i] as number, false);
  return out;
}

function mod(value: number, modulus: number): number {
  const remainder = value % modulus;
  return remainder < 0 ? remainder + modulus : remainder;
}

/** L135-187 `checksum(input, digest)`。 */
export function edgeVoiceProofChecksum(input: Uint8Array, digest: Uint8Array): Uint8Array {
  const digestView = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const keys = [digestView.getInt32(0, true) | 1, digestView.getInt32(4, true) | 1] as const;
  const factors = [
    Math.imul(keys[0], 0x82893933) | 0,
    Math.imul(keys[1], 0x82893933) | 0,
  ] as const;
  const terms: number[] = [];
  const offsets: number[] = [];
  for (let i = 0; i < COEFFICIENTS.length / 2; i += 1) {
    terms.push(Math.imul(COEFFICIENTS[i * 2] as number, factors[i % 2] as number) | 0);
    offsets.push(COEFFICIENTS[i * 2 + 1] as number);
  }

  const tailCapacity = Math.floor((input.length + 8) / 8) * 8;
  const tail = new Uint8Array(tailCapacity);
  tail.set(input.subarray(0, Math.min(input.length, tailCapacity - 1)), 1);
  const tailView = new DataView(tail.buffer);
  let index = 0;
  for (let cursor = 0; cursor + 4 <= tailCapacity; cursor += 4) {
    const word = tailView.getInt32(cursor, true);
    const even = index % 2 === 0;
    let term = Math.imul(word, keys[index % 2] as number) | 0;
    let offset = Math.imul(rotate16(word), even ? 0xef0569fb : 0xc31713db) | 0;
    if (index === 0) {
      term = (term + Math.imul(0xf2f90b1a, factors[0])) | 0;
      offset = (offset + 0x0b1a0000) | 0;
    }
    terms.push(term);
    offsets.push(offset);
    index += 1;
  }
  if (terms.length % 2 !== 0) throw new Error('EdgeVoiceProof: terms 长度必须为偶数');

  let swappedTotal = 0;
  let swappedLast = 0;
  let state = 0;
  let total = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i] as number;
    const y = terms[i + 1] as number;
    const left = Math.imul(rotate16(((offsets[i] as number) + x) | 0), 0x76f50f34) | 0;
    const right = Math.imul(rotate16(((offsets[i + 1] as number) + y) | 0), 0x1881ce3c) | 0;
    swappedLast = (Math.imul(rotate16(right), 0x35bd1ec9) + right) | 0;
    swappedTotal =
      (swappedTotal + Math.imul(rotate16(left), 0xc3efea97) + left + swappedLast) | 0;
    state = (Math.imul(state, keys[0]) + x) | 0;
    state = Math.imul(rotate16(state), 0xcf98b111) | 0;
    state = Math.imul(rotate16(state), 0x87085b9f) | 0;
    state = Math.imul(rotate16(state), 0x12ceb96d) | 0;
    state = Math.imul(rotate16(state), 0x257e1d83) | 0;
    total = (total + state) | 0;
    state = (Math.imul(state, keys[1]) + y) | 0;
    state = Math.imul(rotate16(state), 0xa27416f5) | 0;
    state = Math.imul(rotate16(state), 0xd38396ff) | 0;
    state = Math.imul(rotate16(state), 0x7c932b89) | 0;
    state = Math.imul(rotate16(state), 0xbfa49f69) | 0;
    total = (total + state) | 0;
  }
  const out = new Uint8Array(8);
  const outView = new DataView(out.buffer);
  outView.setInt32(0, (swappedLast ^ state) | 0, true);
  outView.setInt32(4, (swappedTotal ^ total) | 0, true);
  return out;
}

/** L64-66 `hex(bytes)`：逐字节两位小写 → 大写。 */
export function hexUpper(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += (byte + 256).toString(16).slice(1);
  return out.toUpperCase();
}

/**
 * L55-62 `value(now)`。
 *
 * `now` 是 epoch **毫秒**（`System.currentTimeMillis() + clockOffset`）。
 * 返回 `"<16 位 hex>-<64 位 hex>"`。
 */
export function edgeVoiceProofValue(nowMs: number): string {
  const seconds = Math.floor(nowMs / 1000) + EDGE_VOICE_PROOF_EPOCH_OFFSET;
  const window = seconds - (seconds % EDGE_VOICE_PROOF_WINDOW_SECONDS);
  const input = new TextEncoder().encode(`${String(window * EDGE_VOICE_PROOF_TICKS)}${EDGE_VOICE_PROOF_CLIENT}`);
  const digest = edgeVoiceProofDigest(input);
  const token = edgeVoiceProofChecksum(input, digest);
  return `${hexUpper(token)}-${hexUpper(digest)}`;
}
