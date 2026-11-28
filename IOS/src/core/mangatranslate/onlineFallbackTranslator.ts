/**
 * onlineFallbackTranslator.ts  ←  novel-reader/app/src/main/java/com/example/mangatranslate/TextTranslator.kt
 *                                 `class OnlineFallbackTranslator` (Android 1.6.9, Kotlin L66..289)
 *
 * 免 Key 在线机翻的生产实现（iOS 之前只有 `translationNetwork.onlineBatch`：Transmart → 逐句 Google，
 * 没有去重、没有批次上限、没有缓存、没有并发上限，失败也只以消息文本表达）。
 *
 * 与 Kotlin 逐条对应：
 *   L67..84   构造：OkHttp client（3 s connect / 4 s read / 5 s call）+ `LruCache(512)` +
 *             `Semaphore(2)` + `myMemoryRetryAt` + `lastFailure`
 *             → {@link OnlineFallbackTranslator} 的 `sentences` / `requests` / `myMemoryRetryAt` /
 *               `lastFailure`；传输层换成注入的 {@link HttpClient}
 *             （`HttpRequest.timeoutMs = 5_000` 对应 Kotlin 的 `callTimeout(5, SECONDS)`）。
 *   L85       `prepare(source) = null` → {@link OnlineFallbackTranslator.prepare}。
 *   L86..87   `translate(text, lang)` → {@link OnlineFallbackTranslator.translate}。
 *   L89..93   `translateBatch`：写 `lastFailure`，空列表/有任一非空译文时返回列表，否则 null
 *             → {@link OnlineFallbackTranslator.translateBatch}。
 *   L95       `internal data class BatchResult(texts, failure = null)` → {@link OnlineBatchResult}。
 *   L97..129  `translateBatchResult`：隐私门 → `require(size<=500 && chars<=128_000)` →
 *             `sourceLang == "zh"` 直通 → 规范化（trim + 换行折叠为空格）→ 去重 → 查缓存 →
 *             分批 → `withTimeoutOrNull(12_000)` + `Semaphore(2)` 并发 → 回填 + 失败归因
 *             → {@link OnlineFallbackTranslator.translateBatchResult}。
 *   L131..151 `batches(texts)`：24 句 / 500 UTF-8 字节 / 单句 >500B 单独成批（>6000 字符丢弃）
 *             → {@link planOnlineBatches}。
 *   L153..172 `requestBatch`：MyMemory 主源（限额冷却期内直接 FreeLimited）→ 逐句缺口交腾讯
 *             → 合并失败归因 → {@link OnlineFallbackTranslator.requestBatch}。
 *   L174..194 `requestMyMemory`：`api.mymemory.translated.net/get` + `langpair=<lang>|zh-CN`；
 *             `quotaFinished` / `responseStatus==429` → FreeLimited（并冷却 60 s），
 *             `responseStatus!=200` → `freeHttpFailure`，缺 `responseData.translatedText` → FreeFormat
 *             → {@link OnlineFallbackTranslator.requestMyMemory}。
 *   L196..208 `requestTencent`：`transmart.qq.com/api/imt`，body/headers 复用 `scriptDetector.ts`
 *             里已逐字移植的 {@link buildTransmartBody} / {@link parseTransmart}
 *             → {@link OnlineFallbackTranslator.requestTencent}。
 *   L210..230 `request`：隐私门 → 取消检查 → HTTP → 非 2xx → `freeHttpFailure`；
 *             `InterruptedIOException` → FreeTimeout，`JSONException` → FreeFormat，其余 `from(error)`
 *             → {@link OnlineFallbackTranslator.request}。
 *   L232..236 `freeHttpFailure(status)` → {@link freeHttpFailureForStatus}。
 *   L238..243 `validate`：trim 后必须 ≠ 原文且含 CJK（`\u3400..\u9fff`），否则空串。
 *   L245..256 `parseNumberedLines` → {@link parseNumberedLines}（严格：每行都必须带 `⟦n⟧` 编号、
 *             编号在范围内且不重复，否则 FreeFormat）。
 *   L258..278 `parseTransmart` / `parseGtx`：已由 `scriptDetector.ts` 提供（纯函数，逐字移植）。
 *             `parseGtx` 只保留给旧缓存/导入兼容 —— 在线链路不再向 Google 发请求。
 *   L280      `close()`：`sentences.evictAll()` → {@link OnlineFallbackTranslator.close}。
 *   L282..288 常量：`supportedLanguages = {ja,en,ko}`、`lineBreaks`、`memoryLabel`、
 *             `memoryPrefix`、`numberedLineBytes` → 同名导出。
 *
 * 取消：调用方传入的 `AbortSignal` 既传给 `HttpClient.request`（真实取消网络请求），
 * 也在批次入口处被检查 —— 取消一律抛 `AbortError`，与 Kotlin `ensureActive()` 等价；
 * 只有**内部 12 s 总超时**会被吞成 `FreeTimeout`（对应 `withTimeoutOrNull`）。
 *
 * 隐私：每次 HTTP 之前都重新问一次 `privacyAllowed()`（Kotlin `TranslationPrivacy.allowed(context)`
 * 在 `translateBatchResult` 与 `request` 两处各查一次），隐私关闭返回 `Privacy` 失败且不发请求。
 *
 * `scriptDetector.ts` 里那个同名 stub 类保持不动（它被既有单测的 `planBatch` 断言引用）；
 * 生产链路（`translationNetwork.ts`）走本模块。
 */

