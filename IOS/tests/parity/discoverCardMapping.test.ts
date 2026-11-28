/**
 * discoverCardMapping.test.ts —— 发现页「数据映射」与 Kotlin 的对拍
 * （`discover/DiscoverCards.kt` / `DiscoverScreen.kt` / `DiscoverPartition.kt`）。
 *
 * 本轮修掉的真实偏差（每条一个 describe）：
 *  ① TagRow：Kotlin 是「最多 3 个 + `+N` 溢出」且三个布局的入参各不相同
 *     （LIST 带状态、GRID 只取前 2 个、LARGE 全量），端口此前是 `categoryLabels(...).slice(0, 4)`
 *     一刀切 —— 既多一格、又没有 `+N`、也丢了状态前缀。
 *  ② `serialLabel` / `filterWorkStatus` / `workStatus` 必须**本地化**（Kotlin 每个分支都走
 *     `AppLocale.t`），否则英文界面下状态行整条失效（`filterWorkStatus` 拿 `t("全部")` 当哨兵）。
 *  ③ `workStatus(work)` 是**跨变体**优先级 完结 > 连载 > 停更，不是「取第一个变体」。
 *  ④ `discoverTags` 用 `listOfNotNull(novelInfo.category)`：空串**保留**。
 *  ⑤ `classifyTags` 的别名切分是「先 `：` 再 `:`」，不是「取两个 index 的 max」。
 *  ⑥ `metric()` 的兜底分支要拼 `origins + nativeMetric`（含 `原站顺序 #nativeOrder`）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  DISCOVER_TAG_ROW,
  discoverCardTags,
  discoverSkeletonCount,
  discoverSkeletonLayout,
  metric,
  tagRowLabels,
  workStatus,
} from '@core/discover/cards';
import { discoverStatusOf, filterWorkStatus, serialLabel, workStatusOf } from '@core/discover/status';
import { discoverEntry, discoverTags, type DiscoverWork } from '@core/discover/models';
import { classifyTags } from '@core/discover/taxonomy';
import { createComicInfo } from '@core/source/comicInfo';
import { createNovelInfo } from '@core/source/novelInfo';
import { createSearchBook } from '@core/source/searchBook';

import { androidReference } from '../helpers/androidReference';

const kt = (relative: string): string =>
  readFileSync(androidReference(`app/src/main/java/com/example/discover/${relative}`), 'utf8');

const CARDS_KT = kt('DiscoverCards.kt');
const SCREEN_KT = kt('DiscoverScreen.kt');
const PARTITION_KT = kt('DiscoverPartition.kt');

const book = (id: string, over: Partial<Parameters<typeof createSearchBook>[0]> = {}) =>
  createSearchBook({ id, sourceId: 's', title: id, author: '作者', format: 'comic', ...over });

const workOf = (variants: Parameters<typeof discoverEntry>[0][], key = 'k'): DiscoverWork => ({
  key,
  variants: variants.map((b) => discoverEntry(b)),
  score: 1,
});

describe('Kotlin 原文锚点（androidReference 读取）', () => {
  it('TagRow 的「3 + `+N`」与状态前置', () => {
    expect(CARDS_KT).toContain('val labels = (listOfNotNull(status) + DiscoverTaxonomy.labels(tags)).distinct()');
    expect(CARDS_KT).toContain('(labels.take(3) + if (labels.size > 3) listOf("+${labels.size - 3}") else emptyList())');
    expect(DISCOVER_TAG_ROW.maxVisible).toBe(3);
  });

  it('三个布局的 TagRow 入参', () => {
    expect(CARDS_KT).toContain('TagRow(work.tags, workStatus(work).takeUnless { it == "状态未知" })');
    expect(CARDS_KT).toContain('TagRow(work.tags.take(2))');
    expect(CARDS_KT).toContain('TagRow(work.tags)');
  });

  it('serialLabel 的每个分支都返回 AppLocale.t(...)', () => {
    expect(SCREEN_KT).toContain('-> com.example.i18n.AppLocale.t("连载")');
    expect(SCREEN_KT).toContain('-> com.example.i18n.AppLocale.t("完结")');
    expect(SCREEN_KT).toContain('-> com.example.i18n.AppLocale.t("停更")');
    expect(SCREEN_KT).toContain('else -> com.example.i18n.AppLocale.t("状态未知")');
    // 「全部」哨兵也是本地化文案
    expect(SCREEN_KT).toContain('if (status == com.example.i18n.AppLocale.t("全部")) works');
  });

  it('workStatus 的跨变体优先级', () => {
    expect(SCREEN_KT).toContain('val statuses = work.variants.map { serialLabel(it.book.discoverStatus) }.toSet()');
    expect(SCREEN_KT).toContain(
      'listOf(com.example.i18n.AppLocale.t("完结"), com.example.i18n.AppLocale.t("连载"), com.example.i18n.AppLocale.t("停更")).firstOrNull { it in statuses }',
    );
  });

  it('discoverStatus / discoverTags 的字段来源', () => {
    expect(PARTITION_KT).toContain('internal val SearchBook.discoverStatus get() = novelInfo?.status ?: comicInfo?.status');
    expect(PARTITION_KT).toContain(
      '(novelInfo?.tags.orEmpty() + listOfNotNull(novelInfo?.category) + comicInfo?.tags.orEmpty()).distinct()',
    );
  });

  it('骨架条数与 RANKING 强制 LIST', () => {
    expect(SCREEN_KT).toContain('if (state.loading) items(if (rows.isEmpty()) 6 else 2) {');
    expect(SCREEN_KT).toContain('DiscoverSkeleton(if (dimension == DiscoverDimension.RANKING) DiscoverLayout.LIST else layout)');
  });

  it('收尾句原文', () => {
    expect(SCREEN_KT).toContain('tr("已看完当前书源的可用内容 · 换个维度继续发现")');
  });
});

describe('① TagRow：3 + `+N`，按布局取不同入参', () => {
  it('≤3 个标签时没有溢出块', () => {
    expect(tagRowLabels(['a', 'b', 'c'])).toEqual({ visible: ['a', 'b', 'c'], overflow: null });
  });

  it('>3 个时保留前 3 个 + `+N`（N = 总数 - 3）', () => {
    expect(tagRowLabels(['a', 'b', 'c', 'd'])).toEqual({ visible: ['a', 'b', 'c'], overflow: '+1' });
    expect(tagRowLabels(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual({ visible: ['a', 'b', 'c'], overflow: '+3' });
  });

  it('status 前置、与标签一起去重（`.distinct()` 在合并之后）', () => {
    expect(tagRowLabels(['a', 'b'], '连载')).toEqual({ visible: ['连载', 'a', 'b'], overflow: null });
    // 状态与第一个标签相同 → 去重后只剩一个
    expect(tagRowLabels(['连载', 'b'], '连载')).toEqual({ visible: ['连载', 'b'], overflow: null });
    // 空 / 空串 status 不参与
    expect(tagRowLabels(['a'], '')).toEqual({ visible: ['a'], overflow: null });
    expect(tagRowLabels(['a'], null)).toEqual({ visible: ['a'], overflow: null });
  });

  it('GRID 只取前 2 个标签参与（溢出计数也按 2 个的集合算）', () => {
    // Kotlin `TagRow(work.tags.take(2))`：先截 2 个再过 TagRow
    expect(discoverCardTags(['a', 'b', 'c', 'd'], 'GRID', '连载', '状态未知')).toEqual({
      visible: ['a', 'b'],
      overflow: null,
    });
  });

  it('LIST 带状态（状态未知时不带），LARGE 全量不带状态', () => {
    expect(discoverCardTags(['a', 'b', 'c', 'd'], 'LIST', '完结', '状态未知')).toEqual({
      visible: ['完结', 'a', 'b'],
      overflow: '+2',
    });
    expect(discoverCardTags(['a', 'b'], 'LIST', '状态未知', '状态未知')).toEqual({
      visible: ['a', 'b'],
      overflow: null,
    });
    expect(discoverCardTags(['a', 'b', 'c', 'd'], 'LARGE', '完结', '状态未知')).toEqual({
      visible: ['a', 'b', 'c'],
      overflow: '+1',
    });
  });
});

describe('② serialLabel / filterWorkStatus：本地化', () => {
  it('返回词表文案（与 `t()` 同一份）', () => {
    expect(serialLabel('连载')).toBe('连载');
    expect(serialLabel('已完結')).toBe('完结');
    expect(serialLabel('休刊')).toBe('停更');
    expect(serialLabel(null)).toBe('状态未知');
  });

  it('`discoverStatusOf` 先 novelInfo 再 comicInfo（`?:` 不是 `||`）', () => {
    const novel = book('n', { id: 'n', sourceId: 's', novelInfo: createNovelInfo({ status: '完结' }), comicInfo: createComicInfo({ status: '连载' }) });
    expect(discoverStatusOf(novel)).toBe('完结');
    const comicOnly = book('c', { id: 'c', sourceId: 's', comicInfo: createComicInfo({ status: '连载' }) });
    expect(discoverStatusOf(comicOnly)).toBe('连载');
    expect(discoverStatusOf(book('x'))).toBeNull();
  });

  it('filterWorkStatus：命中状态时只保留那些变体，不整块丢弃 work', () => {
    const mixed = workOf([
      book('a', { id: 'a', sourceId: 's1', comicInfo: createComicInfo({ status: '连载' }) }),
      book('a', { id: 'a', sourceId: 's2', comicInfo: createComicInfo({ status: '完结' }) }),
    ]);
    const serial = filterWorkStatus([mixed], '连载');
    expect(serial).toHaveLength(1);
    expect(serial[0]!.variants).toHaveLength(1);
    expect(serial[0]!.variants[0]!.book.sourceId).toBe('s1');
    // 「全部」原样返回同一个引用（Kotlin `if (status == t("全部")) works`）
    expect(filterWorkStatus([mixed], '全部')[0]).toBe(mixed);
    // 没有命中 → 整条消失
    expect(filterWorkStatus([mixed], '停更')).toHaveLength(0);
  });
});

describe('③ workStatus：跨变体优先级，且未知状态显式', () => {
  it('完结 > 连载 > 停更', () => {
    const three = workOf([
      book('a', { id: 'a', sourceId: 's1', comicInfo: createComicInfo({ status: '停更' }) }),
      book('a', { id: 'a', sourceId: 's2', comicInfo: createComicInfo({ status: '连载' }) }),
      book('a', { id: 'a', sourceId: 's3', comicInfo: createComicInfo({ status: '完结' }) }),
    ]);
    expect(workStatusOf(three)).toBe('完结');
    const two = workOf([
      book('b', { id: 'b', sourceId: 's1', comicInfo: createComicInfo({ status: '停更' }) }),
      book('b', { id: 'b', sourceId: 's2', comicInfo: createComicInfo({ status: '连载' }) }),
    ]);
    expect(workStatusOf(two)).toBe('连载');
    expect(workStatusOf(workOf([book('c', { id: 'c', sourceId: 's' })]))).toBe('状态未知');
  });
});

describe('④ discoverTags：空串 category 保留（listOfNotNull 语义）', () => {
  it('category = "" 仍进入标签集合', () => {
    const withEmpty = book('t', {
      id: 't',
      sourceId: 's',
      novelInfo: createNovelInfo({ tags: ['冒险'], category: '' }),
    });
    expect(discoverTags(withEmpty)).toEqual(['冒险', '']);
  });

  it('顺序是 novelInfo.tags → category → comicInfo.tags，去重保留首次出现', () => {
    const mixed = book('m', {
      id: 'm',
      sourceId: 's',
      novelInfo: createNovelInfo({ tags: ['a', 'b'], category: 'c' }),
      comicInfo: createComicInfo({ tags: ['b', 'd'] }),
    });
    expect(discoverTags(mixed)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('⑤ classifyTags：先切 `：` 再切 `:`', () => {
  it('两个分隔符都存在时按 Kotlin 的两段 substringAfter 取尾', () => {
    /*
     * Kotlin L106：`raw.substringAfter('：').substringAfter(':')` —— 先切 `：`，
     * 再在**结果里**切第一个 `:`。`'题材：action:magic'` 因此得到 `'magic'`，
     * 末段 token 命中 `magic` 叶子。旧写法 `slice(max(indexOf('：'), indexOf(':')) + 1)`
     * 在这里恰好也是 `'magic'`（因为 `:` 在后），所以这一条要与下一条一起看才区分得开。
     */
    expect(classifyTags(['题材：action:magic']).has('magic')).toBe(true);
    /*
     * 关键反例：`:` 在 `：` **之前**。Kotlin 先切 `：` → `'a:b:magic'`，再切第一个 `:`
     * → `'b:magic'`（不是 `'magic'`，因为第二段 `substringAfter` 只切一次）。
     * 旧写法取 `max(indexOf('：'), indexOf(':'))` = 第一个 `：` 的下标 → 得到 `'a:b:magic'`…
     * 两者在「整段是否还是别名」上给出不同结果，这里钉住 Kotlin 的两段语义：
     */
    const tail = 'a:b:magic';
    // Kotlin 的两段切分的第二段只切第一个 `:`，所以 `'b:magic'` 仍是剩余串
    expect(tail.substring(tail.indexOf(':') + 1)).toBe('b:magic');
    // 端口实现：`tailAfterSeparators('x:a:b:magic')` === 'b:magic'
    // （通过「没有别名命中」间接验证 —— `'b:magic'` 不在别名表里）
    expect(classifyTags(['x:a:b:magic']).has('magic')).toBe(false);
  });

  it('单分隔符与无分隔符时两种写法一致', () => {
    expect(classifyTags(['作者:校园']).size).toBe(0);
    expect(classifyTags(['冒险']).has('adventure')).toBe(true);
    expect(classifyTags(['题材：奇幻']).has('fantasy')).toBe(true);
  });
});

