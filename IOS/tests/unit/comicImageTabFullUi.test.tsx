// @vitest-environment jsdom
/**
 * comicImageTabFullUi.test.tsx — 「画质增强」完整档（`MANGAJANAI_FULL`）在设置面板里的
 * 三种**真实运行态**下的用户可见行为。
 *
 * 与 `comicImageTabFullAvailability.test.tsx` 的分工（那个文件不删，也不重复）：
 *   • 那边把 `@platform/ios-native/mangaJaNaiNative` 整个换成布尔桩，钉的是「面板如何
 *     消费一份快照」；
 *   • 这边**只假原生模型边界** `@platform/ios-native/mangaJaNaiFullModel`，也就是
 *     `mangaJaNaiFullStatus()`（原生只读 pin 校验）与 `prepareMangaJaNaiFullModel()`
 *     （下载 + 校验 + 原子提交）两个方法。`MangaJaNaiAvailability` 的探测/发布/去抖、
 *     `prepareMangaJaNaiFull()` 的 `confirm(true)` / 失败后 `refresh()` 全部是**真代码**。
 *     所以本文件能真正证明「探测失败绝不上报可用」这条状态机语义，而不是在验证桩。
 *
 * 三态（用户的三种真实处境）：
 *   (a) 在位模型通过 pin 校验（假 status 回 `available: true`）⇒ 档位可选、无不可用
 *       文案、点选写回 `enhanceMode: 'MANGAJANAI_FULL'`；
 *   (b) 未安装 ⇒ 点选被**拒绝**（保存的 Android 枚举原样保留）、明示「增强不可用 ·
 *       已保留原图」、给显式安装动作；点一次只调一次 `prepareMangaJaNaiFull`，挂起
 *       期间既没有第二颗按钮也没有伪造进度（Kotlin 安装侧文案本来就没有百分比）；
 *   (c) 探测被拒绝 / 桥缺失 ⇒ 停在不可用，绝不在没有原生证据时声称可用。
 *
 * 文案一律从 Kotlin 权威快照读（`tests/helpers/androidReference`）：枚举 label/desc 来自
 * `ComicReaderConfig.kt`，按钮/提示来自 `i18n/Strings.kt`，安装阶段文案来自
 * `MangaJaNaiFull.kt` 的 `report(...)`。手抄字符串会让漂移悄悄通过。
 *
 * 不覆盖（Windows 上不可能覆盖）：原生 ONNX 推理、真实 66 MB 权重下载与 SHA-256
 * pin 校验、Swift `enhanceMangaJaNaiFull` 的输出正确性。这里全部是合成数据。
 */
import { readFileSync } from 'node:fs';

