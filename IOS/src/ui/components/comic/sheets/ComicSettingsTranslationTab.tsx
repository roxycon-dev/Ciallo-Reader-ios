/**
 * ComicSettingsTranslationTab.tsx — 设置面板 Tab 3「翻译」。
 *
 * Kotlin 行号映射（`ComicReaderSheets.kt`，Android **1.6.9** 的 L356–658 `TranslationTab`）：
 *   - 356–361  `TranslationTab(config, update, onDownloadModels, onRefresh)` 签名
 *   - 362–381  LocalContext / `TranslateModelManager.state` 订阅 / downloading 三态 / cacheBytes
 *   - 383–388  `startDownload()`（`if (downloading >= 0f) return` 重入守卫）
 *   - 390      「自动下载属于阅读器，切换分类不取消 OCR 准备」
 *   - 392–436  LLM 配置：loadConfig / saveLlm / useProvider / 500 ms 防抖落库 + 卸载 flush
 *   - 401–404  `engineSubPage` 二级导航 + `BackHandler(enabled = engineSubPage != null)`
 *   - 438–497  二级页「自定义 AI 接口」（含「使用自定义 AI 接口」与「测试 AI 翻译」）
 *   - 498–528  二级页「免 Key 翻译」+「测试在线翻译」
 *   - 529–573  一级页「翻译引擎（点击选择）」+「功能」
 *   - 575–626  「离线模型」（就绪 / 下载中 / 待下载 / 失败重试）
 *   - 628–636  「译文显示」
 *   - 638–657  「译文缓存」
 *
 * 适配与跳过：
 *   - L362 `LocalContext`、L470 `scope.launch`、L387/L885 `TranslateModelManager.ensureDownloaded`、
 *     L377/L639 `TranslationCache.totalBytes`、L646 `TranslationCache.clear`、
 *     L392–436 `LlmBubbleTranslator`（Android SharedPreferences + Toast）：
 *     全部通过 `TranslationBridge` props 注入（平台层由调用方实现），本文件无副作用依赖。
 *   - L364 `TranslateModelManager.state.collectAsStateWithLifecycle()`：Android 的下载
 *     状态活在 ViewModel 级的 StateFlow 里，**离开再回到「翻译」Tab**（本组件随之卸载）
 *     仍然看得到「正在下载 / 下载失败」。web 端把同一份状态放到模块级
 *     `DownloadStore`（WeakMap 键 = bridge 实例），下载本身由 `NativeMangaModels`
 *     的 pending 继续；见 `downloadStoreFor`。
 *   - L404 `BackHandler(enabled = engineSubPage != null)`：web 等价是
 *     **捕获阶段的 Escape**——只在二级页拦截，拦截后回引擎列表（不关面板），
 *     再通过可选的 `onSubPageBack` 通知宿主，默认 no-op。
 *   - L377 `LaunchedEffect(Unit) { cacheBytes = TranslationCache.totalBytes(...) }`：
 *     Android 只在进入组合时读一次；web 面板会长期挂着，所以额外在窗口重新可见 /
 *     获得焦点时重读 `totalCacheBytes()`（不联网），避免计数陈旧。
 *   - L583–596 下载进度条（Compose 嵌套 Box）→ `<div>` 宽度百分比 + `role="progressbar"`。
 *   - L594 `MintPrimary` / L587 `ReadingPalette.GlassStroke` → CSS 变量（暗色面板）。
 *   - L580 `"正在下载模型 ${(downloading * 100).toInt()}%"` → `downloadProgressLabel`。
 *   - L639 缓存标签 → `translationCacheHint`。
 *   - L622 下载失败文案 → `downloadErrorLabel`。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_ENDPOINT, DEFAULT_MODEL, isValidLlmConfig, type LlmConfig } from '@core/mangatranslate/llmTranslator';
import {
  LLM_SAVE_ERROR,
  TRANSLATION_LANG_SEGMENT,
  aiEngineState,
  downloadErrorLabel,
  downloadProgressLabel,
  isAiConfigured,
  onlineEngineState,
  scaleToTranslationTextScale,
  translationLangByIndex,
  translationLangIndex,
  type ComicSheetsConfig,
} from '@core/comic/comicReaderSheets';
import { tr } from '@core/i18n';
import {
  EngineCard,
  PanelHint,
  PanelRow,
  PanelSectionCard,
  PanelTextField,
  SegmentRow,
  SliderRow,
  SwitchRow,
} from './comicSheetParts';
import { ComicIcon } from './ComicIcon';
import { showToast } from '@ui/toast';
import type { MangaModelStatus } from '@platform/ios-native/nativeMangaModels';

/** Kotlin 282–503 依赖的 Android 平台能力，由宿主注入 */
export interface TranslationBridge {
  available: boolean;
  refresh?(): Promise<void>;
  modelSnapshot?(): MangaModelStatus;
  subscribeModels?(listener: () => void): () => void;
  /** Kotlin 289 `TranslateModelManager.isReady(context)` */
  isModelsReady(): boolean;
  /**
   * Kotlin 300 `TranslateModelManager.ensureDownloaded(context) { p -> ... }`
   * 返回 null 表示成功，否则为错误文案（与 Kotlin 的 `err` 语义一致）。
   */
  ensureDownloaded(onProgress: (fraction: number) => void): Promise<string | null>;
  /** Kotlin 292 `TranslationCache.totalBytes(context)` */
  totalCacheBytes(): number;
  /** Kotlin 492 `TranslationCache.clear(context)` */
  clearCache(): void | Promise<void>;
  /** Kotlin 316–319 `llmTranslator.loadConfig()` 的四个字段 */
  loadLlmConfig(): LlmConfig;
  testConnection?(engine: 'ai' | 'online', config: LlmConfig, signal?: AbortSignal): Promise<string>;
  /** Kotlin 328 `llmTranslator.saveConfig(...)`，失败时抛错（Kotlin 329 → Toast） */
  saveLlmConfig(cfg: {
    apiUrl: string;
    apiKey: string;
    modelName: string;
    geminiFormat: boolean;
  }): void | Promise<void>;
  /** Kotlin 329 `Toast.makeText(..., "配置保存失败")` 的呈现通道 */
  showError(message: string): void;
}