import { tr } from '@core/i18n';
import type { HttpClient, HttpRequest } from '@platform/interfaces';
import {
  TRANSMART_ENDPOINT,
  TRANSMART_MAX_TEXTS,
  TRANSMART_MAX_TOTAL_CHARS,
  TRANSMART_REFERER,
  TRANSMART_USER_AGENT,
  buildTransmartBody,
  parseTransmart,
  type TextTranslator,
} from './scriptDetector';
import {
  TRANSLATION_FREE_EMPTY,
  TRANSLATION_FREE_FORMAT,
  TRANSLATION_FREE_LIMITED,
  TRANSLATION_FREE_REJECTED,
  TRANSLATION_FREE_TIMEOUT,
  TRANSLATION_FREE_UNAVAILABLE,
  TRANSLATION_PRIVACY,
  TranslationException,
  translationFailureException,
  translationFailureFrom,
  type TranslationFailure,
} from './translationFailure';

/* ══════════════ Kotlin 常量（L79..80 / L102 / L107..108 / L137..145 / L282..288） ══════════════ */

/** Kotlin L79: `lruCache<String, String>(512)`. */
export const ONLINE_SENTENCE_CACHE_SIZE = 512;
/** Kotlin L80: `Semaphore(2)` —— 同时最多两个批次（⇒ 两个在飞请求）。 */
export const ONLINE_MAX_CONCURRENT_BATCHES = 2;
/** Kotlin L102: `require(texts.size <= 500 && texts.sumOf { it.length } <= 128_000)`. */
export const ONLINE_MAX_TEXTS = TRANSMART_MAX_TEXTS;
export const ONLINE_MAX_TOTAL_CHARS = TRANSMART_MAX_TOTAL_CHARS;
/** Kotlin L108: `withTimeoutOrNull(12_000L)`. */
export const ONLINE_BATCH_DEADLINE_MS = 12_000;
/** Kotlin L77..78: `callTimeout(5, TimeUnit.SECONDS)` —— 单次请求上限。 */
export const ONLINE_REQUEST_TIMEOUT_MS = 5_000;
/** Kotlin L137: 一批最多 24 句。 */
export const ONLINE_MAX_BATCH_TEXTS = 24;
/** Kotlin L137: 一批的编号正文最多 500 UTF-8 字节。 */
export const ONLINE_MAX_BATCH_BYTES = 500;
/** Kotlin L142: 单句 >500B 时只有 `length <= 6000` 才单独成批（否则丢弃）。 */
export const ONLINE_MAX_SINGLE_TEXT_CHARS = 6_000;
/** Kotlin L160: 主源整段 query 的字节上限。 */
export const ONLINE_MAX_QUERY_BYTES = 500;
/** Kotlin L191: `myMemoryRetryAt = elapsedRealtime() + 60_000L`. */
export const ONLINE_MY_MEMORY_COOLDOWN_MS = 60_000;
/** Kotlin L175..177. */
export const MYMEMORY_ENDPOINT = 'https://api.mymemory.translated.net/get';
/** Kotlin L175..177: `langpair = "$language|zh-CN"` —— 目标语言恒为简体中文。 */
export const MYMEMORY_TARGET_LANG = 'zh-CN';
/** Kotlin L285: `Regex("⟦([0-9]+)⟧([^⟦⟧]*)")`. */
export const MEMORY_LABEL = /^⟦([0-9]+)⟧([^⟦⟧]*)$/u;
/** Kotlin L284: `Regex("[\\r\\n]+")`. */
const LINE_BREAKS = /[\r\n]+/gu;
/** Kotlin L283: `setOf("ja", "en", "ko")`. */
export const ONLINE_SUPPORTED_LANGUAGES: ReadonlySet<string> = new Set(['ja', 'en', 'ko']);

