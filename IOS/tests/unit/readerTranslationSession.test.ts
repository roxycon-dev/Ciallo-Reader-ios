/**
 * readerTranslationSession.test.ts — `ReaderTranslationSession`（useReaderTranslation.ts）的行为规格。
 *
 * 被测对象是阅读器翻译的**会话状态机**，不是 React 组件：`publish()` 决定「当前该显示什么状态」，
 * `schedule()` 决定「窗口内的页谁先翻」，`drain()` 决定「一次翻译从开始到收尾的时序」。
 *
 * 覆盖点（每条都对应 Android `TranslationCoordinator` 的可见行为）：
 *   1. 前台进度 vs 后台翻译 —— 只有**当前可见页**的 stage 文案能冒到 UI；滚出可视区后立刻静默。
 *   2. 当前页的结构化失败 —— 失败挂在页上，不因别的页翻译而丢失；`retryVisible` 先清后重跑；
 *      换页时不把旧页失败带给新页，重新进入时才重新翻译。
 *   3. 迟到的旧页完成 —— 页离开窗口 → abort → 晚到的 bitmap / stage / 异常全部丢弃。
 *   4. 源图兜底与 URL 生命周期 —— 译文 bitmap 保留源图尺寸；notice / failure 时不产出译文
 *      （阅读器继续显示源图）；离开窗口 / 重试 / dispose / 换配置时 revokeObjectURL。
 *   5. 清缓存 —— 先 abort 在飞的翻译、等 worker 收尾、清原生缓存，之后再重跑。
 *
 * 全部假件：文本与网络都不出进程。`translateWithStatus` 是可控 deferred，`models` 是假仓库，
 * loader 只返回合成 bitmap，`URL.createObjectURL` 换成自增计数桩。
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_COMIC_READER_CONFIG,
  toneOf,
  type ComicBitmap,
  type ComicGeometry,
  type ComicLoadForDisplayRequest,
  type ComicPageLoaderPort,
  type ComicPageLoaderWindowEntry,
  type ComicReaderConfig,
} from '@core/comic/comicReaderCore';
import { TRANSLATION_MODELS, TRANSLATION_OCR, translationFailureException } from '@core/mangatranslate/translationFailure';
import type {
  MangaTranslationRuntime,
  MangaTranslationStatus,
} from '@platform/ios-native/mangaTranslationRuntime';
import { UNSUPPORTED_TRANSLATION_BRIDGE } from '@ui/components/comic/sheets/ComicSettingsTranslationTab';
import { ReaderTranslationSession } from '@ui/hooks/useReaderTranslation';

/* ─────────────────────────── 全局桩：toast / objectURL ─────────────────────────── */

/** `showToast` 走 zustand + CSS，这里只要它的调用记录。 */
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock('@ui/toast', () => ({ showToast: toast.showToast }));

type ObjectUrlSource = Parameters<typeof URL.createObjectURL>[0];

const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;
let createdUrls: string[] = [];
let createdSources: ObjectUrlSource[] = [];
let revokedUrls: string[] = [];

beforeEach(() => {
  let sequence = 0;
  createdUrls = [];
  createdSources = [];
  revokedUrls = [];
  toast.showToast.mockClear();
  URL.createObjectURL = (source: ObjectUrlSource): string => {
    const url = `blob:translated/${String(++sequence)}`;
    createdUrls.push(url);
    createdSources.push(source);
    return url;
  };
  URL.revokeObjectURL = (url: string): void => {
    revokedUrls.push(url);
  };
});

afterAll(() => {
  URL.createObjectURL = realCreateObjectURL;
  URL.revokeObjectURL = realRevokeObjectURL;
});

/* ─────────────────────────── 夹具 ─────────────────────────── */

const CONFIG: ComicReaderConfig = {
  ...DEFAULT_COMIC_READER_CONFIG,
  translationEnabled: true,
  translationEngine: 'online',
  translationLang: 'auto',
};

