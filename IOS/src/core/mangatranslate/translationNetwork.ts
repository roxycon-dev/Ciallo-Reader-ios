import type { HttpClient, HttpRequest, KeyValueStore } from '@platform/interfaces';
import {
  LLM_MAX_RESPONSE_BYTES, LLM_PAGE_DEADLINE_MS, LlmGlossary, PROMPT_FALLBACK, buildGeminiRequest, buildLlmUserPayload,
  buildOpenAiCompatibleRequest, isValidLlmConfig, llmBatchGuard, llmTranslateBuckets, parseGeminiContent, parseOpenAiContent,
  parseStrictLlmResponse, sanitizeLlmEndpoint, type LlmConfig, type LlmItem,
} from './llmTranslator';
import {
  TRANSLATION_EMPTY, TRANSLATION_FORMAT, TRANSLATION_FREE_EMPTY, TRANSLATION_PRIVACY, TRANSLATION_TIMEOUT,
  translationFailureException, translationFailureForHttpStatus, translationFailureFrom,
  type TranslationFailure,
} from './translationFailure';
import { OnlineFallbackTranslator } from './onlineFallbackTranslator';
import { SystemTranslationService, type SystemTranslationEngine } from './systemTextTranslation';
import { translationCacheKey, type TranslatedRegion } from './translationCore';
import prompt from './llm_prompt.txt?raw';

/**
 * 内部请求错误。第三/第四个字段是「结构化失败」的唯一来源：
 * `failure` 是抛出点已经确定的常量（格式/空译文/超时/隐私），`status` 是非 2xx 的 HTTP 状态
 * —— 等价 Kotlin `TranslationFailure.http(code)` 的入参，供降级回调归类。
 * 两者都不进入 `message`：描述里既没有 endpoint，也没有 API Key（Kotlin KDoc 同款约束）。
 */
class TranslationRequestError extends Error {
  constructor(message: string, readonly retryable: boolean,
    readonly failure?: TranslationFailure, readonly status?: number) { super(message); }
}

/**
 * AI 降级到免 Key 兜底时的失败归类（Kotlin `MangaTranslationCore.kt:691`
 * `llmTranslator.lastFailure ?: TranslationFailure.Empty`）：
 *   - HTTP 非 2xx → {@link translationFailureForHttpStatus}（= Kotlin `TranslationFailure.http`）
 *   - 译文格式无效 → `format`，整页无可用译文 → `empty`，28 s 截止 → `timeout`
 *     （都在各自抛出点随错误带上常量，避免按 `message` 文本猜）
 *   - 其余（网络层 `TypeError`、运行期异常）→ {@link translationFailureFrom}
 * 取消与非可重试失败不会走到这里（调用方在 catch 里直接上抛）。
 */
function aiFallbackFailure(error: unknown): TranslationFailure {
  if (error instanceof TranslationRequestError) {
    if (error.failure !== undefined) return error.failure;
    if (error.status !== undefined) return translationFailureForHttpStatus(error.status);
    return translationFailureFrom(error);
  }
  // 跨 realm（iframe / worker / jsdom）的 `DOMException` 可能不是 `instanceof Error`，
  // `translationFailureFrom` 的 `isTimeoutLike` 会失手把它降级成 `internal`；这里补一道
  // 只看 `name` 的判定，语义与 Kotlin `SocketTimeoutException` 相同。
  if (typeof error === 'object' && error !== null
    && (error as { name?: unknown }).name === 'TimeoutError') return TRANSLATION_TIMEOUT;
  return translationFailureFrom(error);
}

export class MangaTranslationNetwork {
  /**
   * 免 Key 兜底（Android 1.6.9 `OnlineFallbackTranslator`）：去重 + 24 句/500B 有界批次 +
   * 最多 2 个并发请求 + 重复对白缓存 + 公共免 Key 提供方（MyMemory 主源 / 腾讯 transmart 补源）。
   * 传输层复用本实例注入的 `HttpClient`，隐私门与取消都走它。
   */
  private readonly online: OnlineFallbackTranslator;
  /**
   * Android 1.6.8 三档链的**中间那档**（`SystemTextTranslation.kt`）。
   *
   * Kotlin `translateRegionsOnline`（MangaTranslationCore.kt:744-750）在免 Key 批次之后对
   * **仍为空的气泡**再补一次系统翻译 —— 只有 `remote.failure != Privacy` 时才补，
   * 补完即用（`pending.zip(system)`），不再回落到别的源。
   * 没有注入 `engine` 时（Web、以及没有 OEM 翻译服务的 iOS）这一档恒为 `null`。
   */
  private readonly system: SystemTranslationService;

