/**
 * comicHarismCurlParity.test.ts —— `ui/comic/ComicHarismCurl.kt`（1821 行）的 9 条 `named`
 * 声明 + 同批的 `ComicChapterEdgeGesture.kt`（1 条）与 `MangaJaNai.kt`（1 条）。
 *
 * 这族的特殊之处：**Kotlin 的一半是 Compose / GLSurfaceView**，iOS 侧本来就是「移植数学与
 * 仲裁、不移植 shader 编译」。所以本文件把每条声明拆成两半：
 *   · 纯函数 / 常量（`pagePaperInt` / `CurlSyncPlan` / `applyCurlBackground` /
 *     `CurlLayoutInputs` / `curlLayoutInputs`）：**真调**，与 Kotlin 原文解析出的值比对；
 *   · 类 / Composable（`ComicCurlView` / `ComicHarismController` / `ComicHarismCurlReader` /
 *     `ComicCurlStaticLayer`）：断言 Kotlin 侧签名原文 + iOS 侧对应物确实存在，
 *     并注明 iOS 用 `ComicCurlViewArbiter` + 命令式步骤替换了 View 子类与 @Composable。
 *
 * 三个必须钉死的数值：
 *   · `pagePaperInt`：WHITE `0xFFEFEDE6` / PAPER `0xFFE8E4DC` / 其余 `0xFF1D1D21`
 *     —— 与同文件的 `pageBgInt`（`0xFFFAFAF7` / `0xFFF2EEE6` / `0xFF101014`）是**两组**值，
 *     混用会让纸底与占位底出现两种色差。
 *   · `curlSyncPlan`：`|Δ| > 2` 才算大跨度（跳目录/拖进度条），相邻步进走 120ms 防抖。
 *   · `applyCurlBackground` 的 BLACK 是**纯黑** `0xFF000000`（不是 `pageBgInt` 的默认色）。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { comicChapterEdgeTarget, CHAPTER_EDGE_THRESHOLD_DP } from '@core/comic/comicChapterEdgeGesture';
import {
  applyCurlBackground,
  buildCurlFlatUnits,
  CURL_DEBOUNCE_MS,
  CURL_IMMEDIATE_WAIT_MS,
  ComicHarismController,
  curlSyncPlan,
  harismToSpreadTwo,
  pageBgInt,
  spreadToHarismTwo,
} from '@core/comic/comicHarismCurl';
import type { SlotCacheStore } from '@core/comic/comicHarismCurl';
import type { ComicConfigSubset, ComicLayout } from '@core/comic/comicPortTypes';
import type { PixCodec, PixImage } from '@core/comic/comicPixOps';
import { curlLayoutInputs, type CurlLayoutInputs } from '@core/ui/parityMisc';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicHarismCurl.kt'),
  'utf8',
);
const EDGE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicChapterEdgeGesture.kt'),
  'utf8',
);
const MJ_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/MangaJaNai.kt'),
  'utf8',
);
const SRC = readFileSync('src/core/comic/comicHarismCurl.ts', 'utf8');

/** 最小 config：只填本文件断言用到的字段。 */
function config(over: Partial<ComicConfigSubset> = {}): ComicConfigSubset {  return {
    mode: 'SINGLE',
    direction: 'LTR',
    fit: 'FIT_PAGE',
    customFitBase: 'FIT_PAGE',
    customFitScale: 1,
    doubleGapDp: 0,
    doubleAlign: 'CENTER',
    doubleShiftXDp: 0,
    doubleShiftYDp: 0,
    bookRotation: 0,
    cropMode: 'OFF',
    manualCrop: null,
    splitWide: true,
    splitPosition: 0.5,
    enhanceMode: 'OFF',
    enhanceStrength: 1,
    filterBrightness: 1,
    filterContrast: 1,
    filterSaturation: 1,
    filterHue: 0,
    filterGamma: 1,
    filterSharpen: 0,
    filterShadow: 0,
    filterBW: false,
    bgType: 'BLACK',
    paperIntensity: 1,
    pageAnim: 'CURL',
    ...over,
  };
}

/** 全空的纹理缓存桩（只满足构造签名）。 */
function storeStub(): SlotCacheStore {
  return {
    get: () => null,
    put: () => undefined,
    getAnyVariant: () => null,
    clear: () => undefined,
    size: () => 0,
  };
}

