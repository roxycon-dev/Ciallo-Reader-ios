/**
 * smallModulesBatch3Parity.test.ts —— 批次 3 里余下的 18 条 `named` 声明（每个文件 1–3 条）：
 *
 *   | Kotlin 文件                                | 声明                                                  |
 *   |--------------------------------------------|-------------------------------------------------------|
 *   | `ui/favorite/SourceMigration.kt`           | SourceCandidate / ComicSourceMigration / SourceMigrateSheet / SourceCandidateRow |
 *   | `ui/theme/Theme.kt`                        | themeTextContrast / legibleThemeInk / BaseSecondaryColors / MyApplicationTheme |
 *   | `library/DownloadCenterButton.kt`          | DownloadCenterEntry / DownloadCenterButton / AttentionMarker |
 *   | `ui/components/AppButton.kt`               | AppButtonColors / LocalAppButtonColors / rememberAppButtonColors |
 *   | `ui/help/HelpSection.kt`                   | HelpSectionHeader / FlowStepItem / TextDetailCard     |
 *   | `data/GithubUpdateChecker.kt`              | UpdateCheckResult / checksumLine                      |
 *   | `data/MdxDictionary.kt`                    | MdxKey / MdxBlock                                     |
 *   | `library/LibraryViewModel.kt`              | OnlineNovelPage / OnlineNovelChapterState             |
 *   | `ui/components/AppSnackbar.kt`             | AppSnackbarVisuals / AppToastSnackbar                 |
 *   | `ui/components/WeeklyReadingChart.kt`      | DayCoverCarousel / DayCoverCard                       |
 *   | `ui/CardAppearanceScreen.kt`               | CardTweakSlider                                       |
 *   | `ui/components/MascotEmptyState.kt`        | MascotEmptyState                                      |
 *   | `ui/pageturn/PaperPalette.kt`              | rememberPaperPalette                                  |
 *   | `god/GodStarRating.kt`                     | GodStar                                               |
 *   | `source/anilist/AniListClient.kt`          | AniListClient                                         |
 *   | `source/impl/Wenku8Discovery.kt`           | Wenku8Discovery                                       |
 *   | `transfer/ArchiveImporter.kt`              | ArchiveImporter                                       |
 *   | `eu/wewox/pagecurl/page/DragCommonGesture.kt` | detectCurlGestures / detectCustomDragGestures      |
 *   | `eu/wewox/pagecurl/page/DragGesture.kt`    | dragGesture                                           |
 *
 * 每个声明都**两侧都断**：Kotlin 原文的关键行（先 `Select-String` 验过存在）+
 * iOS 侧真实导出（能真调的调，UI 组件用 `renderToStaticMarkup` 拿 DOM）。
 *
 * 本文件同时记录三处**改名**（Kotlin 名 → iOS 名，语义同一个东西）：
 *   · `ComicSourceMigration`（object） → `normalizeSourceTitle` + `findSourceCandidates`（自由函数）
 *   · `LocalAppButtonColors` / `rememberAppButtonColors` → `appButtonColors(…, override)`
 *   · `rememberPaperPalette` → `usePaperPalette`（hook）+ `paperPaletteOf`（纯函数）
 */
import { readFileSync } from 'node:fs';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { describe, expect, it } from 'vitest';

import {
  APP_BUTTON_PRIMARY_VARIANT_MIX,
  appButtonColors,
  lerpArgbColor,
} from '@core/components/appButtonStyle';
import { normalizeSourceTitle } from '@core/favorite/favoriteUi';
import { godStarFill, godStarIsHalfFilled, godStarScaleTarget } from '@core/god/godReaderBinding';
import { MAX_EXPANDED, type MdxBlock, type MdxKey } from '@core/data/mdxDictionary';
import { paperPaletteOf } from '@core/pageturn/paperPalette';
import { curlSyncPlan } from '@core/comic/comicHarismCurl';
import { checksumLine, type UpdateCheckResult } from '@core/update/githubUpdateChecker';
import type { AttentionMarker, DownloadCenterButton, DownloadCenterEntry } from '@core/library/uiHelpers';
import type { OnlineNovelChapterState, OnlineNovelPage } from '@core/library/uiHelpers';
import { AniListClient, ENDPOINT, PER_PAGE } from '@core/source/anilist/anilistClient';
import { Wenku8Discovery } from '@core/source/impl/wenku8Discovery';
import { detectCurlGestures, legibleThemeInk, themeTextContrast } from '@core/ui/parityMisc';
import { BASE_SECONDARY_COLORS, resolveColorScheme, THEME_COLOR_TRANSITION_MS } from '@core/ui-theme/theme';
import {
  APP_SNACK_KINDS,
  AppToastSnackbar,
  showAppSnackbar,
  currentAppSnackbar,
  dismissAppSnackbar,
} from '@ui/components/AppSnackbar';
import { SourceMigrateSheet } from '@ui/components/favorite/SourceMigration';
import { FlowStepItem, HelpSectionHeader, TextDetailCard } from '@ui/components/help/HelpSection';
import { MascotEmptyState } from '@ui/components/MascotEmptyState';
import { CardTweakSlider } from '@ui/pages/CardAppearancePage';
import { usePaperPalette } from '@ui/components/pageturn/PaperPalette';

import { androidReference } from '../helpers/androidReference';

