/**
 * `MangaTranslationNetwork.translate(..., stage, onFallback?)` —— AI → 免 Key 交接点的结构化归因。
 *
 * 期望全部来自 Android 1.6.9：
 *   - `MangaTranslationCore.kt:689..702` `translateRecognized`：AI 失败 → `llmTranslator.lastFailure
 *     ?: TranslationFailure.Empty` → 可重试（或匿名 401/403）才降级在线，并带回该 failure。
 *   - `TranslationFailure.kt:20..51`：`http(status)` / `from(error)` 的归类与 `retryable`。
 *   - `LlmBubbleTranslator.kt:141..171`：`lastFailure = TranslationFailure.from(e)`，
 *     HTTP 非 2xx 抛 `http(code)`，格式/JSON 失败抛 `Format`。
 *
 * 全部走假 `HttpClient`，不发真实请求。
 */
import { describe, expect, it } from 'vitest';
import type { HttpClient, HttpRequest, HttpResponse, KeyValueStore } from '@platform/interfaces';
import { MangaTranslationNetwork } from '@core/mangatranslate/translationNetwork';
import { rectF } from '../../src/core/mangatranslate/index';
import type { TranslatedRegion } from '@core/mangatranslate/translationCore';
import type { LlmConfig } from '@core/mangatranslate/llmTranslator';
import type { TranslationFailure } from '@core/mangatranslate/translationFailure';

const API_URL = 'https://ai.fixture.test/v1/chat/completions';
const API_KEY = 'sk-fixture-secret-token';
const config: LlmConfig = { apiUrl: API_URL, apiKey: API_KEY, modelName: 'fixture-model', geminiFormat: false };

const region = (original: string, lang: string): TranslatedRegion => ({
  rect: rectF(0, 0, 10, 10), original, translated: '', lang, vertical: false,
});

const regions = (): TranslatedRegion[] => [region('こんにちは', 'ja')];

const memoryStore = new Map<string, string>();
const memory: KeyValueStore = {
  get: (key) => memoryStore.get(key) ?? null,
  set: (key, value) => { memoryStore.set(key, value); },
  remove: (key) => { memoryStore.delete(key); },
};

const encode = (value: unknown): Uint8Array => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));

/** 免 Key 兜底的 MyMemory 成功响应（`responseData.translatedText` 含 CJK 且 ≠ 原文）。 */
const onlineOk = (request: HttpRequest): HttpResponse | null => (
  request.url.includes('mymemory')
    ? { status: 200, headers: {}, url: request.url, body: encode({ responseStatus: 200, responseData: { translatedText: '你好' } }) }
    : null);

interface Harness {
  readonly network: MangaTranslationNetwork;
  readonly requests: HttpRequest[];
  readonly fallbacks: TranslationFailure[];
  readonly stages: string[];
}

/**
 * @param ai 自定义 AI 端点的应答：返回 `HttpResponse`，或直接抛错（网络/超时），或 `null`（不应有请求）。
 */
function harness(ai: (request: HttpRequest) => HttpResponse): Harness {
  const requests: HttpRequest[] = [];
  const http: HttpClient = {
    async request(request) {
      requests.push(request);
      const online = onlineOk(request);
      if (online !== null) return online;
      return ai(request);
    },
  };
  const network = new MangaTranslationNetwork(http, memory, async () => true);
  const fallbacks: TranslationFailure[] = [];
  const stages: string[] = [];
  return { network, requests, fallbacks, stages };
}

const run = (h: Harness, signal?: AbortSignal) => h.network.translate(
  regions(), 'ai', config, signal,
  (message) => { h.stages.push(message); },
  (failure) => { h.fallbacks.push(failure); },
);

const okContent = (content: string): HttpResponse => ({
  status: 200, headers: {}, url: API_URL, body: encode({ choices: [{ message: { content } }] }),
});

const httpStatus = (status: number): (() => HttpResponse) => () => ({ status, headers: {}, url: API_URL, body: encode('') });