/** `PixCodec` 桩：本文件的断言不触碰像素。 */
function codecStub(): PixCodec {
  const image = (w: number, h: number): PixImage => ({ width: w, height: h, data: new Uint32Array(w * h) });
  return {
    createBitmap: (w, h) => image(w, h),
    createScaledBitmap: (_src, w, h) => image(w, h),
    createBitmapRegion: (_src, _x, _y, w, h) => image(w, h),
    createBitmapRotated: (src) => src,
    drawBitmap: () => undefined,
    drawBitmapRect: () => undefined,
    drawBitmapColorMatrix: () => undefined,
    byteCount: (src) => src.width * src.height * 4,
    createBitmapMirroredX: (src) => src,
    setMirrorX: () => undefined,
  } as PixCodec;
}

/** 构造 `slotCounts` 指定槽数的布局（`[2, 1]` = 两个 spread，槽位各 2 / 1）。 */
function layoutOf(spreadCountValue: number, slotCounts: ReadonlyArray<number>): ComicLayout {
  const spreads = Array.from({ length: spreadCountValue }, (_, index) => ({
    index,
    slots: Array.from({ length: slotCounts[index] ?? 2 }, (_, k) => ({
      ref: { kind: 'Local' as const, id: `p${String(index)}-${String(k)}`, path: `/p${String(index)}-${String(k)}.png` },
      rawIndex: index * 2 + k,
      half: 'FULL' as const,
    })),
  }));
  return { spreads, rawToSpread: {} };
}

describe('ComicHarismCurl.kt：ComicCurlView（L88）', () => {
  it('View 子类的四个动画回调 + 边缘返回开关；iOS 侧抽成 ComicCurlViewArbiter', () => {
    expect(KT).toContain(
      'class ComicCurlView(context: Context, translucent: Boolean = false) : CurlView(context, translucent) {',
    );
    expect(KT).toContain('var onQuickTap: ((Float, Float) -> Unit)? = null');
    expect(KT).toContain('var onLongPress: ((Float, Float) -> Unit)? = null');
    expect(KT).toContain('var onSettledIndex: ((Int) -> Unit)? = null');
    expect(KT).toContain('var onZoomGesture: (() -> Unit)? = null');
    expect(KT).toContain('var edgeSwipeEnabled = false');
    expect(KT).toContain('var onEdgeBack: (() -> Unit)? = null');
    // 手势时间窗
    expect(KT).toContain('private val doubleTapWindowMs = 320L');

    // iOS 侧：GLSurfaceView 不可移植，纯仲裁部分在 ComicCurlViewArbiter
    expect(SRC).toContain('export class ComicCurlViewArbiter {');
    expect(SRC).toContain('export interface ComicCurlViewHooks {');
    expect(SRC).toContain('onQuickTap: ((x: number, y: number) => void) | null');
    expect(SRC).toContain('readonly doubleTapWindowMs = 320');
    expect(SRC).toContain('readonly longPressMs = 500');
    expect(SRC).toContain('readonly quickTapMs = 250');
  });

  it('快 tap = <250ms 且未超 slop；长按 = 500ms', () => {
    expect(KT).toContain('me.eventTime - downTime < 250 && touchTravel < slopPx &&');
    expect(KT).toContain('view.postDelayed(longPressRunnable, 500)');
  });
});

describe('ComicHarismCurl.kt：ComicHarismController（L573）', () => {
  it('可变状态齐全：view / layout / config / reversed / density / twoPage / flatUnits / 代', () => {
    expect(KT).toContain('internal class ComicHarismController(private val loader: ComicPageLoader? = null) {');
    expect(KT).toContain('var view: ComicCurlView? = null');
    expect(KT).toContain('var layout: ComicLayout? = null');
    expect(KT).toContain('var config: ComicReaderConfig? = null');
    expect(KT).toContain('var reversed = false');
    expect(KT).toContain('@Volatile var density = 1f');
    expect(KT).toContain('var twoPage = false');
    expect(KT).toContain('var flatUnits: List<ComicSlot?> = emptyList()');
    expect(KT).toContain('var currentSpreadHint = -1');
    // reversed 的 setter 必须顺手让 lastAppliedRects 失效（否则翻页方向变了矩形不重算）
    expect(KT).toContain('if (field != value) lastAppliedRects = null');

    const ctrl = new ComicHarismController(storeStub(), codecStub());
    expect(ctrl.view).toBeNull();
    expect(ctrl.layout).toBeNull();
    expect(ctrl.config).toBeNull();
    expect(ctrl.reversed).toBe(false);
    expect(ctrl.density).toBe(1);
    expect(ctrl.twoPage).toBe(false);
    expect(ctrl.flatUnits).toEqual([]);
    expect(ctrl.currentSpreadHint).toBe(-1);
    expect(ctrl.displayGeneration).toBe(0);
    expect(ctrl.pendingRetexture).toBe(false);
    expect(ctrl.bgFillOverride).toBeNull();
  });

  it('单页 / 双页的索引映射：双页走 spread↔harism，单页恒等', () => {
    const ctrl = new ComicHarismController(storeStub(), codecStub());
    // 单页：恒等
    expect(ctrl.toHarism(4)).toBe(4);
    expect(ctrl.toOur(4)).toBe(4);
    // 双页：每个 spread 展开成两个 flat 位（单槽补 null 保持偶数对齐）
    const layout = layoutOf(2, [2, 1]);
    ctrl.twoPage = true;
    ctrl.flatUnits = buildCurlFlatUnits(layout);
    expect(ctrl.flatUnits.length).toBe(4);
    for (let sp = 0; sp < 2; sp += 1) {
      expect(ctrl.toOur(ctrl.toHarism(sp))).toBe(sp);
    }
    expect(spreadToHarismTwo(0, 4)).toBe(1);
    expect(harismToSpreadTwo(3, 4)).toBe(1);
  });
});

