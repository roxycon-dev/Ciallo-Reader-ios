/**
 * mangaTranslationTiers.test.ts —— 漫画翻译的**三档顺序**与两条只在 iOS 侧才暴露的缺口。
 *
 * 权威（全部经 `tests/helpers/androidReference()` 真读 Kotlin 原文，不手抄数值）：
 *
 *   • `MangaTranslationCore.kt:719..727 recognizeForTranslation` —— OCR 之后的三步：
 *       ① `ocr.isEmpty() && regions.any { it.lines.isNotEmpty() }` → `Ocr`；
 *       ② `japanesePage = forcedLang == "ja" || (forcedLang == null && ocr.any { it.lang == "ja" })`；
 *       ③ `if (japanesePage && it.lang == "zh") it.copy(lang = "ja")` **再**
 *          `.filter { it.lang.isNotBlank() && it.lang != "zh" }`。
 *     第 ③ 步是本次修掉的真实缺口：`ScriptDetector` 把纯汉字判 `zh`（中文书不能误翻日文），
 *     日语页上「漢字だけの台詞」于是被整条丢掉、永不翻译。
 *
 *   • `MangaTranslationCore.kt:744..750 translateRegionsOnline` —— 三档里的**第一→第二档
 *     交接**：免 Key 批次之后，对仍为空的气泡补一次 `systemTranslation.translate(...)`，
 *     且只在 `remote.failure != TranslationFailure.Privacy` 时补。
 *
 *   • `SystemTextTranslation.kt:29..93` —— 第 2 档的两道时间闸：
 *     `withTimeoutOrNull(1_800L)` 与 `if (now - checkedAt >= 60_000L)`，`checkedAt` 初值 `-60_000L`。
 *
 *   • `MangaTranslationCore.kt:554 / :614` —— `if (ocrReady) OcrEngine else Models`：
 *     模型在、会话/推理失败是 `ocr_init`，模型不在才是 `models`。
 *
 *   • `MangaTranslationCore.kt:87 translation 缓存` —— `if(f.length()>4MB) { f.delete(); return null }`。
 *
 * 全部端口都是假的：内存 FS、假 OCR、假烘焙、假 HTTP、假系统翻译引擎。不联网、不加载 ONNX。
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DEFAULT_COMIC_READER_CONFIG, type ComicBitmap, type ComicReaderConfig } from '@core/comic/comicReaderCore';
import { rectF } from '@core/mangatranslate/index';
import {
  SYSTEM_TRANSLATION_CAPABILITY_TTL_MS,
  SYSTEM_TRANSLATION_INITIAL_CHECKED_AT,
  SYSTEM_TRANSLATION_TIMEOUT_MS,
  SystemTranslationService,
  type SystemTranslationCapability,
  type SystemTranslationEngine,
  type SystemTranslationReply,
} from '@core/mangatranslate/systemTextTranslation';
import { recognizeForTranslationFilter } from '@core/mangatranslate/translationCore';
import {
  TRANSLATION_CACHE_DIR,
  TRANSLATION_CACHE_MAX_FILE_BYTES,
  type PageTranslation,
  type TranslatedRegion,
} from '@core/mangatranslate/translationCore';
import {
  TRANSLATION_OCR,
  TRANSLATION_OCR_ENGINE,
  TRANSLATION_PRIVACY,
  TranslationException,
} from '@core/mangatranslate/translationFailure';
import { MangaTranslationNetwork } from '@core/mangatranslate/translationNetwork';
import type { PlatformBundle } from '@platform/index';
import type { HttpClient, HttpRequest, HttpResponse, KeyValueStore } from '@platform/interfaces';
import { MangaTranslationRuntime } from '@platform/ios-native/mangaTranslationRuntime';
import { NativeMangaModels } from '@platform/ios-native/nativeMangaModels';
import { InMemorySqliteDatabase, MemoryFileSystem, MemorySecureStore, createWebMockPlatform } from '@platform/web-mock';

import { androidReference } from '../helpers/androidReference';

/* ══════════════ Kotlin 原文（唯一期望来源） ══════════════ */

const KT_DIR = 'app/src/main/java/com/example/mangatranslate';
const readKt = (file: string): string => readFileSync(androidReference(`${KT_DIR}/${file}`), 'utf8');

const CORE_KT = readKt('MangaTranslationCore.kt');
const SYSTEM_KT = readKt('SystemTextTranslation.kt');
const FAILURE_KT = readKt('TranslationFailure.kt');