import { act, createElement, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 原生模型边界的假实现（唯一被替换的东西）。
 *
 * `vi.hoisted` 是因为 `vi.mock` 的工厂会被提到 import 之前执行；用例在 `beforeEach`
 * 里改这里的状态，就能在**不重载模块**的前提下换出三种运行态（真实快照的状态机
 * 会把结论记在自己身上，所以必须在用例间显式归零，见 `beforeEach`）。
 */
const nativeModel = vi.hoisted(() => {
  type Status = () => Promise<{ available: boolean }>;
  type Prepare = (target: unknown, options: unknown) => Promise<unknown>;
  return {
    /** 只读桥是否在位：`false` = 宿主根本没有原生插件（web / 未装配）。 */
    bridgePresent: true,
    /** `mangaJaNaiFullStatus()` 被调了几次（证明探测确实打了原生，而不是猜）。 */
    statusCalls: 0,
    /** 原生 pin 校验的结论。 */
    status: (() => Promise.resolve({ available: false })) as Status,
    /** 安装动作被调了几次（一次面板点击必须只对应一次）。 */
    prepareCalls: 0,
    /** 下载 + 校验 + 原子提交的结果（resolve = 成功，reject = 失败原因）。 */
    prepare: ((_target: unknown, _options: unknown) =>
      Promise.resolve({ path: 'mangajanai/full/full.onnx' })) as Prepare,
  };
});

vi.mock('@platform/ios-native/mangaJaNaiFullModel', () => ({
  /** `mangaJaNaiNative` 每次探测都重新取一次这个桥（那边不缓存），这里如实照做。 */
  nativeMangaJaNaiFullModelBridge: () =>
    nativeModel.bridgePresent
      ? {
          mangaJaNaiFullStatus: () => {
            nativeModel.statusCalls += 1;
            return nativeModel.status();
          },
        }
      : null,
  prepareMangaJaNaiFullModel: (target: unknown, options: unknown) => {
    nativeModel.prepareCalls += 1;
    return nativeModel.prepare(target, options);
  },
}));

import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderCore';
import type { ComicSheetsConfig } from '@core/comic/comicReaderSheets';
import { AppLanguage, setAppLanguage, tr } from '@core/i18n';
import {
  ImageTab,
  MANGA_JANAI_ENGINE_AVAILABLE,
  isEnhanceModeUnsupported,
} from '@ui/components/comic/sheets/ComicSettingsImageTab';
import {
  mangaJaNaiFullAvailability,
  mangaJaNaiFullAvailable,
  refreshMangaJaNaiFullAvailability,
} from '@platform/ios-native/mangaJaNaiNative';
/**
 * 预热 `@platform/index` 的模块图（真实 `prepareMangaJaNaiFull()` 会 `await import()`
 * 它来取 `fs` / `http`）。这里只加载**模块**，不调用 `getPlatform()`，也不替换任何
 * 东西：不加这一行，首次懒加载要把整条 platform 链现场 transform，点击到假安装调用
 * 之间会隔上秒级，测试就得靠长 sleep 才稳。
 */
import '@platform/index';

import { androidReference } from '../helpers/androidReference';

/* ───────────── Kotlin 权威快照（断言里的每个用户可见字符串都来自这里） ───────────── */

const KT_CONFIG = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicReaderConfig.kt'),
  'utf8',
);
const KT_STRINGS = readFileSync(
  androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
  'utf8',
);
const KT_FULL_MODEL = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/MangaJaNaiFull.kt'),
  'utf8',
);

/** Kotlin `ComicEnhanceMode` 的枚举项 → 面板上必须逐字出现的 label / desc。 */
function kotlinEnhanceMode(name: 'MANGAJANAI' | 'MANGAJANAI_FULL' | 'SUPER_RES'): {
  label: string;
  desc: string;
} {
  const match = new RegExp(`\\b${name}\\("([^"]+)",\\s*"([^"]*)"\\)`).exec(KT_CONFIG);
  if (match === null) throw new Error(`ComicReaderConfig.kt 里找不到 ComicEnhanceMode.${name}`);
  return { label: match[1]!, desc: match[2]! };
}

/** Kotlin `Strings.kt` 里该中文词条的英文对句（`"中文" to "English",`）。 */
function kotlinEnglish(zh: string): string {
  const needle = `"${zh}" to "`;
  const at = KT_STRINGS.indexOf(needle);
  if (at < 0) throw new Error(`Strings.kt 里没有「${zh}」的英文词条`);
  const rest = KT_STRINGS.slice(at + needle.length);
  const end = rest.indexOf('"');
  return rest.slice(0, end);
}

const FULL = kotlinEnhanceMode('MANGAJANAI_FULL');
const MOBILE = kotlinEnhanceMode('MANGAJANAI');
const SUPER_RES = kotlinEnhanceMode('SUPER_RES');
/** Kotlin `MangaJaNaiFull.kt` 安装阶段的几行 report 文案（面板只复述第一行）。 */
const KT_INSTALL_REPORTS = [
  '完整模型首次下载…',
  '模型校验中…',
  '完整引擎准备中…',
] as const;
const UNAVAILABLE = '增强不可用 · 已保留原图';
/** 安装入口的两条文案（Kotlin `Strings.kt` 里已有词条，面板只是复用，不新造）。 */
const DOWNLOAD = '下载模型';
const RETRY = '重试下载';

/* ───────────── jsdom 挂载（与 shelfRegionHeading.test.tsx 同一套） ───────────── */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/** 合成图片：1×1 PNG data URL（没有任何用户页/账号数据）。 */
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function sheetsConfig(overrides: Partial<ComicSheetsConfig> = {}): ComicSheetsConfig {
  return { ...(DEFAULT_COMIC_READER_CONFIG as unknown as ComicSheetsConfig), ...overrides };
}

interface Harness {
  readonly root: Root;
  readonly host: HTMLDivElement;
  /** 面板回写的 patch 序列（空 = 一次都没写）。 */
  readonly applied: ComicSheetsConfig[];
  /** 宿主当前持有的 config —— 「保存的 Android 枚举没被改写」直接读这里。 */
  readonly current: { value: ComicSheetsConfig };
}

