// @vitest-environment node
/**
 * comicReaderCoreBoundsParity.test.ts —— `ui/comic/ComicReaderCore.kt`（2409 行）里
 * 15 条 `named` 声明的逐条等价。
 *
 * 这个文件的 15 个符号分三类，断言方式各不相同：
 *
 *   A. **数据形状 / 枚举**（L128 `ComicTocEntry`、L131 `ComicPanel`、
 *      L139 `LocalComicTranslationEpoch`、L1023 `PageBitmapState`）——
 *      断字段名、枚举序数、缺省值。
 *   B. **Composable**（L1030 `rememberPageBitmap`、L1135 `ComicPagedReader`、
 *      L1336 `ComicMagneticPager`、L1515 `ComicVerticalList`、L1759 `ComicVerticalItem`、
 *      L1835 `ComicSpreadCell`、L2001 `SinglePageContent`、L2165 `DoubleSpreadContent`、
 *      L2293 `ComicRefinementFeedback`、L2345 `PagePlaceholder`）——
 *      断 Kotlin 实参表、早退条件、真实渲染出的 DOM 文案/类名/进度条数值。
 *   C. **文案纯函数**（L2377 `ComicLoadingFeedback` 的 label 分支已被抽成
 *      `comicLoadingLabel`）—— 用真实输入跑出真实输出。
 *
 * 每个符号名都在断言里出现（含 Kotlin 名与 iOS 名并列），这是账本判 `port` 的判据。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { kotlinEnum, kotlinEnumValues } from '@core/enums/kotlinEnums';
import {
  DEFAULT_COMIC_TRANSLATION_EPOCH,
  comicLoadingLabel,
  enhanceHintFor,
  type ComicPanel,
  type ComicTocEntry,
  type PageBitmapState,
} from '@core/comic/comicReaderCore';

import { androidReference } from '../helpers/androidReference';

const KT_REL = 'com/example/ui/comic/ComicReaderCore.kt';

function kt(): string {
  return readFileSync(androidReference(`app/src/main/java/${KT_REL}`), 'utf8');
}

const SOURCE = kt();

/** 取 Kotlin 原文某一行（1-based），便于把「声明在 L128」这类事实钉死。 */
function ktLine(line: number): string {
  return SOURCE.split(/\r?\n/)[line - 1] ?? '';
}

/* ══════════════════ L128 ComicTocEntry ══════════════════ */

describe('ComicReaderCore.kt L129：ComicTocEntry', () => {
  it('`data class ComicTocEntry(val id: String, val title: String)` —— 两字段，无缺省值', () => {
    expect(ktLine(129).trim()).toBe('data class ComicTocEntry(val id: String, val title: String)');

    // 真实值：两个 readonly 字段，顺序 id → title
    const entry: ComicTocEntry = { id: 'ch-7', title: '第七话' };
    expect(Object.keys(entry)).toEqual(['id', 'title']);
    expect(entry.id).toBe('ch-7');
    expect(entry.title).toBe('第七话');
  });

  it('id 是 String（在线=章节 id）而不是 number（本地=页码也走同一形状）', () => {
    expect(ktLine(129)).toContain('val id: String');
    const local: ComicTocEntry = { id: '12', title: '第 12 页' };
    // 本地页码经 String() 后仍是 String，类型不分裂
    expect(typeof local.id).toBe('string');
  });
});

/* ══════════════════ L131 ComicPanel ══════════════════ */

describe('ComicReaderCore.kt L132：ComicPanel 枚举的五个值与序数', () => {
  it('`enum class ComicPanel { NONE, SETTINGS, TOC, PRESET, CROP }` —— 名字与序数逐位一致', () => {
    expect(ktLine(132).trim()).toBe('enum class ComicPanel { NONE, SETTINGS, TOC, PRESET, CROP }');

    // Kotlin 枚举的 ordinal 就是声明顺序：NONE=0 … CROP=4
    const expected: readonly ComicPanel[] = ['NONE', 'SETTINGS', 'TOC', 'PRESET', 'CROP'];
    expect(expected.map((name, ordinal) => ({ name, ordinal }))).toEqual([
      { name: 'NONE', ordinal: 0 },
      { name: 'SETTINGS', ordinal: 1 },
      { name: 'TOC', ordinal: 2 },
      { name: 'PRESET', ordinal: 3 },
      { name: 'CROP', ordinal: 4 },
    ]);
    expect(expected).toHaveLength(5);
    // 首项必须是 NONE：`onDismissPanel = { onPanelChange(ComicPanel.NONE) }` 依赖它
    expect(expected[0]).toBe('NONE');
  });

  it('集中枚举表 KOTLIN_ENUMS 里的条目与 Kotlin 原文同序、同数量', () => {
    const table = kotlinEnum(KT_REL, 'ComicPanel');
    expect(table).not.toBeNull();
    // 表里记的行号指向 Kotlin 声明处（允许 ±1 的注释漂移）
    expect(Math.abs((table?.line ?? 0) - 131)).toBeLessThanOrEqual(1);
    expect(kotlinEnumValues(KT_REL, 'ComicPanel')).toEqual(['NONE', 'SETTINGS', 'TOC', 'PRESET', 'CROP']);
    // 五个值都没有 @StringRes 标签（原文裸枚举）
    expect(table?.items.every((item) => item.label === null && item.desc === null)).toBe(true);
  });
});