/** 仅签名不同 → 触发 `configure()` 的 reset 分支。 */
const RESCALED_CONFIG: ComicReaderConfig = { ...CONFIG, translationTextScale: 1.4 };

const GEOMETRY: ComicGeometry = {
  half: 'FULL',
  splitPosition: 0.5,
  rotationDeg: 0,
  cropMode: 'OFF',
  manualCrop: null,
};

/** loader 用 `page:<key>` 把 bitmap 反查回页 key，避免测试里再维护一份映射表。 */
const SOURCE_PREFIX = 'page:';

function entryOf(key: string, visible: boolean): ComicPageLoaderWindowEntry {
  return {
    ref: { kind: 'LOCAL', id: key, path: `file:///comic/${key}.png` },
    visible,
    cacheKey: key,
    geometry: GEOMETRY,
  };
}

interface TranslatorCall {
  readonly key: string;
  readonly signal: AbortSignal;
  readonly stage: (text: string) => void;
  resolve(status: MangaTranslationStatus): void;
  reject(error: unknown): void;
}

function callFor(calls: readonly TranslatorCall[], key: string, index = 0): TranslatorCall {
  const call = calls.filter((item) => item.key === key)[index];
  if (!call) throw new Error(`no translateWithStatus call for ${key}#${String(index)}`);
  return call;
}

/** 让出若干轮宏任务：足以冲干净 drain → worker.finally → start 的微任务链。 */
async function settle(turns = 2): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function createLoader() {
  const requests: ComicLoadForDisplayRequest[] = [];
  const port = {
    peekProcessed: () => null,
    peekReadingPreview: () => null,
    loadForDisplay: async (request: ComicLoadForDisplayRequest): Promise<ComicBitmap> => {
      requests.push(request);
      return { src: `${SOURCE_PREFIX}${request.cacheKey}`, width: 800, height: 1200 };
    },
    decodeRegion: async () => null,
    preloadWindow: () => undefined,
    replaceProcessed: () => undefined,
    evictProcessed: () => undefined,
    probeSizes: async () => undefined,
    clearProcessedCache: () => undefined,
    shutdown: () => undefined,
    sizes: () => ({}),
    subscribeSizes: () => () => undefined,
  };
  return { port: port as unknown as ComicPageLoaderPort, requests };
}

function createRuntime() {
  const calls: TranslatorCall[] = [];
  /** `translate:<key>` / `clear` / `save` —— 用来钉死「先取消后清缓存再重跑」的先后。 */
  const events: string[] = [];
  const modelListeners = new Set<() => void>();
  const models = {
    ready: true,
    download: vi.fn(async () => null),
    closeSessions: vi.fn(async () => undefined),
    statusSnapshot: vi.fn(() => ({ kind: 'idle' as const })),
    subscribeStatus: vi.fn((listener: () => void) => {
      modelListeners.add(listener);
      return () => {
        modelListeners.delete(listener);
      };
    }),
  };
  const runtime = {
    models,
    config: { apiUrl: 'https://fake.invalid/v1', apiKey: 'k', modelName: 'm', geminiFormat: false },
    totalCacheBytes: 4096,
    refresh: vi.fn(async () => undefined),
    clearCache: vi.fn(async () => {
      events.push('clear');
    }),
    testConnection: vi.fn(async () => 'ok'),
    saveConfig: vi.fn(async () => {
      events.push('save');
    }),
    translateWithStatus: vi.fn(
      (bitmap: ComicBitmap, _config: ComicReaderConfig, signal: AbortSignal, stage: (text: string) => void) =>
        new Promise<MangaTranslationStatus>((resolve, reject) => {
          const key = bitmap.src.slice(SOURCE_PREFIX.length);
          events.push(`translate:${key}`);
          calls.push({ key, signal, stage, resolve, reject });
        }),
    ),
  };
  return {
    runtime: runtime as unknown as MangaTranslationRuntime,
    calls,
    events,
    models,
    modelListeners,
    raw: runtime,
  };
}