export const TRANSLATION_UNAVAILABLE_MESSAGE = '漫画翻译在 iOS 上不可用';

const MODEL_READY_HINT = 'OCR 与气泡识别模型已就绪 · 约 34 MB';
const MODEL_SIZE_HINT = '需要下载 OCR 与气泡识别模型（约 34 MB，仅一次）';

function translationCacheHint(cacheBytes: number): string {
  return `已缓存译文 ${(cacheBytes / (1024 * 1024)).toFixed(1)} MB / 64 MB`;
}

export const UNSUPPORTED_TRANSLATION_BRIDGE: TranslationBridge = {
  available: false,
  isModelsReady: () => false,
  ensureDownloaded: async () => TRANSLATION_UNAVAILABLE_MESSAGE,
  totalCacheBytes: () => 0,
  clearCache: () => undefined,
  loadLlmConfig: () => ({ apiUrl: '', apiKey: '', modelName: '', geminiFormat: false }),
  saveLlmConfig: () => {
    throw new Error(TRANSLATION_UNAVAILABLE_MESSAGE);
  },
  showError: (message) => {
    // Kotlin 侧是 Toast；web 端统一走全局提示条（语义见 ui/toast.tsx）
    void showToast(message, { kind: 'error' });
  },
};

export interface TranslationTabProps {
  config: ComicSheetsConfig;
  update: (mutate: (current: ComicSheetsConfig) => ComicSheetsConfig) => void;
  bridge: TranslationBridge;
  /**
   * 二级页被「返回」时通知宿主（Kotlin 324 `BackHandler` 的 web 等价）。
   *
   * 语义：本组件**已经**回到引擎列表页，宿主可同步历史栈 / 关闭手势拦截。
   * 只在 Escape 这条系统返回路径上触发（点「返回引擎列表」行同样是宿主可见的
   * 一次导航，Android 侧不会走 BackHandler，故此处也不回调）。
   */
  onSubPageBack?: (() => void) | undefined;
}

