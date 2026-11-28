/**
 * godRankingPageBehavior.test.tsx —— B 项：排行榜的聚合口径、并列序、设置键/默认值、
 * 短名单与空态。
 *
 * 逐条对着 Kotlin（全部经 `tests/helpers/androidReference()` 读取，不转述）：
 *
 *   | # | 问题 | Kotlin 锚点 | 结论 |
 *   |---|---|---|---|
 *   | B1 | 聚合窗口 | 无 —— `GodRankingCard.kt` / `GodRankingShared.kt` / `GodRankingStyles.kt` 里没有 window / days / since | 排行榜是**逐条列表**，不是按时间窗聚合的统计；`moments` 全量进 `sortedForRanking` |
 *   | B2 | 最小样本量 | 无 —— 没有 `size >= N` 之类的门（`GodRankingCard.kt:106` 只判 `isEmpty`） | 1 条即出榜（见下面「1 条也渲染」用例） |
 *   | B3 | 并列序 | `GodMomentModels.kt:335-336` `compareByDescending{rating}.thenByDescending{createdAt}` | 评分降序 → 同分**新加的在前**（`createdAt` 降序） |
 *   | B4 | 名次 | `GodRankingCard.kt:83` / `:199` `mapIndexed { i, e -> GodMomentItem(e, i + 1) }` | 名次从 1 起，顺序即排名（并列不共用名次） |
 *   | B5 | 设置键/默认 | `GodMomentSettingsStore.kt:40-44`（三个键）、`:56-69`（兜底）、`:16`（`preferencesDataStore(name = "god_moment_prefs")`） | `ranking_style`→podium / `last_page_hint`→true / `gyro_parallax`→true |
 *   | B6 | 短名单 | `GodRankingCard.kt:85` `ranked.take(10)` | 统计页卡只画前 10 条 |
 *   | B7 | 空态 | `GodRankingCard.kt:106` `preview.isEmpty()` → `GodEmptyState`（文案 `GodRankingShared.kt:242`）；全屏 `:235` `ranked.isEmpty()` | 两处判据不同源，端口分别对齐 |
 *
 * 端口侧被本文件钉住的真实组件：`GodRankingPage`（全屏）、`GodRankingCard`（统计页卡，
 * 短名单）、`GodRankingShared`（空态/徽标/卷首）、`@core/god/godRankingSettings`（设置）。
 */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPlatform, resetPlatformCache } from '@platform/index';
import { GodMomentRepository } from '@core/god/godMomentRepository';
import {
  attachGodMomentRepository,
  getGodMomentsSnapshot,
  hydrateGodMomentsFromDb,
  resetGodMoments,
} from '@core/god/godMoments';
import type { GodMoment, GodMomentInput } from '@core/god/godTypes';
import { DEFAULT_CROP_PARAMS, cropParamsToTag } from '@core/god/godTypes';
import { AppLanguage, setAppLanguage } from '@core/i18n';
import {
  GOD_RANKING_STYLES,
  exportGodPortableSettings,
  getGodGyroParallaxEnabled,
  getGodHintCapsuleEnabled,
  getGodRankingStyle,
  godRankingStyleOf,
  importGodPortableSettings,
  setGodGyroParallaxEnabled,
  setGodHintCapsuleEnabled,
  setGodRankingStyle,
  takeGodStyleSettingsJumpPending,
} from '@core/god/godRankingSettings';
import { clearMemoryKeyValueStore, withKeyValueStore } from '@core/god/keyValueStore';
import { GodRankingCard } from '@ui/components/god/GodRankingBody';
import { GodRankingPage } from '@ui/pages/GodRankingPage';
import { bootstrapLibrary, resetLibraryBootstrapForTest, useAppStore } from '@ui/state/appStore';

import { androidReference } from '../helpers/androidReference';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const KT_CARD = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingCard.kt'),
  'utf8',
);
const KT_SHARED = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingShared.kt'),
  'utf8',
);
const KT_STYLES = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingStyles.kt'),
  'utf8',
);
const KT_MODELS = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentModels.kt'),
  'utf8',
);
const KT_STORE = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentSettingsStore.kt'),
  'utf8',
);

const mediaQueryStub = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

const mounted: Array<{ host: HTMLDivElement; root: Root }> = [];

async function mountPage(): Promise<HTMLDivElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(<GodRankingPage />);
  });
  await settle();
  return host;
}

async function mountCard(): Promise<HTMLDivElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(
      <GodRankingCard
        moments={moments()}
        style="podium"
        gyroEnabled={false}
        reduceMotion
        onOpenAll={() => undefined}
        onItemClick={() => undefined}
        onEdit={() => undefined}
        onDelete={() => undefined}
      />,
    );
  });
  await settle();
  return host;
}