function setup(options: { runtime?: 'native' | 'missing' } = {}) {
  const loader = createLoader();
  const native = createRuntime();
  const session = new ReaderTranslationSession(
    loader.port,
    options.runtime === 'missing' ? null : native.runtime,
  );
  session.subscribe(() => undefined);
  return { session, loader, native };
}

/**
 * `drain()` 先 `await loader.loadForDisplay(...)` 才调 `translateWithStatus`，
 * 排期后冲一轮微任务，假翻译器才会被调用到。
 */
async function schedule(
  session: ReaderTranslationSession,
  entries: readonly ComicPageLoaderWindowEntry[],
  config: ComicReaderConfig = CONFIG,
): Promise<void> {
  session.schedule(entries, config, toneOf(config));
  await settle(1);
}

/* ─────────────────────────── 1. 前台进度 vs 后台 ─────────────────────────── */

describe('ReaderTranslationSession — 前台进度 vs 后台翻译', () => {
  it('只为当前可见页播报 stage 文案，后台翻译完全静默', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true), entryOf('B', false)]);

    // 可见页先翻（schedule 按 visible 降序排序）。
    expect(native.calls.map((call) => call.key)).toEqual(['A']);
    callFor(native.calls, 'A').stage('正在识别漫画文字…');
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '正在识别漫画文字…' });

    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    // A 有译文但没有 outcome → 无提示；B 接管 worker，但它是后台页。
    expect(session.snapshot()).toBeNull();
    expect(native.calls.map((call) => call.key)).toEqual(['A', 'B']);

    callFor(native.calls, 'B').stage('后台页正在识别…');
    await settle(1);
    expect(session.snapshot()).toBeNull();

    callFor(native.calls, 'B').resolve({ bitmap: new Blob(['b']) });
    await settle();
    expect(session.snapshot()).toBeNull();
    expect(session.get('A')).not.toBeNull();
    expect(session.get('B')).not.toBeNull();
  });

  it('当前页滚出可视区后立刻不再冒泡，但翻译不被取消', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').stage('正在翻译对白…');
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '正在翻译对白…' });

    // 同一个 key 仍在窗口内 → 只是 visible=false，不能 abort。
    session.schedule([entryOf('A', false)], CONFIG, toneOf(CONFIG));
    expect(session.snapshot()).toBeNull();
    expect(callFor(native.calls, 'A').signal.aborted).toBe(false);

    callFor(native.calls, 'A').stage('后台继续…');
    await settle(1);
    expect(session.snapshot()).toBeNull();

    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    expect(session.get('A')).not.toBeNull();
    expect(session.snapshot()).toBeNull();
    expect(native.calls).toHaveLength(1);
  });
});

/* ─────────────────────────── 2. 当前页结构化失败 / 重试 ─────────────────────────── */