/** 二级页标识（Kotlin 322 `engineSubPage: String?`） */
type EngineSubPage = 'ai' | 'online' | null;

/* ── 下载状态：Kotlin 364 `TranslateModelManager.state` 的 StateFlow 等价 ── */

/**
 * Kotlin 的 `TranslateModelManager.state` 是 ViewModel 级 StateFlow：
 * `TranslationTab` 离开组合再回来（切走 Tab / 关面板再打开）依旧读到
 * 「正在下载模型 42%」「下载失败：…」。TS 侧若把它放在组件 `useState` 里，
 * 面板一重开就退回「下载模型」按钮——用户会以为下载没开始，再点一次又
 * 触发一次 `ensureDownloaded`，失败原因也被抹掉。
 *
 * 因此把这四态（就绪 / 下载中 / 失败 / 未下载）提到模块级，按 `bridge`
 * 实例分桶（WeakMap：宿主换 bridge 时旧桶自然回收）。下载 Promise 归
 * store 所有，组件卸载**不取消**它——与 Kotlin「自动下载属于阅读器、
 * 切换分类不会取消 OCR 准备」一致（`ComicReaderSheets.kt:390`）。
 */
interface DownloadSnapshot {
  /** -1 = 空闲；0..1 = 下载进度（Kotlin 366 `downloading: Float`） */
  readonly downloading: number;
  /** Kotlin 372 `Failed -> downloadError = state.reason` */
  readonly error: string | null;
  /** Kotlin 370/373 `modelsReady` */
  readonly ready: boolean;
}

interface DownloadStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => DownloadSnapshot;
  start(bridge: TranslationBridge): void;
  /** 外部下载（阅读器自动补齐）结束后重新同步一次就绪态 */
  sync(bridge: TranslationBridge): void;
}

const INITIAL_DOWNLOAD: DownloadSnapshot = { downloading: -1, error: null, ready: false };
const downloadStores = new WeakMap<TranslationBridge, DownloadStore>();
const noModelSubscription = () => () => {};
const noModelSnapshot = () => undefined;

function createDownloadStore(bridge: TranslationBridge): DownloadStore {
  let state: DownloadSnapshot = { ...INITIAL_DOWNLOAD, ready: bridge.isModelsReady() };
  let busy = false;
  const listeners = new Set<() => void>();
  const emit = () => { for (const listener of listeners) listener(); };
  const set = (patch: Partial<DownloadSnapshot>) => { state = { ...state, ...patch }; emit(); };

  return {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => state,
    sync(next) {
      // Kotlin 370 `Ready -> { modelsReady = true; downloading = -1f; downloadError = null }`
      const ready = next.isModelsReady();
      if (busy) return;
      if (state.ready === ready && state.downloading === -1) return;
      set(ready ? { ready: true, downloading: -1, error: null } : { ready: false, downloading: -1 });
    },
    start(next) {
      // Kotlin 384 `if (downloading >= 0f) return`（重入守卫）
      if (busy) return;
      busy = true;
      set({ downloading: 0, error: null });
      void next
        .ensureDownloaded((p) => {
          // 组件可能已卸载：进度只写进 store，重开面板即可接上。
          if (state.downloading < 0) return;
          set({ downloading: Math.min(1, Math.max(0, p)) });
        })
        .then((err) => {
          busy = false;
          set(err === null ? { downloading: -1, error: null, ready: true } : { downloading: -1, error: err });
        })
        // 桥接契约是「resolve(null) 成功 / resolve(字符串) 失败」（Kotlin 302–306）。
        // 抛异常属于契约外：按同一契约把它当失败文案处理，保证 `downloading` 一定
        // 能从 [0,1] 退回 -1（否则 UI 与 Kotlin 292 一样会永久停在「正在下载」）。
        .catch((e: unknown) => {
          busy = false;
          set({
            downloading: -1,
            error: e instanceof Error && e.message !== '' ? e.message : LLM_SAVE_ERROR,
          });
        })
        .finally(() => { busy = false; });
    },
  };
}