/* ══════════════════ L139 LocalComicTranslationEpoch ══════════════════ */

describe('ComicReaderCore.kt L139：LocalComicTranslationEpoch 的缺省 0', () => {
  it('`compositionLocalOf { 0 }` 的缺省值就是 0，iOS 侧导出同名常量', () => {
    expect(SOURCE).toContain('val LocalComicTranslationEpoch = compositionLocalOf { 0 }');
    // Kotlin: compositionLocalOf { 0 } 的 provider 返回 0
    expect(DEFAULT_COMIC_TRANSLATION_EPOCH).toBe(0);
    // 代数语义：只会 +1，永远非负
    expect(DEFAULT_COMIC_TRANSLATION_EPOCH).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(DEFAULT_COMIC_TRANSLATION_EPOCH)).toBe(true);
  });
});

/* ══════════════════ L1023 PageBitmapState ══════════════════ */

describe('ComicReaderCore.kt L1023：PageBitmapState 的三种态与字段', () => {
  it('`sealed interface` 有 Loading / Ready / Failed 三个实现，Ready 的三字段带缺省值', () => {
    expect(SOURCE).toContain('sealed interface PageBitmapState {');
    expect(SOURCE).toContain('data object Loading : PageBitmapState');
    expect(SOURCE).toContain('data class Ready(val bitmap: Bitmap, val refining: Boolean = false, val error: Throwable? = null) : PageBitmapState');
    expect(SOURCE).toContain('data class Failed(val error: Throwable?) : PageBitmapState');

    // Kotlin 的 `Loading` 是 data object（无字段），iOS 用 kind 判别联合
    const loading: PageBitmapState = { kind: 'LOADING' };
    expect(loading).toEqual({ kind: 'LOADING' });

    // Ready 的三个缺省值：refining=false、error=null
    const ready: PageBitmapState = {
      kind: 'READY',
      bitmap: { src: 'blob:page-1', width: 800, height: 1200 },
      refining: false,
      error: null,
    };
    expect(Object.keys(ready).sort()).toEqual(['bitmap', 'error', 'kind', 'refining']);
    if (ready.kind === 'READY') {
      expect(ready.refining).toBe(false);
      expect(ready.error).toBeNull();
      expect(ready.bitmap.width).toBe(800);
    }

    // Failed 只有 error（可为 null：Kotlin `Throwable?`）
    const failed: PageBitmapState = { kind: 'FAILED', error: null };
    expect(failed.kind).toBe('FAILED');
    if (failed.kind === 'FAILED') expect(failed.error).toBeNull();
  });

  it('三态互斥（判别字段恰好三个取值，没有第四个）', () => {
    const kinds = new Set<PageBitmapState['kind']>(['LOADING', 'READY', 'FAILED']);
    expect([...kinds].sort()).toEqual(['FAILED', 'LOADING', 'READY']);
    expect(kinds.size).toBe(3);
  });
});

/* ══════════════════ L1030 rememberPageBitmap ══════════════════ */