describe('ReaderTranslationSession — 当前页结构化失败与重试', () => {
  it('waits for model recovery before trying the remaining page window', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true), entryOf('B', false)]);
    callFor(native.calls, 'A').reject(translationFailureException(TRANSLATION_MODELS));
    await settle();
    expect(native.calls.map(({ key }) => key)).toEqual(['A']);
    expect(session.snapshot()).toEqual({ kind: 'failure', failure: TRANSLATION_MODELS });

    session.resumeAfterModelsReady();
    await settle();
    callFor(native.calls, 'A', 1).resolve({ bitmap: null });
    await settle();
    expect(native.calls.map(({ key }) => key)).toEqual(['A', 'A', 'B']);
    callFor(native.calls, 'B').resolve({ bitmap: null });
    await settle();
  });

  it('可见页的结构化失败在其它页翻译期间被保住，翻译完仍未消失', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true), entryOf('B', true)]);

    callFor(native.calls, 'A').resolve({ bitmap: null, failure: TRANSLATION_OCR });
    await settle();
    expect(session.get('A')).toBeNull(); // 失败页不产出译文 → 阅读器继续显示源图

    // A 失败后 B 立刻接管：前台进度优先于 A 的失败卡片。
    expect(native.calls.map((call) => call.key)).toEqual(['A', 'B']);
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });
    callFor(native.calls, 'B').stage('正在翻译对白…');
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '正在翻译对白…' });

    callFor(native.calls, 'B').resolve({ bitmap: new Blob(['b']) });
    await settle();
    expect(session.snapshot()).toEqual({ kind: 'failure', failure: TRANSLATION_OCR });
  });

  it('retryVisible 先清失败与译文再整页重跑，成功后失败消失', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: null, failure: TRANSLATION_OCR });
    await settle();
    expect(session.snapshot()).toEqual({ kind: 'failure', failure: TRANSLATION_OCR });

    session.retryVisible();
    // 重试同步进入 busy —— 旧失败不会在重试瞬间闪回。
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });
    await settle(1);
    expect(native.calls.map((call) => call.key)).toEqual(['A', 'A']);

    callFor(native.calls, 'A', 1).resolve({ bitmap: new Blob(['retry']) });
    await settle();
    expect(session.snapshot()).toBeNull();
    expect(session.get('A')?.src).toBe(createdUrls[0]);
  });

  it('换到新页时不把旧页失败带过去，重新进入旧页会重新翻译', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: null, failure: TRANSLATION_OCR });
    await settle();
    expect(session.snapshot()).toEqual({ kind: 'failure', failure: TRANSLATION_OCR });

    // 离开 A 进入 B：A 掉出窗口 → done/outcomes 清理，失败不跟到 B 上。
    session.schedule([entryOf('B', true)], CONFIG, toneOf(CONFIG));
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });
    await settle(1);
    callFor(native.calls, 'B').resolve({ bitmap: new Blob(['b']) });
    await settle();
    expect(session.snapshot()).toBeNull();

    // 回到 A：A 的 done 已被清掉 → 重新翻译（而不是复用旧失败）。
    await schedule(session, [entryOf('A', true)]);
    expect(native.calls.filter((call) => call.key === 'A')).toHaveLength(2);
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });
  });

  it('抛出的异常被分类成结构化失败，而不是冒成未处理异常', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').reject(new TypeError('Failed to fetch'));
    await settle();

    const status = session.snapshot();
    expect(status?.kind).toBe('failure');
    expect(status?.kind === 'failure' ? status.failure.code : '').toBe('network');
    expect(session.get('A')).toBeNull();
  });
});

/* ─────────────────────────── 3. 迟到的旧页完成 ─────────────────────────── */

describe('ReaderTranslationSession — 取消迟到的旧页完成', () => {
  it('页离开窗口后 abort，晚到的 bitmap 不入库、不生成 URL', async () => {
    const { session, native } = setup();
    const pageEvents: (ComicBitmap | null)[] = [];
    session.subscribePage('A', (bitmap) => {
      pageEvents.push(bitmap);
    });

    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').stage('正在识别漫画文字…');
    session.schedule([entryOf('B', true)], CONFIG, toneOf(CONFIG));
    expect(callFor(native.calls, 'A').signal.aborted).toBe(true);

    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['stale']) });
    await settle();

    expect(session.get('A')).toBeNull();
    expect(createdSources).toHaveLength(0);
    expect(pageEvents).toEqual([]);
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });

    // 新页照常翻译。
    callFor(native.calls, 'B').resolve({ bitmap: new Blob(['b']) });
    await settle();
    expect(session.get('B')?.src).toBe(createdUrls[0]);
  });

  it('取消后到达的 stage 文案与异常都被丢弃', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    session.schedule([entryOf('B', true)], CONFIG, toneOf(CONFIG));

    callFor(native.calls, 'A').stage('旧页迟到的进度');
    callFor(native.calls, 'A').reject(new Error('late failure'));
    await settle();

    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });
    expect(createdSources).toHaveLength(0);
  });
});

/* ─────────────────────────── 4. 源图兜底 / URL 生命周期 ─────────────────────────── */

