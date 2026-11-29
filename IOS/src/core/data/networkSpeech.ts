/**
 * `data/NetworkSpeech.kt`（191 行）→ `src/core/data/networkSpeech.ts`。
 *
 * 朗读的两条网络通路：
 *
 * - **`custom`**：用户自建的 OpenAI 兼容 TTS 端点（`POST {model, voice, input, speed,
 *   response_format:"mp3"}`，可选 `Authorization: Bearer`）。
 * - **`edge` / `voices`**：微软 Edge Read Aloud 端点。握手要求 `EdgeVoiceProof.value(now)`
 *   生成的 `Sec-MS-GEC` 令牌（见 `@core/data/edgeVoiceProof`，那份逐行移植自 Kotlin）。
 *   **合成走 WebSocket**（SSML 帧 + 二进制音频帧），不是 HTTP。
 *
 * Kotlin → TS 映射
 * ────────────────
 *   L26      `enum class SpeechSource { System, Edge, Custom }`         → `SpeechSource`
 *   L28-35   `data class CustomVoiceService(url, token, model, voice)`  → 同名接口 + `customVoiceServiceValid`
 *   L37      `data class EdgeVoice(name, locale, label)`                → `EdgeVoice`
 *   L39-181  `class NetworkSpeech`                                      → `NetworkSpeech`
 *   L40-41   OkHttp 客户端（`callTimeout 30s` / `connectTimeout 12s` / `followRedirects(false)`）
 *   L42      `endpoint = "https://speech.platform.bing.com/consumer/speech/synthesize/readaloud"`
 *   L44      `voiceName = Regex("^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,40}){2,6}Neural$")`
 *   L45-46   `timestamp`（`EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'`, UTC）
 *   L48-61   `voices()`                                                 → `voices`
 *   L63-70   `edge(text, voice, rate, pitch)`：`EdgeClockChanged` 重试一次
 *   L72-130  `edgeRequest(...)`：WebSocket 会话 + SSML + 音频分帧
 *   L132-142 `custom(text, config, rate)`                               → `custom`
 *   L144-146 `common(url)`：两个固定头                                  → `commonHeaders`
 *   L148-171 `requestBytes(request, limit)`：Date 头校正时钟 + 上限读体   → `requestBytes`
 *   L173     `signed(value)`                                            → `signedRate`
 *   L175-176 `xml(text)`                                                → `speechXml`
 *   L178-180 `MAX_CLIP = 8 * 1024 * 1024`                               → `MAX_SPEECH_CLIP_BYTES`
 *   L183-191 `automaticEdgeVoice(locale)`                               → `automaticEdgeVoice`
 *
 * 四处只有读原文才会注意到的细节
 * ──────────────────────────────
 * 1. **`clockOffset` 由响应的 `Date` 头驱动**（L161-163 与 L122-126）：设备时钟偏 >1s 时
 *    `Sec-MS-GEC` 必错（403），Kotlin 用服务端 `Date` 反推偏移并**重试一次**。
 *    这里保留「仅当偏差 > 1000ms 才更新」的判据 —— 无条件更新会在抖动时来回摆。
 * 2. **音频分帧的前 2 字节是大端头长度**（L98-106）：`head` 必须在 `1..(size-2)`，
 *    且头部文本里必须有一行 `Path:audio`（忽略大小写）。少了这条会把 `turn.end`
 *    的控制帧当音频写进输出。
 * 3. **输出上限判定是 `output.size() + 总长度 - head - 2 > MAX_CLIP`**（L101）：
 *    即「已有 + 本帧 payload」超 8MiB 才抛错，并**取消 socket**（不是 close）。
 * 4. **`edge` 的租户 locale 正则只校验 `[a-zA-Z0-9-]{2,40}`**（L64）：比 `voices()` 的
 *    严格匹配宽，因为 `automaticEdgeVoice` 兜底时 locale 可能是 `zh-CN` 这类短串。
 */
import {
  EDGE_VOICE_PROOF_CLIENT,
  EDGE_VOICE_PROOF_VERSION,
  edgeVoiceProofValue,
} from './edgeVoiceProof';
import { bytesInputStream, readImportBytes } from './importSafety';

/** L26 `enum class SpeechSource { System, Edge, Custom }`。 */
export const SpeechSource = {
  System: 'System',
  Edge: 'Edge',
  Custom: 'Custom',
} as const;
export type SpeechSource = (typeof SpeechSource)[keyof typeof SpeechSource];

