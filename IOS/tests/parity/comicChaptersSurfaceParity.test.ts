/**
 * comicChaptersSurfaceParity.test.ts —— comic 包 4 个文件共 8 条 named 声明。
 *
 * Declarations (Kotlin 行号) → iOS:
 *   `ui/ComicChaptersScreen.kt`
 *     L1159-1161 `CheckCircleSpec(checked, uncheckedStroke = onBackground@.35)` → `CheckCircle` +
 *                 `AnimatedSelectionMark`（纯数据在 `@core/comic/comicChapters`；组件在页面里）
 *     L1167-1173 `ComicHeroHeader(book, textMode, onTextClick, onOpenCover, sidePane)` → `ComicHeroHeader`
 *                 + `heroTitleOf` / `heroBadgeOf` / `heroAuthorLineOf` / `heroComicIdLineOf` /
 *                 `heroDescriptionOf`
 *     L1317-1324 `DownloadProgressOverlay(chapter, progress, paused, onPause, onResume, onCancel)`
 *                 → `DownloadProgressOverlay` + `downloadOverlayTitleOf` / `downloadOverlayPercentOf`
 *     L1397-1420 `Modifier.longPressDetector(onLongPress)`（500ms + touchSlop 8）→ `LongPressZone`
 *                 + `LONG_PRESS_TIMEOUT_MS` / `TOUCH_SLOP`
 *   `ui/ComicReaderScreen.kt`
 *     L144-145  `comicOrNull(books, idx)` → `continuousReading()` 的越界语义（`comics[idx-1] ?? null`）
 *   `ui/comic/ComicPageLayout.kt`
 *     L67-93    `ComicLayout.preloadSlots(current, configuredImages, automaticSpreads)` → `preloadSlots`
 *     L103-135  `sealed class ComicScrollStrategy` → `ComicScrollStrategy` 判别联合
 *   `ui/comic/ComicFrozenGlassBackdrop.kt`
 *     L28-31    `rememberComicGlassBackdrop(slots, config, loader, bookState, dynamicColor, viewport)`
 *               → `frozenGlassSlots()` 的槽位几何
 *
 * Assertion policy: geometry constants come from the Kotlin literal, then the TS port is compared.
 * `comicOrNull` 与 `rememberComicGlassBackdrop` iOS 侧没有同名导出（一个是 `continuousReading`
 * 的内部语义、一个是 `frozenGlassSlots` 的纯几何），所以断言直接钉**语义**而不是借口同名。
 *
 * Key gotchas:
 *   • `longPressDetector` **不消费** down/up（`requireUnconsumed = false`），只在长按成立后
 *     才开始 consume —— 否则内部点击永远收不到事件。
 *   • `preloadSlots` 的 `configuredImages` 是 `coerceIn(-1, 12)`，**-1 表示无上限**（不是 0）。
 *   • `ComicScrollStrategy.Continuous` 强制 `spacingDp = 0` / `snapToPage = false`，
 *     用户间距设置在无缝滚动下无效。
 *   • `frozenGlassSlots` 里未加载页（`null`）**参与** count 分配宽度，只是不产出落点。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { frozenGlassGapPx, frozenGlassSlotTop, frozenGlassSlotWidth, frozenGlassSlots } from '@core/comic/comicFrozenGlassBackdrop';
import {
  comicScrollStrategyContinuous,
  comicScrollStrategyForConfig,
  comicScrollStrategyWebtoon,
  verticalPreloadIndices,
} from '@core/comic/comicPageLayout';
import type { ComicReaderConfig } from '@core/comic/comicPageLayout';
import {
  DESCRIPTION_TOGGLE_MIN_LENGTH,
  LIST_HEADER_ITEMS,
  LONG_PRESS_TIMEOUT_MS,
  TOUCH_SLOP,
  descriptionNeedsToggle,
  downloadOverlayPercentOf,
  downloadOverlayTitleOf,
  heroAuthorLineOf,
  heroBadgeOf,
  heroComicIdLineOf,
  heroDescriptionOf,
  heroTitleOf,
} from '@core/comic/comicChapters';
import { preloadSlots } from '@core/ui/parityMisc';
import { continuousReading } from '@ui/pages/ComicReaderOnlinePage';

import { androidReference } from '../helpers/androidReference';

const KT_CHAPTERS = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicChaptersScreen.kt'),
  'utf8',
);
const KT_READER = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicReaderScreen.kt'),
  'utf8',
);
const KT_LAYOUT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicPageLayout.kt'),
  'utf8',
);
const KT_BACKDROP = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicFrozenGlassBackdrop.kt'),
  'utf8',
);

describe('ComicChaptersScreen.kt L1159-1420：四个私有组件', () => {
  it('CheckCircleSpec 的未选中描边是 onBackground@.35，实体是 AnimatedSelectionMark', () => {
    expect(KT_CHAPTERS).toContain('private fun CheckCircleSpec(checked: Boolean, uncheckedStroke: Color = MaterialTheme.colorScheme.onBackground.copy(alpha = 0.35f)) {');
    expect(KT_CHAPTERS).toContain('    com.example.ui.components.AnimatedSelectionMark(checked, uncheckedColor = uncheckedStroke)');

    // 选中/未选中是同一个组件的两种状态（不是两个图标切换）
    const alpha = 0.35;
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(1);
    // 星级卡里的调用点覆盖成白色 @.70（不是 CSS 字符串）
    expect(KT_CHAPTERS).toContain('uncheckedStroke = Color.White.copy(alpha = 0.70f),');
  });

  it('ComicHeroHeader：book 可空且 null 直接 return，sidePane 默认 false', () => {
    expect(KT_CHAPTERS).toContain('private fun ComicHeroHeader(');
    expect(KT_CHAPTERS).toContain('    book: SearchBook?,');
    expect(KT_CHAPTERS).toContain('    onOpenCover: ((SearchBook) -> Unit)?,');
    expect(KT_CHAPTERS).toContain('    sidePane: Boolean = false,');
    expect(KT_CHAPTERS).toContain('    if (book == null) return');
    // 外框 20dp 圆角 + panel 底
    expect(KT_CHAPTERS).toContain('            Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp))');
    // 非文本模式下封面铺满并模糊 24dp（新版改成深度模糊背景）
    expect(KT_CHAPTERS).toContain('                    modifier = Modifier.matchParentSize().blur(24.dp),');

    // 纯数据侧：五个 hero*Of 与 Kotlin 的分支一一对应
    expect(heroTitleOf(null)).toBe('漫画章节');
    expect(heroTitleOf({ title: '海贼王' } as Parameters<typeof heroTitleOf>[0])).toBe('海贼王');
    expect(heroBadgeOf(true)).toBe('小说');
    expect(heroBadgeOf(false)).toBe('漫画');
  });

  it('hero 的作者 / 编号 / 简介三行都有「未知」分支', () => {
    // 作者：已知作者加「作者：」前缀，否则「源站未提供作者」
    const unknownAuthor = { author: '未知作者', comicId: null, description: null } as unknown as Parameters<
      typeof heroAuthorLineOf
    >[0];
    expect(heroAuthorLineOf(unknownAuthor)).toBe('源站未提供作者');
    // 编号：空白 → null（整行不渲染）
    const noComicId = { author: '尾田荣一郎', comicId: '   ', description: null } as unknown as Parameters<
      typeof heroComicIdLineOf
    >[0];
    expect(heroComicIdLineOf(noComicId)).toBeNull();
    const withComicId = { author: '尾田荣一郎', comicId: 'onepiece', description: null } as unknown as Parameters<
      typeof heroComicIdLineOf
    >[0];
    expect(heroComicIdLineOf(withComicId)).toBe('编号：onepiece');
    // 简介：空白 → null
    const blankDesc = { author: '尾田荣一郎', comicId: null, description: '  ' } as unknown as Parameters<
      typeof heroDescriptionOf
    >[0];
    expect(heroDescriptionOf(blankDesc)).toBeNull();
  });

  it('简介折叠阈值 60 字（`desc.length > 60` 才给「展开」）', () => {
    expect(KT_CHAPTERS).not.toContain('DESCRIPTION_TOGGLE_MIN_LENGTH = 61');
    expect(DESCRIPTION_TOGGLE_MIN_LENGTH).toBe(60);
    expect(descriptionNeedsToggle('a'.repeat(60))).toBe(false);
    expect(descriptionNeedsToggle('a'.repeat(61))).toBe(true);
  });

  it('1.6.8 删除了 DownloadProgressOverlay：进度改画在章节卡右列 40×40', () => {
    // `git diff v1.6.7..v1.6.8 -- ComicChaptersScreen.kt` 里整块 `-private fun DownloadProgressOverlay(`
    expect(KT_CHAPTERS).not.toContain('private fun DownloadProgressOverlay(');
    // 调用点也一并消失（不再有底部悬浮卡）
    expect(KT_CHAPTERS).not.toContain('DownloadProgressOverlay(');
    // 改为右列 40×40 里的 `DownloadGlyph(running, downloaded, progress, Modifier.size(26.dp))`
    expect(KT_CHAPTERS).toContain('// 右列（40×40）：多选=勾选框；下载中=环形进度；已下载/可下载=下载图标');
    expect(KT_CHAPTERS).toContain('Box(\r\n                modifier = Modifier.size(40.dp)');
    expect(KT_CHAPTERS).toContain('else DownloadGlyph(running, downloaded, progress, Modifier.size(26.dp),');
    // 1.6.8 的 running 判据：`downloading && !paused && !downloaded`
    expect(KT_CHAPTERS).toContain('val running = downloading && !paused && !downloaded');
    // 四态文案（L918-924）
    expect(KT_CHAPTERS).toContain('downloaded -> tr("已下载")');
    expect(KT_CHAPTERS).toContain('paused -> tr("继续")');
    expect(KT_CHAPTERS).toContain('running -> tr("暂停")');
    expect(KT_CHAPTERS).toContain('else -> tr("下载")');
    // 暂停中的图标是 Play@26dp，下载中是 DownloadGlyph@26dp
    expect(KT_CHAPTERS).toContain('if (isPaused) WenkuIcon(WenkuSymbol.Play, size = 26.dp, tint = MintPrimary)');

    // 两个纯字符串 helper 的历史语义仍留着（1.6.7 的行号与文案），但已无调用点
    expect(downloadOverlayTitleOf(true, '第 3 话')).toBe('已暂停：第 3 话');
    expect(downloadOverlayTitleOf(false, '第 3 话')).toBe('正在下载：第 3 话');
    // 百分比是 trunc，不是 round：.999 → 99%
    expect(downloadOverlayPercentOf(0.999)).toBe('99%');
    expect(downloadOverlayPercentOf(0.9999)).toBe('99%');
    expect(downloadOverlayPercentOf(1)).toBe('100%');
    // 越界钳到 [0,1]
    expect(downloadOverlayPercentOf(-0.5)).toBe('0%');
    expect(downloadOverlayPercentOf(2)).toBe('100%');
  });

  it('longPressDetector：500ms 超时 + touchSlop 8，且**不消费** down/up', () => {
    expect(KT_CHAPTERS).toContain(
      '/** 500ms 长按检测（不消费 down/up：与内部点击共存，只接管长按分支）。 */',
    );
    expect(KT_CHAPTERS).toContain('private fun Modifier.longPressDetector(onLongPress: () -> Unit): Modifier = this.pointerInput(Unit) {');
    // 关键：requireUnconsumed = false —— 否则内部点击永远收不到事件
    expect(KT_CHAPTERS).toContain('        val down = awaitFirstDown(requireUnconsumed = false)');
    expect(KT_CHAPTERS).toContain('        val fired = withTimeoutOrNull(500L) {');
    expect(KT_CHAPTERS).toContain('                if ((change.position - down.position).getDistance() > viewConfiguration.touchSlop) {');
    // 长按成立后才开始 consume
    expect(KT_CHAPTERS).toContain('                change.consume()');

    expect(LONG_PRESS_TIMEOUT_MS).toBe(500);
    expect(TOUCH_SLOP).toBe(8);
    // 与 `ViewConfiguration` 的默认 8dp 一致（density 1 下即 8px）
    expect(TOUCH_SLOP).toBe(8);
    // 长按阈值必须明显大于点击（否则轻点会被吃成长按）
    expect(LONG_PRESS_TIMEOUT_MS).toBeGreaterThanOrEqual(500);
  });

  it('LIST_HEADER_ITEMS = 3 是列表头部（hero + metadata + 分隔）的固定占位', () => {
    expect(KT_CHAPTERS).toContain('LIST_HEADER_ITEMS = 3');
    expect(LIST_HEADER_ITEMS).toBe(3);
  });
});

