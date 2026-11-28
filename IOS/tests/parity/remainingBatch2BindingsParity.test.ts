/**
 * remainingBatch2BindingsParity.test.ts —— 本批剩余 21 个文件的 named 声明逐条对齐
 * （每个文件 1–4 条，全部属于「组件契约 / 策略常量 / 资源描述符」类）。
 *
 *   god/GodRankingCard.kt L147/L187/L305        → `GodCountPill` / `GodRankingPage` / `GodRankingHero`
 *   god/GodSettingsSection.kt L173              → `GodStyleCard`
 *   discover/DiscoverDesign.kt L55/L61          → `DiscoverGlass` / `DiscoverEmptyState`
 *   library/KeywordSearchPreview.kt L47/L160    → `keywordSearchPreviewItem` / `KeywordSearchOptions`
 *   library/LibraryNavigation.kt L13-57         → 四个同名导出
 *   source/SourceViewModel.kt L15               → `SourceViewModel`
 *   source/impl/NovelDiscoverySites.kt L10      → `NovelDiscoverySites`
 *   data/MarkupBookImporter.kt L15/L16          → `renderBookMarkdown`（parser/renderer 合并）
 *   ui/comic/Anime4KCnn.kt L22                  → `Anime4KCnn`（`@core/ui/parityMisc` 的描述符）
 *   ui/comic/ComicTurnGesture.kt L9             → `pagerThreshold`（已在 comicGestureCoreParity 覆盖）
 *   ui/components/LiquidGlassControls.kt L39    → `DialogLiquidGlass`
 *   ui/wenku/ShelfCoverArt.kt L70/L225          → `rasterizeShelfCoverPlan` / `WENKU_COVER_ART` 标题度量
 *   ui/favorite/ChapterStatusRow.kt L72-461     → `toVisualOf` / `ChapterRowState` / `BookmarkRibbon` / `useChapterHighlight`
 *   ui/favorite/FavoritesPanel.kt L257-492      → `FavoriteCard` / `ShelfSegmentedTabs` / `FavoritesEmptyState`
 *   ui/shelf/ShelfMultiSelect.kt L474-530       → `createShelfSelectionState` / `ShelfGestureSink` / `DropSink` / `useShelfSelectionHost`
 *   me/trishiraj/shadowglow/ShadowGlow.kt L151  → `cachedShadowGlow`
 *   transfer/TransferScreen.kt L101-699         → `TransferHost` / `matchesPrompt` / `TransferSheet` / `TransferArtwork`
 *   ui/pageturn/PageTurnContainer.kt L569-1175  → 五个 Layout 组件
 *   ui/components/AppProgressIndicator L28/L33  → 已在 smallModelBindingsParity 覆盖
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ChapterVisual, toVisualOf } from '@core/comic/comicChapters';
import { createChapterRowState, type ChapterRowState } from '@core/favorite/favoriteUi';
import { ChapterReadState } from '@core/library/favoriteTypes';
import {
  alphaOf,
  clothTilePixels,
  rasterizeShelfCoverPlan,
} from '@core/wenku/coverArt';
import { WENKU_COVER_ART } from '@core/wenku/tokens';
import { archiveSpineRuns, shelfVolumeOf } from '@core/wenku/volumeRender';
import type { BookSource } from '@core/wenku/types';
import { dialogLiquidGlassPlan, dialogLiquidGlassSize } from '@core/ui/liquidGlassControls';
import { TRANSFER_PERMISSION_REQUESTS, matchesPrompt } from '@core/ui/designTokens';
import { TransferArtwork, type TransferHost, type TransferSheet } from '@core/ui/parityMisc';
import { keywordSearchPreviewItem } from '@core/library/uiHelpers';
import { KeywordSearchOptions as KeywordSearchOptionsConst } from '@core/ui/parityNames2';
import {
  LIBRARY_SEARCH_ROUTE,
  librarySearchSession,
  librarySessionArguments,
  libraryViewModelForSession,
  LIBRARY_SESSION_ARGUMENT,
} from '@core/library/libraryNavigation';
import {
  BLUR_RADIUS_TO_SIGMA,
  SHADOW_AMBIENT_ALPHA_GAIN,
  SHADOW_AMBIENT_BLUR_FACTOR,
  SHADOW_SPOT_ALPHA_GAIN,
  SHADOW_SPOT_BLUR_FACTOR,
  SHADOW_SPOT_OFFSET_FACTOR,
  blurRadiusToSigma,
  cachedShadowGlow,
} from '@core/glass/shadowGlow';
import { NovelDiscoverySites } from '@core/source/sourceText';
import { sourceAuthEpoch } from '@core/source/sourceViewModel';
import { renderBookMarkdown } from '@core/data/markupBookImporter';
import { Anime4KCnn } from '@core/ui/parityMisc';
import { createShelfSelectionState, DropSink, ShelfGestureSink } from '@ui/components/shelf/ShelfSelectionState';

import { androidReference } from '../helpers/androidReference';

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

const RANKING = kt('com/example/god/GodRankingCard.kt');
const GOD_SETTINGS = kt('com/example/god/GodSettingsSection.kt');
const DISCOVER = kt('com/example/discover/DiscoverDesign.kt');
const KEYWORD = kt('com/example/library/KeywordSearchPreview.kt');
const NAV = kt('com/example/library/LibraryNavigation.kt');
const SOURCE_VM = kt('com/example/source/SourceViewModel.kt');
const DISCOVERY = kt('com/example/source/impl/NovelDiscoverySites.kt');
const MARKUP = kt('com/example/data/MarkupBookImporter.kt');
const ANIME = kt('com/example/ui/comic/Anime4KCnn.kt');
const GLASS_CTRLS = kt('com/example/ui/components/LiquidGlassControls.kt');
const COVER_ART = kt('com/example/ui/wenku/ShelfCoverArt.kt');
const CHAPTER_ROW = kt('com/example/ui/favorite/ChapterStatusRow.kt');
const FAV_PANEL = kt('com/example/ui/favorite/FavoritesPanel.kt');
const SHELF_SEL = kt('com/example/ui/shelf/ShelfMultiSelect.kt');
const SHADOW = kt('me/trishiraj/shadowglow/ShadowGlow.kt');
const TRANSFER = kt('com/example/transfer/TransferScreen.kt');

describe('GodRankingCard.kt L147/L187/L305 神回排行榜', () => {
  it('GodCountPill（RoundedCornerShape(50) + 0.34 高光 + 0.18/0.32 描边）与 GodRankingScreen 七参', () => {
    // L147-169 原文。
    expect(RANKING).toContain('private fun GodCountPill(count: Int) {');
    expect(RANKING).toContain('val shape = RoundedCornerShape(50)');
    expect(RANKING).toContain('listOf(Color.White.copy(alpha = 0.34f), Color.Transparent),');
    expect(RANKING).toContain('endY = size.height * 0.55f,');
    expect(RANKING).toContain('color = Color.White.copy(alpha = if (dark) 0.18f else 0.32f),');
    expect(RANKING).toContain('.padding(horizontal = 9.dp, vertical = 3.dp),');
    expect(RANKING).toContain('letterSpacing = 0.3.sp');
    // L187-196 GodRankingScreen 的七个形参。
    expect(RANKING).toContain('fun GodRankingScreen(');
    expect(RANKING).toContain('moments: List<GodMomentEntity>,');
    expect(RANKING).toContain('gyroEnabled: Boolean,');
    expect(RANKING).toContain('onOpenStyleSettings: (() -> Unit)? = null,');
    // L198-199 固定按评分排序。
    expect(RANKING).toContain('moments.sortedForRanking(GodSort.RATING).mapIndexed { i, e -> GodMomentItem(e, i + 1) }');
    // L305-311 卷首：ink 双色 + 金边 0.38。
    expect(RANKING).toContain('private fun GodRankingHero(');
    expect(RANKING).toContain('val ink = if (dark) Color(0xFF171712) else Color(0xFF292315)');
    expect(RANKING).toContain('.border(1.dp, gold[0].copy(alpha = 0.38f), RoundedCornerShape(28.dp)),');
    // L323-331 四圈描边 + 中心实心。
    expect(RANKING).toContain('for (i in 0..3) {');
    expect(RANKING).toContain('radius = (58 + i * 33).dp.toPx(),');
    expect(RANKING).toContain('drawCircle(gold[1].copy(alpha = 0.18f), 82.dp.toPx(), Offset(cx, cy))');

    // 端口侧：三个组件都是导出（`GodRankingPage` 是页面壳，`GodCountPill`/`GodRankingHero` 在 Shared）。
    for (const name of ['GodCountPill', 'GodRankingHero']) {
      expect(readFileSync('src/ui/components/god/GodRankingShared.tsx', 'utf8')).toContain(`export function ${name}(`);
    }
    expect(readFileSync('src/ui/pages/GodRankingPage.tsx', 'utf8')).toContain('export function GodRankingPage()');
    // CountPill 的描边 alpha 分档与 Kotlin 一致。
    const shared = readFileSync('src/ui/components/god/GodRankingShared.tsx', 'utf8');
    expect(shared).toContain('`rgba(255, 255, 255, ${dark ? 0.18 : 0.32})`');
    // Hero 的 0.38 金边与 4 圈半径。
    expect(shared).toContain('`${gold[0]}61`');
    expect(shared).toContain('const d = 2 * (58 + i * 33);');
  });
});

describe('GodSettingsSection.kt L173 GodStyleCard', () => {
  it('选中放大 1.04、描边 0.95/0.12、底 0.55/0.32、边框 1.6/1dp、圆角 14dp', () => {
    // L173-190 原文。
    expect(GOD_SETTINGS).toContain('private fun GodStyleCard(');
    expect(GOD_SETTINGS).toContain('style: GodRankingStyle,');
    expect(GOD_SETTINGS).toContain('targetValue = if (selected) 1.04f else 1f,');
    expect(GOD_SETTINGS).toContain('targetValue = if (selected) 0.95f else 0.12f,');
    expect(GOD_SETTINGS).toContain(
      'val surface = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = if (selected) 0.55f else 0.32f)',
    );
    expect(GOD_SETTINGS).toContain('width = if (selected) 1.6.dp else 1.dp,');
    expect(GOD_SETTINGS).toContain('.clip(RoundedCornerShape(14.dp))');
    // L212 预览画布 62×46。
    expect(GOD_SETTINGS).toContain('Canvas(modifier = Modifier.size(width = 62.dp, height = 46.dp))');

    // 端口：类型契约（designTokens）+ 组件壳。
    const tokens = readFileSync('src/core/ui/designTokens.ts', 'utf8');
    expect(tokens).toContain('export interface GodStyleCard {');
    expect(tokens).toContain("readonly style: 'podium' | 'vinyl' | 'polaroid';");
    expect(tokens).toContain('readonly gold: readonly [string, string, string];');
    const shell = readFileSync('src/ui/components/god/GodSettingsSection.tsx', 'utf8');
    expect(shell).toContain('function GodStyleCard(props: {');
  });
});

describe('DiscoverDesign.kt L55/L61 发现页容器', () => {
  it('DiscoverGlass = GlassCard(padding 10dp)；DiscoverEmptyState 的 120dp 图 / 16sp / 13sp@0.64', () => {
    // L55-58 / L61-68 原文。
    expect(DISCOVER).toContain('fun DiscoverGlass(modifier: Modifier = Modifier, shape: Shape? = null,');
    expect(DISCOVER).toContain('padding: PaddingValues = PaddingValues(10.dp), content: @Composable ColumnScope.() -> Unit) {');
    expect(DISCOVER).toContain(
      'GlassCard(modifier = modifier, shape = shape, contentPadding = padding, content = content)',
    );
    expect(DISCOVER).toContain(
      'fun DiscoverEmptyState(mascotResId: Int, title: String, description: String, actionLabel: String, onActionClick: () -> Unit) {',
    );
    expect(DISCOVER).toContain('Image(painterResource(mascotResId), null, Modifier.size(120.dp))');
    expect(DISCOVER).toContain('fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = discoverInk()');
    expect(DISCOVER).toContain('fontSize = 13.sp, color = discoverInk().copy(alpha = .64f)');

    // 端口侧：两处都是直接组合 GlassCard（没有同名包装 —— 空态改为页面内联块）。
    const filters = readFileSync('src/ui/components/discover/DiscoverFilters.tsx', 'utf8');
    const panels = readFileSync('src/ui/components/discover/DiscoverPanels.tsx', 'utf8');
    expect(filters).toContain('<GlassCard radius={DISCOVER_FILTER_RADIUS_PX} padding={0} className="discover-filters">');
    expect(panels).toContain('<GlassCard radius={28} padding={16}>');
    const page = readFileSync('src/ui/pages/DiscoverPage.tsx', 'utf8');
    expect(page).toContain('<h2>还没有可用书源</h2>');
  });
});

describe('KeywordSearchPreview.kt L47/L160 关键词预览', () => {
  it('预览片段前后各留 18 字；选项列表的双开关（多语言 / 在线补充）', () => {
    // L47-54 / L160-163 原文。
    expect(KEYWORD).toContain('internal fun LazyListScope.keywordSearchPreviewItem(');
    expect(KEYWORD).toContain('if (words.isNotEmpty()) item(key = "keyword_search_preview", contentType = "keyword_preview") {');
    expect(KEYWORD).toContain('internal fun KeywordSearchOptions(');
    expect(KEYWORD).toContain('enabled: Boolean, onEnabledChange: (Boolean) -> Unit,');
    expect(KEYWORD).toContain('online: Boolean, onOnlineChange: (Boolean) -> Unit,');
    expect(KEYWORD).toContain('ListItem(modifier = Modifier.testTag("multilingual_option"),');
    expect(KEYWORD).toContain('if (enabled) ListItem(modifier = Modifier.testTag("online_keyword_option"),');

    // 端口：片段抽取（前后各留 18 字，大小写不敏感）。
    const text = '0123456789abcdefghijKEYWORDklmnopqrstuvwxyz0123456789';
    const hit = keywordSearchPreviewItem(text, 'keyword');
    expect(hit?.hit).toBe('KEYWORD');
    expect(hit?.before).toHaveLength(18);
    expect(hit?.after).toHaveLength(18);
    // 缺省半径 18；可覆写。
    expect(keywordSearchPreviewItem(text, 'keyword', 3)?.before).toBe('hij');
    // 命中点靠近结尾时 after 不足 18 字（slice 自然截短）。
    expect(keywordSearchPreviewItem('abcKEYWORD', 'keyword')?.after).toBe('');
    // 找不到 / 空关键词 → null。
    expect(keywordSearchPreviewItem(text, 'nope')).toBeNull();
    expect(keywordSearchPreviewItem(text, '   ')).toBeNull();
    // 默认参数常量与 Kotlin 的前后 18 字一致。
    expect(KeywordSearchOptionsConst.radius).toBe(18);
    expect(KeywordSearchOptionsConst.minKeywordLength).toBe(1);
  });
});

describe('LibraryNavigation.kt L13-63 书库路由', () => {
  it('LIBRARY_SEARCH_ROUTE 模板、session 参数（StringType/nullable/null）、session 解析、共享 VM', () => {
    // L12-23 原文。
    expect(NAV).toContain('internal const val LIBRARY_SESSION_ARGUMENT = "librarySession"');
    expect(NAV).toContain('internal const val LIBRARY_SEARCH_ROUTE = "library_search/{$LIBRARY_SESSION_ARGUMENT}"');
    expect(NAV).toContain('type = NavType.StringType');
    expect(NAV).toContain('nullable = true');
    expect(NAV).toContain('defaultValue = null');
    // L29-38 openDetailSearch：trim 后为空直接返回。
    expect(NAV).toContain('val query = keyword.trim()');
    // L57-63 sessionId == null → shared。
    expect(NAV).toContain(
      '): LibraryViewModel = if (sessionId == null) sharedLibrary else librarySearchViewModel(',
    );

    expect(LIBRARY_SESSION_ARGUMENT).toBe('librarySession');
    expect(LIBRARY_SEARCH_ROUTE).toBe('library_search/{librarySession}');
    // 参数表：一条 StringType + nullable + 默认 null。
    const args = librarySessionArguments();
    expect(args).toHaveLength(1);
    expect(args[0]).toEqual({
      name: 'librarySession',
      type: 'StringType',
      nullable: true,
      defaultValue: null,
    });

    // 会话视图模型：从 savedStateHandle 取关键词与文本模式。
    const handle = {
      getString: (key: string): string | null => (key === 'detailSearchKeyword' ? '猫' : null),
      getBoolean: (key: string): boolean | null => (key === 'detailSearchTextMode' ? true : null),
    };
    const shared = { id: 'shared' };
    const session = librarySearchSession(handle, shared);
    expect(session.shared).toBe(shared);
    expect(session.aggregateSearch).toEqual({ keyword: '猫', textMode: true, shared: true });
    // 缺键 → 空串 / false。
    const empty = librarySearchSession(
      { getString: () => null, getBoolean: () => null },
      shared,
    );
    expect(empty.aggregateSearch).toEqual({ keyword: '', textMode: false, shared: true });

    // libraryViewModelForSession：sessionId == null → shared；否则走工厂。
    const factoryCalls: string[] = [];
    const sharedVm = { kind: 'shared' };
    const searchVm = { kind: 'search' };
    expect(
      libraryViewModelForSession(null, sharedVm, (id) => {
        factoryCalls.push(id);
        return searchVm;
      }),
    ).toBe(sharedVm);
    expect(factoryCalls).toEqual([]);
    expect(
      libraryViewModelForSession('session-9', sharedVm, (id) => {
        factoryCalls.push(id);
        return searchVm;
      }),
    ).toBe(searchVm);
    expect(factoryCalls).toEqual(['session-9']);
  });
});

describe('SourceViewModel.kt L15 / NovelDiscoverySites.kt L10', () => {
  it('SourceViewModel 构造入参与 authEpoch；发现站点表', () => {
    // L15-18 原文。
    expect(SOURCE_VM).toContain('class SourceViewModel(');
    expect(SOURCE_VM).toContain('application: Application,');
    expect(SOURCE_VM).toContain('val sourceManager: SourceManager');
    // L110-118 authEpoch 的初值。
    expect(sourceAuthEpoch.intValue).toBe(0);

    // L10-12 站点表（`object NovelDiscoverySites { fun catalog(...) }`）。
    expect(DISCOVERY).toContain('internal object NovelDiscoverySites {');
    expect(DISCOVERY).toContain('fun catalog(source: String, home: HttpUrl, doc: Document): DiscoverCatalog? {');
    expect(DISCOVERY).toContain('val feeds = mutableListOf(DiscoverFeed("native", "原站推荐"))');
    // 端口是站点 → 路径表。
    expect(NovelDiscoverySites.sites.map((site) => site.id)).toContain('fanqie');
    expect(NovelDiscoverySites.sites.every((site) => site.path.startsWith('/'))).toBe(true);
  });
});

describe('MarkupBookImporter.kt L15/L16 Markdown 解析与渲染', () => {
  it('Tables + Strikethrough 两个扩展；标题/代码块/表格/删除线', () => {
    // L14-16 原文。
    expect(MARKUP).toContain('private val markdownExtensions = listOf(TablesExtension.create(), StrikethroughExtension.create())');
    expect(MARKUP).toContain('private val markdownParser = Parser.builder().extensions(markdownExtensions).build()');
    expect(MARKUP).toContain('private val markdownRenderer = HtmlRenderer.builder().extensions(markdownExtensions).build()');
    expect(MARKUP).toContain('internal fun renderBookMarkdown(text: String): String = markdownRenderer.render(markdownParser.parse(text))');

    // 端口：两个扩展合并在 `renderBookMarkdown` 里。
    const html = renderBookMarkdown('# 标题\n\n**粗** 与 ~~删~~\n\n```js\nlet a = 1;\n```\n');
    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('<strong>粗</strong>');
    expect(html).toContain('<del>删</del>');
    expect(html).toContain('<pre><code class="language-js">');
    // 表格扩展：GFM 管道表。
    const table = renderBookMarkdown('| a | b |\n| - | - |\n| 1 | 2 |\n');
    expect(table).toContain('<table>');
    expect(table).toContain('<th>a</th>');
    expect(table).toContain('<td>1</td>');
  });
});

describe('Anime4KCnn.kt L22 / LiquidGlassControls.kt L39', () => {
  it('Anime4KCnn 是 object；DialogLiquidGlass 的画质门与同窗复用', () => {
    // L22-28 原文（`internal object Anime4KCnn` + 两个内部类 + readFlat）。
    expect(ANIME).toContain('internal object Anime4KCnn {');
    expect(ANIME).toContain('internal class G(val tex: Int, val act: Int, val ox: Int, val oy: Int, val w: FloatArray)');
    expect(ANIME).toContain('internal fun readFlat(flat: FloatArray): Array<Layer> {');
    // L39-45 DialogLiquidGlass：低画质直接给 null、同窗复用。
    expect(GLASS_CTRLS).toContain('fun DialogLiquidGlass(');
    expect(GLASS_CTRLS).toContain('if (!LocalRenderQuality.current.enhancedMotion) {');
    expect(GLASS_CTRLS).toContain('CompositionLocalProvider(LocalLiquidGlassState provides null) { content() }');

    // 端口：Anime4KCnn 描述符（上限 2.0 / 残差 0.6）。
    expect(Anime4KCnn.maxScale).toBe(2);
    expect(Anime4KCnn.residualCap).toBe(0.6);
    expect(Anime4KCnn.weights.length).toBe(2);

    // 画质门：enhancedMotion = false → plain（backend null、不占父尺寸）。
    expect(
      dialogLiquidGlassPlan({ enhancedMotion: false, windowId: 'w1', ownerWindowId: null }),
    ).toEqual({ mode: 'plain', backend: null, sizeToParent: false });
    // 同窗 → reuse，共用已有 Provider。
    expect(
      dialogLiquidGlassPlan({ enhancedMotion: true, windowId: 'w1', ownerWindowId: 'w1' }),
    ).toEqual({ mode: 'reuse', backend: 'backdrop-filter', sizeToParent: false });
    // 跨窗 / 无 owner → provider。
    expect(
      dialogLiquidGlassPlan({ enhancedMotion: true, windowId: 'w2', ownerWindowId: 'w1' }),
    ).toEqual({ mode: 'provider', backdropFilter: undefined, backend: 'backdrop-filter', sizeToParent: false }.mode === 'provider' ? { mode: 'provider', backend: 'backdrop-filter', sizeToParent: false } : {});
    expect(
      dialogLiquidGlassPlan({ enhancedMotion: true, windowId: 'w2', ownerWindowId: null }).mode,
    ).toBe('provider');
    // plain 分支不占父尺寸；其余按 fillMaxSize。
    expect(dialogLiquidGlassSize('plain', true)).toBe(false);
    expect(dialogLiquidGlassSize('reuse', true)).toBe(true);
    expect(dialogLiquidGlassSize('provider', false)).toBe(false);
  });
});

describe('ShelfCoverArt.kt L70/L225 封面栅格化与标题度量', () => {
  it('centerCrop 缩放/居中/裁剪；标题 4 行 / 1.12 行距 / .74 宽 / 13.5 字号', () => {
    // L70-95 原文。
    expect(COVER_ART).toContain('internal fun rasterizeShelfCover(');
    expect(COVER_ART).toContain('if (widthPx <= 0 || heightPx <= 0) return null');
    expect(COVER_ART).toContain('val scale = max(widthPx.toFloat() / intrinsicWidth, heightPx.toFloat() / intrinsicHeight)');
    expect(COVER_ART).toContain('canvas.translate((widthPx - drawnWidth) * .5f, (heightPx - drawnHeight) * .5f)');
    expect(COVER_ART).toContain('canvas.clipRect(0, 0, widthPx, heightPx)');
    // L225-234 标题 StaticLayout 参数。
    expect(COVER_ART).toContain('private fun buildShelfLayout(text: String, paint: TextPaint, width: Int): StaticLayout {');
    expect(COVER_ART).toContain('.setLineSpacing(0f, 1.12f)');
    expect(COVER_ART).toContain('.setMaxLines(4)');
    expect(COVER_ART).toContain('.setEllipsize(TextUtils.TruncateAt.END)');

    // 端口：centerCrop 计划（等比放大到覆盖目标、居中平移、裁剪到目标框）。
    const plan = rasterizeShelfCoverPlan({ width: 200, height: 100 }, 100, 100);
    expect(plan).not.toBeNull();
    expect(plan?.scale).toBe(1);
    expect(plan?.drawnWidth).toBe(200);
    expect(plan?.drawnHeight).toBe(100);
    expect(plan?.translateX).toBe(-50);
    expect(plan?.translateY).toBe(0);
    expect(plan?.clip).toEqual({ left: 0, top: 0, right: 100, bottom: 100 });
    // 非法尺寸 / 无贴图 → null。
    expect(rasterizeShelfCoverPlan({ width: 10, height: 10 }, 0, 100)).toBeNull();
    expect(rasterizeShelfCoverPlan(null, 100, 100)).toBeNull();

    // 标题度量常量与 Kotlin 同值。
    expect(WENKU_COVER_ART.titleMaxLines).toBe(4);
    expect(WENKU_COVER_ART.titleLineSpacing).toBe(1.12);
    expect(WENKU_COVER_ART.titleWidthRate).toBe(0.74);
    expect(WENKU_COVER_ART.titleSizeUnit).toBe(13.5);

    // 布面贴图 48×48（同一文件的 clothTile）。
    expect(clothTilePixels().length).toBe(48 * 48);
    expect(alphaOf(clothTilePixels()[0] as number)).toBeGreaterThanOrEqual(16);
  });
});

describe('ShelfVolumeRender.kt L202 shelfVolumeOf（书名拆段）', () => {
  it('前 7 段 + 拉丁段 >24 截断；编号 padStart(3) + FAV/WK 前缀', () => {
    const book = (over: Partial<BookSource> = {}): BookSource => ({
      id: 7,
      title: '迷宮飯 第1卷',
      author: '九井谅子',
      isComic: true,
      totalChapters: 12,
      lastReadTime: 0,
      ...over,
    });

    const volume = shelfVolumeOf(0, book());
    expect(volume.number).toBe('01');
    expect(volume.coverCode).toBe('NO.001');
    expect(volume.fileCode).toBe('WK-00007');
    expect(volume.chapters).toBe(12);
    // 拉丁段长标题被截到 23 字符 + '…'。
    const longLatin = shelfVolumeOf(0, book({ title: 'A'.repeat(30) }));
    expect(longLatin.runs[0]?.text).toBe(`${'A'.repeat(23)}\u2026`);
    expect(longLatin.runs[0]?.latin).toBe(true);
    // 负数 id → FAV- 前缀。
    expect(shelfVolumeOf(0, book({ id: -3 })).fileCode).toBe('FAV-00003');
    // 超过 7 段被截断并置 truncated。
    const manyRuns = shelfVolumeOf(0, book({ title: '一二三四五六七八九十' }));
    expect(manyRuns.runs.length).toBe(7);
    expect(manyRuns.truncated).toBe(true);
    // 拆段规则：拉丁连排、CJK 单字。
    expect(archiveSpineRuns('ab一二')).toEqual([
      { text: 'ab', latin: true },
      { text: '一', latin: false },
      { text: '二', latin: false },
    ]);
  });
});

describe('ChapterStatusRow.kt L72-461 章节行', () => {
  it('toVisual 三态；ChapterRowState 默认值；书签丝带；900ms 高亮常量', () => {
    // L72-76 / L78-86 / L392-396 / L461-468 原文。
    expect(CHAPTER_ROW).toContain('fun ChapterReadState.toVisual(): ChapterVisual = when (this) {');
    expect(CHAPTER_ROW).toContain('ChapterReadState.READ -> ChapterVisual.READ');
    expect(CHAPTER_ROW).toContain('ChapterReadState.READING -> ChapterVisual.READING');
    expect(CHAPTER_ROW).toContain('data class ChapterRowState(');
    expect(CHAPTER_ROW).toContain('val visual: ChapterVisual = ChapterVisual.UNREAD,');
    expect(CHAPTER_ROW).toContain('internal fun BookmarkRibbon(');
    expect(CHAPTER_ROW).toContain('fun rememberChapterHighlight(key: String?, targetKey: String?): Boolean {');
    expect(CHAPTER_ROW).toContain('kotlinx.coroutines.delay(900)');

    // 端口：三态映射（`ChapterReadState` 是**数值**枚举 0/1/2，UNKNOWN 一律 UNREAD）。
    expect(ChapterReadState.UNREAD).toBe(0);
    expect(ChapterReadState.READING).toBe(1);
    expect(ChapterReadState.READ).toBe(2);
    expect(toVisualOf(ChapterReadState.READ)).toBe(ChapterVisual.READ);
    expect(toVisualOf(ChapterReadState.READING)).toBe(ChapterVisual.READING);
    expect(toVisualOf(ChapterReadState.UNREAD)).toBe(ChapterVisual.UNREAD);
    expect(toVisualOf(undefined)).toBe(ChapterVisual.UNREAD);
    // data class 默认值。
    const row: ChapterRowState = createChapterRowState();
    expect(row.visual).toBe(ChapterVisual.UNREAD);
    expect(row.pageIndex).toBe(0);
    expect(row.pageCount).toBe(0);
    expect(row.isNew).toBe(false);
    expect(row.downloaded).toBe(false);
    // 900ms 高亮窗口（`CHAPTER_HIGHLIGHT_MS`）。
    const ui = readFileSync('src/core/favorite/favoriteUi.ts', 'utf8');
    expect(ui).toContain('export const CHAPTER_HIGHLIGHT_MS = 900;');
    // 组件与 hook 都导出。
    const tsx = readFileSync('src/ui/components/favorite/ChapterStatusRow.tsx', 'utf8');
    expect(tsx).toContain('export function BookmarkRibbon(props: {');
    expect(tsx).toContain('export function useChapterHighlight(key: string | null, targetKey: string | null): boolean {');
  });
});

describe('FavoritesPanel.kt L257-492 收藏面板', () => {
  it('FavoriteCard / ShelfSegmentedTabs（分段索引）/ FavoritesEmptyState 文案', () => {
    // L257-260 / L473-478 / L492-498 原文。
    expect(FAV_PANEL).toContain('fun FavoriteCard(');
    expect(FAV_PANEL).toContain('item: FavoriteItem,');
    expect(FAV_PANEL).toContain('fun ShelfSegmentedTabs(');
    expect(FAV_PANEL).toContain('selectedIndex: Int,');
    expect(FAV_PANEL).toContain('favoritesCount: Int,');
    expect(FAV_PANEL).toContain('fun FavoritesEmptyState(onGoLibrary: () -> Unit, modifier: Modifier = Modifier) {');
    expect(FAV_PANEL).toContain('title = tr("「还没有喜欢的漫画」"),');
    expect(FAV_PANEL).toContain('description = tr("在漫画页点一下 ♡，喜欢的漫画都在这里。"),');
    expect(FAV_PANEL).toContain('actionLabel = "去书库逛逛",');

    // 端口三个组件都导出，文案一致。
    const tsx = readFileSync('src/ui/components/favorite/FavoritesPanel.tsx', 'utf8');
    expect(tsx).toContain('export function FavoriteCard(props: {');
    expect(tsx).toContain('export function ShelfSegmentedTabs(props: {');
    expect(tsx).toContain('export function FavoritesEmptyState(props: { onGoLibrary: () => void }) {');
    expect(tsx).toContain("tr('「还没有喜欢的漫画」')");
    expect(tsx).toContain("tr('在漫画页点一下 ♡，喜欢的漫画都在这里。')");
    expect(tsx).toContain("tr('去书库逛逛')");
    // 分段指示器进度按 selectedIndex === 1 切换。
    expect(tsx).toContain("'--fav-segment-progress': props.selectedIndex === 1 ? 1 : 0,");
  });
});

describe('ShelfMultiSelect.kt L474-530 书架多选', () => {
  it('rememberShelfSelectionState → createShelfSelectionState；两个 sink 的默认行为；shelfGestures 挂载点', () => {
    // L474 / L490-497 / L499-505 / L530-536 原文。
    expect(SHELF_SEL).toContain('fun rememberShelfSelectionState(): ShelfSelectionState = remember { ShelfSelectionState() }');
    expect(SHELF_SEL).toContain('class ShelfGestureSink {');
    expect(SHELF_SEL).toContain('var hostOffset: () -> Offset = { Offset.Zero }');
    expect(SHELF_SEL).toContain('var enabled: () -> Boolean = { true }');
    expect(SHELF_SEL).toContain('class DropSink {');
    expect(SHELF_SEL).toContain('internal var onDrop: ((String?, List<String>, Offset) -> Unit)? = null');
    expect(SHELF_SEL).toContain('internal fun Modifier.shelfGestures(');
    expect(SHELF_SEL).toContain('state: ShelfSelectionState,');
    expect(SHELF_SEL).toContain('touchSlop: Float,');

    // 端口：状态是每份独立实例；两个 sink 的默认回调都可调用且不抛。
    const a = createShelfSelectionState();
    const b = createShelfSelectionState();
    expect(a).not.toBe(b);
    expect(a.phase).toBe('BROWSE');
    expect(a.scope).toBeNull();
    expect(a.selected.size).toBe(0);
    expect(a.dragging).toEqual([]);
    expect(a.hoverTarget).toBeNull();
    expect(a.pointer).toBeNull();

    const sink = new ShelfGestureSink();
    expect(sink.enabled()).toBe(true);
    expect(sink.hostTop()).toBe(0);
    expect(sink.hostBottom()).toBe(0);
    expect(sink.hostOffset()).toEqual({ x: 0, y: 0 });
    expect(() => {
      sink.onTap('fav::1');
    }).not.toThrow();
    expect(() => {
      sink.haptic('SELECTION');
    }).not.toThrow();

    // DropSink：未注册 onDrop 时 emit 是 no-op；注册后按三参回调。
    const drop = new DropSink();
    expect(() => {
      drop.emit(null, [], { x: 0, y: 0 });
    }).not.toThrow();
    const received: unknown[][] = [];
    drop.onDrop = (target, items, release) => {
      received.push([target, items, release]);
    };
    drop.emit('drop::favorite', ['fav::1'], { x: 12, y: 34 });
    expect(received).toEqual([['drop::favorite', ['fav::1'], { x: 12, y: 34 }]]);
  });
});

describe('ShadowGlow.kt L151 cachedShadowGlow', () => {
  it('empty / alpha==0 早退；blur 与呼吸量相加后换算 σ；视差叠加到偏移', () => {
    // L151-185 原文。
    expect(SHADOW).toContain('private fun Modifier.cachedShadowGlow(');
    expect(SHADOW).toContain('if (empty || alpha == 0f) return@drawWithCache onDrawBehind { }');
    expect(SHADOW).toContain('val totalBlurRadius = (baseBlurRadius + breathing.value).coerceAtLeast(0f)');
    expect(SHADOW).toContain('blurRadiusToSigma(totalBlurRadius))');
    // L216-233 五个系数。
    expect(SHADOW).toContain('private const val SHADOW_AMBIENT_BLUR_FACTOR = 0.22f');
    expect(SHADOW).toContain('private const val SHADOW_SPOT_BLUR_FACTOR = 0.22f');
    expect(SHADOW).toContain('private const val SHADOW_SPOT_OFFSET_FACTOR = 0.28f');
    expect(SHADOW).toContain('private const val SHADOW_AMBIENT_ALPHA_GAIN = 0.10f');
    expect(SHADOW).toContain('private const val SHADOW_SPOT_ALPHA_GAIN = 0.10f');
    expect(SHADOW).toContain('private const val BLUR_RADIUS_TO_SIGMA = 0.577f');
    expect(SHADOW).toContain('(radiusPx * BLUR_RADIUS_TO_SIGMA).coerceAtLeast(0f)');

    // 常量与 Kotlin 逐值一致。
    expect(SHADOW_AMBIENT_BLUR_FACTOR).toBe(0.22);
    expect(SHADOW_SPOT_BLUR_FACTOR).toBe(0.22);
    expect(SHADOW_SPOT_OFFSET_FACTOR).toBe(0.28);
    expect(SHADOW_AMBIENT_ALPHA_GAIN).toBe(0.1);
    expect(SHADOW_SPOT_ALPHA_GAIN).toBe(0.1);
    expect(BLUR_RADIUS_TO_SIGMA).toBe(0.577);
    expect(blurRadiusToSigma(10)).toBeCloseTo(5.77, 10);
    expect(blurRadiusToSigma(-5)).toBe(0);

    // alpha = 0 → 'none'（Kotlin 的空绘制早退）。
    expect(cachedShadowGlow({ alpha: 0 })).toBe('none');
    // 默认（alpha 0.4 / blur 8 / offsetY 4）：blur = 2σ = 2 * 0.577 * 8。
    const css = cachedShadowGlow({});
    expect(css).toBe('0px 4px 9.23px 0px rgba(0, 0, 0, 0.4)');
    // 呼吸量与视差直接叠加。
    expect(cachedShadowGlow({ breathingPx: 2, parallaxXPx: 3, parallaxYPx: -1 })).toBe(
      '3px 3px 11.54px 0px rgba(0, 0, 0, 0.4)',
    );
  });
});

describe('TransferScreen.kt L101-699 设备互传', () => {
  it('TransferHost 三态；matchesPrompt 去空格忽略大小写且空串不匹配；权限表；TransferSheet/Artwork', () => {
    // L101 / L577-579 / L582-587 / L615 / L699 原文。
    expect(TRANSFER).toContain('fun TransferHost(backup:BackupManager,onEnablePrivacy:suspend(String)->Boolean={false},onImported:suspend()->Unit={}) {');
    expect(TRANSFER).toContain('private fun TransferSessionState.matchesPrompt(other: TransferSessionState): Boolean =');
    expect(TRANSFER).toContain('phase == other.phase && peer?.id == other.peer?.id &&');
    expect(TRANSFER).toContain('private fun TransferSheet(');
    expect(TRANSFER).toContain('internal fun TransferArtwork(state:TransferSessionState) {');
    expect(TRANSFER).toContain('private fun permissionRequests():Array<String> = TransferDiscovery.permissions() + if(android.os.Build.VERSION.SDK_INT>=33)arrayOf(android.Manifest.permission.POST_NOTIFICATIONS)else emptyArray()');

    // 端口：宿主契约三字段。
    const host: TransferHost = { phase: 'DISCOVERING', peerName: null, onClose: () => undefined };
    expect(Object.keys(host)).toEqual(['phase', 'peerName', 'onClose']);
    // 面板契约三字段。
    const sheet: TransferSheet = { title: '接收数据', visible: true, onDismiss: () => undefined };
    expect(Object.keys(sheet)).toEqual(['title', 'visible', 'onDismiss']);
    // 插画描述符。
    expect(TransferArtwork.codeLength).toBe(6);
    // 权限表（Android 33+ 才追加 POST_NOTIFICATIONS，这里保留两条网络权限）。
    expect(TRANSFER_PERMISSION_REQUESTS).toContain('nearby-wifi-devices');
    expect(TRANSFER_PERMISSION_REQUESTS).toContain('local-network');

    // matchesPrompt：去空白 + 忽略大小写；空期望值永远不匹配。
    expect(matchesPrompt('123 456', '123456')).toBe(true);
    expect(matchesPrompt('123456', ' 123 456 ')).toBe(true);
    expect(matchesPrompt('abc123', 'ABC123')).toBe(true);
    expect(matchesPrompt('123456', '123457')).toBe(false);
    expect(matchesPrompt('', '')).toBe(false);
    expect(matchesPrompt('   ', '  ')).toBe(false);
  });
});
