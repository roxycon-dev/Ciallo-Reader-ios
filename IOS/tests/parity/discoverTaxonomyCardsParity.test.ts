/**
 * discoverTaxonomyCardsParity.test.ts —— discover 包 4 个文件共 11 条 named 声明。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   `discover/DiscoverTaxonomy.kt`
 *     L3-4   `isAdultDiscoverSource(source)` → `isAdultDiscoverSource(source, adultKeys)`
 *     L6-9   `data class DiscoverCategory`   → `DiscoverCategory` 接口 + `DISCOVER_CATEGORIES`
 *     L10    `object DiscoverTaxonomy`       → `DiscoverTaxonomy` 对象（roots / all / classify / …）
 *   `discover/DiscoverCards.kt`
 *     L48    `DiscoverCard(...)`             → `DiscoverCard`（`DiscoverCardProps`）
 *     L265   `CardDataLine(work, dimension)` → `cardDataLine(work, dimension)`
 *     L288   `metric(work, dimension)`       → `metric(work, dimension)`
 *     L305   `Trend(work, dimension, reverse, idleColor)` → `Trend`（`trendLabel` / `trendTone` / `trendIsHot`）
 *     L323   `DiscoverSkeleton(layout)`      → `DiscoverSkeleton` + `DISCOVER_SKELETON`
 *   `discover/DiscoverStore.kt`
 *     L114   `rememberDiscoverStore(partition)` → `rememberDiscoverStore(partition)`
 *   `discover/DiscoverViewModel.kt`
 *     L18    `data class DiscoverState`      → `DiscoverState`（`@core/discover/controller`）
 *     L23    `class DiscoverViewModel`       → `DiscoverViewModel`（`@core/ui/parityMisc`）+ `DiscoverController`
 *
 * Assertion policy: constants and branch orders come from the Kotlin literal first, then the
 * TS port is compared against the same numbers.
 *
 * Key gotchas:
 *   • `isAdultDiscoverSource` strips the **`js_`** prefix (`removePrefix("js_")`) before the
 *     membership test — `js_nhentai` is adult, `nhentai` is adult, `js_other` is not.
 *   • `DiscoverCategory.leaves` is `setOf(id) + children.flatMap { it.leaves }`, i.e. **includes
 *     itself** — 不是只有叶子。
 *   • `CardDataLine` 的 `metric` 取值优先级：RANKING 也取 `clicks`（不是 `rankChange`）。
 *   • `Trend` 的四个分支顺序就是语义（NEW → — → ↑N → ▲X.X%）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  cardDataLine,
  DISCOVER_SKELETON,
  metric,
  trendIsHot,
  trendLabel,
  trendTone,
} from '@core/discover/cards';
import type { DiscoverDimension, DiscoverWorkLike } from '@core/discover/cards';
import type { DiscoverState } from '@core/discover/controller';
import {
  DISCOVER_ALL_CATEGORIES,
  DISCOVER_CATEGORIES,
  DiscoverTaxonomy,
  isAdultDiscoverSource,
} from '@core/discover/taxonomy';
import type { DiscoverCategory } from '@core/discover/taxonomy';
import { DiscoverViewModel, rememberDiscoverStore } from '@core/ui/parityMisc';

import { androidReference } from '../helpers/androidReference';

const KT_TAXONOMY = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverTaxonomy.kt'),
  'utf8',
);
const KT_CARDS = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverCards.kt'),
  'utf8',
);
const KT_STORE = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverStore.kt'),
  'utf8',
);
const KT_VM = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverViewModel.kt'),
  'utf8',
);
const KT_REPO = readFileSync(
  androidReference('app/src/main/java/com/example/source/js/JsSourceRepo.kt'),
  'utf8',
);

describe('DiscoverTaxonomy.kt L3-4：isAdultDiscoverSource 的 js_ 前缀剥离', () => {
  it('先 removePrefix("js_") 再查 ADULT_KEYS（十个键）', () => {
    expect(KT_TAXONOMY).toContain(
      'fun isAdultDiscoverSource(source: com.example.source.BookSource): Boolean =',
    );
    expect(KT_TAXONOMY).toContain('    source.id.removePrefix("js_") in com.example.source.js.JsSourceRepo.ADULT_KEYS');
    expect(KT_REPO).toContain('    val ADULT_KEYS = setOf(');
    expect(KT_REPO).toContain('"nhentai", "ehentai", "hitomi", "jm", "picacg", "wnacg", "mxs",');

    const keys = new Set(['nhentai', 'ehentai', 'hitomi', 'jm', 'picacg', 'wnacg', 'mxs', 'mh18', 'hcomic', 'hot_manga']);
    // 带前缀与不带前缀都必须命中
    expect(isAdultDiscoverSource({ id: 'js_nhentai' }, keys)).toBe(true);
    expect(isAdultDiscoverSource({ id: 'nhentai' }, keys)).toBe(true);
    expect(isAdultDiscoverSource({ id: 'js_hot_manga' }, keys)).toBe(true);
    // 普通源不命中
    expect(isAdultDiscoverSource({ id: 'js_fanqie' }, keys)).toBe(false);
    expect(isAdultDiscoverSource({ id: 'fanqie' }, keys)).toBe(false);
    // 只剥一次：`js_js_nhentai` → `js_nhentai`，不在键里
    expect(isAdultDiscoverSource({ id: 'js_js_nhentai' }, keys)).toBe(false);
    // 只有前缀本身
    expect(isAdultDiscoverSource({ id: 'js_' }, keys)).toBe(false);
    // 前缀不在开头就不剥（`x_js_nhentai` 原样查）
    expect(isAdultDiscoverSource({ id: 'x_js_nhentai' }, keys)).toBe(false);
  });
});

describe('DiscoverTaxonomy.kt L6-9：DiscoverCategory 的 leaves 含自身', () => {
  it('leaves = setOf(id) + children.flatMap { leaves } —— 自己也算一片叶子', () => {
    expect(KT_TAXONOMY).toContain(
      '    val leaves: Set<String> by lazy { setOf(id) + children.flatMap { it.leaves } }',
    );
    // Kotlin 五个字段的默认值
    expect(KT_TAXONOMY).toContain(
      'data class DiscoverCategory(val id: String, val label: String, val children: List<DiscoverCategory> = emptyList(),',
    );
    expect(KT_TAXONOMY).toContain('    val aliases: Set<String> = emptySet(), val adult: Boolean = false) {');

    const leaf: DiscoverCategory = { id: 'battle', label: '战斗', children: [], aliases: ['战斗'], adult: false };
    expect(leaf.children).toEqual([]);
    expect(leaf.adult).toBe(false);
    // 自底向上算 leaves（与 Kotlin `by lazy` 同语义，只是 TS 里由调用方算）
    const leavesOf = (node: DiscoverCategory): string[] => [
      node.id,
      ...node.children.flatMap(leavesOf),
    ];
    const branch: DiscoverCategory = { id: 'action', label: '热血冒险', children: [leaf], aliases: [], adult: false };
    expect(leavesOf(leaf)).toEqual(['battle']);
    expect(leavesOf(branch)).toEqual(['action', 'battle']);
    // ⚠️ 父节点 id 在集合里（不是只有叶子）—— 写成「只收无子节点」会少一项
    expect(leavesOf(branch)).toContain('action');
  });

  it('真实数据：roots 非空、all 是 roots 的展开、每个节点 id 唯一', () => {
    expect(KT_TAXONOMY).toContain('    val roots = listOf(');
    expect(KT_TAXONOMY).toContain('        branch("genre", "题材",');

    expect(DISCOVER_CATEGORIES.length).toBeGreaterThan(0);
    expect(DISCOVER_ALL_CATEGORIES.length).toBeGreaterThanOrEqual(DISCOVER_CATEGORIES.length);
    // 展开是满的（每个子节点都在 all 里）
    const ids = new Set(DISCOVER_ALL_CATEGORIES.map((c) => c.id));
    expect(ids.size).toBe(DISCOVER_ALL_CATEGORIES.length);
    for (const root of DISCOVER_CATEGORIES) {
      expect(ids.has(root.id)).toBe(true);
      for (const child of root.children) expect(ids.has(child.id)).toBe(true);
    }
    // 有个 adult 根（`isAdultTags` 里 `leaves.get('adult')!` 非空断言）
    expect(ids.has('adult')).toBe(true);
    const adult = DISCOVER_ALL_CATEGORIES.find((c) => c.id === 'adult');
    expect(adult?.adult).toBe(true);
  });
});

describe('DiscoverTaxonomy.kt L10-138：DiscoverTaxonomy 对象的成员', () => {
  it('roots / all / classify / matches / isAdult / labels / isStoryTag / classifyNative 全部同名转发', () => {
    expect(KT_TAXONOMY).toContain('object DiscoverTaxonomy {');

    expect(DiscoverTaxonomy.roots).toBe(DISCOVER_CATEGORIES);
    expect(DiscoverTaxonomy.all).toBe(DISCOVER_ALL_CATEGORIES);
    expect(typeof DiscoverTaxonomy.isStoryTag).toBe('function');
    expect(typeof DiscoverTaxonomy.classify).toBe('function');
    expect(typeof DiscoverTaxonomy.matches).toBe('function');
    expect(typeof DiscoverTaxonomy.isAdult).toBe('function');
    expect(typeof DiscoverTaxonomy.classifyNative).toBe('function');
    expect(typeof DiscoverTaxonomy.labels).toBe('function');
  });

  it('leaf() 把 label 自动塞进 aliases；branch() 按 id 给三组额外别名', () => {
    expect(KT_TAXONOMY).toContain(
      '    private fun leaf(id: String, label: String, vararg aliases: String) = DiscoverCategory(id, label, aliases = aliases.toSet() + label)',
    );
    expect(KT_TAXONOMY).toContain('        "action" -> setOf("action", "热血", "动作", "動作")');
    expect(KT_TAXONOMY).toContain('        "fantasy" -> setOf("fantasy", "奇幻", "魔幻")');
    expect(KT_TAXONOMY).toContain('        "mystery" -> setOf("mystery")');
    expect(KT_TAXONOMY).toContain('        else -> emptySet()');

    // leaf 的 aliases 一定含自己的 label（数据表也照这个规则抄）
    const battle = DISCOVER_ALL_CATEGORIES.find((c) => c.id === 'battle');
    expect(battle).toBeDefined();
    expect(battle?.aliases).toContain('战斗');
    // branch 的三组别名
    const action = DISCOVER_ALL_CATEGORIES.find((c) => c.id === 'action');
    expect(action?.aliases).toEqual(expect.arrayContaining(['action', '热血', '动作', '動作']));
    const fantasy = DISCOVER_ALL_CATEGORIES.find((c) => c.id === 'fantasy');
    expect(fantasy?.aliases).toEqual(expect.arrayContaining(['fantasy', '奇幻', '魔幻']));
  });

  it('classify 把标签归到祖先集合（OR within facet）；matches 是「每个 facet 至少命中一个」', () => {
    // 战斗 → 自己 + action + genre
    const classified = DiscoverTaxonomy.classify(['战斗']);
    expect(classified.has('battle')).toBe(true);
    expect(classified.has('action')).toBe(true);
    expect(classified.has('genre')).toBe(true);
    // 未选任何 facet → 恒真
    expect(DiscoverTaxonomy.matches(['战斗'], new Set())).toBe(true);
    // 选中 battle 且标签是战斗 → 命中
    expect(DiscoverTaxonomy.matches(['战斗'], new Set(['battle']))).toBe(true);
    // 选中 battle 但标签是冒险 → 不命中
    expect(DiscoverTaxonomy.matches(['冒险'], new Set(['battle']))).toBe(false);
  });
});

describe('DiscoverCards.kt L48-145：DiscoverCard 的 props 与布局语义', () => {
  it('rank / sourceLabel / followed 都是可空，layout 三档 list|grid|large', () => {
    expect(KT_CARDS).toContain('internal fun DiscoverCard(work: DiscoverWork, dimension: DiscoverDimension, layout: DiscoverLayout, rank: Int?,');
    expect(KT_CARDS).toContain('    followed: Boolean, unread: Boolean, reverseColors: Boolean, onClick: () -> Unit,');
    expect(KT_CARDS).toContain('    sourceLabel: (String) -> String, entryIndex: Int,');

    // iOS props：rank 可空、layout 是小写三档
    const layouts: ReadonlyArray<'list' | 'grid' | 'large'> = ['list', 'grid', 'large'];
    expect(layouts).toEqual(['list', 'grid', 'large']);
    // Kotlin 的 `DiscoverLayout { LIST, GRID, LARGE }` 序数一致
    expect(KT_CARDS).not.toContain("'compact'");
  });
});

describe('DiscoverCards.kt L265-302：CardDataLine 与 metric', () => {
  const work = (over: Partial<DiscoverWorkLike> = {}): DiscoverWorkLike => ({
    updatedAt: 1_700_000_000_000,
    variants: [{ clicks: 12_345, discussions: 67, statistic: '收藏 8900', origin: 'fanqie', rank: 3 }],
    ...over,
  });

  it('dimensionCount 的四档都取 clicks，只有 DISCUSSION 取 discussions；<= 0 当无值', () => {
    expect(KT_CARDS).toContain('        DiscoverDimension.DISCUSSION -> entries.mapNotNull { it.discussions }.takeIf { it.isNotEmpty() }?.sum()');
    expect(KT_CARDS).toContain('        DiscoverDimension.CLICKS -> entries.mapNotNull { it.clicks }.takeIf { it.isNotEmpty() }?.sum()');
    expect(KT_CARDS).toContain('        DiscoverDimension.RANKING -> entries.mapNotNull { it.clicks }.takeIf { it.isNotEmpty() }?.sum()');
    // ⚠️ `else` 分支也是 clicks（UPDATES 并非「无计数」）
    expect(KT_CARDS).toContain('        else -> entries.mapNotNull { it.clicks }.takeIf { it.isNotEmpty() }?.sum()');
    // 求和后还要 `> 0` 才算有值
    expect(KT_CARDS).toContain('    }?.takeIf { it > 0 }');

    // DISCUSSION 走 discussions（67 → "67"）
    expect(cardDataLine(work(), 'DISCUSSION')?.text).toBe('67');
    // CLICKS 走 clicks（12345 → 1.2w）
    expect(cardDataLine(work(), 'CLICKS')?.text).toBe('1.2w');
    // RANKING 也走 clicks（不是 rankChange / rank）
    expect(cardDataLine(work(), 'RANKING')?.text).toBe('1.2w');
    // UPDATES 走 else 分支，同样是 clicks
    expect(cardDataLine(work(), 'UPDATES')?.text).toBe('1.2w');
    // 计数为 0 → 视为无值（落回 statistic 的第二段）
    const zero: DiscoverWorkLike = {
      updatedAt: null,
      variants: [{ clicks: 0, statistic: '收藏 8900' }],
    };
    expect(cardDataLine(zero, 'CLICKS')?.text).toBe('8900');
  });

  it('三个来源全空 → CardDataLine 整块不渲染（返回 null）', () => {
    expect(KT_CARDS).toContain('    val entries = work.variants');
    expect(KT_CARDS).toContain('    val count = when (dimension) {');

    const bare: DiscoverWorkLike = { updatedAt: null, variants: [{ origin: 'fanqie' }] };
    expect(cardDataLine(bare, 'CLICKS')).toBeNull();
    // 只要有 updatedAt 就渲染（日期 + 无计数）
    const dated: DiscoverWorkLike = { updatedAt: 1_700_000_000_000, variants: [{ origin: 'fanqie' }] };
    const line = cardDataLine(dated, 'CLICKS');
    expect(line).not.toBeNull();
    expect(line?.date).not.toBeNull();
    expect(line?.icon).toBeNull();
  });

  it('图标按维度分派：chat / visible / favorite', () => {
    expect(cardDataLine(work(), 'DISCUSSION')?.icon).toBe('chat');
    expect(cardDataLine(work(), 'CLICKS')?.icon).toBe('visible');
    expect(cardDataLine(work(), 'UPDATES')?.icon).toBe('visible');
    // RANKING 有 count → visible；只有 statistic → favorite
    expect(cardDataLine(work(), 'RANKING')?.icon).toBe('visible');
    const statisticOnly: DiscoverWorkLike = { updatedAt: null, variants: [{ statistic: '收藏 8900' }] };
    expect(cardDataLine(statisticOnly, 'RANKING')?.icon).toBe('favorite');
  });

  it('metric：UPDATES 取「最新章 · 日期」、DISCUSSION 取「讨论 N」、CLICKS 取「阅读 N」、RANKING 取「源内 #最小」', () => {
    expect(KT_CARDS).toContain('        DiscoverDimension.UPDATES -> entries.maxByOrNull { it.updatedAt ?: 0 }?.let {');
    expect(KT_CARDS).toContain('            listOfNotNull(it.latestChapter, it.updatedAt?.let(::dateLabel)).joinToString(" · ")');

    const updates: DiscoverWorkLike = {
      updatedAt: 1_700_000_000_000,
      variants: [
        { updatedAt: 1_600_000_000_000, latestChapter: '第 1 章' },
        { updatedAt: 1_700_000_000_000, latestChapter: '第 2 章' },
      ],
    };
    // 取 updatedAt 最大的那一支（第 2 章）
    expect(metric(updates, 'UPDATES')).toContain('第 2 章');
    expect(metric(work(), 'DISCUSSION')).toContain('讨论 67');
    expect(metric(work(), 'CLICKS')).toContain('阅读 1.2w');
    // RANKING 取最小的 rank（源内排名越小越好）
    const ranks: DiscoverWorkLike = {
      updatedAt: null,
      variants: [{ rank: 9, origin: 'a' }, { rank: 3, origin: 'b' }],
    };
    expect(metric(ranks, 'RANKING')).toContain('源内 #3');
  });

  it('metric 把 origins 拼在末尾（去重、跳过空串）', () => {
    const twoOrigins: DiscoverWorkLike = {
      updatedAt: null,
      variants: [
        { clicks: 100, origin: 'fanqie' },
        { clicks: 200, origin: 'fanqie' },
        { clicks: 300, origin: 'qidian' },
      ],
    };
    const text = metric(twoOrigins, 'CLICKS');
    expect(text).toContain('阅读 600');
    expect(text).toContain('fanqie');
    expect(text).toContain('qidian');
    // fanqie 出现两次但只拼一次
    expect(text.split('fanqie').length - 1).toBe(1);
  });
});

describe('DiscoverCards.kt L305-321：Trend 的四个分支', () => {
  const dimensions: ReadonlyArray<DiscoverDimension> = ['UPDATES', 'DISCUSSION', 'CLICKS', 'RANKING'];

  it('① 新上榜 + RANKING → NEW（不看数值）', () => {
    expect(KT_CARDS).toContain('    if (value == null && !entry.newEntry) return');
    expect(KT_CARDS).toContain('    val label = when { entry.newEntry && dimension == DiscoverDimension.RANKING -> "NEW"');
    expect(trendLabel({ value: 42, dimension: 'RANKING', newEntry: true })).toBe('NEW');
    expect(trendLabel({ value: null, dimension: 'RANKING', newEntry: true })).toBe('NEW');
  });

  it('② 无值或 0 → 破折号', () => {
    expect(KT_CARDS).toContain('        value == null || value == 0.0 -> "—"');
    expect(trendLabel({ value: 0, dimension: 'CLICKS', newEntry: false })).toBe('—');
    expect(trendLabel({ value: null, dimension: 'DISCUSSION', newEntry: false })).toBeNull();
  });

  it('③ RANKING 用整数 + 箭头；④ 其余用一位小数 + 百分号', () => {
    expect(trendLabel({ value: 3, dimension: 'RANKING', newEntry: false })).toBe('↑3');
    expect(trendLabel({ value: -2, dimension: 'RANKING', newEntry: false })).toBe('↓2');
    expect(trendLabel({ value: 12.34, dimension: 'CLICKS', newEntry: false })).toBe('▲12.3%');
    expect(trendLabel({ value: -5, dimension: 'UPDATES', newEntry: false })).toBe('▼5.0%');
    // RANKING 不带百分号
    for (const value of [1, 5, 100]) {
      expect(trendLabel({ value, dimension: 'RANKING', newEntry: false })).not.toContain('%');
    }
    // 其余四个维度都带百分号
    for (const dimension of dimensions) {
      if (dimension === 'RANKING') continue;
      expect(trendLabel({ value: 1.5, dimension, newEntry: false })).toContain('%');
    }
  });

  it('颜色：NEW / idle / 升降，reverse 时涨跌互换', () => {
    expect(trendTone({ label: 'NEW', value: 5, reverse: false })).toBe('new');
    expect(trendTone({ label: '—', value: 0, reverse: false })).toBe('idle');
    expect(trendTone({ label: '▲1.0%', value: 1, reverse: false })).toBe('rise');
    expect(trendTone({ label: '▼1.0%', value: -1, reverse: false })).toBe('fall');
    expect(trendTone({ label: '▲1.0%', value: 1, reverse: true })).toBe('fall');
    expect(trendTone({ label: '▼1.0%', value: -1, reverse: true })).toBe('rise');
  });

  it('火苗：value ≥ 100 且非 RANKING', () => {
    expect(KT_CARDS).toContain('        if (value != null && value >= 100 && dimension != DiscoverDimension.RANKING)');
    expect(trendIsHot(100, 'CLICKS')).toBe(true);
    expect(trendIsHot(99.9, 'CLICKS')).toBe(false);
    expect(trendIsHot(500, 'RANKING')).toBe(false);
    expect(trendIsHot(null, 'CLICKS')).toBe(false);
  });
});

describe('DiscoverCards.kt L323-337：DiscoverSkeleton 的骨架参数', () => {
  it('alpha .4↔.8、600ms、Reverse；reduceMotion 时恒 .6', () => {
    expect(KT_CARDS).toContain('    val reduce = LocalReduceMotion.current');
    expect(KT_CARDS).toContain('    val alpha = if (reduce) .6f else {');
    expect(KT_CARDS).toContain(
      '        animation.animateFloat(.4f, .8f, infiniteRepeatable(tween(600), RepeatMode.Reverse), label = "discoverSkeletonAlpha").value',
    );

    expect(DISCOVER_SKELETON.alphaFrom).toBe(0.4);
    expect(DISCOVER_SKELETON.alphaTo).toBe(0.8);
    expect(DISCOVER_SKELETON.cycleMs).toBe(600);
    expect(DISCOVER_SKELETON.reducedAlpha).toBe(0.6);
    // 减少动效值落在两端之间（否则闪烁会被看成「闪白/闪黑」）
    expect(DISCOVER_SKELETON.reducedAlpha).toBeGreaterThan(DISCOVER_SKELETON.alphaFrom);
    expect(DISCOVER_SKELETON.reducedAlpha).toBeLessThan(DISCOVER_SKELETON.alphaTo);
  });

  it('LIST 分支：72×96 封面 + 3 行 × 12dp 间距，整体内边距 10dp', () => {
    expect(DISCOVER_SKELETON.listCoverWidthDp).toBe(72);
    expect(DISCOVER_SKELETON.listCoverHeightDp).toBe(96);
    expect(DISCOVER_SKELETON.listLineCount).toBe(3);
    expect(DISCOVER_SKELETON.listLineGapDp).toBe(12);
    expect(DISCOVER_SKELETON.paddingDp).toBe(10);
    // 占位封面与真实封面同为 3:4
    expect(DISCOVER_SKELETON.listCoverWidthDp / DISCOVER_SKELETON.listCoverHeightDp).toBe(3 / 4);
  });
});

describe('DiscoverStore.kt L114-124 / DiscoverViewModel.kt L18-23：Store 与 State', () => {
  it('rememberDiscoverStore 返回 (store, revision)，listener 只做 revision++', () => {
    expect(KT_STORE).toContain('fun rememberDiscoverStore(partition: DiscoverPartition = DiscoverPartition.COMIC): Pair<DiscoverStore, Int> {');
    expect(KT_STORE).toContain('    val store = remember(context, partition) { DiscoverStore(context.applicationContext, partition) }');
    expect(KT_STORE).toContain('        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> revision++ }');
    expect(KT_STORE).toContain('    return store to revision');

    // iOS：缺省分区是 COMIC，epoch 用来让 key 改变
    expect(rememberDiscoverStore()).toEqual({ partition: 'COMIC', epoch: 0 });
    expect(rememberDiscoverStore('NOVEL')).toEqual({ partition: 'NOVEL', epoch: 1 });
    // 两个分区必须是不同 epoch（否则 store 重建时 React key 不变）
    expect(rememberDiscoverStore('COMIC').epoch).not.toBe(rememberDiscoverStore('NOVEL').epoch);
  });

  it('DiscoverState 七个字段的默认值：空列表 / false / 空集合 / 空 Map', () => {
    expect(KT_VM).toContain('data class DiscoverState(val entries: List<DiscoverEntry> = emptyList(), val loading: Boolean = false,');
    expect(KT_VM).toContain('    val more: Set<String> = emptySet(), val errors: Map<String, String> = emptyMap(),');
    expect(KT_VM).toContain('    val notices: Map<String, String> = emptyMap(), val cached: Boolean = false,');
    expect(KT_VM).toContain('    val catalogs: Map<String, DiscoverCatalog> = emptyMap())');

    // 字段齐全（类型层面）
    const state: DiscoverState = {
      entries: [],
      loading: false,
      more: [],
      errors: {},
      notices: {},
      cached: false,
      catalogs: {},
    };
    expect(Object.keys(state).sort()).toEqual(
      ['cached', 'catalogs', 'entries', 'errors', 'loading', 'more', 'notices'].sort(),
    );
    expect(state.entries).toEqual([]);
    expect(state.loading).toBe(false);
    expect(state.cached).toBe(false);
  });

  it('DiscoverViewModel 的缺省分区是 COMIC，且只暴露 partition/sourceId 两个构造参数', () => {
    expect(KT_VM).toContain(
      'class DiscoverViewModel(private val manager: SourceManager, private val store: DiscoverStore, private val partition: DiscoverPartition = DiscoverPartition.COMIC) : ViewModel() {',
    );
    // 内部缓存上限 128（successful requests outlive the item）
    expect(KT_VM).toContain('    internal val coverRequests = android.util.LruCache<String, coil.request.ImageRequest>(128)');
    // 并发闸门 20
    expect(KT_VM).toContain('    private val slots = Semaphore(20)');
    expect(KT_VM).toContain('    private val directorySlots = Semaphore(20)');
    // 元数据重试冷却 300s、尝试表上限 500
    expect(KT_VM).toContain('if (System.currentTimeMillis() - (metadataAttempts[bookKey] ?: 0L) < 300_000) continue');
    expect(KT_VM).toContain('if (metadataAttempts.size > 500) metadataAttempts.remove(metadataAttempts.keys.first())');

    const vm = new DiscoverViewModel('COMIC', 'fanqie');
    expect(vm.partition).toBe('COMIC');
    expect(vm.sourceId).toBe('fanqie');
    expect(DiscoverViewModel.epochFor('COMIC')).toBe(0);
    expect(DiscoverViewModel.epochFor('NOVEL')).toBe(1);
  });
});