/** Kotlin L286: `fun memoryPrefix(index: Int) = "⟦${index + 1}⟧ "`. */
export function memoryPrefix(index: number): string {
  return `⟦${String(index + 1)}⟧ `;
}

const encoder = new TextEncoder();

/** Kotlin `String.toByteArray(Charsets.UTF_8).size`. */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Kotlin L287: `memoryPrefix(index).toByteArray(UTF_8).size + textBytes`. */
export function numberedLineBytes(index: number, textBytes: number): number {
  return utf8ByteLength(memoryPrefix(index)) + textBytes;
}

/** Kotlin L104: `text.trim().replace(lineBreaks, " ")`. */
export function normalizeDialogueText(text: string): string {
  return text.trim().replace(LINE_BREAKS, ' ');
}

/** Kotlin L106 / L115 / L123: `sentences["$sourceLang|$it"]`. */
export function onlineSentenceKey(sourceLang: string, text: string): string {
  return `${sourceLang}|${text}`;
}

/**
 * Kotlin L131..151 `batches(texts)` —— 有序、有界、不重排。
 *
 * 一批封顶 24 句 / 500 个「编号正文」UTF-8 字节；单句 >500B 若 `length <= 6000` 则独占一批，
 * 更长则整句丢弃（Kotlin 只在 `size > 500` 分支内处理，不会进入 pending）。
 */
export function planOnlineBatches(texts: readonly string[]): string[][] {
  const batches: string[][] = [];
  let pending: string[] = [];
  let pendingBytes = 0;
  for (const text of texts) {
    const size = utf8ByteLength(text);
    if (
      pending.length > 0 &&
      (pending.length === ONLINE_MAX_BATCH_TEXTS ||
        pendingBytes + numberedLineBytes(pending.length, size) + 1 > ONLINE_MAX_BATCH_BYTES)
    ) {
      batches.push(pending);
      pending = [];
      pendingBytes = 0;
    }
    if (size > ONLINE_MAX_BATCH_BYTES) {
      if (text.length <= ONLINE_MAX_SINGLE_TEXT_CHARS) batches.push([text]);
    } else {
      pendingBytes += numberedLineBytes(pending.length, size) + (pending.length === 0 ? 0 : 1);
      pending.push(text);
    }
  }
  if (pending.length > 0) batches.push(pending);
  return batches;
}

/** Kotlin L232..236 `freeHttpFailure(status)`. */
export function freeHttpFailureForStatus(status: number): TranslationFailure {
  if (status === 402 || status === 429) return TRANSLATION_FREE_LIMITED;
  if (status === 401 || status === 403) return TRANSLATION_FREE_REJECTED;
  return TRANSLATION_FREE_UNAVAILABLE;
}

/**
 * Kotlin L245..256 `parseNumberedLines(text, size)`.
 *
 * 每一非空行都必须严格匹配 `⟦n⟧译文`，编号落在 `1..size` 且不重复；任何偏差 → FreeFormat
 * （AI/机翻把编号吞掉或编错位时，宁可整批失败也不要错位覆盖气泡）。
 */
