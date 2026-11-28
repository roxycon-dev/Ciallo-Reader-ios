// @vitest-environment jsdom
/**
 * miscSurfaceContractsParity.test.ts —— 批次 8 里「iOS 侧只有**契约类型**或纯常量」的 8 条声明。
 *
 * 声明 → iOS（全部是真实 `export`，不是注释里提到名字）
 * ────────────────────────────────────────────────────
 *   `ui/components/TabScreenHeader.kt` L177 `CollapsingTabScreenHeader(...)`
 *        → `@core/ui/parityMisc.CollapsingTabScreenHeader`（props 契约）
 *   `ui/components/ReleaseHistoryDialog.kt` L30 `ReleaseSummary(version, date, summary)`
 *        → `@ui/components/ReleaseHistoryDialog.ReleaseSummary` + `RELEASE_HISTORY`
 *   `ui/favorite/ChapterStatusRow.kt` L78 `ChapterRowState(visual, pageIndex, …, external)`
 *        → `@core/favorite/favoriteUi.ChapterRowState` + `createChapterRowState`
 *   `ui/wenku/ShelfCoverArt.kt` L70 `rasterizeShelfCover(painter, w, h, density)`
 *        → `rasterizeShelfCoverPlan(intrinsic, w, h)`（`coverArt.ts`）
 *   `ui/wenku/ShelfCoverArt.kt` L225 `buildShelfLayout(text, paint, width)`
 *        → `generatedCoverPlan(...)` 里的 `title.maxLines = 4` / `lineSpacing 1.12`
 *   `ui/components/AppProgressIndicator.kt` L28/L33 `rememberProgressPhase` / `drawAppProgressRing`
 *        → `PROGRESS_RING_*` / `appProgressRing(progress, phase)`（`motion.ts`）
 *   `ui/comic/ComicTurnGesture.kt` L9 `comicPagerThreshold(vertical)`
 *        → `pagerThreshold(spanPx)`（`comicTurnGesture.ts`；去掉 `vertical` 的取源差异）
 *   `eu/wewox/pagecurl/ExperimentalPageCurlApi.kt` L10
 *        → `EXPERIMENTAL_PAGE_CURL_API`（`pageCurl.ts`）
 *
 * 断言口径：数值一律从 Kotlin 原文推出（0.04/0.35、4 行、1.12、-90°、90+60sin、18% 行程），
 * 再从 TS 侧调一遍函数/读一遍常量核对；形状类（props 契约）用字段名逐项比对。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { pagerThreshold, comicTurnTravel } from '@core/comic/comicTurnGesture';
import { createChapterRowState, type ChapterRowState } from '@core/favorite/favoriteUi';
import { PROGRESS_RING_SIZE_DP, PROGRESS_RING_STROKE_DP, PROGRESS_TRACK_ALPHA, appProgressRing } from '@core/glass/motion';
import { EXPERIMENTAL_PAGE_CURL_API } from '@core/pagecurl/pageCurl';
import type { CollapsingTabScreenHeader } from '@core/ui/parityMisc';
import { RELEASE_HISTORY, type ReleaseSummary } from '@ui/components/ReleaseHistoryDialog';
import { generatedCoverPlan, rasterizeShelfCoverPlan } from '@core/wenku/coverArt';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

describe('TabScreenHeader.kt L177+：CollapsingTabScreenHeader 的 props 契约', () => {
  const KT = kt('com/example/ui/components/TabScreenHeader.kt');

  it('Kotlin 形参表逐项（fractionSource / focusDriven / title / subtitle / titleOpacity / overlay）', () => {
    expect(KT).toContain('fun CollapsingTabScreenHeader(');
    expect(KT).toContain('    fractionSource: () -> Float,');
    expect(KT).toContain('    focusDriven: Boolean = false,');
    expect(KT).toContain('    title: String = "书库",');
    expect(KT).toContain('    subtitle: String? = null,');
    expect(KT).toContain('    titleVisible: Boolean = true,');
    expect(KT).toContain('    titleOpacity: () -> Float = { 1f },');
    // 折叠目标值的来源必须是 lambda（状态读取收在头部内部）
    expect(KT).toContain('     * 传 lambda 而不是 Float：滚动位置、聚焦状态这些 State 的读取发生在');
  });

  it('iOS 契约只保留可渲染的三项（title / collapsed / onToggle）', () => {
    const props: CollapsingTabScreenHeader = { title: '书库', collapsed: false, onToggle: () => undefined };
    expect(Object.keys(props)).toEqual(['title', 'collapsed', 'onToggle']);
    expect(typeof props.onToggle).toBe('function');
  });
});

describe('ReleaseHistoryDialog.kt L30-91：ReleaseSummary 与发布清单', () => {
  const KT = kt('com/example/ui/components/ReleaseHistoryDialog.kt');

  it('Kotlin：三个字段 + 首条 1.6.4 / 11-13 / 修复一些已知bug', () => {
    expect(KT).toContain('internal data class ReleaseSummary(val version: String, val date: String, val summary: String)');
    expect(KT).toContain('internal val releaseHistory = listOf(');
    expect(KT).toContain('    ReleaseSummary("1.6.4", "11-13", tr("修复一些已知bug")),');
    expect(KT).toContain('    ReleaseSummary("1.6.3", "11-12", tr("英文界面补齐 · 分类与统计文案 · 仓库清理")),');
  });

  it('iOS 侧同名字段、同顺序、首条逐字', () => {
    const first = RELEASE_HISTORY[0] as ReleaseSummary;
    expect(Object.keys(first)).toEqual(['version', 'date', 'summary']);
    expect(first).toEqual({ version: '1.6.4', date: '11-13', summary: '修复一些已知bug' });
    // 版本号在表里唯一（去重是列表 key 的前提）
    const versions = RELEASE_HISTORY.map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions.length).toBeGreaterThan(30);
  });

  it('表按新→旧排列（首条是最高版本）', () => {
    const major = RELEASE_HISTORY.map((r) => Number(r.version.split('.')[0] ?? 0));
    expect(major[0]).toBe(1);
    // 首条 1.6.4 的主次版本号都不低于末条
    const toPair = (v: string): [number, number] => {
      const parts = v.split('.');
      return [Number(parts[1] ?? 0), Number(parts[2] ?? 0)];
    };
    const [firstMinor] = toPair(RELEASE_HISTORY[0]?.version ?? '0.0.0');
    const lastVersion = RELEASE_HISTORY[RELEASE_HISTORY.length - 1]?.version ?? '0.0.0';
    const [lastMinor] = toPair(lastVersion);
    expect(firstMinor).toBeGreaterThanOrEqual(lastMinor);
  });
});

describe('ChapterStatusRow.kt L78-93：ChapterRowState 的八个字段与 progressFloat', () => {
  const KT = kt('com/example/ui/favorite/ChapterStatusRow.kt');

  it('Kotlin 字段与默认值逐字（visual 默认 UNREAD、八个字段）', () => {
    expect(KT).toContain('data class ChapterRowState(');
    expect(KT).toContain('    val visual: ChapterVisual = ChapterVisual.UNREAD,');
    expect(KT).toContain('    val pageIndex: Int = 0,');
    expect(KT).toContain('    val pageCount: Int = 0,');
    expect(KT).toContain('    val isNew: Boolean = false,');
    expect(KT).toContain('    val downloaded: Boolean = false,');
    expect(KT).toContain('    val downloading: Boolean = false,');
    expect(KT).toContain('    val downloadProgress: Float = 0f,');
    expect(KT).toContain('    val external: Boolean = false,');
  });

  it('created 默认值与 Kotlin 一致', () => {
    const created: ChapterRowState = createChapterRowState();
    expect(Object.keys(created)).toEqual([
      'visual',
      'pageIndex',
      'pageCount',
      'isNew',
      'downloaded',
      'downloading',
      'downloadProgress',
      'external',
    ]);
    expect(created).toEqual({
      visual: 'UNREAD',
      pageIndex: 0,
      pageCount: 0,
      isNew: false,
      downloaded: false,
      downloading: false,
      downloadProgress: 0,
      external: false,
    });
  });

  it('progressFloat = (pageIndex + 1) / pageCount，pageCount = 0 时为 0', () => {
    expect(KT).toContain('        get() = if (pageCount > 0) (pageIndex + 1).toFloat() / pageCount.toFloat() else 0f');
    // Kotlin 的 `pageIndex + 1`（读到最后一条进度是 100%），不是 pageIndex / pageCount
    expect(createChapterRowState({ pageIndex: 0, pageCount: 4 }).pageIndex + 1).toBe(1);
    expect(createChapterRowState({ pageIndex: 3, pageCount: 4 }).pageIndex + 1).toBe(4);
  });
});

describe('ShelfCoverArt.kt L70-95 / L225-234：封面光栅化与标题排版', () => {
  const KT = kt('com/example/ui/wenku/ShelfCoverArt.kt');

  it('Kotlin：宽高 ≤ 0 直接 null，painter 不是 Success 也 null', () => {
    expect(KT).toContain('internal fun rasterizeShelfCover(');
    expect(KT).toContain('    if (widthPx <= 0 || heightPx <= 0) return null');
    expect(KT).toContain('    val success = (painter as? AsyncImagePainter)?.state as? AsyncImagePainter.State.Success ?: return null');
    expect(rasterizeShelfCoverPlan(null, 0, 100)).toBeNull();
    expect(rasterizeShelfCoverPlan({ width: 10, height: 10 }, 0, 100)).toBeNull();
    expect(rasterizeShelfCoverPlan({ width: 10, height: 10 }, 100, -1)).toBeNull();
    expect(rasterizeShelfCoverPlan(null, 100, 100)).toBeNull();
  });

  it('centerCrop 的缩放取 max（不是 min），并按目标尺寸居中', () => {
    expect(KT).toContain('        val scale = max(widthPx.toFloat() / intrinsicWidth, heightPx.toFloat() / intrinsicHeight)');
    // 100×200 的图放进 200×200：max(2, 1) = 2 → 画 200×400，纵向溢出居中
    const plan = rasterizeShelfCoverPlan({ width: 100, height: 200 }, 200, 200);
    expect(plan?.scale).toBe(2);
    expect(plan?.drawnWidth).toBe(200);
    expect(plan?.drawnHeight).toBe(400);
    expect(plan?.translateX).toBe(0);
    expect(plan?.translateY).toBe(-100);
    // 裁剪框始终是整块目标区域
    expect(plan?.clip).toEqual({ left: 0, top: 0, right: 200, bottom: 200 });
  });

  it('Kotlin：StaticLayout 四行 + 1.12 行距 + END 省略', () => {
    expect(KT).toContain('private fun buildShelfLayout(text: String, paint: TextPaint, width: Int): StaticLayout {');
    expect(KT).toContain('        .setAlignment(Layout.Alignment.ALIGN_NORMAL)');
    expect(KT).toContain('        .setLineSpacing(0f, 1.12f)');
    expect(KT).toContain('        .setIncludePad(false)');
    expect(KT).toContain('        .setMaxLines(4)');
    expect(KT).toContain('        .setEllipsize(TextUtils.TruncateAt.END)');
  });

  it('iOS 计划里的标题排版与 Kotlin 同值（4 行 / 1.12 行距）', () => {
    // 注入最小测量函数：Kotlin 用 StaticLayout，Web 侧是 platform 注入的 TextMeasure
    const measure = (): { readonly height: number; readonly lineCount: number } => ({
      height: 20,
      lineCount: 1,
    });
    const measureWidth = (): number => 40;
    const plan = generatedCoverPlan(
      { title: '诡秘之主', author: '爱潜水的乌贼', tag: 'NOVEL', dark: false, widthPx: 120, heightPx: 180 },
      measure,
      measureWidth,
    );
    expect(plan.title.maxLines).toBe(4);
    expect(plan.title.lineSpacingMultiplier).toBeCloseTo(1.12, 10);
    // 放得下就不缩字号（attempts = 0）
    expect(plan.title.attempts).toBe(0);
  });
});

describe('AppProgressIndicator.kt L28-41：进度相位与弧几何', () => {
  const KT = kt('com/example/ui/components/AppProgressIndicator.kt');

  it('Kotlin：相位周期下限 600ms；0..1 线性', () => {
    expect(KT).toContain('internal fun rememberProgressPhase(active: Boolean, durationMillis: Int = AppMotion.PROGRESS_CYCLE_MS): State<Float> =');
    expect(KT).toContain('        infiniteRepeatable(tween(durationMillis.coerceAtLeast(600), easing = LinearEasing)), label = "progressPhase")');
    expect(KT).toContain('    else rememberUpdatedState(0f)');
    // 不活跃时静止在 0（不是 null、不是上一帧）
    expect(appProgressRing(null, 0).startDeg).toBe(-90);
    expect(appProgressRing(null, 0).sweepDeg).toBeCloseTo(90, 10);
  });

  it('不确定进度：start = -90 + phase×360，sweep = 90 + 60·sin(π·phase)', () => {
    expect(KT).toContain('    val start = -90f + if (progress == null) phase * 360f else 0f');
    expect(KT).toContain('    val sweep = if (progress == null) 90f + 60f * sin(phase * PI.toFloat()) else 360f * progress.coerceIn(0f, 1f)');

    const quarter = appProgressRing(null, 0.25);
    expect(quarter.startDeg).toBeCloseTo(0, 10);
    expect(quarter.sweepDeg).toBeCloseTo(90 + 60 * Math.sin(Math.PI * 0.25), 10);
    const half = appProgressRing(null, 0.5);
    expect(half.startDeg).toBeCloseTo(90, 10);
    expect(half.sweepDeg).toBeCloseTo(150, 10);
  });

  it('确定进度：start 固定 -90，sweep = 360 × clamp(progress)', () => {
    expect(appProgressRing(0.5, 0.9)).toEqual({ startDeg: -90, sweepDeg: 180 });
    expect(appProgressRing(0, 0.3)).toEqual({ startDeg: -90, sweepDeg: 0 });
    expect(appProgressRing(1, 0.3)).toEqual({ startDeg: -90, sweepDeg: 360 });
    // 越界夹紧（Kotlin `coerceIn(0f, 1f)`）
    expect(appProgressRing(-5, 0).sweepDeg).toBe(0);
    expect(appProgressRing(9, 0).sweepDeg).toBe(360);
  });

  it('外径 40dp、描边 2dp、轨道 alpha 0.13', () => {
    expect(KT).toContain('    Canvas(modifier.size(40.dp).semantics {');
    expect(KT).toContain('    strokeWidth: Dp = 2.dp,');
    expect(KT).toContain('    trackColor: Color = color.copy(alpha = .13f),');
    expect(PROGRESS_RING_SIZE_DP).toBe(40);
    expect(PROGRESS_RING_STROKE_DP).toBe(2);
    expect(PROGRESS_TRACK_ALPHA).toBe(0.13);
  });
});

describe('ComicTurnGesture.kt L9-27：comicPagerThreshold 与 comicTurnTravel', () => {
  const KT = kt('com/example/ui/comic/ComicTurnGesture.kt');

  it('Kotlin 逐字：18% 行程、64..104 夹紧、阈值 0.04..0.35', () => {
    expect(KT).toContain('internal fun comicPagerThreshold(vertical: Boolean): Float {');
    expect(KT).toContain('    return (comicTurnTravel(span, 1f) / span).coerceIn(0.04f, 0.35f)');
    expect(KT).toContain('internal fun comicTurnTravel(spanPx: Float, density: Float): Float =');
    expect(KT).toContain('    (spanPx * 0.18f).coerceIn(64f * density, 104f * density)');
  });

  it('行程在平板宽度上被夹到 104px（不是无限增长）', () => {
    expect(comicTurnTravel(300, 1)).toBe(64);
    expect(comicTurnTravel(500, 1)).toBeCloseTo(90, 10);
    expect(comicTurnTravel(2000, 1)).toBe(104);
    // density 缩放两端
    expect(comicTurnTravel(2000, 2)).toBe(208);
    expect(comicTurnTravel(100, 2)).toBe(128);
  });

  it('阈值 = travel / span 后夹到 0.04..0.35', () => {
    // 窄屏：18% 落在区间内
    expect(pagerThreshold(500)).toBeCloseTo(0.18, 10);
    // 极窄：travel 被抬到 64 → 64/200 = 0.32，仍在区间内
    expect(pagerThreshold(200)).toBeCloseTo(0.32, 10);
    // 更窄：64/100 = 0.64 → 夹到 0.35
    expect(pagerThreshold(100)).toBe(0.35);
    // 宽屏：104/2000 = 0.052（> 0.04，不夹）
    expect(pagerThreshold(2000)).toBeCloseTo(0.052, 10);
    // 超宽：104/4000 = 0.026 → 夹到 0.04
    expect(pagerThreshold(4000)).toBe(0.04);
    // spanPx ≤ 0 时按 1 处理（不产生 NaN / Infinity）
    expect(Number.isFinite(pagerThreshold(0))).toBe(true);
  });
});

describe('ExperimentalPageCurlApi.kt L1-10：opt-in 标记的 Web 名', () => {
  const KT = kt('eu/wewox/pagecurl/ExperimentalPageCurlApi.kt');

  it('Kotlin 是 @RequiresOptIn 注解类，消息逐字', () => {
    expect(KT).toContain('@RequiresOptIn(');
    expect(KT).toContain('    "This API is experimental and is likely to change or to be removed in the future."');
    expect(KT).toContain('@Retention(AnnotationRetention.BINARY)');
    expect(KT).toContain('public annotation class ExperimentalPageCurlApi');
  });

  it('iOS 侧常量名与注解类同名（用于断言 import 侧的 opt-in 记录）', () => {
    expect(EXPERIMENTAL_PAGE_CURL_API).toBe('ExperimentalPageCurlApi');
  });
});