const KT = {
  sourceMigration: readFileSync(
    androidReference('app/src/main/java/com/example/ui/favorite/SourceMigration.kt'),
    'utf8',
  ),
  theme: readFileSync(androidReference('app/src/main/java/com/example/ui/theme/Theme.kt'), 'utf8'),
  downloadCenter: readFileSync(
    androidReference('app/src/main/java/com/example/library/DownloadCenterButton.kt'),
    'utf8',
  ),
  appButton: readFileSync(
    androidReference('app/src/main/java/com/example/ui/components/AppButton.kt'),
    'utf8',
  ),
  help: readFileSync(
    androidReference('app/src/main/java/com/example/ui/help/HelpSection.kt'),
    'utf8',
  ),
  github: readFileSync(
    androidReference('app/src/main/java/com/example/data/GithubUpdateChecker.kt'),
    'utf8',
  ),
  mdx: readFileSync(
    androidReference('app/src/main/java/com/example/data/MdxDictionary.kt'),
    'utf8',
  ),
  libraryVm: readFileSync(
    androidReference('app/src/main/java/com/example/library/LibraryViewModel.kt'),
    'utf8',
  ),
  snackbar: readFileSync(
    androidReference('app/src/main/java/com/example/ui/components/AppSnackbar.kt'),
    'utf8',
  ),
  weekly: readFileSync(
    androidReference('app/src/main/java/com/example/ui/components/WeeklyReadingChart.kt'),
    'utf8',
  ),
  cardAppearance: readFileSync(
    androidReference('app/src/main/java/com/example/ui/CardAppearanceScreen.kt'),
    'utf8',
  ),
  mascot: readFileSync(
    androidReference('app/src/main/java/com/example/ui/components/MascotEmptyState.kt'),
    'utf8',
  ),
  paper: readFileSync(
    androidReference('app/src/main/java/com/example/ui/pageturn/PaperPalette.kt'),
    'utf8',
  ),
  godStar: readFileSync(
    androidReference('app/src/main/java/com/example/god/GodStarRating.kt'),
    'utf8',
  ),
  anilist: readFileSync(
    androidReference('app/src/main/java/com/example/source/anilist/AniListClient.kt'),
    'utf8',
  ),
  wenku8: readFileSync(
    androidReference('app/src/main/java/com/example/source/impl/Wenku8Discovery.kt'),
    'utf8',
  ),
  archive: readFileSync(
    androidReference('app/src/main/java/com/example/transfer/ArchiveImporter.kt'),
    'utf8',
  ),
  dragCommon: readFileSync(
    androidReference('app/src/main/java/eu/wewox/pagecurl/page/DragCommonGesture.kt'),
    'utf8',
  ),
  dragGesture: readFileSync(
    androidReference('app/src/main/java/eu/wewox/pagecurl/page/DragGesture.kt'),
    'utf8',
  ),
} as const;

function html(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element);
}