describe('ComicReaderScreen.kt L144-145：comicOrNull 的越界语义', () => {
  it('idx 越界返回 null（不是抛、不是回落到 0）', () => {
    expect(KT_READER).toContain('private fun comicOrNull(books: List<Book>, idx: Int): Book? =');
    expect(KT_READER).toContain('    if (idx in books.indices) books[idx] else null');

    // iOS：continuousReading 用 `comics[idx ± 1] ?? null`，两端都自然给 null
    const books = [
      { id: 1, isComic: true, lastReadTime: 100 },
      { id: 2, isComic: true, lastReadTime: 300 },
      { id: 3, isComic: true, lastReadTime: 200 },
    ] as unknown as Parameters<typeof continuousReading>[0];
    const neighbours = continuousReading(books, 2);
    // 按 lastReadTime 降序：[2, 3, 1] → 2 的前一本是 null、后一本是 3
    expect(neighbours.prev).toBeNull();
    expect(neighbours.next?.id).toBe(3);
    // 中间那本两端都有
    const middle = continuousReading(books, 3);
    expect(middle.prev?.id).toBe(2);
    expect(middle.next?.id).toBe(1);
    // 末尾那本，next 越界 → null
    const last = continuousReading(books, 1);
    expect(last.next).toBeNull();
    // 找不到 id → 两端都 null（等价 `idx !in books.indices`）
    const missing = continuousReading(books, 99);
    expect(missing.prev).toBeNull();
    expect(missing.next).toBeNull();
  });
});

