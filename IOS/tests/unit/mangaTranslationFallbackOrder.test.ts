/**
 * mangaTranslationFallbackOrder.test.ts —— 漫画翻译「三档兜底」的**顺序**、缓存分层与失败归因。
 *
 * Kotlin 权威（全部经 `tests/helpers/androidReference()` 真读，不 hand-copy 数值）：
 *
 *   • `MangaTranslationCore.kt:680..703 translateRecognized` —— 顺序：
 *       `aiConfig?.isValid() != true`（:683-687）→ 直接免 Key 在线（**不试模型**）；
 *       模型档失败时只有 `retryable` 或 `anonymousAiRejected`（:700-701）才降级；
 *       免 Key 档全空时抛**该批次的结构化失败**（:759-760），不是笼统的 Empty。
 *   • `LlmBubbleTranslator.kt:39..43 isValid` —— 阿里百炼（DashScope）必须有 Key。
 *   • `SystemTextTranslation.kt:32/48/29` —— 1800ms 等待上限、60s 能力表缓存、初值 -60_000。
 *   • `TranslationCoordinator.schedule:822..876` —— 先 OCR 层缓存（`ocr-v5`，键不含引擎/译名表），
 *     再译文层缓存（`translation-v3`，键含引擎 + modelTag + 译名表作用域）。
 *
 * 这份用例只覆盖**本仓库此前没钉住**的三处：
 *   ① 配置无效 / 匿名 endpoint 的 401 → 必须落到免 Key，而不是把 auth 错误甩给用户；
 *   ② 免 Key 档的失败要按 `TextTranslator.kt` 的 free-tier 常量分类（limited/auth/service/timeout）；
 *   ③ OCR 层与译文层的缓存键分层：换书（换译名表作用域）只重译、不重识别。
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DEFAULT_COMIC_READER_CONFIG, type ComicBitmap, type ComicReaderConfig } from '@core/comic/comicReaderCore';
import { rectF } from '@core/mangatranslate/index';
import {
  LLM_CALL_TIMEOUT_MS,
  LLM_CONNECT_TIMEOUT_MS,
  LLM_PAGE_DEADLINE_MS,
  LLM_READ_TIMEOUT_MS,
  LLM_WRITE_TIMEOUT_MS,
  isValidLlmConfig,
  type LlmConfig,
} from '@core/mangatranslate/llmTranslator';
import {
  SYSTEM_TRANSLATION_CAPABILITY_TTL_MS,
  SYSTEM_TRANSLATION_INITIAL_CHECKED_AT,
  SYSTEM_TRANSLATION_TIMEOUT_MS,
} from '@core/mangatranslate/systemTextTranslation';
import { TRANSLATION_CACHE_DIR, type PageTranslation, type TranslatedRegion } from '@core/mangatranslate/translationCore';
import { TranslationException, type TranslationFailure } from '@core/mangatranslate/translationFailure';
import { MangaTranslationNetwork } from '@core/mangatranslate/translationNetwork';
import type { PlatformBundle } from '@platform/index';
import type { HttpClient, HttpRequest, HttpResponse, KeyValueStore } from '@platform/interfaces';
import { MangaTranslationRuntime } from '@platform/ios-native/mangaTranslationRuntime';
import { NativeMangaModels } from '@platform/ios-native/nativeMangaModels';
import { InMemorySqliteDatabase, MemoryFileSystem, MemorySecureStore, createWebMockPlatform } from '@platform/web-mock';

import { androidReference } from '../helpers/androidReference';

const KT_DIR = 'app/src/main/java/com/example/mangatranslate';
const readKt = (file: string): string => readFileSync(androidReference(`${KT_DIR}/${file}`), 'utf8');

const CORE_KT = readKt('MangaTranslationCore.kt');
const LLM_KT = readKt('LlmBubbleTranslator.kt');
const SYSTEM_KT = readKt('SystemTextTranslation.kt');
const TEXT_KT = readKt('TextTranslator.kt');

/** 从 Kotlin 原文里取一个数字常量（去掉 `_` 千位分隔符）。找不到就失败 —— 期望值必须来自原文。 */
function kotlinNumber(source: string, pattern: RegExp, name: string): number {
  const match = pattern.exec(source);
  if (match === null) throw new Error(`Kotlin anchor not found: ${name}`);
  return Number.parseInt((match[1] as string).replaceAll('_', ''), 10);
}

/** Kotlin `connectTimeout(8, TimeUnit.SECONDS)` → 8000。 */
function kotlinSeconds(source: string, call: string): number {
  return kotlinNumber(source, new RegExp(`${call}\\((\\d+), TimeUnit\\.SECONDS\\)`, 'u'), call) * 1000;
}