  constructor(
    private readonly http: HttpClient,
    private readonly preferences: KeyValueStore,
    private readonly privacyAllowed: () => Promise<boolean>,
    system?: { readonly engine?: () => SystemTranslationEngine | null; readonly supported?: () => boolean },
  ) {
    this.online = new OnlineFallbackTranslator({ http, privacyAllowed });
    this.system = new SystemTranslationService(system ?? {});
  }

  private async request(req: HttpRequest, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) throw new DOMException('已取消漫画翻译', 'AbortError');
    if (!await this.privacyAllowed()) throw new TranslationRequestError('隐私模式或无痕浏览下不可翻译', false, TRANSLATION_PRIVACY);
    if (signal?.aborted) throw new DOMException('已取消漫画翻译', 'AbortError');
    // 网络层失败（`fetch` 的 `TypeError` / 超时 `DOMException`）原样上抛，
    // 由 {@link aiFallbackFailure} 走 `translationFailureFrom` —— 与 Kotlin 的
    // `IOException` / `SocketTimeoutException` 分支一致，这里不重新包装。
    const response = await this.http.request({ ...req, ...(signal ? { signal } : {}) });
    if (response.status < 200 || response.status >= 300) {
      // 状态码只作为归类入参（Kotlin `TranslationFailure.http(resp.code)`），不拼进 message。
      throw new TranslationRequestError('翻译请求失败（HTTP ' + response.status + '）', response.status === 408 || response.status === 429 || response.status >= 500, undefined, response.status);
    }
    return new TextDecoder().decode(response.body);
  }

  /**
   * Android 1.6.9 `TextTranslator.kt` L89..93 —— 免 Key 批量翻译。
   *
   * 原来是「Transmart 整批 → 失败后逐句 Google gtx」，没有任何去重/缓存/并发上限，
   * 且重复对白会在每页重复请求。现在整段交给 {@link OnlineFallbackTranslator}：
   * 有界去重批次、最多 2 个并发、重复对白命中缓存、失败归因结构化。
   * 返回与 `texts` 等长的列表（失败元素为空串）；结构化失败经 `lastFailure` 暴露。
   */
  private async onlineBatch(texts: string[], lang: string, signal?: AbortSignal): Promise<string[]> {
    const result = await this.online.translateBatchResult(texts, lang, signal);
    return result.texts;
  }

  /**
   * 最近一次免 Key 兜底的结构化失败（Kotlin `OnlineFallbackTranslator.lastFailure`）。
   * null = 没有失败；运行时与设置面板可据此给出「限额/拒绝/超时」这类可执行提示。
   */
  get lastOnlineFailure(): TranslationFailure | null {
    return this.online.lastFailure;
  }

  clearTextCache(): void {
    this.online.close();
  }

  private async requestAi(config: LlmConfig, instructions: string, batch: readonly LlmItem[],
    glossary: LlmGlossary, timeoutMs: number, signal?: AbortSignal): Promise<Map<number, string>> {
    let url: string, body: string;
    try {
      const payload = buildLlmUserPayload(batch, glossary.snapshot());
      const request = config.geminiFormat ? buildGeminiRequest(config, instructions, payload) : buildOpenAiCompatibleRequest(config, instructions, payload);
      url = sanitizeLlmEndpoint(request.url, config.geminiFormat); body = request.body;
    } catch (error) { throw new TranslationRequestError(error instanceof Error ? error.message : 'API 地址无效', false); }
    const raw = await this.request({ url, method: 'POST', body, redirect: 'error', timeoutMs,
      maxResponseBytes: LLM_MAX_RESPONSE_BYTES, headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {}) } }, signal);
    const content = config.geminiFormat ? parseGeminiContent(raw) : parseOpenAiContent(raw);
    const translations = content && parseStrictLlmResponse(content, batch, glossary);
    if (!translations) throw new TranslationRequestError('大模型译文格式无效', true, TRANSLATION_FORMAT);
    return translations;
  }

  async testConnection(engine: 'ai' | 'online', config: LlmConfig, signal?: AbortSignal): Promise<string> {
    const text = 'Hello, how are you?', start = performance.now();
    let translated: string | undefined;
    if (engine === 'online') {
      translated = (await this.onlineBatch([text], 'en', signal))[0];
    } else {
      const batch = [{ id: 0, text }];
      if (llmBatchGuard(batch, true, config) !== 'proceed') throw new Error('请先配置 AI 地址和模型名');
      translated = (await this.requestAi(config, PROMPT_FALLBACK, batch, LlmGlossary.fromJson(null), 15_000, signal)).get(0);
    }
    if (!translated?.trim()) throw new Error('未获得有效译文，请检查网络');
    return '连接成功 · ' + Math.round(performance.now() - start) + ' ms · ' + translated.trim();
  }

  private async ai(regions: readonly TranslatedRegion[], config: LlmConfig, signal: AbortSignal | undefined,
    glossaryScope: string): Promise<Map<number, string>> {
    const items = llmTranslateBuckets(regions);
    const gate = llmBatchGuard(items, await this.privacyAllowed(), config);
    if (gate !== 'proceed') throw new TranslationRequestError(
      gate === 'privacy-blocked' ? '隐私模式或无痕浏览下不可翻译' : gate === 'oversized' ? '翻译请求过大' : '请先配置自定义 AI 翻译引擎', false,
      gate === 'privacy-blocked' ? TRANSLATION_PRIVACY : undefined);
    const batches: LlmItem[][] = [];
    let chars = 0;
    for (const item of items) {
      if (item.text.length > 6000) throw new TranslationRequestError('单个对白过长', false);
      if (!batches.length || batches.at(-1)!.length >= 20 || chars + item.text.length > 6000) { batches.push([]); chars = 0; }
      batches.at(-1)!.push(item); chars += item.text.length;
    }
    const deadline = Date.now() + LLM_PAGE_DEADLINE_MS, out = new Map<number, string>();
    const glossaryKey = glossaryScope === 'global' ? 'mangaTranslate.glossary'
      : `mangaTranslate.glossary.${(await translationCacheKey(glossaryScope)).slice(0, 24)}`;
    const glossary = LlmGlossary.fromJson(this.preferences.get(glossaryKey) ?? null);
    for (const batch of batches) {
      for (let attempt = 0; ; attempt++) {
        try {
          const remaining = deadline - Date.now();
          if (remaining <= 0) throw new TranslationRequestError('大模型翻译超时', true, TRANSLATION_TIMEOUT);
          const translations = await this.requestAi(config, prompt, batch, glossary, remaining, signal);
          if (signal?.aborted) throw new DOMException('已取消漫画翻译', 'AbortError');
          for (const [id, value] of translations) out.set(id, value);
          this.preferences.set(glossaryKey, glossary.toJson());
          break;
        } catch (error) {
          if (signal?.aborted || attempt > 0 || (error instanceof TranslationRequestError && !error.retryable)) throw error;
          await new Promise<void>((resolve) => setTimeout(resolve, 400));
        }
      }
    }
    return out;
  }

  /**
   * 整页翻译：`ai` 引擎先走自定义大模型，失败自动降级免 Key 兜底（Kotlin `translateRecognized`
   * MangaTranslationCore.kt:680..703）。
   *
   * 三档顺序严格照 Kotlin：
   *   1. `engine == "ai"` **且** `loadConfig().isValid()`（:683-687）才试模型；配置无效时
   *      **直接落到免 Key 在线**（不试 AI、不发 notice、stage 是「在线翻译对白…」）——
   *      无效配置的请求只会 401/超时，白白拖一档。
   *   2. 模型失败后只有 `retryable` 或**匿名 auth** 才降级（:700-701
   *      `anonymousAiRejected = apiKey.isBlank() && fallback.code == "auth"`）。
   *   3. 免 Key 全空时抛该批次的结构化失败（:759-760
   *      `groups.firstNotNullOfOrNull { it.second } ?: TranslationFailure.FreeEmpty`），
   *      让 UI 看到「达到限额 / 超时 / 服务不可用」而不是笼统的「未获得有效译文」。
   *
   * @param onFallback 仅在**真正发生 AI → 免 Key 交接**的那一处调用（即下面那个 catch），
   *   普通 `online` 引擎、成功、取消、以及非可重试失败（直接上抛）都不会触发。
   *   参数是这次降级的**原始 AI 失败**（Kotlin `llmTranslator.lastFailure`）：
   *   HTTP 状态 → `TranslationFailure.http(status)`，格式 → `format`，空译文 → `empty`，
   *   28 s 截止 → `timeout`，网络层 → `translationFailureFrom`。
   *   失败对象只含 `code` / `description` / `retryable`：不含 endpoint、API Key 或响应体。
   */
  async translate(regions: readonly TranslatedRegion[], engine: string, config: LlmConfig, signal?: AbortSignal,
    stage: (message: string) => void = () => {},
    onFallback?: (failure: TranslationFailure) => void,
    glossaryScope = 'global'): Promise<TranslatedRegion[]> {
    if (!regions.length) return [];
    // Kotlin :683-686 —— `val aiConfig = if (engine == "ai") llmTranslator.loadConfig() else null;
    // if (aiConfig?.isValid() != true) return translateRegionsOnline(ocr, onStage)`。
    if (engine === 'ai' && isValidLlmConfig(config)) {
      stage('大模型翻译对白…');
      try {
        const out = await this.ai(regions, config, signal, glossaryScope);
        const translated = regions.map((region, index) => ({ ...region, translated: out.get(index)?.trim() ?? '' }));
        if (translated.some((region) => region.translated)) return translated;
        throw new TranslationRequestError('大模型未返回可用译文', true, TRANSLATION_EMPTY);
      } catch (error) {
        if (signal?.aborted) throw error;
        const failure = aiFallbackFailure(error);
        // Kotlin :700-701 —— 匿名 endpoint 的 401/403 不是「用户配错了」，仍可走免 Key。
        const anonymousAiRejected = config.apiKey.trim() === '' && failure.code === 'auth';
        if (error instanceof TranslationRequestError && !error.retryable && !anonymousAiRejected) throw error;
        // ← 唯一的交接点：先归类，再播报 stage，最后通知宿主。回调抛错不打断兜底。
        stage('大模型暂不可用 · 正在用免 Key 机翻…');
        try { onFallback?.(failure); } catch { /* 观察者异常不影响翻译 */ }
      }
    } else stage('在线翻译对白…');
    const grouped = new Map<string, number[]>(), result = regions.map((region) => ({ ...region }));
    regions.forEach((region, index) => {
      const list = grouped.get(region.lang) ?? []; list.push(index); grouped.set(region.lang, list);
    });
    // Kotlin :735-753 —— 每个语言一组并发；这里按组顺序串行取得「该组的结构化失败」。
    const failures: (TranslationFailure | null)[] = [];
    for (const [lang, indexes] of grouped) {
      const sources = indexes.map((index) => regions[index]!.original);
      const batch = await this.online.translateBatchResult(sources, lang, signal);
      const texts = [...batch.texts];
      /**
       * Kotlin :744-750 —— 免 Key 批次之后，对**仍为空**的气泡补一次系统翻译（第 2 档）：
       * ```kotlin
       * val pending = output.indices.filter { output[it].isBlank() }
       * if (pending.isNotEmpty() && remote.failure != TranslationFailure.Privacy) {
       *     val system = systemTranslation.translate(pending.map(texts::get), language).orEmpty()
       *     pending.zip(system).forEach { (position, text) -> output[position] = text }
       * }
       * ```
       * 三处细节照抄：① 隐私被拒时**不**补（系统服务同样是外发）；② 补完不回落到第四源；
       * ③ 失败归因仍用 `remote.failure`（系统档能补上就不抛，补不上就抛免 Key 的原因）。
       * `texts` 与 `sources` 等长，`pending` 是**组内下标**，和 Kotlin 一致。
       */
      const pending = texts.map((text, position) => (text.trim() === '' ? position : -1))
        .filter((position) => position >= 0);
      if (pending.length > 0 && batch.failure !== TRANSLATION_PRIVACY) {
        const system = await this.system.translate(
          pending.map((position) => sources[position] as string),
          lang,
          signal,
        ).catch(() => null);
        if (system !== null && system !== undefined) {
          pending.forEach((position, offset) => { texts[position] = system[offset] ?? ''; });
        }
      }
      indexes.forEach((index, offset) => { result[index]!.translated = texts[offset]?.trim() ?? ''; });
      failures.push(batch.failure);
    }
    if (!result.some((region) => region.translated)) {
      // Kotlin :759-760 —— 抛第一个非空的分组失败；全空才用 `FreeEmpty`。
      throw translationFailureException(failures.find((failure) => failure !== null) ?? TRANSLATION_FREE_EMPTY);
    }
    return result;
  }
}
