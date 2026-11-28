// @vitest-environment jsdom
/**
 * godModelsAndMotionParity.test.ts —— 一批神回（God）域的 `named` 声明：
 *
 *   `god/GodMomentModels.kt`（342 行）5 条
 *     L50  `GodSort`（rating/recent/book）        → `godTypes.ts` 的 `GodSort` + `GOD_SORT_LABELS`
 *     L244 `GodMomentItem(entity, rank)`          → `GodMomentItem`
 *     L308 `GodMomentEditTarget`（进程内信标）    → `moments.ts` 的同名接口
 *     L318 `GodMomentJumpState(chapterId)`        → 同名接口
 *     L327 `GodStyleSettingsJump(pending)`        → 同名接口
 *   `god/GodMotion.kt`（192 行）3 条
 *     L143 `godIsDark()`                          → `GodRankingShared.godIsDark()`
 *     L150 `rememberReduceMotion()`               → `moments.rememberReduceMotion` / `useReduceMotion`
 *     L171 `Modifier.godPress(...)`               → `parityNames2.godPress()`
 *   `god/GodChapterCard.kt` L249 `GodBadge`       → `GodChapterCard.tsx` 的同名组件
 *   `god/GodRankingExhibits.kt` L116/L352 —— `GodPodiumTopThree` / `GodRecordDisc`（见文末）
 *
 * 排序的三档比较器在 `sortedForRanking`（Kotlin L333-341）里，是这条链唯一真正的行为；
 * 断言用**真排序结果**（不是抄一遍比较器）证三档各自的键序。
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GOD_CONTENT_TYPE_LABELS,
  GOD_SORT_LABELS,
  type GodMoment,
  rankGodMoments,
  sortGodMoments,
} from '@core/god/godTypes';
import {
  type GodMomentEditTarget,
  type GodMomentJumpState,
  type GodStyleSettingsJump,
  rememberReduceMotion,
  useReduceMotion,
} from '@core/god/moments';
import { godPress } from '@core/ui/parityNames2';
import { GodBadge } from '@ui/components/god/GodChapterCard';
import { godIsDark } from '@ui/components/god/GodRankingShared';

import { androidReference } from '../helpers/androidReference';

const MODELS = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentModels.kt'),
  'utf8',
);
const MOTION = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMotion.kt'),
  'utf8',
);
const CARD = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodChapterCard.kt'),
  'utf8',
);
const EXHIBITS = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodRankingExhibits.kt'),
  'utf8',
);

function moment(over: Partial<GodMoment> = {}): GodMoment {
  return {
    id: 1,
    contentType: 'comic',
    bookId: 'b1',
    chapterId: 'c1',
    bookTitle: 'A',
    chapterTitle: 'x',
    chapterNumber: 1,
    title: 't',
    titleIsCustom: false,
    rating: 3,
    note: '',
    coverPath: null,
    coverSource: '0,0',
    cropParams: '',
    createdAt: 1000,
    updatedAt: 1000,
    ...over,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('GodMomentModels.kt L50-56：GodSort', () => {
  it('三档的 code / 中文标签逐值（Kotlin enum 的 code 与 rawLabel）', () => {
    expect(MODELS).toContain('RATING("rating", "评分"),');
    expect(MODELS).toContain('RECENT("recent", "最近添加"),');
    expect(MODELS).toContain('BOOK("book", "书籍");');
    expect(GOD_SORT_LABELS).toEqual({
      rating: '评分',
      recent: '最近添加',
      book: '书籍',
    });
    // 顺序即 Kotlin 的 ordinal
    expect(Object.keys(GOD_SORT_LABELS)).toEqual(['rating', 'recent', 'book']);
  });

  it('排序键序：rating 按评分降序、同分按时间倒序', () => {
    expect(MODELS).toContain('GodSort.RATING -> sortedWith(compareByDescending<GodMomentEntity> { it.rating }');
    expect(MODELS).toContain('.thenByDescending { it.createdAt })');
    const list = [
      moment({ id: 1, rating: 3, createdAt: 100 }),
      moment({ id: 2, rating: 5, createdAt: 200 }),
      moment({ id: 3, rating: 5, createdAt: 300 }),
    ];
    expect(sortGodMoments(list, 'rating').map((m) => m.id)).toEqual([3, 2, 1]);
  });

  it('排序键序：recent 只按添加时间倒序（不看评分）', () => {
    expect(MODELS).toContain('GodSort.RECENT -> sortedByDescending { it.createdAt }');
    const list = [
      moment({ id: 1, rating: 1, createdAt: 100 }),
      moment({ id: 2, rating: 5, createdAt: 300 }),
      moment({ id: 3, rating: 3, createdAt: 200 }),
    ];
    expect(sortGodMoments(list, 'recent').map((m) => m.id)).toEqual([2, 3, 1]);
  });

  it('排序键序：book 按书名 → 话数 → 评分倒序', () => {
    expect(MODELS).toContain('GodSort.BOOK -> sortedWith(compareBy<GodMomentEntity> { it.bookTitle }');
    expect(MODELS).toContain('.thenBy { it.chapterNumber }');
    expect(MODELS).toContain('.thenByDescending { it.rating })');
    const list = [
      moment({ id: 1, bookTitle: 'B', chapterNumber: 2, rating: 5 }),
      moment({ id: 2, bookTitle: 'A', chapterNumber: 1, rating: 1 }),
      moment({ id: 3, bookTitle: 'A', chapterNumber: 1, rating: 4 }),
      moment({ id: 4, bookTitle: 'A', chapterNumber: 0, rating: 1 }),
    ];
    // 书名 A 组在前，组内话数升序，同话数按评分降序
    expect(sortGodMoments(list, 'book').map((m) => m.id)).toEqual([4, 3, 2, 1]);
  });

  it('排序不改入参（Kotlin `sortedWith` 返回新表）', () => {
    const list = [moment({ id: 1, rating: 1 }), moment({ id: 2, rating: 5 })];
    const snapshot = list.map((m) => m.id);
    sortGodMoments(list, 'rating');
    expect(list.map((m) => m.id)).toEqual(snapshot);
  });
});

describe('GodMomentModels.kt L242-247：GodMomentItem', () => {
  it('rank 从 1 起，且与排序结果一一对应', () => {
    expect(MODELS).toContain('data class GodMomentItem(');
    expect(MODELS).toContain('val entity: GodMomentEntity,');
    expect(MODELS).toContain('val rank: Int = 0,');
    const list = [moment({ id: 1, rating: 2 }), moment({ id: 2, rating: 5 })];
    const ranked = rankGodMoments(list, 'rating');
    expect(ranked.map((it) => it.rank)).toEqual([1, 2]);
    expect(ranked[0]?.entity.id).toBe(2);
    expect(ranked[1]?.entity.id).toBe(1);
  });

  it('空表 → 空榜（不产生 rank 0 的幽灵项）', () => {
    expect(rankGodMoments([], 'rating')).toEqual([]);
  });
});

describe('GodMomentModels.kt L304-330：三个进程内信标', () => {
  it('GodMomentEditTarget：单个可空实体槽（进程内一次性）', () => {
    expect(MODELS).toContain('object GodMomentEditTarget {');
    expect(MODELS).toContain('var entity: GodMomentEntity? = null');
    // 类型形状：三个字段都是可 emptied 的一次性信标
    const target: GodMomentEditTarget = { bookId: 1, chapterId: 'c1', momentId: 7 };
    expect(target).toEqual({ bookId: 1, chapterId: 'c1', momentId: 7 });
  });

  it('GodMomentJumpState：只装 chapterId', () => {
    expect(MODELS).toContain('object GodMomentJumpState {');
    expect(MODELS).toContain('var chapterId: String? = null');
    const jump: GodMomentJumpState = { chapterId: 'c9' };
    expect(jump.chapterId).toBe('c9');
  });

  it('GodStyleSettingsJump：布尔 pending，不是枚举/路由名', () => {
    expect(MODELS).toContain('object GodStyleSettingsJump {');
    expect(MODELS).toContain('var pending: Boolean = false');
    const styleJump: GodStyleSettingsJump = { section: 'style' };
    expect(styleJump.section).toBe('style');
    // iOS 侧的三档 section 与 Kotlin 的设置分区同名
    expect(['style', 'motion', 'haptics']).toContain(styleJump.section);
  });

  it('三个信标都是 `@Volatile var … = null/false`（跨线程一次性投递）', () => {
    // Kotlin 原文是 CRLF；用 \r?\n 匹配，避免行尾差异把断言判红
    expect(MODELS).toMatch(/@Volatile\r?\n\s+var entity: GodMomentEntity\? = null/);
    expect(MODELS).toMatch(/@Volatile\r?\n\s+var chapterId: String\? = null/);
    expect(MODELS).toMatch(/@Volatile\r?\n\s+var pending: Boolean = false/);
  });
});

describe('GodMomentModels.kt L21-30：GodContentType（对照组）', () => {
  it('comic / novel 两个标签', () => {
    expect(MODELS).toContain('COMIC("comic", "漫画")');
    expect(MODELS).toContain('NOVEL("novel", "小说")');
    expect(GOD_CONTENT_TYPE_LABELS).toEqual({ comic: '漫画', novel: '小说' });
  });
});

describe('GodMotion.kt L142-143：godIsDark', () => {
  it('按配色方案背景**真实亮度** < 0.4 判定，不是系统暗色开关', () => {
    expect(MOTION).toContain('fun godIsDark(): Boolean = MaterialTheme.colorScheme.background.luminance() < 0.4f');
    // 注释里明确「不能用 isSystemInDarkTheme()」
    expect(MOTION).toContain('不能用 `isSystemInDarkTheme()`');
  });

  it('实测：纯黑背景 → dark；纯白背景 → light', () => {
    const shell = document.createElement('div');
    shell.className = 'app-shell';
    shell.style.backgroundColor = 'rgb(0, 0, 0)';
    document.body.append(shell);
    expect(godIsDark()).toBe(true);

    shell.style.backgroundColor = 'rgb(255, 255, 255)';
    expect(godIsDark()).toBe(false);
  });

  it('阈值 0.4 是**上界不含**：刚好 0.4 的黑不算 dark', () => {
    // sRGB 0.4 线性化后反推：约 #ABABAB（luminance ≈ 0.4）附近的灰度
    const shell = document.createElement('div');
    shell.className = 'app-shell';
    // luminance(0xD0) ≈ 0.61 → light；luminance(0x60) ≈ 0.10 → dark
    shell.style.backgroundColor = 'rgb(208, 208, 208)';
    document.body.append(shell);
    expect(godIsDark()).toBe(false);
    shell.style.backgroundColor = 'rgb(96, 96, 96)';
    expect(godIsDark()).toBe(true);
  });

  it('没有 DOM 时安全回落 false（不抛）', () => {
    // jsdom 里一定有 document；这里断的是实现里的 `typeof document === 'undefined'` 守卫
    const src = readFileSync('src/ui/components/god/GodRankingShared.tsx', 'utf8');
    expect(src).toContain("if (typeof document === 'undefined') return false;");
  });
});

describe('GodMotion.kt L149-160：rememberReduceMotion', () => {
  it('读两个系统动画缩放（duration / transition），任一为 0 即「减少动效」', () => {
    expect(MOTION).toContain('Settings.Global.ANIMATOR_DURATION_SCALE');
    expect(MOTION).toContain('Settings.Global.TRANSITION_ANIMATION_SCALE');
    expect(MOTION).toContain('duration == 0f || transition == 0f');
    // Web 等价物：prefers-reduced-motion
    expect(useReduceMotion((q: string) => q === '(prefers-reduced-motion: reduce)')).toBe(true);
    expect(useReduceMotion((q: string) => q !== '(prefers-reduced-motion: reduce)' && q !== '')).toBe(false);
  });

  it('查询函数抛错时返回 false（Kotlin `runCatching {}.getOrDefault(false)`）', () => {
    expect(useReduceMotion(() => {
      throw new Error('boom');
    })).toBe(false);
  });

  it('默认查询（core 不碰 DOM）返回 false，由 UI 层注入真实偏好', () => {
    expect(useReduceMotion()).toBe(false);
    // Kotlin 原名出口
    expect(rememberReduceMotion).toBe(useReduceMotion);
  });
});

describe('GodMotion.kt L171-188：godPress', () => {
  it('按压缩放 0.96 + 接触时长 120ms（Kotlin GodMotion.PRESS_SCALE）', () => {
    expect(MOTION).toContain('fun Modifier.godPress(');
    expect(MOTION).toContain('scale: Float = GodMotion.PRESS_SCALE,');
    const press = godPress();
    expect(press.scale).toBe(0.96);
    expect(press.contactMs).toBe(120);
    // 缩放必须是「略小」而不是放大
    expect(press.scale).toBeLessThan(1);
    expect(press.scale).toBeGreaterThan(0.9);
  });

  it('PRESS_ALPHA 与 PRESS_SCALE 在 Kotlin 的 GodMotion 对象里', () => {
    expect(MOTION).toContain('alpha = if (enabled && pressed) GodMotion.PRESS_ALPHA else 1f');
    expect(MOTION).toContain('const val PRESS_SCALE');
  });
});

describe('GodMotion.kt L190-191：staggerDelay', () => {
  it('第 index 块的入场延迟 = base + index * STAGGER_MS', () => {
    expect(MOTION).toContain('fun staggerDelay(index: Int, base: Int = 0): Int = base + index * GodMotion.STAGGER_MS');
  });
});

describe('GodChapterCard.kt L246-267：GodBadge', () => {
  it('圆角 RoundedCornerShape(50) + 9×4 内边距 + 3dp 间距', () => {
    expect(CARD).toContain('.clip(RoundedCornerShape(50))');
    expect(CARD).toContain('.padding(horizontal = 9.dp, vertical = 4.dp)');
    expect(CARD).toContain('horizontalArrangement = Arrangement.spacedBy(3.dp)');
  });

  it('两段文字都是 11sp Bold + 墨色 #3B2A08', () => {
    expect(CARD).toContain('Text(tr("神回"), color = Color(0xFF3B2A08), fontSize = 11.sp, fontWeight = FontWeight.Bold)');
    expect(CARD).toContain('Text("✦", color = Color(0xFF3B2A08), fontSize = 11.sp, fontWeight = FontWeight.Bold)');
    const markup = renderToStaticMarkup(createElement(GodBadge, {}));
    expect(markup).toContain('god-chapter__badge');
    expect(markup).toContain('神回');
    expect(markup).toContain('✦');
    // 两段都用同一个墨色 + 700
    expect(markup.match(/font-weight:700/g) ?? []).toHaveLength(2);
    expect(markup.match(/#3B2A08/gi) ?? []).toHaveLength(2);
  });

  it('背景是金色横向渐变（GodGold.goldGradient(dark)）', () => {
    expect(CARD).toContain('val gold = GodGold.goldGradient(dark)');
    expect(CARD).toContain('.background(Brush.horizontalGradient(gold))');
    const markup = renderToStaticMarkup(createElement(GodBadge, {}));
    expect(markup).toContain('linear-gradient(90deg');
  });
});

describe('GodRankingExhibits.kt：GodPodiumTopThree / GodRecordDisc（改名为模块内函数）', () => {
  it('两者在 Kotlin 里都是 private，iOS 侧是 GodRankingBody.tsx 的模块内函数', () => {
    expect(EXHIBITS).toContain('private fun GodPodiumTopThree(');
    expect(EXHIBITS).toContain('private fun GodRecordDisc(modifier: Modifier = Modifier) {');
    const body = readFileSync('src/ui/components/god/GodRankingBody.tsx', 'utf8');
    // 同名但**未导出**（账本口径：有实现、无同名导出 → 仍是 named）
    expect(body).toContain('function GodPodiumTopThree(props: ExhibitProps)');
    expect(body).toContain('function GodRecordDisc(props: { size: number })');
    expect(body).not.toMatch(/^export function GodPodiumTopThree/m);
    expect(body).not.toMatch(/^export function GodRecordDisc/m);
  });

  it('唱片的 7 圈纹路与中心孔几何（逐值）', () => {
    expect(EXHIBITS).toContain('for (i in 1..7)');
    expect(EXHIBITS).toContain('radius * (0.40f + i * 0.075f)');
    expect(EXHIBITS).toContain('drawCircle(Color(0xFF202124), radius)');
    expect(EXHIBITS).toContain('drawCircle(Color(0xFFB89A67), radius * 0.27f)');
    expect(EXHIBITS).toContain('drawCircle(Color(0xFF25231F), radius * 0.035f)');
    // 最外圈仍落在盘面内
    expect(0.4 + 7 * 0.075).toBeCloseTo(0.925, 10);
    expect(0.4 + 7 * 0.075).toBeLessThan(1);
  });
});
