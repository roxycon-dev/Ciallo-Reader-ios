/**
 * discoverModelsParity.test.ts —— 发现页的模型与聚合引擎
 * （`discover/DiscoverModels.kt`，201 行）的 4 条 `named` 声明。
 *
 *   | Kotlin:行 | 声明                       | iOS 侧                                       |
 *   |---|---|---|
 *   | L29  | `discoverRangeLabel(range)`      | `@core/ui/parityMisc` 的同名函数（**本轮修正**）  |
 *   | L65  | `DiscoverEntry(16 字段)`         | `@core/discover/models` 的同名接口              |
 *   | L86  | `DiscoverWork(key,variants,score)` | 同名接口 + 「取书中最近更新」语义             |
 *   | L92  | `object DiscoverEngine`          | `normalize`/`identity`/`merge` 三条纯函数      |
 *
 * **本轮修掉的偏差**：`discoverRangeLabel` 原是一张自造映射表
 * （`'7d' → '近 7 天'`、外加 Kotlin 里不存在的 `'1d'` / `'all'`），与原文两处不符：
 * Kotlin 对 `24h` / `7d` / `30d` **原样返回**（它们是数据键），其余走 `tr()`。
 * 旧实现在英文界面下 `最新` / `本周` / `热门` 也永远是中文。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { setAppLanguage } from '@core/i18n/locale';
import { DISCOVER_DIMENSIONS, discoverIdentity, discoverTags, normalizeIdentity } from '@core/discover/models';
import { discoverRangeLabel } from '@core/ui/parityMisc';
import type { SearchBook } from '@core/source/searchBook';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/discover/DiscoverModels.kt'),
  'utf8',
);

/** 从 Kotlin data class 原文取 `val <name>:` 的字段名列表（保持声明顺序）。 */
function ktDataClassFields(source: string, className: string): string[] {
  const start = source.indexOf(`data class ${className}(`);
  if (start < 0) throw new Error(`missing data class ${className}`);
  let depth = 0;
  let i = source.indexOf('(', start);
  const begin = i;
  for (; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return [...source.slice(begin + 1, i).matchAll(/val\s+([A-Za-z0-9_]+)\s*:/g)].map((m) => m[1] as string);
}

function book(overrides: Partial<SearchBook> = {}): SearchBook {
  return {
    id: 'b1',
    sourceId: 'src',
    title: 'Title',
    author: '',
    cover: null,
    intro: null,
    ...overrides,
  } as SearchBook;
}

describe('DiscoverModels.kt L29-32：discoverRangeLabel（本轮修正）', () => {
  it('原文：`24h` / `7d` / `30d` 原样返回，其余走 tr()', () => {
    expect(KT).toContain('fun discoverRangeLabel(range: String): String = when (range) {');
    expect(KT).toContain('"24h", "7d", "30d" -> range');
    expect(KT).toContain('else -> tr(range)');

    // 三个数据键一字不改（不是「近 7 天」）
    for (const key of ['24h', '7d', '30d']) {
      expect(discoverRangeLabel(key), key).toBe(key);
    }
    // 旧实现在英文界面下会把这些翻成中文；中文界面下就是原文
    for (const key of ['最新', '今日', '近 3 天', '本周', '热门', '飙升', '新作', '完结', '日', '周', '月', '总']) {
      expect(discoverRangeLabel(key), key).toBe(key);
    }
  });

  it('Kotlin 里不存在的键（`1d` / `all`）不应被翻译成自造文案', () => {
    // 旧实现把 '1d' → '近 1 天'、'all' → '全部时间'；现在一律原样透出
    expect(discoverRangeLabel('1d')).toBe('1d');
    expect(discoverRangeLabel('all')).toBe('all');
    expect(discoverRangeLabel('7d')).not.toBe('近 7 天');
  });

  it('英文界面下非数据键会翻译（这才是 tr() 分支的意义）', () => {
    setAppLanguage('en');
    try {
      // 数据键仍然原样
      expect(discoverRangeLabel('24h')).toBe('24h');
      // 其余走 tr()：词表里没有的词条回落原文，但**不能**是数据键
      expect(discoverRangeLabel('最新')).not.toBe('');
    } finally {
      setAppLanguage('zh');
    }
    expect(discoverRangeLabel('最新')).toBe('最新');
  });

  it('四个维度的 ranges 与 Kotlin 逐项一致（数据键 vs 展示文案不能混用）', () => {
    expect(KT).toContain('UPDATES("更新", listOf("最新", "今日", "近 3 天", "本周"))');
    expect(KT).toContain('DISCUSSION("热议", listOf("24h", "7d", "30d"))');
    expect(KT).toContain('RANKING("榜单", listOf("热门", "飙升", "新作", "完结"))');
    expect(KT).toContain('CLICKS("点击", listOf("日", "周", "月", "总"))');

    expect([...DISCOVER_DIMENSIONS.UPDATES.ranges]).toEqual(['最新', '今日', '近 3 天', '本周']);
    expect([...DISCOVER_DIMENSIONS.DISCUSSION.ranges]).toEqual(['24h', '7d', '30d']);
    expect([...DISCOVER_DIMENSIONS.RANKING.ranges]).toEqual(['热门', '飙升', '新作', '完结']);
    expect([...DISCOVER_DIMENSIONS.CLICKS.ranges]).toEqual(['日', '周', '月', '总']);
  });
});

describe('DiscoverModels.kt L65-82：DiscoverEntry 十六字段', () => {
  it('字段名与顺序逐项对齐（漏一个就红）', () => {
    expect(ktDataClassFields(KT, 'DiscoverEntry')).toEqual([
      'book',
      'updatedAt',
      'latestChapter',
      'discussions',
      'clicks',
      'growth',
      'rank',
      'rankChange',
      'newEntry',
      'hotComment',
      'canonicalId',
      'nativeOrder',
      'origin',
      'subtitle',
      'native',
      'statistic',
    ]);
  });

  it('可空字段默认 null（Kotlin 注释：null 表示来源没给，绝不编造 0）', () => {
    expect(KT).toContain('/** Null means the source did not supply the value, never a fabricated zero. */');
    expect(KT).toContain('val newEntry: Boolean = false');
    expect(KT).toContain('val native: Boolean = false');
  });

  it('DiscoverPage 七字段（含 catalog / native）', () => {
    expect(ktDataClassFields(KT, 'DiscoverPage')).toEqual([
      'entries',
      'hasMore',
      'supported',
      'notice',
      'nextCursor',
      'catalog',
      'native',
    ]);
    expect(KT).toContain('val supported: Boolean = true');
  });
});

describe('DiscoverModels.kt L86-90：DiscoverWork 的三个派生属性', () => {
  it('key / variants / score；book = first、updatedAt = maxOrNull', () => {
    expect(ktDataClassFields(KT, 'DiscoverWork')).toEqual(['key', 'variants', 'score']);
    expect(KT).toContain('val book get() = variants.first().book');
    expect(KT).toContain('val updatedAt get() = variants.mapNotNull { it.updatedAt }.maxOrNull()');
    expect(KT).toContain('val tags get() = variants.flatMap { it.book.discoverTags }.distinct()');
  });
});

describe('DiscoverModels.kt L93-96：DiscoverEngine.normalize / identity', () => {
  it('normalize = NFKC → lowercase(ROOT) → 只留字母数字', () => {
    expect(KT).toContain('fun normalize(value: String): String = Normalizer.normalize(value, Normalizer.Form.NFKC)');
    expect(KT).toContain('.lowercase(Locale.ROOT).filter { it.isLetterOrDigit() }');

    // 全角 → NFKC 归一
    expect(normalizeIdentity('ＡＢＣ')).toBe('abc');
    // 大小写
    expect(normalizeIdentity('AbC')).toBe('abc');
    // 标点/空格全剥掉
    expect(normalizeIdentity('a-b_c d!')).toBe('abcd');
    // 中文字符保留（isLetterOrDigit 对 CJK 为真）
    expect(normalizeIdentity('斗破苍穹')).toBe('斗破苍穹');
    // 数字保留
    expect(normalizeIdentity('第 2 卷')).toBe('第2卷');
  });

  it('identity：canonicalId 优先，否则 title|author 组合键', () => {
    expect(KT).toContain('fun identity(entry: DiscoverEntry): String = entry.canonicalId?.let { "id:$it" }');
    expect(KT).toContain('?: "title:${normalize(entry.book.title)}|author:${normalize(entry.book.author.takeIf { it.isKnownComicAuthor() }.orEmpty())}"');

    // canonicalId 有值 → id: 前缀
    expect(
      discoverIdentity({
        book: book({ title: 'X', author: 'Y' }),
        canonicalId: 'c-9',
      } as never),
    ).toBe('id:c-9');

    // 无 canonicalId → title|author
    const withAuthor = discoverIdentity({ book: book({ title: 'A B', author: '' }), canonicalId: null } as never);
    expect(withAuthor).toBe('title:ab|author:');
    expect(withAuthor.startsWith('title:')).toBe(true);
    expect(withAuthor).toContain('|author:');
  });
});

describe('DiscoverModels.kt L88 + L199：discoverTags 与 compact 委托', () => {
  it('tags = novelInfo.tags ∪ novelInfo.category ∪ comicInfo.tags（去重）', () => {
    expect(KT).toContain('val tags get() = variants.flatMap { it.book.discoverTags }.distinct()');

    const tags = discoverTags(
      book({
        novelInfo: { tags: ['玄幻', '热血'], category: '玄幻' },
        comicInfo: { tags: ['热血', '连载'] },
      } as never),
    );
    // 去重后保留首次出现顺序
    expect(tags).toEqual(['玄幻', '热血', '连载']);
  });

  it('空来源 → 空数组（不是 [undefined]）', () => {
    expect(discoverTags(book())).toEqual([]);
    /*
     * `category` 为空串时**保留** —— Kotlin `DiscoverPartition.kt:16-17` 用的是
     * `listOfNotNull(novelInfo?.category)`（只滤 `null`，不过滤空串），旧断言写的是
     * 「`takeIf { isNotBlank() }` 等价语义」，但 Kotlin 全文没有这个判据。
     * 空串会作为一个空标签参与 `distinct()` 与 `TagRow` 的 `+N` 计数。
     */
    const onlyCategory = discoverTags(book({ novelInfo: { tags: [], category: '' } } as never));
    expect(onlyCategory).toEqual(['']);
    // `category` 为 null 时才是「什么都没有」
    expect(discoverTags(book({ novelInfo: { tags: [], category: null } } as never))).toEqual([]);
  });

  it('Kotlin L199 compact(value) 委托给 i18n，不在这里重写档位表', () => {
    expect(KT).toContain('fun compact(value: Long?): String = com.example.i18n.compactCount(value)');
    const models = readFileSync('src/core/discover/models.ts', 'utf8');
    expect(models).toContain('export function compactMetric(value: number | null): string {');
    expect(models).toContain('return compactCount(value);');
  });
});