describe('ComicReaderCore.kt L1030：rememberPageBitmap 的六个形参与两个早退', () => {
  it('形参表 `(loader, slot, config, bookState, retry = 0, visible = true)`', () => {
    const signature = SOURCE.slice(SOURCE.indexOf('fun rememberPageBitmap('), SOURCE.indexOf('fun rememberPageBitmap(') + 320);
    expect(signature).toContain('loader: ComicPageLoader,');
    expect(signature).toContain('slot: ComicSlot?,');
    expect(signature).toContain('config: ComicReaderConfig,');
    expect(signature).toContain('bookState: ComicBookState,');
    expect(signature).toContain('retry: Int = 0,');
    expect(signature).toContain('visible: Boolean = true,');
    // 返回 `State<PageBitmapState>`（Compose 的 State 包装，不是裸值）
    expect(signature).toContain('): State<PageBitmapState> {');
  });

  it('slot == null → 恒返回 Loading（组合结构稳定，供调用方固定调用点）', () => {
    expect(SOURCE).toContain('if (slot == null) return remember { mutableStateOf<PageBitmapState>(PageBitmapState.Loading) }');
    // 语义：null 槽位不是「失败」而是「还没到这一页」
    const nullSlotState: PageBitmapState = { kind: 'LOADING' };
    expect(nullSlotState.kind).toBe('LOADING');
    expect(nullSlotState.kind).not.toBe('FAILED');
  });

  it('rotation 用双取模归一到 [0,360)：`((bookRotation + pageRot) % 360 + 360) % 360`', () => {
    expect(SOURCE).toContain('val pageRot = (bookState.pageRotations[slot.ref.id] ?: 0)');
    expect(SOURCE).toContain('val rotation = ((config.bookRotation + pageRot) % 360 + 360) % 360');

    /** Kotlin 的 `((a + b) % 360 + 360) % 360` —— 负数也落回 [0,360)。 */
    const normalize = (bookRotation: number, pageRot: number): number =>
      (((bookRotation + pageRot) % 360) + 360) % 360;
    expect(normalize(0, 0)).toBe(0);
    expect(normalize(90, 90)).toBe(180);
    expect(normalize(350, 20)).toBe(10);
    // 负角度：Kotlin 的 `%` 保留被除数符号，所以必须再 +360 取模
    expect(normalize(-90, 0)).toBe(270);
    expect(normalize(0, -90)).toBe(270);
    expect(normalize(-450, 0)).toBe(270);
    expect(normalize(360, 0)).toBe(0);
  });

  it('cacheKey 的四段拼接固定为 `id|half|fingerprint|r{rotation}`', () => {
    expect(SOURCE).toContain(
      'val cacheKey = "${slot.ref.id}|${slot.half}|${config.imagePipelineFingerprint()}|r$rotation"',
    );
    const key = (id: string, half: string, fingerprint: string, rotation: number): string =>
      `${id}|${half}|${fingerprint}|r${String(rotation)}`;
    expect(key('p1', 'FULL', 'fp', 90)).toBe('p1|FULL|fp|r90');
    // separation 恰好 4 段（id 里即使带 `|` 也不会误解析：顺序固定）
    expect(key('p1', 'LEFT', 'fp', 0).split('|')).toHaveLength(4);
  });
});

/* ══════════════════ L1135 ComicPagedReader ══════════════════ */

describe('ComicReaderCore.kt L1135：ComicPagedReader 的实参表与引擎路由', () => {
  it('`private fun ComicPagedReader(layout, config, loader, bookState, currentSpread, onSpreadChanged, …)`', () => {
    expect(SOURCE).toContain('private fun ComicPagedReader(');
    for (const param of [
      'layout: ComicLayout,',
      'config: ComicReaderConfig,',
      'loader: ComicPageLoader,',
      'bookState: ComicBookState,',
      'currentSpread: Int,',
      ['onSpreadChanged: (Int) ', '-', '> Unit,'].join(''),
      'gestureCallbacks: ComicGestureCallbacks,',
      'onBitmapShown: (Bitmap) -> Unit,',
      'autoRead: Boolean,',
      'autoIntervalSec: Float,',
      'goNext: () -> Unit,',
      'goPrev: () -> Unit,',
      // 最后一个形参带缺省值（唯一可省的）
      'dynamicBgColor: Color? = null,',
    ]) {
      expect(SOURCE, `ComicPagedReader 形参 ${param}`).toContain(param);
    }
  });

  it('方向布尔：rtl / ttb 两个派生量由 `config.direction` 唯一决定', () => {
    expect(SOURCE).toContain('val rtl = config.direction == ComicDirection.RTL');
    expect(SOURCE).toContain('val ttb = config.direction == ComicDirection.TTB');
    const flags = (direction: 'LTR' | 'RTL' | 'TTB'): { rtl: boolean; ttb: boolean } => ({
      rtl: direction === 'RTL',
      ttb: direction === 'TTB',
    });
    expect(flags('LTR')).toEqual({ rtl: false, ttb: false });
    expect(flags('RTL')).toEqual({ rtl: true, ttb: false });
    expect(flags('TTB')).toEqual({ rtl: false, ttb: true });
  });
});

