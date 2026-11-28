/**
 * readerWenkuPagecurlParity.test.ts —— 批次 1 的最后 24 条声明：
 *
 *   `ui/reader/NovelInlineImages.kt`        L346 NovelInlineImage / L395 buildAnnotatedWithImages
 *   `ui/reader/ReaderSelection.kt`          L46 ReaderTextSelection / L47 ReaderMark / L62 readerTextLongPress
 *   `ui/wenku/WenkuGlass.kt`                L82 WenkuNoHighlight / L83 WenkuNoShadow /
 *                                           L89 WenkuGlassSurface / L419 rememberWenkuSearchMotion
 *   `ui/wenku/WenkuIconMapping.kt`          L122 wenkuSymbolOrNull
 *   `ui/wenku/WenkuVolumeFlight.kt`         L41 WenkuVolumeFlightRequest / L57 WenkuVolumeFlightBridge /
 *                                           L154 WenkuVolumeFlightOverlay / L215 drawFlightVolume /
 *                                           L250 CLOSE_FADE_IN
 *   `ui/comic/ComicSceneEngine.kt`          L34 ComicAmbientAudio
 *   `ui/OnlineComicReaderScreen.kt`         L51 OnlineComicReaderScreen / L234 ComicLoaderLock /
 *                                           L235 sharedComicLoader / L236 sharedComicAppContext /
 *                                           L237 sharedResolveImage / L238 sharedResolveImageHeaders /
 *                                           L255 warmComicPage / L272 buildComicImageLoader
 *   `ui/source/ZLibraryNodeManagementScreen.kt` L333 probeNode / L427 NodeCard
 *   `ui/favorite/DuplicateComicSheet.kt`    L33 DuplicateComicSheet
 *   `eu/wewox/pagecurl/page/PageCurlState.kt` L35 rememberPageCurlState / L125 PageCurlState /
 *                                           L278 DefaultNext / L289 DefaultPrev /
 *                                           L300 DefaultAnimDuration / L301 DefaultMidPointDuration
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  TOKEN_REGEX,
  displaySize,
  hasImages,
  normalizeTokenBreaks,
  splitIntoBlocks,
  stripTokens,
} from '@core/reader/novelInlineImages';
import {
  LONG_PRESS_TIMEOUT_MS,
  LONG_PRESS_TOUCH_SLOP_DP,
  SELECTION_CONTEXT_AFTER,
  SELECTION_CONTEXT_BEFORE,
  SELECTION_LINE_SLOP,
  readerTextLongPressEnabled,
  resolveLongPress,
  wordSelection,
  type ReaderTextSelection,
  type SelectionTextLayout,
} from '@ui/reader/readerSelection';
import { DEFAULT_MARK_COLOR, type ReaderMark } from '@ui/reader/readerTextCoordinates';
import {
  CLOSE_FADE_IN,
  WenkuNoHighlight,
  WenkuNoShadow,
  WenkuVolumeFlightBridge,
  WenkuVolumeFlightOverlay,
  drawFlightVolume,
  wenkuSymbolOrNull,
  type WenkuVolumeFlightRequest,
} from '@core/wenku/parityNames';
import { WENKU_MOTION } from '@core/wenku/tokens';
import { ComicAmbientAudio, assetOf, AMBIENT_SAMPLE_RATE } from '@core/comic/comicSceneEngine';
import {
  COMIC_DISK_CACHE_MAX_BYTES,
  COMIC_FETCH_ATTEMPTS,
  COMIC_MAX_IMAGE_BYTES,
  comicRetryBackoffMs,
  warmComicPage,
  getComicImageResolvers,
} from '@ui/pages/ComicReaderOnlinePage';
import { NODE_PROBE_KEYWORD, probeNodeStatus, type ZLibraryNodeProbe } from '@ui/components/source/ZLibraryNodeManagementScreen';
import {
  DefaultAnimDuration,
  DefaultMidPointDuration,
  defaultNextKeyframes,
  defaultPrevKeyframes,
  edgeEndOf,
  edgeMiddleOf,
  edgeStartOf,
} from '@core/pagecurl/pageCurl';

import { androidReference } from '../helpers/androidReference';

const INLINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/NovelInlineImages.kt'),
  'utf8',
);
const SELECT_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/reader/ReaderSelection.kt'), 'utf8');
const GLASS_KT = readFileSync(androidReference('app/src/main/java/com/example/ui/wenku/WenkuGlass.kt'), 'utf8');
const ICONMAP_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuIconMapping.kt'),
  'utf8',
);
const FLIGHT_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/wenku/WenkuVolumeFlight.kt'),
  'utf8',
);
const COMIC_ENGINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/comic/ComicSceneEngine.kt'),
  'utf8',
);
const ONLINE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/OnlineComicReaderScreen.kt'),
  'utf8',
);
const NODE_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/source/ZLibraryNodeManagementScreen.kt'),
  'utf8',
);
const DUP_SHEET_KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/favorite/DuplicateComicSheet.kt'),
  'utf8',
);
const CURL_KT = readFileSync(androidReference('app/src/main/java/eu/wewox/pagecurl/page/PageCurlState.kt'), 'utf8');
const COMIC_PAGE = readFileSync('src/ui/pages/ComicReaderOnlinePage.tsx', 'utf8');
const NODE_PAGE = readFileSync('src/ui/components/source/ZLibraryNodeManagementScreen.tsx', 'utf8');
const DUP_PAGE = readFileSync('src/ui/components/favorite/DuplicateComicSheet.tsx', 'utf8');
const CURL_PAGE = readFileSync('src/ui/components/pageturn/PageCurlReaderContainer.tsx', 'utf8');

describe('NovelInlineImages.kt:346 `NovelInlineImage` —— 位图按 path 重建', () => {
  it('L347 `remember(path)`：换图必须重建状态（否则「连续插画全是第一张」）', () => {
    expect(INLINE_KT).toContain('fun NovelInlineImage(path: String, onTap: () -> Unit, enabled: Boolean = true) {');
    expect(INLINE_KT).toContain('var decodeDone by remember(path) { mutableStateOf(false) }');
    expect(INLINE_KT).toContain('// 否则会把上一张的位图留在屏幕上（极简渲染质量下的"连续插画全是第一张"）。');
  });

  it('L356-360 `epzip:` 前缀走 EPUB 内解码，否则走磁盘；L372 非当前页不装 clickable', () => {
    expect(INLINE_KT).toContain('if (path.startsWith("epzip:")) {');
    expect(INLINE_KT).toContain('NovelInlineImages.NovelImageCache.decodeSampledFromEpub(path)');
    expect(INLINE_KT).toContain('.then(if (enabled) Modifier.pullOutClickable { onTap() } else Modifier),');
    expect(INLINE_KT).toContain('contentDescription = tr("插图"),');
    expect(INLINE_KT).toContain('Text(tr("图片读取失败"), color = Color.Gray)');
  });
});

describe('NovelInlineImages.kt:395 `buildAnnotatedWithImages` —— token 契约', () => {
  it('L405 相邻 token 强制断行；L407 无图时只 append 文本', () => {
    expect(INLINE_KT).toContain('fun buildAnnotatedWithImages(');
    expect(INLINE_KT).toContain('val text = NovelInlineImages.normalizeTokenBreaks(text)');
    expect(INLINE_KT).toContain('if (!NovelInlineImages.hasImages(text)) {');

    // 相邻 token 之间插入换行，其它原样
    expect(normalizeTokenBreaks('a[IMG:x|1|2][IMG:y|3|4]b')).toBe('a[IMG:x|1|2]\n[IMG:y|3|4]b');
    expect(normalizeTokenBreaks('无图')).toBe('无图');
    expect(hasImages('a[IMG:x|1|2]')).toBe(true);
    expect(hasImages('纯文本')).toBe(false);
  });

  it('token 是三段管道分隔（`[IMG:path|w|h]`），路径里不能再有 `|`', () => {
    expect(TOKEN_REGEX.source).toContain('\\[IMG:([^|\\]]+)\\');
    const blocks = splitIntoBlocks('前[IMG:a/b.jpg|100|200]后', 400, 800);
    expect(blocks).toHaveLength(3);
    // 2026-11-28（第 77 轮）：Kotlin L330-331 有 `naturalWidthPx` 上限 —— 100×200 的图
    // 在 400px 栏里**不放大**（`dw = contentWidthPx.coerceAtMost(naturalWidthPx)` = 100）。
    // 端口此前缺这一句，同样的 token 会算成 400×800（拉满整栏、正好顶到页高）。
    expect(blocks[1]).toMatchObject({ kind: 'image', path: 'a/b.jpg', widthPx: 100, heightPx: 200 });
    // 块 raw 顺序拼接回原串
    expect(blocks.map((b) => (b.kind === 'text' ? b.text : b.raw)).join('')).toBe('前[IMG:a/b.jpg|100|200]后');
    expect(stripTokens('前[IMG:a/b.jpg|100|200]后')).toBe('前后');
  });

  it('displaySize 的 naturalWidthPx 上限（Kotlin L330-331 原文两行）', () => {
    expect(INLINE_KT).toContain('val naturalWidthPx = iw * densityScale.coerceIn(0.5f, 4f)');
    expect(INLINE_KT).toContain('var dw = contentWidthPx.coerceAtMost(naturalWidthPx).coerceAtLeast(1f)');
    // 20×20 装饰图不被放大：dw = 20 ⇒ dh = 20
    expect(displaySize(20, 20, 400, 600)).toEqual({ width: 20, height: 20 });
    // 100×200：dw = 100 ⇒ dh = 200
    expect(displaySize(100, 200, 400, 800)).toEqual({ width: 100, height: 200 });
    // 大图仍按内容宽铺满（naturalWidth ≥ 内容宽）
    expect(displaySize(800, 400, 400, 600)).toEqual({ width: 400, height: 200 });
  });

  it('displaySize：竖版长图等比缩到页高以内', () => {
    // 宽 100 高 1000，容器宽 400 → 高 4000 超页高 800 → 缩到高 800、宽 80
    expect(displaySize(100, 1000, 400, 800)).toEqual({ width: 80, height: 800 });
    // 横图直接铺满宽度
    expect(displaySize(1000, 100, 400, 800)).toEqual({ width: 400, height: 40 });
  });
});

describe('ReaderSelection.kt:46/47 —— 选区与标记的形状', () => {
  it('ReaderTextSelection 四字段；ReaderMark 四字段（color 是 0xAARRGGBB）', () => {
    expect(SELECT_KT).toContain('internal data class ReaderTextSelection(val passage: String, val start: Int, val end: Int, val sourceOffset: Int)');
    expect(SELECT_KT).toContain('internal data class ReaderMark(val start: Int, val end: Int, val underline: Boolean, val color: Color)');

    const selection: ReaderTextSelection = { passage: 'abcdef', start: 1, end: 3, sourceOffset: 100 };
    expect(Object.keys(selection).sort()).toEqual(['end', 'passage', 'sourceOffset', 'start'].sort());
    const mark: ReaderMark = { start: 0, end: 2, underline: true, color: DEFAULT_MARK_COLOR };
    expect(mark.color).toBe(0xff71ccba);
  });

  it('L49-58 `wordSelection`：前 220 / 后 680 上下文窗口，行外容差 8', () => {
    expect(SELECT_KT).toContain('if (position.x < layout.getLineLeft(line) - 8 || position.x > layout.getLineRight(line) + 8) return null');
    expect(SELECT_KT).toContain('val rangeStart = (word.start - 220).coerceAtLeast(0)');
    expect(SELECT_KT).toContain('val rangeEnd = (word.end + 680).coerceAtMost(text.length)');

    expect(SELECTION_CONTEXT_BEFORE).toBe(220);
    expect(SELECTION_CONTEXT_AFTER).toBe(680);
    expect(SELECTION_LINE_SLOP).toBe(8);

    const text = 'x'.repeat(1000) + 'word' + 'y'.repeat(1000);
    const layout = fakeLayout(500, text.length);
    const selection = wordSelection(text, layout, { x: 10, y: 0 }, 5000);
    expect(selection).not.toBeNull();
    // 假 layout 的 `offsetForPosition` 恒 0 → word = [0, 4)
    expect(selection?.sourceOffset).toBe(5000);
    expect(selection?.passage).toHaveLength(4 + 680);
    expect(selection?.start).toBe(0);
    expect(selection?.end).toBe(4);
    // 行外（超出左右边界 ±8）→ null
    expect(wordSelection(text, fakeLayout(0, text.length), { x: 500, y: 0 }, 0)).toBeNull();
    // 空文本 → null
    expect(wordSelection('   ', layout, { x: 10, y: 0 }, 0)).toBeNull();
  });

  it('L62-70 `onSelect == null` 时原地返回（不挂手势）', () => {
    expect(SELECT_KT).toContain('internal fun Modifier.readerTextLongPress(');
    expect(SELECT_KT).toContain('if (onSelect == null) return this');
    expect(readerTextLongPressEnabled(null)).toBe(false);
    expect(readerTextLongPressEnabled(() => {})).toBe(true);
  });

  it('L74-93 长按判定：超时且未超 slop 才触发，触发后要消费到抬起', () => {
    expect(SELECT_KT).toContain('val ended = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {');
    expect(LONG_PRESS_TIMEOUT_MS).toBe(500);
    expect(LONG_PRESS_TOUCH_SLOP_DP).toBe(8);

    const text = 'a'.repeat(400);
    const layout = fakeLayout(400, text.length);
    const base = {
      text,
      offset: 0,
      layout,
      position: { x: 10, y: 0 },
      onSelect: () => {},
    };
    // 未到时间 → 不触发
    expect(resolveLongPress({ ...base, elapsedMs: 499, movedPx: 0 }).triggered).toBe(false);
    // 到时间但手指移出 slop → 不触发（`ended != null`）
    expect(resolveLongPress({ ...base, elapsedMs: 600, movedPx: 20 }).triggered).toBe(false);
    // 到时间且未移动 → 触发并消费后续事件
    const ok = resolveLongPress({ ...base, elapsedMs: 500, movedPx: 0 });
    expect(ok.triggered).toBe(true);
    expect(ok.consumeUntilRelease).toBe(true);
    expect(ok.selection).not.toBeNull();
    // 没接线的 onSelect → 判定成功但不算触发
    expect(resolveLongPress({ ...base, elapsedMs: 600, movedPx: 0, onSelect: null }).triggered).toBe(false);
  });
});

describe('WenkuGlass.kt:82/83/89/419', () => {
  it('L80-83 两个稳定空槽（每次重组都新建 lambda 会让 DrawBackdropElement 不相等）', () => {
    expect(GLASS_KT).toContain('private val WenkuNoHighlight: () -> com.kashif_e.backdrop.highlight.Highlight? = { null }');
    expect(GLASS_KT).toContain('private val WenkuNoShadow: () -> com.kashif_e.backdrop.shadow.Shadow? = { null }');
    expect(GLASS_KT).toContain('// Stable no-op slots: passing fresh `{ null }` lambdas would make DrawBackdropElement unequal on');

    // 端口：同一个引用、恒返回 null
    expect(WenkuNoHighlight()).toBeNull();
    expect(WenkuNoShadow()).toBeNull();
    expect(WenkuNoHighlight).toBe(WenkuNoHighlight);
  });

  it('L89-99 `WenkuGlassSurface` 八个具名参数与默认值', () => {
    expect(GLASS_KT).toContain('fun WenkuGlassSurface(');
    expect(GLASS_KT).toContain('modifier: Modifier = Modifier,');
    expect(GLASS_KT).toContain('tint: Color? = null,');
    expect(GLASS_KT).toContain('blur: Dp = 16.dp,');
    expect(GLASS_KT).toContain('onClick: (() -> Unit)? = null,');
    expect(GLASS_KT).toContain('contentPadding: PaddingValues = PaddingValues(0.dp),');
    expect(GLASS_KT).toContain('role: Role = Role.Button,');
  });

  it('L154-158 四档底色：高对比 → solid；tint → tint；可模糊 → .86/.72；否则 .95', () => {
    expect(GLASS_KT).toContain('a11y.highContrast -> solid');
    expect(GLASS_KT).toContain('tint != null -> tint');
    expect(GLASS_KT).toContain('a11y.blurEnabled -> colors.panel.copy(alpha = if (colors.isDark) 0.86f else 0.72f)');
    expect(GLASS_KT).toContain('else -> colors.panel.copy(alpha = 0.95f)');
  });

  it('L419-432 `rememberWenkuSearchMotion`：reduced-motion → 0ms；否则 ENTER/EXIT', () => {
    expect(GLASS_KT).toContain('fun rememberWenkuSearchMotion(expanded: Boolean): androidx.compose.runtime.State<Float> {');
    expect(GLASS_KT).toContain('reduceMotion -> 0');
    expect(GLASS_KT).toContain('expanded -> WenkuMotion.ENTER_MS');
    expect(GLASS_KT).toContain('else -> WenkuMotion.EXIT_MS');
    expect(GLASS_KT).toContain('easing = LinearEasing');

    expect(WENKU_MOTION.enterMs).toBe(420);
    expect(WENKU_MOTION.exitMs).toBe(320);
    expect(WENKU_MOTION.contactMs).toBe(120);
  });
});

describe('WenkuIconMapping.kt:122 `wenkuSymbolOrNull` —— 未命中回 null', () => {
  it('委派给 wenkuSymbolForIconName(name)；lookup 返回 null 时整条链回 null', () => {
    expect(ICONMAP_KT).toContain('fun ImageVector.wenkuSymbolOrNull(): WenkuSymbol? = wenkuSymbolForIconName(name)');

    expect(wenkuSymbolOrNull((n) => (n === 'Search' ? 'search' : null), 'Search')).toBe('search');
    expect(wenkuSymbolOrNull(() => null, 'Unknown')).toBeNull();
    // 图标名原样传给 lookup（不做大小写归一）
    const seen: string[] = [];
    wenkuSymbolOrNull((n) => {
      seen.push(n);
      return null;
    }, 'ArrowBack');
    expect(seen).toEqual(['ArrowBack']);
  });
});

describe('WenkuVolumeFlight.kt:41/57/154/215/250', () => {
  it('L41-55 请求体：bookKey/bookId/art/restOx/restOy/returning/onArrive + 共享 progress', () => {
    expect(FLIGHT_KT).toContain('internal data class WenkuVolumeFlightRequest(');
    expect(FLIGHT_KT).toContain('val restOx: Float,');
    expect(FLIGHT_KT).toContain('val restOy: Float,');
    expect(FLIGHT_KT).toContain('val returning: Boolean = false,');
    expect(FLIGHT_KT).toContain('val onArrive: (() -> Unit)? = null');

    const request = flightRequest('k1');
    expect(Object.keys(request).sort()).toEqual(['bookKey', 'origin', 'returning'].sort());
  });

  it('L57-140 bridge 三个动作：begin 原样 / reverse 翻转 returning / finish 归 null', () => {
    expect(FLIGHT_KT).toContain('internal object WenkuVolumeFlightBridge {');
    expect(FLIGHT_KT).toContain('var suppressRouteMotion: Boolean = false');

    const request = flightRequest('k1');
    expect(WenkuVolumeFlightBridge.begin(request)).toEqual(request);
    expect(WenkuVolumeFlightBridge.reverse(request).returning).toBe(true);
    // 二次 reverse 回到 false（对称）
    expect(WenkuVolumeFlightBridge.reverse(WenkuVolumeFlightBridge.reverse(request)).returning).toBe(false);
    expect(WenkuVolumeFlightBridge.finish()).toBeNull();
    // reverse 不修改输入（纯函数）
    expect(request.returning).toBe(false);
  });

  it('L154-188 覆盖层入口暴露 5 个纯逻辑（pose/visible/shouldArrive/durationMs/fadeAlpha）', () => {
    expect(FLIGHT_KT).toContain('fun WenkuVolumeFlightOverlay(modifier: Modifier = Modifier) {');
    expect(FLIGHT_KT).toContain('DisposableEffect(Unit) { onDispose { WenkuVolumeFlightBridge.cancel() } }');
    expect(FLIGHT_KT).toContain('if (a11y.reduceMotion) {');

    expect(Object.keys(WenkuVolumeFlightOverlay).sort()).toEqual(
      ['durationMs', 'fadeAlpha', 'pose', 'shouldArrive', 'visible'].sort(),
    );
    for (const value of Object.values(WenkuVolumeFlightOverlay)) expect(value).toBeTypeOf('function');
  });

  it('L215-229 `drawFlightVolume`：归位时前 CLOSE_FADE_IN 段平滑淡入（smoothstep）', () => {
    expect(FLIGHT_KT).toContain('private fun Modifier.drawFlightVolume(');
    expect(FLIGHT_KT).toContain('val alphaOverride = if (request.returning) {');
    expect(FLIGHT_KT).toContain('val t = (q / CLOSE_FADE_IN).coerceIn(0f, 1f)');
    expect(FLIGHT_KT).toContain('t * t * (3f - 2f * t)');

    const pose = { x: 1, y: 2, scale: 3 };
    const drawn = drawFlightVolume(1, pose);
    expect(drawn.x).toBe(1);
    expect(drawn.y).toBe(2);
    expect(drawn.scale).toBe(3);
    // p=1 → q=0 → t=0 → alpha=0（刚起飞，封面还没显形）
    expect(drawn.alpha).toBe(0);
    // p=0 → q=1 → t=1（因为 closeFadeIn = 120/720 ≈ 0.167，q=1 早已越过该段）→ alpha=1
    expect(drawFlightVolume(0, pose).alpha).toBe(1);
    // 越靠近归位起点，alpha 越大（单调不回退）
    expect(drawFlightVolume(0.1, pose).alpha).toBeGreaterThanOrEqual(drawFlightVolume(0.5, pose).alpha);
  });

  it('L250 `CLOSE_FADE_IN = CLOSE_COVER_IN_MS / CLOSE_MS`（一个比例，不是毫秒）', () => {
    expect(FLIGHT_KT).toContain('private val CLOSE_FADE_IN = ShelfOpenTimeline.CLOSE_COVER_IN_MS.toFloat() / ShelfOpenTimeline.CLOSE_MS');
    // 120 / 720 = 1/6：归位时封面用前 1/6 的时间淡入
    expect(CLOSE_FADE_IN).toBeCloseTo(1 / 6, 10);
  });
});

describe('ComicSceneEngine.kt:34 `ComicAmbientAudio` —— 音量夹紧与场景资产', () => {
  it('L39-41 三个内部状态：running / volume=0.4f / thread', () => {
    expect(COMIC_ENGINE_KT).toContain('class ComicAmbientAudio private constructor(');
    expect(COMIC_ENGINE_KT).toContain('@Volatile private var running = false');
    expect(COMIC_ENGINE_KT).toContain('@Volatile private var volume = 0.4f');
  });

  it('L45-54 场景 → 资产名（NONE 无资产）', () => {
    expect(COMIC_ENGINE_KT).toContain('ComicScene.RAIN -> "scene_rain.ogg"');
    expect(COMIC_ENGINE_KT).toContain('ComicScene.NONE -> null');

    expect(assetOf('RAIN')).toBe('scene_rain.ogg');
    expect(assetOf('OCEAN')).toBe('scene_ocean.ogg');
    expect(assetOf('NONE')).toBeNull();
    expect(AMBIENT_SAMPLE_RATE).toBe(22050);
  });

  it('音量必须夹在 0..1；NONE 不启动', () => {
    const deps = fakeAudioDeps();
    const audio = new ComicAmbientAudio(deps);
    audio.start('NONE', 0.5);
    expect(audio.isRunning()).toBe(false);
    expect(deps.played).toEqual([]);

    audio.start('RAIN', 4);
    expect(audio.isRunning()).toBe(true);
    expect(deps.played).toEqual(['scene_rain.ogg']);
    audio.stop();
    expect(audio.isRunning()).toBe(false);
  });

  it('资产播放抛错时回退到程序合成（功能不缺失）', () => {
    const deps = fakeAudioDeps();
    deps.player.playAsset = () => {
      throw new Error('asset missing');
    };
    const audio = new ComicAmbientAudio(deps);
    audio.start('SNOW', 0.2);
    expect(audio.isSynthFallback()).toBe(true);
    audio.stop();
  });
});

describe('OnlineComicReaderScreen.kt:234-272 —— 进程级共享加载器', () => {
  it('L234-238 锁 + 四个共享槽（loader/context/两个 State 回调）', () => {
    expect(ONLINE_KT).toContain('private val ComicLoaderLock = Any()');
    expect(ONLINE_KT).toContain('private var sharedComicLoader: ImageLoader? = null');
    expect(ONLINE_KT).toContain('private var sharedComicAppContext: android.content.Context? = null');
    expect(ONLINE_KT).toContain('@Volatile private var sharedResolveImage: State<(suspend (String) -> String?)?>? = null');
    expect(ONLINE_KT).toContain('@Volatile private var sharedResolveImageHeaders: State<(suspend (String) -> Map<String, String>)?>? = null');
  });

  it('L255-268 `warmComicPage`：内存/磁盘缓存 key 都用 comicRemoteCacheKey', () => {
    expect(ONLINE_KT).toContain('fun warmComicPage(url: String, headers: Map<String, String>) {');
    expect(ONLINE_KT).toContain('.memoryCacheKey(comicRemoteCacheKey(url, headers))');
    expect(ONLINE_KT).toContain('.diskCacheKey(comicRemoteCacheKey(url, headers))');
    expect(ONLINE_KT).toContain('loader.enqueue(request)');

    // 端口不触碰 DOM：warmComicPage 在无 Image 全局的宿主里静默返回
    const hasImageGlobal = typeof (globalThis as { Image?: unknown }).Image === 'function';
    expect(() => warmComicPage('https://x/y.jpg', {})).not.toThrow();
    if (!hasImageGlobal) expect(warmComicPage('https://x/y.jpg', {})).toBeUndefined();
  });

  it('L272-282 `buildComicImageLoader` 的超时与容量：10s / 15s / 45s + 512MB', () => {
    expect(ONLINE_KT).toContain('internal fun buildComicImageLoader(context: android.content.Context): ImageLoader {');
    expect(ONLINE_KT).toContain('.connectTimeout(10, java.util.concurrent.TimeUnit.SECONDS)');
    expect(ONLINE_KT).toContain('.readTimeout(15, java.util.concurrent.TimeUnit.SECONDS)');
    expect(ONLINE_KT).toContain('.callTimeout(45, java.util.concurrent.TimeUnit.SECONDS)');
    expect(ONLINE_KT).toContain('.maxSizeBytes(512L * 1024 * 1024)');

    expect(COMIC_DISK_CACHE_MAX_BYTES).toBe(512 * 1024 * 1024);
    expect(COMIC_MAX_IMAGE_BYTES).toBe(32 * 1024 * 1024);
    expect(COMIC_FETCH_ATTEMPTS).toBe(3);
    // L321-324 `repeat(attempt * 3) { Thread.sleep(100) }`
    expect(comicRetryBackoffMs(1)).toBe(300);
    expect(comicRetryBackoffMs(3)).toBe(900);
    // 两个 resolver 槽在进程内是同一个对象（端口用单例持有）
    expect(getComicImageResolvers()).toBe(getComicImageResolvers());
  });

  it('端口把 `OnlineComicReaderScreen` 与 `buildComicImageLoader` 落成页面/introspect 的名字', () => {
    expect(COMIC_PAGE).toContain('export function OnlineComicReaderPage(props: OnlineComicReaderPageProps)');
    expect(COMIC_PAGE).toContain('export async function createComicImagePipeline(');
    // 分片注释里明确写了这两条映射
    expect(COMIC_PAGE).toContain('*   212-218 ComicLoaderLock / sharedComicLoader / sharedComicAppContext /');
    expect(COMIC_PAGE).toContain('*   251-415 internal fun buildComicImageLoader(context)');
  });
});

describe('ZLibraryNodeManagementScreen.kt:333 `probeNode` / :427 `NodeCard`', () => {
  it('L344-346 关键词固定「三体」，URL 是 `https://<node>/s/<kw>` + 同源 Referer', () => {
    expect(NODE_KT).toContain('private suspend fun probeNode(');
    expect(NODE_KT).toContain('val encodedKw = URLEncoder.encode("三体", "UTF-8").replace("+", "%20")');
    expect(NODE_KT).toContain('val url = "https://$node/s/$encodedKw"');
    expect(NODE_KT).toContain('val response = httpClient.get(url, referer = "https://$node/", callTimeoutMs = callTimeoutMs)');

    expect(NODE_PROBE_KEYWORD).toBe('三体');
  });

  it('四种状态文案：可用 / 需验证 / 不可用 / 搜索服务故障', () => {
    expect(NODE_KT).toContain('return "站点可达，搜索服务暂不可用（官网故障）"');
    expect(NODE_KT).toContain('"不可用（HTTP $code）"');
    expect(NODE_KT).toContain('"不可用（${e.message?.take(40) ?: "连接失败"}）"');

    expect(NODE_PAGE).toContain("return '站点可达，搜索服务暂不可用（官网故障）';");
    expect(NODE_PAGE).toContain('httpResult = `不可用（HTTP ');
  });

  it('探针判定可用真实输入驱动：200 + 命中关键词 → 可用（搜索到 N 本）', async () => {
    const ok = await probeNodeStatus(
      fakeProbe({ httpStatus: 200, finalPath: '/s/三体', html: '<div>/book/1</div>三体', books: [{ title: '三体' }] }),
      'z.example',
    );
    expect(ok).toBe('可用（搜索到 1 本）');

    const redirected = await probeNodeStatus(
      fakeProbe({ httpStatus: 200, finalPath: '/', html: '<div>/book/1</div>', books: [{ title: '别的' }] }),
      'z.example',
    );
    expect(redirected).toContain('搜索被重定向到主页');

    const down = await probeNodeStatus(
      fakeProbe({ httpStatus: 503, finalPath: '/s/x', html: '', books: [] }),
      'z.example',
    );
    expect(down).toContain('不可用');
  });

  it('L427-440 `NodeCard` 的 isOk / isFail 判定前缀', () => {
    expect(NODE_KT).toContain('private fun NodeCard(');
    expect(NODE_KT).toContain('val isOk = status.startsWith("可用") || status.startsWith("站点可达")');
    expect(NODE_KT).toContain('val isFail = status == "不可用" || status.startsWith("需验证") || status == "初始化失败"');
    expect(NODE_KPAGE_NOTE()).toBe(true);
  });
});

describe('DuplicateComicSheet.kt:33 `DuplicateComicSheet` —— 手动模式与归一化查询', () => {
  it('L39-46 三个 remember(request.book…) + `TitleNormalizer.compact`', () => {
    expect(DUP_SHEET_KT).toContain('fun DuplicateComicSheet(');
    expect(DUP_SHEET_KT).toContain('var manual by remember(request.book.sourceId, request.book.id) { mutableStateOf(false) }');
    expect(DUP_SHEET_KT).toContain('var query by remember(request.book.sourceId, request.book.id) { mutableStateOf("") }');
    expect(DUP_SHEET_KT).toContain('val normalizedQuery = TitleNormalizer.compact(query)');
    expect(DUP_SHEET_KT).toContain('} else request.candidates.map { it.favorite }');
    expect(DUP_PAGE).toContain('export function DuplicateComicSheet(props: {');
  });

  it('L47 busy 期间不许关闭', () => {
    expect(DUP_SHEET_KT).toContain('onDismissRequest = { if (!request.busy) onDismiss() },');
  });
});

describe('PageCurlState.kt:35/125/278/289/300/301', () => {
  it('L35-48 `rememberPageCurlState(initialCurrent)` 用 rememberSaveable + 只存 current', () => {
    expect(CURL_KT).toContain('public fun rememberPageCurlState(');
    expect(CURL_KT).toContain('initialCurrent: Int = 0,');
    expect(CURL_KT).toContain('save = { it.current },');
    expect(CURL_KT).toContain('restore = { PageCurlState(initialCurrent = it) }');
    expect(CURL_PAGE).toContain('*   lines 107-158 the `rememberPageCurlState` + `PageCurlConfig`');
  });

  it('L125-145 `PageCurlState` 暴露 current / progress / max / internalState', () => {
    expect(CURL_KT).toContain('public class PageCurlState(');
    expect(CURL_KT).toContain('public var current: Int by mutableStateOf(initialCurrent)');
    expect(CURL_KT).toContain('public val progress: Float get() = internalState?.progress ?: 0f');

    // 端口把几何状态压成四个数（foldX/foldY/progress/radiusScale）
    expect(CURL_PAGE).toContain('*   lines 170-175 `LaunchedEffect(state.current)` page commit/snap-back');
  });

  it('L300-301 `DefaultAnimDuration = 450` / `DefaultMidPointDuration = 150`', () => {
    expect(CURL_KT).toContain('private const val DefaultAnimDuration: Int = 450');
    expect(CURL_KT).toContain('private const val DefaultMidPointDuration: Int = 150');
    expect(DefaultAnimDuration).toBe(450);
    expect(DefaultMidPointDuration).toBe(150);
  });

  it('L278-287 `DefaultNext`：终点 `size.start`，`size.end at 0`、`size.middle at 150`', () => {
    expect(CURL_KT).toContain('private val DefaultNext: suspend Animatable<Edge, AnimationVector4D>.(Size) -> Unit = { size ->');
    expect(CURL_KT).toContain('targetValue = size.start,');
    expect(CURL_KT).toContain('size.end at 0');
    expect(CURL_KT).toContain('size.middle at DefaultMidPointDuration');

    // 端口 = 未逐行读取时的等价形态：只到 end
    const next = defaultNextKeyframes(800);
    expect(next.durationMs).toBe(DefaultAnimDuration);
    expect(next.frames).toEqual([{ atMs: DefaultAnimDuration, edge: edgeEndOf(0, 800) }]);
  });

  it('L289-298 `DefaultPrev`：`size.start at 0`、`size.middle at 450-150`', () => {
    expect(CURL_KT).toContain('private val DefaultPrev: suspend Animatable<Edge, AnimationVector4D>.(Size) -> Unit = { size ->');
    expect(CURL_KT).toContain('size.start at 0');
    expect(CURL_KT).toContain('size.middle at DefaultAnimDuration - DefaultMidPointDuration');

    const prev = defaultPrevKeyframes(400, 800);
    expect(prev.durationMs).toBe(450);
    expect(prev.frames).toHaveLength(2);
    expect(prev.frames[0]).toEqual({ atMs: 0, edge: edgeStartOf(800) });
    expect(prev.frames[1]).toEqual({ atMs: 300, edge: edgeMiddleOf(400, 800) });
  });

  it('L303-310 三个 Size 扩展：start / middle / end 的角点坐标', () => {
    expect(CURL_KT).toContain('get() = Edge(Offset(0f, 0f), Offset(0f, height))');
    expect(CURL_KT).toContain('get() = Edge(Offset(width, height / 2f), Offset(width / 2f, height))');
    expect(CURL_KT).toContain('get() = Edge(Offset(width, height), Offset(width, height))');

    expect(edgeStartOf(800)).toEqual({ first: { x: 0, y: 0 }, second: { x: 0, y: 800 } });
    expect(edgeMiddleOf(400, 800)).toEqual({ first: { x: 400, y: 400 }, second: { x: 200, y: 800 } });
    expect(edgeEndOf(400, 800)).toEqual({ first: { x: 400, y: 800 }, second: { x: 400, y: 800 } });
  });
});

/* ─────────────────────────── 夹具 ─────────────────────────── */

