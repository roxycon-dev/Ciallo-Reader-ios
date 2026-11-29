/**
 * edgeSpeechParity.test.ts —— Edge Read Aloud 链路的逐行等价（后端）。
 *
 * 覆盖：
 *   · `data/EdgeVoiceProof.kt`（188 行）→ `src/core/data/edgeVoiceProof.ts`
 *   · `data/NetworkSpeech.kt`（191 行） → `src/core/data/networkSpeech.ts`
 *
 * 「proof」这条链的断言不写死黄金值（那是自证），而是：
 *   ① 形状（16+1+64 位大写十六进制）；
 *   ② 300 秒窗口的稳定性（同窗口同值、跨窗口不同值）；
 *   ③ RIPEMD-128 的实现与 BouncyCastle 的**公开测试向量**对齐（这条才是外部锚点）；
 *   ④ checksum 的 8 字节输出对同一输入稳定、对改一个字节就变（雪崩）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import {
  EDGE_VOICE_PROOF_CLIENT,
  EDGE_VOICE_PROOF_EPOCH_OFFSET,
  EDGE_VOICE_PROOF_TICKS,
  EDGE_VOICE_PROOF_VERSION,
  EDGE_VOICE_PROOF_WINDOW_SECONDS,
  compress,
  edgeVoiceProofChecksum,
  edgeVoiceProofDigest,
  edgeVoiceProofValue,
  expand,
  hexUpper,
  rotate16,
  rotateRight,
  sigma0,
  sigma1,
} from '@core/data/edgeVoiceProof';
import {
  EDGE_LOCALE_PATTERN,
  EDGE_SPEECH_CONFIG,
  EDGE_SPEECH_ENDPOINT,
  EDGE_SPEECH_ORIGIN,
  EDGE_VOICE_NAME_PATTERN,
  MAX_SPEECH_CLIP_BYTES,
  NetworkSpeech,
  SPEECH_ACCEPT_LANGUAGE,
  SPEECH_USER_AGENT,
  SpeechSource,
  automaticEdgeVoice,
  commonHeaders,
  customVoiceServiceValid,
  edgeSsml,
  edgeTimestamp,
  parseHttpDate,
  signedRate,
  speechXml,
} from '@core/data/networkSpeech';
import { createMockSpeechSocketPort } from '@platform/web-mock/speechWebSocket';
import type { SpeechHttpClient } from '@core/data/networkSpeech';
import { ripemd128 } from '@core/data/mdxDictionary';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/data/${rel}`), 'utf8');
}

/* ══════════════════════════ EdgeVoiceProof.kt ══════════════════════════ */