async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 10);
      });
    });
  }
}

/** 内存里的神回快照（`useGodMoments` 的 `useSyncExternalStore` 源）。 */
function moments(): GodMoment[] {
  return [...getGodMomentsSnapshot()];
}

function input(index: number, overrides: Partial<GodMomentInput> = {}): GodMomentInput {
  return {
    bookId: `book-${index}`,
    chapterId: `chapter-${index}`,
    bookTitle: `书 ${index}`,
    chapterTitle: `第 ${index} 话`,
    chapterNumber: index,
    rating: 5,
    note: '',
    ...overrides,
  };
}

/**
 * 直接经仓库写入（`upsert` 保留传入的 `createdAt`）。
 *
 * 不能用 `saveGodMomentPersisted` 铺数据：它把 `createdAt` 设成 `Date.now()`，
 * 同一个用例里连写几条会拿到**同一毫秒**，于是「同分按 createdAt 降序」这条
 * 根本无从验证（Kotlin `GodMomentModels.kt:335-336`）。这里显式给时间戳。
 */
async function seedRows(rows: readonly GodMoment[]): Promise<void> {
  const repo = new GodMomentRepository(getPlatform().db);
  attachGodMomentRepository(repo);
  for (const row of rows) await repo.upsert(row);
  await hydrateGodMomentsFromDb();
}

/** 按顺序铺数据：`createdAt = base + index * 1000`（后者更新）。 */
async function seed(inputs: readonly GodMomentInput[]): Promise<void> {
  const base = 1_700_000_000_000;
  await seedRows(
    inputs.map((entry, index) => ({
      id: 0,
      contentType: 'comic' as const,
      bookId: entry.bookId,
      chapterId: entry.chapterId,
      bookTitle: entry.bookTitle,
      chapterTitle: entry.chapterTitle ?? '',
      chapterNumber: entry.chapterNumber ?? 0,
      title: entry.title ?? '',
      titleIsCustom: entry.titleIsCustom ?? false,
      rating: entry.rating ?? 5,
      note: entry.note ?? '',
      coverPath: entry.coverPath ?? null,
      coverSource: entry.coverSource ?? 'page|0|',
      cropParams: entry.cropParams ?? cropParamsToTag(DEFAULT_CROP_PARAMS),
      createdAt: base + index * 1000,
      updatedAt: base + index * 1000,
    })),
  );
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  await bootstrapLibrary();
  resetGodMoments();
  clearMemoryKeyValueStore();
  setAppLanguage(AppLanguage.ZH);
  useAppStore.setState({
    route: 'godRanking',
    routeHistory: [],
    activeTab: 'stats',
    libraryReady: true,
    currentBookId: null,
  });
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  attachGodMomentRepository(null);
  resetGodMoments();
  resetLibraryBootstrapForTest();
  clearMemoryKeyValueStore();
  setAppLanguage(AppLanguage.ZH);
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  resetPlatformCache();
});

/* ══════════════ B1 / B2：聚合窗口与最小样本量在 Kotlin 侧不存在 ══════════════ */

describe('B1/B2：排行榜不是窗口聚合，也没有最小样本量门', () => {
  it('三个排行文件里没有任何时间窗 / 天数 / 最小条数判据', () => {
    for (const [name, source] of [
      ['GodRankingCard.kt', KT_CARD],
      ['GodRankingShared.kt', KT_SHARED],
      ['GodRankingStyles.kt', KT_STYLES],
    ] as const) {
      expect(source, `${name} 不应出现时间窗聚合`).not.toMatch(/\bwindow(Size|Days)?\b/i);
      expect(source, `${name} 不应出现天数窗口`).not.toMatch(/\blast(\d+)?days?\b/i);
      expect(source, `${name} 不应出现最小样本量`).not.toMatch(/\bmin(imum)?Samples?\b/i);
      // 排行入口只有「空/非空」两道门
      expect(source).not.toMatch(/size\s*>=\s*\d/);
    }
    // 数据源是「全量 moments」，不是某段时间的记录
    expect(KT_CARD).toContain('moments: List<GodMomentEntity>,');
    expect(KT_CARD).toContain('moments.sortedForRanking(GodSort.RATING).mapIndexed { i, e -> GodMomentItem(e, i + 1) }');
    expect(KT_MODELS).toContain('fun List<GodMomentEntity>.sortedForRanking(sort: GodSort): List<GodMomentEntity> =');
  });

  it('只有 1 条神回也出榜（没有「至少 N 条」的前置条件）', async () => {
    await seed([input(1, { rating: 3, title: '独占榜首', titleIsCustom: true })]);
    const host = await mountPage();
    expect(host.querySelector('.god-hero')).not.toBeNull();
    expect(host.querySelector('.god-hero__leader')?.textContent).toContain('独占榜首');
    expect(host.querySelector('.god-empty')).toBeNull();
  });
});