describe('ReaderTranslationSession — 源图兜底与 URL 生命周期', () => {
  it('译文保留源图几何信息，并把烘焙 Blob 换成 objectURL', async () => {
    const { session, native, loader } = setup();
    const pageEvents: (ComicBitmap | null)[] = [];
    session.subscribePage('A', (bitmap) => {
      pageEvents.push(bitmap);
    });

    await schedule(session, [entryOf('A', true)]);
    const baked = new Blob(['baked']);
    callFor(native.calls, 'A').resolve({ bitmap: baked });
    await settle();

    const expected = { src: createdUrls[0], width: 800, height: 1200 };
    expect(session.get('A')).toEqual(expected);
    expect(createdSources).toEqual([baked]);
    expect(pageEvents).toEqual([expected]);
    // 交给 loader 的是窗口条目 + 配置推导出的调色参数（源图兜底路径未被篡改）。
    expect(loader.requests).toHaveLength(1);
    expect(loader.requests[0]?.cacheKey).toBe('A');
    expect(loader.requests[0]?.tone).toEqual(toneOf(CONFIG));
  });

  it('notice 只给提示，不产出译文（阅读器继续显示源图）', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: null, notice: '已切换备用翻译 · 在线服务超时' });
    await settle();

    expect(session.snapshot()).toEqual({ kind: 'notice', text: '已切换备用翻译 · 在线服务超时' });
    expect(session.get('A')).toBeNull();
    expect(createdSources).toEqual([]);
  });

  it('页离开窗口时 revoke 旧 URL 并通知页面监听器回落到源图', async () => {
    const { session, native } = setup();
    const pageEvents: (ComicBitmap | null)[] = [];
    session.subscribePage('A', (bitmap) => {
      pageEvents.push(bitmap);
    });

    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    const translatedUrl = createdUrls[0];
    expect(translatedUrl).toBeDefined();
    pageEvents.length = 0;

    await schedule(session, [entryOf('B', true)]);
    expect(session.get('A')).toBeNull();
    expect(revokedUrls).toEqual([translatedUrl]);
    expect(pageEvents).toEqual([null]);
  });

  it('重试时先 revoke 旧译文 URL，再发布新的译文 URL', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['first']) });
    await settle();
    const firstUrl = createdUrls[0];

    session.retryVisible();
    expect(revokedUrls).toEqual([firstUrl]);
    expect(session.get('A')).toBeNull();

    await settle(1);
    callFor(native.calls, 'A', 1).resolve({ bitmap: new Blob(['second']) });
    await settle();
    expect(createdUrls).toHaveLength(2);
    expect(revokedUrls).toEqual([firstUrl]);
    expect(session.get('A')?.src).toBe(createdUrls[1]);
  });

  it('dispose 与配置签名变化都会 revoke 全部译文 URL', async () => {
    const first = setup();
    await schedule(first.session, [entryOf('A', true)]);
    callFor(first.native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    await schedule(first.session, [entryOf('B', true)]);
    callFor(first.native.calls, 'B').resolve({ bitmap: new Blob(['b']) });
    await settle();
    expect(createdUrls).toHaveLength(2);

    first.session.dispose();
    expect(revokedUrls).toEqual(createdUrls);
    expect(first.session.snapshot()).toBeNull();
    expect(first.session.get('A')).toBeNull();
    expect(first.native.raw.models.closeSessions).toHaveBeenCalledTimes(1);

    // 换配置：configure 走 reset → 之前所有译文释放。
    const baselineUrls = createdUrls.length;
    const baselineRevoked = revokedUrls.length;
    const second = setup();
    await schedule(second.session, [entryOf('A', true)]);
    callFor(second.native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    expect(createdUrls).toHaveLength(baselineUrls + 1);
    const secondUrl = createdUrls[baselineUrls];

    second.session.schedule([entryOf('A', true)], RESCALED_CONFIG, toneOf(RESCALED_CONFIG));
    expect(revokedUrls.slice(baselineRevoked)).toEqual([secondUrl]);
    expect(second.session.get('A')).toBeNull();
  });
});

/* ─────────────────────────── 5. 清缓存 ─────────────────────────── */