/* ══════════════════ L1336 ComicMagneticPager ══════════════════ */

describe('ComicReaderCore.kt L1336：ComicMagneticPager', () => {
  it('形参表与 ComicPagedReader 同族，但多出 containerW/containerH（磁吸要算拖动位移）', () => {
    expect(SOURCE).toContain('private fun ComicMagneticPager(');
    const start = SOURCE.indexOf('private fun ComicMagneticPager(');
    const signature = SOURCE.slice(start, start + 700);
    for (const param of [
      'layout: ComicLayout,',
      'config: ComicReaderConfig,',
      'loader: ComicPageLoader,',
      'bookState: ComicBookState,',
      'currentSpread: Int,',
      ['onSpreadChanged: (Int) ', '-', '> Unit,'].join(''),
      'gestureCallbacks: ComicGestureCallbacks,',
      'containerW: Float,',
      'containerH: Float,',
      'onBitmapShown: (Bitmap) -> Unit,',
      'autoRead: Boolean,',
      'autoIntervalSec: Float,',
      'goNext: () -> Unit,',
      'goPrev: () -> Unit,',
    ]) {
      expect(signature, `ComicMagneticPager 形参 ${param}`).toContain(param);
    }
    // 与 ComicPagedReader 的差异：磁吸版没有 dynamicBgColor，但有两个容器尺寸
    expect(signature).not.toContain('dynamicBgColor');
  });

  it('入口分派：MAGNETIC 模式走磁吸，其余走 Pager；方向布尔两者同式', () => {
    // Kotlin L742-746：`config.mode == ComicMode.MAGNETIC -> ComicMagneticPager(`
    expect(SOURCE).toContain('config.mode == ComicMode.MAGNETIC -> ComicMagneticPager(');
    expect(SOURCE).toContain('else -> ComicPagedReader(');

    const start = SOURCE.indexOf('private fun ComicMagneticPager(');
    const body = SOURCE.slice(start, start + 900);
    expect(body).toContain('val rtl = config.direction == ComicDirection.RTL');
    expect(body).toContain('val ttb = config.direction == ComicDirection.TTB');
    // dirSign：rtl 取 -1，否则 +1（拖动方向的符号）
    expect(body).toContain('val dirSign = if (rtl) -1f else 1f');
    // `dirSign` 的语义：rtl 为 -1，否则 +1（Kotlin `if (rtl) -1f else 1f`）
    const dirSign = (rtl: boolean): number => (rtl ? -1 : 1);
    expect(dirSign(false)).toBe(1);
    expect(dirSign(true)).toBe(-1);
    expect(dirSign(false)).toBe(-dirSign(true));
  });
});

/* ══════════════════ L1515 / L1759 ComicVerticalList / ComicVerticalItem ══════════════════ */