export function parseNumberedLines(text: string, size: number): string[] {
  const output: string[] = new Array<string>(size).fill('');
  const seen = new Set<number>();
  for (const line of text.split(/\r?\n/gu)) {
    if (line.trim() === '') continue;
    const match = MEMORY_LABEL.exec(line.trim());
    if (match === null) throw translationFailureException(TRANSLATION_FREE_FORMAT);
    const parsed = Number.parseInt(match[1] as string, 10);
    const index = Number.isFinite(parsed) ? parsed - 1 : Number.NaN;
    if (!(index >= 0 && index < output.length) || seen.has(index)) {
      throw translationFailureException(TRANSLATION_FREE_FORMAT);
    }
    seen.add(index);
    output[index] = (match[2] as string).trim();
  }
  return output;
}

/* ══════════════ 结果形状 ══════════════ */

/** Kotlin L95: `internal data class BatchResult(val texts: List<String>, val failure: TranslationFailure? = null)`. */
export interface OnlineBatchResult {
  readonly texts: string[];
  readonly failure: TranslationFailure | null;
}

export interface OnlineFallbackDependencies {
  /** Android `SharedHttpTransport` + OkHttp；取消/隐私都经这条已存在的通道。 */
  readonly http: HttpClient;
  /** Kotlin `TranslationPrivacy.allowed(context)`；缺省视为允许（无 Context 的场景）。 */
  readonly privacyAllowed?: () => boolean | Promise<boolean>;
  /** 单调时钟（Kotlin `SystemClock.elapsedRealtime()`）；单测可注入。 */
  readonly now?: () => number;
}

/* ══════════════ 生产实现 ══════════════ */

/** Anonymous online translation with bounded batches and repeated-dialogue caching. */
export class OnlineFallbackTranslator implements TextTranslator {
  private readonly http: HttpClient;
  private readonly allowed: () => boolean | Promise<boolean>;
  private readonly now: () => number;
  /** Kotlin `LruCache<String, String>(512)` —— 键为 `lang|原文`，值为已验证译文。 */
  private readonly sentences = new Map<string, string>();
  /** Kotlin `Semaphore(2)`. */
  private readonly requests = new ConcurrencyLimiter(ONLINE_MAX_CONCURRENT_BATCHES);
  /** Kotlin `@Volatile var myMemoryRetryAt = 0L`. */
  private myMemoryRetryAt = 0;
  /** Kotlin `@Volatile var lastFailure: TranslationFailure? = null`. */
  lastFailure: TranslationFailure | null = null;

  constructor(dependencies: OnlineFallbackDependencies) {
    this.http = dependencies.http;
    this.allowed = dependencies.privacyAllowed ?? (() => true);
    this.now = dependencies.now ?? (() => Date.now());
  }

  /** Kotlin L69: `override suspend fun prepare(sourceLang: String): String? = null`. */
  prepare(_sourceLang: string): Promise<string | null> {
    return Promise.resolve(null);
  }

  /** Kotlin L86..87: 单句 = 单元素批次；空白结果视为失败（null）。 */
  async translate(text: string, sourceLang: string, signal?: AbortSignal): Promise<string | null> {
    const lines = await this.translateBatch([text], sourceLang, signal);
    const first = lines?.[0];
    return first !== undefined && first.trim() !== '' ? first : null;
  }

  /** Kotlin L89..93. */
  async translateBatch(
    texts: readonly string[],
    sourceLang: string,
    signal?: AbortSignal,
  ): Promise<string[] | null> {
    const result = await this.translateBatchResult(texts, sourceLang, signal);
    this.lastFailure = result.failure;
    if (result.texts.length === 0) return result.texts;
    return result.texts.some((line) => line.trim() !== '') ? result.texts : null;
  }