/* ══════════════ 共享夹具 ══════════════ */

const AI_URL = 'http://192.168.1.9:1234/v1/chat/completions';
const DASHSCOPE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const KEYED_AI: LlmConfig = { apiUrl: AI_URL, apiKey: 'sk-fixture', modelName: 'fixture', geminiFormat: false };
const ANONYMOUS_AI: LlmConfig = { ...KEYED_AI, apiKey: '' };

const BITMAP: ComicBitmap = { src: 'blob:manga-page-1', width: 1000, height: 1000 };

const ONLINE: ComicReaderConfig = {
  ...DEFAULT_COMIC_READER_CONFIG,
  translationEnabled: true,
  translationEngine: 'online',
  translationLang: 'auto',
};
const AI: ComicReaderConfig = { ...ONLINE, translationEngine: 'ai' };

const REGION: TranslatedRegion = {
  rect: rectF(10, 10, 990, 990),
  original: 'こんにちは',
  translated: '',
  lang: 'ja',
  vertical: false,
};

const encode = (value: unknown): Uint8Array =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));

function jsonResponse(body: unknown, status = 200): HttpResponse {
  return { status, headers: {}, url: AI_URL, body: encode(body) };
}

/** 免 Key 主源（MyMemory）成功响应：`translatedText` 含 CJK 且 ≠ 原文才会被采纳。 */
function myMemorySuccess(request: HttpRequest): HttpResponse | null {
  return request.url.includes('mymemory')
    ? { status: 200, headers: {}, url: request.url, body: encode({ responseStatus: 200, responseData: { translatedText: '你好' } }) }
    : null;
}

class RecordingHttp implements HttpClient {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly reply: (request: HttpRequest) => HttpResponse) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    return this.reply(req);
  }
}

function memoryKeyValue(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => { map.set(key, value); },
    remove: (key) => { map.delete(key); },
  };
}

interface NetworkHarness {
  readonly network: MangaTranslationNetwork;
  readonly requests: HttpRequest[];
  readonly stages: string[];
  readonly fallbacks: TranslationFailure[];
}

/** `ai` 端点与免 Key 端点的应答都由调用方决定；返回 `null` 表示「不该有这个请求」。 */
type Reply = (request: HttpRequest) => HttpResponse | null;

function networkHarness(reply: Reply = myMemorySuccess): NetworkHarness {
  const requests: HttpRequest[] = [];
  const http: HttpClient = {
    async request(request) {
      requests.push(request);
      const response = reply(request);
      if (response === null) throw new Error('unexpected request: ' + request.url);
      return response;
    },
  };
  return {
    network: new MangaTranslationNetwork(http, memoryKeyValue(), async () => true),
    requests,
    stages: [],
    fallbacks: [],
  };
}

/** `ai` 端点按 `status` 应答，免 Key 端点正常成功。 */
const aiStatus = (status: number): Reply =>
  (request) => (request.url === AI_URL ? jsonResponse('', status) : myMemorySuccess(request));

const translateRegions = () => [{ ...REGION }];

function run(h: NetworkHarness, engine: 'ai' | 'online', config: LlmConfig) {
  return h.network.translate(
    translateRegions(), engine, config, undefined,
    (message) => { h.stages.push(message); },
    (failure) => { h.fallbacks.push(failure); },
  );
}

/* ══════════════ ① Kotlin 原文里的常量（不手抄数值） ══════════════ */