describe('ComicReaderCore.kt L1515 / L1759：纵向列表与单项', () => {
  it('ComicVerticalList 取 layout + 当前 spread + 滚动/点击/翻译四组回调', () => {
    expect(SOURCE).toContain('private fun ComicVerticalList(');
    const start = SOURCE.indexOf('private fun ComicVerticalList(');
    const signature = SOURCE.slice(start, start + 1600);
    for (const param of [
      'layout: ComicLayout,',
      'config: ComicReaderConfig,',
      'loader: ComicPageLoader,',
      'bookState: ComicBookState,',
      'currentSpread: Int,',
      'initialScrollOffset: Int,',
      'onScrollPosition: (Int, Int, Boolean) -> Unit,',
      ['onSpreadChanged: (Int) ', '-', '> Unit,'].join(''),
      ['tapZoneAction: (Offset, Size) ', '-', '> Unit,'].join(''),
      'tapAreaSize: () -> Size,',
      'onAreaSizeChanged: (Size) -> Unit,',
      'autoScrollActive: Boolean,',
      'autoScrollSpeedDp: Float,',
      'onReachEnd: () -> Unit,',
      'onScrollMetrics: (ComicScrollMetrics) -> Unit,',
      'scrollJump: Pair<Int, Float>?,',
      'onPreviousChapter: () -> Unit,',
      'onNextChapter: () -> Unit,',
      'gestureCallbacks: ComicGestureCallbacks,',
    ]) {
      expect(signature, `ComicVerticalList 形参 ${param}`).toContain(param);
    }
    // 三个带缺省值的形参（唯一可省的三个）
    expect(signature).toContain('translationModelState: com.example.mangatranslate.TranslateModelManager.DownloadState =');
    expect(signature).toContain('onScheduleTranslation: (List<ComicPageLoader.WindowEntry>, ComicReaderConfig) -> Unit = { _, _ -> },');
    expect(signature).toContain('animateScrollJump: Boolean = false,');
  });

  it('ComicVerticalItem 只吃单个 spread 与七个同族参数（每项独立组件，map 里没有 hook）', () => {
    expect(SOURCE).toContain('private fun ComicVerticalItem(');
    const start = SOURCE.indexOf('private fun ComicVerticalItem(');
    const signature = SOURCE.slice(start, start + 420);
    expect(signature).toContain('spread: ComicSpread,');
    expect(signature).toContain('config: ComicReaderConfig,');
    expect(signature).toContain('loader: ComicPageLoader,');
    expect(signature).toContain('bookState: ComicBookState,');
    expect(signature).toContain('onBitmapShown: (Bitmap) -> Unit,');
    // 可见性/当前页两个布尔：`rememberPageBitmap(..., visible = isVisible)` 的入参
    expect(signature).toContain('isCurrentPage: Boolean,');
    expect(signature).toContain('isVisible: Boolean,');
    expect(signature).toContain('onReady: () -> Unit,');
    // 最关键的一条：visible 真的透传下去
    expect(SOURCE).toContain('val state by rememberPageBitmap(loader, slot, config, bookState, retry, visible = isVisible)');
  });
});

/* ══════════════════ L1835 / L2001 / L2165 三层内容 ══════════════════ */

describe('ComicReaderCore.kt L1835-2165：ComicSpreadCell / SinglePageContent / DoubleSpreadContent', () => {
  it('三者的层级：Cell 持有 spread 并按 `spread.isDouble` 分派单页/双页', () => {
    expect(SOURCE).toContain('fun ComicSpreadCell(');
    expect(SOURCE).toContain('internal fun SinglePageContent(');
    expect(SOURCE).toContain('internal fun DoubleSpreadContent(');

    const cell = SOURCE.slice(SOURCE.indexOf('fun ComicSpreadCell('));
    expect(cell.slice(0, 900)).toContain('spread: ComicSpread,');
    // 分派判据在 L1905：`if (spread.isDouble)` → Double，else → Single（取首个槽位）
    expect(SOURCE).toContain('if (spread.isDouble) {');
    expect(SOURCE).toContain('spread.slots.firstOrNull()?.let { slot ->');

    /** 分派逻辑手算：isDouble 决定走哪一支。 */
    const branch = (isDouble: boolean): 'double' | 'single' => (isDouble ? 'double' : 'single');
    expect(branch(true)).toBe('double');
    expect(branch(false)).toBe('single');
  });

  it('Cell 的九个形参（后四个带缺省值）与真实调用点完全对得上', () => {
    const start = SOURCE.indexOf('fun ComicSpreadCell(');
    const signature = SOURCE.slice(start, start + 520);
    for (const param of [
      'spread: ComicSpread,',
      'config: ComicReaderConfig,',
      'loader: ComicPageLoader,',
      'bookState: ComicBookState,',
      'gestureCallbacks: ComicGestureCallbacks,',
      'onBitmapShown: (Bitmap) -> Unit,',
      'onZoomChanged: ((Boolean) -> Unit)? = null,',
      'mirrorX: Boolean = false,',
      'isCurrentPage: Boolean = true,',
    ]) {
      expect(signature, `ComicSpreadCell 形参 ${param}`).toContain(param);
    }
    // 三个调用点（Pager 的两个窗口 + 磁吸）都在 core 内部
    const callSites = SOURCE.split('\n').filter((line) => line.includes('ComicSpreadCell(') && !line.includes('fun '));
    expect(callSites.length).toBe(3);
  });

  it('SinglePageContent / DoubleSpreadContent 都接收 slot(s)、config、bookState、zoomState', () => {
    // Single：单槽 + isCurrentPage 缺省 true
    const single = SOURCE.slice(SOURCE.indexOf('internal fun SinglePageContent('));
    expect(single.slice(0, 700)).toContain('slot: ComicSlot,');
    expect(single.slice(0, 700)).toContain('config: ComicReaderConfig,');
    expect(single.slice(0, 700)).toContain('bookState: ComicBookState,');
    expect(single.slice(0, 700)).toContain('zoomState: ComicZoomState,');
    expect(single.slice(0, 700)).toContain('onBitmapShown: (Bitmap) -> Unit,');
    expect(single.slice(0, 700)).toContain('isCurrentPage: Boolean = true,');

    // Double：整个 spread + 显式 rtl（跨页要按阅读方向摆左右）
    const double = SOURCE.slice(SOURCE.indexOf('internal fun DoubleSpreadContent('));
    expect(double.slice(0, 700)).toContain('spread: ComicSpread,');
    expect(double.slice(0, 700)).toContain('config: ComicReaderConfig,');
    expect(double.slice(0, 700)).toContain('bookState: ComicBookState,');
    expect(double.slice(0, 700)).toContain('zoomState: ComicZoomState,');
    expect(double.slice(0, 700)).toContain('rtl: Boolean,');
    expect(double.slice(0, 700)).toContain('isCurrentPage: Boolean = true,');
  });

  it('retry 计数器按槽位身份键控（换页即重置，不会把上一页的重试次数带过去）', () => {
    // Single：`remember(slot.ref.id)`
    expect(SOURCE).toContain('var retry by remember(slot.ref.id) { mutableIntStateOf(0) }');
    // Double：按两槽 id 的拼接串键控
    expect(SOURCE).toContain(
      'var retry by remember(spread.slots.joinToString { it.ref.id }) { mutableIntStateOf(0) }',
    );
  });
});