/** 最小宿主：像真实设置面板那样把 `update` 的结果重新喂回 `config`。 */
function ImageTabHost(props: {
  initial: ComicSheetsConfig;
  applied: ComicSheetsConfig[];
  /** 把最新 config 交回测试（`react-hooks/immutability` 不许改 props，所以走回调）。 */
  record: (next: ComicSheetsConfig) => void;
}): ReactNode {
  const [config, setConfig] = useState(props.initial);
  return createElement(ImageTab, {
    config,
    update: (mutate) => {
      const next = mutate(config);
      props.applied.push(next);
      props.record(next);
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

const mounted: Harness[] = [];

async function mountTab(config: ComicSheetsConfig): Promise<Harness> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const applied: ComicSheetsConfig[] = [];
  const current = { value: config };
  await act(async () => {
    root.render(
      createElement(ImageTabHost, {
        initial: config,
        applied,
        record: (next: ComicSheetsConfig) => {
          current.value = next;
        },
      }),
    );
  });
  const harness: Harness = { root, host, applied, current };
  mounted.push(harness);
  return harness;
}

async function unmount(h: Harness): Promise<void> {
  const at = mounted.indexOf(h);
  if (at >= 0) mounted.splice(at, 1);
  await act(async () => {
    h.root.unmount();
  });
  h.host.remove();
}

/**
 * 让「点击 → 真实 `prepareMangaJaNaiFull()`」这一跳走完。
 *
 * 真实链路是 `prepareMangaJaNaiFull()` → `await import('@platform/index')` → `getPlatform()`
 * → 才轮到 `prepareMangaJaNaiFullModel()`（本文件的假实现）。动态 import 是懒加载的
 * **运行时**分支，点完立刻断言 `prepareCalls` 会读到 0 —— 组件自身的状态早已进
 * `preparing`，但安装调用还没排到。这里只是给真实链路让出几次宏任务，不假造调用。
 */
async function settleAsync(): Promise<void> {
  for (let round = 0; round < 200; round += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, round === 0 ? 0 : 10);
      });
    });
    if (nativeModel.prepareCalls > 0) return;
  }
}

/* ───────────── 取元素的小工具 ───────────── */

/** 「画质增强」那张卡片（其余卡片也有 `cmcs-desc`，不能全局取值）。 */
function enhanceCard(h: Harness): HTMLElement {
  const card = [...h.host.querySelectorAll<HTMLElement>('.cmcs-card')].find((el) =>
    (el.textContent ?? '').startsWith(tr('画质增强')),
  );
  if (card === undefined) throw new Error('找不到「画质增强」卡片');
  return card;
}

function enhanceCardText(h: Harness): string {
  return enhanceCard(h).textContent ?? '';
}

/** 「增强不可用 · 已保留原图」那条 state（`role="status"` 的 `cmcs-desc`）。 */
function unavailableBadge(h: Harness): HTMLElement | null {
  return enhanceCard(h).querySelector<HTMLElement>('.cmcs-desc[role="status"]');
}

function sliderTitles(h: Harness): (string | null)[] {
  return [...h.host.querySelectorAll('.cmcs-sliderrow__title')].map((el) => el.textContent);
}

/** 「增强引擎」分段里的某一档（按可见文案取）。 */
function segmentButton(h: Harness, label: string): HTMLButtonElement {
  const found = [...h.host.querySelectorAll('.cmcs-segment__item')].find(
    (el) => (el.textContent ?? '') === label,
  );
  if (found === undefined) throw new Error(`找不到增强档位 ${label}`);
  return found as HTMLButtonElement;
}

/** 安装入口（`cmcs-chiprow` 只在完整档的下载/重试按钮上使用）。 */
function prepareButton(h: Harness): HTMLButtonElement | null {
  return enhanceCard(h).querySelector<HTMLButtonElement>('.cmcs-chiprow');
}

/** 安装状态区（准备中那行文案 + 失败原因）。 */
function downloadArea(h: Harness): HTMLElement | null {
  return enhanceCard(h).querySelector<HTMLElement>('.cmcs-download');
}

/** 任何"进度"的痕迹：原生实现没有暴露百分比，面板也不许编一个。 */
function progressTracks(h: Harness): Element[] {
  return [
    ...h.host.querySelectorAll(
      'progress, [role="progressbar"], [aria-valuenow], [aria-valuetext]',
    ),
  ];
}