/** 从 Kotlin 原文里取一个数字常量（去掉 `_` 千位分隔符）。找不到就失败。 */
function kotlinNumber(source: string, pattern: RegExp, name: string): number {
  const match = pattern.exec(source);
  if (match === null) throw new Error(`Kotlin anchor not found: ${name}`);
  return Number.parseInt((match[1] as string).replaceAll('_', ''), 10);
}

/* ══════════════ 共享夹具 ══════════════ */

const BITMAP: ComicBitmap = { src: 'blob:manga-page-1', width: 1000, height: 1000 };
const ONLINE: ComicReaderConfig = {
  ...DEFAULT_COMIC_READER_CONFIG,
  translationEnabled: true,
  translationEngine: 'online',
  translationLang: 'auto',
};

const region = (over: Partial<TranslatedRegion> = {}): TranslatedRegion => ({
  rect: rectF(10, 10, 490, 490),
  original: 'こんにちは',
  translated: '',
  lang: 'ja',
  vertical: false,
  ...over,
});

const encode = (value: unknown): Uint8Array =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));

function jsonResponse(body: unknown, status = 200): HttpResponse {
  return { status, headers: {}, url: 'https://fixture.invalid', body: encode(body) };
}

/** 免 Key 主源成功：`translatedText` 含 CJK 且 ≠ 原文才会被采纳。 */
const myMemorySuccess = (request: HttpRequest): HttpResponse | null => (request.url.includes('mymemory')
  ? jsonResponse({ responseStatus: 200, responseData: { translatedText: '你好' } })
  : null);

/**
 * 免 Key 兜底的**按句**成功应答：MyMemory 主源对单句直接给 `translatedText`，
 * 多句走腾讯 transmart 的等长数组（假响应只有这一种形状能被 `parseTransmart` 接受）。
 * 两条源都成功时 `requestBatch` 不会再有缺口。
 */
function keylessSuccess(request: HttpRequest): HttpResponse | null {
  if (request.url.includes('mymemory')) {
    const count = (request.url.match(/⟦/gu) ?? []).length;
    if (count === 0) return jsonResponse({ responseStatus: 200, responseData: { translatedText: '你好' } });
    return jsonResponse({});
  }
  if (request.url.includes('transmart')) {
    const body = JSON.parse(request.body as string) as { source?: { text_list?: string[] } };
    const texts = body.source?.text_list ?? [];
    return jsonResponse({ header: { ret_code: 'succ' }, auto_translation: texts.map(() => '译') });
  }
  return null;
}

function memoryKeyValue(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => { map.set(key, value); },
    remove: (key) => { map.delete(key); },
  };
}

class RecordingHttp implements HttpClient {
  readonly requests: HttpRequest[] = [];

  constructor(public reply: (request: HttpRequest) => HttpResponse) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    return this.reply(req);
  }
}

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
  readonly http: RecordingHttp;
  readonly keyValue: KeyValueStore;
  readonly ocrCalls: string[][];
  readonly baked: PageTranslation[];
  /** 可替换的假 OCR 端口（默认每页一条 `ja` 气泡）。 */
  ocr: (forcedLang: string | null) => Promise<TranslatedRegion[]>;
}

function runtimeHarness(options: {
  readonly ocr?: (forcedLang: string | null) => Promise<TranslatedRegion[]>;
  readonly reply?: (request: HttpRequest) => HttpResponse;
  readonly modelsReady?: boolean;
  readonly bake?: (translation: PageTranslation) => Promise<Blob>;
  /** 复用另一个 harness 的 FS / http / keyValue（同一页缓存键的第二阶段）。 */
  readonly storage?: RuntimeHarness;
} = {}): RuntimeHarness {
  const fs = options.storage?.fs ?? new MemoryFileSystem();
  const keyValue = options.storage?.keyValue ?? memoryKeyValue();
  const http = options.storage?.http
    ?? new RecordingHttp(options.reply ?? ((request) => keylessSuccess(request) ?? jsonResponse({})));
  if (options.reply !== undefined) http.reply = options.reply;
  const ready = options.modelsReady !== false;
  const models = new NativeMangaModels(fs, http, modelsNative(ready
    ? { det: 1, rec: 1, bubble: 1 }
    : { det: 0, rec: 0, bubble: 0 }));
  const platform: PlatformBundle = {
    ...createWebMockPlatform(),
    fs,
    http,
    db: new InMemorySqliteDatabase(),
    secure: new MemorySecureStore(),
    keyValue,
  };
  const ocrCalls: string[][] = [];
  const baked: PageTranslation[] = [];
  const harness: { ocr: (forcedLang: string | null) => Promise<TranslatedRegion[]> } = {
    ocr: options.ocr ?? (async () => [region()]),
  };
  const runtime = new MangaTranslationRuntime(platform, {
    maxMemoryBytes: () => 512 * 1024 * 1024,
    privacyAllowed: async () => true,
    models,
    decodePage: async () => ({ image: new Image(), width: 1000, height: 1000 }),
    fingerprint: async () => 'page-fingerprint',
    ocr: async (_page, forcedLang) => {
      ocrCalls.push(forcedLang === null ? ['auto'] : [forcedLang]);
      return harness.ocr(forcedLang);
    },
    bake: async (_page, translation) => {
      baked.push(translation);
      if (options.bake) return options.bake(translation);
      return new Blob(['baked'], { type: 'image/png' });
    },
  });
  return {
    runtime, fs, http, keyValue, ocrCalls, baked,
    get ocr() { return harness.ocr; },
    set ocr(next: (forcedLang: string | null) => Promise<TranslatedRegion[]>) { harness.ocr = next; },
  };
}