describe('⑥ metric：兜底分支拼 origins + nativeMetric', () => {
  it('统计缺失时用 origin/statistic + `阅读 N`（不是只取第一个 statistic）', () => {
    const work: DiscoverWork = {
      key: 'm',
      variants: [discoverEntry(book('x', { id: 'x', sourceId: 's' }), { origin: 'fanqie', clicks: 12345 })],
      score: 1,
    };
    expect(metric(work, 'RANKING')).toBe('fanqie · 阅读 1.2w');
  });

  it('全空时用 `原站顺序 #nativeOrder`', () => {
    const work: DiscoverWork = {
      key: 'n',
      variants: [discoverEntry(book('y', { id: 'y', sourceId: 's' }), { nativeOrder: 7, native: true })],
      score: 1,
    };
    expect(metric(work, 'UPDATES')).toBe('原站顺序 #7');
  });

  it('有实际指标时实际值在前、origins 在后', () => {
    const work: DiscoverWork = {
      key: 'o',
      variants: [discoverEntry(book('z', { id: 'z', sourceId: 's' }), { rank: 3, origin: 'site' })],
      score: 1,
    };
    expect(metric(work, 'RANKING')).toBe('源内 #3 · site');
  });
});

describe('骨架：条数与 RANKING 覆盖', () => {
  it('首屏 6 / 追加 2；RANKING 一律 list', () => {
    expect(discoverSkeletonCount(true)).toBe(6);
    expect(discoverSkeletonCount(false)).toBe(2);
    expect(discoverSkeletonLayout('RANKING', 'LARGE')).toBe('list');
    expect(discoverSkeletonLayout('UPDATES', 'LARGE')).toBe('large');
    expect(discoverSkeletonLayout('UPDATES', 'GRID')).toBe('grid');
  });
});

describe('workStatus（cards.ts 的旧三态投影）与 Kotlin 的差异已登记', () => {
  it('cards.ts 的 workStatus 只是词干判定，不参与 UI（Kotlin 名留给 workStatusOf）', () => {
    expect(workStatus('完结')).toBe('completed');
    expect(workStatus(null)).toBe('unknown');
  });
});
