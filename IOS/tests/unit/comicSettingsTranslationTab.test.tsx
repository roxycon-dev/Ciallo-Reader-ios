/**
 * comicSettingsTranslationTab.test.tsx — 只钉 `ComicSettingsTranslationTab.tsx`。
 *
 * 对照源：`novel-reader/app/src/main/java/com/example/ui/comic/ComicReaderSheets.kt`
 * （Android 1.6.9）L352–658 的 `TranslationTab`。
 *
 * 本轮锁住的三条「异步生命周期 / 可达性」差距（全部是 Android 有、iOS 之前没有的）：
 *
 *  1. **下载面板重开**：Kotlin 364 的 `TranslateModelManager.state` 是 ViewModel 级
 *     StateFlow，切走 Tab / 关面板再回来仍看到「正在下载模型 42%」/「下载失败」。
 *     旧实现把三态放在 `useState`，组件一卸载就退回「下载模型」并丢掉失败原因。
 *  2. **陈旧缓存计数**：Kotlin 377 只在进入组合时读一次 `totalCacheBytes`，但 web 面板
 *     常驻，逐页翻译会让计数长期偏小。现在窗口重新可见 / 获得焦点时重读。
 *  3. **二级页返回可达性**：Kotlin 404 `BackHandler(enabled = engineSubPage != null)`
 *     = 回到引擎列表**且不关面板**。旧实现把 `onSubPageBack` 挂在「进入二级页」的
 *     effect 上，一进二级页就回调宿主（语义反了），键盘返回也完全没接 → AI/在线
 *     两个二级页在桌面上没有返回路径。
 *
 * 只做状态机与 DOM 断言：不联网、不下载模型、不碰真实 runtime。
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  TranslationTab,
  downloadStoreFor,
  TRANSLATION_UNAVAILABLE_MESSAGE,
  UNSUPPORTED_TRANSLATION_BRIDGE,
  type TranslationBridge,
} from '@ui/components/comic/sheets/ComicSettingsTranslationTab';
import { type LlmConfig } from '@core/mangatranslate/llmTranslator';
import type { ComicSheetsConfig } from '@core/comic/comicReaderSheets';
import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderConfig';
import type { MangaModelStatus } from '@platform/ios-native/nativeMangaModels';

/** 与 `mangaTranslationRuntime.ts:44` 的 `defaultConfig` 同形（未配置） */
const EMPTY_LLM: LlmConfig = { apiUrl: '', apiKey: '', modelName: '', geminiFormat: false };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/* ── 测试替身 ────────────────────────────────────────────────────────── */

interface BridgeState {
  ready: boolean;
  cacheBytes: number;
  config: LlmConfig;
}

/**
 * 一个可控的桥：`ensureDownloaded` 挂起的 Promise 由用例手动 resolve，
 * 这样「下载中卸载 → 重挂」的时序是确定的（不靠 setTimeout 赌）。
 */
function makeBridge(overrides: Partial<TranslationBridge> = {}) {
  const state: BridgeState = {
    ready: false,
    cacheBytes: 3 * 1024 * 1024,
    config: { ...EMPTY_LLM },
  };
  const calls = {
    ensureDownloaded: 0,
    clearCache: 0,
    saveLlm: [] as LlmConfig[],
    showError: [] as string[],
  };
  let progress: ((fraction: number) => void) | null = null;
  let finish: ((error: string | null) => void) | null = null;

  const bridge: TranslationBridge = {
    available: true,
    isModelsReady: () => state.ready,
    ensureDownloaded: (onProgress) => {
      calls.ensureDownloaded += 1;
      progress = onProgress;
      return new Promise<string | null>((resolve) => {
        finish = (error) => {
          if (error === null) state.ready = true;
          resolve(error);
        };
      });
    },
    totalCacheBytes: () => state.cacheBytes,
    clearCache: () => { calls.clearCache += 1; state.cacheBytes = 0; },
    loadLlmConfig: () => ({ ...state.config }),
    saveLlmConfig: (next) => { calls.saveLlm.push({ ...next }); state.config = { ...next }; },
    showError: (message) => { calls.showError.push(message); },
    ...overrides,
  };

  return {
    bridge,
    state,
    calls,
    /** 推一次下载进度（Kotlin 371 `Downloading -> downloading = state.progress`） */
    emitProgress: async (fraction: number) => {
      await act(async () => { progress?.(fraction); });
    },
    /** 结束当前下载：null = 成功，字符串 = 失败原因（Kotlin 370/372） */
    settle: async (error: string | null) => {
      await act(async () => { finish?.(error); });
    },
  };
}