/* ══════════════ B3 / B4：并列序与名次 ══════════════ */

describe('B3/B4：评分降序 → 同分按 createdAt 降序；名次从 1 起', () => {
  it('Kotlin 原文的比较器', () => {
    expect(KT_MODELS).toContain(
      'GodSort.RATING -> sortedWith(compareByDescending<GodMomentEntity> { it.rating }',
    );
    expect(KT_MODELS).toContain('.thenByDescending { it.createdAt })');
    expect(KT_CARD).toContain('mapIndexed { i, e -> GodMomentItem(e, i + 1) }');
  });

  it('同分时后加的排前（并影响卷首「榜首」）', async () => {
    // 三条同为 5 / 5 / 4 分：前两条同分，`createdAt` 由 seed 顺序决定（后写的更大）。
    await seed([
      input(1, { rating: 5, title: '先写的', titleIsCustom: true }),
      input(2, { rating: 5, title: '后写的', titleIsCustom: true }),
      input(3, { rating: 4, title: '分数低的', titleIsCustom: true }),
    ]);
    const host = await mountPage();
    // 榜首 = 同分里 createdAt 更大的那条
    expect(host.querySelector('.god-hero__leader')?.textContent).toContain('后写的');
    // 名次仍是 1..3（并列不共用名次）：前三是领奖台（无圆章），
    expect(host.querySelectorAll('.god-pod__cell')).toHaveLength(3);
    expect(host.querySelectorAll('.god-pod-row')).toHaveLength(0);
  });

  it('超过 3 条时，第 4 名起按名次顺序出现在列表行里', async () => {
    await seed([
      input(1, { rating: 5 }),
      input(2, { rating: 4.5 }),
      input(3, { rating: 4 }),
      input(4, { rating: 3.5 }),
      input(5, { rating: 3 }),
    ]);
    const host = await mountPage();
    const rankBadges = Array.from(host.querySelectorAll('.god-pod-row__rank')).map(
      (node) => node.textContent,
    );
    // `godRankStamp2` = padStart(2, '0')
    expect(rankBadges).toEqual(['04', '05']);
    // 默认标题 `defaultTitle()` = `"$bookTitle 第${chapterNumber}话"`（GodMomentModels.kt L231-233）
    const titles = Array.from(host.querySelectorAll('.god-pod-row__title')).map(
      (node) => node.textContent,
    );
    expect(titles).toEqual(['书 4 第4话', '书 5 第5话']);
  });
});

/* ══════════════ B6 / B7：短名单与空态 ══════════════ */

describe('B6/B7：统计页卡取前 10（短名单），全屏页不截断，两处空态判据各自对齐', () => {
  it('Kotlin 原文：preview = take(10) / preview.isEmpty() / ranked.isEmpty()', () => {
    expect(KT_CARD).toContain('val preview = remember(ranked) { ranked.take(10) }');
    expect(KT_CARD).toContain('if (preview.isEmpty()) {');
    expect(KT_CARD).toContain('if (ranked.isEmpty()) {');
    // 短名单喂给 `compact = true`，全屏喂 `compact = false`
    expect(KT_CARD).toContain('items = preview,');
    expect(KT_CARD).toContain('compact = true,');
    expect(KT_CARD).toContain('compact = false,');
    // 空态文案（GodRankingShared.kt:242）
    expect(KT_SHARED).toContain('message: String = com.example.i18n.tr("还没有神回，读完一话向后滑试试"),');
  });

  it('0 条：全屏页只画 GodEmptyState（无卷首、无陈列方式行）', async () => {
    await seed([]);
    const host = await mountPage();
    expect(host.querySelector('.god-empty')).not.toBeNull();
    expect(host.querySelector('.god-empty__text')?.textContent).toBe('还没有神回，读完一话向后滑试试');
    expect(host.querySelector('.god-hero')).toBeNull();
    expect(host.querySelector('.god-style-row')).toBeNull();
    // 徽标仍在顶栏（Kotlin `GodCountPill(count = moments.size)`）
    expect(host.querySelector('.god-count-pill')?.textContent).toBe('0');
  });

  it('12 条：全屏页 12 条全出，统计页卡只出 10 条', async () => {
    await seed(
      Array.from({ length: 12 }, (_, index) => input(index + 1, { rating: 5 - (index % 5) * 0.5 })),
    );

    const full = await mountPage();
    // 前 3 领奖台 + 其余 9 行 = 12
    expect(full.querySelectorAll('.god-pod__cell')).toHaveLength(3);
    expect(full.querySelectorAll('.god-pod-row')).toHaveLength(9);
    expect(full.querySelector('.god-count-pill')?.textContent).toBe('12');

    const card = await mountCard();
    // 短名单：3 领奖台 + 7 行 = 10（不是 12）
    expect(card.querySelectorAll('.god-pod__cell')).toHaveLength(3);
    expect(card.querySelectorAll('.god-pod-row')).toHaveLength(7);
    // 徽标统计的是**全量**（Kotlin `GodCountPill(count = moments.size)` L98）
    expect(card.querySelector('.god-count-pill')?.textContent).toBe('12');
  });

  it('卷首：`${count} 个高光时刻 · 最高 ${leader.rating} 分`（GodRankingCard.kt L345）', async () => {
    await seed([input(1, { rating: 5 }), input(2, { rating: 4.5 }), input(3, { rating: 4 })]);
    const host = await mountPage();
    expect(KT_CARD).toContain('"${count} 个高光时刻  ·  最高 ${leader.rating} 分"');
    const meta = host.querySelector('.god-hero__meta')?.textContent?.replace(/\s+/g, ' ');
    expect(meta).toContain('3 个高光时刻');
    expect(meta).toContain('最高 5.0 分');
  });
});

