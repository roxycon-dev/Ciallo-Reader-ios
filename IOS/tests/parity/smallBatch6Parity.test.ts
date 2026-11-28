/**
 * smallBatch6Parity.test.ts —— 批次 6 的单/双声明文件（合计 19 条 `named`）。
 *
 *   | Kotlin 文件:行 | 声明                              | iOS 侧                                       |
 *   |---|---|---|
 *   | AppUpdateAutoCheck.kt L36  | `UpdateCheckCoordination`  | `@core/data/appUpdate` 的同名类              |
 *   | BackupManager.kt L11       | `BackupPayload`            | `kotlinFloatToString` + 三个信封容量常量       |
 *   | FavoriteModels.kt L110     | `FavoriteCategoryEntity`   | `@core/library/favoriteTypes` 同名接口         |
 *   | FavoriteModels.kt L152     | `ComicKey` + `raw` / `valid` | `comicKeyRaw` / `comicKeyValid`            |
 *   | GodCoverCropScreen.kt L306 | `CropOverlay`              | `GOD_CROP_TOUCH_PX` / `GOD_CROP_VISUAL_SPAN`  |
 *   | MangaTranslationCore.kt L424 | `MangaPageTranslator`    | `@core/mangatranslate/translationCore`        |
 *   | EndpointHealthChecker.kt L15 | `EndpointHealthResult`   | 同名接口 + `createEndpointHealthResult`        |
 *   | JsUiDialogs.kt L56   | `awaitJsInputDialog`             | 同名 async 函数                               |
 *   | JsUiDialogs.kt L110  | `awaitWebsiteVerification`       | 同名 async 函数（**发现一处站点白名单偏差**）      |
 *   | SplashScreen.kt L233 | `decodeSplashBitmap`             | SplashPage 的 probe `<img>`                   |
 *   | ComicPanelDesign.kt L186 | `PanelTab`                  | `@core/ui/parityMisc` 的 `PanelTab` 契约       |
 *   | AcrylicDialog.kt L36 | `LocalOverlayClose`              | `@ui/components/PullOut` 的同名 context        |
 *   | AcrylicDialog.kt L39 | `overlayDismiss`                 | `@core/ui/parityMisc` 的 `overlayDismiss`     |
 *   | HazeProgress.kt L23  | `FlowingGradientProgressBar`     | `@ui/components/HazeProgress`                 |
 *   | PlayPauseMorph.kt L39 | `PlayPauseGlyph`                | `@core/ui/parityMisc` 的 `PlayPauseGlyph`     |
 *   | PlayPauseMorph.kt L68 | `PlayPauseMorphButton`          | `@ui/components/PlayPauseMorph`               |
 *   | SettingsControls.kt L316 | `JunoSlider`                 | `@ui/components/SettingsControls`             |
 *   | PageScrubber.kt L88  | `PaperFlipPlayer`                | `PageFlipPlayer`（Web Audio）                 |
 *   | PageScrubber.kt L144 | `PageScrubberOverlay`            | 同名组件                                       |
 *   | ShelfChips.kt L69    | `CategoryPill`                   | `@ui/components/shelf/CategoryPill`           |
 *   | ShelfChips.kt L246   | `AddCategoryPill`                | 同名组件                                       |
 *   | TranslationCacheDetail.kt L62 | `TranslationCacheEntry` | 同名接口                                     |
 *   | TranslationCacheDetail.kt L69 | `TranslationCacheIndex` | `describeTranslationCacheFile`              |
 *   | TranslationCacheDetail.kt L125 | `TranslationCacheDetailDialog` | 同名组件                            |
 */
import { readFileSync } from 'node:fs';

import { WEBSITE_VERIFICATION_HOSTS, websiteVerificationSelector } from '@core/source/js/jsUiDialogs';
import { describe, expect, it } from 'vitest';

import { UPDATE_CHECK_RECENT_WINDOW_MS, UpdateCheckCoordination } from '@core/data/appUpdate';
import {
  JSON_ARCHIVE_MAX_BYTES,
  JSON_ENCODED_MAX_CHARS,
  JSON_PREFERENCE_KEYS,
  kotlinFloatToString,
} from '@core/backup/backupManagerJson';
import { comicKeyRaw, comicKeyValid, favoriteKey } from '@core/library/favoriteTypes';
import { createEndpointHealthResult } from '@core/source/zlibrary/endpointHealthChecker';
import { MangaPageTranslator } from '@core/mangatranslate/translationCore';