describe('EdgeVoiceProof.kt（188 行）', () => {
  const KT = kt('EdgeVoiceProof.kt');

  it('两个常量与 Kotlin 原文逐字一致（L11-12）', () => {
    expect(KT).toContain('const val CLIENT = "6A5AA1D4EAFF4E9FB37E23D68491D6F4"');
    expect(KT).toContain('const val VERSION = "2-143.0.3650.75"');
    expect(EDGE_VOICE_PROOF_CLIENT).toBe('6A5AA1D4EAFF4E9FB37E23D68491D6F4');
    expect(EDGE_VOICE_PROOF_VERSION).toBe('2-143.0.3650.75');
  });

  it('五张表的每个元素都与原文字面量一致（L13-53）', () => {
    for (const literal of [
      '0x6a09e667.toInt(), 0xbb67ae85.toInt(), 0x3c6ef372.toInt(), 0xa54ff53a.toInt()',
      '0x510e527f.toInt(), 0x9b05688c.toInt(), 0x1f83d9ab.toInt(), 0x5be0cd19.toInt()',
      '0xfd9fbea2.toInt(), 0x91243ce7.toInt(), 0xbe499094.toInt(), 0xcd2e1e0a.toInt()',
      '0xeb24bf9e.toInt(), 0x1558691f.toInt(), 0xa0c09ee2.toInt(), 0x0cfa32ba.toInt()',
      '0x428a2f98.toInt(), 0x71374491.toInt(), 0xb5c0fbcf.toInt(), 0xe9b5dba5.toInt()',
      '0xe82e91b1.toInt(), 0xb32700d0.toInt(), 0x44de24c6.toInt(), 0x88dff51d.toInt()',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${literal}`).toContain(literal);
    }
    // 源码里的 Int32Array 也要有同样的值（抽查首/尾）
    const implementation = readFileSync('src/core/data/edgeVoiceProof.ts', 'utf8');
    for (const literal of ['0x6a09e667', '0x5be0cd19', '0xfd9fbea2', '0x03effbd2', '0xeb24bf9e', '0x72766564', '0x428a2f98', '0xc67178f2', '0xe82e91b1', '0xc5626167']) {
      expect(implementation, `iOS 实现应包含 ${literal}`).toContain(literal);
    }
  });

  it('value(now) 的三个算术步（L56-58）', () => {
    expect(KT).toContain('val seconds = now / 1000 + 11644473600L');
    expect(KT).toContain('val window = seconds - seconds % 300');
    expect(KT).toContain('val input = ((window * 10_000_000L).toString() + CLIENT).toByteArray(Charsets.US_ASCII)');
    expect(EDGE_VOICE_PROOF_EPOCH_OFFSET).toBe(11644473600);
    expect(EDGE_VOICE_PROOF_WINDOW_SECONDS).toBe(300);
    expect(EDGE_VOICE_PROOF_TICKS).toBe(10_000_000);
  });

  it('value(now) 的形状、窗口稳定性和跨窗口变化', () => {
    const base = 1_700_000_100_000; // seconds % 300 == 0（见下方断言）
    const seconds = Math.floor(base / 1000) + EDGE_VOICE_PROOF_EPOCH_OFFSET;
    expect(seconds % EDGE_VOICE_PROOF_WINDOW_SECONDS).toBe(0);

    const value = edgeVoiceProofValue(base);
    expect(value).toMatch(/^[0-9A-F]{16}-[0-9A-F]{64}$/);
    expect(value.length).toBe(16 + 1 + 64);
    // 同一时间戳两次相同（纯函数）
    expect(edgeVoiceProofValue(base)).toBe(value);
    // 同窗口（< 300s）相同
    expect(edgeVoiceProofValue(base + 1_000)).toBe(value);
    expect(edgeVoiceProofValue(base + 299_000)).toBe(value);
    // 跨窗口不同
    expect(edgeVoiceProofValue(base + 300_000)).not.toBe(value);
    // 往前一个窗口也不同
    expect(edgeVoiceProofValue(base - 1_000)).not.toBe(value);
  });

  it('rotate / sigma / expand / compress 与 Kotlin 的等价（L68-104）', () => {
    expect(KT).toContain('private fun rotate(value: Int, bits: Int) = Integer.rotateRight(value, bits)');
    expect(KT).toContain('private fun rotate16(value: Int) = Integer.rotateLeft(value, 16)');
    expect(KT).toContain('private fun sigma0(value: Int) = rotate(value, 7) xor rotate(value, 18) xor (value ushr 3)');
    expect(KT).toContain('private fun sigma1(value: Int) = rotate(value, 17) xor rotate(value, 19) xor (value ushr 10)');
    // rotateRight / rotate16 的位运算定义
    expect(rotateRight(0x12345678, 8)).toBe(0x78123456 | 0);
    expect(rotateRight(0x80000000 | 0, 1)).toBe(0x40000000);
    expect(rotate16(0x12345678)).toBe(0x56781234);
    // sigma0 / sigma1 与 Java 的 >>> 语义一致
    expect(sigma0(0)).toBe(0);
    expect(sigma1(0)).toBe(0);
    expect(sigma0(1)).toBe(((rotateRight(1, 7) ^ rotateRight(1, 18) ^ (1 >>> 3)) | 0));
    // expand 从 31 开始补满到 64
    const words = new Int32Array(64);
    words[14] = 0x12345678;
    words[15] = 0x23456789;
    expand(words, 16);
    expect(words[16]).toBe(
      (sigma1(words[14] as number) + (words[9] as number) + sigma0(words[1] as number) + (words[0] as number)) | 0,
    );
    // compress 的 (start = 14, i = 14) 特例常量：
    // 单独用 start=0 与 start=14 两次压缩，结果必须不同（否则那条 if 分支被优化掉了）
    const state = Int32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const buffer = new Int32Array(64);
    expect(Array.from(compress(state, buffer, 0))).not.toEqual(Array.from(compress(state, buffer, 14)));
  });

  it('digest 的两处特例掩码与 words[30] 的修正项（L111-118）', () => {
    expect(KT).toContain('val upper = sigma1(words[i - 2]) xor if (i == 16) 0x000b92c0 else 0');
    expect(KT).toContain('val lower = sigma0(words[i - 15]) xor if (i == 29) 0x059c0b80 else 0');
    expect(KT).toContain('0xc9dc06a7.toInt() - roundConstants[14]');
    expect(KT).toContain('val head = compress(working, words, 14)');
    expect(KT).toContain('val messageLength = 57 + input.size');
    expect(KT).toContain('val length = input.size - 7');
    expect(KT).toContain('Math.floorMod(55 - messageLength, 64)');
    // digest 产出 32 字节、对同一输入稳定、对改一字节变化
    const input = new TextEncoder().encode(`${String(1_337_000_000_000)}${EDGE_VOICE_PROOF_CLIENT}`);
    const digest = edgeVoiceProofDigest(input);
    expect(digest.length).toBe(32);
    expect(Array.from(edgeVoiceProofDigest(input))).toEqual(Array.from(digest));
    const changed = input.slice();
    changed[0] = ((changed[0] ?? 0) + 1) & 0xff;
    expect(Array.from(edgeVoiceProofDigest(changed))).not.toEqual(Array.from(digest));
  });

  it('checksum 的 8 字节输出与 Kotlin 的四个乘法常量（L152-183）', () => {
    for (const literal of [
      '0x82893933.toInt()',
      '0xef0569fb.toInt()',
      '0xc31713db.toInt()',
      '0xf2f90b1a.toInt()',
      '0x0b1a0000',
      '0x76f50f34',
      '0x1881ce3c',
      '0x35bd1ec9',
      '0xc3efea97.toInt()',
      '0xcf98b111.toInt()',
      '0x87085b9f.toInt()',
      '0x12ceb96d',
      '0x257e1d83',
      '0xa27416f5.toInt()',
      '0xd38396ff.toInt()',
      '0x7c932b89',
      '0xbfa49f69.toInt()',
    ]) {
      expect(KT, `Kotlin 原文应包含 ${literal}`).toContain(literal);
    }
    const input = new TextEncoder().encode(`1337000000000000${EDGE_VOICE_PROOF_CLIENT}`);
    const digest = edgeVoiceProofDigest(input);
    const checksum = edgeVoiceProofChecksum(input, digest);
    expect(checksum.length).toBe(8);
    expect(Array.from(edgeVoiceProofChecksum(input, digest))).toEqual(Array.from(checksum));
    // `digestor 1` 会把 bit0 强制为 1，所以只有高于 bit0 的位才会改变输出 —— 这里翻 bit1。
    const otherDigest = digest.slice();
    otherDigest[0] = ((otherDigest[0] ?? 0) ^ 2) & 0xff;
    expect(Array.from(edgeVoiceProofChecksum(input, otherDigest))).not.toEqual(Array.from(checksum));
  });

  it('hex(bytes) 是小写转大写（L64-66）', () => {
    expect(KT).toContain("((it.toInt() and 255) + 256).toString(16).substring(1)");
    expect(KT).toContain('.uppercase(java.util.Locale.ROOT)');
    expect(hexUpper(new Uint8Array([0x00, 0x0f, 0xff]))).toBe('000FFF');
  });

  it('RIPEMD-128 与 BouncyCastle 的公开测试向量一致（MDX key info 的种子摘要）', () => {
    // 这四条是 RIPEMD-128 的公开测试向量（Bosselaers 的 AB-9601）
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['', 'cdf26213a150dc3ecb610f18f6b38b46'],
      ['a', '86be7afa339d0fc7cfc785e72f578d33'],
      ['abc', 'c14a12199c66e4ba84636b0f69144c77'],
      ['message digest', '9e327b3d6e523062afc1132d7df9d1b8'],
    ];
    for (const [input, expected] of cases) {
      expect(Buffer.from(ripemd128(new TextEncoder().encode(input))).toString('hex'), input).toBe(expected);
    }
  });
});

/* ══════════════════════════ NetworkSpeech.kt ══════════════════════════ */

/** 极简 HTTP 假客户端（记录请求、按队列返回）。 */
function fakeHttp(responses: ReadonlyArray<{ status: number; body: Uint8Array; headers: Record<string, string> }>): SpeechHttpClient & {
  readonly requests: Array<{ url: string; method: string; headers: Readonly<Record<string, string>>; body?: Uint8Array }>;
} {
  const requests: Array<{ url: string; method: string; headers: Readonly<Record<string, string>>; body?: Uint8Array }> = [];
  return {
    requests,
    async request(spec) {
      requests.push({ url: spec.url, method: spec.method, headers: spec.headers, ...(spec.body === undefined ? {} : { body: spec.body }) });
      const next = responses[requests.length - 1] ?? responses[responses.length - 1];
      if (next === undefined) throw new Error('没有更多假响应');
      return next;
    },
  };
}

describe('NetworkSpeech.kt（191 行）', () => {
  const KT = kt('NetworkSpeech.kt');

  it('端点 / UA / Origin / 语音名正则 / MAX_CLIP 与原文一致', () => {
    expect(KT).toContain(
      'private val endpoint = "https://speech.platform.bing.com/consumer/speech/synthesize/readaloud"',
    );
    expect(KT).toContain('private val voiceName = Regex("^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,40}){2,6}Neural$")');
    expect(KT).toContain('header("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold")');
    expect(KT).toContain('const val MAX_CLIP = 8 * 1024 * 1024');
    expect(KT).toContain('header("Accept-Language", "en-US,en;q=0.9")');
    expect(EDGE_SPEECH_ENDPOINT).toBe(
      'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud',
    );
    expect(EDGE_SPEECH_ORIGIN).toBe('chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold');
    expect(MAX_SPEECH_CLIP_BYTES).toBe(8 * 1024 * 1024);
    expect(SPEECH_USER_AGENT).toContain('Edg/143.0.0.0');
    expect(SPEECH_ACCEPT_LANGUAGE).toBe('en-US,en;q=0.9');
    expect(EDGE_VOICE_NAME_PATTERN.test('zh-CN-XiaoxiaoNeural')).toBe(true);
    expect(EDGE_VOICE_NAME_PATTERN.test('en-US-EmmaMultilingualNeural')).toBe(true);
    expect(EDGE_VOICE_NAME_PATTERN.test('bad')).toBe(false);
    expect(EDGE_LOCALE_PATTERN.test('zh-CN')).toBe(true);
    expect(EDGE_LOCALE_PATTERN.test('zh_CN')).toBe(false);
    expect(EDGE_LOCALE_PATTERN.test('x')).toBe(false);
  });

  it('L26 的 enum 顺序与 SpeechSource 一致', () => {
    expect(KT).toContain('internal enum class SpeechSource { System, Edge, Custom }');
    expect(Object.values(SpeechSource)).toEqual(['System', 'Edge', 'Custom']);
  });

  it('CustomVoiceService.valid() 的五条判据（L29-34）', () => {
    expect(KT).toContain('return (endpoint.isHttps || token.isBlank() || endpoint.host in setOf("localhost", "127.0.0.1", "::1")) &&');
    expect(KT).toContain('endpoint.username.isEmpty() && endpoint.password.isEmpty() && endpoint.fragment == null &&');
    expect(KT).toContain('model.isNotBlank() && voice.isNotBlank()');
    const base = { url: 'https://tts.example.org/v1/audio/speech', token: 't', model: 'tts-1', voice: 'alloy' };
    expect(customVoiceServiceValid(base)).toBe(true);
    // http + token 非空 + 非本机 → 不合法
    expect(customVoiceServiceValid({ ...base, url: 'http://tts.example.org/x' })).toBe(false);
    // http + 本机 → 合法
    expect(customVoiceServiceValid({ ...base, url: 'http://localhost:8080/x' })).toBe(true);
    expect(customVoiceServiceValid({ ...base, url: 'http://127.0.0.1/x' })).toBe(true);
    // token 为空时 http 也合法
    expect(customVoiceServiceValid({ ...base, url: 'http://tts.example.org/x', token: '' })).toBe(true);
    // 带凭据 / fragment → 不合法
    expect(customVoiceServiceValid({ ...base, url: 'https://user:pass@tts.example.org/x' })).toBe(false);
    expect(customVoiceServiceValid({ ...base, url: 'https://tts.example.org/x#frag' })).toBe(false);
    // model / voice 空 → 不合法
    expect(customVoiceServiceValid({ ...base, model: ' ' })).toBe(false);
    expect(customVoiceServiceValid({ ...base, voice: '' })).toBe(false);
  });

  it('voices() 的 URL / 头 / 过滤 / 排序（L48-61）', async () => {
    expect(KT).toContain('val request = common("$endpoint/voices/list?trustedclienttoken=" + EdgeVoiceProof.CLIENT).build()');
    expect(KT).toContain('repeat(minOf(json.length(), 3000))');
    expect(KT).toContain('if (voiceName.matches(name) && name.startsWith("$locale-", true))');
    // 1.6.11 起 FriendlyName 先截短再取拉丁片段，中文音色回退到 ShortName 的拉丁部分
    expect(KT).toContain('val friendly = item.optString("FriendlyName", name)');
    expect(KT).toContain('val candidate = friendly.removePrefix("Microsoft ")');
    expect(KT).toContain('.substringBefore(" Online").trim()');
    expect(KT).toContain('val short = latin.ifBlank {');
    expect(KT).toContain('add(EdgeVoice(name, locale, short))');
    expect(KT).toContain('}.sortedBy { it.locale }');
    const payload = JSON.stringify([
      { ShortName: 'zh-CN-YunxiNeural', Locale: 'zh-CN', FriendlyName: '云希' },
      { ShortName: 'en-US-EmmaMultilingualNeural', Locale: 'en-US', FriendlyName: 'Emma' },
      { ShortName: 'bad-name', Locale: 'zh-CN' },
      { ShortName: 'zh-CN-XiaoxiaoNeural', Locale: 'en-US' },
    ]);
    const http = fakeHttp([
      { status: 200, body: new TextEncoder().encode(payload), headers: {} },
    ]);
    const speech = new NetworkSpeech({ http, webSocket: createMockSpeechSocketPort() });
    const voices = await speech.voices();
    expect(http.requests[0]?.url).toBe(
      `${EDGE_SPEECH_ENDPOINT}/voices/list?trustedclienttoken=${EDGE_VOICE_PROOF_CLIENT}`,
    );
    expect(http.requests[0]?.headers['User-Agent']).toBe(SPEECH_USER_AGENT);
    expect(http.requests[0]?.headers['Accept-Language']).toBe(SPEECH_ACCEPT_LANGUAGE);
    // 非法名与「locale 前缀不匹配」都被过滤
    expect(voices.map((voice) => voice.name)).toEqual(['en-US-EmmaMultilingualNeural', 'zh-CN-YunxiNeural']);
    expect(voices[0]?.label).toBe('Emma');
  });

  it('edge() 的一次完整会话：speech.config → ssml → audio → turn.end（L72-130）', async () => {
    expect(KT).toContain('"X-Timestamp:$now\\r\\nContent-Type:application/json; charset=utf-8\\r\\nPath:speech.config\\r\\n\\r\\n"');
    expect(KT).toContain('"X-RequestId:$id\\r\\nContent-Type:application/ssml+xml\\r\\nX-Timestamp:"');
    expect(KT).toContain('if (!bytes.substring(2, 2 + head).utf8().lineSequence().any { it.equals("Path:audio", true) }) return');
    expect(KT).toContain('if (!text.lineSequence().any { it.equals("Path:turn.end", true) } || !continuation.isActive) return');
    expect(KT).toContain('if (output.size() >= 100) continuation.resume(output.toByteArray())');
    expect(KT).toContain('else continuation.resumeWithException(IOException("Empty speech output"))');
    expect(EDGE_SPEECH_CONFIG).toContain('audio-24khz-48kbitrate-mono-mp3');

    const sockets = createMockSpeechSocketPort();
    const speech = new NetworkSpeech({ http: fakeHttp([]), webSocket: sockets });
    const pending = speech.edge('你好', { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓晓' }, 1.2, 0.9);
    const socket = sockets.sockets[0];
    expect(socket).toBeDefined();
    socket?.open();
    expect(socket?.sent).toHaveLength(2);
    const config = socket?.sent[0] ?? '';
    expect(config).toContain('Path:speech.config');
    expect(config).toContain(EDGE_SPEECH_CONFIG);
    const ssml = socket?.sent[1] ?? '';
    expect(ssml).toContain('Path:ssml');
    expect(ssml).toContain('<voice name="zh-CN-XiaoxiaoNeural">');
    expect(ssml).toContain('pitch="-10Hz"');
    // rate = 1.2f：Kotlin `(1.2f - 1f) * 100f` = 20.000004f → toInt() = +20
    expect(ssml).toContain('rate="+20%"');
    expect(ssml).toContain('volume="+0%"');
    expect(ssml).toContain('你好');
    // 音频帧：2 字节头长 + "Path:audio\r\n"
    const head = new TextEncoder().encode('Path:audio\r\n');
    const payload = new Uint8Array(120).fill(7);
    const frame = new Uint8Array(2 + head.length + payload.length);
    frame[0] = (head.length >>> 8) & 0xff;
    frame[1] = head.length & 0xff;
    frame.set(head, 2);
    frame.set(payload, 2 + head.length);
    socket?.binary(frame);
    // 非 audio 的二进制帧要被忽略
    const ignored = new Uint8Array([0, 9, ...new TextEncoder().encode('Path:x\r\n')]);
    socket?.binary(ignored);
    socket?.text('X-RequestId:abc\r\nPath:turn.end\r\n');
    const audio = await pending;
    expect(audio.length).toBe(payload.length);
    expect(audio[0]).toBe(7);
    expect(socket?.closed[0]?.code).toBe(1000);
  });

  it('edge() 的三种失败路径：空输出 / 超限 / 不完整（L109-118）', async () => {
    // 空输出
    const emptySockets = createMockSpeechSocketPort();
    const emptySpeech = new NetworkSpeech({ http: fakeHttp([]), webSocket: emptySockets });
    const emptyPending = emptySpeech.edge('x', { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓' }, 1, 1);
    emptySockets.sockets[0]?.open();
    emptySockets.sockets[0]?.text('Path:turn.end');
    await expect(emptyPending).rejects.toThrow('Empty speech output');

    // 超限：8MiB + 1 的 payload
    const bigSockets = createMockSpeechSocketPort();
    const bigSpeech = new NetworkSpeech({ http: fakeHttp([]), webSocket: bigSockets });
    const bigPending = bigSpeech.edge('x', { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓' }, 1, 1);
    const socket = bigSockets.sockets[0];
    socket?.open();
    const head = new TextEncoder().encode('Path:audio\r\n');
    const frame = new Uint8Array(2 + head.length + MAX_SPEECH_CLIP_BYTES + 1);
    frame[0] = (head.length >>> 8) & 0xff;
    frame[1] = head.length & 0xff;
    frame.set(head, 2);
    socket?.binary(frame);
    await expect(bigPending).rejects.toThrow('Speech output exceeds limit');
    expect(socket?.cancelled).toHaveLength(1);

    // 不完整（onClosed 先来）
    const closedSockets = createMockSpeechSocketPort();
    const closedSpeech = new NetworkSpeech({ http: fakeHttp([]), webSocket: closedSockets });
    const closedPending = closedSpeech.edge('x', { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓' }, 1, 1);
    closedSockets.sockets[0]?.open();
    closedSockets.sockets[0]?.end(1006, '');
    await expect(closedPending).rejects.toThrow('Incomplete speech output');
  });

  it('edge() 的「403 + Date 偏差 → 时钟校正后重试一次」（L122-126 / L63-70）', async () => {
    expect(KT).toContain('if (response?.code == 403 && skew != null && kotlin.math.abs(skew - clockOffset) > 1_000)');
    expect(KT).toContain('clockOffset = skew');
    expect(KT).toContain('continuation.resumeWithException(EdgeClockChanged())');
    expect(KT).toContain('} catch (_: EdgeClockChanged) {');
    expect(KT).toContain('edgeRequest(text, voice, rate, pitch)');
    const sockets = createMockSpeechSocketPort();
    const speech = new NetworkSpeech({ http: fakeHttp([]), webSocket: sockets });
    const pending = speech.edge('x', { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓' }, 1, 1);
    // 第一次握手 403，Date 头比本机快 30s
    const skew = 30_000;
    sockets.sockets[0]?.fail(new Error('HTTP 403'), {
      status: 403,
      headers: { Date: new Date(Date.now() + skew).toUTCString() },
    });
    // 重试是 promise 链上的下一跳，需要让出一次 microtask
    await Promise.resolve();
    await Promise.resolve();
    // 应当发起第二次（重试）
    expect(sockets.sockets).toHaveLength(2);
    const second = sockets.sockets[1];
    second?.open();
    const head = new TextEncoder().encode('Path:audio\r\n');
    const payload = new Uint8Array(140).fill(3);
    const frame = new Uint8Array(2 + head.length + payload.length);
    frame[0] = (head.length >>> 8) & 0xff;
    frame[1] = head.length & 0xff;
    frame.set(head, 2);
    frame.set(payload, 2 + head.length);
    second?.binary(frame);
    second?.text('Path:turn.end');
    const audio = await pending;
    expect(audio.length).toBe(payload.length);
    // 第二次的 Sec-MS-GEC 与第一次不同（时钟偏移生效）
    const firstUrl = sockets.sockets[0]?.url ?? '';
    const secondUrl = second?.url ?? '';
    expect(firstUrl).not.toBe(secondUrl);
  });

  it('custom() 的请求体 / 头 / 空响应（L132-142）', async () => {
    expect(KT).toContain('.put("model", config.model).put("voice", config.voice)');
    expect(KT).toContain('.put("input", text).put("speed", rate.toDouble()).put("response_format", "mp3")');
    expect(KT).toContain('.header("Accept", "audio/mpeg, audio/*, application/octet-stream")');
    expect(KT).toContain('if (config.token.isNotBlank()) header("Authorization", "Bearer " + config.token)');
    const http = fakeHttp([{ status: 200, body: new Uint8Array([1, 2, 3]), headers: {} }]);
    const speech = new NetworkSpeech({ http, webSocket: createMockSpeechSocketPort() });
    const audio = await speech.custom(
      'hello',
      { url: 'https://tts.example.org/x', token: 'secret', model: 'tts-1', voice: 'alloy' },
      1.5,
    );
    expect(Array.from(audio)).toEqual([1, 2, 3]);
    const request = http.requests[0];
    expect(request?.headers['Authorization']).toBe('Bearer secret');
    expect(request?.headers['Accept']).toBe('audio/mpeg, audio/*, application/octet-stream');
    expect(request?.headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(new TextDecoder().decode(request?.body ?? new Uint8Array(0))) as Record<string, unknown>;
    expect(body).toEqual({ model: 'tts-1', voice: 'alloy', input: 'hello', speed: 1.5, response_format: 'mp3' });
    // 空响应 → 抛错
    const emptyHttp = fakeHttp([{ status: 200, body: new Uint8Array(0), headers: {} }]);
    const emptySpeech = new NetworkSpeech({ http: emptyHttp, webSocket: createMockSpeechSocketPort() });
    await expect(
      emptySpeech.custom('x', { url: 'https://tts.example.org/x', token: '', model: 'm', voice: 'v' }, 1),
    ).rejects.toThrow();
    // 非 2xx → Speech HTTP <code>
    const badHttp = fakeHttp([{ status: 500, body: new Uint8Array(1), headers: {} }]);
    const badSpeech = new NetworkSpeech({ http: badHttp, webSocket: createMockSpeechSocketPort() });
    await expect(
      badSpeech.custom('x', { url: 'https://tts.example.org/x', token: '', model: 'm', voice: 'v' }, 1),
    ).rejects.toThrow('Speech HTTP 500');
  });

  it('signed() / xml() / SSML 模板（L173-176 / L85-88）', () => {
    expect(KT).toContain('private fun signed(value: Float) = (if (value >= 0) "+" else "") + value.toInt()');
    expect(KT).toContain("private fun xml(text: String) = text.filter { it >= ' ' || it == '\\n' || it == '\\t' }");
    expect(signedRate(0)).toBe('+0');
    expect(signedRate(-0.4)).toBe('+0');
    expect(signedRate(-12.7)).toBe('-12');
    expect(signedRate(33.2)).toBe('+33');
    expect(speechXml('a<b>&c')).toBe('a&lt;b&gt;&amp;c');
    expect(speechXml('a\u0001b')).toBe('ab');
    const ssml = edgeSsml('t', { name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: '晓' }, 1.5, 1.5);
    expect(ssml.startsWith('<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN">')).toBe(true);
    expect(ssml).toContain('pitch="+50Hz"');
    expect(ssml).toContain('rate="+50%"');
  });

  it('timestamp 的 SimpleDateFormat 形态（L45-46）', () => {
    expect(KT).toContain("java.text.SimpleDateFormat(\"EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'\", Locale.US)");
    expect(KT).toContain('timeZone = TimeZone.getTimeZone("UTC")');
    // 2026-11-24T08:05:09Z → "Tue Nov 24 2026 08:05:09 GMT+0000 (Coordinated Universal Time)"
    expect(edgeTimestamp(Date.UTC(2026, 10, 24, 8, 5, 9))).toBe(
      'Tue Nov 24 2026 08:05:09 GMT+0000 (Coordinated Universal Time)',
    );
    // 个位数日期补零
    expect(edgeTimestamp(Date.UTC(2026, 0, 5, 0, 0, 0))).toContain('Jan 05 2026 00:00:00');
  });

  it('automaticEdgeVoice 的四语言映射（L183-191）', () => {
    expect(KT).toContain('"zh" -> "zh-CN-XiaoxiaoNeural" to "zh-CN"');
    expect(KT).toContain('"ja" -> "ja-JP-NanamiNeural" to "ja-JP"');
    expect(KT).toContain('"ko" -> "ko-KR-SunHiNeural" to "ko-KR"');
    expect(KT).toContain('else -> "en-US-EmmaMultilingualNeural" to "en-US"');
    expect(automaticEdgeVoice('zh')).toEqual({ name: 'zh-CN-XiaoxiaoNeural', locale: 'zh-CN', label: 'zh-CN-XiaoxiaoNeural' });
    expect(automaticEdgeVoice('ja-JP')).toEqual({ name: 'ja-JP-NanamiNeural', locale: 'ja-JP', label: 'ja-JP-NanamiNeural' });
    expect(automaticEdgeVoice('ko_KR')).toEqual({ name: 'ko-KR-SunHiNeural', locale: 'ko-KR', label: 'ko-KR-SunHiNeural' });
    expect(automaticEdgeVoice('fr')).toEqual({
      name: 'en-US-EmmaMultilingualNeural',
      locale: 'en-US',
      label: 'en-US-EmmaMultilingualNeural',
    });
  });

  it('commonHeaders 的两个固定头（L144-146）', () => {
    expect(commonHeaders()).toEqual({ 'User-Agent': SPEECH_USER_AGENT, 'Accept-Language': SPEECH_ACCEPT_LANGUAGE });
  });

  it('parseHttpDate 与 okhttp getDate 等价（Date 头 → epoch 毫秒）', () => {
    const value = 'Tue, 24 Nov 2026 08:05:09 GMT';
    expect(parseHttpDate(value)).toBe(Date.UTC(2026, 10, 24, 8, 5, 9));
    expect(parseHttpDate(null)).toBeNull();
    expect(parseHttpDate('not a date')).toBeNull();
  });
});