/* ───────────── 用例间归零 ───────────── */

beforeEach(() => {
  document.body.innerHTML = '';
  setAppLanguage(AppLanguage.ZH);
  nativeModel.bridgePresent = true;
  nativeModel.statusCalls = 0;
  nativeModel.prepareCalls = 0;
  nativeModel.status = () => Promise.resolve({ available: false });
  nativeModel.prepare = () => Promise.resolve({ path: 'mangajanai/full/full.onnx' });
  // 完整档快照是模块级单例：显式回到「不可用」，否则上一个用例的 true 会漏进来。
  mangaJaNaiFullAvailability().confirm(false);
});

afterEach(async () => {
  for (const h of mounted.splice(0)) {
    await act(async () => {
      h.root.unmount();
    });
    h.host.remove();
  }
  setAppLanguage(AppLanguage.ZH);
});

describe('Kotlin 权威：断言用到的每个字符串都在 Android 快照里（不新造词条）', () => {
  it('枚举 label/desc 与面板复述的提示都逐字可查', () => {
    expect(FULL.label).toBe('MangaJaNai');
    expect(FULL.desc).toContain('76 MB');
    // 手机档是另一个枚举项：它的 label 不能和完整档撞车（否则分段按钮取不准）
    expect(MOBILE.label).toBe('JaNai 极速');
    expect(MOBILE.label).not.toBe(FULL.label);
    // 英文对句从 Strings.kt 现读，面板显示英文时也不能是自造翻译
    expect(kotlinEnglish(UNAVAILABLE)).toBe('Enhancement unavailable · original kept');
    expect(kotlinEnglish(DOWNLOAD)).toBe('Download model');
    expect(kotlinEnglish(RETRY)).toBe('Retry download');
    expect(kotlinEnglish(KT_INSTALL_REPORTS[0])).toBe(
      'Downloading the full model for the first time…',
    );
    // 中文词条在中文模式下原样返回（tr 只做查表，不做拼接）
    expect(tr(UNAVAILABLE)).toBe(UNAVAILABLE);
    expect(tr(FULL.desc)).toBe(FULL.desc);
  });

  it('Kotlin 安装侧文案本身没有百分比 —— 面板显示任何数字都是伪造', () => {
    expect(KT_FULL_MODEL).toContain(`tr("${KT_INSTALL_REPORTS[0]}")`);
    for (const report of KT_INSTALL_REPORTS) {
      expect(KT_FULL_MODEL).toContain(report);
      expect(report).not.toMatch(/[0-9%]/);
    }
  });
});

describe('(a) 完整档真的就绪（假 mangaJaNaiFullStatus 回 available:true）', () => {
  it('快照为真 ⇒ 档位可选、无不可用文案、点选写回 MANGAJANAI_FULL', async () => {
    nativeModel.status = () => Promise.resolve({ available: true });
    await act(async () => {
      await refreshMangaJaNaiFullAvailability();
    });
    // 真状态机把原生结论发布出来了（不是我们手写的布尔）
    expect(mangaJaNaiFullAvailable()).toBe(true);
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL')).toBe(false);
    // 谓词只看快照：同样的 mode，两种入参给出相反结论
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL', false, true)).toBe(false);
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL', true, false)).toBe(true);
    // 已废弃的常量不参与判定（否则这里会是"可用却仍被判不可用"）
    expect(MANGA_JANAI_ENGINE_AVAILABLE).toBe(false);

    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    const full = segmentButton(h, FULL.label);
    expect(full.getAttribute('aria-pressed')).toBe('false');
    // 就绪态：既没有「不可用」徽标，也没有安装入口
    expect(unavailableBadge(h)).toBeNull();
    expect(prepareButton(h)).toBeNull();
    expect(downloadArea(h)).toBeNull();
    expect(enhanceCardText(h)).not.toContain(UNAVAILABLE);

    await act(async () => {
      full.click();
    });
    expect(h.applied).toHaveLength(1);
    expect(h.applied[0]?.enhanceMode).toBe('MANGAJANAI_FULL');
    // 其余字段原样带过去（不是把整份 config 重置成默认）
    expect(h.applied[0]?.enhanceStrength).toBe(sheetsConfig().enhanceStrength);
    expect(h.current.value.enhanceMode).toBe('MANGAJANAI_FULL');

    // 写回后：Kotlin 的 desc + 强度滑条回来，且仍然没有不可用文案
    expect(segmentButton(h, FULL.label).getAttribute('aria-pressed')).toBe('true');
    expect(unavailableBadge(h)).toBeNull();
    expect(enhanceCardText(h)).toContain(tr(FULL.desc));
    expect(enhanceCardText(h)).not.toContain(UNAVAILABLE);
    expect(sliderTitles(h)).toContain(tr('增强强度'));

    // 联动：手机档另有自己的快照，在这份「完整档就绪」下仍未就绪，互不干扰
    expect(isEnhanceModeUnsupported('MANGAJANAI')).toBe(true);
    expect(isEnhanceModeUnsupported('MANGAJANAI', false, true)).toBe(true);
    await unmount(h);
  });
});