/* ══════════════ B5：设置键与默认值 ══════════════ */

describe('B5：排行榜设置的持久化键与默认值', () => {
  it('Kotlin 原文：DataStore 名、三个键、三条兜底', () => {
    expect(KT_STORE).toContain('preferencesDataStore(name = "god_moment_prefs")');
    expect(KT_STORE).toContain('stringPreferencesKey("ranking_style")');
    expect(KT_STORE).toContain('booleanPreferencesKey("last_page_hint")');
    expect(KT_STORE).toContain('booleanPreferencesKey("gyro_parallax")');
    // 风格：未知值 → PODIUM；两个开关：缺省 true
    expect(KT_STORE).toContain('.map { GodRankingStyle.of(it[Keys.RANKING_STYLE]) }');
    expect(KT_STORE).toContain('.guarded(GodRankingStyle.PODIUM, "rankingStyle")');
    expect(KT_STORE).toContain('.map { it[Keys.HINT_CAPSULE] ?: true }');
    expect(KT_STORE).toContain('.map { it[Keys.GYRO_PARALLAX] ?: true }');
    expect(KT_STORE).toContain('.guarded(true, "hintCapsule")');
    expect(KT_STORE).toContain('.guarded(true, "gyro")');
  });

  it('空存储 ⇒ podium / true / true（与 Kotlin 的 `?:` 兜底逐值一致）', () => {
    expect(getGodRankingStyle()).toBe('podium');
    expect(getGodHintCapsuleEnabled()).toBe(true);
    expect(getGodGyroParallaxEnabled()).toBe(true);
  });

  it('写入后落盘到 `god_moment_prefs`，键名逐字一致', () => {
    const store = new Map<string, string>();
    const restore = withKeyValueStore({
      get: (key) => store.get(key) ?? null,
      set: (key, value) => {
        store.set(key, value);
      },
      remove: (key) => {
        store.delete(key);
      },
    });
    try {
      setGodRankingStyle('vinyl');
      setGodHintCapsuleEnabled(false);
      setGodGyroParallaxEnabled(false);
      const raw = store.get('god_moment_prefs');
      expect(raw).toBeDefined();
      const parsed = JSON.parse(raw as string) as Record<string, unknown>;
      // 恰好这三个键（不多不少）
      expect(Object.keys(parsed).sort()).toEqual(['gyro_parallax', 'last_page_hint', 'ranking_style']);
      expect(parsed['ranking_style']).toBe('vinyl');
      expect(parsed['last_page_hint']).toBe(false);
      expect(parsed['gyro_parallax']).toBe(false);
      // 读回同一组值
      expect(getGodRankingStyle()).toBe('vinyl');
      expect(getGodHintCapsuleEnabled()).toBe(false);
      expect(getGodGyroParallaxEnabled()).toBe(false);
      // exportPortable 的三个键顺序即 Kotlin 的 put 顺序
      expect(Object.keys(exportGodPortableSettings())).toEqual([
        'ranking_style',
        'last_page_hint',
        'gyro_parallax',
      ]);
    } finally {
      restore();
    }
  });

  it('未知风格归一到 podium（GodRankingStyle.of 的 `?: PODIUM`）', () => {
    expect(KT_MODELS).toContain('entries.firstOrNull { it.code == code } ?: PODIUM');
    expect(godRankingStyleOf('nope')).toBe('podium');
    expect(godRankingStyleOf(null)).toBe('podium');
    expect(godRankingStyleOf('vinyl')).toBe('vinyl');
    expect(GOD_RANKING_STYLES.map((entry) => entry.code)).toEqual(['podium', 'vinyl', 'polaroid']);
  });

  it('importPortable 是原子的：三个键一起落盘（同一次 edit{}）', () => {
    const store = new Map<string, string>();
    let writes = 0;
    const restore = withKeyValueStore({
      get: (key) => store.get(key) ?? null,
      set: (key, value) => {
        writes += 1;
        store.set(key, value);
      },
      remove: (key) => {
        store.delete(key);
      },
    });
    try {
      importGodPortableSettings({
        ranking_style: 'polaroid',
        last_page_hint: false,
        gyro_parallax: true,
      });
      // Kotlin L33-37 一个 `edit { … }` → 端口只能有一次写
      expect(writes).toBe(1);
      expect(getGodRankingStyle()).toBe('polaroid');
      expect(getGodHintCapsuleEnabled()).toBe(false);
      expect(getGodGyroParallaxEnabled()).toBe(true);
      // 缺键 = 整份拒绝（getString / getBoolean 严读），且不产生半截写入
      writes = 0;
      expect(() =>
        importGodPortableSettings({ ranking_style: 'vinyl', last_page_hint: true }),
      ).toThrow();
      expect(writes).toBe(0);
      expect(getGodRankingStyle()).toBe('polaroid');
    } finally {
      restore();
    }
  });

  it('存储损坏时回落默认值（guarded 语义）', () => {
    const restore = withKeyValueStore({
      get: () => '{not json',
      set: () => undefined,
      remove: () => undefined,
    });
    try {
      expect(getGodRankingStyle()).toBe('podium');
      expect(getGodHintCapsuleEnabled()).toBe(true);
      expect(getGodGyroParallaxEnabled()).toBe(true);
    } finally {
      restore();
    }
  });
});