/** 取（或新建）本 `bridge` 的下载状态桶。导出供聚焦测试直接驱动状态。 */
export function downloadStoreFor(bridge: TranslationBridge): DownloadStore {
  const existing = downloadStores.get(bridge);
  if (existing !== undefined) return existing;
  const store = createDownloadStore(bridge);
  downloadStores.set(bridge, store);
  return store;
}

export function TranslationTab(props: TranslationTabProps) {
  const { bridge } = props;
  const store = downloadStoreFor(bridge);
  const download = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const modelSnapshot = bridge.modelSnapshot ?? noModelSnapshot;
  const model = useSyncExternalStore(bridge.subscribeModels ?? noModelSubscription, modelSnapshot, modelSnapshot);
  const downloading = model?.kind === 'downloading' ? model.progress : download.downloading;
  const downloadError = model?.kind === 'failed' ? model.reason : download.error;
  const modelsReady = model ? model.kind === 'ready' : download.ready;
  const [cacheBytes, setCacheBytes] = useState(() => bridge.totalCacheBytes());
  const [clearingCache, setClearingCache] = useState(false);
  const [engineSubPage, setEngineSubPage] = useState<EngineSubPage>(null);
  const [llm, setLlm] = useState(() => bridge.loadLlmConfig());
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState<'ai' | 'online' | null>(null);
  const [testResults, setTestResults] = useState<{ ai?: string; online?: string }>({});
  const testAbort = useRef<AbortController | null>(null);
  const draft = useRef<LlmConfig | null>(null);
  const mountedRef = useRef(true);

  const startDownload = useCallback(() => { store.start(bridge); }, [store, bridge]);

  // Kotlin 377 `LaunchedEffect(Unit) { cacheBytes = TranslationCache.totalBytes(...) }`：
  // 进入面板读一次，并顺带把（可能在面板关闭期间完成的）模型下载状态同步回来。
  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void bridge.refresh?.().then(() => {
      if (!active) return;
      store.sync(bridge);
      setCacheBytes(bridge.totalCacheBytes());
      if (!draft.current) setLlm(bridge.loadLlmConfig());
    }).catch((error: unknown) => { if (active) bridge.showError(error instanceof Error ? error.message : String(error)); });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [bridge, store]);

  // Kotlin 364 `collectAsStateWithLifecycle()`：进度由 store 持有，重开面板即续读。
  const downloadingNow = downloading >= 0;

  // Kotlin 368–375 `LaunchedEffect(modelState)`：面板长期挂着时（Android 是短生命周期，
  // web 是常驻），缓存计数会随逐页翻译增长而陈旧；窗口重新可见 / 重新获得焦点时
  // 重新读一次 `totalCacheBytes()`（纯本地统计，不联网、不触发翻译）。
  useEffect(() => {
    const resync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      store.sync(bridge);
      setCacheBytes(bridge.totalCacheBytes());
    };
    const onVisibility = () => resync();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') window.addEventListener('focus', resync);
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') window.removeEventListener('focus', resync);
    };
  }, [bridge, store]);

  // The native reader owns automatic preparation across all its panels.
  const { translationEnabled } = props.config;
  useEffect(() => {
    if (!translationEnabled || bridge.modelSnapshot) return;
    if (bridge.isModelsReady()) return;
    startDownload();
  }, [translationEnabled, bridge, startDownload]);

  // Kotlin 404 `BackHandler(enabled = engineSubPage != null) { engineSubPage = null }`：
  // 二级页时「返回」= 回引擎列表，**不关面板**。web 等价是捕获阶段的 Escape：
  // 捕获期拦下，避免宿主面板的 Escape 关面板处理器先跑；只在二级页生效。
  const onSubPageBack = props.onSubPageBack;
  useEffect(() => {
    if (engineSubPage === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setEngineSubPage(null);
      onSubPageBack?.();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [engineSubPage, onSubPageBack]);

  const saveLlm = useCallback((next: LlmConfig) => {
    draft.current = next;
    setLlm(next);
    setTestResults((previous) => previous.online === undefined ? {} : { online: previous.online });
  }, []);

  const persist = useCallback(async (next: LlmConfig) => {
    if (JSON.stringify(bridge.loadLlmConfig()) !== JSON.stringify(next)) await bridge.saveLlmConfig(next);
    if (draft.current === next) draft.current = null;
  }, [bridge]);

  useEffect(() => {
    const next = draft.current;
    if (!next) return;
    const timer = setTimeout(() => {
      void persist(next).catch(() => {
        if (mountedRef.current && draft.current === next) {
          setTestResults((previous) => ({ ...previous, ai: tr('配置未保存：系统安全存储不可用，请重新打开应用后再试') }));
        }
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [llm, persist]);

  useEffect(() => () => {
    testAbort.current?.abort();
    const next = draft.current;
    if (next) void persist(next).catch(() => {});
  }, [persist]);

  const applyProvider = (apiUrl: string, modelName: string) => {
    let sameHost = false;
    try { sameHost = new URL(llm.apiUrl).hostname === new URL(apiUrl).hostname; } catch { /* no current provider */ }
    saveLlm({ apiUrl, modelName, apiKey: sameHost ? llm.apiKey : '', geminiFormat: false });
  };

  const testEngine = (engine: 'ai' | 'online') => {
    if (testAbort.current || !bridge.testConnection) return;
    const controller = new AbortController();
    testAbort.current = controller;
    setTesting(engine);
    void (async () => {
      if (engine === 'ai') await persist(llm);
      const result = await bridge.testConnection!(engine, llm, controller.signal);
      if (!controller.signal.aborted) setTestResults((previous) => ({ ...previous, [engine]: result }));
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) setTestResults((previous) => ({ ...previous, [engine]: error instanceof Error ? error.message : tr('请求超时，请检查网络和接口设置') }));
    }).finally(() => {
      if (testAbort.current === controller) testAbort.current = null;
      if (!controller.signal.aborted) setTesting(null);
    });
  };

  const aiConfigured = isAiConfigured(llm.apiUrl, llm.modelName);
  const activateAiEngine = () => {
    void persist(llm).then(() => {
      if (mountedRef.current) props.update((config) => ({ ...config, translationEngine: 'ai' }));
    }).catch(() => {
      if (mountedRef.current) setTestResults((previous) => ({ ...previous, ai: tr(LLM_SAVE_ERROR) }));
    });
  };
  const langIdx = translationLangIndex(props.config.translationLang);
  // E1：整条 ONNX 翻译链路不可用 → 隐藏一切能开启翻译的入口（引擎选择 /
  // 整页自动翻译 / 离线模型下载）。只保留译文显示 / 译文缓存两组惰性设置。
  const engineAvailable = bridge.available;

  return (
    <>
      {/* E1：不可用时的一句明示（替代被隐藏的三张卡片） */}
      {engineAvailable ? null : (
        <PanelSectionCard title="漫画翻译" icon="Bolt">
          <span className="cmcs-desc">{TRANSLATION_UNAVAILABLE_MESSAGE}</span>
        </PanelSectionCard>
      )}

      {/* L332–351 二级页：自定义 AI 配置 */}
      {engineAvailable && engineSubPage === 'ai' ? (
        <PanelSectionCard title={tr('自定义 AI 接口')} icon="Cloud">
          <PanelRow label={tr('返回引擎列表')} icon="ArrowBack" onClick={() => setEngineSubPage(null)} />
          <div className="cmcs-card__gap6" />
          <PanelHint text={tr('仅发送识别文字；额度由服务商决定')} />
          <div className="cmcs-translation-providers">
            <button type="button" className="cmcs-chiprow" onClick={() => applyProvider('https://api.siliconflow.cn/v1', 'Qwen/Qwen2.5-7B-Instruct')}>{tr('硅基流动')}</button>
            <button type="button" className="cmcs-chiprow" onClick={() => applyProvider('https://api.deepseek.com/v1', 'deepseek-chat')}>DeepSeek</button>
            <button type="button" className="cmcs-chiprow" onClick={() => applyProvider(DEFAULT_ENDPOINT, DEFAULT_MODEL)}>{tr('阿里百炼')}</button>
          </div>
          <PanelHint text={tr('阿里百炼 Qwen Flash 需要中国内地地区的 API Key')} />
          <PanelTextField
            label={tr('API 地址（支持完整 chat/completions 地址）')}
            value={llm.apiUrl}
            onValueChange={(v) => saveLlm({ ...llm, apiUrl: v })}
          />
          <PanelTextField
            label="API Key"
            obscured={!showKey}
            value={llm.apiKey}
            onValueChange={(v) => saveLlm({ ...llm, apiKey: v })}
          />
          <button type="button" className="cmcs-chiprow" onClick={() => setShowKey((value) => !value)}>{showKey ? tr('隐藏密钥') : tr('显示密钥')}</button>
          <PanelTextField
            label={tr('模型名（如 deepseek-chat）')}
            value={llm.modelName}
            onValueChange={(v) => saveLlm({ ...llm, modelName: v })}
          />
          <SwitchRow
            title={tr('Gemini 接口格式')}
            subtitle={
              llm.geminiFormat ? tr('Gemini 接口') : tr('OpenAI 兼容接口')
            }
            checked={llm.geminiFormat}
            onChange={(v) => saveLlm({ ...llm, geminiFormat: v })}
          />
          {props.config.translationEngine !== 'ai' ? (
            <button type="button" className="cmcs-chiprow" disabled={testing !== null || !isValidLlmConfig(llm)} onClick={activateAiEngine}>
              {tr('使用自定义 AI 接口')}
            </button>
          ) : null}
          <button type="button" className="cmcs-chiprow" disabled={testing !== null || !isValidLlmConfig(llm)} onClick={() => testEngine('ai')}>
            {testing === 'ai' ? tr('正在检查…') : tr('测试 AI 翻译')}
          </button>
          {testResults.ai ? <PanelHint text={testResults.ai} /> : null}
        </PanelSectionCard>
      ) : null}

      {/* L352–366 二级页：在线翻译设置 */}
      {engineAvailable && engineSubPage === 'online' ? (
        <PanelSectionCard title={tr('免 Key 翻译')} icon="Public">
          <PanelRow label={tr('返回引擎列表')} icon="ArrowBack" onClick={() => setEngineSubPage(null)} />
          <div className="cmcs-card__gap6" />
          <SegmentRow
            title={tr('页面文字')}
            options={TRANSLATION_LANG_SEGMENT}
            selected={langIdx}
            onSelect={(i) =>
              props.update((c) => ({ ...c, translationLang: translationLangByIndex(i) }))
            }
          />
          <PanelHint text={tr('仅将识别到的对白发送给在线翻译服务。')} />
          <button type="button" className="cmcs-chiprow" disabled={testing !== null} onClick={() => testEngine('online')}>
            {testing === 'online' ? tr('正在检查…') : tr('测试在线翻译')}
          </button>
          {testResults.online ? <PanelHint text={testResults.online} /> : null}
        </PanelSectionCard>
      ) : null}

      {/* L367–394 一级页：引擎选择卡片 */}
      {engineAvailable && engineSubPage === null ? (
        <PanelSectionCard title={tr('翻译引擎（点击选择）')} icon="Bolt">
          <EngineCard
            title={tr('免 Key 翻译')}
            desc={tr('开启整页自动翻译即可使用')}
            state={onlineEngineState(props.config.translationEngine)}
            selected={props.config.translationEngine === 'online'}
            onClick={() => {
              props.update((c) => ({ ...c, translationEngine: 'online' }));
              setEngineSubPage('online');
            }}
          />
          <div className="cmcs-card__gap8" />
          <EngineCard
            title={tr('自定义 AI 接口')}
            desc={tr('上下文翻译')}
            state={aiEngineState(props.config.translationEngine, aiConfigured)}
            selected={props.config.translationEngine === 'ai'}
            onClick={() => {
              if (aiConfigured) activateAiEngine();
              setEngineSubPage('ai');
            }}
          />
        </PanelSectionCard>
      ) : null}

      {/* L396–410 功能 */}
      {engineAvailable && engineSubPage === null ? (
        <PanelSectionCard title={tr('功能')} icon="Translate">
          <SwitchRow
            title={tr('整页自动翻译')}
            checked={props.config.translationEnabled}
            onChange={(v) => props.update((c) => ({ ...c, translationEnabled: v }))}
          />
          <SegmentRow
            title={tr('页面文字')}
            options={TRANSLATION_LANG_SEGMENT}
            selected={langIdx}
            onSelect={(i) =>
              props.update((c) => ({ ...c, translationLang: translationLangByIndex(i) }))
            }
          />
        </PanelSectionCard>
      ) : null}

      {/* L413–468 离线模型（Kotlin 575–626；与二级页无关，始终渲染） */}
      {engineAvailable ? (
      <PanelSectionCard title={tr('离线模型')} icon="CloudDownload">
        {modelsReady ? (
          <PanelHint text={tr(MODEL_READY_HINT)} />
        ) : downloadingNow ? (
          <div className="cmcs-download">
            <span className="cmcs-download__text">{downloadProgressLabel(downloading)}</span>
            <div className="cmcs-download__gap6" />
            <div
              className="cmcs-download__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.trunc(downloading * 100)}
              aria-label={tr('离线模型下载进度')}
            >
              <div
                className="cmcs-download__fill"
                style={{ width: `${Math.min(1, Math.max(0.01, downloading)) * 100}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="cmcs-download">
            <span className="cmcs-download__hint">{tr(MODEL_SIZE_HINT)}</span>
            <div className="cmcs-download__gap8" />
            <button type="button" className="cmcs-chiprow" onClick={startDownload}>
              <span className="cmcs-chiprow__icon" aria-hidden="true">
                <ComicIcon name="Download" size={16} />
              </span>
              <span className="cmcs-chiprow__gap8" />
              <span className="cmcs-chiprow__label">
                {downloadError === null ? tr('下载模型') : tr('重试下载')}
              </span>
            </button>
            {downloadError !== null ? (
              <>
                <div className="cmcs-download__gap6" />
                <span className="cmcs-download__error" role="alert">{downloadErrorLabel(downloadError)}</span>
              </>
            ) : null}
          </div>
        )}
      </PanelSectionCard>
      ) : null}

      {/* L470–478 译文显示 */}
      <PanelSectionCard title={tr('译文显示')} icon="FormatSize">
        <SliderRow
          title={tr('译文字号')}
          value={props.config.translationTextScale * 100}
          range={[80, 140]}
          format={(v) => `${Math.trunc(v)}%`}
          onChange={(v) =>
            props.update((c) => ({ ...c, translationTextScale: scaleToTranslationTextScale(v) }))
          }
        />
      </PanelSectionCard>

      {/* L480–502 译文缓存 */}
      <PanelSectionCard title={tr('译文缓存')} icon="CleaningServices">
        <PanelHint text={translationCacheHint(cacheBytes)} />
        <button
          type="button"
          className="cmcs-chiprow"
          // Kotlin 644–648：清空是一次 `TranslationCache.clear(context)` + 重排译文页。
          // 重入期间禁用（否则连点会并发两次磁盘清理），完成后**重读**总字节而不是
          // 直接写 0 —— 若清理失败（权限/文件被占）计数必须仍是真实值，不能骗人。
          disabled={clearingCache}
          onClick={() => {
            if (clearingCache) return;
            setClearingCache(true);
            void Promise.resolve()
              .then(() => bridge.clearCache())
              .then(() => setCacheBytes(bridge.totalCacheBytes()))
              .catch((e: unknown) => {
                bridge.showError(e instanceof Error ? e.message : String(e));
                setCacheBytes(bridge.totalCacheBytes());
              })
              .finally(() => { if (mountedRef.current) setClearingCache(false); });
          }}
        >
          <span className="cmcs-chiprow__icon" aria-hidden="true">
            <ComicIcon name="Delete" size={16} />
          </span>
          <span className="cmcs-chiprow__gap8" />
          <span className="cmcs-chiprow__label">
            {clearingCache ? tr('正在清空…') : tr('清空全部已翻译页面')}
          </span>
        </button>
      </PanelSectionCard>
    </>
  );
}