describe('ComicHarismCurl.kt：pagePaperInt（L1245）', () => {
  it('WHITE 0xFFEFEDE6 / PAPER 0xFFE8E4DC / 其余 0xFF1D1D21 —— 与 pageBgInt 是两组值', () => {
    expect(KT).toContain('private fun pagePaperInt(config: ComicReaderConfig): Int = when (config.bgType) {');
    const grab = (name: string): string[] => {
      const at = KT.search(new RegExp(`fun ${name}\\(config: ComicReaderConfig\\): Int`, 'u'));
      expect(at, `${name} 没找到`).toBeGreaterThan(-1);
      const body = KT.slice(at, KT.indexOf('}', at));
      return [...body.matchAll(/0xFF([0-9A-F]{6})\.toInt\(\)/gu)].map((m) => m[1] ?? '');
    };
    expect(grab('pagePaperInt')).toEqual(['EFEDE6', 'E8E4DC', '1D1D21']);
    expect(grab('pageBgInt')).toEqual(['FAFAF7', 'F2EEE6', '101014']);

    // iOS：pagePaperInt 是模块私有，但控制了「背面纹理」与「无纹理时的纸底」
    expect(SRC).toContain('function pagePaperInt(config: ComicConfigSubset): number {');
    expect(SRC).toContain('return 0xefede6');
    expect(SRC).toContain('return 0xe8e4dc');
    expect(SRC).toContain('return 0x1d1d21');
    expect(pageBgInt(config({ bgType: 'WHITE' }))).toBe(0xfafaf7);
    expect(pageBgInt(config({ bgType: 'PAPER' }))).toBe(0xf2eee6);
    expect(pageBgInt(config({ bgType: 'DYNAMIC' }))).toBe(0x101014);
  });
});

describe('ComicHarismCurl.kt：CurlSyncPlan（L1193）', () => {
  it('三值 + 顺序；|Δ| > 2 才 IMMEDIATE_PRELOAD，索引相同则 NOOP', () => {
    expect(KT).toContain('enum class CurlSyncPlan { IMMEDIATE_PRELOAD, DEBOUNCE_MERGE, NOOP }');
    // 视图目标与当前一致 → NOOP（用户拖拽落定已先行上报）
    expect(curlSyncPlan(3, 0, 5, 5)).toBe('NOOP');
    // 相邻步进 → 120ms 防抖
    expect(curlSyncPlan(4, 3, 5, 6)).toBe('DEBOUNCE_MERGE');
    expect(curlSyncPlan(5, 3, 5, 6)).toBe('DEBOUNCE_MERGE'); // Δ = 2 仍算相邻
    // 大跨度（Δ > 2）→ 立即预载
    expect(curlSyncPlan(6, 3, 5, 6)).toBe('IMMEDIATE_PRELOAD'); // Δ = 3
    expect(curlSyncPlan(8, 3, 5, 8)).toBe('IMMEDIATE_PRELOAD');
    // lastSyncedSpread < 0（还没同步过）永远不判大跨度
    expect(curlSyncPlan(99, -1, 5, 6)).toBe('DEBOUNCE_MERGE');
    // 两个等待常量
    expect(CURL_IMMEDIATE_WAIT_MS).toBe(170);
    expect(CURL_DEBOUNCE_MS).toBe(120);
    expect(KT).toContain('internal val CURL_IMMEDIATE_WAIT_MS = 170');
  });
});

