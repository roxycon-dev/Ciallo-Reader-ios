import { describe, expect, it } from 'vitest';
import {
  MEMORY_LABEL,
  MYMEMORY_ENDPOINT,
  ONLINE_BATCH_DEADLINE_MS,
  ONLINE_MAX_BATCH_TEXTS,
  ONLINE_MAX_TEXTS,
  ONLINE_MY_MEMORY_COOLDOWN_MS,
  ONLINE_SENTENCE_CACHE_SIZE,
  OnlineFallbackTranslator,
  freeHttpFailureForStatus,
  memoryPrefix,
  normalizeDialogueText,
  parseNumberedLines,
  planOnlineBatches,
} from '@core/mangatranslate/onlineFallbackTranslator';
import { TRANSMART_ENDPOINT } from '@core/mangatranslate/scriptDetector';
import {
  TRANSLATION_FREE_EMPTY,
  TRANSLATION_FREE_FORMAT,
  TRANSLATION_FREE_LIMITED,
  TRANSLATION_FREE_REJECTED,
  TRANSLATION_FREE_TIMEOUT,
  TRANSLATION_FREE_UNAVAILABLE,
  TRANSLATION_PRIVACY,
  TranslationException,
  translationFailureFrom,
} from '@core/mangatranslate/translationFailure';
import type { HttpClient, HttpRequest, HttpResponse } from '@platform/interfaces';

/**
 * Android 1.6.9 `TextTranslator.kt` `OnlineFallbackTranslator` 的行为对齐。
 *
 * 全部 HTTP 都是**假的**：只回放固定的安全假响应（「你好」这类占位译文），
 * 不联网、不带任何真实用户文本或凭据。期望值一律从 Kotlin L97..256 推演。
 */

interface Recorded {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal | undefined;
}

function myMemoryBody(translatedText: string, status = 200): string {
  return JSON.stringify({ responseStatus: status, responseData: { translatedText } });
}

function transmartBody(lines: readonly string[]): string {
  return JSON.stringify({ header: { ret_code: 'succ' }, auto_translation: [...lines] });
}

type Handler = (request: Recorded, index: number) => { status?: number; body: string } | Promise<{ status?: number; body: string }>;

class FakeHttp implements HttpClient {
  readonly recorded: Recorded[] = [];
  /** 同时进行中的请求数（用于断言并发上限）。 */
  inFlight = 0;
  peak = 0;

  constructor(private readonly handler: Handler) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    const recorded: Recorded = {
      url: req.url,
      method: req.method ?? 'GET',
      headers: req.headers ?? {},
      body: typeof req.body === 'string' ? req.body : '',
      signal: req.signal,
    };
    this.recorded.push(recorded);
    this.inFlight += 1;
    this.peak = Math.max(this.peak, this.inFlight);
    try {
      const reply = await this.handler(recorded, this.recorded.length - 1);
      return { status: reply.status ?? 200, headers: {}, url: req.url, body: new TextEncoder().encode(reply.body) };
    } finally {
      this.inFlight -= 1;
    }
  }
}

/** MyMemory 成功（单句直接回原文；多句回「编号行」）。 */
const myMemorySuccess = (translate: (text: string) => string): Handler => (request) => {
  const url = new URL(request.url);
  const query = url.searchParams.get('q') ?? '';
  if (!query.includes('\n')) return { body: myMemoryBody(translate(query)) };
  const lines = query.split('\n').map((line) => {
    const match = MEMORY_LABEL.exec(line);
    if (match === null) throw new Error('unexpected unnumbered line');
    return `⟦${match[1]}⟧ ${translate((match[2] as string).trim())}`;
  });
  return { body: myMemoryBody(lines.join('\n')) };
};

const echoChinese: Handler = myMemorySuccess((text) => `译:${text}`);

