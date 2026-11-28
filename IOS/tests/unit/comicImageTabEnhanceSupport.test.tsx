// @vitest-environment jsdom
/**
 * comicImageTabEnhanceSupport.test.tsx — 「画质增强」在**没有 MangaJaNai 引擎**的
 * 运行时里不再假装可用（E71 的用户可见面）。
 *
 * 现场：`ComicSettingsImageTab` 把 `MANGAJANAI` / `MANGAJANAI_FULL` 当普通档位渲染，
 * 选中后 `ComicImagePipeline.process` 抛「MangaJaNai 增强引擎未在当前设备配置」，
 * `comicPageLoader.load` 捕获后回落原图 —— 用户看到的是原始页面，却以为被增强了。
 *
 * 本文件只钉**面板这一侧**的契约（真实 DOM、合成图片、无用户数据）：
 *   ① 点选不可用的两档 → 不写 config（Android 存下的枚举/预设原样保留）；
 *   ② 卡片里出现明确的中/英提示，且不再显示该档的卖点描述与强度滑条；
 *   ③ 其余档位（关闭/锐化/线条/超分）照常写回、照常显示描述与强度。
 *
 * 不覆盖：真实推理（iOS 没有该会话，也不得伪造）。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { DEFAULT_COMIC_READER_CONFIG } from '@core/comic/comicReaderCore';
import type { ComicSheetsConfig } from '@core/comic/comicReaderSheets';
import { AppLanguage, setAppLanguage, tr } from '@core/i18n';
import {
  ImageTab,
  MANGA_JANAI_ENGINE_AVAILABLE,
  isEnhanceModeUnsupported,
} from '@ui/components/comic/sheets/ComicSettingsImageTab';
import {
  mangaJaNaiMobileAvailable,
  refreshMangaJaNaiMobileAvailability,
  setMangaJaNaiMobileBridgeOverride,
} from '@platform/ios-native/mangaJaNaiNative';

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
    // 合成一页「图片」；预览 loader 只回同一个 data URL，不触碰网络或磁盘。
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

/** 「增强引擎」那一段的分段按钮（按可见文案取）。 */
function segmentButton(h: Harness, label: string): HTMLButtonElement {
  const found = [...h.mounted.host.querySelectorAll('.cmcs-segment__item')].find(
    (el) => (el.textContent ?? '') === label,
  );
  if (found === undefined) throw new Error(`找不到增强档位 ${label}`);
  return found as HTMLButtonElement;
}

/** 「画质增强」卡片里的说明文字（`cmcs-desc` 只在这一段里出现两种语义）。 */
function enhanceCardText(h: Harness): string {
  const cards = [...h.mounted.host.querySelectorAll('.cmcs-card')];
  const card = cards.find((el) => (el.textContent ?? '').startsWith(tr('画质增强')));
  if (card === undefined) throw new Error('找不到「画质增强」卡片');
  return card.textContent ?? '';
}

beforeEach(() => {
  document.body.innerHTML = '';
  setAppLanguage(AppLanguage.ZH);
});

afterEach(() => {
  setAppLanguage(AppLanguage.ZH);
});

describe('运行时能力判定（只声明能力，不伪造推理）', () => {
  it('当前运行时没有 MangaJaNai 会话 → 两档判为不可用，其余五档不受影响', () => {
    expect(MANGA_JANAI_ENGINE_AVAILABLE).toBe(false);
    expect(isEnhanceModeUnsupported('MANGAJANAI')).toBe(true);
    expect(isEnhanceModeUnsupported('MANGAJANAI_FULL')).toBe(true);
    for (const mode of ['OFF', 'CAS', 'ANIME4K', 'WAIFU2X', 'SUPER_RES'] as const) {
      expect(isEnhanceModeUnsupported(mode)).toBe(false);
    }
  });
});