/* ══════════════ 陈列方式行：文案走词表 + 点击写信标 ══════════════ */

describe('陈列方式行（GodRankingCard.kt L256-274）', () => {
  it('标签「陈列方式」与风格名都过 tr()（英文界面不留在中文）', async () => {
    expect(KT_CARD).toContain('Text(tr("陈列方式"), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)');
    expect(KT_CARD).toContain('Text(style.label, color = GodGold.LightEnd, fontSize = 13.sp, fontWeight = FontWeight.Bold)');
    // `style.label` 是计算属性 → `GodMomentModels.kt L40` `get() = tr(rawLabel)`
    expect(KT_MODELS).toContain('val label: String get() = com.example.i18n.tr(rawLabel)');

    await seed([input(1)]);
    const host = await mountPage();
    expect(host.querySelector('.god-style-row__label')?.textContent).toBe('陈列方式');
    expect(host.querySelector('.god-style-row__value')?.textContent).toBe('领奖台');

    setGodRankingStyle('vinyl');
    await act(async () => {
      window.dispatchEvent(new Event('language'));
    });
    setAppLanguage(AppLanguage.EN);
    // 语言变了要重挂才重新取值（端口按渲染期读当前语言，与 Compose 重组同语义）
    for (const entry of mounted.splice(0)) {
      await act(async () => entry.root.unmount());
      entry.host.remove();
    }
    const english = await mountPage();
    expect(english.querySelector('.god-style-row__label')?.textContent).toBe('Display style');
    expect(english.querySelector('.god-style-row__value')?.textContent).toBe('Vinyl shelf');
  });

  it('点击 → 置位 GodStyleSettingsJump 信标并切到设置页（MainActivity.kt:1361-1365）', async () => {
    await seed([input(1)]);
    const host = await mountPage();
    takeGodStyleSettingsJumpPending(); // 清掉可能的残留
    const row = host.querySelector('.god-style-row');
    expect(row).not.toBeNull();
    await act(async () => {
      (row as HTMLElement).click();
    });
    expect(useAppStore.getState().route).toBe('settings');
    expect(takeGodStyleSettingsJumpPending()).toBe(true);
    // 读完即清空
    expect(takeGodStyleSettingsJumpPending()).toBe(false);
  });
});