describe('(b) 未安装：如实说不可用 + 显式安装动作，且不改写保存的 Android 枚举', () => {
  it('点选完整档被拒绝：不写 config，保存的超分（SUPER_RES）原样保留', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'SUPER_RES', enhanceStrength: 42 }));
    expect(mangaJaNaiFullAvailable()).toBe(false);

    await act(async () => {
      segmentButton(h, FULL.label).click();
    });
    // 一次都没写回 —— Android 存下的枚举/预设保持原值
    expect(h.applied).toEqual([]);
    expect(h.current.value.enhanceMode).toBe('SUPER_RES');
    expect(h.current.value.enhanceStrength).toBe(42);
    // 选中的仍然是超分，被拒绝的完整档没有变成"已选"
    expect(segmentButton(h, SUPER_RES.label).getAttribute('aria-pressed')).toBe('true');
    expect(segmentButton(h, FULL.label).getAttribute('aria-pressed')).toBe('false');

    // 明确的不可能语义：既有文案 + 无卖点 desc + 无强度滑条
    expect(unavailableBadge(h)?.textContent).toBe(tr(UNAVAILABLE));
    expect(enhanceCardText(h)).not.toContain(tr(FULL.desc));
    expect(sliderTitles(h)).not.toContain(tr('增强强度'));
    // 但安装入口在（这是用户唯一能自救的动作）
    expect(prepareButton(h)?.textContent).toContain(tr(DOWNLOAD));
    await unmount(h);
  });

  it('点一次「下载模型」只调一次 prepare；挂起期间没有第二颗按钮、也没有伪造进度', async () => {
    let settle: ((value: unknown) => void) | null = null;
    nativeModel.prepare = () =>
      new Promise<unknown>((resolve) => {
        settle = resolve;
      });

    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    // 打开面板只做只读探测：一次安装都没发生（探测从不下载 66 MB）
    expect(nativeModel.prepareCalls).toBe(0);
    expect(nativeModel.statusCalls).toBeGreaterThan(0);
    const button = prepareButton(h);
    expect(button).not.toBeNull();

    await act(async () => {
      (button as HTMLButtonElement).click();
    });
    // 组件自身状态同步进 `preparing`：按钮立刻消失（不存在第二次可点的入口）
    expect(prepareButton(h)).toBeNull();
    // 真实链路还要走一次懒加载 `import('@platform/index')`，等它排到假安装调用
    await settleAsync();
    expect(nativeModel.prepareCalls).toBe(1);
    // 仍然没有第二颗按钮：挂起期间的连点无处可点
    expect(prepareButton(h)).toBeNull();

    const area = downloadArea(h);
    expect(area).not.toBeNull();
    const pendingText = area?.textContent ?? '';
    expect(pendingText).toBe(tr(KT_INSTALL_REPORTS[0]));
    expect(pendingText).not.toMatch(/[0-9]/);
    expect(pendingText).not.toContain('%');
    expect(progressTracks(h)).toEqual([]);
    // 挂起期间仍按"不可用"表态，且没写 config
    expect(unavailableBadge(h)?.textContent).toBe(tr(UNAVAILABLE));
    expect(mangaJaNaiFullAvailable()).toBe(false);
    expect(h.applied).toEqual([]);

    // 原生 commit 成功 ⇒ 真实 `prepareMangaJaNaiFull` 的 confirm(true) 翻转快照
    await act(async () => {
      (settle as unknown as (value: unknown) => void)({ path: 'mangajanai/full/full.onnx' });
    });
    expect(mangaJaNaiFullAvailable()).toBe(true);
    expect(unavailableBadge(h)).toBeNull();
    expect(prepareButton(h)).toBeNull();
    expect(downloadArea(h)).toBeNull();
    // 就绪后自动显示该档 desc + 强度（仍未写 config：选不选是用户的动作）
    expect(enhanceCardText(h)).toContain(tr(FULL.desc));
    expect(sliderTitles(h)).toContain(tr('增强强度'));
    expect(h.applied).toEqual([]);

    // 现在点选才写回
    await act(async () => {
      segmentButton(h, FULL.label).click();
    });
    expect(h.applied.at(-1)?.enhanceMode).toBe('MANGAJANAI_FULL');
    await unmount(h);
  });
});