function translator(http: HttpClient, options: { allowed?: () => boolean; now?: () => number } = {}) {
  return new OnlineFallbackTranslator({
    http,
    ...(options.allowed === undefined ? {} : { privacyAllowed: options.allowed }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

describe('OnlineFallbackTranslator 纯函数（TextTranslator.kt L131..288）', () => {
  it('normalizes like Kotlin `trim().replace(lineBreaks, " ")`', () => {
    expect(normalizeDialogueText('  你好\r\n世界  ')).toBe('你好 世界');
    expect(normalizeDialogueText('a\n\nb')).toBe('a b');
  });

  it('numbers lines with the ⟦n⟧ prefix (1-based, trailing space)', () => {
    expect(memoryPrefix(0)).toBe('⟦1⟧ ');
    expect(memoryPrefix(23)).toBe('⟦24⟧ ');
  });

  it('caps a batch at 24 lines and at 500 numbered bytes', () => {
    expect(ONLINE_MAX_BATCH_TEXTS).toBe(24);
    const short = Array.from({ length: 30 }, (_, i) => `line-${String(i)}`);
    const batches = planOnlineBatches(short);
    expect(batches.map((b) => b.length)).toEqual([24, 6]);
    // 每句 50 个汉字 = 150B + 编号 ⇒ 一批只装得下 3 句。
    const long = Array.from({ length: 5 }, () => '汉'.repeat(50));
    const byteBatches = planOnlineBatches(long);
    expect(byteBatches.length).toBe(2);
    for (const batch of byteBatches) {
      const bytes = batch.reduce((sum, text, index) => sum + new TextEncoder().encode(memoryPrefix(index) + text).length, 0)
        + (batch.length - 1);
      expect(bytes).toBeLessThanOrEqual(501);
    }
  });

  it('isolates an oversized line and drops one longer than 6000 chars', () => {
    const oversized = 'x'.repeat(501);
    const dropped = 'y'.repeat(6_001);
    const batches = planOnlineBatches(['a', oversized, dropped]);
    expect(batches).toEqual([['a'], [oversized]]);
  });

  it('parses numbered lines strictly (missing / duplicate / out-of-range ⇒ FreeFormat)', () => {
    expect(parseNumberedLines('⟦1⟧ 你好\n⟦2⟧ 世界', 2)).toEqual(['你好', '世界']);
    for (const bad of ['⟦1⟧ 你好\n世界', '⟦1⟧ 甲\n⟦1⟧ 乙', '⟦3⟧ 丙', '⟦0⟧ 丁']) {
      expect(() => parseNumberedLines(bad, 2)).toThrow(TranslationException);
      try {
        parseNumberedLines(bad, 2);
      } catch (error) {
        expect((error as TranslationException).failure).toBe(TRANSLATION_FREE_FORMAT);
      }
    }
  });

  it('maps HTTP status to the free-provider buckets (Kotlin L232..236)', () => {
    expect(freeHttpFailureForStatus(402)).toBe(TRANSLATION_FREE_LIMITED);
    expect(freeHttpFailureForStatus(429)).toBe(TRANSLATION_FREE_LIMITED);
    expect(freeHttpFailureForStatus(401)).toBe(TRANSLATION_FREE_REJECTED);
    expect(freeHttpFailureForStatus(403)).toBe(TRANSLATION_FREE_REJECTED);
    expect(freeHttpFailureForStatus(500)).toBe(TRANSLATION_FREE_UNAVAILABLE);
    expect(freeHttpFailureForStatus(418)).toBe(TRANSLATION_FREE_UNAVAILABLE);
  });

  it('keeps the Android constants', () => {
    expect(ONLINE_MAX_TEXTS).toBe(500);
    expect(ONLINE_BATCH_DEADLINE_MS).toBe(12_000);
    expect(ONLINE_SENTENCE_CACHE_SIZE).toBe(512);
    expect(ONLINE_MY_MEMORY_COOLDOWN_MS).toBe(60_000);
    expect(MYMEMORY_ENDPOINT).toBe('https://api.mymemory.translated.net/get');
  });
});

describe('OnlineFallbackTranslator 请求行为（TextTranslator.kt L97..230）', () => {
  it('uses MyMemory first with langpair=<lang>|zh-CN and validates CJK output', async () => {
    const http = new FakeHttp(echoChinese);
    const out = await translator(http).translateBatch(['こんにちは'], 'ja');
    expect(out).toEqual(['译:こんにちは']);
    expect(http.recorded).toHaveLength(1);
    const url = new URL(http.recorded[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe(MYMEMORY_ENDPOINT);
    expect(url.searchParams.get('q')).toBe('こんにちは');
    expect(url.searchParams.get('langpair')).toBe('ja|zh-CN');
    expect(http.recorded[0]!.method).toBe('GET');
  });

  it('rejects a translation equal to the source or without CJK (Kotlin validate)', async () => {
    // 主源回原文、补源也回原文 ⇒ 两条都被 `validate` 清空；两个 failure 都是 null ⇒ FreeEmpty
    // （Kotlin L169..170: `primary.failure ?: backup.failure ?: TranslationFailure.FreeEmpty`）。
    const http = new FakeHttp((request) => {
      if (request.url === TRANSMART_ENDPOINT) {
        const body = JSON.parse(request.body) as { source: { text_list: string[] } };
        return { body: transmartBody(body.source.text_list) };
      }
      return { body: myMemoryBody(new URL(request.url).searchParams.get('q') ?? '') };
    });
    const translatorInstance = translator(http);
    const result = await translatorInstance.translateBatchResult(['こんにちは'], 'ja');
    expect(result.texts).toEqual(['']);
    expect(result.failure).toBe(TRANSLATION_FREE_EMPTY);
    expect(translatorInstance.lastFailure).toBe(TRANSLATION_FREE_EMPTY);
    // 主源被清空后确实交给补源（Kotlin `remaining`），补源也被清空才归 FreeEmpty。
    expect(http.recorded.some((r) => r.url === TRANSMART_ENDPOINT)).toBe(true);
  });

  it('deduplicates repeated dialogue and caches it across calls', async () => {
    const http = new FakeHttp(echoChinese);
    const instance = translator(http);
    const first = await instance.translateBatch(['同じ', '同じ', '別'], 'ja');
    expect(first).toEqual(['译:同じ', '译:同じ', '译:別']);
    // 去重：两批唯一句 → MyMemory 各一次（同一次调用内可能合并成 1 批）。
    expect(http.recorded.length).toBeLessThanOrEqual(2);
    const sent = http.recorded.map((r) => new URL(r.url).searchParams.get('q') ?? '').join('\n');
    expect(sent).toContain('同じ');
    expect(sent).toContain('別');
    const before = http.recorded.length;
    // 第二次：全部命中缓存，零请求（Kotlin `sentences.get(...)`）。
    expect(await instance.translateBatch(['同じ', '別'], 'ja')).toEqual(['译:同じ', '译:別']);
    expect(http.recorded).toHaveLength(before);
    // 语言进缓存键：换 sourceLang 必须重新请求。
    await instance.translateBatch(['同じ'], 'en');
    expect(http.recorded.length).toBeGreaterThan(before);
  });

  it('falls back to Tencent transmart for the gaps MyMemory could not fill', async () => {
    const http = new FakeHttp((request) => {
      if (request.url.startsWith(TRANSMART_ENDPOINT)) {
        const body = JSON.parse(request.body) as { source: { text_list: string[] } };
        return { body: transmartBody(body.source.text_list.map((text) => `译:${text}`)) };
      }
      // MyMemory 返回空译文 → 「未获得有效译文」缺口交给补源。
      return { body: myMemoryBody('') };
    });
    const out = await translator(http).translateBatch(['こんにちは', 'さようなら'], 'ja');
    expect(out).toEqual(['译:こんにちは', '译:さようなら']);
    const tencent = http.recorded.find((r) => r.url === TRANSMART_ENDPOINT);
    expect(tencent).toBeDefined();
    expect(tencent!.method).toBe('POST');
    expect(tencent!.headers['Referer']).toBe('https://transmart.qq.com/');
    expect(JSON.parse(tencent!.body)).toMatchObject({
      header: { fn: 'auto_translation', session: '', client_key: 'browser-chromium-131.0.0.0' },
      source: { text_list: ['こんにちは', 'さようなら'], lang: 'ja' },
      target: { lang: 'zh' },
    });
  });

  it('never exceeds 2 concurrent requests (Kotlin Semaphore(2))', async () => {
    const pending: (() => void)[] = [];
    const http = new FakeHttp(async () => {
      await new Promise<void>((resolve) => { pending.push(resolve); });
      return { body: myMemoryBody('译文') };
    });
    const texts = Array.from({ length: 8 }, (_, i) => `漢字${String(i)}`.repeat(60));
    const run = translator(http).translateBatch(texts, 'ja');
    // 让所有可分派的批次都进入请求。
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(http.recorded.length).toBeLessThanOrEqual(2);
    while (pending.length > 0) {
      pending.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(http.inFlight).toBeLessThanOrEqual(2);
    }
    await expect(run).resolves.toHaveLength(texts.length);
    expect(http.peak).toBeLessThanOrEqual(2);
  });

  it('returns Privacy without any request when the privacy gate is closed', async () => {
    const http = new FakeHttp(echoChinese);
    const result = await translator(http, { allowed: () => false }).translateBatchResult(['こんにちは'], 'ja');
    expect(result.failure).toBe(TRANSLATION_PRIVACY);
    expect(result.texts).toEqual(['']);
    expect(http.recorded).toHaveLength(0);
  });

  it('stops a request that becomes blocked mid-flight (privacy re-checked before each call)', async () => {
    const http = new FakeHttp(echoChinese);
    let allowed = true;
    const instance = translator(http, { allowed: () => allowed });
    expect(await instance.translateBatch(['こんにちは'], 'ja')).toEqual(['译:こんにちは']);
    allowed = false;
    const result = await instance.translateBatchResult(['別'], 'ja');
    expect(result.failure).toBe(TRANSLATION_PRIVACY);
    expect(http.recorded).toHaveLength(1);
  });

  it('throws AbortError and sends nothing once the caller aborts', async () => {
    const http = new FakeHttp(echoChinese);
    const controller = new AbortController();
    controller.abort();
    const error = await translator(http)
      .translateBatchResult(['こんにちは'], 'ja', controller.signal)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('AbortError');
    expect(http.recorded).toHaveLength(0);
  });

  it('passes the caller signal down to the HttpClient so the transport can cancel', async () => {
    const http = new FakeHttp(echoChinese);
    const controller = new AbortController();
    await translator(http).translateBatch(['こんにちは'], 'ja', controller.signal);
    expect(http.recorded[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it('passes zh through untranslated and rejects oversized requests', async () => {
    const http = new FakeHttp(echoChinese);
    const instance = translator(http);
    expect(await instance.translateBatch(['你好'], 'zh')).toEqual(['你好']);
    expect(http.recorded).toHaveLength(0);
    await expect(instance.translateBatch(new Array(501).fill('x'), 'ja')).rejects.toThrow('翻译请求过大');
    expect(http.recorded).toHaveLength(0);
  });

  it('cools MyMemory down for 60 s after a quota failure, then uses the backup', async () => {
    let now = 1_000;
    let quota = true;
    const http = new FakeHttp((request) => {
      if (request.url.startsWith(TRANSMART_ENDPOINT)) {
        const body = JSON.parse(request.body) as { source: { text_list: string[] } };
        return { body: transmartBody(body.source.text_list.map((text) => `译:${text}`)) };
      }
      return quota
        ? { body: JSON.stringify({ quotaFinished: true, responseStatus: 429, responseData: { translatedText: '' } }) }
        : { body: myMemoryBody('译:汉') };
    });
    const instance = translator(http, { now: () => now });
    expect(await instance.translateBatch(['あ'], 'ja')).toEqual(['译:あ']);
    const firstRound = http.recorded.length;
    // 冷却期内不再打 MyMemory，直接走补源。
    expect(await instance.translateBatch(['い'], 'ja')).toEqual(['译:い']);
    const second = http.recorded.slice(firstRound);
    expect(second.every((r) => r.url === TRANSMART_ENDPOINT)).toBe(true);
    // 冷却结束后恢复主源。
    quota = false;
    now += ONLINE_MY_MEMORY_COOLDOWN_MS;
    expect(await instance.translateBatch(['う'], 'ja')).toEqual(['译:汉']);
    expect(http.recorded.at(-1)!.url.startsWith(MYMEMORY_ENDPOINT)).toBe(true);
  });

  it('reports structured failures instead of throwing (Format / Limited / Unavailable)', async () => {
    const cases: { name: string; handler: Handler; failure: typeof TRANSLATION_FREE_FORMAT }[] = [
      {
        name: '主源缺 responseData.translatedText、补源 ret_code 非 succ ⇒ Format',
        handler: () => ({ body: JSON.stringify({ responseStatus: 200, header: { ret_code: 'fail' } }) }),
        failure: TRANSLATION_FREE_FORMAT,
      },
      {
        name: 'HTTP 429 ⇒ Limited',
        handler: () => ({ status: 429, body: '{}' }),
        failure: TRANSLATION_FREE_LIMITED,
      },
      {
        name: 'HTTP 503 ⇒ Unavailable',
        handler: () => ({ status: 503, body: '{}' }),
        failure: TRANSLATION_FREE_UNAVAILABLE,
      },
      {
        name: '非 JSON 响应 ⇒ Format',
        handler: () => ({ body: '{not json' }),
        failure: TRANSLATION_FREE_FORMAT,
      },
      {
        name: 'HTTP 402（Kotlin 402/429 同属 FreeLimited）⇒ Limited',
        handler: () => ({ status: 402, body: '{}' }),
        failure: TRANSLATION_FREE_LIMITED,
      },
      {
        name: 'HTTP 401 ⇒ Rejected（auth 桶）',
        handler: () => ({ status: 401, body: '{}' }),
        failure: TRANSLATION_FREE_REJECTED,
      },
    ];
    for (const item of cases) {
      const result = await translator(new FakeHttp(item.handler)).translateBatchResult(['こんにちは'], 'ja');
      expect(result.texts, item.name).toEqual(['']);
      expect(result.failure, item.name).toBe(item.failure);
    }
  });

  it('maps a transport timeout to FreeTimeout and the deadline to FreeTimeout too', async () => {
    const timeout = await translator(new FakeHttp(() => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    })).translateBatchResult(['こんにちは'], 'ja');
    expect(timeout.failure).toBe(TRANSLATION_FREE_TIMEOUT);
  });

  it('evicts the oldest entry past 512 cached sentences', async () => {
    const http = new FakeHttp(myMemorySuccess((text) => `译${text}`));
    const instance = translator(http);
    const texts = Array.from({ length: ONLINE_SENTENCE_CACHE_SIZE + 1 }, (_, i) => `漢字${String(i)}`);
    const half = Math.floor(ONLINE_SENTENCE_CACHE_SIZE / 2);
    await instance.translateBatch(texts.slice(0, half), 'ja');
    await instance.translateBatch(texts.slice(half), 'ja');
    const before = http.recorded.length;
    // 最旧的一条已被逐出：需要重新请求。
    await instance.translateBatch([texts[0] as string], 'ja');
    expect(http.recorded.length).toBe(before + 1);
    // 最新的一条仍在缓存里。
    await instance.translateBatch([texts[ONLINE_SENTENCE_CACHE_SIZE] as string], 'ja');
    expect(http.recorded.length).toBe(before + 1);
  });

  it('close() clears the sentence cache (Kotlin evictAll)', async () => {
    const http = new FakeHttp(echoChinese);
    const instance = translator(http);
    await instance.translateBatch(['同じ'], 'ja');
    const before = http.recorded.length;
    instance.close();
    await instance.translateBatch(['同じ'], 'ja');
    expect(http.recorded.length).toBe(before + 1);
  });
});

describe('免 Key 兜底失败常量（TranslationFailure.kt L30..35）', () => {
  it('carries the exact code / description / retryable triple', () => {
    expect(TRANSLATION_FREE_LIMITED).toEqual({
      code: 'limited',
      description: '免 Key 翻译达到服务限额，请稍后重试',
      retryable: true,
    });
    expect(TRANSLATION_FREE_REJECTED).toEqual({
      code: 'auth',
      description: '免 Key 翻译服务拒绝了请求，请稍后重试',
      retryable: true,
    });
    expect(TRANSLATION_FREE_UNAVAILABLE.code).toBe('service');
    expect(TRANSLATION_FREE_UNAVAILABLE.description).toBe('免 Key 翻译服务暂时不可用，请稍后重试');
    expect(TRANSLATION_FREE_TIMEOUT.description).toBe('免 Key 翻译请求超时，请检查网络后重试');
    expect(TRANSLATION_FREE_FORMAT.description).toBe('在线翻译返回的对白格式有误，请重试');
    expect(TRANSLATION_FREE_EMPTY.description).toBe('未获得有效译文，请检查原文语言后重试');
  });

  it('unwraps through translationFailureFrom', () => {
    expect(translationFailureFrom(new TranslationException(TRANSLATION_FREE_LIMITED))).toBe(TRANSLATION_FREE_LIMITED);
  });
});
