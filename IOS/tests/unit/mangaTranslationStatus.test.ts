import { describe, expect, it } from 'vitest';
import { DEFAULT_COMIC_READER_CONFIG, type ComicBitmap, type ComicReaderConfig } from '@core/comic/comicReaderCore';
import { rectF } from '@core/mangatranslate/index';
import { TRANSMART_ENDPOINT } from '@core/mangatranslate/scriptDetector';
import {
  TranslationException,
} from '@core/mangatranslate/translationFailure';
import type { PageTranslation, TranslatedRegion } from '@core/mangatranslate/translationCore';
import type { PlatformBundle } from '@platform/index';
import type { HttpClient, HttpRequest, HttpResponse, KeyValueStore } from '@platform/interfaces';
import {
  TRANSLATION_PARTIAL,
  MangaTranslationRuntime,
  type MangaTranslationPage,
} from '@platform/ios-native/mangaTranslationRuntime';
import { NativeMangaModels } from '@platform/ios-native/nativeMangaModels';
import { InMemorySqliteDatabase, MemoryFileSystem, MemorySecureStore, createWebMockPlatform } from '@platform/web-mock';

/**
 * E101 —— 整页翻译的**结构化结果**（Android `TranslationCoordinator.schedule` :880-905）。
 *
 * 权威：
 *   :881  `if (translation.regions.isEmpty()) bakedKeys.add(cacheKey)` → 没识别到内容 = 静默 null；
 *   :882  `else throw TranslationFailure.Empty.exception()`            → 有内容无译文 = Empty；
 *   :898  `regions.any { it.translated.isBlank() }` → `partial`（可重试）但**结果照常发布**；
 *   :902  `fallbackReason` → `已切换备用翻译 · <原因>` 非阻断提示；
 *   :874  `if (fallbackReason == null && hasUsableText && all translated) write(...)` → 部分/空/兜底不落盘；
 *   :897  `ensureActive()` —— 烘焙之后仍要确认取消。
 *
 * 所有端口都是假的：内存 FS / 假 OCR / 假烘焙 / 假 HTTP。不联网、不加载 ONNX、不碰 DOM 画布。
 * 状态形状严格是 `{ bitmap, failure?, notice? }`，不多不少。
 */

const BITMAP: ComicBitmap = { src: 'blob:manga-page-1', width: 1000, height: 1000 };

const ONLINE: ComicReaderConfig = {
  ...DEFAULT_COMIC_READER_CONFIG,
  translationEnabled: true,
  translationEngine: 'online',
  translationLang: 'auto',
};

const AI: ComicReaderConfig = { ...ONLINE, translationEngine: 'ai' };

const JA: TranslatedRegion = {
  rect: rectF(10, 10, 490, 490),
  original: 'こんにちは',
  translated: '',
  lang: 'ja',
  vertical: false,
};

const EN: TranslatedRegion = {
  rect: rectF(510, 10, 990, 490),
  original: 'Hello',
  translated: '',
  lang: 'en',
  vertical: false,
};

class RecordingHttp implements HttpClient {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly reply: (request: HttpRequest) => HttpResponse) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    return this.reply(req);
  }
}

function jsonResponse(body: unknown, status = 200): HttpResponse {
  return { status, headers: {}, url: TRANSMART_ENDPOINT, body: new TextEncoder().encode(JSON.stringify(body)) };
}

/** 腾讯 `parseTransmart` 只认 `header.ret_code === 'succ'` + 等长数组。 */
const transmartSuccess = () => jsonResponse({ header: { ret_code: 'succ' }, auto_translation: ['译文'] });

/** MyMemory 主源一律给一个解析不了的对象，让链路稳定落到腾讯补源。 */
function onlineReply(succeeds: (original: string) => boolean) {
  return (request: HttpRequest): HttpResponse => {
    if (!request.url.includes(TRANSMART_ENDPOINT)) return jsonResponse({});
    const body = JSON.parse(request.body as string) as { source?: { text_list?: string[] } };
    const first = body.source?.text_list?.[0] ?? '';
    return succeeds(first) ? transmartSuccess() : jsonResponse({ header: { ret_code: 'fail' } });
  };
}

function memoryKeyValue(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => { map.set(key, value); },
    remove: (key) => { map.delete(key); },
  };
}

const modelsNative = (files: Record<'det' | 'rec' | 'bubble', number>) => ({
  status: async () => ({ files: { ...files } }),
  commit: async () => ({ size: 1 }),
  remove: async () => { /* nothing to remove */ },
  infer: async () => ({ tokens: [] as number[], confidence: [] as number[] }),
  read: async () => ({ data: '' }),
  release: async () => { /* no sessions */ },
});