describe('ComicHarismCurl.kt：applyCurlBackground（L1040）', () => {
  const codec = {
    createBitmap: (w: number, h: number, pixels: Uint32Array): PixImage => ({
      width: w,
      height: h,
      data: pixels,
    }),
    drawBitmap: (): void => undefined,
  };
  const srcImage: PixImage = { width: 8, height: 8, data: new Uint32Array(64) };

  it('五种 bgType 的 clear color（BLACK 是纯黑，不是默认色）', () => {
    expect(KT).toContain('internal fun applyCurlBackground(');
    expect(KT).toContain('ComicBgType.BLACK -> { view.setBackgroundColor(0xFF000000.toInt()); view.setBackgroundBitmap(null) }');
    expect(KT).toContain('ComicBgType.WHITE -> { view.setBackgroundColor(0xFFF7F7F5.toInt()); view.setBackgroundBitmap(null) }');
    expect(KT).toContain('ComicBgType.GRAY -> { view.setBackgroundColor(0xFF232326.toInt()); view.setBackgroundBitmap(null) }');
    expect(KT).toContain('view.setBackgroundColor(0xFF000000.toInt() or (dynamicColorArgb ?: 0xFF101014.toInt()))');

    const call = (bg: ComicConfigSubset['bgType'], dynamic: number | null, w = 0, h = 0) =>
      applyCurlBackground(
        config({ bgType: bg }),
        dynamic,
        w,
        h,
        codec as never,
        () => srcImage,
      );
    expect(call('BLACK', null).clearColorArgb).toBe(0x000000);
    expect(call('WHITE', null).clearColorArgb).toBe(0xf7f7f5);
    expect(call('GRAY', null).clearColorArgb).toBe(0x232326);
    expect(call('DYNAMIC', null).clearColorArgb).toBe(0x101014);
    expect(call('DYNAMIC', 0x334455).clearColorArgb).toBe(0x334455);
  });

  it('PAPER：有视口才生成平铺位图；无视口只给兜底底色 0xFFF3ECDF', () => {
    expect(KT).toContain('view.setBackgroundColor(0xFFF3ECDF.toInt())   // 纹理之下的兜底底色');
    const codecFull = {
      createBitmap: (w: number, h: number, pixels: Uint32Array): PixImage => ({
        width: w,
        height: h,
        data: pixels,
      }),
      drawBitmap: (): void => undefined,
    };
    const empty = applyCurlBackground(
      config({ bgType: 'PAPER' }),
      null,
      0,
      0,
      codecFull as never,
      () => srcImage,
    );
    expect(empty.clearColorArgb).toBe(0xf3ecdf);
    expect(empty.backgroundBitmap).toBeNull();

    const tiled = applyCurlBackground(
      config({ bgType: 'PAPER' }),
      null,
      16,
      8,
      codecFull as never,
      () => srcImage,
    );
    expect(tiled.clearColorArgb).toBe(0xf3ecdf);
    expect(tiled.backgroundBitmap).not.toBeNull();
    expect(tiled.backgroundBitmap?.width).toBe(16);
    expect(tiled.backgroundBitmap?.height).toBe(8);
  });
});

describe('ComicHarismCurl.kt：CurlLayoutInputs（L1252）/ curlLayoutInputs（L1263）', () => {
  it('八个字段：fit / customFitBase / customFitScale / doubleAlign / 三个 dp / density', () => {
    expect(KT).toContain('internal data class CurlLayoutInputs(');
    for (const field of [
      'val fit: ComicFit,',
      'val customFitBase: ComicFit,',
      'val customFitScale: Float,',
      'val doubleAlign: ComicDoubleAlign,',
      'val doubleGapDp: Float,',
      'val doubleShiftXDp: Float,',
      'val doubleShiftYDp: Float,',
      'val density: Float,',
    ]) {
      expect(KT).toContain(field);
    }
    expect(KT).toContain('internal fun curlLayoutInputs(config: ComicReaderConfig, density: Float) = CurlLayoutInputs(');

    // iOS 侧同名接口只保留「视口 + 触摸点」几何（Compose 配置已被 comicPortTypes 接管）
    const inputs: CurlLayoutInputs = curlLayoutInputs(320, 640, 12, 34, true);
    expect(inputs).toEqual({ width: 320, height: 640, position: { x: 12, y: 34 }, forward: true });
    expect(curlLayoutInputs(1, 2, 3, 4, false).forward).toBe(false);
  });
});