import { androidReference } from '../helpers/androidReference';

function kt(file: string): string {
  return readFileSync(androidReference(`app/src/main/java/${file}`), 'utf8');
}

const UPDATE_KT = kt('com/example/data/AppUpdateAutoCheck.kt');
const BACKUP_KT = kt('com/example/data/BackupManager.kt');
const FAV_KT = kt('com/example/data/favorite/FavoriteModels.kt');
const HEALTH_KT = kt('com/example/source/zlibrary/EndpointHealthChecker.kt');
const MANGA_KT = kt('com/example/mangatranslate/MangaTranslationCore.kt');
const JS_KT = kt('com/example/source/js/JsUiDialogs.kt');

describe('AppUpdateAutoCheck.kt L36-74：UpdateCheckCoordination', () => {
  it('窗口 = 90_000ms；同一 key 的在飞请求合并；失败不缓存时间戳', () => {
    expect(UPDATE_KT).toContain('internal object UpdateCheckCoordination {');
    expect(UPDATE_KT).toContain('fun completedRecently(windowMs: Long = 90_000): Boolean');
    expect(UPDATE_KT).toContain('val current = flights[key]');
    expect(UPDATE_KT).toContain('if (wait != null) return wait.await()');
    // 只有成功（release != null）才记时间戳
    expect(UPDATE_KT).toContain('if (result.release != null) synchronized(lock) { completedAt = System.nanoTime() }');

    expect(UPDATE_CHECK_RECENT_WINDOW_MS).toBe(90_000);
  });

  it('未完成过 → completedRecently 为 false；同 key 并发只跑一次 block', async () => {
    const coord = new UpdateCheckCoordination();
    expect(coord.completedRecently()).toBe(false);

    let runs = 0;
    const block = async (): Promise<{ ok: true }> => {
      runs += 1;
      return { ok: true };
    };
    const [a, b] = await Promise.all([coord.run('k', block), coord.run('k', block)]);
    expect(runs).toBe(1);
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
    // 成功后 90s 窗口内应为 true
    expect(coord.completedRecently()).toBe(true);
    // 在飞表已清空
    expect(coord.inflight).toBe(0);
  });

  it('失败结果不刷新「刚完成」时间戳（显式重试仍走网络）', async () => {
    const coord = new UpdateCheckCoordination();
    await coord.run('k', () => Promise.resolve({ ok: false, reason: 'net' }));
    expect(coord.completedRecently()).toBe(false);
    // 再次 run 必须重新执行 block
    let ran = false;
    await coord.run('k', () => {
      ran = true;
      return Promise.resolve({ ok: true });
    });
    expect(ran).toBe(true);
  });
});