  /** Kotlin L97..129 `translateBatchResult`. */
  async translateBatchResult(
    texts: readonly string[],
    sourceLang: string,
    signal?: AbortSignal,
  ): Promise<OnlineBatchResult> {
    // Kotlin 的 `withContext(Dispatchers.IO)` 在进入时就检查取消：已取消则不查隐私、不发请求。
    if (signal?.aborted === true) throw cancellationError();
    if (texts.length === 0) return { texts: [], failure: null };
    if (!await this.allowed()) {
      return { texts: texts.map(() => ''), failure: TRANSLATION_PRIVACY };
    }
    // Kotlin L102 —— `require(...) { tr("翻译请求过大") }` 抛 IllegalArgumentException，
    // `TranslationFailure.from` 归到 `input`；RangeError 在 `translationFailureFrom` 里走同一条分支。
    if (!(texts.length <= ONLINE_MAX_TEXTS && texts.reduce((sum, text) => sum + text.length, 0) <= ONLINE_MAX_TOTAL_CHARS)) {
      throw new RangeError(tr('翻译请求过大'));
    }
    // Kotlin L103: 明确指定中文时原样返回（不翻译自己）。
    if (sourceLang === 'zh') return { texts: [...texts], failure: null };

    const normalized = texts.map(normalizeDialogueText);
    const unique = [...new Set(normalized.filter((text) => text.trim() !== ''))];
    const missing = unique.filter((text) => !this.sentences.has(onlineSentenceKey(sourceLang, text)));
    const chunks = planOnlineBatches(missing);

    const failures = await this.runBatches(chunks, sourceLang, signal);
    const output = normalized.map((text) => this.cached(sourceLang, text) ?? '');
    const incomplete = normalized.some((text, index) => text !== '' && output[index] === '');
    const failure = incomplete
      ? (failures === null
        ? TRANSLATION_FREE_TIMEOUT
        : failures.find((item): item is TranslationFailure => item !== null) ?? TRANSLATION_FREE_EMPTY)
      : null;
    this.lastFailure = failure;
    return { texts: output, failure };
  }