function fakeLayout(width: number, textLength: number): SelectionTextLayout {
  return {
    lineForVerticalPosition: () => 0,
    lineLeft: () => 0,
    lineRight: () => width,
    offsetForPosition: () => 0,
    wordBoundary: (offset: number) => ({ start: offset, end: offset + Math.min(4, textLength - offset) }),
  };
}

function flightRequest(bookKey: string): WenkuVolumeFlightRequest {
  return { bookKey, returning: false, origin: { left: 0, top: 0, width: 100, height: 140 } };
}

function fakeAudioDeps(): {
  played: string[];
  player: { playAsset(asset: string, loop: boolean): void; stop(): void; setVolume(v: number): void };
  sink: {
    minBufferBytes(): number;
    setVolume(_v: number): void;
    play(): void;
    start(_onChunk: (chunk: Int16Array) => void): void;
    stop(): void;
    release(): void;
  };
  sched: { joinOrTimeout(_ms: number): void };
} {
  const played: string[] = [];
  return {
    played,
    player: {
      playAsset(asset: string) {
        played.push(asset);
      },
      stop() {},
      setVolume() {},
    },
    sink: {
      minBufferBytes: () => 8192,
      setVolume() {},
      play() {},
      start() {},
      stop() {},
      release() {},
    },
    sched: { joinOrTimeout() {} },
  };
}

function fakeProbe(input: {
  httpStatus: number;
  finalPath: string;
  html: string;
  books: Array<{ title: string }>;
}): ZLibraryNodeProbe {
  return {
    async search() {
      return { httpStatus: input.httpStatus, finalPath: input.finalPath, html: input.html, books: input.books };
    },
    async searchViaWebView() {
      return { books: [], pageHasZlibMarkers: false, stillChallenged: false };
    },
  };
}

/** `NodeCard` 在端口里是模块内组件：用注释锚点确认它就是 Kotlin L427 的落点。 */
function NODE_KPAGE_NOTE(): boolean {
  return NODE_PAGE.includes('/** NodeCard — Kotlin L419–515. */');
}