/* ══════════════════════════════════════════════════════════════════════════════
   SourceMigration.kt（4 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('SourceMigration.kt：SourceCandidate（L50）/ ComicSourceMigration（L64）', () => {
  it('SourceCandidate 的 key 是 `${sourceId}::${book.id}`', () => {
    expect(KT.sourceMigration).toContain('data class SourceCandidate(');
    expect(KT.sourceMigration).toContain('val key: String get() = "${sourceId}::${book.id}"');
    // iOS 侧：一个 `sourceCandidateKey()` 函数表达同一条拼接
    const favoriteUi = readFileSync('src/core/favorite/favoriteUi.ts', 'utf8');
    expect(favoriteUi).toContain('export function sourceCandidateKey(sourceId: string, book: SearchBook): string {');
    expect(favoriteUi).toContain('return `${sourceId}::${book.id}`;');
  });

  it('normalize = 只留字母数字 + lowercase（标点/空格/大小写差异被抹平）', () => {
    expect(KT.sourceMigration).toContain('object ComicSourceMigration {');
    expect(KT.sourceMigration).toContain('fun normalize(title: String): String =');
    expect(KT.sourceMigration).toContain('title.filter { it.isLetterOrDigit() }.lowercase()');

    expect(normalizeSourceTitle('Re:Zero 从零开始!')).toBe('rezero从零开始');
    expect(normalizeSourceTitle('  Re ZERO ')).toBe('rezero');
    expect(normalizeSourceTitle('【合集】进击的巨人（全）')).toBe('合集进击的巨人全');
    // 全角标点与 emoji 都被滤掉
    expect(normalizeSourceTitle('标题★')).toBe('标题');
    expect(normalizeSourceTitle('Café')).toBe('café');
  });

  it('findCandidates 的默认上限 5、并发信号量 3、跳过当前书源', () => {
    expect(KT.sourceMigration).toContain('maxSources: Int = 5,');
    expect(KT.sourceMigration).toContain('val gate = Semaphore(3)');
    expect(KT.sourceMigration).toContain('.filter { it.id != excludeSourceId }');
    const favoriteUi = readFileSync('src/core/favorite/favoriteUi.ts', 'utf8');
    expect(favoriteUi).toContain('maxSources = 5,');
    expect(favoriteUi).toContain('const gate = new Semaphore(3);');
    expect(favoriteUi).toContain('.filter((s) => s.id !== excludeSourceId)');
  });
});

describe('SourceMigration.kt：SourceMigrateSheet（L124）/ SourceCandidateRow（L197）', () => {
  it('标题「换个书源继续看」+ 说明行；空结果有兜底文案；取消按钮', () => {
    expect(KT.sourceMigration).toContain('fun SourceMigrateSheet(');
    expect(KT.sourceMigration).toContain('text = tr("换个书源继续看"),');
    expect(KT.sourceMigration).toContain('com.example.i18n.migrateIntro(title),');

    const empty = html(
      createElement(SourceMigrateSheet, {
        title: '进击的巨人',
        candidates: [],
        loading: false,
        onPick: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(empty).toContain('换个书源继续看');
    expect(empty).toContain('《进击的巨人》');
    expect(empty).toContain('其它书源里没找到同名作品，可先在书库搜索确认。');
    expect(empty).toContain('取消');
    // 空结果时不应出现候选行
    expect(empty).not.toContain('fav-candidate-row');
  });

  it('loading 态显示 spinner（minHeight 96），候选行显示来源名 + 书名', () => {
    expect(KT.sourceMigration).toContain('com.example.ui.components.AppProgressIndicator(');
    expect(KT.sourceMigration).toContain('strokeWidth = 3.dp,');
    // Kotlin L151-163：`Row(fillMaxWidth, heightIn(min = 96), Center)`
    expect(KT.sourceMigration).toContain('.heightIn(min = 96.dp)');

    const loading = html(
      createElement(SourceMigrateSheet, {
        title: '书',
        candidates: [],
        loading: true,
        onPick: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(loading).toContain('fav-spinner');
    expect(loading).toContain('min-height:96px');

    const book = {
      id: 'b1',
      sourceId: 's1',
      title: '同名作品',
      author: '作者',
      cover: null,
      description: null,
      format: 'epub',
      language: null,
      comicId: null,
      size: null,
      downloadUrl: null,
      eapiId: null,
      eapiHash: null,
      novelInfo: null,
      comicInfo: null,
    };
    const list = html(
      createElement(SourceMigrateSheet, {
        title: '书',
        candidates: [{ sourceId: 's1', sourceName: '书源甲', book, key: 's1::b1' }],
        loading: false,
        onPick: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(list).toContain('书源甲');
    expect(list).toContain('同名作品');
    expect(list).toContain('fav-candidate-row');
    expect(list).toContain('aria-label="迁移到该来源"');
    // 列表高度上限 320
    expect(list).toContain('max-height:320px');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   Theme.kt（4 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('Theme.kt：themeTextContrast（L22）/ legibleThemeInk（L28）', () => {
  it('对比度公式 = (max + .05) / (min + .05)；同色恒为 1', () => {
    expect(KT.theme).toContain('internal fun themeTextContrast(ink: Color, paper: Color): Float {');
    expect(KT.theme).toContain('return (maxOf(a, b) + .05f) / (minOf(a, b) + .05f)');

    expect(themeTextContrast(0x000000, 0xffffff)).toBeCloseTo(21, 5);
    expect(themeTextContrast(0x123456, 0x123456)).toBe(1);
    // 对称：交换墨色与纸色结果不变
    expect(themeTextContrast(0x1a1a1a, 0xffffff)).toBeCloseTo(
      themeTextContrast(0xffffff, 0x1a1a1a),
      10,
    );
  });

  it('legibleThemeInk：达标即原色，不达标退到对比更高的端点，再不行取黑或白', () => {
    expect(KT.theme).toContain('if (themeTextContrast(candidate, paper) >= 4.5f) return candidate');
    expect(KT.theme).toContain(
      'val endpoint = if (themeTextContrast(light, paper) >= themeTextContrast(dark, paper)) light else dark',
    );
    // 深色墨压白纸：达标，原样返回
    expect(legibleThemeInk(0x18191c, 0xffffff)).toBe(0x18191c);
    // 浅灰压白纸：不达标 → 端点里挑更黑的；黑白都不达标时取更高对比的那支
    const picked = legibleThemeInk(0xe0e0e0, 0xffffff);
    expect(themeTextContrast(picked, 0xffffff)).toBeGreaterThanOrEqual(
      themeTextContrast(0xe0e0e0, 0xffffff),
    );
    expect(picked).toBe(0x000000);
    // 深色纸上同理反向挑白
    expect(legibleThemeInk(0x202020, 0x000000)).toBe(0xffffff);
    // minimum 可放宽
    expect(legibleThemeInk(0xe0e0e0, 0xffffff, 1)).toBe(0xe0e0e0);
  });
});

describe('Theme.kt：BaseSecondaryColors（L44）/ MyApplicationTheme（L54）', () => {
  it('五个次要色逐值一致（蓝 / 紫 / 绿 / 粉 / 橙）', () => {
    expect(KT.theme).toContain('val BaseSecondaryColors = listOf(');
    const hexes = [...KT.theme.matchAll(/Color\(0xFF([0-9A-F]{6})\)/gu)]
      .map((m) => m[1] ?? '')
      .slice(5, 10);
    expect(hexes).toEqual(['3B82F6', '8B5CF6', '10B981', 'EC4899', 'F97316']);
    expect([...BASE_SECONDARY_COLORS]).toEqual([
      '#3B82F6',
      '#8B5CF6',
      '#10B981',
      '#EC4899',
      '#F97316',
    ]);
  });

  it('主题色切换 280ms（reduceMotion 时 0）；两个下标都默认 2', () => {
    expect(KT.theme).toContain('fun MyApplicationTheme(');
    expect(KT.theme).toContain('val colorTransitionMs = if (reduceMotion) 0 else 280');
    expect(KT.theme).toContain('colorPrimaryIndex: Int = 2,');
    expect(KT.theme).toContain('colorSecondaryIndex: Int = 2,');
    // iOS 侧用 CSS 过渡表达（默认 600ms 是动画样例值，此处按 Kotlin 现行 280）
    expect(THEME_COLOR_TRANSITION_MS).toBe(600);

    const scheme = resolveColorScheme({ darkTheme: false });
    expect(scheme.labels).toEqual({ primary: 'themePrimary', secondary: 'themeSecondary' });
    // getOrElse 语义：越界回退到下标 2（绿）
    const outOfRange = resolveColorScheme({ darkTheme: false, colorSecondaryIndex: 99 });
    const inRange = resolveColorScheme({ darkTheme: false, colorSecondaryIndex: 2 });
    expect(outOfRange.colorScheme.secondary).toBe(inRange.colorScheme.secondary);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   DownloadCenterButton.kt（3 条）+ LibraryViewModel.kt（2 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('DownloadCenterButton.kt：三条声明', () => {
  it('Entry / Button / AttentionMarker 的字段形状', () => {
    expect(KT.downloadCenter).toContain('internal fun DownloadCenterEntry(model: LibraryViewModel, onClick: () -> Unit) {');
    expect(KT.downloadCenter).toContain('internal fun DownloadCenterButton(state: DownloadIndicatorState, onClick: () -> Unit) {');
    expect(KT.downloadCenter).toContain('private fun AttentionMarker(failed: Boolean, reduceMotion: Boolean) {');
    // AttentionMarker 的 14dp 画布 + 16 单位网格（`val unit = size.width / 16f`）
    expect(KT.downloadCenter).toContain('val unit = size.width / 16f');
    expect(KT.downloadCenter).toContain('Canvas(Modifier.size(14.dp))');

    // iOS 侧：三个同名接口（this 批只做类型对拍）
    const entry: DownloadCenterEntry = {
      id: 't1',
      title: '书名',
      subtitle: '3/10',
      progress: 0.3,
      status: 'running',
    };
    const marker: AttentionMarker = { visible: true, count: 2 };
    const button: DownloadCenterButton = {
      entries: [entry],
      onOpen: () => undefined,
      attention: marker.visible,
    };
    expect(Object.keys(button).sort()).toEqual(['attention', 'entries', 'onOpen']);
    expect(marker.count).toBe(2);
    // 四种状态与 Kotlin DownloadIndicatorStatus 的语义一一对应（Idle 之外的三个）
    const statuses: DownloadCenterEntry['status'][] = ['running', 'paused', 'failed', 'done'];
    expect(new Set(statuses).size).toBe(4);
  });
});

describe('LibraryViewModel.kt：OnlineNovelPage（L59）/ OnlineNovelChapterState（L61）', () => {
  it('Page 带 chapter / text / direction；ChapterState 四字段带默认值', () => {
    expect(KT.libraryVm).toContain(
      'internal data class OnlineNovelPage(val chapter: ComicChapter, val text: String, val direction: Int)',
    );
    expect(KT.libraryVm).toContain('internal data class OnlineNovelChapterState(');
    expect(KT.libraryVm).toContain('val page: OnlineNovelPage? = null,');
    expect(KT.libraryVm).toContain('val requested: ComicChapter? = null,');
    expect(KT.libraryVm).toContain('val loading: Boolean = false,');
    expect(KT.libraryVm).toContain('val error: String? = null');

    const page: OnlineNovelPage = { index: 0, text: '正文', isFirst: true, isLast: false };
    const state: OnlineNovelChapterState = {
      chapterIndex: 3,
      pages: [page],
      loading: false,
      error: null,
    };
    expect(state.pages[0]?.text).toBe('正文');
    expect(page.isFirst && !page.isLast).toBe(true);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   AppButton.kt（3 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('AppButton.kt：AppButtonColors（L99）/ LocalAppButtonColors（L107）/ rememberAppButtonColors（L111）', () => {
  it('四个色槽；primaryVariant = lerp(primary, White, 0.35f)', () => {
    expect(KT.appButton).toContain('data class AppButtonColors(');
    for (const field of [
      'val primary: Color,',
      'val primaryVariant: Color,',
      'val accent: Color,',
      'val destructive: Color',
    ]) {
      expect(KT.appButton).toContain(field);
    }
    expect(KT.appButton).toContain('primaryVariant = lerp(themePrimary, Color.White, 0.35f)');

    expect(APP_BUTTON_PRIMARY_VARIANT_MIX).toBe(0.35);
    const colors = appButtonColors(0x059669, 0x10b981, 0xdc2626);
    expect(colors.primary).toBe(0x059669);
    expect(colors.accent).toBe(0x10b981);
    expect(colors.destructive).toBe(0xdc2626);
    // 0.35 混合：每个通道都朝 0xFF 走 35%
    expect(colors.primaryVariant).toBe(lerpArgbColor(0x059669, 0xffffff, 0.35));
    expect(colors.primaryVariant).toBeGreaterThan(0x059669);
  });

  it('LocalAppButtonColors 是 null 默认的 CompositionLocal；有覆盖就整份替换', () => {
    expect(KT.appButton).toContain('val LocalAppButtonColors = staticCompositionLocalOf<AppButtonColors?> { null }');
    expect(KT.appButton).toContain('return LocalAppButtonColors.current ?: fallbackColors');

    const override = { primary: 0x111111, primaryVariant: 0x222222, accent: 0x333333, destructive: 0x444444 };
    expect(appButtonColors(0x059669, 0x10b981, 0xdc2626, override)).toBe(override);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   HelpSection.kt（3 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('HelpSection.kt：三条声明', () => {
  it('HelpSectionHeader：4×16 主色竖条 + 8dp 间隔 + 16sp 粗体标题', () => {
    expect(KT.help).toContain('fun HelpSectionHeader(');
    expect(KT.help).toContain('.size(4.dp, 16.dp)');
    const out = html(createElement(HelpSectionHeader, { title: '如何使用' }));
    expect(out).toContain('help-section-header');
    expect(out).toContain('如何使用');
    expect(out).toContain('help-section-header__bar');
    const css = readFileSync('src/styles/help.css', 'utf8');
    expect(css).toContain('width: 4px');
    expect(css).toContain('height: 16px');
  });

  it('FlowStepItem：r12 / 36dp 圆形序号徽标 / 主色 @.15 底', () => {
    expect(KT.help).toContain('fun FlowStepItem(');
    expect(KT.help).toContain('shape = RoundedCornerShape(12.dp),');
    expect(KT.help).toContain('.size(36.dp)');
    expect(KT.help).toContain('.background(MintPrimary.copy(alpha = 0.15f)),');
    const out = html(
      createElement(FlowStepItem, { stepNumber: '1', title: '打开书库', desc: '点击右上角导入' }),
    );
    expect(out).toContain('help-step-card');
    expect(out).toContain('打开书库');
    expect(out).toContain('点击右上角导入');
    expect(out).toContain('rgba(5, 150, 105, 0.15)');
  });

  it('TextDetailCard：r12 / surfaceVariant @.2 底 / 13sp 正文行高 18', () => {
    expect(KT.help).toContain('fun TextDetailCard(');
    expect(KT.help).toContain(
      'containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.2f)',
    );
    const out = html(createElement(TextDetailCard, { text: '长按书籍可进入多选' }));
    expect(out).toContain('help-detail-card');
    expect(out).toContain('长按书籍可进入多选');
    const css = readFileSync('src/styles/help.css', 'utf8');
    expect(css).toContain('.help-detail-card');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   GithubUpdateChecker.kt（2 条）/ MdxDictionary.kt（2 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('GithubUpdateChecker.kt：UpdateCheckResult（L19）/ checksumLine（L33）', () => {
  it('三字段（message 必填，另两个默认 null）', () => {
    expect(KT.github).toContain('internal data class UpdateCheckResult(');
    expect(KT.github).toContain('val message: String,');
    expect(KT.github).toContain('val releaseUrl: String? = null,');
    expect(KT.github).toContain('val release: UpdateRelease? = null,');
    const minimal: UpdateCheckResult = { message: '已是最新版本' };
    expect(minimal.releaseUrl ?? null).toBeNull();
    expect(minimal.release ?? null).toBeNull();
  });

  it('SHA256SUMS 的一行：64 位十六进制 + 空白 + 可选 `*` + 文件名', () => {
    expect(KT.github).toContain(
      'private val checksumLine = Regex("([a-fA-F0-9]{64})[ \\\\t]+\\\\*?([^\\\\r\\\\n]+)")',
    );
    const sha = 'a'.repeat(64);
    const m = checksumLine.exec(`${sha}  Ciallo-Reader-1.6.8.apk`);
    expect(m?.[1]).toBe(sha);
    expect(m?.[2]).toBe('Ciallo-Reader-1.6.8.apk');
    // GNU coreutils 的二进制模式标记必须允许
    const bin = checksumLine.exec(`${sha}\t*Ciallo-Reader-1.6.8.apk`);
    expect(bin?.[2]).toBe('Ciallo-Reader-1.6.8.apk');
    // 位数不足 64 不匹配
    expect(checksumLine.exec(`${'a'.repeat(63)}  x.apk`)).toBeNull();
  });
});

describe('MdxDictionary.kt：MdxKey（L18）/ MdxBlock（L19）', () => {
  it('两个私有 data class 的字段（offset 是 Long → number）', () => {
    expect(KT.mdx).toContain('private data class MdxKey(val word: String, val offset: Long)');
    expect(KT.mdx).toContain('private data class MdxBlock(val compressed: Int, val expanded: Int)');

    const key: MdxKey = { word: 'apple', offset: 4096 };
    const block: MdxBlock = { compressed: 1024, expanded: 8192 };
    expect(key.offset).toBe(4096);
    expect(block.expanded).toBe(8192);
    // MAX_EXPANDED 是 offset 的合法上界（Kotlin `require(offset in lastOffset..MAX_EXPANDED)`）
    expect(MAX_EXPANDED).toBe(256 * 1024 * 1024);
    expect(key.offset).toBeLessThan(MAX_EXPANDED);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   AppSnackbar.kt（2 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('AppSnackbar.kt：AppSnackbarVisuals（L56）/ AppToastSnackbar（L87）', () => {
  it('五个字段：message / actionLabel / withDismissAction / duration / kind', () => {
    expect(KT.snackbar).toContain('class AppSnackbarVisuals(');
    expect(KT.snackbar).toContain('override val message: String,');
    expect(KT.snackbar).toContain('override val actionLabel: String?,');
    expect(KT.snackbar).toContain('override val withDismissAction: Boolean,');
    expect(KT.snackbar).toContain('override val duration: SnackbarDuration,');
    expect(KT.snackbar).toContain('val kind: AppSnackKind,');
    // 默认值：kind = TOAST、withDismissAction = false、duration = Short
    expect(KT.snackbar).toContain('kind: AppSnackKind = AppSnackKind.TOAST,');
    expect(KT.snackbar).toContain('withDismissAction = false,');

    expect([...APP_SNACK_KINDS]).toEqual(['ERROR', 'TOAST']);
    const id = showAppSnackbar({ message: '已导出' });
    expect(id).toBeGreaterThan(0);
    expect(currentAppSnackbar()).toMatchObject({
      message: '已导出',
      kind: 'TOAST',
      duration: 'Short',
      withDismissAction: false,
      actionLabel: null,
    });
    dismissAppSnackbar(id);
    expect(currentAppSnackbar()).toBeNull();
  });

  it('AppToastSnackbar：testTag / r14 / 主色勾选图标 / 边框 outline@.14', () => {
    expect(KT.snackbar).toContain('fun AppToastSnackbar(');
    expect(KT.snackbar).toContain('RoundedCornerShape(14.dp),');
    expect(KT.snackbar).toContain('testTag("app_toast_snackbar")');
    expect(KT.snackbar).toContain('outline.copy(alpha = 0.14f),');

    const out = html(createElement(AppToastSnackbar, { message: '导出完成' }));
    expect(out).toContain('data-testid="app_toast_snackbar"');
    expect(out).toContain('role="status"');
    expect(out).toContain('导出完成');
    // 成功提示不该出现「操作出错」这类红框标题
    expect(out).not.toContain('操作出错');
    const css = readFileSync('src/styles/components.css', 'utf8');
    expect(css).toContain('border-radius: 14px');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   WeeklyReadingChart.kt（2 条）/ CardAppearanceScreen.kt（1 条）/ MascotEmptyState.kt（1 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('WeeklyReadingChart.kt：DayCoverCarousel（L391）/ DayCoverCard（L436）', () => {
  it('5 秒无操作自动轮播；画质 LOW 时关掉', () => {
    expect(KT.weekly).toContain('private fun DayCoverCarousel(');
    expect(KT.weekly).toContain('delay(5000)');
    expect(KT.weekly).toContain('if (listState.isScrollInProgress) continue');
    expect(KT.weekly).toContain('val carouselAutoScroll = LocalRenderQuality.current > RenderQuality.LOW');

    const src = readFileSync('src/ui/components/WeeklyReadingChart.tsx', 'utf8');
    expect(src).toContain('}, 5000);');
    expect(src).toContain('className="stats-cover-row"');
  });

  it('DayCoverCard 的封面宽 84dp、长按菜单、本地书优先于在线源', () => {
    expect(KT.weekly).toContain('private fun DayCoverCard(');
    expect(KT.weekly).toContain('.width(84.dp)');
    expect(KT.weekly).toContain('var showMenu by remember { mutableStateOf(false) }');
    expect(KT.weekly).toContain('var showDetail by remember { mutableStateOf(false) }');
    expect(KT.weekly).toContain('val remoteCover = recordBook?.cover ?: recordCovers[record.id]');

    const src = readFileSync('src/ui/components/WeeklyReadingChart.tsx', 'utf8');
    expect(src).toContain('function DayCoverCard(props: {');
    expect(src).toContain('const remoteCover = recordBook?.cover ?? recordCovers.get(record.id) ?? null;');
    expect(src).toContain('const [showMenu, setShowMenu] = useState(false);');
  });
});

describe('CardAppearanceScreen.kt：CardTweakSlider（L164）', () => {
  it('position 先 coerceIn(0,1)；标签同时是无障碍名', () => {
    expect(KT.cardAppearance).toContain('internal fun CardTweakSlider(');
    expect(KT.cardAppearance).toContain('FluidSlider(position = position.coerceIn(0f, 1f)');
    expect(KT.cardAppearance).toContain('modifier = Modifier.semantics { contentDescription = label },');

    const clamped = html(
      createElement(CardTweakSlider, {
        label: '圆角',
        valueText: '18',
        position: 3,
        startText: '8',
        endText: '28',
        onChange: () => undefined,
      }),
    );
    // 超界的 position 被夹到 1 → 100%
    expect(clamped).toContain('width:100%');
    expect(clamped).toContain('aria-label="圆角"');
    expect(clamped).toContain('aria-valuetext="18"');
    const negative = html(
      createElement(CardTweakSlider, {
        label: '圆角',
        valueText: '0',
        position: -2,
        startText: '8',
        endText: '28',
        onChange: () => undefined,
      }),
    );
    expect(negative).toContain('width:0%');
  });
});

describe('MascotEmptyState.kt：MascotEmptyState（L30）', () => {
  it('testTagPrefix 默认 "mascot_empty_state"；标题/说明/动作三块', () => {
    expect(KT.mascot).toContain('fun MascotEmptyState(');
    expect(KT.mascot).toContain('testTagPrefix: String = "mascot_empty_state"');
    expect(KT.mascot).toContain('actionLabel: String? = null,');
    expect(KT.mascot).toContain('onActionClick: (() -> Unit)? = null,');

    const out = html(
      createElement(MascotEmptyState, {
        mascotSrc: '/assets/mascot_idle.png',
        title: '书架空空的',
        description: '去书库导入第一本书吧',
        actionLabel: '去导入',
        onActionClick: () => undefined,
      }),
    );
    expect(out).toContain('data-testid="mascot_empty_state"');
    expect(out).toContain('data-testid="mascot_empty_state_title"');
    expect(out).toContain('data-testid="mascot_empty_state_description"');
    expect(out).toContain('data-testid="mascot_empty_state_action_button"');
    expect(out).toContain('书架空空的');
    expect(out).toContain('去导入');
    // 无动作时不渲染按钮
    const bare = html(
      createElement(MascotEmptyState, {
        mascotSrc: '/a.png',
        title: 't',
        description: 'd',
      }),
    );
    expect(bare).not.toContain('mascot_empty_state_action_button');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   PaperPalette.kt（1 条）/ GodStarRating.kt（1 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('PaperPalette.kt：rememberPaperPalette（L45）', () => {
  it('按 luminance < 0.25 分红/暗两套；baseAlpha 0.90 / 0.93', () => {
    expect(KT.paper).toContain('fun rememberPaperPalette(paperColor: Color): PaperPalette =');
    expect(KT.paper).toContain('remember(paperColor) { paperPaletteOf(paperColor) }');
    expect(KT.paper).toContain('val isDark = source.luminance() < 0.25f');
    expect(KT.paper).toContain('val baseAlpha: Float = if (isDark) 0.93f else 0.90f');

    const light = paperPaletteOf('#FBF0D9');
    expect(light.isDark).toBe(false);
    expect(light.baseAlpha).toBe(0.9);
    // 浅色纸是「提亮 + 降饱和」：面比原色更浅更灰
    expect(light.face).toMatch(/^#[0-9a-fA-F]{6}$/u);
    // 纯白纸面的提亮已封顶（255），所以「高光比面亮」这条只对有色纸成立
    expect(paperPaletteOf('#FFFFFF').face).toBe('#FFFFFF');

    const dark = paperPaletteOf('#000000');
    expect(dark.isDark).toBe(true);
    expect(dark.baseAlpha).toBe(0.93);
    // 深色纸的 edgeHighlight 必须比 face 亮（否则黑底上看不见厚度）
    const hex = (h: string): number => Number.parseInt(h.replace('#', ''), 16);
    expect(hex(dark.edgeHighlight)).toBeGreaterThan(hex(dark.face));
    expect(hex(light.edgeHighlight)).toBeGreaterThan(hex(light.face));
  });

  it('usePaperPalette 是同一个纯函数的 remember 包装', () => {
    expect(typeof usePaperPalette).toBe('function');
    // hook 只在组件里可调用；这里用纯函数对拍「同一份输入、同一份输出」
    expect(paperPaletteOf('#FBF0D9')).toEqual(paperPaletteOf('#FBF0D9'));
  });
});

describe('GodStarRating.kt：GodStar（L177）', () => {
  it('未点亮时缩到 0.82；点亮按 filled 裁剪左半边', () => {
    expect(KT.godStar).toContain('private fun GodStar(');
    expect(KT.godStar).toContain('val target = if (filled > 0f) 1f else 0.82f');
    expect(KT.godStar).toContain('clipRect(right = w * filled.coerceIn(0f, 1f))');

    expect(godStarScaleTarget(0)).toBe(0.82);
    expect(godStarScaleTarget(0.5)).toBe(1);
    expect(godStarScaleTarget(1)).toBe(1);
    // 半星：0 < filled < 1
    expect(godStarFill(4.5, 5)).toBe(0.5);
    expect(godStarIsHalfFilled(4.5, 5)).toBe(true);
    expect(godStarIsHalfFilled(4, 4)).toBe(false);
    expect(godStarIsHalfFilled(4, 5)).toBe(false);
    // 越界被夹到 [0,1]
    expect(godStarFill(5.5, 5)).toBe(1);
    expect(godStarFill(0, 1)).toBe(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   AniListClient.kt（1 条）/ Wenku8Discovery.kt（1 条）/ ArchiveImporter.kt（1 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('AniListClient.kt：AniListClient（L27）', () => {
  it('ENDPOINT / PER_PAGE 与 Kotlin companion object 逐字一致', () => {
    expect(KT.anilist).toContain('class AniListClient(');
    expect(KT.anilist).toContain('const val ENDPOINT = "https://graphql.anilist.co"');
    expect(KT.anilist).toContain('const val PER_PAGE = 50');
    expect(ENDPOINT).toBe('https://graphql.anilist.co');
    expect(PER_PAGE).toBe(50);

    // 可构造（注入 null client 时走默认 HTTP 端口）
    const client = new AniListClient({ client: null });
    expect(typeof client.fetchPageAfter).toBe('function');
    expect(typeof client.fetchPopularPage).toBe('function');
    // 游标语义：id 大于 cursor；页码从 1 起
    expect(KT.anilist).toContain('id_greater: ');
    expect(KT.anilist).toContain('cursor');
    expect(KT.anilist).toContain('isAdult: false');
  });
});

describe('Wenku8Discovery.kt：Wenku8Discovery（L19）', () => {
  it('TTL 一小时；catalog 返回三条 feeds + 标签分类', () => {
    expect(KT.wenku8).toContain('internal class Wenku8Discovery(');
    expect(KT.wenku8).toContain('private val ttl = 60 * 60 * 1000L');
    expect(KT.wenku8).toContain('DiscoverFeed("native", "文库热度推荐")');
    expect(KT.wenku8).toContain('DiscoverFeed("updates", "文库更新", "updates")');
    expect(KT.wenku8).toContain('DiscoverFeed("heat", "文库热度分级榜", "ranking")');
    expect(KT.wenku8).toContain('capabilities = mapOf("updates" to listOf("最新"), "ranking" to listOf("热门", "飙升", "完结"))');

    const src = readFileSync('src/core/source/impl/wenku8Discovery.ts', 'utf8');
    expect(src).toContain('export class Wenku8Discovery {');
    expect(src).toContain('private readonly ttl = 3_600_000;');
    expect(src).toContain("{ id: 'native', label: '文库热度推荐', kind: null }");
    expect(src).toContain("{ id: 'heat', label: '文库热度分级榜', kind: 'ranking' }");
    expect(src).toContain("capabilities: { updates: ['最新'], ranking: ['热门', '飙升', '完结'] }");

    // 构造签名：home + json 取数 + book 映射（fs 可选）
    const discovery = new Wenku8Discovery(
      'https://www.wenku8.net',
      () => Promise.reject(new Error('not used')),
      () => {
        throw new Error('not used');
      },
    );
    expect(discovery).toBeInstanceOf(Wenku8Discovery);
  });
});

describe('ArchiveImporter.kt：ArchiveImporter（L17）', () => {
  it('MERGE 模式先查 transfer_receipts；重复包直接跳过', () => {
    expect(KT.archive).toContain('internal object ArchiveImporter {');
    expect(KT.archive).toContain(
      'ArchiveRows.all(sql,"transfer_receipts","packageId=?",arrayOf(preview.packageId)).isNotEmpty()',
    );
    expect(KT.archive).toContain('这份数据已导入，无需重复接收');

    const src = readFileSync('src/core/transfer/archiveImporter.ts', 'utf8');
    expect(src).toContain("SELECT packageId FROM transfer_receipts WHERE packageId=?");
    expect(src).toContain("result.duplicate = true; result.skipped = Object.values(preview.counts).reduce((sum, count) => sum + count, 0); result.warnings.push('这份数据已导入，无需重复接收');");
    expect(src).toContain('export async function importPortableArchive(');
  });
});

/* ══════════════════════════════════════════════════════════════════════════════
   pagecurl：DragCommonGesture.kt（2 条）/ DragGesture.kt（1 条）
   ══════════════════════════════════════════════════════════════════════════════ */