  /**
   * Kotlin L108..122 —— `withTimeoutOrNull(12_000) { chunks.map { async { requests.withPermit { … } } }.awaitAll() }`.
   * 返回 `null` 表示整段超时（`withTimeoutOrNull` 的 null），调用方归因 `FreeTimeout`。
   */
  private async runBatches(
    chunks: readonly string[][],
    sourceLang: string,
    signal?: AbortSignal,
  ): Promise<(TranslationFailure | null)[] | null> {
    if (chunks.length === 0) return [];
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    signal?.addEventListener('abort', abort);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ONLINE_BATCH_DEADLINE_MS);
    try {
      const results = await Promise.all(chunks.map((batch) => this.requests.run(async () => {
        const result = await this.requestBatch(batch, sourceLang, controller.signal);
        result.texts.forEach((translated, index) => {
          if (translated.trim() !== '') this.remember(sourceLang, batch[index] as string, translated);
        });
        return result.failure;
      })));
      return results;
    } catch (error) {
      // 调用方取消：原样上抛（Kotlin `ensureActive()` 的 CancellationException）。
      if (signal?.aborted === true) throw cancellationError();
      // 内部总超时：`withTimeoutOrNull` 吞掉，缺句归因 FreeTimeout。
      if (timedOut) return null;
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  /** Kotlin L153..172. */
  private async requestBatch(
    texts: readonly string[],
    sourceLang: string,
    signal?: AbortSignal,
  ): Promise<OnlineBatchResult> {
    const query = texts.length === 1
      ? (texts[0] as string)
      : texts.map((text, index) => memoryPrefix(index) + text).join('\n');
    const primary = this.now() < this.myMemoryRetryAt
      ? { texts: [], failure: TRANSLATION_FREE_LIMITED }
      : ONLINE_SUPPORTED_LANGUAGES.has(sourceLang) && utf8ByteLength(query) <= ONLINE_MAX_QUERY_BYTES
        ? await this.requestMyMemory(query, texts, sourceLang, signal)
        : { texts: [], failure: null };
    const remaining = texts.map((_, index) => index)
      .filter((index) => (primary.texts[index] ?? '').trim() === '');
    if (remaining.length === 0 || primary.failure === TRANSLATION_PRIVACY) return primary;

    const backup = await this.requestTencent(remaining.map((index) => texts[index] as string), sourceLang, signal);
    const output: string[] = texts.map((_, index) => primary.texts[index] ?? '');
    remaining.forEach((index, offset) => {
      output[index] = backup.texts[offset] ?? '';
    });
    const failure = output.some((text) => text.trim() === '')
      ? (backup.failure === TRANSLATION_PRIVACY
        ? backup.failure
        : primary.failure ?? backup.failure ?? TRANSLATION_FREE_EMPTY)
      : null;
    return { texts: output, failure };
  }

  /** Kotlin L174..194. */
  private async requestMyMemory(
    query: string,
    texts: readonly string[],
    language: string,
    signal?: AbortSignal,
  ): Promise<OnlineBatchResult> {
    const url = `${MYMEMORY_ENDPOINT}?q=${encodeURIComponent(query)}`
      + `&langpair=${encodeURIComponent(`${language}|${MYMEMORY_TARGET_LANG}`)}`;
    const result = await this.request(url, signal, (raw) => {
      const json = parseJsonObject(raw);
      if (json === null) throw translationFailureException(TRANSLATION_FREE_FORMAT);
      const status = optInt(json, 'responseStatus');
      if (optBoolean(json, 'quotaFinished') || status === 429) {
        throw translationFailureException(TRANSLATION_FREE_LIMITED);
      }
      if (status !== 200) throw translationFailureException(freeHttpFailureForStatus(status));
      const data = json['responseData'];
      const translated = data !== null && typeof data === 'object'
        ? (data as Record<string, unknown>)['translatedText']
        : undefined;
      if (typeof translated !== 'string') throw translationFailureException(TRANSLATION_FREE_FORMAT);
      return texts.length === 1 ? [translated] : parseNumberedLines(translated, texts.length);
    });
    if (result.failure === TRANSLATION_FREE_LIMITED) {
      this.myMemoryRetryAt = this.now() + ONLINE_MY_MEMORY_COOLDOWN_MS;
    }
    return this.validate(result, texts);
  }

  /** Kotlin L196..208 —— 腾讯 transmart（body/headers 与 `scriptDetector.ts` 逐字一致）。 */
  private async requestTencent(
    texts: readonly string[],
    sourceLang: string,
    signal?: AbortSignal,
  ): Promise<OnlineBatchResult> {
    const lang = ONLINE_SUPPORTED_LANGUAGES.has(sourceLang) ? sourceLang : 'auto';
    const result = await this.request(TRANSMART_ENDPOINT, signal, (raw) => {
      const parsed = parseTransmart(raw, texts.length);
      // Kotlin `parseTransmart` 还要求每一项都是非空字符串；`scriptDetector.ts` 的移植只校验长度，
      // 这里补上同一条条件（否则空译文会被当成成功，进而错位覆盖气泡）。
      if (parsed === null || parsed.some((value) => value.trim() === '')) {
        throw translationFailureException(TRANSLATION_FREE_FORMAT);
      }
      return parsed;
    }, {
      method: 'POST',
      body: buildTransmartBody(texts, lang),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': TRANSMART_USER_AGENT,
        Referer: TRANSMART_REFERER,
      },
    });
    return this.validate(result, texts);
  }