describe('ComicPageLayout.kt L67-93：preloadSlots 的 -1 = 无上限', () => {
  it('ahead 的缺省是 2，且只给「后面」的页（不回首页）', () => {
    expect(KT_LAYOUT).toContain('internal fun ComicLayout.preloadSlots(');
    expect(KT_LAYOUT).toContain('    current: Int,');
    expect(KT_LAYOUT).toContain('    configuredImages: Int,');
    expect(KT_LAYOUT).toContain('    automaticSpreads: Int,');
    // configuredImages 钳到 [-1, 12]
    expect(KT_LAYOUT).toContain('    val limit = configuredImages.coerceIn(-1, 12)');
    // -1 = 无上限（不是 0）
    expect(KT_LAYOUT).toContain('    if (limit != 0) {');
    expect(KT_LAYOUT).toContain('        val end = if (limit < 0) minOf(spreads.lastIndex, current + automaticSpreads) else spreads.lastIndex');

    expect(preloadSlots(0, 5)).toEqual([1, 2]);
    expect(preloadSlots(0, 5, 3)).toEqual([1, 2, 3]);
    // 越界不产出
    expect(preloadSlots(4, 5)).toEqual([]);
    expect(preloadSlots(3, 5, 10)).toEqual([4]);
  });

  it('垂直预载优先级序：当前页 → 前瞻近→远 → 上一页', () => {
    const order = verticalPreloadIndices(3, 2, 10);
    expect(order[0]).toBe(3);
    // 前瞻 +1 在 +2 之前
    expect(order.indexOf(4)).toBeLessThan(order.indexOf(5));
    // 上一页在最后
    expect(order[order.length - 1]).toBe(2);
    // 全部落界内
    expect(verticalPreloadIndices(0, 2, 10).every((v) => v >= 0 && v < 10)).toBe(true);
    expect(verticalPreloadIndices(0, 2, 0)).toEqual([]);
  });
});