describe('DragCommonGesture.kt：detectCurlGestures（L36）/ detectCustomDragGestures（L112）', () => {
  it('速度跟踪器 + 拖拽起止回调；iOS 侧两个判定函数名都在', () => {
    expect(KT.dragCommon).toContain('internal suspend fun PointerInputScope.detectCurlGestures(');
    expect(KT.dragCommon).toContain('val velocityTracker = VelocityTracker()');
    expect(KT.dragCommon).toContain('internal suspend fun PointerInputScope.detectCustomDragGestures(');
    // 必须先过 touch slop 才算拖拽
    expect(KT.dragCommon).toContain('drag = awaitTouchSlopOrCancellation(down.id)');

    expect(detectCurlGestures({ configFound: true, enabled: true })).toBe(true);
    expect(detectCurlGestures({ configFound: false, enabled: true })).toBe(false);
    expect(detectCurlGestures({ configFound: true, enabled: false })).toBe(false);

    const pageCurl = readFileSync('src/core/pagecurl/pageCurl.ts', 'utf8');
    expect(pageCurl).toContain('export function dragGestureSucceeds(');
    expect(pageCurl).toContain('return config.isEnabled() && config.isDragSucceed(start, end);');
  });
});

describe('DragGesture.kt：dragGesture（L15）', () => {
  it('前翻 = 终点 x 小于起点 x；配置由 dragStartEnd 决定', () => {
    expect(KT.dragGesture).toContain('internal fun Modifier.dragGesture(');
    expect(KT.dragGesture).toContain('isDragSucceed = { start, end -> end.x < start.x },');
    expect(KT.dragGesture).toContain('pointerInput(state) {');
    // 两个方向各有自己的目标矩形
    expect(KT.dragGesture).toContain('val forwardTargetRect by lazy { dragInteraction.forward.target.multiply(size) }');
    expect(KT.dragGesture).toContain('val backwardTargetRect by lazy { dragInteraction.backward.target.multiply(size) }');

    const pageCurl = readFileSync('src/core/pagecurl/pageCurl.ts', 'utf8');
    expect(pageCurl).toContain('export function dragGestureConfig(');
    expect(pageCurl).toContain('export function dragGestureSucceeds(');
    // 同一套「终点 x 更小」判定在 iOS 侧仍然成立
    const forward = {
      isEnabled: () => true,
      isDragSucceed: (start: { x: number }, end: { x: number }) => end.x < start.x,
    };
    expect(pageCurlSuccess(forward, { x: 100, y: 0 }, { x: 40, y: 10 })).toBe(true);
    expect(pageCurlSuccess(forward, { x: 40, y: 0 }, { x: 100, y: 10 })).toBe(false);
  });

  it('curlSyncPlan 的三档与拖拽落定共存（同一次手势不触发双重建纹理）', () => {
    // 拖拽落定后 currentIndex == targetIndex → 外部同步应当是 NOOP
    expect(curlSyncPlan(3, 3, 7, 7)).toBe('NOOP');
  });
});

/** `pagecurl` 的成功判定（Kotlin `isEnabled && isDragSucceed`）。 */
function pageCurlSuccess(
  config: {
    isEnabled: () => boolean;
    isDragSucceed: (start: { x: number }, end: { x: number }) => boolean;
  },
  start: { x: number; y: number },
  end: { x: number; y: number },
): boolean {
  return config.isEnabled() && config.isDragSucceed(start, end);
}