describe('手机档就绪后：MANGAJANAI 可选，FULL 仍不可用', () => {
  afterEach(async () => {
    // 还原共享快照，避免污染同一文件里其余用例（它们都假定"未就绪"）。
    setMangaJaNaiMobileBridgeOverride(undefined);
    await refreshMangaJaNaiMobileAvailability();
  });

  it('原生回报 available=true 时点选 MANGAJANAI 正常写回；FULL 依旧被拒绝', async () => {
    setMangaJaNaiMobileBridgeOverride({
      mangaJaNaiMobileStatus: () => Promise.resolve({ available: true }),
      enhanceMangaJaNaiMobile: () => Promise.resolve({ width: 1, height: 1 }),
      // 完整档在本用例里不参与（FULL 始终不可用），但桥的形状必须完整。
      enhanceMangaJaNaiFull: () => Promise.reject(new Error('完整档未装配')),
    });
    await act(async () => {
      await refreshMangaJaNaiMobileAvailability();
    });
    expect(mangaJaNaiMobileAvailable()).toBe(true);

    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    await act(async () => {
      segmentButton(h, 'JaNai 极速').click();
    });
    expect(h.applied).toHaveLength(1);
    expect(h.applied[0]?.enhanceMode).toBe('MANGAJANAI');
    expect(enhanceCardText(h)).not.toContain(tr('增强不可用 · 已保留原图'));

    await act(async () => {
      segmentButton(h, 'MangaJaNai').click();
    });
    expect(h.applied).toHaveLength(1);
    expect(enhanceCardText(h)).toContain(tr('增强不可用 · 已保留原图'));
    await unmount(h);
  });
});

describe('画质增强 · 默认（关闭）', () => {
  it('没有任何不可用提示，也没有强度滑条（与 Kotlin `mode == OFF` 分支一致）', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    expect(enhanceCardText(h)).not.toContain(tr('增强不可用 · 已保留原图'));
    expect([...h.mounted.host.querySelectorAll('.cmcs-sliderrow__title')].map((el) => el.textContent))
      .not.toContain(tr('增强强度'));
    await unmount(h);
  });
});

describe('画质增强 · 点选不可用的 MangaJaNai 档', () => {
  it('不写 config，并给出明确提示（不是「处理中」，也不是卖点文案）', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    await act(async () => {
      segmentButton(h, 'JaNai 极速').click();
    });
    // 保存的 Android 枚举一刻都没被改写
    expect(h.applied).toEqual([]);
    const text = enhanceCardText(h);
    expect(text).toContain(tr('增强不可用 · 已保留原图'));
    // 该档的卖点描述与强度滑条都不出现，避免暗示页面真被增强
    expect(text).not.toContain(tr('轻量修复 · 预生成'));
    expect(
      [...h.mounted.host.querySelectorAll('.cmcs-sliderrow__title')].map((el) => el.textContent),
    ).not.toContain(tr('增强强度'));
    await unmount(h);
  });

  it('完整版同理（MangaJaNai 一档同样被拒绝）', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    await act(async () => {
      segmentButton(h, 'MangaJaNai').click();
    });
    expect(h.applied).toEqual([]);
    const text = enhanceCardText(h);
    expect(text).toContain(tr('增强不可用 · 已保留原图'));
    expect(text).not.toContain(tr('完整版 · 首次下载 76 MB'));
    await unmount(h);
  });

  it('拒绝后改选可用档位：提示消失、config 正常写回、强度滑条回来', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    await act(async () => {
      segmentButton(h, 'MangaJaNai').click();
    });
    expect(enhanceCardText(h)).toContain(tr('增强不可用 · 已保留原图'));

    await act(async () => {
      segmentButton(h, '线条').click();
    });
    expect(h.applied).toHaveLength(1);
    expect(h.applied[0]?.enhanceMode).toBe('ANIME4K');
    // 其余字段逐项不动（含保存的增强强度）
    expect(h.applied[0]).toMatchObject({ enhanceStrength: sheetsConfig().enhanceStrength });

    const text = enhanceCardText(h);
    expect(text).not.toContain(tr('增强不可用 · 已保留原图'));
    expect(text).toContain(tr('轻量修复'));
    expect(
      [...h.mounted.host.querySelectorAll('.cmcs-sliderrow__title')].map((el) => el.textContent),
    ).toContain(tr('增强强度'));
    await unmount(h);
  });
});