describe('ReaderTranslationSession — 清缓存', () => {
  it('先取消在飞的翻译，等 worker 收尾，清原生缓存后再重跑', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true), entryOf('B', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    expect(native.calls.map((call) => call.key)).toEqual(['A', 'B']);
    const translatedUrl = createdUrls[0];

    const clearing = session.bridge.clearCache();
    // reset() 同步 abort 当前页并释放已发布的译文。
    expect(callFor(native.calls, 'B').signal.aborted).toBe(true);
    expect(revokedUrls).toEqual([translatedUrl]);
    expect(session.snapshot()).toBeNull();

    await settle(2);
    // worker 还挂在 B 的 translateWithStatus 上 → 原生缓存不能先清。
    expect(native.raw.clearCache).not.toHaveBeenCalled();

    callFor(native.calls, 'B').resolve({ bitmap: new Blob(['stale']) });
    await clearing;
    await settle();

    expect(native.events).toEqual(['translate:A', 'translate:B', 'clear', 'translate:A']);
    expect(native.calls.filter((call) => call.key === 'A')).toHaveLength(2);
    // 迟到且已被取消的结果不进状态。
    expect(session.get('B')).toBeNull();
    expect(session.snapshot()).toEqual({ kind: 'busy', text: '等待识别…' });
  });

  it('并发清缓存复用同一个 Promise', async () => {
    const { session, native } = setup();
    const first = session.bridge.clearCache();
    const second = session.bridge.clearCache();
    expect(first).toBe(second);

    await first;
    expect(native.raw.clearCache).toHaveBeenCalledTimes(1);
  });
});

/* ─────────────────────────── 6. 桥接 / 模型状态 ─────────────────────────── */

describe('ReaderTranslationSession — 桥接面', () => {
  it('拿不到原生运行时时整条翻译链不可用且不抛错', () => {
    const { session, loader } = setup({ runtime: 'missing' });
    expect(session.bridge.available).toBe(false);
    expect(session.bridge).toBe(UNSUPPORTED_TRANSLATION_BRIDGE);
    expect(session.modelSnapshot()).toEqual({ kind: 'idle' });

    session.schedule([entryOf('A', true)], CONFIG, toneOf(CONFIG));
    expect(loader.requests).toEqual([]);
    expect(session.snapshot()).toBeNull();
    const unsubscribe = session.subscribeModels(() => undefined);
    expect(() => {
      unsubscribe();
    }).not.toThrow();
  });

  it('模型状态与订阅原样转发给原生仓库', () => {
    const { session, native } = setup();
    expect(session.modelSnapshot()).toEqual({ kind: 'idle' });
    expect(native.models.statusSnapshot).toHaveBeenCalledTimes(1);

    const listener = vi.fn();
    const unsubscribe = session.subscribeModels(listener);
    expect(native.models.subscribeStatus).toHaveBeenCalledWith(listener);
    for (const notify of native.modelListeners) notify();
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    expect(native.modelListeners.size).toBe(0);
  });

  it('保存 LLM 配置会重置既有译文并重新开跑', async () => {
    const { session, native } = setup();
    await schedule(session, [entryOf('A', true)]);
    callFor(native.calls, 'A').resolve({ bitmap: new Blob(['a']) });
    await settle();
    const translatedUrl = createdUrls[0];

    await session.bridge.saveLlmConfig({
      apiUrl: 'https://x.invalid',
      apiKey: 'k',
      modelName: 'm',
      geminiFormat: false,
    });
    await settle(1);

    expect(native.raw.saveConfig).toHaveBeenCalledTimes(1);
    expect(revokedUrls).toEqual([translatedUrl]);
    expect(session.get('A')).toBeNull();
    expect(native.calls.filter((call) => call.key === 'A')).toHaveLength(2);
  });

  it('showError 走全局错误提示条', () => {
    const { session } = setup();
    session.bridge.showError('配置保存失败');
    expect(toast.showToast).toHaveBeenCalledWith('配置保存失败', { kind: 'error' });
  });
});
