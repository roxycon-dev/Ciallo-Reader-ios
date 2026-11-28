/**
 * shelfPullOutGlassParity.test.ts —— 书架 / 抽纸转场 / 玻璃面 三组共 26 条声明：
 *
 *   `ui/shelf/ShelfMotion.kt`               L33 ShelfMotionState / L87 ShelfBurst /
 *                                           L91 ShelfShard / L120 rememberShelfMotionState /
 *                                           L123 keepShelfViewportForSort / L128 shelfCapture /
 *                                           L145 ShelfShatterOverlay
 *   `ui/components/PullOutHosts.kt`         L146 paperPageOrigins / L147 paperPageClosers /
 *                                           L191 PullOutPageContent / L218 PaperPageBackground /
 *                                           L252 PullOutDialog / L266 DisablePlatformWindowMotion /
 *                                           L393 LocalPaperVisibility / L399 paperSheetDragHandle /
 *                                           L403 PullOutInlineOverlay / L433 paperDismiss
 *   `ui/components/AppBottomTabBar.kt`      L117 rememberTabBarCollapseState / L381 AppNavigationRail
 *   `ui/components/LiquidBlob.kt`           L21 drawLiquidBlob
 *   `ui/components/MaxCardEffects.kt`       L40 chromaFlowEdge / L94 SHIMMER_PEARL_COLORS / L138 addRoundRect
 *   `ui/components/ReadingStats.kt`         L29 rememberTodayCalendar / L50 readingRecordsForDates
 *   `me/trishiraj/shadowglow/Parallax.kt`   L19 rememberGyroParallaxState
 *
 * 这一批的共同点：**几何与阈值**。缩一点、差一档，表现是「碎片飞得不对 / 抽屉拉不动 /
 * 陀螺仪反了 / 光带跑偏」，都只在真机上看得出。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { pullOutSpring, paperDismiss, paperSheetDragHandle, PullOutConfig, paperPageRegistry, PaperPageRegistry, PAGE_EASE } from '@core/components/pullOut';
import {
  SHELF_SHARD_COLUMNS,
  SHELF_SHARD_ROWS,
  SHELF_BURST_MAX_CAPTURES,
  SHELF_BURST_DEBOUNCE_MS,
  SHELF_BURST_MS,
  SHELF_SHARD_FADE_START,
  SHELF_SHARD_FADE_POWER,
  SHELF_SHARD_SCALE_DECAY,
  SHELF_SHARD_FALL,
  shelfShards,
  shelfShardProgress,
  shelfShardTravel,
  shelfShardFade,
  shelfShardScale,
  shelfShardOffset,
} from '@core/wenku/shelfMotion';
import {
  TAB_BAR_COLLAPSE_THRESHOLD_PX,
  TabBarCollapseState,
  AppRailWidth,
  railMetrics,
  dockStretch,
  dockCapsuleTransform,
  dockProjection,
  roundToIntCompat,
} from '@core/components/tabBar';
import { drawLiquidBlob, readingRecordsForDates } from '@core/ui/parityMisc';
import { addRoundRectPath, chromaFlowEdgeCss, SHIMMER_PEARL_COLORS, CHROMA_FLOW_DURATION_MS } from '@core/glass/maxFx';
import {
  GYRO_OFFSET_ZERO,
  GyroParallaxSampler,
  gyroParallaxOffset,
  gyroParallaxSample,
  gyroSensitivityPx,
} from '@core/ui/gyroParallax';
import { dateStrOf, useTodayCalendar } from '@ui/components/ReadingStats';

import { androidReference } from '../helpers/androidReference';

const SHELF_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/shelf/ShelfMotion.kt'), 'utf8');
const PULLOUT_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/components/PullOutHosts.kt'), 'utf8');
const MOTION_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/components/PullOutMotion.kt'), 'utf8');
const TABBAR_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/components/AppBottomTabBar.kt'), 'utf8');
const BLOB_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/components/LiquidBlob.kt'), 'utf8');
const MAXFX_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/components/MaxCardEffects.kt'), 'utf8');
const STATS_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/components/ReadingStats.kt'), 'utf8');
const PARALLAX_KT = readFileSync(androidReference('app/src/main/java/me/trishiraj/shadowglow/Parallax.kt'), 'utf8');

describe('ShelfMotion.kt:91 `ShelfShard` —— 碎片几何', () => {
  it('4 列 × 6 行网格，每格切两个三角形 → 48 片', () => {
    expect(SHELF_KT).toContain('internal data class ShelfShard(val points: List<Offset>, val center: Offset, val velocity: Offset, val spin: Float, val delay: Float) {');
    expect(SHELF_KT).toContain('val columns = 4');
    expect(SHELF_KT).toContain('val rows = 6');

    expect(SHELF_SHARD_COLUMNS).toBe(4);
    expect(SHELF_SHARD_ROWS).toBe(6);
    expect(shelfShards(300, 400, 7)).toHaveLength(4 * 6 * 2);
  });

  it('同一 seed 恒同结果（三角顶点抖动来自确定性 PRNG）', () => {
    const a = shelfShards(300, 400, 42);
    const b = shelfShards(300, 400, 42);
    expect(a).toEqual(b);
    // 不同 seed 应当不同（否则抖动是假的）
    expect(shelfShards(300, 400, 43)).not.toEqual(a);
  });

  it('L153-158 三个缓动常数：fade 起 0.22 / 幂 1.5、scale 衰减 0.24、下坠 0.75', () => {
    expect(SHELF_KT).toContain('val fade = (1f - ((t - .22f) / .78f).coerceIn(0f,1f)).pow(1.5f)');
    expect(SHELF_KT).toContain('scale(1f - .24f * t, 1f - .24f * t, shard.center)');
    expect(SHELF_KT).toContain('burst.bitmap.height * .75f * t * t');

    expect(SHELF_SHARD_FADE_START).toBe(0.22);
    expect(SHELF_SHARD_FADE_POWER).toBe(1.5);
    expect(SHELF_SHARD_SCALE_DECAY).toBe(0.24);
    expect(SHELF_SHARD_FALL).toBe(0.75);
  });

  it('L153-158 的四个公式逐点对齐', () => {
    // progress < delay → 0
    expect(shelfShardProgress(0.05, 0.1)).toBe(0);
    expect(shelfShardProgress(1, 0.1)).toBe(1);
    // travel = 1 - (1 - t)²
    expect(shelfShardTravel(0)).toBe(0);
    expect(shelfShardTravel(0.5)).toBeCloseTo(0.75, 10);
    expect(shelfShardTravel(1)).toBe(1);
    // fade = (1 - clamp((t - .22)/.78))^1.5
    expect(shelfShardFade(0)).toBe(1);
    expect(shelfShardFade(0.22)).toBe(1);
    expect(shelfShardFade(1)).toBe(0);
    // scale = 1 - .24t
    expect(shelfShardScale(0)).toBe(1);
    expect(shelfShardScale(1)).toBeCloseTo(0.76, 10);
    // 位移的纵向分量 = velocity.y*travel + h*.75*t²
    const offset = shelfShardOffset({ x: 10, y: -20 }, 0.5, 400, 1);
    expect(offset.x).toBeCloseTo(5, 10);
    expect(offset.y).toBeCloseTo(-10 + 400 * 0.75, 10);
  });

  it('L87 `ShelfBurst` 保留 progress 动画；L44-46 最多 8 张快照 + 120ms 去抖 + 660ms 时长', () => {
    expect(SHELF_KT).toContain('internal class ShelfBurst(val key: String, val bitmap: ImageBitmap, val origin: Offset, val shards: List<ShelfShard>) {');
    expect(SHELF_KT).toContain('val progress = Animatable(0f)');
    expect(SHELF_KT).toContain('val fresh = keys.distinct().filterNot { hidden.containsKey(it) }');

    expect(SHELF_BURST_MAX_CAPTURES).toBe(8);
    expect(SHELF_BURST_DEBOUNCE_MS).toBe(120);
    expect(SHELF_BURST_MS).toBe(660);
  });

  it('L32-42 `ShelfMotionState` 的两个隐藏开关 + L119-120 remember 出口', () => {
    expect(SHELF_KT).toContain('class ShelfMotionState internal constructor(');
    expect(SHELF_KT).toContain('var hideBooks by mutableStateOf(false)');
    expect(SHELF_KT).toContain('var hideFavorites by mutableStateOf(false)');
    expect(SHELF_KT).toContain('fun rememberShelfMotionState() = remember { ShelfMotionState() }');
  });

  it('L122-125 `keepShelfViewportForSort`：把当前 index+offset 原地“再滚一次”', () => {
    expect(SHELF_KT).toContain('internal fun keepShelfViewportForSort(state: LazyGridState) {');
    expect(SHELF_KT).toContain('state.requestScrollToItem(state.firstVisibleItemIndex, state.firstVisibleItemScrollOffset)');
  });

  it('L127-142 `shelfCapture` 与 L144-167 `ShelfShatterOverlay` 的存在性契约', () => {
    expect(SHELF_KT).toContain('fun Modifier.shelfCapture(state: ShelfMotionState, key: String): Modifier {');
    expect(SHELF_KT).toContain('onDispose { if (state.captures[key] === capture) state.captures.remove(key) }');
    expect(SHELF_KT).toContain('fun ShelfShatterOverlay(state: ShelfMotionState, modifier: Modifier = Modifier) {');
    expect(SHELF_KT).toContain('if (if (isFavShelfKey(burst.key)) state.hideFavorites else state.hideBooks) return@forEach');
  });
});

describe('PullOutHosts.kt:146-147 `paperPageOrigins / paperPageClosers`', () => {
  it('两个 WeakHashMap 合成一个注册表：注册 → 关闭 → 清理', () => {
    expect(PULLOUT_KT).toContain('private val paperPageOrigins = java.util.WeakHashMap<androidx.navigation.NavBackStackEntry, PullOutSource>()');
    expect(PULLOUT_KT).toContain('private val paperPageClosers = java.util.WeakHashMap<androidx.navigation.NavBackStackEntry, () -> Unit>()');

    const registry = new PaperPageRegistry();
    let closed = 0;
    const entry = {};
    registry.register(entry, 'origin-A', () => {
      closed += 1;
    });
    expect(registry.origins.get(entry)).toBe('origin-A');
    registry.dismiss(entry);
    expect(closed).toBe(1);
    // 关掉之后两条记录都要消失，不能留孤儿
    expect(registry.origins.has(entry)).toBe(false);
    expect(registry.closers.has(entry)).toBe(false);
    // 进程级单例存在
    expect(paperPageRegistry).toBeInstanceOf(PaperPageRegistry);
  });
});

describe('PullOutHosts.kt:191/218/252/266/393/399/403/433 —— 宿主壳与语义', () => {
  it('L191 `PullOutPageContent(onDismiss, content)`；L265+ `DisablePlatformWindowMotion` 三开关', () => {
    expect(PULLOUT_KT).toContain('internal fun PullOutPageContent(onDismiss: () -> Unit, content: @Composable (close: () -> Unit) -> Unit) {');
    expect(PULLOUT_KT).toContain('private fun DisablePlatformWindowMotion(fullPage: Boolean = false, lightSystemBars: Boolean = false, fillWindow: Boolean = true) {');
    expect(PULLOUT_KT).toContain('window.setWindowAnimations(0)');
    expect(PULLOUT_KT).toContain('window.setDimAmount(0f)');
  });

  it('L218 `PaperPageBackground`：mode==1 且 uri 非空才铺图，dim>0 才压暗', () => {
    expect(PULLOUT_KT).toContain('private fun PaperPageBackground(content: @Composable () -> Unit) {');
    expect(PULLOUT_KT).toContain('if (config.mode == 1 && !config.uri.isNullOrBlank() && !quality.minimal) {');
    expect(PULLOUT_KT).toContain('if (config.dim > 0) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = config.dim / 100f)))');
  });

  it('L251-263 `PullOutDialog` 的四个默认参数', () => {
    expect(PULLOUT_KT).toContain('fun PullOutDialog(');
    expect(PULLOUT_KT).toContain('onDismissRequest: () -> Unit,');
    expect(PULLOUT_KT).toContain('properties: DialogProperties = DialogProperties(),');
    expect(PULLOUT_KT).toContain('animateContent: Boolean = true,');
    expect(PULLOUT_KT).toContain('lifecycleState: MutableTransitionState<Boolean>? = null,');
  });

  it('L393 `LocalPaperVisibility` 的默认值是 null（无宿主 → 不播入场）', () => {
    expect(PULLOUT_KT).toContain('internal val LocalPaperVisibility = compositionLocalOf<MutableTransitionState<Boolean>?> { null }');
  });

  it('L398-399 `Modifier.paperSheetDragHandle()` 只是把 LocalPaperSheetDrag 叠上去', () => {
    expect(PULLOUT_KT).toContain('private val LocalPaperSheetDrag = compositionLocalOf<Modifier> { Modifier }');
    expect(PULLOUT_KT).toContain('fun Modifier.paperSheetDragHandle(): Modifier = then(LocalPaperSheetDrag.current)');

    // 端口投影：内容滚到顶才显示把手
    expect(paperSheetDragHandle(0).visible).toBe(true);
    expect(paperSheetDragHandle(1).visible).toBe(false);
  });

  it('L432-436 `paperDismiss(action)` 走 LocalOverlayClose，返回一个「先关后做」的闭包', () => {
    expect(PULLOUT_KT).toContain('fun paperDismiss(action: () -> Unit): () -> Unit {');
    expect(PULLOUT_KT).toContain('val close = LocalOverlayClose.current');
    expect(PULLOUT_KT).toContain('return { close(action) }');
  });

  it('PullOutMotion.kt L25-30 关闭阈值 64dp / 行程 300dp / scrim .35', () => {
    expect(MOTION_KT).toContain('const val SCRIM = .35f');
    expect(MOTION_KT).toContain('const val DISMISS_DISTANCE = 64f');
    expect(MOTION_KT).toContain('const val DRAG_TRAVEL = 300f');
    expect(MOTION_KT).toContain('const val SURFACE_SCALE = .96f');
    expect(MOTION_KT).toContain('const val SURFACE_TRAVEL_DP = 12f');

    expect(PullOutConfig.SCRIM).toBe(0.35);
    expect(PullOutConfig.DISMISS_DISTANCE).toBe(64);
    expect(PullOutConfig.DRAG_TRAVEL).toBe(300);
    expect(PullOutConfig.SURFACE_SCALE).toBe(0.96);
    expect(PullOutConfig.SURFACE_TRAVEL_DP).toBe(12);
  });

  it('`paperDismiss(dragged, velocity)`：距离或速度任一达标即关闭；density 线性放大阈值', () => {
    expect(paperDismiss(64, 0)).toBe(true);
    expect(paperDismiss(63, 299)).toBe(false);
    expect(paperDismiss(0, 300)).toBe(true);
    // 密度 2 → 阈值翻倍
    expect(paperDismiss(64, 0, 2)).toBe(false);
    expect(paperDismiss(128, 0, 2)).toBe(true);

    expect(paperDismiss).toBeTypeOf('function');
    expect(pullOutSpring(true).stiffness).toBe(PullOutConfig.OPEN_K);
    expect(pullOutSpring(false).stiffness).toBe(PullOutConfig.CLOSE_K);
    // 1.6.8 `PullOutHosts.kt:153` `CubicBezierEasing(.22f, .8f, .2f, 1f)`
    expect([...PAGE_EASE]).toEqual([0.22, 0.8, 0.2, 1]);
  });
});

describe('AppBottomTabBar.kt:117 `rememberTabBarCollapseState` / :381 `AppNavigationRail`', () => {
  it('L109-111 ±4f 判据，且永不消费滚动（`Offset.Zero`）', () => {
    expect(TABBAR_KT).toContain('if (available.y < -4f) collapsed = true');
    expect(TABBAR_KT).toContain('if (available.y > 4f) collapsed = false');
    expect(TABBAR_KT).toContain('return Offset.Zero');

    expect(TAB_BAR_COLLAPSE_THRESHOLD_PX).toBe(4);
    const state = new TabBarCollapseState();
    let notifications = 0;
    state.subscribe(() => {
      notifications += 1;
    });
    expect(state.collapsed).toBe(false);
    state.onPreScroll(-4); // 严格小于才收起
    expect(state.collapsed).toBe(false);
    state.onPreScroll(-4.5);
    expect(state.collapsed).toBe(true);
    // 重复同向滚动不应重复通知
    state.onPreScroll(-9);
    expect(notifications).toBe(1);
    state.onPreScroll(4.5);
    expect(state.collapsed).toBe(false);
    expect(notifications).toBe(2);
  });

  it('L377/389/394-403 rail 几何：宽 96、步长 56、内边距 10/8/6、指示块 56 高 + 20 圆角 + ink@.09', () => {
    expect(TABBAR_KT).toContain('internal val AppRailWidth = 96.dp');
    expect(TABBAR_KT).toContain('targetValue = 56.dp * selectedIndex,');
    expect(TABBAR_KT).toContain('modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)');
    expect(TABBAR_KT).toContain('.width(AppRailWidth - 20.dp).testTag("app_tab_rail")');
    expect(TABBAR_KT).toContain('shape = RoundedCornerShape(28.dp),');
    expect(TABBAR_KT).toContain('contentPadding = androidx.compose.foundation.layout.PaddingValues(6.dp),');
    expect(TABBAR_KT).toContain('.height(56.dp).clip(RoundedCornerShape(20.dp))');
    expect(TABBAR_KT).toContain('.background(colors.ink.copy(alpha = .09f)),');

    expect(AppRailWidth).toBe(96);
    expect(railMetrics.stepPx).toBe(56);
    expect(railMetrics.radiusPx).toBe(28);
    expect(railMetrics.paddingHeaderPx).toBe(10);
    expect(railMetrics.paddingVerticalPx).toBe(8);
    expect(railMetrics.contentPaddingPx).toBe(6);
    expect(railMetrics.indicatorHeightPx).toBe(56);
    expect(railMetrics.indicatorRadiusPx).toBe(20);
    expect(railMetrics.indicatorAlpha).toBe(0.09);
    expect(railMetrics.testTag).toBe('app_tab_rail');
  });

  it('L123-131 Dock 形变：`speed * .028` clamp ±24、lerp .55、投射 `.055` clamp ±.22', () => {
    expect(TABBAR_KT).toContain('- 形变 `speed * .028` clamp ±24，lerp .55，100ms 无输入回 0；');
    expect(TABBAR_KT).toContain('- 松手投射 `velocity * .055` clamp ±.22；');

    // 一次大速度 → 被 clamp 在 24，再按 .55 从 0 起步
    expect(dockStretch(0, 10_000)).toBeCloseTo(24 * 0.55, 10);
    expect(dockStretch(24, 0)).toBeCloseTo(24 - 24 * 0.55, 10);
    expect(dockProjection(10_000)).toBeCloseTo(0.22, 10);
    expect(dockProjection(-10_000)).toBeCloseTo(-0.22, 10);
    // 胶囊变换的纵向上移带负号（往下拖是 -pressure*.6）
    expect(dockCapsuleTransform(0, 1).translateY).toBeCloseTo(-0.6, 10);
    expect(roundToIntCompat(2.5)).toBe(3);
    expect(roundToIntCompat(-2.5)).toBe(-2);
  });
});

describe('LiquidBlob.kt:21 `drawLiquidBlob` —— 早退阈值与融合圆', () => {
  it('L28 intensity <= 0.02 直接不画；L32-35 距离过近退化成一个大圆', () => {
    expect(BLOB_KT).toContain('internal fun DrawScope.drawLiquidBlob(');
    expect(BLOB_KT).toContain('if (intensity <= 0.02f) return');
    expect(BLOB_KT).toContain('if (dist < radius * 0.5f) {');
    expect(BLOB_KT).toContain('drawCircle(color = color, radius = radius * (1f + 0.25f * intensity), center = to)');
  });

  it('端口可按 flow/pressure 求横纵半径；零输入时退化成正圆', () => {
    const square = drawLiquidBlob({ radius: 10, flow: 0, pressure: 0 });
    expect(square).toEqual({ rx: 10, ry: 10 });
    const stretched = drawLiquidBlob({ radius: 10, flow: 1, pressure: 1 });
    expect(stretched.rx).toBeCloseTo(11.2, 10);
    expect(stretched.ry).toBeCloseTo(9.2, 10);
  });
});

describe('MaxCardEffects.kt:40 `chromaFlowEdge` / :94 `SHIMMER_PEARL_COLORS` / :138 `addRoundRect`', () => {
  it('L43-44 默认圆角 24f / 时长 3500；非 MAX 渲染质量直接返回 this', () => {
    expect(MAXFX_KT).toContain('fun Modifier.chromaFlowEdge(');
    expect(MAXFX_KT).toContain('cornerRadiusDp: Float = 24f,');
    expect(MAXFX_KT).toContain('durationMillis: Int = 3500');
    expect(MAXFX_KT).toContain('if (LocalRenderQuality.current != RenderQuality.MAX) return this');

    expect(CHROMA_FLOW_DURATION_MS).toBe(3500);
    // 端口默认圆角 24、描边 2
    const css = chromaFlowEdgeCss({ width: 100, height: 80, primary: '#111111', secondary: '#222222' });
    expect(css).toContain('border-radius:24px');
    expect(css).toContain('border:2px solid transparent');
    // 尺寸非正 → 空串（不生成假样式）
    expect(chromaFlowEdgeCss({ width: 0, height: 80, primary: '#111111', secondary: '#222222' })).toBe('');
  });

  it('L94-98 珠光三色标：白 10% / 白 4% / 透明', () => {
    expect(MAXFX_KT).toContain('private val SHIMMER_PEARL_COLORS = listOf(');
    expect(MAXFX_KT).toContain('Color.White.copy(alpha = 0.10f),');
    expect(MAXFX_KT).toContain('Color.White.copy(alpha = 0.04f),');
    expect(MAXFX_KT).toContain('Color.Transparent');

    expect(SHIMMER_PEARL_COLORS).toHaveLength(3);
    expect(SHIMMER_PEARL_COLORS[0]).toBe('rgba(255, 255, 255, 0.1)');
    expect(SHIMMER_PEARL_COLORS[1]).toBe('rgba(255, 255, 255, 0.04)');
    expect(SHIMMER_PEARL_COLORS[2]).toBe('transparent');
  });

  it('L139-140 `addRoundRect`：圆角先夹到 `minOf(w,h)/2`', () => {
    expect(MAXFX_KT).toContain('private fun Path.addRoundRect(w: Float, h: Float, r: Float) {');
    expect(MAXFX_KT).toContain('val maxR = minOf(w, h) / 2f');
    expect(MAXFX_KT).toContain('val cr = r.coerceAtMost(maxR)');

    // 半径过大 → 夹成 20（min(100,40)/2）
    expect(addRoundRectPath(100, 40, 999)).toBe(addRoundRectPath(100, 40, 20));
    // 正常半径直接生效
    expect(addRoundRectPath(100, 40, 8)).toContain('M8,0');
    // 闭合路径以 Z 收尾（Kotlin `close()`）
    expect(addRoundRectPath(100, 40, 8).endsWith('Z')).toBe(true);
  });
});

describe('ReadingStats.kt:29 `rememberTodayCalendar` / :50 `readingRecordsForDates`', () => {
  it('L37-38 跨年也要重算（YEAR 与 DAY_OF_YEAR 双判据）', () => {
    expect(STATS_KT).toContain('fun rememberTodayCalendar(): Calendar {');
    expect(STATS_KT).toContain('if (now.get(Calendar.YEAR) != cur.get(Calendar.YEAR) ||');
    expect(STATS_KT).toContain('now.get(Calendar.DAY_OF_YEAR) != cur.get(Calendar.DAY_OF_YEAR)');
    expect(STATS_KT).toContain('delay(60_000L)');

    // 端口同判据：同一年的同一天 → 同一个 day-of-year；跨年必然不同
    expect(sameDayOfYear(new Date(2026, 0, 1), new Date(2026, 0, 1, 23, 59))).toBe(true);
    expect(sameDayOfYear(new Date(2026, 11, 31), new Date(2027, 0, 1))).toBe(false);
    // 闰年 2 月 29 与 3 月 1 是两天（`DAY_OF_YEAR` 单独比不会把它们混起来）
    expect(sameDayOfYear(new Date(2024, 1, 29), new Date(2024, 2, 1))).toBe(false);
    expect(useTodayCalendar).toBeTypeOf('function');
  });

  it('L50-53 `readingRecordsForDates`：一遍索引、保留原顺序', () => {
    expect(STATS_KT).toContain('internal fun readingRecordsForDates(records: List<ReadingRecord>, dates: List<String>): Map<String, List<ReadingRecord>> {');
    expect(STATS_KT).toContain('val included = dates.toHashSet()');
    expect(STATS_KT).toContain('return records.asSequence().filter { it.dateStr in included }.groupBy { it.dateStr }');

    const records = [
      { date: '2026-11-20', id: 1 },
      { date: '2026-11-19', id: 2 },
      { date: '2026-11-20', id: 3 },
      { date: '2026-11-18', id: 4 },
    ];
    expect(readingRecordsForDates(records, ['2026-11-20']).map((r) => r.id)).toEqual([1, 3]);
    // 未命中任何日期 → 空（不是原样返回）
    expect(readingRecordsForDates(records, ['2026-01-01'])).toEqual([]);
    expect(dateStrOf(new Date(2026, 10, 20))).toBe('2026-11-20');
  });
});

describe('Parallax.kt:19 `rememberGyroParallaxState` —— 相对基线 + sin + X 取负', () => {
  it('L54-55 `-sin(deltaRoll) * px` / `sin(deltaPitch) * px`', () => {
    expect(PARALLAX_KT).toContain('internal fun rememberGyroParallaxState(sensitivity: Dp): State<Pair<Float, Float>> {');
    expect(PARALLAX_KT).toContain('val newOffsetX = -sin(deltaRoll) * sensitivityPx');
    expect(PARALLAX_KT).toContain('val newOffsetY = sin(deltaPitch) * sensitivityPx');

    // 向右倾（roll 正）→ X 为负（内容往左让）
    const right = gyroParallaxOffset(0, 0.1, 100);
    expect(right.x).toBeLessThan(0);
    expect(right.x).toBeCloseTo(-Math.sin(0.1) * 100, 10);
    expect(right.y).toBe(0);
    // 前倾（pitch 正）→ Y 为正
    expect(gyroParallaxOffset(0.1, 0, 100).y).toBeCloseTo(Math.sin(0.1) * 100, 10);
  });

  it('sin 的上限是 ±1：90° 不会给出 2 倍（线性归一化才会）', () => {
    expect(gyroParallaxOffset(0, Math.PI / 2, 100).x).toBeCloseTo(-100, 10);
    expect(gyroParallaxOffset(0, -Math.PI / 2, 100).x).toBeCloseTo(100, 10);
    expect(Math.abs(gyroParallaxOffset(0, Math.PI, 100).x)).toBeLessThanOrEqual(100);
  });

  it('L22 `with(density) { sensitivity.toPx() }`：同一 Dp 在不同 DPI 上幅值不同', () => {
    expect(PARALLAX_KT).toContain('val sensitivityPx = remember(sensitivity) { with(density) { sensitivity.toPx() } }');
    expect(gyroSensitivityPx(10, 2)).toBe(20);
    expect(gyroSensitivityPx(10, 3)).toBe(30);
  });

  it('L45-46 首帧只建立基线（偏移保持 0），之后不再改基线', () => {
    expect(PARALLAX_KT).toContain('baselineOrientation');

    const first = gyroParallaxSample(null, 0.3, 0.4, 50);
    expect(first.established).toBe(true);
    expect(first.offset).toEqual(GYRO_OFFSET_ZERO);
    // 第二帧用同一基线算差
    const second = gyroParallaxSample(first.baseline, 0.4, 0.4, 50);
    expect(second.established).toBe(false);
    expect(second.offset.y).toBeCloseTo(Math.sin(0.1) * 50, 10);
    expect(second.baseline).toEqual(first.baseline);
  });

  it('L68-78 无传感器 → 恒 0 且不建基线；dispose 清空基线并把偏移归零', () => {
    // 构造签名是 `constructor(sensitivityPx, hasSensor = true)`
    const sampler = new GyroParallaxSampler(50, false);
    expect(sampler.sample(0.5, 0.5)).toEqual(GYRO_OFFSET_ZERO);
    expect(sampler.currentBaseline).toBeNull();
    sampler.dispose();
    expect(sampler.value).toEqual(GYRO_OFFSET_ZERO);

    const live = new GyroParallaxSampler(50);
    live.sample(0.5, 0.5); // 建立基线
    expect(live.sample(0.6, 0.5).y).not.toBe(0);
    expect(live.value.y).toBeCloseTo(Math.sin(0.1) * 50, 10);
    live.dispose();
    expect(live.value).toEqual(GYRO_OFFSET_ZERO);
    expect(live.currentBaseline).toBeNull();
    // dispose 后基线清空 → 下一帧重新建立基线（偏移回到 0）
    expect(live.sample(0.9, 0.9)).toEqual(GYRO_OFFSET_ZERO);
  });
});

/** Kotlin `now.get(YEAR) != cur.get(YEAR) || now.get(DAY_OF_YEAR) != cur.get(DAY_OF_YEAR)` 的投影。 */
function sameDayOfYear(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && dayOfYear(a) === dayOfYear(b);
}

function dayOfYear(d: Date): number {
  const start = new Date(d.getFullYear(), 0, 1);
  return Math.floor((d.getTime() - start.getTime()) / 86_400_000);
}
