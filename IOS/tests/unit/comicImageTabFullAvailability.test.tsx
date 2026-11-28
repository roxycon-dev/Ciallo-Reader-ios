// @vitest-environment jsdom
/**
 * comicImageTabFullAvailability.test.tsx — 「画质增强」的完整档（`MANGAJANAI_FULL`）
 * 必须按**原生快照**表态，而不是硬编码「iOS 没有完整版推理会话」。
 *
 * 现场（修复前）：`isEnhanceModeUnsupported('MANGAJANAI_FULL', …)` 无条件 `return true`，
 * 于是即使 `Documents/mangajanai/full/full.onnx` 已通过 pin 校验、原生
 * `enhanceMangaJaNaiFull` 可用，面板仍写死「增强不可用 · 已保留原图」，也不提供安装入口。
 *
 * 本文件钉的是**面板这一侧**的契约：
 *   ① 未安装 ⇒ 不可用 + 明确提示 + 显式 `prepareMangaJaNaiFull()` 动作；
 *   ② 已安装 ⇒ 可选、显示强度、无不可用提示，点选正常写回 config；
 *   ③ 探测失败 / 被拒绝 ⇒ 绝不声称可用（`false`，仍按未安装处理）；
 *   ④ 安装失败 ⇒ 显示真实原因、可重试，且**不**把快照写成就绪。
 *
 * 原生桥本身用 `vi.mock` 替换：真实桥的只读 status / pin 校验语义由
 * `mobileMangaJaNaiBridge.test.ts` 与 `mangaJaNaiFullModel.test.ts` 覆盖，
 * 这里只验证面板如何消费那份快照。合成图片、无用户数据、不触网、不落盘。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** 共享快照桩：形状与 `MangaJaNaiFullAvailability` 一致（getSnapshot 稳定、订阅可换值）。 */
const bridge = vi.hoisted(() => {
  interface Snapshot {
    available: boolean;
    readonly listeners: Set<() => void>;
    refresh: () => Promise<boolean>;
  }
  const make = (): Snapshot => ({
    available: false,
    listeners: new Set<() => void>(),
    refresh: () => Promise.resolve(false),
  });
  const full = make();
  const mobile = make();
  const publish = (target: Snapshot, next: boolean): boolean => {
    target.available = next;
    for (const listener of [...target.listeners]) listener();
    return next;
  };
  return {
    full,
    mobile,
    publish,
    prepare: vi.fn<() => Promise<{ path: string }>>(),
    reset(): void {
      for (const snapshot of [full, mobile]) {
        snapshot.available = false;
        snapshot.listeners.clear();
        snapshot.refresh = () => Promise.resolve(false);
      }
      this.prepare.mockReset();
    },
  };
});

vi.mock('@platform/ios-native/mangaJaNaiNative', () => ({
  mangaJaNaiFullAvailable: () => bridge.full.available,
  subscribeMangaJaNaiFullAvailability: (listener: () => void) => {
    bridge.full.listeners.add(listener);
    return () => {
      bridge.full.listeners.delete(listener);
    };
  },
  refreshMangaJaNaiFullAvailability: () => bridge.full.refresh(),
  mangaJaNaiMobileAvailable: () => bridge.mobile.available,
  subscribeMangaJaNaiMobileAvailability: (listener: () => void) => {
    bridge.mobile.listeners.add(listener);
    return () => {
      bridge.mobile.listeners.delete(listener);
    };
  },
  refreshMangaJaNaiMobileAvailability: () => bridge.mobile.refresh(),
  prepareMangaJaNaiFull: () => bridge.prepare(),
}));

import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderCore';
import type { ComicSheetsConfig } from '@core/comic/comicReaderSheets';
import { AppLanguage, setAppLanguage, tr } from '@core/i18n';
import {
  ImageTab,
  isEnhanceModeUnsupported,
} from '@ui/components/comic/sheets/ComicSettingsImageTab';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/** 合成图片：1×1 PNG data URL（没有任何用户页/账号数据）。 */
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const UNAVAILABLE = '增强不可用 · 已保留原图';
const FULL_DESC = '完整版 · 首次下载 76 MB';