const run = (runtime: MangaTranslationRuntime, config: ComicReaderConfig = ONLINE) =>
  runtime.translateWithStatus(BITMAP, config, new AbortController().signal, () => {});

/* ══════════════ ① Kotlin 锚点 ══════════════ */

describe('Kotlin 锚点（androidReference 真读原文）', () => {
  it('SystemTextTranslation.kt：1800ms 上限 / 60s 能力表 TTL / 初值 -60_000', () => {
    expect(kotlinNumber(SYSTEM_KT, /withTimeoutOrNull\(([\d_]+)L\) \{ translateOnDevice/u, 'timeout'))
      .toBe(SYSTEM_TRANSLATION_TIMEOUT_MS);
    expect(kotlinNumber(SYSTEM_KT, /if \(now - checkedAt >= ([\d_]+)L\)/u, 'ttl'))
      .toBe(SYSTEM_TRANSLATION_CAPABILITY_TTL_MS);
    expect(-kotlinNumber(SYSTEM_KT, /private var checkedAt = -([\d_]+)L/u, 'checkedAt'))
      .toBe(SYSTEM_TRANSLATION_INITIAL_CHECKED_AT);
  });

  it('翻译键 + OCR 键的版本标记与 Kotlin 的 `translationKey@engine-lang-tag-vN` 形状一致', () => {
    // Kotlin :843 `val enginePrefix = "$translationKey@$engine-${forcedLang ?: "auto"}-$modelTag-v3"`
    // Kotlin :858 `val ocrKey = "$translationKey@ocr-v5-${forcedLang ?: "auto"}@$fingerprint"`
    expect(CORE_KT).toContain('@$engine-${forcedLang ?: "auto"}-$modelTag-v3');
    expect(CORE_KT).toContain('@ocr-v5-${forcedLang ?: "auto"}@$fingerprint');
    // 译文层缓存键必须比 OCR 层多一个 engine/modelTag 维度（换书只重译、不重识别）。
    expect(CORE_KT.indexOf('val engineKey')).toBeLessThan(CORE_KT.indexOf('val ocrKey'));
  });

  it('TranslationFailure.kt：ocr_init 与 ocr 是两个不同常量（iOS 目前只用到 ocr —— 见 gaps）', () => {
    expect(FAILURE_KT).toContain(
      'val OcrEngine = TranslationFailure("ocr_init", "OCR 引擎加载失败，请关闭翻译后重新开启", true)',
    );
    expect(FAILURE_KT).toContain(
      'val Ocr = TranslationFailure("ocr", "文字识别未成功，请检查清晰度或选择原文语言", true)',
    );
    expect(TRANSLATION_OCR.code).toBe('ocr');
    // `ocr_init` 在 Kotlin 只覆盖「会话/引擎建不起来」（:554 / :614 的 `?: throw`）。
    // iOS 的 OCR 端口只有一个 `Error`、没有这个信号，所以不臆造它 —— 常量本身仍然是
    // 从 Kotlin 逐字移植的（`translationFailure.ts` 已导出），留给接入原生会话错误码时用。
    expect(TRANSLATION_OCR_ENGINE.code).toBe('ocr_init');
  });

  it('MangaTranslationCore.kt:744..750 —— 系统翻译是免 Key 之后的**补缺**，不是新的主源', () => {
    const pending = CORE_KT.indexOf('val pending = output.indices.filter { output[it].isBlank() }');
    const privacySkip = CORE_KT.indexOf('if (pending.isNotEmpty() && remote.failure != TranslationFailure.Privacy) {');
    const systemCall = CORE_KT.indexOf('val system = systemTranslation.translate(pending.map(texts::get), language).orEmpty()');
    const zip = CORE_KT.indexOf('pending.zip(system).forEach');
    expect(pending).toBeGreaterThan(-1);
    expect(privacySkip).toBeGreaterThan(pending);
    expect(systemCall).toBeGreaterThan(privacySkip);
    // 补完就写回 `output`，后面没有第三个网络源。
    expect(zip).toBeGreaterThan(systemCall);
    expect(CORE_KT.slice(zip)).not.toContain('transmart.qq.com');
  });

  it('MangaTranslationCore.kt:719..727 —— 日语页的 zh→ja 改判发生在 zh 过滤**之前**', () => {
    const japanesePage = CORE_KT.indexOf('val japanesePage = forcedLang == "ja"');
    const relabel = CORE_KT.indexOf('.map { if (japanesePage && it.lang == "zh") it.copy(lang = "ja") else it }');
    const filter = CORE_KT.indexOf('.filter { it.lang.isNotBlank() && it.lang != "zh" }');
    expect(japanesePage).toBeGreaterThan(-1);
    expect(relabel).toBeGreaterThan(japanesePage);
    expect(filter).toBeGreaterThan(relabel);
  });

  it('MangaTranslationCore.kt:87 —— 超限缓存文件必须被删除', () => {
    expect(CORE_KT).toContain('if(f.length()>4L*1024*1024) { f.delete(); return null }');
    expect(TRANSLATION_CACHE_MAX_FILE_BYTES).toBe(4 * 1024 * 1024);
  });

  it('MangaTranslationCore.kt:554 / :614 —— ocrReady 分流 OcrEngine / Models', () => {
    expect(CORE_KT).toContain(
      'pageRegionDetector() ?: throw (if (ocrReady) TranslationFailure.OcrEngine else TranslationFailure.Models).exception()',
    );
    expect(CORE_KT).toContain(
      'recognizer() ?: throw (if (ocrReady) TranslationFailure.OcrEngine else TranslationFailure.Models).exception()',
    );
  });
});

/* ══════════════ ② recognizeForTranslation 的语言闸门 ══════════════ */

describe('recognizeForTranslation 的语言闸门（MangaTranslationCore.kt:719-727）', () => {
  it('日语页：纯汉字气泡改判 ja 后保留，而不是被当成中文丢掉', () => {
    const ocr = [region({ lang: 'zh', original: '少年' }), region({ lang: 'ja', original: 'こんにちは' })];
    // forcedLang == null 但页内有 ja ⇒ japanesePage
    expect(recognizeForTranslationFilter(ocr, null).map((r) => r.lang)).toEqual(['ja', 'ja']);
    // 显式选了日文 ⇒ 一律按日语页处理
    expect(recognizeForTranslationFilter([region({ lang: 'zh' })], 'ja').map((r) => r.lang)).toEqual(['ja']);
    // 只改 lang，不动矩形/原文/竖排
    const [only] = recognizeForTranslationFilter([region({ lang: 'zh', original: '少年', vertical: true })], 'ja');
    expect(only).toMatchObject({ lang: 'ja', original: '少年', vertical: true });
  });

  it('中文页 / 英文页：zh 与空语言照旧丢弃（Kotlin 的 `!= "zh" && isNotBlank`）', () => {
    const mixed = [region({ lang: 'zh' }), region({ lang: '' }), region({ lang: ' ', original: 'x' }), region({ lang: 'en' })];
    // 页内没有任何 ja 且是 auto ⇒ 不是日语页
    expect(recognizeForTranslationFilter(mixed, null).map((r) => r.lang)).toEqual(['en']);
    expect(recognizeForTranslationFilter([region({ lang: 'zh' })], 'en')).toEqual([]);
    expect(recognizeForTranslationFilter([region({ lang: 'zh' })], 'zh')).toEqual([]);
  });

  it('顺序保持、只做一次 map（第一处 ja 之前就出现的 zh 也会改判）', () => {
    const ocr = [region({ lang: 'zh', original: '甲' }), region({ lang: 'en', original: 'B' }), region({ lang: 'ja', original: 'あ' })];
    expect(recognizeForTranslationFilter(ocr, null).map((r) => r.original)).toEqual(['甲', 'B', 'あ']);
  });
});

describe('运行时的语言闸门（同一 Kotlin 段，经 translateWithStatus）', () => {
  it('auto 日语页上的 zh 气泡仍被翻译并烘焙（此前整页只剩 0 条 → 静默不译）', async () => {
    const h = runtimeHarness({
      ocr: async () => [region({ lang: 'ja', original: 'こんにちは' }), region({ lang: 'zh', original: '少年' })],
    });
    const outcome = await run(h.runtime);
    // 两条都拿到译文：若 zh 那条被丢掉，`translated` 只会有一条。
    expect(outcome.bitmap).toBeInstanceOf(Blob);
    expect(h.baked).toHaveLength(1);
    expect(h.baked[0]?.regions.map((r) => r.lang)).toEqual(['ja', 'ja']);
    expect(h.baked[0]?.regions.every((r) => r.translated !== '')).toBe(true);
  });

  it('纯中文页仍然整页跳过：没有外发请求，也不再报 Empty', async () => {
    const h = runtimeHarness({ ocr: async () => [region({ lang: 'zh', original: '少年漫画' })] });
    const outcome = await run(h.runtime);
    // Kotlin :880-881 —— regions 为空 ⇒ 静默 null（不是 Empty 异常）
    expect(outcome).toEqual({ bitmap: null });
    expect(h.http.requests).toHaveLength(0);
    expect(h.baked).toHaveLength(0);
  });

  it('强制日文时 `forcedLang` 原样进 OCR（Kotlin `forcedLang ?: ScriptDetector.detect`）', async () => {
    const h = runtimeHarness({ ocr: async () => [region({ lang: 'ja' })] });
    await run(h.runtime, { ...ONLINE, translationLang: 'ja' });
    expect(h.ocrCalls).toEqual([['ja']]);
  });
});

/* ══════════════ ③ 第 2 档：1800ms 上限 + 60s 能力表缓存 ══════════════ */

const capability = (over: Partial<SystemTranslationCapability> = {}): SystemTranslationCapability => ({
  state: 'STATE_ON_DEVICE',
  sourceLanguage: 'ja',
  targetLanguage: 'zh',
  targetScript: 'Hans',
  ...over,
});

const reply = (texts: readonly (string | null)[]): SystemTranslationReply => ({
  status: 'TRANSLATION_STATUS_SUCCESS',
  values: texts.map((text) => (text === null
    ? null
    : { statusCode: 'STATUS_SUCCESS', text })),
});

interface EngineHarness {
  readonly engine: SystemTranslationEngine;
  readonly counters: { capabilities: number; translates: number; languages: string[] };
}

function engineHarness(options: {
  readonly caps?: readonly SystemTranslationCapability[];
  readonly translate?: (texts: readonly string[], lang: string) => Promise<SystemTranslationReply | null>;
} = {}): EngineHarness {
  const counters = { capabilities: 0, translates: 0, languages: [] as string[] };
  return {
    engine: {
      capabilities: async () => {
        counters.capabilities += 1;
        return options.caps ?? [capability()];
      },
      translate: async (texts, lang) => {
        counters.translates += 1;
        counters.languages.push(lang);
        return options.translate ? options.translate(texts, lang) : reply(texts.map((text) => `译${text}`));
      },
    },
    counters,
  };
}

describe('第 2 档：能力表 60s 缓存与 1800ms 上限（SystemTextTranslation.kt:29-93）', () => {
  it('能力表只取一次；超过 60s 才重取（TTL 与 Kotlin 同值）', async () => {
    const engine = engineHarness();
    let clock = 0;
    const service = new SystemTranslationService({ engine: () => engine.engine, supported: () => true, now: () => clock });

    expect(await service.translate(['こんにちは'], 'ja')).toEqual(['译こんにちは']);
    expect(engine.counters.capabilities).toBe(1);

    clock = SYSTEM_TRANSLATION_CAPABILITY_TTL_MS - 1;
    await service.translate(['こんにちは'], 'ja');
    expect(engine.counters.capabilities).toBe(1);

    // `now - checkedAt >= 60_000` 是**闭区间**：正好 60s 要刷新。
    clock = SYSTEM_TRANSLATION_CAPABILITY_TTL_MS;
    await service.translate(['こんにちは'], 'ja');
    expect(engine.counters.capabilities).toBe(2);
    expect(engine.counters.translates).toBe(3);
  });

  it('没有可用模型对 ⇒ null，且一次翻译请求都不发（不伪造译文）', async () => {
    const engine = engineHarness({ caps: [capability({ targetScript: 'Hant' })] });
    const service = new SystemTranslationService({ engine: () => engine.engine, supported: () => true, now: () => 0 });
    expect(await service.translate(['こんにちは'], 'ja')).toBeNull();
    expect(engine.counters.translates).toBe(0);
    // 没选中模型对不是「没有能力表」，60s 内不该重复取。
    await service.translate(['こんにちは'], 'ja');
    expect(engine.counters.capabilities).toBe(1);
  });

  it('超过 1800ms 就落空（超时 = 这一档不可用，不是失败）', async () => {
    const engine = engineHarness({ translate: () => new Promise(() => { /* never settles */ }) });
    const service = new SystemTranslationService({ engine: () => engine.engine, supported: () => true, now: () => 0 });
    const started = Date.now();
    await expect(service.translate(['こんにちは'], 'ja')).resolves.toBeNull();
    // 上限由常量决定；默认调度器真的会等到 1800ms，这里只断言它确实在闸门内返回。
    expect(Date.now() - started).toBeGreaterThanOrEqual(SYSTEM_TRANSLATION_TIMEOUT_MS - 50);
  });

  it('引擎抛错 / 整体状态失败 ⇒ null（第 2 档只是补缺，不能变成新的失败源）', async () => {
    const throwing = new SystemTranslationService({
      engine: () => ({ capabilities: async () => { throw new Error('binder died'); }, translate: async () => null }),
      supported: () => true,
      now: () => 0,
    });
    expect(await throwing.translate(['こんにちは'], 'ja')).toBeNull();

    const failed = engineHarness({ translate: async () => ({ status: 'TRANSLATION_STATUS_FAILED', values: [] }) });
    expect(await new SystemTranslationService({ engine: () => failed.engine, supported: () => true, now: () => 0 })
      .translate(['こんにちは'], 'ja')).toBeNull();
  });

  it('部分成功照常返回；全批皆空 ⇒ null（Kotlin `.takeIf { it.any(String::isNotBlank) }`）', async () => {
    const partial = engineHarness({ translate: async (texts) => reply(texts.map((_, i) => (i === 0 ? '你好' : null))) });
    expect(await new SystemTranslationService({ engine: () => partial.engine, supported: () => true, now: () => 0 })
      .translate(['a', 'b'], 'ja')).toEqual(['你好', '']);

    const blank = engineHarness({ translate: async (texts) => reply(texts.map(() => '   ')) });
    expect(await new SystemTranslationService({ engine: () => blank.engine, supported: () => true, now: () => 0 })
      .translate(['a', 'b'], 'ja')).toBeNull();
  });

  it('平台不支持 / 空批次 ⇒ null，能力表都不取', async () => {
    const engine = engineHarness();
    const unsupported = new SystemTranslationService({ engine: () => engine.engine, supported: () => false, now: () => 0 });
    expect(await unsupported.translate(['こんにちは'], 'ja')).toBeNull();
    const noEngine = new SystemTranslationService({ now: () => 0 });
    expect(await noEngine.translate(['こんにちは'], 'ja')).toBeNull();
    const supported = new SystemTranslationService({ engine: () => engine.engine, supported: () => true, now: () => 0 });
    expect(await supported.translate([], 'ja')).toBeNull();
    expect(engine.counters.capabilities).toBe(0);
  });

  it('取消原样抛出（Kotlin `catch (cancelled: CancellationException) { throw cancelled }`）', async () => {
    const engine = engineHarness();
    const service = new SystemTranslationService({ engine: () => engine.engine, supported: () => true, now: () => 0 });
    const controller = new AbortController();
    controller.abort();
    await expect(service.translate(['こんにちは'], 'ja', controller.signal)).rejects.toBeInstanceOf(DOMException);
  });
});

describe('第 2 档接入三档链（MangaTranslationCore.kt:744-750）', () => {
  /** 免 Key 两个源都失败（`limited`），系统档能补上。 */
  const keylessLimited = (request: HttpRequest): HttpResponse => (
    request.url.includes('mymemory') || request.url.includes('transmart') ? jsonResponse({}, 429) : jsonResponse({}));

  function networkHarness(options: {
    readonly reply?: (request: HttpRequest) => HttpResponse;
    readonly system?: EngineHarness;
    readonly privacyAllowed?: () => Promise<boolean>;
  } = {}) {
    const requests: HttpRequest[] = [];
    const http: HttpClient = {
      async request(request) {
        requests.push(request);
        const response = options.reply ? options.reply(request) : myMemorySuccess(request);
        if (response === null) throw new Error(`unexpected request: ${request.url}`);
        return response;
      },
    };
    const system = options.system ?? engineHarness();
    return {
      requests,
      system,
      network: new MangaTranslationNetwork(http, memoryKeyValue(), options.privacyAllowed ?? (async () => true),
        { engine: () => system.engine, supported: () => true }),
    };
  }

  it('免 Key 拿空 → 系统档补上，页面于是有译文（且不再抛 limited）', async () => {
    const h = networkHarness({ reply: keylessLimited });
    const out = await h.network.translate([region()], 'online', { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false });
    expect(out[0]?.translated).toBe('译こんにちは');
    expect(h.system.counters.translates).toBe(1);
    // 补的是原语言，不是已经翻好的文本。
    expect(h.system.counters.languages).toEqual(['ja']);
  });

  it('只对**仍为空**的气泡补：免 Key 已经给过的位置不重复请求', async () => {
    const h = networkHarness({
      reply: (request) => (request.url.includes('mymemory')
        ? jsonResponse({ responseStatus: 200, responseData: { translatedText: '⟦1⟧ 你好' } })
        : jsonResponse({}, 429)),
    });
    const out = await h.network.translate([region({ original: 'a' }), region({ original: 'b' })], 'online',
      { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false });
    expect(out.map((r) => r.translated)).toEqual(['你好', '译b']);
    // 系统档只收到缺的那一句。
    expect(h.system.counters.translates).toBe(1);
  });

  it('隐私被拒时不补系统档（Kotlin 的 `!= TranslationFailure.Privacy`）', async () => {
    const h = networkHarness({ reply: () => jsonResponse({}, 403), privacyAllowed: async () => false });
    const error = await h.network.translate([region()], 'online',
      { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure).toEqual(TRANSLATION_PRIVACY);
    expect(h.system.counters.translates).toBe(0);
  });

  it('没有注入引擎时行为与之前完全一致（Web / 无 OEM 服务的 iOS）', async () => {
    const requests: HttpRequest[] = [];
    const network = new MangaTranslationNetwork({
      async request(request) {
        requests.push(request);
        return jsonResponse({}, 429);
      },
    }, memoryKeyValue(), async () => true);
    const error = await network.translate([region()], 'online',
      { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false }).catch((reason: unknown) => reason);
    expect((error as TranslationException).failure.code).toBe('limited');
    expect(requests.length).toBeGreaterThan(0);
  });

  it('系统档自己失败也不改变归因：仍然抛免 Key 的 limited', async () => {
    const failing = engineHarness({ translate: async () => { throw new Error('oem died'); } });
    const h = networkHarness({ reply: keylessLimited, system: failing });
    const error = await h.network.translate([region()], 'online',
      { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure.code).toBe('limited');
  });
});

/* ══════════════ ④ 失败分类：OCR 与陈旧状态码 ══════════════ */

describe('失败分类（TranslationFailure.kt:20-45，MangaTranslationCore.kt:554）', () => {
  it('模型在、识别输出无效 ⇒ ocr（Kotlin :555 `detect() ?: Ocr`，不是 ocr_init）', async () => {
    const h = runtimeHarness({ ocr: async () => { throw new Error('文字检测模型输出无效'); } });
    const error = await run(h.runtime).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure).toEqual(TRANSLATION_OCR);
    expect((error as TranslationException).failure.description).toBe('文字识别未成功，请检查清晰度或选择原文语言');
  });

  it('模型缺失时的 OCR 失败仍是 models（Kotlin `if (ocrReady) … else Models`）', async () => {
    const h = runtimeHarness({ modelsReady: false });
    const error = await run(h.runtime).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TranslationException);
    expect((error as TranslationException).failure.code).toBe('models');
  });

  it('上一次 429 不会污染下一次与本状态码无关的失败（成功请求会清掉陈旧状态码）', async () => {
    /**
     * 复现路径（修复前 100% 命中）：同一次 `translateWithStatus` 里
     *   ① 在线档先吃到一次 429（`probeHttpStatus` 记下 `lastHttpStatus = 429`）；
     *   ② 紧接着的请求**成功**（修复前状态码只记不清，仍旧停在 429）；
     *   ③ 之后某一步抛错 → `classifyFailure` 先看 `lastHttpStatus`，把这次失败
     *      报成「免 Key 翻译达到服务限额」。
     * 修好后 ② 会清掉状态码，用户看到的是这次失败的真实归因。
     */
    let throttled = false;
    let bakeCalls = 0;
    const h = runtimeHarness({
      reply: (request) => {
        if (!throttled && request.url.includes('mymemory')) {
          throttled = true;
          return jsonResponse({}, 429);
        }
        return keylessSuccess(request) ?? jsonResponse({});
      },
    });
    // 第一次照常成功（其中含一次 429 + 一次补源成功）；第二次让烘焙抛错。
    await run(h.runtime);
    expect(throttled).toBe(true);
    const failing = runtimeHarness({
      bake: async () => { bakeCalls += 1; throw new Error('canvas exploded'); },
    });
    const error = await run(failing.runtime).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TranslationException);
    // 烘焙失败与 HTTP 状态码无关；修复前这里会是 'limited'（来自上一轮遗留的 429）。
    expect((error as TranslationException).failure.code).toBe('internal');
    expect(bakeCalls).toBe(1);
  });
});