interface HarnessOptions {
  readonly reply?: (request: HttpRequest) => HttpResponse;
  readonly ocr?: () => Promise<TranslatedRegion[]>;
  readonly bake?: (translation: PageTranslation, controller: AbortController) => Promise<Blob>;
  readonly privacyAllowed?: () => Promise<boolean>;
}

function harness(options: HarnessOptions = {}) {
  const fs = new MemoryFileSystem();
  const http = new RecordingHttp(options.reply ?? transmartSuccess);
  const models = new NativeMangaModels(fs, http, modelsNative({ det: 1, rec: 1, bubble: 1 }));
  const platform: PlatformBundle = {
    ...createWebMockPlatform(),
    fs,
    http,
    db: new InMemorySqliteDatabase(),
    secure: new MemorySecureStore(),
    keyValue: memoryKeyValue(),
  };
  const ocrCalls: MangaTranslationPage[] = [];
  const baked: PageTranslation[] = [];
  const controller = new AbortController();

  const runtime = new MangaTranslationRuntime(platform, {
    maxMemoryBytes: () => 512 * 1024 * 1024,
    privacyAllowed: options.privacyAllowed ?? (async () => true),
    models,
    decodePage: async () => ({ image: new Image(), width: 1000, height: 1000 }),
    fingerprint: async () => 'page-fingerprint',
    ocr: async (target) => {
      ocrCalls.push(target);
      return options.ocr ? options.ocr() : [{ ...JA }];
    },
    bake: async (_target, translation) => {
      baked.push(translation);
      return options.bake ? options.bake(translation, controller) : new Blob(['baked'], { type: 'image/png' });
    },
  });

  return { runtime, http, ocrCalls, baked, controller };
}

function status(runtime: MangaTranslationRuntime, config: ComicReaderConfig, signal = new AbortController().signal) {
  return runtime.translateWithStatus(BITMAP, config, signal, () => {});
}