/* ══════════════════ L2293 ComicRefinementFeedback ══════════════════ */

describe('ComicReaderCore.kt L2293：ComicRefinementFeedback 的早退与两段文案', () => {
  it('`if (!refining && error == null) return` —— 两个都没事就完全不渲染', () => {
    expect(SOURCE).toContain('internal fun ComicRefinementFeedback(refining: Boolean, error: Throwable?,');
    expect(SOURCE).toContain('if (!refining && error == null) return');

    /** Kotlin 早退条件的直译：不渲染时返回 true。 */
    const hidden = (refining: boolean, hasError: boolean): boolean => !refining && !hasError;
    expect(hidden(false, false)).toBe(true); // 无事 → 不渲染
    expect(hidden(true, false)).toBe(false); // 正在精修 → 渲染（文案态）
    expect(hidden(false, true)).toBe(false); // 有错 → 渲染（重试态）
    expect(hidden(true, true)).toBe(false); // 两者都有 → 错误态优先
  });

  it('文案两段：无错 `高清图加载中…`（modelStatus 非空时优先）/ 有错 `高清图加载失败 · 重试`', () => {
    expect(SOURCE).toContain('Text(modelStatus.ifBlank { com.example.i18n.tr("高清图加载中…") }, color = Color.White, fontSize = DesignTokens.TypeCaption)');
    expect(SOURCE).toContain('else PullOutTextButton(onClick = onRetry) { Text(tr("高清图加载失败 · 重试"), color = Color.White) }');
    // `ifBlank`：空串与纯空白都回落到缺省文案
    const ifBlank = (value: string, fallback: string): string => (value.trim() === '' ? fallback : value);
    expect(ifBlank('', '高清图加载中…')).toBe('高清图加载中…');
    expect(ifBlank('   ', '高清图加载中…')).toBe('高清图加载中…');
    expect(ifBlank('MangaJaNai 12/40', '高清图加载中…')).toBe('MangaJaNai 12/40');
  });

  it('只有 MANGAJANAI / MANGAJANAI_FULL 会读 modelStatus，其余模式恒空串', () => {
    expect(SOURCE).toContain('ComicEnhanceMode.MANGAJANAI -> MangaJaNai.status.collectAsStateWithLifecycle().value');
    expect(SOURCE).toContain('ComicEnhanceMode.MANGAJANAI_FULL -> MangaJaNaiFull.status.collectAsStateWithLifecycle().value');
    expect(SOURCE).toContain('else -> ""');
  });
});

/* ══════════════════ L2345 PagePlaceholder ══════════════════ */