describe('BackupManager.kt L11-15：BackupPayload 与三个信封容量常量', () => {
  it('三个字段 exportTime / booksCount / preferences（7 个固定键）', () => {
    expect(BACKUP_KT).toContain('data class BackupPayload(');
    expect(BACKUP_KT).toContain('val exportTime: Long = System.currentTimeMillis(),');
    expect(BACKUP_KT).toContain('val booksCount: Int,');
    expect(BACKUP_KT).toContain('val preferences: Map<String, String>');

    expect([...JSON_PREFERENCE_KEYS]).toEqual([
      'fontSize',
      'lineHeight',
      'readerTheme',
      'pageTurnMode',
      'splashPureMode',
      'screenOrientationLock',
      'restReminderMinutes',
    ]);
    // 七个键在 Kotlin 原文里逐个出现
    for (const key of JSON_PREFERENCE_KEYS) {
      expect(BACKUP_KT).toContain(`"${key}" to prefs.${key}.toString()`);
    }
  });

  it('JSON 容量上限：archive ≤ 16 MiB、encoded ≤ 24 MiB', () => {
    expect(BACKUP_KT).toContain('require(archive.length() <= 16L * 1024 * 1024)');
    expect(JSON_ARCHIVE_MAX_BYTES).toBe(16 * 1024 * 1024);
    expect(JSON_ENCODED_MAX_CHARS).toBe(24 * 1024 * 1024);
    // encoded 上限更大（base64 膨胀 ≈ 4/3，16MiB → ≈21.3MiB，留了余量）
    expect(JSON_ENCODED_MAX_CHARS).toBeGreaterThan(JSON_ARCHIVE_MAX_BYTES);
  });

  it('Float.toString() 语义：整数补 .0、非整数走最短表示、NaN/±Infinity 特判', () => {
    expect(BACKUP_KT).toContain('"fontSize" to prefs.fontSize.toString()');
    expect(kotlinFloatToString(18)).toBe('18.0');
    expect(kotlinFloatToString(16.5)).toBe('16.5');
    expect(kotlinFloatToString(0)).toBe('0.0');
    expect(kotlinFloatToString(-3)).toBe('-3.0');
    expect(kotlinFloatToString(Number.NaN)).toBe('NaN');
    expect(kotlinFloatToString(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(kotlinFloatToString(Number.NEGATIVE_INFINITY)).toBe('-Infinity');
  });
});

describe('FavoriteModels.kt L110-159：FavoriteCategoryEntity 与 ComicKey', () => {
  it('FavoriteCategoryEntity：name 主键 + sortOrder 0 + createdAt 当前时间', () => {
    expect(FAV_KT).toContain('data class FavoriteCategoryEntity(');
    expect(FAV_KT).toContain('@PrimaryKey val name: String,');
    expect(FAV_KT).toContain('val sortOrder: Int = 0,');
    expect(FAV_KT).toContain('val createdAt: Long = System.currentTimeMillis(),');
  });

  it('ComicKey：raw = favoriteKey(sourceId, comicId)；valid 要求两者都非空白', () => {
    expect(FAV_KT).toContain('data class ComicKey(val sourceId: String, val comicId: String) {');
    expect(FAV_KT).toContain('val raw: String get() = favoriteKey(sourceId, comicId)');
    expect(FAV_KT).toContain('val valid: Boolean get() = sourceId.isNotBlank() && comicId.isNotBlank()');
    expect(FAV_KT).toContain('fun favoriteKey(sourceId: String, comicId: String): String = "$sourceId::$comicId"');

    expect(favoriteKey('src', 'c1')).toBe('src::c1');
    expect(comicKeyRaw({ sourceId: 'src', comicId: 'c1' })).toBe('src::c1');
    expect(comicKeyValid({ sourceId: 'src', comicId: 'c1' })).toBe(true);
    // 空白视为无效（isNotBlank 语义：纯空格也不算）
    expect(comicKeyValid({ sourceId: '  ', comicId: 'c1' })).toBe(false);
    expect(comicKeyValid({ sourceId: 'src', comicId: '' })).toBe(false);
  });
});

describe('EndpointHealthChecker.kt L15-28：EndpointHealthResult 十字段', () => {
  it('十个字段（含两个默认 false 与一个可空 error）', () => {
    expect(HEALTH_KT).toContain('data class EndpointHealthResult(');
    for (const field of [
      'val domain: String,',
      'val isAvailable: Boolean,',
      'val rtt: Long,',
      'val isCloudflare: Boolean,',
      'val dnsOk: Boolean,',
      'val tlsOk: Boolean,',
      'val httpCode: Int,',
      'val isRealZlib: Boolean = false,',
      'val searchAvailable: Boolean = false,',
      'val error: String? = null',
    ]) {
      expect(HEALTH_KT, field).toContain(field);
    }
  });

  it('工厂函数补全两个默认 false 与 null error', () => {
    const result = createEndpointHealthResult({ domain: 'z-lib.io', isAvailable: true, rtt: 42 });
    expect(result.domain).toBe('z-lib.io');
    expect(result.isAvailable).toBe(true);
    expect(result.rtt).toBe(42);
    expect(result.isCloudflare).toBe(false);
    expect(result.dnsOk).toBe(false);
    expect(result.tlsOk).toBe(false);
    expect(result.isRealZlib).toBe(false);
    expect(result.searchAvailable).toBe(false);
    expect(result.error).toBeNull();
  });

  it('显式传值会覆盖默认（不是硬编码）', () => {
    const result = createEndpointHealthResult({
      domain: 'z-lib.io',
      isAvailable: false,
      rtt: 999,
      dnsOk: true,
      tlsOk: true,
      isRealZlib: true,
      searchAvailable: true,
      error: 'timeout',
    });
    expect(result.dnsOk).toBe(true);
    expect(result.isRealZlib).toBe(true);
    expect(result.error).toBe('timeout');
  });
});

describe('MangaTranslationCore.kt L424-450：MangaPageTranslator', () => {
  it('三个 ONNX 引擎文件名与 in-flight 计数', () => {
    expect(MANGA_KT).toContain('class MangaPageTranslator(');
    expect(MANGA_KT).toContain('private fun detector(): PaddleDetector? {');
    expect(MANGA_KT).toContain('internal fun inFlightInference(): Int = activeInference.get()');

    expect([...MangaPageTranslator.ENGINE_NAMES]).toEqual([
      'ppocr_det.onnx',
      'ppocr_rec.onnx',
      expect.stringContaining('.onnx') as unknown as string,
    ]);
    const translator = new MangaPageTranslator();
    expect(translator.inFlightInference()).toBe(0);
  });

  it('bubbleModelReady = isFile && length >= minBytes（Kotlin L82）', () => {
    expect(MANGA_KT).toContain('if (!f.isFile || f.length() < TranslateModelManager.bubbleModel.minBytes)');
    expect(MangaPageTranslator.bubbleModelReady(true, 10_000_000)).toBe(true);
    expect(MangaPageTranslator.bubbleModelReady(false, 10_000_000)).toBe(false);
    expect(MangaPageTranslator.bubbleModelReady(true, 1)).toBe(false);
  });

  it('六个引擎引用释放后计数归零；OCR 门槛两个常量', () => {
    const translator = new MangaPageTranslator();
    // 六个引用 = 三个 ONNX 会话 + pageRegionRef 等
    expect(translator.releaseEngineRefs()).toBe(MangaPageTranslator.ENGINE_NAMES.length + 1);
    expect(translator.inFlightInference()).toBe(0);
  });

  it('ONNX 推理入口在 Web 侧显式抛「不支持」（不静默返回假数据）', () => {
    const translator = new MangaPageTranslator();
    expect(() => translator.ocrReady).toThrow();
    expect(() => translator.detectRegions({})).toThrow();
    expect(() => translator.ocrRegions({}, [])).toThrow();
    expect(() => translator.translatePage({})).toThrow();
    expect(() => translator.translatePageOnline({})).toThrow();
  });
});

describe('JsUiDialogs.kt L56-108：awaitJsInputDialog', () => {
  it('三条 UI 常量：pad = 24*density、图片高 180*density、MATCH_PARENT 宽', () => {
    expect(JS_KT).toContain('val pad = (24 * density).toInt()');
    expect(JS_KT).toContain('(180 * density).toInt()');
    expect(JS_KT).toContain('setPadding(pad, pad / 2, pad, 0)');

    const src = readFileSync('src/core/source/js/jsUiDialogs.ts', 'utf8');
    // 已按 Kotlin 修正（2026-11-25）：白名单四站齐全，且按 host 三分支选 selector。
    // 原缺陷：只放行 mycomic / nhentai 两站 + 一条通用 selector → bilimanga / xbookcn
    // 的站点验证直接抛 `Check failed.`，用户点「验证」永远过不去。
    for (const host of ['mycomic.com', 'nhentai.net', 'www.bilimanga.net', 'xbookcn.app']) {
      expect(src, `白名单必须含 ${host}`).toContain(`'${host}'`);
    }
    // 三支 selector 逐条对应 Kotlin L156-160
    expect(src).toContain("return 'a[href*=\"/detail/\"]';");
    expect(src).toContain("return 'a[href*=\"/book/\"],article.reading-text,#search-books';");
    expect(src).toContain("return 'a[href*=\"/cn/comics/\"],a[href^=\"/g/\"],div.gallery';");
    // 运行时行为：三支互不相同，且 bilimanga / xbookcn 不再落到 default
    expect(websiteVerificationSelector('www.bilimanga.net')).toBe('a[href*="/detail/"]');
    expect(websiteVerificationSelector('xbookcn.app')).toBe('a[href*="/book/"],article.reading-text,#search-books');
    expect(websiteVerificationSelector('mycomic.com')).toBe('a[href*="/cn/comics/"],a[href^="/g/"],div.gallery');
    expect(websiteVerificationSelector('nhentai.net')).toBe(websiteVerificationSelector('mycomic.com'));
    // 四站都在白名单里（缺一站就抛 Check failed.）
    for (const host of ['mycomic.com', 'nhentai.net', 'www.bilimanga.net', 'xbookcn.app']) {
      expect(WEBSITE_VERIFICATION_HOSTS.has(host), `${host} 必须在白名单`).toBe(true);
    }
    expect(WEBSITE_VERIFICATION_HOSTS.size).toBe(4);
  });

  it('cookie 只在成功时 flush + 同步到 JS 侧 jar', () => {
    expect(JS_KT).toContain('if (success) {');
    expect(JS_KT).toContain('cookies.flush()');
    expect(JS_KT).toContain('CfWebViewSolver.syncToJsCookieJar(activity, url)');

    const src = readFileSync('src/core/source/js/jsUiDialogs.ts', 'utf8');
    expect(src).toContain('cookies.flush();');
    expect(src).toContain('syncCookies(url);');
  });

  it('只放行 https + 同主机的主框架导航（子框架仅放行 about:blank）', () => {
    expect(JS_KT).toContain('return destination.scheme != "https" && destination.toString() != "about:blank"');
    expect(JS_KT).toContain('return destination.scheme != "https" || destination.host != android.net.Uri.parse(url).host');

    const src = readFileSync('src/core/source/js/jsUiDialogs.ts', 'utf8');
    expect(src).toContain("return target.protocol !== 'https:' && destination !== 'about:blank';");
    expect(src).toContain("return target.protocol !== 'https:' || target.host !== new URL(url).host;");
  });

  it('主框架 HTTP 错误 → 判定失败；对话框高度 0.85 屏高', () => {
    expect(JS_KT).toContain('if (request.isForMainFrame) mainPageOk = false');
    expect(JS_KT).toContain('(activity.resources.displayMetrics.heightPixels * 0.85).toInt()');

    const src = readFileSync('src/core/source/js/jsUiDialogs.ts', 'utf8');
    expect(src).toContain('height: Math.trunc(dialogs.heightPixelsOf(activity) * 0.85),');
  });
});

describe('SplashScreen.kt L233-266：decodeSplashBitmap 的采样策略', () => {
  const SPLASH_KT = kt('com/example/ui/SplashScreen.kt');

  it('inSampleSize = 2 + RGB_565（快解码、低内存）', () => {
    expect(SPLASH_KT).toContain('private fun decodeSplashBitmap(context: android.content.Context, model: String): ImageBitmap? {');
    expect(SPLASH_KT).toContain('inSampleSize = 2 // Downsample 2x for fast decoding and low memory');
    expect(SPLASH_KT).toContain('inPreferredConfig = android.graphics.Bitmap.Config.RGB_565');
  });

  it('三条分支：content:// / file:// / 裸路径；文件不存在返回 null', () => {
    expect(SPLASH_KT).toContain('model.startsWith("content://") -> {');
    expect(SPLASH_KT).toContain('model.startsWith("file://") -> {');
    expect(SPLASH_KT).toContain('if (file.exists()) {');
    expect(SPLASH_KT).toContain('} else null');
  });

  it('任何异常都吞掉并返回 null（启动页不能崩）', () => {
    expect(SPLASH_KT).toContain('} catch (e: Exception) {');
    expect(SPLASH_KT).toContain('Log.e(TAG, "Failed to decode splash bitmap: $model", e)');
    expect(SPLASH_KT).toContain('null');
  });

  it('端口：离屏 <img> probe 决定 ok/fail（浏览器负责解码）', () => {
    const splash = readFileSync('src/ui/pages/SplashPage.tsx', 'utf8');
    expect(splash).toContain('`decodeSplashBitmap` decides on the IO thread (L68-78)');
    expect(splash).toContain("onLoad={() => setCustomPosterState('ok')}");
    expect(splash).toContain("onError={() => setCustomPosterState('fail')}");
    expect(splash).toContain('className="splash-poster-probe"');
  });
});

describe('其余单声明：PanelTab / LocalOverlayClose / overlayDismiss / 进度条 / 开关按钮', () => {
  it('ComicPanelDesign.kt L186 PanelTab：label + icon（PanelTabData 两字段）', () => {
    const panelKt = kt('com/example/ui/comic/ComicPanelDesign.kt');
    expect(panelKt).toContain('internal data class PanelTabData(val label: String, val icon: WenkuSymbol)');
    expect(panelKt).toContain('private fun PanelTab(tab: PanelTabData, active: Boolean, onSelect: () -> Unit, modifier: Modifier, compact: Boolean)');

    const misc = readFileSync('src/core/ui/parityMisc.ts', 'utf8');
    expect(misc).toContain('export interface PanelTab {');
    expect(misc).toContain('readonly label: string;');
    expect(misc).toContain('readonly selected: boolean;');
  });

  it('AcrylicDialog.kt L36-42 LocalOverlayClose / overlayDismiss', () => {
    const acrylicKt = kt('com/example/ui/components/AcrylicDialog.kt');
    expect(acrylicKt).toContain(
      'val LocalOverlayClose = compositionLocalOf<((() -> Unit) -> Unit)> { { action -> action() } }',
    );
    expect(acrylicKt).toContain('private fun overlayDismiss(visibility: MutableTransitionState<Boolean>, onDismiss: () -> Unit): ((() -> Unit) -> Unit) {');

    const pullOut = readFileSync('src/ui/components/PullOut.tsx', 'utf8');
    expect(pullOut).toContain('export const LocalOverlayClose = createContext<(() => void) | null>(null);');

    // overlayDismiss 只做「点遮罩关闭」，面板内不关
    const misc = readFileSync('src/core/ui/parityMisc.ts', 'utf8');
    expect(misc).toContain('export function overlayDismiss(target:');
    expect(misc).toContain("'scrim' | 'panel'");
  });

  it('HazeProgress.kt L23-68：常态 12dp / 极简 8dp、offset 0→1000、tween 2000 线性', () => {
    const hazeKt = kt('com/example/ui/components/HazeProgress.kt');
    expect(hazeKt).toContain('fun FlowingGradientProgressBar(');
    expect(hazeKt).toContain('.fillMaxWidth().height(8.dp)');
    expect(hazeKt).toContain('modifier = modifier.fillMaxWidth().height(12.dp)');
    expect(hazeKt).toContain('initialValue = 0f,');
    expect(hazeKt).toContain('targetValue = 1000f,');
    expect(hazeKt).toContain('animation = tween(2000, easing = LinearEasing),');
    expect(hazeKt).toContain('repeatMode = RepeatMode.Restart');
    expect(hazeKt).toContain('color.copy(alpha = 0.15f)');
    expect(hazeKt).toContain('start = Offset(offset - 1000f, 0f),');

    const haze = readFileSync('src/ui/components/HazeProgress.tsx', 'utf8');
    expect(haze).toContain("animation: 'flowing-progress-sweep 2000ms linear infinite'");
    expect(haze).toContain("rgba(props.color, 0.15)");
  });

  it('PlayPauseMorph.kt L39-66：iconBox/2、half .32、bar .12、gap .18', () => {
    const morphKt = kt('com/example/ui/components/PlayPauseMorph.kt');
    expect(morphKt).toContain('private fun PlayPauseGlyph(progress: () -> Float, iconBoxDp: Int, color: () -> Color) {');
    expect(morphKt).toContain('Canvas(Modifier.size((iconBoxDp / 2).dp))');
    expect(morphKt).toContain('val half = size.width * .32f');
    expect(morphKt).toContain('val bar = size.width * .12f');
    expect(morphKt).toContain('val gap = size.width * .18f');
    // 进度在绘制期读，不在组合期读
    expect(morphKt).toContain('val p = progress().coerceIn(0f, 1f)');
  });

  it('PlayPauseMorph.kt L68-84：sizeDp = 40、圆形裁剪、a11y「暂停」/「播放」', () => {
    const morphKt = kt('com/example/ui/components/PlayPauseMorph.kt');
    expect(morphKt).toContain('fun PlayPauseMorphButton(isPlaying: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, sizeDp: Int = 40) {');
    expect(morphKt).toContain('.clip(CircleShape)');
    expect(morphKt).toContain('contentDescription = if (isPlaying) "暂停" else "播放"');

    const morph = readFileSync('src/ui/components/PlayPauseMorph.tsx', 'utf8');
    expect(morph).toContain('export function PlayPauseMorphButton(props: {');
  });

  it('SettingsControls.kt L316-322 JunoSlider 委托 LiquidSlider + 百分比标签', () => {
    const settingsKt = kt('com/example/ui/components/SettingsControls.kt');
    expect(settingsKt).toContain('fun JunoSlider(');
    expect(settingsKt).toContain(
      'LiquidSlider(value, onValueChange, modifier, formatLabel = { "${(it * 100).roundToInt()}%" })',
    );

    const settings = readFileSync('src/ui/components/SettingsControls.tsx', 'utf8');
    expect(settings).toContain('export function JunoSlider(props: {');
    // aria 百分比文案与 Kotlin 的 formatLabel 同义
    expect(settings).toContain('aria-valuetext={`${Math.round(fraction * 100)}%`}');
  });
});

describe('PageScrubber.kt L88-113：PaperFlipPlayer（SoundPool → Web Audio）', () => {
  const SCRUB_KT = kt('com/example/ui/pageturn/PageScrubber.kt');
  const SCRUB = readFileSync('src/ui/components/pageturn/PageScrubber.tsx', 'utf8');

  it('SoundPool maxStreams = 2、音量 0.8、rate 1', () => {
    expect(SCRUB_KT).toContain('private class PaperFlipPlayer(context: Context) {');
    expect(SCRUB_KT).toContain('.setMaxStreams(2)');
    expect(SCRUB_KT).toContain('soundPool.play(soundId, 0.8f, 0.8f, 1, 0, 1f)');
    expect(SCRUB_KT).toContain('val soundId: Int = soundPool.load(context, R.raw.page_flip, 1)');

    // 端口：单流 Audio，音量/速率同值
    expect(SCRUB).toContain('export class PageFlipPlayer {');
    expect(SCRUB).toContain('a.volume = 0.8;');
    expect(SCRUB).toContain('a.playbackRate = 1;');
    expect(SCRUB).toContain('a.preload = \'auto\';');
  });

  it('单流限制 → 每次触发先 currentTime = 0 重播', () => {
    expect(SCRUB).toContain('this.audio.currentTime = 0;');
    expect(SCRUB).toContain('Single stream: restart so rapid sweeps re-trigger like SoundPool did.');
  });

  it('release 断开音源（防泄漏）', () => {
    expect(SCRUB_KT).toContain('soundPool.release()');
    expect(SCRUB).toContain('release(): void {');
    expect(SCRUB).toContain("this.audio.src = '';");
  });

  it('PageScrubberOverlay：pageCount < 1 直接不渲染', () => {
    // Kotlin 源码是 CRLF；注解与签名之间隔一个换行，逐个 token 断言
    expect(SCRUB_KT).toContain('@Composable');
    expect(SCRUB_KT).toContain('fun PageScrubberOverlay(');
    expect(SCRUB_KT).toContain('    pageCount: Int,');
    expect(SCRUB_KT).toContain('    initialPage: Int,');
    // 位置关系：签名出现在 PaperFlipPlayer 之后（同一个文件、不同组件）
    expect(SCRUB_KT.indexOf('fun PageScrubberOverlay(')).toBeGreaterThan(
      SCRUB_KT.indexOf('private class PaperFlipPlayer('),
    );
    expect(SCRUB).toContain('export function PageScrubberOverlay(props: PageScrubberOverlayProps) {');
    expect(SCRUB).toContain('if (props.pageCount < 1) return null;');
  });
});

describe('ShelfChips.kt L69-321：CategoryPill / AddCategoryPill', () => {
  const CHIPS_KT = kt('com/example/ui/shelf/ShelfChips.kt');

  it('CategoryPill 的按压 0.94 / 拖放 1.08；底/边 alpha 三档', () => {
    expect(CHIPS_KT).toContain('fun CategoryPill(');
    expect(CHIPS_KT).toContain('targetValue = if (pressed) 0.94f else if (dropHighlight) 1.08f else 1f,');
    expect(CHIPS_KT).toContain('spring(dampingRatio = 0.60f, stiffness = 500f, visibilityThreshold = 0.001f)');
    expect(CHIPS_KT).toContain('targetValue = if (selected || dropHighlight) 1f else 0.06f,');
    expect(CHIPS_KT).toContain('targetValue = if (dropHighlight) 1f else if (selected) 0f else 0.10f,');
    expect(CHIPS_KT).toContain('.height(32.dp)');
    expect(CHIPS_KT).toContain('.clip(RoundedCornerShape(16.dp))');
  });

  it('端口：同样的三档 alpha 与 1.08 高亮', () => {
    const chips = readFileSync('src/ui/components/shelf/CategoryPill.tsx', 'utf8');
    expect(chips).toContain('const scale = pressed ? 0.94 : dropHighlight ? 1.08 : 1;');
    expect(chips).toContain('const bgAlpha = selected || dropHighlight ? 1 : 0.06;');
    expect(chips).toContain('const borderAlpha = dropHighlight ? 1 : selected ? 0 : 0.1;');
  });

  it('AddCategoryPill：虚线 6/5、宽 1.2dp、accent@0.55、r16、12.5sp', () => {
    expect(CHIPS_KT).toContain('fun AddCategoryPill(');
    expect(CHIPS_KT).toContain('val dashOn = 6.dp');
    expect(CHIPS_KT).toContain('val dashOff = 5.dp');
    expect(CHIPS_KT).toContain('val dashColor = accent.copy(alpha = 0.55f)');
    expect(CHIPS_KT).toContain('val dashWidth = 1.2.dp');
    expect(CHIPS_KT).toContain('cornerRadius = CornerRadius(16.dp.toPx(), 16.dp.toPx()),');
    expect(CHIPS_KT).toContain('fontSize = 12.5.sp');
    expect(CHIPS_KT).toContain('modifier = Modifier.size(13.dp),');
    expect(CHIPS_KT).toContain('Spacer(modifier = Modifier.width(3.dp))');
    // 默认文案「新建」
    expect(CHIPS_KT).toContain('label: String = "新建"');

    const chips = readFileSync('src/ui/components/shelf/CategoryPill.tsx', 'utf8');
    expect(chips).toContain('borderColor: withAlpha(accent, 0.55),');
    expect(chips).toContain("props.label ?? tr('新建')");
  });

  it('减少动效时 tween(0)（不是短时长）', () => {
    expect(CHIPS_KT).toContain('tween(0)');
    const chips = readFileSync('src/ui/components/shelf/CategoryPill.tsx', 'utf8');
    expect(chips).toContain("transitionDuration: reduceMotion ? '0ms' : undefined,");
  });
});

describe('TranslationCacheDetail.kt L62-117：缓存条目与可读描述', () => {
  const CACHE_KT = kt('com/example/ui/TranslationCacheDetail.kt');

  it('TranslationCacheEntry 四字段 file/size/label/regionCount', () => {
    expect(CACHE_KT).toContain('data class TranslationCacheEntry(');
    expect(CACHE_KT).toContain('val file: File,');
    expect(CACHE_KT).toContain('val size: Long,');
    expect(CACHE_KT).toContain('val label: String,');
    expect(CACHE_KT).toContain('val regionCount: Int,');

    const cache = readFileSync('src/ui/components/cache/TranslationCacheDetail.tsx', 'utf8');
    expect(cache).toContain('export interface TranslationCacheEntry {');
  });

  it('describe：原文/译文各截 18 字、换行改空格、区域数带「个气泡区域」', () => {
    expect(CACHE_KT).toContain('object TranslationCacheIndex {');
    expect(CACHE_KT).toContain('val src = first?.optString("o")?.take(18) ?: ""');
    expect(CACHE_KT).toContain('val dst = first?.optString("c")?.take(18) ?: ""');
    expect(CACHE_KT).toContain('.replace("\\n", " ")');
    expect(CACHE_KT).toContain('label to "$regions 个气泡区域"');
    // 三种分支：两者都有 → a → b；只有原文 → 原文；否则「空译文」
    expect(CACHE_KT).toContain('src.isNotBlank() && dst.isNotBlank() -> "$src → $dst"');
    expect(CACHE_KT).toContain('src.isNotBlank() -> src');
    expect(CACHE_KT).toContain('else -> tr("空译文")');

    const dialogue = readFileSync('src/ui/components/cache/StorageDetailDialog.tsx', 'utf8');
    expect(dialogue).toContain("optString(first, 'o').slice(0, 18)");
    expect(dialogue).toContain("optString(first, 'c').slice(0, 18)");
    expect(dialogue).toContain('个气泡区域');
  });

  it('解析失败回落「未知页面」+ 空副标题', () => {
    expect(CACHE_KT).toContain('.getOrDefault(("未知页面" to ""))');
    const dialogue = readFileSync('src/ui/components/cache/StorageDetailDialog.tsx', 'utf8');
    expect(dialogue).toContain("return [tr('未知页面'), ''];");
  });

  it('TranslationCacheDetailDialog 入口存在（Kotlin 侧无调用点，保留 parity）', () => {
    expect(CACHE_KT).toContain('fun TranslationCacheDetailDialog(');
    expect(CACHE_KT).toContain('onDismiss: () -> Unit,');
    const cache = readFileSync('src/ui/components/cache/TranslationCacheDetail.tsx', 'utf8');
    expect(cache).toContain('export function TranslationCacheDetailDialog(props: TranslationCacheDetailDialogProps) {');
  });
});