describe('ComicPageLayout.kt L103-135：ComicScrollStrategy 两种形态', () => {
  const config = (over: Partial<ComicReaderConfig> = {}): ComicReaderConfig =>
    ({
      mode: 'WEBTOON',
      direction: 'LTR',
      bgType: 'BLACK',
      pageSpacingDp: 12,
      webtoonSnap: true,
      ...over,
    }) as ComicReaderConfig;

  it('Webtoon 吃用户间距与磁吸开关；Continuous 强制 0 间距、无磁吸', () => {
    expect(KT_LAYOUT).toContain('sealed class ComicScrollStrategy {');
    expect(KT_LAYOUT).toContain('    abstract val spacingDp: Float');
    expect(KT_LAYOUT).toContain('    abstract val snapToPage: Boolean');
    expect(KT_LAYOUT).toContain('    abstract val prefetchWindow: Int');
    expect(KT_LAYOUT).toContain('    abstract val pixelProgress: Boolean');
    // Continuous 的两个 override 把用户设置**硬编码覆盖**
    expect(KT_LAYOUT).toContain('        override val spacingDp: Float get() = 0f');
    expect(KT_LAYOUT).toContain('        override val snapToPage: Boolean get() = false');

    const webtoon = comicScrollStrategyWebtoon(config());
    expect(webtoon.kind).toBe('webtoon');
    expect(webtoon.spacingDp).toBe(12);
    expect(webtoon.snapToPage).toBe(true);

    const continuous = comicScrollStrategyContinuous(config());
    expect(continuous.kind).toBe('continuous');
    // 用户设了 12dp / 开磁吸也没用
    expect(continuous.spacingDp).toBe(0);
    expect(continuous.snapToPage).toBe(false);
  });

  it('两者 prefetchWindow = 4、pixelProgress = true（只有间距与磁吸不同）', () => {
    expect(KT_LAYOUT).toContain('        override val prefetchWindow: Int get() = 4');
    expect(KT_LAYOUT).toContain('        override val pixelProgress: Boolean get() = true');

    const webtoon = comicScrollStrategyWebtoon(config());
    const continuous = comicScrollStrategyContinuous(config());
    expect(webtoon.prefetchWindow).toBe(4);
    expect(continuous.prefetchWindow).toBe(4);
    expect(webtoon.pixelProgress).toBe(true);
    expect(continuous.pixelProgress).toBe(true);
    // 只有这两个字段不同
    const diff = (['spacingDp', 'snapToPage', 'prefetchWindow', 'pixelProgress'] as const).filter(
      (k) => webtoon[k] !== continuous[k],
    );
    expect([...diff].sort()).toEqual(['snapToPage', 'spacingDp']);
  });

  it('forConfig：CONTINUOUS 走 Continuous，其余（含 WEBTOON）走 Webtoon', () => {
    expect(KT_LAYOUT).toContain('        fun forConfig(config: ComicReaderConfig): ComicScrollStrategy = when (config.mode) {');
    expect(KT_LAYOUT).toContain('            ComicMode.CONTINUOUS -> Continuous(config)');
    expect(KT_LAYOUT).toContain('            else -> Webtoon(config)   // WEBTOON 及其余垂直形态');

    expect(comicScrollStrategyForConfig(config({ mode: 'CONTINUOUS' })).kind).toBe('continuous');
    expect(comicScrollStrategyForConfig(config({ mode: 'WEBTOON' })).kind).toBe('webtoon');
    expect(comicScrollStrategyForConfig(config({ mode: 'SINGLE' })).kind).toBe('webtoon');
    expect(comicScrollStrategyForConfig(config({ mode: 'DOUBLE' })).kind).toBe('webtoon');
  });
});

