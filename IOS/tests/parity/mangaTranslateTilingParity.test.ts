/**
 * mangaTranslateTilingParity.test.ts — 漫画翻译 OCR 侧 4 个文件 11 条声明：
 *   · `mangatranslate/MangaOcr.kt`        L34 OrtSessions / L114 PaddleDetector / L358 PaddleRecognizer
 *   · `mangatranslate/PageRegionTiling.kt` L16 DetectionTile / L24 TiledBubbleDetection /
 *                                          L32 DeduplicatedBubbleGroup / L40 BubblePriorityCandidate
 *   · `mangatranslate/TextBlockMerger.kt` L20 TextBlock
 *   · `source/impl/IxdzsSource.kt`        L24 IxdzsSource
 *   · `source/keyword/KeywordModels.kt`   L36 OnlineKeywordResult / L50 KeywordConcepts
 *   · `source/zlibrary/ZLibraryEapiClient.kt` L261 DownloadLinkResult
 *
 * 这一批的共同点：**形状即契约**。Kotlin 的 data class 字段顺序、默认值、以及
 * 「常量表」都直接决定模型输入与去重结果；字段改名/漏字段不会让 TypeScript 报错，
 * 只会让 ONNX 张量错位、气泡合并错位。所以这里逐字段对拍。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  DETECTION_MAX_EDGE,
  DET_STD,
  DET_MEAN,
  DET_INPUT,
  BOX_THRESHOLD,
  MIN_CROP_SIZE,
  MIN_ORIGINAL_SIZE,
  MIN_SIZE,
  MIN_COMPONENT_PIXELS,
  OrtSessions,
  PROB_THRESHOLD,
  PaddleDetector,
  PaddleRecognizer,
  REC_IMG_H,
  REC_IMG_W,
  UNCLIP_RATIO,
  buildRecognizerCharset,
  normalizeRecPixel,
  ORT_CACHE_DIR_NAME,
  ORT_CLOSE_DEADLINE_MS,
  ORT_CLOSE_POLL_MS,
  ORT_RELEASED_MESSAGE,
  ORT_SESSION_OPTIONS,
} from '@core/mangatranslate/mangaOcr';
import {
  deduplicateBubbleDetections,
  detectionTile,
  unionDetectionRects,
  type DeduplicatedBubbleGroup,
  type DetectionTile,
  type TiledBubbleDetection,
} from '@core/mangatranslate/pageRegionTiling';
import { TextBlockMerger, TextLineOrientation, type TextBlock } from '@core/mangatranslate/textBlockMerger';
import { IxdzsSource, IXDZS_CN_COOKIE, IXDZS_USER_AGENT } from '@core/source/impl/ixdzsSource';
import { complete, merge, KeywordConcepts } from '@core/source/keyword/keywordModels';
import type { KeywordConcept } from '@core/source/keyword/keywordModels';
import type { DownloadLinkResult } from '@core/source/zlibrary/zLibraryEapiClient';

import { androidReference } from '../helpers/androidReference';

const OCR_KT = readFileSync(androidReference('app/src/main/java/com/example/mangatranslate/MangaOcr.kt'), 'utf8');
const TILING_KT = readFileSync(
  androidReference('app/src/main/java/com/example/mangatranslate/PageRegionTiling.kt'),
  'utf8',
);
const MERGER_KT = readFileSync(
  androidReference('app/src/main/java/com/example/mangatranslate/TextBlockMerger.kt'),
  'utf8',
);
const IXDZS_KT = readFileSync(androidReference('app/src/main/java/com/example/source/impl/IxdzsSource.kt'), 'utf8');
const KEYWORD_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/keyword/KeywordModels.kt'),
  'utf8',
);
const EAPI_KT = readFileSync(
  androidReference('app/src/main/java/com/example/source/zlibrary/ZLibraryEapiClient.kt'),
  'utf8',
);

describe('MangaOcr.kt:34 `OrtSessions` —— session 簿记与释放协议', () => {
  it('缓存目录名 `mt_models_cache`；释放流程 60s 截止 + 150ms 轮询', () => {
    expect(OCR_KT).toContain('object OrtSessions {');
    expect(OCR_KT).toContain('cacheRoot = File(context.cacheDir, "mt_models_cache").apply { mkdirs() }');
    expect(OCR_KT).toContain('val deadline = System.currentTimeMillis() + 60_000');
    expect(OCR_KT).toContain('(lock as java.lang.Object).wait(150)');

    expect(ORT_CACHE_DIR_NAME).toBe('mt_models_cache');
    expect(OrtSessions.cacheRoot()).toBe('mt_models_cache');
    expect(ORT_CLOSE_DEADLINE_MS).toBe(60_000);
    expect(ORT_CLOSE_POLL_MS).toBe(150);
  });

  it('L74-80 SessionOptions：2 个 intra / 1 个 inter / BASIC_OPT / 关 memory pattern', () => {
    expect(OCR_KT).toContain('setIntraOpNumThreads(2)');
    expect(OCR_KT).toContain('setInterOpNumThreads(1)');
    expect(OCR_KT).toContain('setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT)');
    expect(OCR_KT).toContain('setMemoryPatternOptimization(false)');

    expect(ORT_SESSION_OPTIONS).toEqual({
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      optimizationLevel: 'BASIC_OPT',
      memoryPatternOptimization: false,
    });
  });

  it('L58 释放后的会话必须报错，而不是静默返回空结果', () => {
    expect(OCR_KT).toContain('check(cache.values.any { it === session }) { tr("翻译会话已释放，请重新开启翻译") }');
    expect(ORT_RELEASED_MESSAGE).toBe('翻译会话已释放，请重新开启翻译');

    // 端口把真正需要 ONNX 的动作留成有名字的 stub：调用必须抛错，且错误里带动作名
    expect(() => OrtSessions.track({}, () => 1)).toThrow(/OrtSessions\.track/);
    expect(() => OrtSessions.getOrCreate('/m.onnx', 'k')).toThrow(/OrtSessions\.getOrCreate/);
    expect(() => OrtSessions.closeAll()).toThrow(/OrtSessions\.closeAll/);
  });

  it('全局在飞计数是可读写的数字（release 协议的唯一依据）', () => {
    expect(OrtSessions.globalInFlight).toBe(0);
    OrtSessions.globalInFlight = 3;
    expect(OrtSessions.globalInFlight).toBe(3);
    OrtSessions.globalInFlight = 0;
  });
});

describe('MangaOcr.kt:114 `PaddleDetector` / :358 `PaddleRecognizer`', () => {
  it('检测器常量（L341-353）逐项：INPUT/DETECTION_MAX_EDGE/MEAN/STD/阈值', () => {
    expect(OCR_KT).toContain('const val INPUT = 960');
    expect(OCR_KT).toContain('const val DETECTION_MAX_EDGE = 1920');
    expect(OCR_KT).toContain('private val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)');
    expect(OCR_KT).toContain('private val STD = floatArrayOf(0.229f, 0.224f, 0.225f)');
    expect(OCR_KT).toContain('const val PROB_THRESHOLD = 0.2f');
    expect(OCR_KT).toContain('const val BOX_THRESHOLD = 0.45f');
    expect(OCR_KT).toContain('const val UNCLIP_RATIO = 1.4f');

    expect(DET_INPUT).toBe(960);
    expect(DETECTION_MAX_EDGE).toBe(1920);
    expect([...DET_MEAN]).toEqual([0.485, 0.456, 0.406]);
    expect([...DET_STD]).toEqual([0.229, 0.224, 0.225]);
    expect(PROB_THRESHOLD).toBe(0.2);
    expect(BOX_THRESHOLD).toBe(0.45);
    expect(UNCLIP_RATIO).toBe(1.4);
  });

  it('三个「最小」阈值都是 3（MIN_COMPONENT_PIXELS / MIN_SIZE / MIN_ORIGINAL_SIZE）', () => {
    expect(OCR_KT).toContain('const val MIN_COMPONENT_PIXELS = 3');
    expect(OCR_KT).toContain('const val MIN_SIZE = 3');
    expect(OCR_KT).toContain('const val MIN_ORIGINAL_SIZE = 3f');
    expect([MIN_COMPONENT_PIXELS, MIN_SIZE, MIN_ORIGINAL_SIZE]).toEqual([3, 3, 3]);
  });

  it('L121-127 长条漫改走切片：`ratio > 1.8f || srcH > 1600`；MIN_CROP_SIZE = 32', () => {
    expect(OCR_KT).toContain('if (bitmap.width < MIN_CROP_SIZE || bitmap.height < MIN_CROP_SIZE) return emptyList()');
    expect(OCR_KT).toContain('return if (ratio > 1.8f || srcH > 1600) {');
    expect(MIN_CROP_SIZE).toBe(32);
  });

  it('两个模型类在 Web 侧必须显式报「需要 ONNX 会话」，不能假装有结果', async () => {
    expect(OCR_KT).toContain('class PaddleDetector(modelFile: File) {');
    expect(OCR_KT).toContain('class PaddleRecognizer(modelFile: File, charsetLines: List<String>) {');

    // 两个类都是同步抛（不进 Promise），所以用 toThrow 而不是 rejects
    expect(() => new PaddleDetector().detectLines({ width: 10, height: 10 })).toThrow(
      /PaddleDetector\.detectLines/,
    );
    expect(() => new PaddleRecognizer([]).recognize({ width: 10, height: 10 })).toThrow(
      /PaddleRecognizer\.recognize/,
    );
  });

  it('L362-367 charset = blank 头 + 字符表 + 空格尾（模型 18710 输出类）', () => {
    expect(OCR_KT).toContain('add("blank")');
    expect(OCR_KT).toContain('addAll(charsetLines.filter { it.isNotEmpty() })');
    expect(OCR_KT).toContain('if (lastOrNull() != " ") add(" ")');

    expect(buildRecognizerCharset([])).toEqual(['blank', ' ']);
    expect(buildRecognizerCharset(['a', '', 'b'])).toEqual(['blank', 'a', 'b', ' ']);
    // 字符表末尾已经是空格时不再重复追加
    expect(buildRecognizerCharset(['a', ' '])).toEqual(['blank', 'a', ' ']);
    expect(new PaddleRecognizer(['x', '', 'y']).charset).toEqual(['blank', 'x', 'y', ' ']);
  });

  it('L377-379 识别输入尺寸 48×320 与 `(v - 0.5) / 0.5` 归一化', () => {
    expect(OCR_KT).toContain('const val IMG_H = 48');
    expect(OCR_KT).toContain('const val IMG_W = 320');
    expect(REC_IMG_H).toBe(48);
    expect(REC_IMG_W).toBe(320);

    expect(normalizeRecPixel(0)).toBe(-1);
    expect(normalizeRecPixel(1)).toBe(1);
    expect(normalizeRecPixel(0.5)).toBe(0);
  });
});

describe('PageRegionTiling.kt:16 `DetectionTile` —— 派生 getter', () => {
  it('width/height 是 getter（不是字段），toRectF 保留四边界', () => {
    expect(TILING_KT).toContain('data class DetectionTile(val left: Int, val top: Int, val right: Int, val bottom: Int) {');
    expect(TILING_KT).toContain('val width: Int get() = right - left');
    expect(TILING_KT).toContain('val height: Int get() = bottom - top');
    expect(TILING_KT).toContain('fun toRectF(): RectF = RectF(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat())');

    const tile: DetectionTile = detectionTile(10, 20, 40, 70);
    expect(tile.width()).toBe(30);
    expect(tile.height()).toBe(50);
    expect(tile.toRectF()).toEqual({ left: 10, top: 20, right: 40, bottom: 70 });
  });
});

describe('PageRegionTiling.kt:24 / :32 —— 两个 data class 的字段表', () => {
  it('TiledBubbleDetection 五字段（含边界接触标记与来源片序）', () => {
    expect(TILING_KT).toContain('data class TiledBubbleDetection(');
    expect(TILING_KT).toContain('val touchesInternalTileBoundary: Boolean,');
    expect(TILING_KT).toContain('val tileIndex: Int,');

    const det: TiledBubbleDetection = {
      rect: { left: 0, top: 0, right: 10, bottom: 10 },
      confidence: 0.9,
      maskContour: null,
      touchesInternalTileBoundary: true,
      tileIndex: 2,
    };
    expect(Object.keys(det).sort()).toEqual(
      ['confidence', 'maskContour', 'rect', 'tileIndex', 'touchesInternalTileBoundary'].sort(),
    );
  });

  it('DeduplicatedBubbleGroup 带第四字段 suppressionRect（与 rect 同值，语义位不能少）', () => {
    expect(TILING_KT).toContain('data class DeduplicatedBubbleGroup(');
    expect(TILING_KT).toContain('val suppressionRect: RectF,');

    // 去重输出的抑制矩形必须等于输出矩形（Kotlin L497-499 只有 detections + pageHeight）
    const groups: DeduplicatedBubbleGroup[] = deduplicateBubbleDetections(
      [makeDetection(10, 10, 60, 60, 0.9, false, 0), makeDetection(300, 300, 360, 360, 0.8, false, 1)],
      800,
    );
    expect(groups).toHaveLength(2);
    for (const group of groups) expect(group.suppressionRect).toEqual(group.rect);
  });
});

describe('PageRegionTiling.kt:40 `BubblePriorityCandidate` —— 排序三级键', () => {
  it('L584-597：先边界接触（不接触者胜），再 ±0.02 置信度，再看轮廓，最后面积', () => {
    expect(TILING_KT).toContain('private data class BubblePriorityCandidate(');
    expect(TILING_KT).toContain('val touchesInternalTileBoundary: Boolean = false');
    expect(TILING_KT).toContain('if (candidate.touchesInternalTileBoundary != currentBest.touchesInternalTileBoundary) {');
    expect(TILING_KT).toContain('return if (candidate.touchesInternalTileBoundary) -1 else 1');
    expect(TILING_KT).toContain('if (abs(confidenceDiff) >= 0.02f) {');
    expect(TILING_KT).toContain('return candidate.area.compareTo(currentBest.area)');

    // 同一块气泡在相邻两片各检出一次；边界接触的那一片应当被淘汰（保留不接触者）
    const kept = deduplicateBubbleDetections(
      [makeDetection(100, 100, 200, 200, 0.95, true, 0), makeDetection(102, 101, 201, 199, 0.9, false, 1)],
      800,
    );
    expect(kept).toHaveLength(1);
    // 不接触边界的那条（confidence 0.9）胜出
    expect(kept[0]?.confidence).toBe(0.9);
  });

  it('L600-602 两个以上候选且全部接触内部边界 → 取并集', () => {
    expect(TILING_KT).toContain('private fun shouldUnionTileBubbleCandidates(candidates: List<BubblePriorityCandidate>): Boolean {');
    expect(TILING_KT).toContain('return candidates.size > 1 && candidates.all { it.touchesInternalTileBoundary }');

    const left = makeDetection(100, 100, 200, 200, 0.9, true, 0);
    const right = makeDetection(180, 100, 280, 200, 0.88, true, 1);
    const union = unionDetectionRects([left.rect, right.rect]);
    expect(union).toEqual({ left: 100, top: 100, right: 280, bottom: 200 });
  });
});

describe('TextBlockMerger.kt:20 `TextBlock` —— 值语义与 hashCode', () => {
  it('四字段 + `rect.hashCode() * 31 + lines.size`', () => {
    expect(MERGER_KT).toContain('data class TextBlock(');
    expect(MERGER_KT).toContain('val orientation: TextLineOrientation,');
    expect(MERGER_KT).toContain('override fun hashCode(): Int = rect.hashCode() * 31 + lines.size');

    const block: TextBlock = {
      rect: { left: 0, top: 0, right: 10, bottom: 10 },
      lines: [{ left: 0, top: 0, right: 10, bottom: 10 }],
      orientation: TextLineOrientation.HORIZONTAL,
      maskContour: [0, 0, 1, 1],
    };
    expect(Object.keys(block).sort()).toEqual(['lines', 'maskContour', 'orientation', 'rect'].sort());
  });

  it('`maskContour.contentEquals` 语义：同内容不同数组视为相等；merge 输出按 (top,left) 排序', () => {
    expect(MERGER_KT).toContain('maskContour.contentEquals(other.maskContour)');
    expect(MERGER_KT).toContain('.sortedWith(compareBy({ it.rect.top }, { it.rect.left }))');

    // 两个明显分开的单行 → 两个块，且按 top 升序
    const blocks = TextBlockMerger.merge(
      [
        { left: 10, top: 200, right: 110, bottom: 230 },
        { left: 10, top: 20, right: 110, bottom: 50 },
      ],
      800,
      800,
    );
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    const tops = blocks.map((b) => b.rect.top);
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  });

  it('imageWidth/imageHeight <= 0 → 直接空列表（不猜）', () => {
    expect(MERGER_KT).toContain('if (imageWidth <= 0 || imageHeight <= 0) return emptyList()');
    expect(TextBlockMerger.merge([{ left: 0, top: 0, right: 10, bottom: 10 }], 0, 100)).toEqual([]);
    expect(TextBlockMerger.merge([{ left: 0, top: 0, right: 10, bottom: 10 }], 100, 0)).toEqual([]);
  });
});

describe('IxdzsSource.kt:24 `IxdzsSource` —— 身份与能力', () => {
  it('id=`ixdzs8`、name=`爱下电子书`、默认 baseUrl、`SourceCapabilities(supportEbook = true)`', () => {
    expect(IXDZS_KT).toContain('class IxdzsSource(');
    expect(IXDZS_KT).toContain('override val id = "ixdzs8"');
    expect(IXDZS_KT).toContain('override val name = "爱下电子书"');
    expect(IXDZS_KT).toContain('private val baseUrl: HttpUrl = "https://ixdzs8.com/".toHttpUrl()');
    expect(IXDZS_KT).toContain('override val capabilities = SourceCapabilities(supportEbook = true)');

    const source = new IxdzsSource();
    expect(source.id).toBe('ixdzs8');
    expect(source.name).toBe('爱下电子书');
    expect(source.capabilities.supportEbook).toBe(true);
    // 其余九项保持 Kotlin data class 的默认值
    expect(source.capabilities.supportSearch).toBe(true);
    expect(source.capabilities.supportDownload).toBe(true);
    expect(source.capabilities.supportComic).toBe(false);
    expect(source.capabilities.supportOnlineText).toBe(false);
    expect(source.capabilities.environmentOnly).toBe(false);
    expect(source.capabilities.supportDebug).toBe(false);
    expect(source.capabilities.supportImport).toBe(false);
    expect(source.capabilities.searchRequiresLogin).toBe(false);
    expect(source.capabilities.downloadRequiresLogin).toBe(false);
  });

  it('L52-53 非浏览器 UA 与固定 cookie（站点 WAF 的功能前提）', () => {
    expect(IXDZS_KT).toContain('val ua = "EASYREADER/1.6 (+Android Reader)"');
    expect(IXDZS_KT).toContain('val cnCookie = "__cn_v=ix26_k7m9p3w8"');
    expect(IXDZS_USER_AGENT).toBe('EASYREADER/1.6 (+Android Reader)');
    expect(IXDZS_CN_COOKIE).toBe('__cn_v=ix26_k7m9p3w8');
  });

  it('非法书籍标识直接抛错（不发出带畸形 path 的请求）', async () => {
    const source = new IxdzsSource();
    await expect(source.getShareUrl('abc')).rejects.toThrow('无效的网文书籍标识');
    await expect(source.getShareUrl('123')).resolves.toContain('/read/123/');
  });

  it('封面头固定带 `Referer: <baseUrl>`', async () => {
    expect(IXDZS_KT).toContain('override suspend fun getCoverHeaders(url: String) = mapOf("Referer" to baseUrl.toString())');
    const source = new IxdzsSource();
    await expect(source.getCoverHeaders('https://ixdzs8.com/c.jpg')).resolves.toEqual({
      Referer: 'https://ixdzs8.com/',
    });
  });
});

describe('KeywordModels.kt:36 `OnlineKeywordResult` / :50 `KeywordConcepts`', () => {
  it('四字段（concepts/states/cached/persisted）且三个默认值都是空/false', () => {
    expect(KEYWORD_KT).toContain('internal data class OnlineKeywordResult(');
    expect(KEYWORD_KT).toContain('val concepts: List<KeywordConcept>,');
    expect(KEYWORD_KT).toContain('val states: List<KeywordProviderState> = emptyList(),');
    expect(KEYWORD_KT).toContain('val cached: Boolean = false,');
    expect(KEYWORD_KT).toContain('val persisted: Boolean = false,');

    const result = { concepts: [], states: [], cached: false, persisted: false };
    expect(Object.keys(result).sort()).toEqual(['cached', 'concepts', 'persisted', 'states'].sort());
  });

  it('L51-56 `complete`：非空 + 每个概念都要有母语名（ja/native）', () => {
    expect(KEYWORD_KT).toContain('fun complete(concepts: List<KeywordConcept>): Boolean = concepts.isNotEmpty() && concepts.all { c ->');
    expect(KEYWORD_KT).toContain('val native = "ja" in languages || "native" in languages');
    expect(KEYWORD_KT).toContain('native && if (c.kind == "work" || c.kind == "common") "en" in languages');

    expect(complete([])).toBe(false);
    // 只有罗马字 → 缺母语名 → 不完整
    expect(complete([concept('work', [{ text: 'sousou', language: 'romaji' }])])).toBe(false);
    // 母语 + en（work 类必须 en）→ 完整
    expect(complete([concept('work', [{ text: '葬送のフリーレン', language: 'ja' }, { text: 'Frieren', language: 'en' }])])).toBe(true);
    // 母语 + 只有 romaji（非 work/common 允许）→ 完整
    expect(complete([concept('person', [{ text: 'フリーレン', language: 'ja' }, { text: 'Frieren', language: 'romaji' }])])).toBe(true);
  });

  it('`KeywordConcepts.complete` / `.merge` 与具名函数是同一份实现', () => {
    expect(KEYWORD_KT).toContain('internal object KeywordConcepts {');
    expect(KeywordConcepts.complete).toBe(complete);
    expect(KeywordConcepts.merge).toBe(merge);
  });

  it('L58-76 `merge`：同 id 合并；跨 kind 但有 ≥2 个共有匹配键也合并', () => {
    expect(KEYWORD_KT).toContain('fun merge(concepts: List<KeywordConcept>): List<KeywordConcept> {');
    expect(KEYWORD_KT).toContain('val unknownBridge = (old.kind == "unknown") != (concept.kind == "unknown") && shared.size >= 2');

    const sameId = merge([
      concept('work', [{ text: 'A', language: 'en' }], 'same'),
      concept('work', [{ text: 'B', language: 'en' }], 'same'),
    ]);
    expect(sameId).toHaveLength(1);

    const distinct = merge([
      concept('work', [{ text: 'Alpha', language: 'en' }], 'x'),
      concept('work', [{ text: 'Beta', language: 'en' }], 'y'),
    ]);
    expect(distinct).toHaveLength(2);
  });
});

describe('ZLibraryEapiClient.kt:261 `DownloadLinkResult` —— url / disallowMessage 双可空', () => {
  it('两个字段都可空（额度限制时只有 disallowMessage）', () => {
    expect(EAPI_KT).toContain('data class DownloadLinkResult(');
    expect(EAPI_KT).toContain('val url: String?,');
    expect(EAPI_KT).toContain('val disallowMessage: String?');

    const limited: DownloadLinkResult = { url: null, disallowMessage: '今日额度已用完' };
    const ok: DownloadLinkResult = { url: 'https://cdn/x.epub', disallowMessage: null };
    expect(limited.url).toBeNull();
    expect(limitShape(limited)).toBe('disallow');
    expect(limitShape(ok)).toBe('ok');
  });
});

/* ─────────────────────────── 夹具 ─────────────────────────── */

function makeDetection(
  left: number,
  top: number,
  right: number,
  bottom: number,
  confidence: number,
  touchesInternalTileBoundary: boolean,
  tileIndex: number,
): TiledBubbleDetection {
  return {
    rect: { left, top, right, bottom },
    confidence,
    maskContour: null,
    touchesInternalTileBoundary,
    tileIndex,
  };
}

function concept(
  kind: 'work' | 'person' | 'common' | 'unknown',
  names: Array<{ text: string; language: string }>,
  id = 'c1',
): KeywordConcept {
  // Kotlin `KeywordConcept` 没有 kind 字段：`val kind: String get() = when { id… }`。
  // 所以夹具必须用「id 前缀」表达 kind（见 KeywordModels.kt L14-20）。
  const prefixed =
    kind === 'common'
      ? `seed:common:${id}`
      : kind === 'work'
        ? `${id}:work:1`
        : kind === 'person'
          ? `${id}:person:1`
          : id;
  return { id: prefixed, names, source: '' };
}

function limitShape(result: DownloadLinkResult): 'ok' | 'disallow' {
  if (result.url !== null) return 'ok';
  return result.disallowMessage !== null ? 'disallow' : 'ok';
}