/* ══════════════ ⑤ 超限缓存文件必须删除（MangaTranslationCore.kt:87） ══════════════ */

describe('超限缓存文件（MangaTranslationCore.kt:87）', () => {
  /** 目录里所有 `<40 hex>.json` 的内容（`{ name, raw, parsed }`）。 */
  async function cacheFiles(fs: MemoryFileSystem) {
    const names = (await fs.list(TRANSLATION_CACHE_DIR)).filter((name) => /^[a-f0-9]{40}\.json$/u.test(name));
    return Promise.all(names.map(async (name) => {
      const raw = await fs.readFile(`${TRANSLATION_CACHE_DIR}/${name}`);
      return { name, size: raw.length, parsed: JSON.parse(new TextDecoder().decode(raw)) as PageTranslation };
    }));
  }

  it('超限的**译文层**缓存被删除并重算总量，且不会留下永久占位的坏文件', async () => {
    /**
     * 两阶段共用同一份 FS / keyValue（于是第二阶段读的是**同一个**译文缓存键）。
     * 第二阶段是一个**新**运行时（新 `MangaTranslationRuntime` ⇒ 新的
     * `OnlineFallbackTranslator`，没有上一阶段留下的句级 LRU），并且所有请求都失败：
     *   `readCache(translation)` → 命中超限文件 → 必须删掉 → 未命中
     *   `readCache(ocr)`         → 命中（OCR 层没坏，不该被连坐）
     *   `translate`              → 抛 `limited`
     * 全程不会 `writeCache`，所以「盘上那份超限文件还在不在」只反映 `readCache` 的行为。
     */
    const shared = runtimeHarness();
    await run(shared.runtime);
    const first = await cacheFiles(shared.fs);
    expect(first).toHaveLength(2); // ocr-v5 + translation-v3
    const translation = first.find((file) => file.parsed.regions[0]?.translated !== '');
    expect(translation).toBeDefined();

    // 把译文层缓存撑到超限（Kotlin `> 4L*1024*1024` 就整份删掉）。
    await shared.fs.writeFile(`${TRANSLATION_CACHE_DIR}/${translation!.name}`,
      new Uint8Array(TRANSLATION_CACHE_MAX_FILE_BYTES + 1));
    await shared.runtime.refreshStorage();
    expect(shared.runtime.totalCacheBytes).toBeGreaterThan(TRANSLATION_CACHE_MAX_FILE_BYTES);

    const second = runtimeHarness({ storage: shared, reply: () => jsonResponse({}, 500) });
    await expect(run(second.runtime)).rejects.toBeInstanceOf(TranslationException);

    expect(await shared.fs.exists(`${TRANSLATION_CACHE_DIR}/${translation!.name}`)).toBe(false);
    expect(second.runtime.totalCacheBytes).toBeLessThan(TRANSLATION_CACHE_MAX_FILE_BYTES);
    // 同目录里合法的 OCR 层缓存原样保留（只删坏的那一份）。
    const recognition = first.find((file) => file.name !== translation!.name)!;
    expect(await shared.fs.exists(`${TRANSLATION_CACHE_DIR}/${recognition.name}`)).toBe(true);
  });

  it('只删超限的那一份：同目录里合法的缓存原样保留', async () => {
    const h = runtimeHarness();
    await run(h.runtime);
    const files = await cacheFiles(h.fs);
    const translation = files.find((file) => file.parsed.regions[0]?.translated !== '');
    const recognition = files.find((file) => file.parsed.regions[0]?.translated === '');
    expect(translation).toBeDefined();
    expect(recognition).toBeDefined();

    const before = await h.fs.readFile(`${TRANSLATION_CACHE_DIR}/${recognition!.name}`);
    await h.fs.writeFile(`${TRANSLATION_CACHE_DIR}/${translation!.name}`,
      new Uint8Array(TRANSLATION_CACHE_MAX_FILE_BYTES + 1));
    await run(h.runtime);

    const kept = await h.fs.readFile(`${TRANSLATION_CACHE_DIR}/${recognition!.name}`);
    expect(new TextDecoder().decode(kept)).toBe(new TextDecoder().decode(before));
  });
});