/** L28 `data class CustomVoiceService(url, token, model, voice)`。 */
export interface CustomVoiceService {
  readonly url: string;
  readonly token: string;
  readonly model: string;
  readonly voice: string;
}

/** L179 `const val MAX_CLIP = 8 * 1024 * 1024`。 */
export const MAX_SPEECH_CLIP_BYTES = 8 * 1024 * 1024;

/** L42 `endpoint`。 */
export const EDGE_SPEECH_ENDPOINT =
  'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud';
/** L44 `voiceName`。 */
export const EDGE_VOICE_NAME_PATTERN = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,40}){2,6}Neural$/;
/** L64 `voice.locale.matches(Regex("[a-zA-Z0-9-]{2,40}"))`。 */
export const EDGE_LOCALE_PATTERN = /^[a-zA-Z0-9-]{2,40}$/;
/** L40-41 的客户端超时（`callTimeout` / `connectTimeout`）。 */
export const SPEECH_CALL_TIMEOUT_MS = 30_000;
export const SPEECH_CONNECT_TIMEOUT_MS = 12_000;
/** L80 `Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold`。 */
export const EDGE_SPEECH_ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold';
/** L145 `User-Agent`。 */
export const SPEECH_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';
/** L146 `Accept-Language`。 */
export const SPEECH_ACCEPT_LANGUAGE = 'en-US,en;q=0.9';
/** L91 的 speech.config 正文。 */
export const EDGE_SPEECH_CONFIG =
  '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}';

/**
 * L29-34 `CustomVoiceService.valid()`。
 *
 * 明文只允许本机三地址，或 token 为空；URL 不得内嵌凭据或 fragment。
 */
export function customVoiceServiceValid(config: CustomVoiceService): boolean {
  let endpoint: URL;
  try {
    endpoint = new URL(config.url);
  } catch {
    return false;
  }
  if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') return false;
  const localHost = ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname);
  const httpsOrSafe = endpoint.protocol === 'https:' || config.token.trim() === '' || localHost;
  return (
    httpsOrSafe &&
    endpoint.username === '' &&
    endpoint.password === '' &&
    endpoint.hash === '' &&
    config.model.trim() !== '' &&
    config.voice.trim() !== ''
  );
}

/** L37 `data class EdgeVoice(name, locale, label)`。 */
export interface EdgeVoice {
  readonly name: string;
  readonly locale: string;
  readonly label: string;
}

/** `okhttp3.OkHttpClient` 的替身。 */
export interface SpeechHttpClient {
  request(spec: {
    readonly url: string;
    readonly method: 'GET' | 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
    readonly maxBytes?: number;
  }): Promise<{ readonly status: number; readonly body: Uint8Array; readonly headers: Readonly<Record<string, string>> }>;
}

/** WebSocket 句柄（`okhttp3.WebSocket` 的替身）。 */
export interface SpeechWebSocket {
  send(text: string): void;
  close(code: number, reason: string): void;
  cancel(): void;
}

/** WebSocket 回调（`okhttp3.WebSocketListener` 的替身）。 */
export interface SpeechWebSocketHandlers {
  onOpen(): void;
  onTextMessage(text: string): void;
  onBinaryMessage(bytes: Uint8Array): void;
  onClosed(code: number, reason: string): void;
  onFailure(error: Error, response: { readonly status: number; readonly headers: Readonly<Record<string, string>> } | null): void;
}

export interface SpeechWebSocketPort {
  open(url: string, headers: Readonly<Record<string, string>>, handlers: SpeechWebSocketHandlers): SpeechWebSocket;
}