describe('Kotlin 常量锚点（androidReference 真读原文）', () => {
  it('SystemTextTranslation.kt：1800ms 上限 / 60s 能力表 TTL / 初值 -60_000', () => {
    expect(kotlinNumber(SYSTEM_KT, /withTimeoutOrNull\(([\d_]+)L\) \{ translateOnDevice/u, 'timeout'))
      .toBe(SYSTEM_TRANSLATION_TIMEOUT_MS);
    expect(kotlinNumber(SYSTEM_KT, /if \(now - checkedAt >= ([\d_]+)L\)/u, 'ttl'))
      .toBe(SYSTEM_TRANSLATION_CAPABILITY_TTL_MS);
    expect(-kotlinNumber(SYSTEM_KT, /private var checkedAt = -([\d_]+)L/u, 'checkedAt'))
      .toBe(SYSTEM_TRANSLATION_INITIAL_CHECKED_AT);
  });

  it('LlmBubbleTranslator.kt：8s/18s/15s/22s 四档超时 + 28s 整页预算', () => {
    expect(kotlinSeconds(LLM_KT, 'connectTimeout')).toBe(LLM_CONNECT_TIMEOUT_MS);
    expect(kotlinSeconds(LLM_KT, 'readTimeout')).toBe(LLM_READ_TIMEOUT_MS);
    expect(kotlinSeconds(LLM_KT, 'writeTimeout')).toBe(LLM_WRITE_TIMEOUT_MS);
    expect(kotlinSeconds(LLM_KT, 'callTimeout')).toBe(LLM_CALL_TIMEOUT_MS);
    expect(kotlinNumber(LLM_KT, /withTimeout\(([\d_]+)L\)/u, 'page budget')).toBe(LLM_PAGE_DEADLINE_MS);
  });

  it('translateRecognized 的三档**顺序**：配置闸门 → 模型 → 匿名 auth 破例 → 在线结构化失败', () => {
    const invalidGate = CORE_KT.indexOf('if (aiConfig?.isValid() != true) {');
    const aiStage = CORE_KT.indexOf('onStage(tr("大模型翻译对白…"))');
    const anonymous = CORE_KT.indexOf('val anonymousAiRejected = aiConfig.apiKey.isBlank() && fallback.code == "auth"');
    const onlineEmpty = CORE_KT.indexOf('groups.firstNotNullOfOrNull { it.second } ?: TranslationFailure.FreeEmpty');

    expect(invalidGate).toBeGreaterThan(-1);
    expect(aiStage).toBeGreaterThan(-1);
    expect(anonymous).toBeGreaterThan(-1);
    expect(onlineEmpty).toBeGreaterThan(-1);
    // 配置无效的早退**在**播报「大模型翻译对白…」之前（即根本不会请求模型）。
    expect(invalidGate).toBeLessThan(aiStage);
    // 匿名 auth 破例在模型档内，且早于免 Key 档的失败归因。
    expect(aiStage).toBeLessThan(anonymous);
    expect(anonymous).toBeLessThan(onlineEmpty);
    // 免 Key 档的失败归因发生在 translateRegionsOnline 里。
    const onlineFn = CORE_KT.indexOf('private suspend fun translateRegionsOnline');
    expect(onlineFn).toBeGreaterThan(-1);
    expect(onlineFn).toBeLessThan(onlineEmpty);
  });

  it('TextTranslator.kt：freeHttpFailure 的 402/429 → limited、401/403 → auth，其余 service', () => {
    const freeHttp = TEXT_KT.slice(TEXT_KT.indexOf('fun freeHttpFailure'), TEXT_KT.indexOf('fun validate'));
    expect(freeHttp).toContain('402, 429 -> TranslationFailure.FreeLimited');
    expect(freeHttp).toContain('401, 403 -> TranslationFailure.FreeRejected');
    expect(freeHttp).toContain('else -> TranslationFailure.FreeUnavailable');
    // 缺句归因：整段超时 → FreeTimeout，否则第一个非空失败，全空 → FreeEmpty。
    expect(TEXT_KT).toContain('if (failures == null) TranslationFailure.FreeTimeout');
    expect(TEXT_KT).toContain('else failures.firstOrNull { it != null } ?: TranslationFailure.FreeEmpty');
  });
});

/* ══════════════ ② 第一档的入口闸门 ══════════════ */

describe('模型档入口：配置无效不试模型，直接免 Key（MangaTranslationCore.kt:683-687）', () => {
  it('DashScope 必须有 Key（LlmBubbleTranslator.kt:41），匿名局域网 endpoint 仍合法', () => {
    expect(LLM_KT).toContain('return modelName.isNotBlank() && (!isDashScope(url.host) || apiKey.isNotBlank())');
    const dashscope: LlmConfig = { apiUrl: DASHSCOPE_URL, apiKey: '', modelName: 'qwen-flash', geminiFormat: false };
    expect(isValidLlmConfig(dashscope)).toBe(false);
    expect(isValidLlmConfig({ ...dashscope, apiKey: 'sk-x' })).toBe(true);
    // LM Studio / Ollama 这类匿名局域网 endpoint 不受「必须有 Key」影响。
    expect(isValidLlmConfig(ANONYMOUS_AI)).toBe(true);
    // 地址/模型名缺失照旧无效。
    expect(isValidLlmConfig({ ...KEYED_AI, apiUrl: '   ' })).toBe(false);
    expect(isValidLlmConfig({ ...KEYED_AI, modelName: '  ' })).toBe(false);
    expect(isValidLlmConfig({ ...KEYED_AI, apiUrl: 'ftp://192.168.1.9/model' })).toBe(false);
  });

  it('选了 AI 但配置为空 → 一次模型请求都不发，静默走免 Key，不播 AI stage、不报 fallback', async () => {
    const h = networkHarness();
    const result = await run(h, 'ai', { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false });

    expect(result[0]?.translated).toBe('你好');
    expect(h.requests.every((request) => request.url.includes('mymemory'))).toBe(true);
    expect(h.stages).toEqual(['在线翻译对白…']);
    expect(h.fallbacks).toHaveLength(0);
  });

  it('选了 AI 但只有 DashScope 地址（没 Key）→ 同样不试模型', async () => {
    const h = networkHarness();
    const result = await run(h, 'ai', { apiUrl: DASHSCOPE_URL, apiKey: '', modelName: 'qwen-flash', geminiFormat: false });

    expect(result[0]?.translated).toBe('你好');
    expect(h.requests.some((request) => request.url.includes('dashscope'))).toBe(false);
    expect(h.fallbacks).toHaveLength(0);
  });
});

/* ══════════════ ③ 模型档 → 免 Key 的交接条件 ══════════════ */

describe('AI → 免 Key 的交接条件（MangaTranslationCore.kt:700-701）', () => {
  it('匿名 endpoint 的 401 破例降级：只有一次模型请求，然后拿到免 Key 译文 + auth 归因', async () => {
    const h = networkHarness(aiStatus(401));
    const result = await run(h, 'ai', ANONYMOUS_AI);

    expect(h.requests.filter((request) => request.url === AI_URL)).toHaveLength(1);
    expect(h.fallbacks).toHaveLength(1);
    expect(h.fallbacks[0]).toMatchObject({ code: 'auth', retryable: false });
    expect(h.stages).toContain('大模型暂不可用 · 正在用免 Key 机翻…');
    expect(result[0]?.translated).toBe('你好');
  });

  it('配了 Key 的 401 仍然直接上抛（不降级、不发免 Key 请求）', async () => {
    const h = networkHarness(aiStatus(401));
    await expect(run(h, 'ai', KEYED_AI)).rejects.toThrow('HTTP 401');

    expect(h.requests.some((request) => request.url.includes('mymemory'))).toBe(false);
    expect(h.fallbacks).toHaveLength(0);
  });

  it('可重试失败（429）照样降级，并把 limited 交给调用方做非阻断提示', async () => {
    const h = networkHarness(aiStatus(429));
    const result = await run(h, 'ai', KEYED_AI);

    expect(h.fallbacks[0]).toMatchObject({ code: 'limited', retryable: true });
    expect(result[0]?.translated).toBe('你好');
  });
});

/* ══════════════ ④ 免 Key 档的结构化失败 ══════════════ */

describe('免 Key 档失败归因（MangaTranslationCore.kt:759-760）', () => {
  it('全部额度用尽 → 抛 TranslationException(limited)，不是消息文本「未获取到可用译文」', async () => {
    const h = networkHarness(() => jsonResponse('', 429));
    const error = await run(h, 'online', KEYED_AI).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure).toMatchObject({ code: 'limited', retryable: true });
    expect((error as TranslationException).failure.description).toBe('免 Key 翻译达到服务限额，请稍后重试');
  });

  it('免 Key 服务拒绝（401）→ auth（免 Key 档文案，不提示「检查 API Key」）', async () => {
    const h = networkHarness(() => jsonResponse('', 401));
    const error = await run(h, 'online', KEYED_AI).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure.code).toBe('auth');
    expect((error as TranslationException).failure.description).toBe('免 Key 翻译服务拒绝了请求，请稍后重试');
  });
});