function sheetsConfig(overrides: Partial<ComicSheetsConfig> = {}): ComicSheetsConfig {
  return { ...(DEFAULT_COMIC_READER_CONFIG as unknown as ComicSheetsConfig), ...overrides };
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

interface Harness {
  readonly mounted: Mounted;
  /** 面板回写的 patch 序列（空 = 一次都没写）。 */
  readonly applied: ComicSheetsConfig[];
}

/** 最小宿主：像真实设置面板那样把 `update` 的结果重新喂回 `config`。 */
function ImageTabHost(props: {
  initial: ComicSheetsConfig;
  applied: ComicSheetsConfig[];
}): ReactNode {
  const [config, setConfig] = useState(props.initial);
  return createElement(ImageTab, {
    config,
    update: (mutate) => {
      const next = mutate(config);
      props.applied.push(next);
      setConfig(next);
    },
    onOpenCrop: () => undefined,
    pages: [{ id: 'p1' }],
    loader: { loadPreview: () => Promise.resolve(PIXEL) },
    currentRawPage: 0,
    bookState: { pageRotations: {}, mergeAnchors: new Set<number>() },
    onBookStateChange: () => undefined,
  });
}

async function mountTab(config: ComicSheetsConfig): Promise<Harness> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const applied: ComicSheetsConfig[] = [];
  await act(async () => {
    root.render(createElement(ImageTabHost, { initial: config, applied }));
  });
  return { mounted: { root, host }, applied };
}

async function unmount(h: Harness): Promise<void> {
  await act(async () => {
    h.mounted.root.unmount();
  });
  h.mounted.host.remove();
}

/** 「画质增强」卡片里的全部可见文本（`cmcs-desc` 只在这一段里出现多种语义）。 */
function enhanceCardText(h: Harness): string {
  const cards = [...h.mounted.host.querySelectorAll('.cmcs-card')];
  const card = cards.find((el) => (el.textContent ?? '').startsWith(tr('画质增强')));
  if (card === undefined) throw new Error('找不到「画质增强」卡片');
  return card.textContent ?? '';
}

function sliderTitles(h: Harness): (string | null)[] {
  return [...h.mounted.host.querySelectorAll('.cmcs-sliderrow__title')].map((el) => el.textContent);
}

function segmentButton(h: Harness, label: string): HTMLButtonElement {
  const found = [...h.mounted.host.querySelectorAll('.cmcs-segment__item')].find(
    (el) => (el.textContent ?? '') === label,
  );
  if (found === undefined) throw new Error(`找不到增强档位 ${label}`);
  return found as HTMLButtonElement;
}

/** 完整档的安装按钮（`cmcs-chiprow` 只在模型下载/安装入口使用）。 */
function prepareButton(h: Harness): HTMLButtonElement | null {
  const buttons = [...h.mounted.host.querySelectorAll('.cmcs-chiprow')];
  return (buttons[0] as HTMLButtonElement | undefined) ?? null;
}

beforeEach(() => {
  document.body.innerHTML = '';
  setAppLanguage(AppLanguage.ZH);
  bridge.reset();
});

afterEach(() => {
  setAppLanguage(AppLanguage.ZH);
  bridge.reset();
});

describe('isEnhanceModeUnsupported：两档都只认原生快照', () => {
  it('完整档：快照 false ⇒ 不可用；快照 true ⇒ 可用', () => {
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL', false, false)).toBe(true);
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL', false, true)).toBe(false);
  });

  it('手机档：只认手机档快照，不受完整档影响', () => {
    expect(isEnhanceModeUnsupported('MANGAJANAI', false, true)).toBe(true);
    expect(isEnhanceModeUnsupported('MANGAJANAI', true, false)).toBe(false);
  });

  it('其余五档不受任何快照影响', () => {
    for (const mode of ['OFF', 'CAS', 'ANIME4K', 'WAIFU2X', 'SUPER_RES'] as const) {
      expect(isEnhanceModeUnsupported(mode, false, false)).toBe(false);
      expect(isEnhanceModeUnsupported(mode, true, true)).toBe(false);
    }
  });

  it('不传快照时默认「不可用」（缺证据不得声称可用）', () => {
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL')).toBe(true);
    expect(isEnhanceModeUnsupported('MANGAJANAI')).toBe(true);
  });
});