  /**
   * Kotlin L210..230 `request(request, parse)`.
   *
   * 隐私门在**每次** HTTP 之前重查（Kotlin 同样在 `request` 里再查一次）；取消检查在隐私门前后
   * 各一次，避免取消后还发请求。所有失败都收敛成 `BatchResult.failure`，只有取消/隐私上抛。
   */
  private async request(
    url: string,
    signal: AbortSignal | undefined,
    parse: (raw: string) => string[],
    init: { method?: 'POST'; body?: string; headers?: Record<string, string> } = {},
  ): Promise<OnlineBatchResult> {
    // 走函数而不是内联读属性：TS 会把 `signal?.aborted` 收窄成 `false | undefined`，
    // 后续检查在类型层就成死代码，可 `aborted` 在 await 之间是真会变的。
    const aborted = (): boolean => signal?.aborted === true;
    try {
      if (aborted()) throw cancellationError();
      if (!await this.allowed()) throw translationFailureException(TRANSLATION_PRIVACY);
      if (aborted()) throw cancellationError();
      const request: HttpRequest = {
        url,
        ...(init.method === undefined ? {} : { method: init.method }),
        ...(init.body === undefined ? {} : { body: init.body }),
        headers: init.headers ?? {},
        timeoutMs: ONLINE_REQUEST_TIMEOUT_MS,
        maxResponseBytes: 2 * 1024 * 1024,
        ...(signal === undefined ? {} : { signal }),
      };
      const response = await this.http.request(request);
      if (aborted()) throw cancellationError();
      if (response.status < 200 || response.status >= 300) {
        throw translationFailureException(freeHttpFailureForStatus(response.status));
      }
      return { texts: parse(new TextDecoder().decode(response.body)), failure: null };
    } catch (error) {
      if (aborted()) throw cancellationError();
      return { texts: [], failure: mapOnlineRequestFailure(error) };
    }
  }

  /** Kotlin L238..243 `validate`: trim 后必须 ≠ 原文且含 CJK。 */
  private validate(result: OnlineBatchResult, originals: readonly string[]): OnlineBatchResult {
    return {
      texts: result.texts.map((value, index) => {
        const trimmed = value.trim();
        return trimmed !== originals[index] && /[\u3400-\u9fff]/u.test(trimmed) ? trimmed : '';
      }),
      failure: result.failure,
    };
  }

  /** Kotlin `LruCache` 语义：命中即刷新最近使用顺序，容量超出逐出最旧。 */
  private cached(sourceLang: string, text: string): string | undefined {
    const key = onlineSentenceKey(sourceLang, text);
    const value = this.sentences.get(key);
    if (value === undefined) return undefined;
    this.sentences.delete(key);
    this.sentences.set(key, value);
    return value;
  }

  private remember(sourceLang: string, text: string, translated: string): void {
    const key = onlineSentenceKey(sourceLang, text);
    this.sentences.delete(key);
    this.sentences.set(key, translated);
    while (this.sentences.size > ONLINE_SENTENCE_CACHE_SIZE) {
      const oldest = this.sentences.keys().next();
      if (oldest.done === true) break;
      this.sentences.delete(oldest.value);
    }
  }

  /** Kotlin L280: `override fun close() { sentences.evictAll() }`. */
  close(): void {
    this.sentences.clear();
  }
}

/* ══════════════ 内部工具 ══════════════ */

/** 与 Kotlin `Semaphore(n)` + `withPermit {}` 等价的 FIFO 并发闸。 */
class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly permits: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.permits) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    } else {
      this.active += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.queue.shift();
      if (next === undefined) this.active -= 1;
      else next();
    }
  }
}

function cancellationError(): DOMException {
  return new DOMException('已取消漫画翻译', 'AbortError');
}

/** Kotlin `currentCoroutineContext().ensureActive()` 之后的失败归因（L223..227）。 */
function mapOnlineRequestFailure(error: unknown): TranslationFailure {
  if (error instanceof TranslationException) return error.failure;
  if (error instanceof SyntaxError) return TRANSLATION_FREE_FORMAT;
  if (isTimeoutLike(error)) return TRANSLATION_FREE_TIMEOUT;
  const failure = translationFailureFrom(error);
  return failure.code === 'timeout' ? TRANSLATION_FREE_TIMEOUT : failure;
}

function isTimeoutLike(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/** `org.json` `optInt`: 缺失/非法 → 0。 */
function optInt(o: Record<string, unknown>, key: string): number {
  const value = o[key];
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : 0;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  }
  return 0;
}

/** `org.json` `optBoolean`: 缺失 → false，字符串 `"true"` 也算 true。 */
function optBoolean(o: Record<string, unknown>, key: string): boolean {
  const value = o[key];
  if (typeof value === 'boolean') return value;
  return typeof value === 'string' && value.toLowerCase() === 'true';
}