/* ══════════════ ⑤ 运行时：分类上屏 + OCR/译文两层缓存 ══════════════ */

const modelsNative = (files: Record<'det' | 'rec' | 'bubble', number>) => ({
  status: async () => ({ files: { ...files } }),
  commit: async () => ({ size: 1 }),
  remove: async () => { /* nothing to remove */ },
  infer: async () => ({ tokens: [] as number[], confidence: [] as number[] }),
  read: async () => ({ data: '' }),
  release: async () => { /* no sessions */ },
});

interface RuntimeHarness {
  readonly runtime: MangaTranslationRuntime;
  readonly fs: MemoryFileSystem;
  readonly ocrCalls: number;
  readonly baked: PageTranslation[];
  readonly glossaries: object[];
}

/** 成功的大模型应答：回显 id，并把译名表 `glossary_used` 记进作用域表（验证隔离）。 */
function runtimeHarness(): RuntimeHarness {
  const fs = new MemoryFileSystem();
  const state = { ocrCalls: 0, baked: [] as PageTranslation[], glossaries: [] as object[] };
  const http = new RecordingHttp((request) => {
    const online = myMemorySuccess(request);
    if (online !== null) return online;
    const payload = JSON.parse(request.body as string) as { messages: { content: string }[] };
    const input = JSON.parse(payload.messages.at(-1)?.content ?? '{}') as {
      glossary: object;
      items: { id: number }[];
    };
    state.glossaries.push(input.glossary);
    return jsonResponse({
      choices: [{ message: { content: JSON.stringify({
        items: input.items.map(({ id }) => ({ id, translation: '译文' })),
        glossary_used: { Alice: '爱丽丝' },
      }) } }],
    });
  });
  const platform: PlatformBundle = {
    ...createWebMockPlatform(),
    fs,
    http,
    db: new InMemorySqliteDatabase(),
    secure: new MemorySecureStore(),
    keyValue: memoryKeyValue(),
  };
  const models = new NativeMangaModels(fs, http, modelsNative({ det: 1, rec: 1, bubble: 1 }));
  const runtime = new MangaTranslationRuntime(platform, {
    maxMemoryBytes: () => 512 * 1024 * 1024,
    privacyAllowed: async () => true,
    models,
    decodePage: async () => ({ image: new Image(), width: 1000, height: 1000 }),
    fingerprint: async () => 'page-fingerprint',
    ocr: async () => {
      state.ocrCalls += 1;
      return [{ ...REGION }];
    },
    bake: async (_page, translation) => {
      state.baked.push(translation);
      return new Blob(['baked'], { type: 'image/png' });
    },
  });
  return {
    runtime,
    fs,
    get ocrCalls() { return state.ocrCalls; },
    get baked() { return state.baked; },
    get glossaries() { return state.glossaries; },
  };
}