describe('(c) 探测被拒绝 / 桥缺失：绝不在没有原生证据时声称可用', () => {
  it('mangaJaNaiFullStatus 抛错 ⇒ 快照停在 false，面板明示不可用并保留安装入口', async () => {
    nativeModel.status = () => Promise.reject(new Error('原生 pin 校验抛错'));
    let settled: boolean | null = null;
    await act(async () => {
      settled = await refreshMangaJaNaiFullAvailability();
    });
    // refresh 永远 resolve：探测失败 = 不可用
    expect(settled).toBe(false);
    expect(mangaJaNaiFullAvailable()).toBe(false);
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL')).toBe(true);

    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(unavailableBadge(h)?.textContent).toBe(tr(UNAVAILABLE));
    expect(enhanceCardText(h)).not.toContain(tr(FULL.desc));
    expect(sliderTitles(h)).not.toContain(tr('增强强度'));
    expect(prepareButton(h)).not.toBeNull();

    // 点已保存的完整档：不写 config，保存的枚举原样保留
    await act(async () => {
      segmentButton(h, FULL.label).click();
    });
    expect(h.applied).toEqual([]);
    expect(h.current.value.enhanceMode).toBe('MANGAJANAI_FULL');
    expect(unavailableBadge(h)).not.toBeNull();
    await unmount(h);
  });

  it('宿主没有原生桥（null）⇒ 一次 status 都不打，直接按不可用处理', async () => {
    nativeModel.bridgePresent = false;
    await act(async () => {
      await refreshMangaJaNaiFullAvailability();
    });
    expect(nativeModel.statusCalls).toBe(0);
    expect(mangaJaNaiFullAvailable()).toBe(false);

    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(unavailableBadge(h)?.textContent).toBe(tr(UNAVAILABLE));
    expect(prepareButton(h)?.textContent).toContain(tr(DOWNLOAD));
    await unmount(h);
  });

  it('形状漂移（available 不是布尔 true）⇒ 仍判未就绪，不因"真值"就放行', async () => {
    // 桥形状若漂成字符串 / 数字，只有 `=== true` 才算就绪；其余一律 false。
    nativeModel.status = () => Promise.resolve({ available: 'true' as unknown as boolean });
    await act(async () => {
      await refreshMangaJaNaiFullAvailability();
    });
    expect(mangaJaNaiFullAvailable()).toBe(false);
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL')).toBe(true);

    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(unavailableBadge(h)?.textContent).toBe(tr(UNAVAILABLE));
    expect(sliderTitles(h)).not.toContain(tr('增强强度'));
    await unmount(h);
  });

  it('安装失败 ⇒ 显示真实原因 + 「重试下载」，快照仍为 false；再点一次才是第二次调用', async () => {
    nativeModel.prepare = () => Promise.reject(new Error('完整模型校验失败'));
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));

    const first = prepareButton(h);
    expect(first).not.toBeNull();
    await act(async () => {
      (first as HTMLButtonElement).click();
    });
    await settleAsync();
    expect(nativeModel.prepareCalls).toBe(1);

    const text = enhanceCardText(h);
    expect(text).toContain(tr(UNAVAILABLE));
    expect(text).toContain('完整模型校验失败');
    expect(prepareButton(h)?.textContent).toContain(tr(RETRY));
    expect(sliderTitles(h)).not.toContain(tr('增强强度'));
    // 失败不把快照写成就绪（原生真相优先）
    expect(mangaJaNaiFullAvailable()).toBe(false);
    expect(h.applied).toEqual([]);

    const second = prepareButton(h);
    expect(second).not.toBeNull();
    await act(async () => {
      (second as HTMLButtonElement).click();
    });
    await settleAsync();
    expect(nativeModel.prepareCalls).toBe(2);
    await unmount(h);
  });
});
