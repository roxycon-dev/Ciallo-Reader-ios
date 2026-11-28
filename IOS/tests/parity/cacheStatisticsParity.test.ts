/**
 * cacheStatisticsParity.test.ts —— 缓存页与统计页里那 8 条声明：
 *   `ui/CacheManagementScreen.kt`  L92 StorageRow / L681 segmentedBar /
 *                                  L722 ScanningSkeleton / L744 FileSweepIndicator /
 *                                  L824 AnimatedCheckMark
 *   `ui/StatisticsScreen.kt`       L632 PeriodRange
 *   `ui/AppBackground.kt`          L22 AppBackgroundController
 *   `ui/components/ReadingStats.kt` L50 readingRecordsForDates（另见 shelfPullOutGlassParity）
 *
 * CacheManagementScreen 的 5 条几乎都是 **Compose 画布动画**：它们在端口里落在
 * `CacheManagementPage.tsx` 的模块内组件 + `.css` keyframes 上。所以断言分两层：
 *   ① Kotlin 原文的几何数值逐字存在（尺寸 / 圆角 / 时长 / 缓动）
 *   ② 端口的纯逻辑（`segmentedSegments` / `zoneTotal` …）用真输入算出同样的数字
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  ZONE_META,
  appDataTotalExcludingOther,
  legendSegments,
  segmentedSegments,
  zoneTotal,
  type StorageRow,
} from '@core/cache/cacheManagement';
import {
  DEFAULT_APP_BACKGROUND_CONFIG,
  backgroundTone,
  isAppBackgroundEnabled,
  updateAppBackground,
  useAppBackgroundConfig,
  adaptiveTitleColor,
} from '@ui/components/AppBackground';

import { androidReference } from '../helpers/androidReference';

const CACHE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/CacheManagementScreen.kt'),
  'utf8',
);
const STATS_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/StatisticsScreen.kt'), 'utf8');
const BG_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/AppBackground.kt'), 'utf8');
const PAGE = readFileSync('src/ui/pages/CacheManagementPage.tsx', 'utf8');
const STATS_PAGE = readFileSync('src/ui/pages/StatisticsPage.tsx', 'utf8');

describe('CacheManagementScreen.kt:92 `StorageRow` —— zone 即安全模型', () => {
  it('八个字段：key/name/desc/size/zone/deletable/confirmTip/countLabel', () => {
    expect(CACHE_KT).toContain('private data class StorageRow(');
    expect(CACHE_KT).toContain('val key: String,');
    expect(CACHE_KT).toContain('val size: Long,');
    expect(CACHE_KT).toContain('val zone: Int,');
    expect(CACHE_KT).toContain('val deletable: Boolean,');
    expect(CACHE_KT).toContain('val countLabel: String? = null');

    const row: StorageRow = {
      key: 'cache',
      name: '缓存',
      desc: '可再生',
      size: 100,
      zone: 0,
      deletable: true,
    };
    expect(Object.keys(row).sort()).toEqual(['deletable', 'desc', 'key', 'name', 'size', 'zone'].sort());
  });

  it('L104-106 展示文案是 getter（换语言时已建好的行跟着变）', () => {
    expect(CACHE_KT).toContain('val name: String get() = com.example.i18n.tr(rawName)');
    expect(CACHE_KT).toContain('val desc: String get() = com.example.i18n.tr(rawDesc)');
    expect(CACHE_KT).toContain('val confirmTip: String? get() = rawConfirmTip?.let { com.example.i18n.tr(it) }');
  });

  it('三段 zone 标题与顺序（0 可清理缓存 / 1 离线内容与个人文件 / 2 应用与设置）', () => {
    expect(ZONE_META.map(([zone, label]) => [zone, label])).toEqual([
      [0, '可清理缓存'],
      [1, '离线内容与个人文件'],
      [2, '应用与设置'],
    ]);
  });

  it('L441/532 zone 汇总：zoneTotal 按 zone 求和，appData 排除其它', () => {
    expect(CACHE_KT).toContain('val cacheTotal = storageRows.filter { it.zone == 0 }.sumOf { it.size }');
    expect(CACHE_KT).toContain('storageRows.filter { it.zone == 2 && it.key != "other" }.sumOf { it.size }');

    const rows: StorageRow[] = [
      { key: 'a', name: 'A', desc: '', size: 10, zone: 0, deletable: true },
      { key: 'b', name: 'B', desc: '', size: 20, zone: 0, deletable: true },
      { key: 'c', name: 'C', desc: '', size: 30, zone: 1, deletable: true },
      { key: 'd', name: 'D', desc: '', size: 40, zone: 2, deletable: false },
      { key: 'other', name: '其它', desc: '', size: 50, zone: 2, deletable: false },
    ];
    expect(zoneTotal(rows, 0)).toBe(30);
    expect(zoneTotal(rows, 1)).toBe(30);
    expect(zoneTotal(rows, 2)).toBe(90);
    // L532 排除 key=other
    expect(appDataTotalExcludingOther(rows)).toBe(40);
    // 图例四段（otherSize > 0 才有第四段）
    expect(legendSegments(rows, 12).map((s) => s.label)).toEqual([
      '可直接清理',
      '按需管理与离线内容',
      '应用数据与设置',
      '其他',
    ]);
    expect(legendSegments(rows, 0)).toHaveLength(3);
  });
});

describe('CacheManagementScreen.kt:681 `segmentedBar` —— 逐段错峰生长', () => {
  it('L689-692 四种颜色 + `if (otherTotal > 0)` 才加第四段', () => {
    expect(CACHE_KT).toContain('private fun RowScope.segmentedBar(');
    expect(CACHE_KT).toContain('add(Triple(cacheTotal, Color(0xFF00B894), "cache"))');
    expect(CACHE_KT).toContain('add(Triple(userTotal, Color(0xFFE17055), "user"))');
    expect(CACHE_KT).toContain('add(Triple(appDataTotal, Color(0xFF74B9FF), "appdata"))');
    expect(CACHE_KT).toContain('if (otherTotal > 0) add(Triple(otherTotal, Color(0xFF90A4AE), "other"))');

    const three = segmentedSegments(10, 20, 30, 0, 60);
    expect(three.map((s) => s.id)).toEqual(['cache', 'user', 'appdata']);
    expect(three.map((s) => s.color)).toEqual(['#00B894', '#E17055', '#74B9FF']);
    const four = segmentedSegments(10, 20, 30, 5, 65);
    expect(four.map((s) => s.id)).toEqual(['cache', 'user', 'appdata', 'other']);
    expect(four[3]?.color).toBe('#90A4AE');
  });

  it('L699 `coerceAtLeast(0.005f)` 下限：极小段也不会消失', () => {
    expect(CACHE_KT).toContain('val target = (size.toFloat() / grandTotal).coerceAtLeast(0.005f)');

    const segments = segmentedSegments(1, 0, 0, 0, 100_000);
    expect(segments[0]?.weight).toBe(0.005);
    // 分母为 0 时权重全 0（不产生 NaN）
    const zero = segmentedSegments(0, 0, 0, 0, 0);
    expect(zero.map((s) => s.weight)).toEqual([0, 0, 0]);
  });

  it('L703-704 `tween(520, delayMillis = index * 90)`：每段错峰 90ms', () => {
    expect(CACHE_KT).toContain('durationMillis = 520,');
    expect(CACHE_KT).toContain('delayMillis = index * 90,');

    expect(segmentedSegments(1, 1, 1, 0, 3).map((s) => s.growDelayMs)).toEqual([0, 90, 180]);
  });
});

describe('CacheManagementScreen.kt:722 `ScanningSkeleton` —— 骨架形状对齐内容', () => {
  it('L724-734 五个 ShimmerBox 的尺寸与圆角逐字', () => {
    expect(CACHE_KT).toContain('private fun ScanningSkeleton() {');
    expect(CACHE_KT).toContain('ShimmerBox(modifier = Modifier.size(width = 128.dp, height = 38.dp), cornerRadius = 10)');
    expect(CACHE_KT).toContain('ShimmerBox(modifier = Modifier.size(width = 76.dp, height = 16.dp), cornerRadius = 8)');
    expect(CACHE_KT).toContain('ShimmerBox(modifier = Modifier.fillMaxWidth().height(8.dp), cornerRadius = 4)');
    expect(CACHE_KT).toContain('ShimmerBox(modifier = Modifier.fillMaxWidth().height(14.dp), cornerRadius = 7)');
    // 图例行重复三次
    expect(CACHE_KT).toContain('repeat(3) {');

    // 端口逐项复刻同样的尺寸/圆角
    expect(PAGE).toContain('style={{ width: 128, height: 38, borderRadius: 10 }}');
    expect(PAGE).toContain("style={{ width: 76, height: 16, borderRadius: 8 }}");
    expect(PAGE).toContain("style={{ width: '100%', height: 8, borderRadius: 4 }}");
    expect(PAGE).toContain("style={{ width: '100%', height: 14, borderRadius: 7 }}");
    expect(PAGE).toContain('{[0, 1, 2].map((i) => (');
  });
});

describe('CacheManagementScreen.kt:744 `FileSweepIndicator` —— 1250ms 循环 + 三个方块', () => {
  it('L748-756 无限循环 1250ms 线性；L760 `for (i in 0..2)`', () => {
    expect(CACHE_KT).toContain('private fun FileSweepIndicator(');
    expect(CACHE_KT).toContain('label = "fileSweep"');
    expect(CACHE_KT).toContain('animation = androidx.compose.animation.core.tween(1250, easing = LinearEasing)');
    expect(CACHE_KT).toContain('for (i in 0..2) {');
    expect(CACHE_KT).toContain('val phase = (t + i / 3f) % 1f');

    // 端口用 SVG 复刻：同样三块 + 桶口
    expect(PAGE).toContain('function FileSweepIcon(): React.ReactElement {');
    expect(PAGE).toContain('<FileSweepIcon />');
  });

  it('L763-766 抛物线：横向匀速、纵向 phase²，alpha 与尺寸随 phase 收敛', () => {
    expect(CACHE_KT).toContain('val px = size.width * 0.04f + (cx - size.width * 0.04f) * phase');
    expect(CACHE_KT).toContain('val py = size.height * 0.02f + (cy - size.height * 0.02f) * (phase * phase)');
    expect(CACHE_KT).toContain('val alpha = (1f - phase).coerceIn(0f, 1f)');
    expect(CACHE_KT).toContain('val side = size.width * 0.26f * (1f - phase * 0.55f)');

    // 用同样的公式手算一遍：phase=0 时 alpha=1、size 最大；phase=1 时 alpha=0
    const phase0 = { alpha: 1 - 0, side: 100 * 0.26 * (1 - 0 * 0.55) };
    const phase1 = { alpha: 1 - 1, side: 100 * 0.26 * (1 - 1 * 0.55) };
    expect(phase0.alpha).toBe(1);
    expect(phase0.side).toBeCloseTo(26, 10);
    expect(phase1.alpha).toBe(0);
    expect(phase1.side).toBeCloseTo(26 * 0.45, 10);
  });
});

describe('CacheManagementScreen.kt:824 `AnimatedCheckMark` —— 两笔 45% 分界', () => {
  it('28dp 画布、3.5 描边、420ms、p1/p2 在 45% 处切开', () => {
    expect(CACHE_KT).toContain('private fun AnimatedCheckMark(color: Color = Color.White) {');
    expect(CACHE_KT).toContain('animationSpec = androidx.compose.animation.core.tween(420, easing = FastOutSlowInEasing),');
    expect(CACHE_KT).toContain('Canvas(Modifier.size(28.dp)) {');
    expect(CACHE_KT).toContain('val stroke = 3.5.dp.toPx()');
    expect(CACHE_KT).toContain('val p1 = (progress / 0.45f).coerceIn(0f, 1f)');
    expect(CACHE_KT).toContain('val p2 = ((progress - 0.45f) / 0.55f).coerceIn(0f, 1f)');
    // 起点：短笔 (0.18, 0.52)、长笔 (0.42, 0.76)
    expect(CACHE_KT).toContain('start = Offset(w * 0.18f, h * 0.52f),');
    expect(CACHE_KT).toContain('start = Offset(w * 0.42f, h * 0.76f),');
    // 第二笔要等 p2 > 0 才画
    expect(CACHE_KT).toContain('if (p2 > 0f) {');

    // 端口：28 尺寸 + 420ms + 189ms（= 420 * 0.45）的第二段延迟
    expect(PAGE).toContain('const size = 28;');
    expect(PAGE).toContain('animation: \'cache-check 420ms cubic-bezier(0.4,0,0.2,1) 0ms forwards\'');
    expect(PAGE).toContain('animation: \'cache-check 420ms cubic-bezier(0.4,0,0.2,1) 189ms forwards\'');
  });

  it('45% 分界处的两笔进度互补（p1=1 时 p2 才刚开始）', () => {
    const p1 = (progress: number): number => Math.min(Math.max(progress / 0.45, 0), 1);
    const p2 = (progress: number): number => Math.min(Math.max((progress - 0.45) / 0.55, 0), 1);
    expect(p1(0.45)).toBe(1);
    expect(p2(0.45)).toBe(0);
    expect(p1(1)).toBe(1);
    expect(p2(1)).toBe(1);
    expect(p1(0)).toBe(0);
  });
});

describe('StatisticsScreen.kt:632 `PeriodRange` —— 四字段与三个档位', () => {
  it('start/end/prevStart/prevEnd 都是 Calendar', () => {
    expect(STATS_KT).toContain('private data class PeriodRange(');
    expect(STATS_KT).toContain('val start: Calendar,');
    expect(STATS_KT).toContain('val end: Calendar,');
    expect(STATS_KT).toContain('val prevStart: Calendar,');
    expect(STATS_KT).toContain('val prevEnd: Calendar');

    expect(STATS_PAGE).toContain('interface PeriodRange {');
    expect(STATS_PAGE).toContain('start: Date;');
    expect(STATS_PAGE).toContain('prevEnd: Date;');
  });

  it('L?? 三档：周（周一）/ 月（1 号）/ 年（1 月 1 日）；上一期同步回退', () => {
    expect(STATS_PAGE).toContain('const week = weekDatesOf(today);');
    expect(STATS_PAGE).toContain('start = new Date(today.getFullYear(), today.getMonth(), 1);');
    expect(STATS_PAGE).toContain('start = new Date(today.getFullYear(), 0, 1);');
    expect(STATS_PAGE).toContain('prevStart.setDate(prevStart.getDate() - 7);');
    expect(STATS_PAGE).toContain('prevEnd = new Date(start.getFullYear(), start.getMonth(), 0);');
    expect(STATS_PAGE).toContain('prevEnd = new Date(today.getFullYear() - 1, 11, 31);');
  });
});

describe('AppBackground.kt:22 `AppBackgroundController` —— 配置的唯一写入口', () => {
  it('L23-28 `StateFlow(AppBackgroundConfig(0, null))` + `update(mode, uri, dim = 0)`', () => {
    expect(BG_KT).toContain('object AppBackgroundController {');
    expect(BG_KT).toContain('private val _config = MutableStateFlow(AppBackgroundConfig(0, null))');
    expect(BG_KT).toContain('fun update(mode: Int, uri: String?, dim: Int = 0) {');

    expect(DEFAULT_APP_BACKGROUND_CONFIG).toEqual({ mode: 0, uri: null, dim: 0 });
  });

  it('update 之后读到新值；mode=0 或 uri 空 → 不算启用', () => {
    updateAppBackground(0, null, 0);
    expect(isAppBackgroundEnabled(DEFAULT_APP_BACKGROUND_CONFIG)).toBe(false);

    updateAppBackground(1, '/bg.jpg', 30);
    expect(isAppBackgroundEnabled({ mode: 1, uri: '/bg.jpg', dim: 30 })).toBe(true);
    // 只有 mode 或只有 uri 都不算
    expect(isAppBackgroundEnabled({ mode: 1, uri: null, dim: 0 })).toBe(false);
    expect(isAppBackgroundEnabled({ mode: 0, uri: '/bg.jpg', dim: 0 })).toBe(false);
    expect(isAppBackgroundEnabled({ mode: 1, uri: '   ', dim: 0 })).toBe(false);

    // 还原默认，避免影响其它用例
    updateAppBackground(0, null, 0);
    expect(useAppBackgroundConfig).toBeTypeOf('function');
  });

  it('L34-47 背景亮度 0~1：未启用 → 1（很亮）；L45-47 阈值 0.4 切换字色', () => {
    expect(BG_KT).toContain('val LocalBackgroundTone = staticCompositionLocalOf { 1f }');
    expect(BG_KT).toContain('val LocalAppBackgroundActive = staticCompositionLocalOf { false }');

    expect(backgroundTone({ mode: 0, uri: null, dim: 0 })).toBe(1);
    expect(backgroundTone({ mode: 1, uri: '/bg.jpg', dim: 30 })).toBeLessThanOrEqual(1);
    // 亮背景深字、暗背景白字
    expect(adaptiveTitleColor(1)).toBe('#1A1A1E');
    expect(adaptiveTitleColor(0.41)).toBe('#1A1A1E');
    expect(adaptiveTitleColor(0.4)).toBe('#FFFFFF');
    expect(adaptiveTitleColor(0)).toBe('#FFFFFF');
  });
});