function sheetsConfig(patch: Partial<ComicSheetsConfig> = {}): ComicSheetsConfig {
  return {
    ...(DEFAULT_COMIC_READER_CONFIG as unknown as ComicSheetsConfig),
    translationEnabled: false,
    translationEngine: 'online',
    translationLang: 'auto',
    translationTextScale: 1,
    ...patch,
  };
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
  readonly updates: ComicSheetsConfig[];
}

async function mountTab(
  bridge: TranslationBridge,
  options: { config?: Partial<ComicSheetsConfig>; onSubPageBack?: () => void } = {},
): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const updates: ComicSheetsConfig[] = [];
  let config = sheetsConfig(options.config);
  const render = () => (
    <TranslationTab
      config={config}
      bridge={bridge}
      onSubPageBack={options.onSubPageBack}
      update={(mutate) => {
        config = mutate(config);
        updates.push(config);
        void act(async () => { root.render(render()); });
      }}
    />
  );
  await act(async () => { root.render(render()); });
  return { root, host, updates };
}

async function unmount(m: Mounted): Promise<void> {
  await act(async () => { m.root.unmount(); });
  m.host.remove();
}

async function click(m: Mounted, label: string): Promise<HTMLButtonElement> {
  const target = [...m.host.querySelectorAll('button')].find(
    (el) => (el.textContent ?? '').includes(label),
  ) as HTMLButtonElement | undefined;
  if (target === undefined) throw new Error(`no button whose text includes ${JSON.stringify(label)}`);
  await act(async () => { target.click(); });
  return target;
}

function has(m: Mounted, text: string): boolean {
  return (m.host.textContent ?? '').includes(text);
}

/** 「下载模型 / 重试下载」按钮（`正在下载模型 42%` 不算 —— 它是进度文案） */
function downloadButton(m: Mounted): HTMLButtonElement | undefined {
  return [...m.host.querySelectorAll('.cmcs-chiprow')].find((el) => {
    const label = el.querySelector('.cmcs-chiprow__label')?.textContent ?? '';
    return label === '下载模型' || label === '重试下载';
  }) as HTMLButtonElement | undefined;
}

/** SwitchRow 的开关是同一行里的无文案按钮（`.cmcs-switch`），按标题定位 */
async function toggleSwitch(m: Mounted, title: string): Promise<void> {
  const row = [...m.host.querySelectorAll('.cmcs-switchrow')].find(
    (el) => el.querySelector('.cmcs-switchrow__title')?.textContent === title,
  );
  const button = row?.querySelector('button');
  if (button === null || button === undefined) throw new Error(`no switch row titled ${title}`);
  await act(async () => { (button as HTMLButtonElement).click(); });
}