/** L45-46 `timestamp` 的 `SimpleDateFormat` 等价物：`EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (…)'`（UTC）。 */
export function edgeTimestamp(nowMs: number): string {
  const date = new Date(nowMs);
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const weekday = weekdays[date.getUTCDay()] ?? 'Thu';
  const month = months[date.getUTCMonth()] ?? 'Jan';
  const day = String(date.getUTCDate()).padStart(2, '0');
  const year = String(date.getUTCFullYear());
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${weekday} ${month} ${day} ${year} ${hh}:${mm}:${ss} GMT+0000 (Coordinated Universal Time)`;
}

/**
 * L173 `signed(value) = (if (value >= 0) "+" else "") + value.toInt()`。
 *
 * Kotlin 的 `value` 是 `Float`：`(0.9f - 1f) * 100f` 得到 `-10.000002f`，`toInt()` 截断为 `-10`。
 * JS 的 double 会给出 `-9.999999999999998`（截断成 `-9`），所以这里先用 `Math.fround`
 * 把参数按 IEEE-754 单精度还原，再做 `Math.trunc`。
 */
export function signedRate(value: number): string {
  const asFloat = Math.fround(value);
  const rounded = Math.trunc(Number.isFinite(asFloat) ? asFloat : 0);
  return `${rounded >= 0 ? '+' : ''}${String(rounded)}`;
}

/** L175-176 `xml(text)`。 */
export function speechXml(text: string): string {
  return Array.from(text)
    .filter((char) => char >= ' ' || char === '\n' || char === '\t')
    .join('')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** L85-88 的 SSML 模板（`(pitch - 1) * 100` 是 **Float** 运算，见 `signedRate`）。 */
export function edgeSsml(text: string, voice: EdgeVoice, rate: number, pitch: number): string {
  const pitchHz = Math.fround(Math.fround(Math.fround(pitch) - 1) * 100);
  const ratePercent = Math.fround(Math.fround(Math.fround(rate) - 1) * 100);
  return (
    '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ' +
    `xml:lang="${voice.locale}"><voice name="${voice.name}">` +
    `<prosody pitch="${signedRate(pitchHz)}Hz" rate="${signedRate(ratePercent)}%" volume="+0%">` +
    `${speechXml(text)}</prosody></voice></speak>`
  );
}

/** L144-146 `common(url)` 的两个头。 */
export function commonHeaders(): Record<string, string> {
  return {
    'User-Agent': SPEECH_USER_AGENT,
    'Accept-Language': SPEECH_ACCEPT_LANGUAGE,
  };
}

/** L72 `private class EdgeClockChanged : IOException()`。 */
export class EdgeClockChanged extends Error {
  constructor() {
    super('Edge clock changed');
    this.name = 'EdgeClockChanged';
  }
}

/** L178-180 `MAX_CLIP` 的上限读取（`readImportBytes(limit)` 语义）。 */
function limitBytes(bytes: Uint8Array, limit: number): Uint8Array {
  return readImportBytes(bytesInputStream(bytes), limit);
}

function headerValue(headers: Readonly<Record<string, string>>, name: string): string | null {
  const lowered = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowered) return value;
  }
  return null;
}

/** `java.util.Date` 的 HTTP 日期解析（`okhttp` 的 `getDate`）→ epoch 毫秒。 */
export function parseHttpDate(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** L39-181 `internal class NetworkSpeech`。 */
/**
 * Kotlin 1.6.11 `NetworkSpeech.kt:57-68` 的「只取拉丁短名」回退链。
 *
 * 上游注释写明了原因（这也是「选择音色乱码」那个 bug 的修复）：
 * `FriendlyName` 形如 `Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)`，
 * 太长会在窄面板里换行被截断；这里只留短名，列表再拼 `" · locale"`。
 * **只取拉丁字符**：任何非拉丁字符都回退到 `ShortName` 的拉丁部分，
 * 避免个别音色的本地化名字在列表里变成方框/乱码。
 *
 * 五步逐字对应：
 *   1. `candidate = friendly.removePrefix("Microsoft ").substringBefore(" Online").trim()`
 *   2. `latin = candidate.filter { it.code < 0x0250 || it in "·- " }.trim()`
 *   3. `short = latin.ifBlank { name.removeSuffix("Neural").substringAfter(locale + "-", name).trim() }`
 *   4. `short = short.ifBlank { name }`
 *   5. `EdgeVoice(name, locale, short)`
 */
function edgeVoiceShortLabel(name: string, locale: string, friendly: string): string {
  const candidate = friendly.replace(/^Microsoft /u, '').split(' Online')[0]?.trim() ?? '';
  // `it.code < 0x0250 || it in "·- "`：基本拉丁 + 拉丁扩展 A/B 的一部分，外加间隔号与连字符。
  // 用码点判定而不是正则字符类，避免大小写/Unicode 属性在个别引擎上的差异。
  const latin = [...candidate]
    .filter((ch) => (ch.codePointAt(0) ?? 0) < 0x0250 || ch === '·' || ch === '-' || ch === ' ')
    .join('')
    .trim();
  const fromName = (): string => {
    const stripped = name.endsWith('Neural') ? name.slice(0, -'Neural'.length) : name;
    const marker = `${locale}-`;
    const index = stripped.indexOf(marker);
    // Kotlin `substringAfter(locale + "-", name)`：找不到分隔符时**返回默认值 `name`**（不是空串）。
    return index < 0 ? name : stripped.slice(index + marker.length).trim();
  };
  const short = latin !== '' ? latin : fromName();
  return short !== '' ? short : name;
}

export class NetworkSpeech {
  private clockOffset = 0;

  constructor(private readonly deps: { readonly http: SpeechHttpClient; readonly webSocket: SpeechWebSocketPort }) {}

  /** L48-61 `voices()`。 */
  async voices(): Promise<EdgeVoice[]> {
    const url = `${EDGE_SPEECH_ENDPOINT}/voices/list?trustedclienttoken=${EDGE_VOICE_PROOF_CLIENT}`;
    const response = await this.requestBytes({ url, method: 'GET', headers: commonHeaders() }, 2 * 1024 * 1024);
    const json: unknown = JSON.parse(new TextDecoder('utf-8').decode(response));
    if (!Array.isArray(json)) throw new Error('Edge voices 返回非数组');
    const out: EdgeVoice[] = [];
    const limit = Math.min(json.length, 3000);
    for (let index = 0; index < limit; index += 1) {
      const item = json[index] as Record<string, unknown>;
      const name = typeof item['ShortName'] === 'string' ? item['ShortName'] : '';
      const locale = typeof item['Locale'] === 'string' ? item['Locale'] : '';
      const friendly = typeof item['FriendlyName'] === 'string' ? item['FriendlyName'] : name;
      if (EDGE_VOICE_NAME_PATTERN.test(name) && name.toLowerCase().startsWith(`${locale.toLowerCase()}-`)) {
        out.push({ name, locale, label: edgeVoiceShortLabel(name, locale, friendly) });
      }
    }
    return out.sort((a, b) => (a.locale < b.locale ? -1 : a.locale > b.locale ? 1 : 0));
  }

  /** L63-70 `edge(text, voice, rate, pitch)`：时钟变更重试一次。 */
  async edge(text: string, voice: EdgeVoice, rate: number, pitch: number): Promise<Uint8Array> {
    if (!EDGE_VOICE_NAME_PATTERN.test(voice.name) || !EDGE_LOCALE_PATTERN.test(voice.locale)) {
      throw new Error('require failed: voice.name / voice.locale');
    }
    try {
      return await this.edgeRequest(text, voice, rate, pitch);
    } catch (error) {
      if (error instanceof EdgeClockChanged) return this.edgeRequest(text, voice, rate, pitch);
      throw error;
    }
  }

  /** L74-130 `edgeRequest(...)`。 */
  private edgeRequest(text: string, voice: EdgeVoice, rate: number, pitch: number): Promise<Uint8Array> {
    const id = randomUuidWithoutDashes();
    const proof = edgeVoiceProofValue(Date.now() + this.clockOffset);
    const url =
      `${EDGE_SPEECH_ENDPOINT}/edge/v1?TrustedClientToken=${EDGE_VOICE_PROOF_CLIENT}` +
      `&ConnectionId=${id}&Sec-MS-GEC=${proof}&Sec-MS-GEC-Version=${EDGE_VOICE_PROOF_VERSION}`;
    const headers: Record<string, string> = {
      ...commonHeaders(),
      Origin: EDGE_SPEECH_ORIGIN,
      Cookie: `muid=${id.toUpperCase()};`,
    };
    return new Promise<Uint8Array>((resolve, reject) => {
      const output: Uint8Array[] = [];
      let total = 0;
      let settled = false;
      const finish = (error: Error | null, value?: Uint8Array): void => {
        if (settled) return;
        settled = true;
        if (error === null && value !== undefined) resolve(value);
        else reject(error ?? new Error('Edge speech failed'));
      };
      const socket = this.deps.webSocket.open(url, headers, {
        onOpen: () => {
          const ssml = edgeSsml(text, voice, rate, pitch);
          const now = edgeTimestamp(Date.now() + this.clockOffset);
          socket.send(
            `X-Timestamp:${now}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n${EDGE_SPEECH_CONFIG}`,
          );
          socket.send(
            `X-RequestId:${id}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${now}Z\r\nPath:ssml\r\n\r\n${ssml}`,
          );
        },
        onTextMessage: (frame) => {
          const hasEnd = frame.split(/\r?\n/).some((line) => line.toLowerCase() === 'path:turn.end');
          if (!hasEnd) return;
          if (total >= 100) {
            const out = new Uint8Array(total);
            let at = 0;
            for (const chunk of output) {
              out.set(chunk, at);
              at += chunk.length;
            }
            finish(null, out);
          } else {
            finish(new Error('Empty speech output'));
          }
          socket.close(1000, '');
        },
        onBinaryMessage: (bytes) => {
          if (bytes.length < 2) return;
          const head = (((bytes[0] ?? 0) & 0xff) << 8) | ((bytes[1] ?? 0) & 0xff);
          if (head < 1 || head > bytes.length - 2) return;
          const headText = new TextDecoder('utf-8').decode(bytes.subarray(2, 2 + head));
          if (!headText.split(/\r?\n/).some((line) => line.toLowerCase() === 'path:audio')) return;
          const payload = bytes.subarray(2 + head);
          if (total + bytes.length - head - 2 > MAX_SPEECH_CLIP_BYTES) {
            finish(new Error('Speech output exceeds limit'));
            socket.cancel();
            return;
          }
          output.push(payload.slice());
          total += payload.length;
        },
        onClosed: () => {
          finish(new Error('Incomplete speech output'));
        },
        onFailure: (error, response) => {
          if (settled) return;
          const skewDate = response === null ? null : parseHttpDate(headerValue(response.headers, 'Date'));
          const skew = skewDate === null ? null : skewDate - Date.now();
          if (response !== null && response.status === 403 && skew !== null && Math.abs(skew - this.clockOffset) > 1000) {
            this.clockOffset = skew;
            finish(new EdgeClockChanged());
            return;
          }
          finish(error);
        },
      });
    });
  }

  /** L132-142 `custom(text, config, rate)`。 */
  async custom(text: string, config: CustomVoiceService, rate: number): Promise<Uint8Array> {
    if (!customVoiceServiceValid(config)) throw new Error('require failed: config.valid()');
    const body = JSON.stringify({
      model: config.model,
      voice: config.voice,
      input: text,
      speed: rate,
      response_format: 'mp3',
    });
    const headers: Record<string, string> = {
      Accept: 'audio/mpeg, audio/*, application/octet-stream',
      'Content-Type': 'application/json',
    };
    if (config.token.trim() !== '') headers['Authorization'] = `Bearer ${config.token}`;
    const response = await this.deps.http.request({
      url: config.url,
      method: 'POST',
      headers,
      body: new TextEncoder().encode(body),
      maxBytes: MAX_SPEECH_CLIP_BYTES,
    });
    if (response.status < 200 || response.status >= 300) throw new Error(`Speech HTTP ${String(response.status)}`);
    if (response.body.length === 0) throw new Error('Speech 返回空音频');
    return response.body;
  }

  /** L148-171 `requestBytes(request, limit)`。 */
  private async requestBytes(
    spec: { readonly url: string; readonly method: 'GET' | 'POST'; readonly headers: Readonly<Record<string, string>> },
    limit: number,
  ): Promise<Uint8Array> {
    const response = await this.deps.http.request({ ...spec, maxBytes: limit });
    if (response.status < 200 || response.status >= 300) throw new Error(`Speech HTTP ${String(response.status)}`);
    const date = parseHttpDate(headerValue(response.headers, 'Date'));
    if (date !== null && new URL(spec.url).host === 'speech.platform.bing.com') {
      this.clockOffset = date - Date.now();
    }
    const bytes = limitBytes(response.body, limit);
    if (bytes.length === 0) throw new Error('Speech 返回空响应');
    return bytes;
  }
}

function randomUuidWithoutDashes(): string {
  const webCrypto = globalThis.crypto as Crypto | undefined;
  if (webCrypto === undefined) throw new Error('当前环境缺少 crypto.randomUUID');
  return webCrypto.randomUUID().replace(/-/g, '');
}

/** L183-191 `automaticEdgeVoice(locale)` —— 按语言挑默认神经语音。 */
export function automaticEdgeVoice(locale: string): EdgeVoice {
  const language = locale.toLowerCase().split(/[-_]/)[0] ?? '';
  let name = 'en-US-EmmaMultilingualNeural';
  let tag = 'en-US';
  if (language === 'zh') {
    name = 'zh-CN-XiaoxiaoNeural';
    tag = 'zh-CN';
  } else if (language === 'ja') {
    name = 'ja-JP-NanamiNeural';
    tag = 'ja-JP';
  } else if (language === 'ko') {
    name = 'ko-KR-SunHiNeural';
    tag = 'ko-KR';
  }
  return { name, locale: tag, label: name };
}