describe('完整档未安装：如实说不可用，并给显式安装动作', () => {
  it('已保存 MANGAJANAI_FULL 时明示不可用、无强度滑条、无卖点文案', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    const text = enhanceCardText(h);
    expect(text).toContain(tr(UNAVAILABLE));
    expect(text).not.toContain(tr(FULL_DESC));
    expect(sliderTitles(h)).not.toContain(tr('增强强度'));
    await unmount(h);
  });

  it('未安装时点选完整档不写 config（Android 存下的枚举原样保留）', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    await act(async () => {
      segmentButton(h, 'MangaJaNai').click();
    });
    expect(h.applied).toEqual([]);
    expect(enhanceCardText(h)).toContain(tr(UNAVAILABLE));
    await unmount(h);
  });

  it('提供「下载模型」按钮；点它才调用 prepareMangaJaNaiFull（探测本身不下载）', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    // 挂载只做只读探测：一次 prepare 都没发生
    expect(bridge.prepare).not.toHaveBeenCalled();
    const button = prepareButton(h);
    expect(button).not.toBeNull();
    expect((button as HTMLButtonElement).textContent).toContain(tr('下载模型'));
    await unmount(h);
  });
});

describe('安装动作：成功 → 快照转就绪 → 档位立刻可选中', () => {
  it('prepare 进行中显示首次下载文案；成功后提示消失、强度回来、可写回 config', async () => {
    let settle: ((value: { path: string }) => void) | null = null;
    bridge.prepare.mockImplementation(
      () =>
        new Promise<{ path: string }>((resolve) => {
          settle = resolve;
        }),
    );

    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    const button = prepareButton(h);
    expect(button).not.toBeNull();
    await act(async () => {
      (button as HTMLButtonElement).click();
    });
    expect(bridge.prepare).toHaveBeenCalledTimes(1);
    expect(enhanceCardText(h)).toContain(tr('完整模型首次下载…'));

    await act(async () => {
      // 原生 commit 通过 ⇒ 真实实现走 `confirm(true)`，这里等价地发布同一快照
      bridge.publish(bridge.full, true);
      (settle as unknown as (value: { path: string }) => void)({
        path: 'mangajanai/full/full.onnx',
      });
    });

    const text = enhanceCardText(h);
    expect(text).not.toContain(tr(UNAVAILABLE));
    expect(text).toContain(tr(FULL_DESC));
    expect(sliderTitles(h)).toContain(tr('增强强度'));
    // 安装入口在就绪后消失
    expect(prepareButton(h)).toBeNull();

    await act(async () => {
      segmentButton(h, 'MangaJaNai').click();
    });
    expect(h.applied.at(-1)?.enhanceMode).toBe('MANGAJANAI_FULL');
    await unmount(h);
  });

  it('已安装（挂载时快照就是 true）⇒ 无不可用提示、无安装按钮，点选正常写回', async () => {
    bridge.full.available = true;
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    const text = enhanceCardText(h);
    expect(text).not.toContain(tr(UNAVAILABLE));
    expect(text).toContain(tr(FULL_DESC));
    expect(sliderTitles(h)).toContain(tr('增强强度'));
    expect(prepareButton(h)).toBeNull();
    await unmount(h);
  });
});

describe('安装失败 / 探测被拒绝：绝不声称可用', () => {
  it('prepare 抛错 ⇒ 显示真实原因 + 「重试下载」，快照仍为不可用', async () => {
    bridge.prepare.mockRejectedValue(new Error('完整模型校验失败'));
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));

    const button = prepareButton(h);
    await act(async () => {
      (button as HTMLButtonElement).click();
    });

    const text = enhanceCardText(h);
    expect(text).toContain(tr(UNAVAILABLE));
    expect(text).toContain('完整模型校验失败');
    expect(text).toContain(tr('重试下载'));
    expect(sliderTitles(h)).not.toContain(tr('增强强度'));
    // 失败也把原因原样抛出过 —— 就绪快照由原生决定，这里依旧是 false
    expect(bridge.full.available).toBe(false);
    await unmount(h);
  });

  it('探测被拒绝（refresh 抛错）⇒ 停在不可用，点选仍被拒绝', async () => {
    bridge.full.refresh = () => Promise.reject(new Error('插件不可用'));
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    await act(async () => {
      segmentButton(h, 'MangaJaNai').click();
    });
    expect(h.applied).toEqual([]);
    expect(enhanceCardText(h)).toContain(tr(UNAVAILABLE));
    await unmount(h);
  });

  it('挂载时 refresh 返回 false ⇒ 保持不可用（不在"没问到"时假装可用）', async () => {
    bridge.full.refresh = () => Promise.resolve(false);
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(enhanceCardText(h)).toContain(tr(UNAVAILABLE));
    expect(prepareButton(h)).not.toBeNull();
    await unmount(h);
  });
});