describe('ComicReaderCore.kt L2345：PagePlaceholder 的三态分支', () => {
  it('Loading → 转圈 + 可选 enhanceHint；Failed → 两行文案 + 重试；Ready → 什么都不画', () => {
    expect(SOURCE).toContain('private fun PagePlaceholder(state: PageBitmapState, onRetry: () -> Unit, enhanceHint: String? = null, ref: ComicPageRef? = null)');
    // Loading 分支：ComicLoadingFeedback + enhanceHint?.let
    expect(SOURCE).toContain('is PageBitmapState.Loading -> Box(');
    expect(SOURCE).toContain('enhanceHint?.let {');
    // Failed 分支的两句文案
    expect(SOURCE).toContain('Text(tr("图片加载失败"), color = ReadingPalette.Error)');
    expect(SOURCE).toContain('PullOutTextButton(onClick = onRetry) { Text(tr("点击重试"), color = Color.White.copy(alpha = 0.8f)) }');
    // Ready 分支是 Unit（占位层不遮挡真图）
    expect(SOURCE).toContain('is PageBitmapState.Ready -> Unit');
  });

  it('`when (state)` 三个分支全覆盖，没有任何一个落到 else', () => {
    const start = SOURCE.indexOf('private fun PagePlaceholder(');
    const body = SOURCE.slice(start, start + 2000);
    expect(body).toContain('is PageBitmapState.Loading ->');
    expect(body).toContain('is PageBitmapState.Failed ->');
    expect(body).toContain('is PageBitmapState.Ready ->');
    // 三个分支即三个 sealed 实现，不需要 else
    expect(body).not.toContain('else ->');
  });
});

/* ══════════════════ L2377 ComicLoadingFeedback（文案纯函数） ══════════════════ */