function press(target: Window | Document, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

/* ── 1. 下载状态跨挂载存活（面板重开） ───────────────────────────────── */

describe('离线模型下载 · 状态跨面板重开存活（Kotlin 364–375 modelState）', () => {
  it('reads the reader-owned download progress and failure from the native bridge', async () => {
    let status: MangaModelStatus = { kind: 'downloading', progress: 0.42 };
    const { bridge, calls } = makeBridge({ modelSnapshot: () => status });
    const options = { config: { translationEnabled: true } };
    const first = await mountTab(bridge, options);
    expect(first.host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('42');
    await unmount(first);

    status = { kind: 'failed', reason: '测试网络中断' };
    const reopened = await mountTab(bridge, options);
    expect(reopened.host.querySelector('[role="alert"]')?.textContent).toContain('测试网络中断');
    expect(reopened.host.textContent).toContain('重试下载');
    expect(calls.ensureDownloaded).toBe(0);
    await unmount(reopened);
  });

  it('下载中关闭面板再打开，仍显示进度，而不是退回「下载模型」', async () => {
    const b = makeBridge();
    const first = await mountTab(b.bridge);
    // 无开关自动下载 → 手动点「下载模型」（Kotlin 609 `startDownload()`）
    await click(first, '下载模型');
    expect(b.calls.ensureDownloaded).toBe(1);
    await b.emitProgress(0.42);
    expect(has(first, '正在下载模型 42%')).toBe(true);

    // 用户关掉设置面板（组件卸载），下载本身继续（Kotlin 390 注释：自动下载属于阅读器）
    await unmount(first);

    const second = await mountTab(b.bridge);
    expect(has(second, '正在下载模型 42%')).toBe(true);
    // 没有「下载模型」按钮（进度态只有进度条）
    expect(downloadButton(second)).toBeUndefined();
    // 重开面板不会重新触发一次下载
    expect(b.calls.ensureDownloaded).toBe(1);
    await unmount(second);
  });

  it('下载在面板关闭期间完成：重开后直接是「已就绪」', async () => {
    const b = makeBridge();
    const first = await mountTab(b.bridge);
    await click(first, '下载模型');
    await b.emitProgress(0.9);
    await unmount(first);

    await b.settle(null); // 卸载后完成

    const second = await mountTab(b.bridge);
    expect(has(second, 'OCR 与气泡识别模型已就绪 · 约 34 MB')).toBe(true);
    expect(has(second, '正在下载模型')).toBe(false);
    expect(b.calls.ensureDownloaded).toBe(1);
    await unmount(second);
  });

  it('下载失败的原因跨重开保留，按钮变成「重试下载」', async () => {
    const b = makeBridge();
    const first = await mountTab(b.bridge);
    await click(first, '下载模型');
    await b.settle('网络中断');
    expect(has(first, '下载失败：网络中断（可切换网络后重试）')).toBe(true);
    expect(has(first, '重试下载')).toBe(true);
    await unmount(first);

    const second = await mountTab(b.bridge);
    expect(has(second, '下载失败：网络中断（可切换网络后重试）')).toBe(true);
    expect(has(second, '重试下载')).toBe(true);
    // 失败后仍可重试（Kotlin 616 同一按钮）
    await click(second, '重试下载');
    expect(b.calls.ensureDownloaded).toBe(2);
    await unmount(second);
  });

  it('重入守卫：下载中不再触发第二次 ensureDownloaded（Kotlin 384）', async () => {
    const b = makeBridge();
    const m = await mountTab(b.bridge);
    await click(m, '下载模型');
    await b.emitProgress(0.3);
    // 进度态没有下载按钮 → store 层的守卫也直接验证
    downloadStoreFor(b.bridge).start(b.bridge);
    expect(b.calls.ensureDownloaded).toBe(1);
    await unmount(m);
  });

  it('打开「整页自动翻译」会自动补齐模型（Kotlin 311–313）', async () => {
    const b = makeBridge();
    const m = await mountTab(b.bridge, { config: { translationEnabled: false } });
    expect(b.calls.ensureDownloaded).toBe(0);
    await toggleSwitch(m, '整页自动翻译');
    expect(m.updates.at(-1)?.translationEnabled).toBe(true);
    expect(b.calls.ensureDownloaded).toBe(1);
    await unmount(m);
  });
});

/* ── 2. 缓存计数不陈旧 ──────────────────────────────────────────────── */

describe('译文缓存 · 计数同步（Kotlin 377 / 639）', () => {
  it('窗口重新获得焦点时重读 totalCacheBytes，而不是一直显示打开面板时的旧值', async () => {
    const b = makeBridge();
    const m = await mountTab(b.bridge);
    expect(has(m, '已缓存译文 3.0 MB / 64 MB')).toBe(true);

    // 面板打开期间逐页翻译写入了缓存
    b.state.cacheBytes = 11 * 1024 * 1024;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(has(m, '已缓存译文 11.0 MB / 64 MB')).toBe(true);
    await unmount(m);
  });

  it('清空缓存后重读真实总字节；清理期间禁用防并发，失败时保留真实计数并提示', async () => {
    const b = makeBridge();
    const m = await mountTab(b.bridge);
    await click(m, '清空全部已翻译页面');
    expect(b.calls.clearCache).toBe(1);
    expect(has(m, '已缓存译文 0.0 MB / 64 MB')).toBe(true);
    await unmount(m);

    const failing = makeBridge();
    failing.bridge.clearCache = () => { throw new Error('文件被占用'); };
    const m2 = await mountTab(failing.bridge);
    await click(m2, '清空全部已翻译页面');
    expect(failing.calls.showError).toEqual(['文件被占用']);
    // 失败不把计数伪造成 0
    expect(has(m2, '已缓存译文 3.0 MB / 64 MB')).toBe(true);
    await unmount(m2);
  });
});

/* ── 3. 二级页可达 / 返回语义 ───────────────────────────────────────── */

describe('引擎二级页 · 返回可达性（Kotlin 404 BackHandler）', () => {
  it('点引擎卡进入二级页时**不**回调 onSubPageBack（旧实现反了）', async () => {
    const b = makeBridge();
    const onSubPageBack = vi.fn();
    const m = await mountTab(b.bridge, { onSubPageBack });
    await click(m, '自定义 AI 接口');
    expect(has(m, 'API 地址（支持完整 chat/completions 地址）')).toBe(true);
    expect(onSubPageBack).not.toHaveBeenCalled();
    await unmount(m);
  });

  it('二级页按 Escape 回到引擎列表且不关面板，然后才通知宿主', async () => {
    const b = makeBridge();
    const onSubPageBack = vi.fn();
    const m = await mountTab(b.bridge, { onSubPageBack });
    await click(m, '免 Key 翻译');
    expect(has(m, '仅将识别到的对白发送给在线翻译服务。')).toBe(true);

    let event!: KeyboardEvent;
    await act(async () => { event = press(window, 'Escape'); });
    expect(event.defaultPrevented).toBe(true); // 拦下宿主「Escape 关面板」
    expect(has(m, '翻译引擎（点击选择）')).toBe(true);
    expect(has(m, '仅将识别到的对白发送给在线翻译服务。')).toBe(false);
    expect(onSubPageBack).toHaveBeenCalledTimes(1);
    await unmount(m);
  });

  it('一级页按 Escape 不拦截（交给宿主关面板）', async () => {
    const b = makeBridge();
    const onSubPageBack = vi.fn();
    const m = await mountTab(b.bridge, { onSubPageBack });
    let event!: KeyboardEvent;
    await act(async () => { event = press(window, 'Escape'); });
    expect(event.defaultPrevented).toBe(false);
    expect(onSubPageBack).not.toHaveBeenCalled();
    await unmount(m);
  });

  it('「返回引擎列表」行回到一级页（Kotlin 441 / 501）', async () => {
    const b = makeBridge();
    const m = await mountTab(b.bridge);
    await click(m, '自定义 AI 接口');
    await click(m, '返回引擎列表');
    expect(has(m, '翻译引擎（点击选择）')).toBe(true);
    await unmount(m);
  });

  it('引擎卡状态文案与 Kotlin 546–550 一致（未配置 → 已配置 → 当前使用）', async () => {
    const b = makeBridge();
    const m = await mountTab(b.bridge);
    expect(has(m, '未配置 · 点击选用并配置')).toBe(true);
    await unmount(m);

    const configured = makeBridge();
    configured.state.config = {
      apiUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      modelName: 'deepseek-chat',
      geminiFormat: false,
    };
    const m2 = await mountTab(configured.bridge, { config: { translationEngine: 'ai' } });
    expect(has(m2, '当前使用 · 已配置')).toBe(true);
    await unmount(m2);
  });
});

/* ── 4. E1：不可用平台不得露出可开启入口 ───────────────────────────── */

describe('E1 · 翻译链路不可用时只留惰性设置', () => {
  it('不渲染引擎选择 / 功能 / 离线模型，只保留译文显示与译文缓存', async () => {
    const m = await mountTab(UNSUPPORTED_TRANSLATION_BRIDGE);
    expect(m.host.textContent).toContain(TRANSLATION_UNAVAILABLE_MESSAGE);
    const titles = [...m.host.querySelectorAll('.cmcs-card__title')].map((el) => el.textContent);
    expect(titles).toEqual(['漫画翻译', '译文显示', '译文缓存']);
    expect(has(m, '整页自动翻译')).toBe(false);
    expect(has(m, '下载模型')).toBe(false);
    await unmount(m);
  });
});