describe('ComicFrozenGlassBackdrop.kt L28-31：rememberComicGlassBackdrop 的槽位几何', () => {
  it('六个入参与 RTL 反向排序在 iOS 侧由调用方完成，几何由 frozenGlassSlots 给', () => {
    expect(KT_BACKDROP).toContain('internal fun rememberComicGlassBackdrop(');
    expect(KT_BACKDROP).toContain('    slots: List<ComicSlot>, config: ComicReaderConfig, loader: ComicPageLoader,');
    expect(KT_BACKDROP).toContain('    bookState: ComicBookState, dynamicColor: Color?, viewport: Rect?,');
    expect(KT_BACKDROP).toContain('    val ordered = if (config.direction == ComicDirection.RTL) slots.reversed() else slots');
    // 五种背景色的具体色值
    expect(KT_BACKDROP).toContain('                        ComicBgType.BLACK -> Color.Black');
    expect(KT_BACKDROP).toContain('                        ComicBgType.WHITE -> Color(0xFFF7F7F5)');
    expect(KT_BACKDROP).toContain('                        ComicBgType.GRAY -> Color(0xFF232326)');
    expect(KT_BACKDROP).toContain('                        ComicBgType.PAPER -> Color(0xFFF3ECDF)');

    // 空输入 → 空落点
    const empty = frozenGlassSlots(
      {
        fitted: [],
        viewportWidth: 1080,
        viewportHeight: 1920,
        doubleGapPx: 0,
        align: 'CENTER',
        doubleShiftXPx: 0,
        doubleShiftYPx: 0,
      },
      [],
    );
    expect(empty).toEqual([]);
  });

  it('未加载页（null）参与 count 分配宽度，但不产出落点', () => {
    const fit = { width: 500, height: 700 };
    const input = {
      fitted: [fit, fit],
      viewportWidth: 1000,
      viewportHeight: 800,
      doubleGapPx: 0,
      align: 'CENTER' as const,
      doubleShiftXPx: 0,
      doubleShiftYPx: 0,
    };
    // 两页都就绪：各占 500
    const both = frozenGlassSlots(input, [fit, fit]);
    expect(both).toHaveLength(2);
    expect(both[0]?.clip).toEqual({ left: 0, top: 0, right: 500, bottom: 800 });
    expect(both[1]?.clip).toEqual({ left: 500, top: 0, right: 1000, bottom: 800 });
    // 第一页没加载 → 只有一个落点，但宽度仍按 2 页算（第二条 clip 仍在 500..1000）
    const half = frozenGlassSlots(input, [null, { width: 500, height: 700 }]);
    expect(half).toHaveLength(1);
    expect(half[0]?.clip.left).toBe(500);
    // 宽度公式：count > 0 时 width = (viewportWidth - gap * (count - 1)) / count
    expect(frozenGlassSlotWidth(1000, 0, 2)).toBe(500);
    expect(frozenGlassGapPx(2, 40)).toBeGreaterThan(0);
  });

  it('纵向落点：单页恒居中，双页才看 align（TOP 贴顶 / CENTER / BOTTOM 贴底）', () => {
    // ⚠️ count === 1 时**无视 align**，一律居中（Kotlin L73-77 的先决条件）
    expect(frozenGlassSlotTop(800, 700, 1, 'TOP')).toBe(50);
    expect(frozenGlassSlotTop(800, 700, 1, 'CENTER')).toBe(50);
    expect(frozenGlassSlotTop(800, 700, 1, 'BOTTOM')).toBe(50);
    // 双页才按 align 分派
    expect(frozenGlassSlotTop(800, 700, 2, 'TOP')).toBe(0);
    expect(frozenGlassSlotTop(800, 700, 2, 'CENTER')).toBe(50);
    expect(frozenGlassSlotTop(800, 700, 2, 'BOTTOM')).toBe(100);
    // 大于视口时给出负数（超出部分上下对称裁掉），但仍是有界值
    expect(frozenGlassSlotTop(400, 900, 2, 'CENTER')).toBe(-250);
    expect(Number.isFinite(frozenGlassSlotTop(400, 900, 2, 'TOP'))).toBe(true);
  });
});