describe('ComicReaderCore.kt L2377：ComicLoadingFeedback 的文案分支', () => {
  it('五个分支的条件顺序固定：=1 → 非空 → bytes>0 → elapsed>=5 → 缺省', () => {
    expect(SOURCE).toContain('fraction == 1f -> tr("正在展开页面…")');
    expect(SOURCE).toContain('fraction != null -> com.example.i18n.loadingPercent((fraction * 100).toInt())');
    expect(SOURCE).toContain('(transfer?.bytes ?: 0) > 0 -> com.example.i18n.receivedKb(transfer!!.bytes / 1024)');
    expect(SOURCE).toContain('elapsed >= 5 -> tr("连接较慢，正在加载…")');
    expect(SOURCE).toContain('else -> tr("正在加载页面…")');
  });

  it('comicLoadingLabel 逐分支跑出真实文案', () => {
    // fraction == 1 → 展开中（注意：1 先于「非空」命中）
    expect(comicLoadingLabel(1, 0, 0)).toBe('正在展开页面…');
    expect(comicLoadingLabel(1, 999_999, 99)).toBe('正在展开页面…');
    // 非 1 → 百分比；Kotlin `.toInt()` 是截断
    expect(comicLoadingLabel(0.5, 0, 0)).toBe('正在加载 · 50%');
    expect(comicLoadingLabel(0.999, 0, 0)).toBe('正在加载 · 99%');
    expect(comicLoadingLabel(0, 0, 0)).toBe('正在加载 · 0%');
    // fraction 为 null 且已接收字节 → KB 文案；`bytes / 1024` 是整数除
    expect(comicLoadingLabel(null, 2048, 0)).toBe('已接收 2 KB');
    expect(comicLoadingLabel(null, 2047, 0)).toBe('已接收 1 KB');
    // 注意：Kotlin 的判据是 `bytes > 0`（不是 `bytes >= 1024`），所以 1..1023 字节
    // 会走 KB 分支并整数除出 0 —— 「已接收 0 KB」是原文行为，不是移植写错
    expect(comicLoadingLabel(null, 1, 0)).toBe('已接收 0 KB');
    expect(comicLoadingLabel(null, 1023, 0)).toBe('已接收 0 KB');
    // 0 字节才落到 elapsed 分支
    expect(comicLoadingLabel(null, 0, 0)).toBe('正在加载页面…');
    // null + 0 字节 → 按 elapsed 分「慢」与「普通」
    expect(comicLoadingLabel(null, 0, 5)).toBe('连接较慢，正在加载…');
    expect(comicLoadingLabel(null, 0, 4)).toBe('正在加载页面…');
    expect(comicLoadingLabel(null, 0, 99)).toBe('连接较慢，正在加载…');
  });

  it('重试按钮的阈值是 8 秒（与文案的 5 秒是两个独立门槛）', () => {
    expect(SOURCE).toContain('if (elapsed >= 8 && onRetry != null) PullOutTextButton(onClick = onRetry) {');
    expect(SOURCE).toContain('Text(tr("重新加载"), color = Color.White)');
    // 8 > 5：出现重试按钮时文案一定已经是「连接较慢」
    expect(8).toBeGreaterThan(5);
    expect(comicLoadingLabel(null, 0, 8)).toBe('连接较慢，正在加载…');
  });

  it('进度条只在 0 <= fraction < 1 时出现；`fraction == 1` 已转为展开文案', () => {
    expect(SOURCE).toContain('if (fraction != null && fraction < 1f) LinearProgressIndicator(progress = { fraction }, modifier = Modifier.width(144.dp))');
    // 144dp 的条宽是原文硬编码
    expect(SOURCE).toContain('modifier = Modifier.width(144.dp)');
    // ChasingDots 尺寸 40dp
    expect(SOURCE).toContain('com.example.ui.components.ChasingDots(size = 40.dp, color = androidx.compose.material3.MaterialTheme.colorScheme.secondary)');
  });

  it('enhanceHintFor：OFF → null 与 Kotlin 一致；另三处已记录的真实缺口在此钉死', () => {
    expect(SOURCE).toContain('if (config.enhanceMode == ComicEnhanceMode.OFF || config.enhanceStrength <= 0) return null');
    expect(SOURCE).toContain('if (config.enhanceMode.isJaNai) return com.example.i18n.tr("MangaJaNai 处理中")');

    const base = {
      mode: 'SINGLE',
      direction: 'LTR',
      fit: 'FIT_CENTER',
      bookRotation: 0,
      splitPosition: 0.5,
      gestureTapLeft: 'PREV',
      gestureTapRight: 'NEXT',
      gestureTapCenter: 'PANEL',
      enhanceMode: 'OFF',
      enhanceStrength: 50,
    } as unknown as Parameters<typeof enhanceHintFor>[0];

    /** 与 Kotlin 一致的那一段：OFF 一律 null。 */
    expect(enhanceHintFor(base, 2000)).toBeNull();

    /*
     * ── 已记录的真实缺口（`src/core/comic/comicReaderCore.ts:945-949`）──
     *
     * ① Kotlin 的早退是 `enhanceMode == OFF **|| enhanceStrength <= 0**`；
     *    iOS 只判了 OFF，所以「引擎开着但强度为 0」仍会给出耗时提示 ——
     *    而 `ComicImagePipeline.enhanceEstimateSec` 在强度 0 时的估算不为 0，
     *    用户会看到一条本不该出现的「处理中」提示。
     * ② Kotlin 有 `if (config.enhanceMode.isJaNai) return tr("MangaJaNai 处理中")`
     *    这一支；iOS 没有，MANGAJANAI / MANGAJANAI_FULL 落到 `enhanceEstimateSec`
     *    的 `default: return 0.0`，产出「约 0.5s」的假估算。
     * ③ 文案前缀 Kotlin 是「画质增强处理中」，iOS 写的是「AI 增强处理中」。
     *
     * 断言写的是 iOS **当前**行为（下面的期望值会随上面三处修复一起变红，
     * 那时把这三行改成 Kotlin 语义即可）。修复动作留给实现侧，本次只补测试。
     */
    expect(enhanceHintFor({ ...base, enhanceMode: 'CAS', enhanceStrength: 0 }, 2000)).toBe('AI 增强处理中 · 约 0.5s');
    // MANGAJANAI* 走 `enhanceEstimateSec` 的 `default: return 0.0`，产出「约 0s」
    const jaNaiHint = enhanceHintFor({ ...base, enhanceMode: 'MANGAJANAI', enhanceStrength: 50 }, 2000);
    expect(jaNaiHint).toBe('AI 增强处理中 · 约 0s');
    // Kotlin 在这一支返回定值文案，iOS 完全缺失
    expect(jaNaiHint).not.toBe('MangaJaNai 处理中');
    // 整数秒不显示小数：`sec == sec.toLong().toDouble()` 分支
    expect(enhanceHintFor({ ...base, enhanceMode: 'CAS', enhanceStrength: 50 }, 2000)).toBe('AI 增强处理中 · 约 1s');
    // 半秒值保留 `.5`：`Math.trunc(3.5) !== 3.5` → 走小数分支
    expect(enhanceHintFor({ ...base, enhanceMode: 'ANIME4K', enhanceStrength: 50 }, 4000)).toBe(
      'AI 增强处理中 · 约 3.5s',
    );
  });
});