describe('画质增强 · 已保存的 Android 枚举（预设/旧设置）', () => {
  it('配置里已存 MANGAJANAI 时，打开面板即明示不可用，且不擅自改写保存值', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI', enhanceStrength: 80 }));
    const text = enhanceCardText(h);
    expect(text).toContain(tr('增强不可用 · 已保留原图'));
    expect(text).not.toContain(tr('轻量修复 · 预生成'));
    // 打开面板本身不产生任何写回（保存的枚举/预设保持不变）
    expect(h.applied).toEqual([]);
    await unmount(h);
  });

  it('已存 MANGAJANAI_FULL 同样明示；其余档位的渲染不变', async () => {
    const full = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(enhanceCardText(full)).toContain(tr('增强不可用 · 已保留原图'));
    await unmount(full);

    const superRes = await mountTab(sheetsConfig({ enhanceMode: 'SUPER_RES' }));
    const text = enhanceCardText(superRes);
    expect(text).not.toContain(tr('增强不可用 · 已保留原图'));
    expect(text).toContain(tr('轻量放大'));
    expect(
      [...superRes.mounted.host.querySelectorAll('.cmcs-sliderrow__title')].map(
        (el) => el.textContent,
      ),
    ).toContain(tr('增强强度'));
    await unmount(superRes);
  });
});

describe('其余图像设置照常可用（不可用提示只影响增强那一段）', () => {
  it('裁边 / 拆分 / 旋转 / 滤镜控件仍在，且写回生效', async () => {
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI' }));
    const titles = [...h.mounted.host.querySelectorAll('.cmcs-card__title')].map(
      (el) => el.textContent,
    );
    expect(titles).toEqual(['裁边', '大图拆分', '旋转', '画质增强', '滤镜']);
    expect(
      [...h.mounted.host.querySelectorAll('.cmcs-sliderrow__title')].map((el) => el.textContent),
    ).toEqual(expect.arrayContaining([tr('拆分位置'), tr('亮度')]));

    // 自动裁边：白边
    const white = [...h.mounted.host.querySelectorAll('.cmcs-segment__item')].find(
      (el) => (el.textContent ?? '') === tr('白边'),
    ) as HTMLButtonElement;
    await act(async () => {
      white.click();
    });
    expect(h.applied.at(-1)?.cropMode).toBe('WHITE');
    // 写回的是整份 config —— 增强字段原样带过去，不会被「顺手」改成 OFF
    expect(h.applied.at(-1)?.enhanceMode).toBe('MANGAJANAI');
    await unmount(h);
  });
});

describe('本地化：提示跟着当前语言走（英文词条来自 Kotlin 词表，不新增 key）', () => {
  it('英文模式下提示为英文；切回中文恢复中文', async () => {
    setAppLanguage(AppLanguage.EN);
    const h = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(enhanceCardText(h)).toContain('Enhancement unavailable · original kept');
    await unmount(h);

    setAppLanguage(AppLanguage.ZH);
    const zh = await mountTab(sheetsConfig({ enhanceMode: 'MANGAJANAI_FULL' }));
    expect(enhanceCardText(zh)).toContain('增强不可用 · 已保留原图');
    await unmount(zh);
  });

  it('英文模式下点选被拒绝时同样是英文提示（不留中文硬编码）', async () => {
    setAppLanguage(AppLanguage.EN);
    const h = await mountTab(sheetsConfig({ enhanceMode: 'OFF' }));
    // 档位标签是 Kotlin `ComicEnhanceMode.label` 原文（不随语言变），仍是中文/品牌名。
    await act(async () => {
      segmentButton(h, 'JaNai 极速').click();
    });
    expect(h.applied).toEqual([]);
    expect(enhanceCardText(h)).toContain('Enhancement unavailable · original kept');
    expect(enhanceCardText(h)).not.toContain('增强不可用');
    await unmount(h);
  });
});