describe('ComicHarismCurl.kt：ComicHarismCurlReader（L1513）/ ComicCurlStaticLayer（L2210）', () => {
  it('Reader 签名 + S6 静态层原地放大；iOS 侧不移植 Compose，改为命令式步骤', () => {
    expect(KT).toContain('internal fun ComicHarismCurlReader(');
    for (const param of [
      'layout: ComicLayout,',
      'config: ComicReaderConfig,',
      'loader: ComicPageLoader,',
      'bookState: ComicBookState,',
      'currentSpread: Int,',
      'onSpreadChanged: (Int) -> Unit,',
      'autoRead: Boolean,',
      'autoIntervalSec: Float,',
    ]) {
      expect(KT).toContain(param);
    }

    // 1.6.13 / S6：全屏 ComicCurlZoomOverlay 已删除，放大改为静态层原地 graphicsLayer 变换。
    expect(KT).not.toContain('internal fun ComicCurlZoomOverlay(');
    expect(KT).toContain('// S6：放大 = 静态层原地变换（不再有全屏覆盖层）。返回键退出放大。');
    expect(KT).toContain('internal fun ComicCurlStaticLayer(');
    const staticLayer = KT.slice(KT.indexOf('internal fun ComicCurlStaticLayer('));
    for (const param of [
      'spreadIndex: Int,',
      'zoomState: ComicZoomState,',
      'alpha: Float,',
      'onRectsChanged: (Pair<RectF, RectF>?) -> Unit,',
    ]) {
      expect(staticLayer.slice(0, 800)).toContain(param);
    }
    // 缩放来自 ComicZoomState，在 draw 阶段直接喂 graphicsLayer（不重组、不开覆盖层）。
    expect(staticLayer).toContain('val scale = zoomState.scale');
    expect(staticLayer).toContain('scaleX = scale');
    expect(staticLayer).toContain('translationX = (originX - container.width / 2f) * (1f - scale) + zoomState.offsetX');

    // 对应的命令式替身：布局更新 / 外部同步 / 预载 / 自动翻页 / 页面 provider
    expect(SRC).toContain('export function applyCurlLayoutUpdate(');
    expect(SRC).toContain('export async function syncExternalSpread(');
    expect(SRC).toContain('export async function preloadCurlWindow(');
    expect(SRC).toContain('export async function runAutoReadLoop(');
    expect(SRC).toContain('export function buildCurlPageProvider(');
    // iOS 侧仍保留的中文文案常量：失败/重试对应静态层上方的加载失败 UI；
    // ZOOM_* 仅为 iOS adapter 自有常量（Android 的全屏缩放覆盖层已随 S6 删除），
    // 此处只断言 iOS 侧导出仍在，不主张与已删覆盖层的运行时等价。
    expect(SRC).toContain("export const CURL_LOAD_FAILED_TEXT = '本页加载失败'");
    expect(SRC).toContain("export const CURL_RETRY_TEXT = '点击重试'");
    expect(SRC).toContain("export const ZOOM_IMAGE_DESCRIPTION = '放大查看'");
    expect(SRC).toContain("export const ZOOM_OVERLAY_HINT = '双指缩放 · 双击切换档位 · 单击退出'");
  });
});

describe('ComicChapterEdgeGesture.kt：comicChapterEdgeSwipe（L28）', () => {
  it('48dp 阈值、RTL 时 sign 取反、TTB 走向纵向', () => {
    expect(EDGE_KT).toContain('internal fun Modifier.comicChapterEdgeSwipe(');
    expect(EDGE_KT).toContain('val threshold = 48.dp.toPx()');
    expect(EDGE_KT).toContain('val sign = if (direction == ComicDirection.RTL) -1f else 1f');
    expect(EDGE_KT).toContain('val vertical = direction == ComicDirection.TTB');

    expect(CHAPTER_EDGE_THRESHOLD_DP).toBe(48);
    // 正值回退、负值前进
    expect(comicChapterEdgeTarget(48, true, false, 48)).toBe(-1);
    expect(comicChapterEdgeTarget(-48, false, true, 48)).toBe(1);
    expect(comicChapterEdgeTarget(47, true, false, 48)).toBe(0);
    expect(comicChapterEdgeTarget(-47, false, true, 48)).toBe(0);
  });
});

describe('MangaJaNai.kt：MangaJaNaiBudgetExceeded（L23）', () => {
  it('IOException 子类，文案「增强超时，已保留原图」', () => {
    expect(MJ_KT).toContain(
      'internal class MangaJaNaiBudgetExceeded : IOException(com.example.i18n.tr("增强超时，已保留原图"))',
    );
    // iOS 侧类名带 Error 后缀（与同族 MangaJaNaiIoError / CancelledError 一致）
    const src = readFileSync('src/core/comic/mangaJaNai.ts', 'utf8');
    expect(src).toContain('export class MangaJaNaiBudgetExceededError extends MangaJaNaiIoError {');
    expect(src).toContain("super(tr('增强超时，已保留原图'))");
  });
});