describe('MangaTranslationNetwork onFallback (MangaTranslationCore.kt:689..702)', () => {
  it('reports the HTTP status through TranslationFailure.http and still hands off to keyless', async () => {
    const h = harness(httpStatus(429));
    const result = await run(h);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'limited', retryable: true });
    // 免 Key 兜底确实被调用（AI 主源 + 一次重试，共 2 次 AI 请求），且页面拿到了译文。
    expect(h.requests.filter((r) => r.url === API_URL)).toHaveLength(2);
    expect(h.requests.some((r) => r.url.includes('mymemory'))).toBe(true);
    expect(result[0]?.translated).toBe('你好');
    expect(h.stages).toContain('大模型暂不可用 · 正在用免 Key 机翻…');
  });

  it('classifies 5xx as a retryable "service" failure', async () => {
    const h = harness(httpStatus(503));
    await run(h);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'service', retryable: true });
  });

  it('classifies 401 as a non-retryable "auth" failure without firing (it propagates)', async () => {
    // Kotlin `translateRecognized:700` 只对**匿名**（apiKey 为空）的 auth 失败破例降级；
    // iOS 侧 `translationFailureForHttpStatus(401)` 的 `retryable` 是 false，因此配置了 Key
    // 的 401 与 Kotlin 一样直接上抛 —— 交接点不发生，回调也不该触发。
    const h = harness(httpStatus(401));
    await expect(run(h)).rejects.toThrow('HTTP 401');
    expect(h.fallbacks).toHaveLength(0);
    expect(h.requests.some((r) => r.url.includes('mymemory'))).toBe(false);
  });

  it('maps an unparsable model answer to TRANSLATION_FORMAT', async () => {
    const h = harness(() => okContent('抱歉，我无法翻译。'));
    await run(h);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'format', retryable: true });
    expect(h.fallbacks[0]?.description).toBe('服务返回的译文格式不正确，请更换模型或重试');
  });

  it('maps "no usable translation" to TRANSLATION_EMPTY', async () => {
    const h = harness(() => okContent(JSON.stringify({ items: [{ id: 0, translation: '   ' }] })));
    await run(h);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'empty', retryable: true });
  });

  it('maps a request timeout (DOMException TimeoutError) to TRANSLATION_TIMEOUT', async () => {
    const h = harness(() => { throw new DOMException('timeout', 'TimeoutError'); });
    await run(h);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'timeout', retryable: true });
  });

  it('maps a fetch-level TypeError to TRANSLATION_NETWORK', async () => {
    const h = harness(() => { throw new TypeError('Failed to fetch'); });
    await run(h);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'network', retryable: true });
  });

  it('never leaks the endpoint, the API key or a response body', async () => {
    const h = harness(() => okContent('not json'));
    await run(h);
    const failure = h.fallbacks[0] as TranslationFailure;
    const text = `${failure.code} ${failure.description}`;
    expect(text).not.toContain(API_URL);
    expect(text).not.toContain('ai.fixture.test');
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain('not json');
    // 每条 stage 文案同样不得带出地址或令牌。
    for (const message of h.stages) {
      expect(message).not.toContain('ai.fixture.test');
      expect(message).not.toContain(API_KEY);
    }
  });

  it('does not fire when the AI path succeeds', async () => {
    const h = harness(() => okContent(JSON.stringify({ items: [{ id: 0, translation: '你好' }] })));
    const result = await run(h);
    expect(result[0]?.translated).toBe('你好');
    expect(h.fallbacks).toHaveLength(0);
    expect(h.requests.some((r) => r.url.includes('mymemory'))).toBe(false);
  });

  it('does not fire for the plain online engine', async () => {
    const h = harness(httpStatus(500));
    const result = await h.network.translate(regions(), 'online', config, undefined, () => {}, (failure) => {
      h.fallbacks.push(failure);
    });
    expect(result[0]?.translated).toBe('你好');
    expect(h.fallbacks).toHaveLength(0);
    expect(h.requests.every((r) => r.url.includes('mymemory'))).toBe(true);
  });

  it('does not fire when the AI failure is not retryable (it propagates instead)', async () => {
    const h = harness(httpStatus(404));
    await expect(run(h)).rejects.toThrow('HTTP 404');
    expect(h.fallbacks).toHaveLength(0);
    expect(h.requests.some((r) => r.url.includes('mymemory'))).toBe(false);
  });

  it('does not fire on cancellation', async () => {
    const h = harness(httpStatus(429));
    const controller = new AbortController();
    controller.abort();
    await expect(run(h, controller.signal)).rejects.toThrow();
    expect(h.fallbacks).toHaveLength(0);
    expect(h.requests).toHaveLength(0);
  });

  it('keeps the callback optional and tolerant of a throwing observer', async () => {
    const h = harness(httpStatus(429));
    // 旧调用形态（5 个参数）仍然可用。
    const legacy = await h.network.translate(regions(), 'ai', config, undefined, () => {});
    expect(legacy[0]?.translated).toBe('你好');
    expect(h.fallbacks).toHaveLength(0);
    // 观察者抛错不能打断兜底。
    const out = await h.network.translate(regions(), 'ai', config, undefined, () => {}, () => { throw new Error('observer'); });
    expect(out[0]?.translated).toBe('你好');
  });
});