describe('运行时：失败分类上屏 + 两层缓存（TranslationCoordinator.schedule:822..876）', () => {
  it('免 Key 限额（429）→ UI 拿到的 failure 是 limited，且没有发布烘焙结果', async () => {
    const fs = new MemoryFileSystem();
    const http = new RecordingHttp(() => jsonResponse('', 429));
    const platform: PlatformBundle = {
      ...createWebMockPlatform(),
      fs,
      http,
      db: new InMemorySqliteDatabase(),
      secure: new MemorySecureStore(),
      keyValue: memoryKeyValue(),
    };
    const models = new NativeMangaModels(fs, http, modelsNative({ det: 1, rec: 1, bubble: 1 }));
    let baked = 0;
    const runtime = new MangaTranslationRuntime(platform, {
      maxMemoryBytes: () => 512 * 1024 * 1024,
      privacyAllowed: async () => true,
      models,
      decodePage: async () => ({ image: new Image(), width: 1000, height: 1000 }),
      fingerprint: async () => 'page-fingerprint',
      ocr: async () => [{ ...REGION }],
      bake: async () => { baked += 1; return new Blob(['baked'], { type: 'image/png' }); },
    });

    const error = await runtime
      .translateWithStatus(BITMAP, ONLINE, new AbortController().signal, () => {})
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure.code).toBe('limited');
    expect((error as TranslationException).failure.retryable).toBe(true);
    expect((error as TranslationException).failure.description).toBe('免 Key 翻译达到服务限额，请稍后重试');
    expect(baked).toBe(0);
  });

  it('先 OCR 层后译文层：同一页换书（换译名表作用域）只重译、不重识别', async () => {
    const h = runtimeHarness();
    await h.runtime.saveConfig({ apiUrl: 'https://ai.example.invalid/v1', apiKey: 'k', modelName: 'm', geminiFormat: false });
    const run = (scope: string) =>
      h.runtime.translateWithStatus(BITMAP, AI, new AbortController().signal, () => {}, scope);

    await run('book-one');
    const afterFirst = (await h.fs.list(TRANSLATION_CACHE_DIR)).sort();
    await run('book-two');
    const afterSecond = (await h.fs.list(TRANSLATION_CACHE_DIR)).sort();

    // 一页只识别一次：OCR 缓存键（`ocr-v5`）不含引擎/译名表作用域。
    expect(h.ocrCalls).toBe(1);
    expect(afterFirst).toHaveLength(2); // ocr-v5 + translation-v3(book-one)
    expect(afterSecond).toHaveLength(3); // 多出 book-two 的译文；OCR 层被复用
    expect(afterSecond.filter((name) => !afterFirst.includes(name))).toHaveLength(1);
    // 两次都真的烘焙了（缓存命中不等于跳过发布）。
    expect(h.baked).toHaveLength(2);
  });
});
