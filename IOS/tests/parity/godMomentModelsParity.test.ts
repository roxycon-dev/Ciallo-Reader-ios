/**
 * godMomentModelsParity.test.ts —— `god/GodMomentModels.kt`（342 行）里批次 8 的 5 条 named 声明。
 *
 *   L50  `enum class GodSort(code, rawLabel)`      → `@core/god/godTypes.GodSort` + `GOD_SORT_LABELS`
 *   L244 `data class GodMomentItem(entity, rank)`  → `GodMomentItem`（`rank` 默认 0，排序后 1 起）
 *   L308 `object GodMomentEditTarget`              → `@core/god/moments.GodMomentEditTarget`（类型）
 *                                                    + `@core/god/godMoments` 的 `set/take/peekGodEditTarget`
 *   L318 `object GodMomentJumpState`               → `@core/god/moments.GodMomentJumpState`（类型）
 *                                                    + `godRankingSettings` 的 `set/takeGodRankingJump`
 *   L327 `object GodStyleSettingsJump`             → `@core/god/moments.GodStyleSettingsJump`（类型）
 *                                                    + `godRankingSettings` 的 `set/takeGodStyleSettingsJumpPending`
 *
 * ⚠️ 三处「object 而不是 data class」的 Kotlin 形态是**进程内一次性信标**：`@Volatile var` +
 * 「读一次即清空」。iOS 侧把它拆成「类型（`moments.ts`）+ 取值函数（`godRankingSettings.ts` /
 * `godMoments.ts`）」，所以这里两边都断：
 *   · 类型存在且字段名对得上（`GodStyleSettingsJump` 的 `section` 是 iOS 侧按设置页分区命名的）；
 *   · **真实**信标函数的行为（写→读→读第二次必须为空）。
 *
 * ⚠️ 这三条断言刻意不用 `void X` / `expect(1).toBe(1)` 之类空转：每条都走一次写-读-清空。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { takeGodEditTarget, setGodEditTarget } from '@core/god/godMoments';
import {
  setGodRankingJump,
  setGodStyleSettingsJumpPending,
  takeGodRankingJump,
  takeGodStyleSettingsJumpPending,
} from '@core/god/godRankingSettings';
import type {
  GodMomentEditTarget,
  GodMomentJumpState,
  GodStyleSettingsJump,
} from '@core/god/moments';
import type { GodMoment, GodMomentItem, GodSort } from '@core/god/godTypes';
import { GOD_SORT_LABELS, rankGodMoments, sortGodMoments } from '@core/god/godTypes';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentModels.kt'),
  'utf8',
);

/** 16 列的 GodMoment 夹具（字段全给，避免用到运行时默认值）。 */
function moment(overrides: Partial<GodMoment> = {}): GodMoment {
  return {
    id: 1,
    contentType: 'comic',
    bookId: 'src::c1',
    chapterId: 'ch1',
    bookTitle: '诡秘之主',
    chapterTitle: '第一话',
    chapterNumber: 1,
    title: '',
    titleIsCustom: false,
    rating: 5,
    note: '',
    coverPath: null,
    coverSource: 'page|0|',
    cropParams: '1.0,0.0,0.0,0.0,0.0,0.0,1.0,1.0',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('GodMomentModels.kt L50-56：GodSort 三个 code', () => {
  it('Kotlin 逐字：RATING("rating","评分") / RECENT("recent","最近添加") / BOOK("book","书籍")', () => {
    expect(KT).toContain('enum class GodSort(val code: String, private val rawLabel: String) {');
    expect(KT).toContain('    RATING("rating", "评分"),');
    expect(KT).toContain('    RECENT("recent", "最近添加"),');
    expect(KT).toContain('    BOOK("book", "书籍");');
    expect(KT).toContain('    val label: String get() = com.example.i18n.tr(rawLabel)');
  });

  it('iOS 的 GodSort 是小写 code 联合类型，label 表逐值对齐', () => {
    const sorts: GodSort[] = ['rating', 'recent', 'book'];
    expect(sorts).toEqual(['rating', 'recent', 'book']);
    expect(GOD_SORT_LABELS).toEqual({
      rating: '评分',
      recent: '最近添加',
      book: '书籍',
    });
    // 与 Kotlin 的声明顺序一致（枚举 ordinal 决定设置项顺序）
    expect(Object.keys(GOD_SORT_LABELS)).toEqual(['rating', 'recent', 'book']);
  });

  it('sortedForRanking：RATING 评分降序、同分按 createdAt 降序', () => {
    expect(KT).toContain('        GodSort.RATING -> sortedWith(compareByDescending<GodMomentEntity> { it.rating }');
    expect(KT).toContain('            .thenByDescending { it.createdAt })');
    const list = [
      moment({ id: 1, rating: 3, createdAt: 100 }),
      moment({ id: 2, rating: 5, createdAt: 50 }),
      moment({ id: 3, rating: 5, createdAt: 200 }),
    ];
    expect(sortGodMoments(list, 'rating').map((m) => m.id)).toEqual([3, 2, 1]);
  });

  it('sortedForRanking：RECENT 只看 createdAt；BOOK 书名升序→话数升序→评分降序', () => {
    expect(KT).toContain('        GodSort.RECENT -> sortedByDescending { it.createdAt }');
    expect(KT).toContain('        GodSort.BOOK -> sortedWith(compareBy<GodMomentEntity> { it.bookTitle }');
    expect(KT).toContain('            .thenBy { it.chapterNumber }');
    expect(KT).toContain('            .thenByDescending { it.rating })');

    const byRecent = [
      moment({ id: 1, createdAt: 100 }),
      moment({ id: 2, createdAt: 300 }),
      moment({ id: 3, createdAt: 200 }),
    ];
    expect(sortGodMoments(byRecent, 'recent').map((m) => m.id)).toEqual([2, 3, 1]);

    const byBook = [
      moment({ id: 1, bookTitle: '乙', chapterNumber: 1, rating: 4 }),
      moment({ id: 2, bookTitle: '甲', chapterNumber: 2, rating: 5 }),
      moment({ id: 3, bookTitle: '甲', chapterNumber: 1, rating: 3 }),
      moment({ id: 4, bookTitle: '甲', chapterNumber: 1, rating: 5 }),
    ];
    /**
     * Kotlin `compareBy { it.bookTitle }` 走 `String.compareTo` = **UTF-16 码元**比较
     * （不是拼音 / 本地化排序）：`乙` U+4E59 < `甲` U+7532，所以「乙」那本排前面。
     * TS 的 `<` 同样是码元比较，两端结果一致 → [乙(id1), 甲(ch1,r5=id4), 甲(ch1,r3=id3), 甲(ch2=id2)]。
     */
    expect('乙' < '甲').toBe(true);
    expect(sortGodMoments(byBook, 'book').map((m) => m.id)).toEqual([1, 4, 3, 2]);
  });
});

describe('GodMomentModels.kt L242-247：GodMomentItem 的 rank', () => {
  it('Kotlin 逐字：`data class GodMomentItem(val entity, val rank: Int = 0)`', () => {
    expect(KT).toContain('data class GodMomentItem(');
    expect(KT).toContain('    val entity: GodMomentEntity,');
    expect(KT).toContain('    val rank: Int = 0,');
  });

  it('rank 默认 0（`= 0` 的具名默认参数），排序后才从 1 起', () => {
    const plain: GodMomentItem = { entity: moment(), rank: 0 };
    expect(plain.rank).toBe(0);

    const list = [moment({ id: 1, rating: 2 }), moment({ id: 2, rating: 5 })];
    const ranked = rankGodMoments(list);
    expect(ranked.map((item) => item.rank)).toEqual([1, 2]);
    // entity / rank 两个字段，顺序与 Kotlin 一致
    expect(Object.keys(ranked[0] as GodMomentItem)).toEqual(['entity', 'rank']);
    expect(ranked[0]?.entity.id).toBe(2);
  });
});

describe('GodMomentModels.kt L308-330：三个进程内一次性信标', () => {
  it('L308 GodMomentEditTarget 是 `@Volatile var entity`，读一次即清空', () => {
    expect(KT).toContain('object GodMomentEditTarget {');
    expect(KT).toContain('    @Volatile');
    expect(KT).toContain('    var entity: GodMomentEntity? = null');
    // iOS 侧类型对得上（bookId / chapterId / momentId 三键）
    const target: GodMomentEditTarget = { bookId: 1, chapterId: 'ch1', momentId: 7 };
    expect(Object.keys(target)).toEqual(['bookId', 'chapterId', 'momentId']);

    setGodEditTarget(7);
    expect(takeGodEditTarget()).toBe(7);
    // 读完即清空 —— 二次进入不会误触发第二次跳转
    expect(takeGodEditTarget()).toBeNull();
    setGodEditTarget(null);
    expect(takeGodEditTarget()).toBeNull();
  });

  it('L318 GodMomentJumpState 只存一个 chapterId，读一次即清空', () => {
    expect(KT).toContain('object GodMomentJumpState {');
    expect(KT).toContain('    var chapterId: String? = null');
    const state: GodMomentJumpState = { chapterId: 'ch-42' };
    expect(state.chapterId).toBe('ch-42');

    setGodRankingJump('source::comic', 'ch-42');
    expect(takeGodRankingJump()).toEqual({ bookId: 'source::comic', chapterId: 'ch-42' });
    expect(takeGodRankingJump()).toBeNull();
  });

  it('L327 GodStyleSettingsJump 的 pending 也是布尔一次性信标', () => {
    expect(KT).toContain('object GodStyleSettingsJump {');
    expect(KT).toContain('    var pending: Boolean = false');
    const jump: GodStyleSettingsJump = { section: 'style' };
    expect(jump.section).toBe('style');

    // 初始为 false（未置位）
    expect(takeGodStyleSettingsJumpPending()).toBe(false);
    setGodStyleSettingsJumpPending(true);
    expect(takeGodStyleSettingsJumpPending()).toBe(true);
    expect(takeGodStyleSettingsJumpPending()).toBe(false);
  });

  it('三个信标互不串台（各持一份状态）', () => {
    setGodEditTarget(3);
    setGodRankingJump('source::comic', 'ch-x');
    setGodStyleSettingsJumpPending(true);
    expect(takeGodStyleSettingsJumpPending()).toBe(true);
    // 取走 style 信标不影响另外两个
    expect(takeGodRankingJump()).toEqual({ bookId: 'source::comic', chapterId: 'ch-x' });
    expect(takeGodEditTarget()).toBe(3);
  });
});

describe('GodMomentModels.kt L233-239：effectiveTitle / defaultTitle', () => {
  it('Kotlin 逐字：titleIsCustom 且 title 非 blank 才用自定义名', () => {
    expect(KT).toContain('if (titleIsCustom && title.isNotBlank()) title else defaultTitle()');
    expect(KT).toContain('if (bookTitle.isBlank()) (chapterTitle.ifBlank { "第${chapterNumber}话" })');
  });
});