describe('结构化整页翻译结果（MangaTranslationCore.kt:880-905）', () => {
  it('完整成功 → 只含 bitmap，没有 failure/notice，且落盘缓存', async () => {
    const h = harness();
    const result = await status(h.runtime, ONLINE);
    expect(Object.keys(result).sort()).toEqual(['bitmap']);
    expect(result.bitmap).toBeInstanceOf(Blob);
    expect(h.baked).toHaveLength(1);
    // 二次同页：命中缓存 → 不再 OCR、不再发请求（证明完整译文确实写进了缓存）。
    const requests = h.http.requests.length;
    await status(h.runtime, ONLINE);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.http.requests).toHaveLength(requests);
  });

  it('clears both page files and the online sentence cache', async () => {
    const h = harness();
    await status(h.runtime, ONLINE);
    const requests = h.http.requests.length;
    await h.runtime.clearCache();
    await status(h.runtime, ONLINE);
    expect(h.ocrCalls).toHaveLength(2);
    expect(h.http.requests.length).toBeGreaterThan(requests);
  });

  it('keeps AI glossaries and page translations separate across books', async () => {
    const glossaries: object[] = [];
    const h = harness({ reply: (request) => {
      const payload = JSON.parse(request.body as string) as { messages: { content: string }[] };
      const input = JSON.parse(payload.messages.at(-1)?.content ?? '{}') as {
        glossary: object; items: { id: number }[];
      };
      glossaries.push(input.glossary);
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({
        items: input.items.map(({ id }) => ({ id, translation: `译文${String(glossaries.length)}` })),
        glossary_used: { Alice: `爱丽丝${String(glossaries.length)}` },
      }) } }] });
    } });
    await h.runtime.saveConfig({ apiUrl: 'https://ai.example.invalid/v1', apiKey: '', modelName: 'test', geminiFormat: false });
    const run = (scope: string, config = AI) =>
      h.runtime.translateWithStatus(BITMAP, config, new AbortController().signal, () => {}, scope);
    await run('book-one');
    await run('book-two');
    await run('book-one', { ...AI, translationLang: 'en' });
    expect(glossaries).toEqual([{}, {}, { Alice: '爱丽丝1' }]);
    expect(h.baked.map(({ regions }) => regions[0]?.translated)).toEqual(['译文1', '译文2', '译文3']);
  });

  it('没识别到内容（regions 为空）→ bitmap:null，不算失败、不烘焙、不缓存', async () => {
    const h = harness({ ocr: async () => [] });
    const first = await status(h.runtime, ONLINE);
    expect(first).toEqual({ bitmap: null });
    expect(h.baked).toHaveLength(0);
    expect(h.http.requests).toHaveLength(0);
    // 没写缓存：再翻回这一页仍会重新识别。
    const second = await status(h.runtime, ONLINE);
    expect(second).toEqual({ bitmap: null });
    expect(h.ocrCalls).toHaveLength(2);
  });

  it('识别到内容但没有可用译文 → 抛免 Key 档的结构化失败（可重试），不是静默 null', async () => {
    const h = harness({ reply: onlineReply(() => false) });
    const error = await status(h.runtime, ONLINE).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TranslationException);
    // Kotlin `translateRecognized` 的在线分支（:759-760）把这一批的 `failure` 原样抛出，
    // 所以 UI 看到的是免 Key 档归因（这里是 'service'），而不是笼统的 `Empty`。
    expect((error as TranslationException).failure.code).toBe('service');
    expect((error as TranslationException).failure.retryable).toBe(true);
    expect(h.baked).toHaveLength(0);
    // 无可用译文时重试会请求翻译，OCR 结果仍可复用。
    const requests = h.http.requests.length;
    await status(h.runtime, ONLINE).catch(() => {});
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.http.requests.length).toBeGreaterThan(requests);
  });

  it('部分气泡缺译文 → 照常烘焙发布，failure=partial（可重试），且不缓存', async () => {
    const h = harness({
      ocr: async () => [{ ...JA }, { ...EN }],
      reply: onlineReply((original) => original === 'こんにちは'),
    });
    const result = await status(h.runtime, ONLINE);
    expect(result.bitmap).toBeInstanceOf(Blob);
    expect(result.failure).toEqual(TRANSLATION_PARTIAL);
    expect(result.failure?.code).toBe('partial');
    expect(result.failure?.retryable).toBe(true);
    expect(result.notice).toBeUndefined();
    // 烘焙用的是「有译文 + 缺译文」的完整一页：缺译气泡保留原文，不会被抹掉。
    expect(h.baked).toHaveLength(1);
    expect(h.baked[0]?.regions.map((region) => region.translated)).toEqual(['译文', '']);
    // 部分译文不落盘。重试复用原文，重新向引擎请求。
    const requests = h.http.requests.length;
    await status(h.runtime, ONLINE);
    expect(h.ocrCalls).toHaveLength(1);
    expect(h.http.requests.length).toBeGreaterThan(requests);
  });

  it('AI 降级到免 Key 兜底 → 非阻断 notice，结果可发布且不缓存', async () => {
    const h = harness({
      reply: (request) => (request.url.includes(TRANSMART_ENDPOINT)
        ? transmartSuccess()
        : jsonResponse({}, 500)),
    });
    await h.runtime.saveConfig({ apiUrl: 'https://ai.example.invalid/v1', apiKey: 'k', modelName: 'm', geminiFormat: false });
    const result = await status(h.runtime, AI);
    expect(result.bitmap).toBeInstanceOf(Blob);
    expect(result.failure).toBeUndefined();
    expect(result.notice).toBe('已切换备用翻译 · 翻译服务暂时不可用（500），请稍后重试');
    const requests = h.http.requests.length;
    await status(h.runtime, AI);
    expect(h.http.requests.length).toBeGreaterThan(requests);
    await status(h.runtime, ONLINE);
    expect(h.ocrCalls).toHaveLength(1);
  });

  it('烘焙后取消 → 抛 AbortError，不发布已烘焙结果', async () => {
    const h = harness({
      bake: async (_translation, controller) => {
        controller.abort();
        return new Blob(['baked'], { type: 'image/png' });
      },
    });
    const error = await status(h.runtime, ONLINE, h.controller.signal).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('AbortError');
    expect(h.baked).toHaveLength(1);
  });

  it('烘焙后隐私关闭 → bitmap:null，不发布也不缓存', async () => {
    let afterBake = false;
    const h = harness({
      privacyAllowed: async () => !afterBake,
      bake: async () => {
        afterBake = true;
        return new Blob(['baked'], { type: 'image/png' });
      },
    });
    const result = await status(h.runtime, ONLINE);
    expect(result).toEqual({ bitmap: null });
  });

  it('translate() 保持 Blob|null 兼容：partial 仍返回 Blob，空内容返回 null', async () => {
    const partial = harness({
      ocr: async () => [{ ...JA }, { ...EN }],
      reply: onlineReply((original) => original === 'こんにちは'),
    });
    await expect(partial.runtime.translate(BITMAP, ONLINE, new AbortController().signal, () => {}))
      .resolves.toBeInstanceOf(Blob);

    const empty = harness({ ocr: async () => [] });
    await expect(empty.runtime.translate(BITMAP, ONLINE, new AbortController().signal, () => {}))
      .resolves.toBeNull();
  });
});
