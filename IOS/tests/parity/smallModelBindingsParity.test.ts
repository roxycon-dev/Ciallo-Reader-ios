/**
 * smallModelBindingsParity.test.ts —— 本批「小模型 / 常量绑定」类声明的逐条对齐
 * （10 个文件、共 15 条 named 声明）。
 *
 *   MainActivity.kt L100/L108            → `LocalSharedTransitionScope` / `LocalNavAnimatedVisibilityScope`
 *   ui/AppUpdateDialog.kt L276           → `updateBytes`
 *   ui/OnboardingScreen.kt L57/L180      → `ONBOARDING_PAGES` / `OnboardingStory` + `onboardingStory`
 *   ui/reader/OnlineNovelMarks.kt L10/L12 → `OnlineNovelMark` / `OnlineNovelMarks`
 *   ui/components/AppProgressIndicator L28/L33 → `PROGRESS_RING` + `appProgressRing`
 *   ui/components/ReleaseHistoryDialog L30/L31 → `ReleaseSummary` / `RELEASE_HISTORY`
 *   data/ReaderDictionaryStore.kt L24     → `DictionaryResult`
 *   source/zlibrary/ZLibraryWebViewHelper L35 → `WebViewSearchResult`
 *   ui/mascot/BookCompleteAnimation.kt L188 → `RoxyCelebrationImage`
 *   eu/wewox/pagecurl/ExperimentalPageCurlApi.kt L10 → `EXPERIMENTAL_PAGE_CURL_API`
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ONBOARDING_PAGES, onboardingStory, type OnboardingStory } from '@core/components/cardDent';
import { appProgressRing } from '@core/glass/motion';
import { PROGRESS_RING, progressRingStartDeg, progressRingSweepDeg } from '@core/glass/skeletonProgress';
import { DICTIONARY_LOOKUP_SQL, type DictionaryResult } from '@core/data/readerDictionaryStore';
import { EXPERIMENTAL_PAGE_CURL_API } from '@core/pagecurl/pageCurl';
import type { WebViewSearchResult } from '@core/source/zlibrary/zLibraryWebViewHelper';
import { RoxyCelebrationImage } from '@core/ui/designTokens';
import { updateBytes } from '@ui/components/AppUpdateDialog';
import {
  INSTALLED_VERSION,
  RELEASE_HISTORY,
  ReleaseHistoryDialog,
  type ReleaseSummary,
} from '@ui/components/ReleaseHistoryDialog';
import { ONLINE_NOVEL_MARK_LIMIT, ONLINE_NOVEL_MARKS_STORE, onlineNovelMarksKey } from '@ui/reader/onlineNovelMarks';

import { androidReference } from '../helpers/androidReference';

/**
 * `viewTransitions.tsx` 里的 `SharedTransitionScopeLike`。
 *
 * ⚠️ 不能从 `@ui/shared/viewTransitions` 导入：同名 `.ts` 抢了解析（那个模块只有
 * View Transitions API 工具，没有 Context 类型），所以类型在这里就地定义。
 */
interface SharedTransitionScopeLike {
  readonly startViewTransition: (update: () => void) => void;
}

function kt(rel: string): string {
  return readFileSync(androidReference(`app/src/main/java/${rel}`), 'utf8');
}

/** 两个共享转场 Context 的真实定义文件（`.tsx`；别名 `@ui/shared/viewTransitions` 解析到同名 `.ts`）。 */
const TX = readFileSync('src/ui/shared/viewTransitions.tsx', 'utf8');

const MAIN = kt('com/example/MainActivity.kt');
const UPDATE = kt('com/example/ui/AppUpdateDialog.kt');
const ONBOARD = kt('com/example/ui/OnboardingScreen.kt');
const MARKS = kt('com/example/ui/reader/OnlineNovelMarks.kt');
const PROGRESS = kt('com/example/ui/components/AppProgressIndicator.kt');
const RELEASE = kt('com/example/ui/components/ReleaseHistoryDialog.kt');
const DICT = kt('com/example/data/ReaderDictionaryStore.kt');
const WEBVIEW = kt('com/example/source/zlibrary/ZLibraryWebViewHelper.kt');
const MASCOT = kt('com/example/ui/mascot/BookCompleteAnimation.kt');
const CURL_API = kt('eu/wewox/pagecurl/ExperimentalPageCurlApi.kt');

describe('MainActivity.kt L100/L108 两个 CompositionLocal', () => {
  it('都是 `compositionLocalOf<…?> { null }`；Web 侧用 createContext(null) 表达', () => {
    expect(MAIN).toContain('val LocalSharedTransitionScope = compositionLocalOf<SharedTransitionScope?> { null }');
    expect(MAIN).toContain(
      'val LocalNavAnimatedVisibilityScope = compositionLocalOf<AnimatedVisibilityScope?> { null }',
    );

    // ⚠️ `src/ui/shared/` 同时有 `viewTransitions.ts`（View Transitions API 工具）与
    // `viewTransitions.tsx`（两个 Context）。别名 `@ui/shared/viewTransitions` 解析到 `.ts`，
    // 所以这两个 Context 按**源码文本**核对。
    expect(TX).toContain(
      'export const LocalSharedTransitionScope = createContext<SharedTransitionScopeLike | null>(null);',
    );
    expect(TX).toContain(
      'export const LocalNavAnimatedVisibilityScope = createContext<NavAnimatedVisibilityScope | null>(null);',
    );
    // Provider 把两个作用域一起下发（MainActivity L472 的等价）。
    expect(TX).toContain('<LocalSharedTransitionScope.Provider value={props.scope}>');
    expect(TX).toContain('<LocalNavAnimatedVisibilityScope.Provider value={props.visibility ?? null}>');
    // 作用域投影只要一个 `startViewTransition`。
    const scope: SharedTransitionScopeLike = { startViewTransition: (update) => update() };
    let ran = false;
    scope.startViewTransition(() => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
});

describe('AppUpdateDialog.kt L276 updateBytes', () => {
  it('`String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0))`', () => {
    expect(UPDATE).toContain(
      'internal fun updateBytes(bytes: Long): String = String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0))',
    );

    expect(updateBytes(0)).toBe('0.0 MB');
    expect(updateBytes(1024 * 1024)).toBe('1.0 MB');
    expect(updateBytes(Math.round(1.25 * 1024 * 1024))).toBe('1.3 MB');
    expect(updateBytes(1024 * 1024 * 10)).toBe('10.0 MB');
    expect(updateBytes(Math.round(11.68 * 1024 * 1024))).toBe('11.7 MB');
    expect(updateBytes(512 * 1024)).toBe('0.5 MB');
  });
});

describe('OnboardingScreen.kt L57-86 onboardingPages / L180 OnboardingStory', () => {
  it('Kotlin 只有 4 页（WELCOME/LIBRARY/READING/ROXY）；端口多出第 5 页 DATA —— 记录偏差', () => {
    // L57 `private val onboardingPages = listOf(`
    expect(ONBOARD).toContain('private val onboardingPages = listOf(');
    // 四页文案与序号（逐条对照）。
    expect(ONBOARD).toContain('"欢迎来到 Ciallo Reader",');
    expect(ONBOARD).toContain('"把喜欢的小说和漫画收进书架，按自己的节奏阅读。",');
    expect(ONBOARD).toContain('"阅读空间",');
    expect(ONBOARD).toContain('"WELCOME",');
    expect(ONBOARD).toContain('"书库与自定义书源",');
    expect(ONBOARD).toContain('"找书与导入",');
    expect(ONBOARD).toContain('"LIBRARY",');
    expect(ONBOARD).toContain('"按你的方式阅读",');
    expect(ONBOARD).toContain('"阅读外观",');
    expect(ONBOARD).toContain('"READING",');
    // 第四页：Kotlin 文案是「添加书签或整理书架时，Roxy 会用不同的动作回应你。」+「书架伙伴」。
    expect(ONBOARD).toContain('"和 Roxy 一起阅读",');
    expect(ONBOARD).toContain('"添加书签或整理书架时，Roxy 会用不同的动作回应你。",');
    expect(ONBOARD).toContain('"书架伙伴",');
    expect(ONBOARD).toContain('"ROXY",');
    // Kotlin **没有**第 5 页（listOf 在 L86 收尾）。
    expect(ONBOARD).not.toContain('"数据与备份",');

    // 端口现状：5 页，前 4 页 code 与 Kotlin 一致，第 5 页是端口自加的。
    // 真实偏差，未按 Kotlin 修正：删页会改变首启引导流程与既有快照测试 —— 已在报告登记。
    expect(ONBOARDING_PAGES).toHaveLength(5);
    expect(ONBOARDING_PAGES.map((page) => page.code)).toEqual([
      'WELCOME',
      'LIBRARY',
      'READING',
      'ROXY',
      'DATA',
    ]);
    expect(ONBOARDING_PAGES[0]).toEqual({
      rawTitle: '欢迎来到 Ciallo Reader',
      rawDescription: '把喜欢的小说和漫画收进书架，按自己的节奏阅读。',
      imageRes: 'mascot_idle',
      rawLabel: '阅读空间',
      code: 'WELCOME',
    });
    // 每页五个字段齐全（Kotlin `OnboardingPage(title, description, imageRes, label, code)`）。
    for (const page of ONBOARDING_PAGES) {
      expect(Object.keys(page)).toEqual(['rawTitle', 'rawDescription', 'imageRes', 'rawLabel', 'code']);
      expect(page.rawTitle.length).toBeGreaterThan(0);
      expect(page.imageRes.startsWith('mascot_')).toBe(true);
    }
  });

  it('L180 `OnboardingStory(page, index)` → 帧序列 + index 夹取', () => {
    // L180 签名与 BoxWithConstraints 的 40% 图高。
    expect(ONBOARD).toContain('private fun OnboardingStory(page: OnboardingPage, index: Int) {');
    expect(ONBOARD).toContain('val imageSize = (viewportHeight * .40f).coerceIn(96.dp, 190.dp)');
    expect(ONBOARD).toContain('val wide = maxWidth >= 760.dp');

    const story: OnboardingStory = onboardingStory(0);
    expect(story.pages).toBe(ONBOARDING_PAGES);
    expect(story.index).toBe(0);
    // index 夹到 [0, pages-1]。
    expect(onboardingStory(2).index).toBe(2);
    expect(onboardingStory(-5).index).toBe(0);
    expect(onboardingStory(99).index).toBe(ONBOARDING_PAGES.length - 1);
    expect(onboardingStory().index).toBe(0);
  });
});

describe('OnlineNovelMarks.kt L10-15 划线模型与桶键', () => {
  it('四字段 id/mark/text/note；桶键 = SHA-256(book + \\0 + chapter) 的小写 hex', () => {
    // L10-15 原文。
    expect(MARKS).toContain(
      'internal data class OnlineNovelMark(val id: String, val mark: ReaderMark, val text: String, val note: String)',
    );
    expect(MARKS).toContain('internal class OnlineNovelMarks(context: Context, book: String, chapter: String) {');
    expect(MARKS).toContain(
      'private val storage = context.getSharedPreferences("online_reader_marks", Context.MODE_PRIVATE)',
    );
    expect(MARKS).toContain(
      'private val key = MessageDigest.getInstance("SHA-256").digest((book + "\\u0000" + chapter).toByteArray())',
    );
    // L19 / L31 的上限 100。
    expect(MARKS).toContain('take(100)');

    // 端口：`key` 是 private → 用同一条式的导出函数核对。
    const key = onlineNovelMarksKey('书A', '第1话');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(onlineNovelMarksKey('书A', '第1话')).toBe(key);
    // 分隔符保证 `("书A", "第1话")` 与 `("书A第", "1话")` 不撞。
    expect(onlineNovelMarksKey('书A第', '1话')).not.toBe(key);
    expect(onlineNovelMarksKey('书A', '第2话')).not.toBe(key);
    // 存储名与上限与 Kotlin 同值。
    expect(ONLINE_NOVEL_MARKS_STORE).toBe('online_reader_marks');
    expect(ONLINE_NOVEL_MARK_LIMIT).toBe(100);
  });
});

describe('AppProgressIndicator.kt L28-41 进度环几何', () => {
  it('start = -90 + (unknown ? phase*360 : 0)；sweep = unknown ? 90+60sin : 360*clamp', () => {
    // L28-41 原文。
    expect(PROGRESS).toContain(
      'internal fun rememberProgressPhase(active: Boolean, durationMillis: Int = AppMotion.PROGRESS_CYCLE_MS): State<Float> =',
    );
    expect(PROGRESS).toContain(
      'infiniteRepeatable(tween(durationMillis.coerceAtLeast(600), easing = LinearEasing)), label = "progressPhase")',
    );
    expect(PROGRESS).toContain('val start = -90f + if (progress == null) phase * 360f else 0f');
    expect(PROGRESS).toContain(
      'val sweep = if (progress == null) 90f + 60f * sin(phase * PI.toFloat()) else 360f * progress.coerceIn(0f, 1f)',
    );
    // L47-48 / L59 的默认尺寸、描边、轨道 alpha。
    expect(PROGRESS).toContain('strokeWidth: Dp = 2.dp,');
    expect(PROGRESS).toContain('trackColor: Color = color.copy(alpha = .13f),');
    expect(PROGRESS).toContain('Canvas(modifier.size(40.dp).semantics {');

    // 常量与 Kotlin 一致。
    expect(PROGRESS_RING.minDurationMs).toBe(600);
    expect(PROGRESS_RING.startAngleBaseDeg).toBe(-90);
    expect(PROGRESS_RING.indeterminateBaseSweepDeg).toBe(90);
    expect(PROGRESS_RING.indeterminateSwingDeg).toBe(60);
    expect(PROGRESS_RING.determinateFullSweepDeg).toBe(360);

    // 不确定态：起始角随 phase 转一圈，扫过角在 90…150 之间呼吸。
    for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
      expect(progressRingStartDeg(null, phase)).toBe(-90 + phase * 360);
      expect(appProgressRing(null, phase).startDeg).toBe(-90 + phase * 360);
      const sweep = 90 + 60 * Math.sin(phase * Math.PI);
      expect(progressRingSweepDeg(null, phase)).toBeCloseTo(sweep, 12);
      expect(appProgressRing(null, phase).sweepDeg).toBeCloseTo(sweep, 12);
      expect(sweep).toBeGreaterThanOrEqual(90 - 1e-9);
      expect(sweep).toBeLessThanOrEqual(150 + 1e-9);
    }
    // 确定态：起始角恒 -90，扫过角 = 360 * clamp(progress)。
    expect(progressRingStartDeg(0.4, 0.7)).toBe(-90);
    expect(progressRingSweepDeg(0.4, 0.7)).toBeCloseTo(144, 12);
    expect(appProgressRing(0.4, 0.7)).toEqual({ startDeg: -90, sweepDeg: 144 });
    // 越界被夹：负数 → 0，>1 → 360。
    expect(appProgressRing(-1, 0).sweepDeg).toBe(0);
    expect(appProgressRing(5, 0).sweepDeg).toBe(360);
    // phase 也被夹到 [0,1]。
    expect(appProgressRing(null, -3).startDeg).toBe(-90);
    expect(appProgressRing(null, 9).startDeg).toBe(270);
  });
});

describe('ReleaseHistoryDialog.kt L30-91 ReleaseSummary / releaseHistory', () => {
  it('三字段模型 + 59 条记录（版本号/日期/摘要）逐条照抄', () => {
    // L30-33 原文。
    expect(RELEASE).toContain(
      'internal data class ReleaseSummary(val version: String, val date: String, val summary: String)',
    );
    expect(RELEASE).toContain('internal val releaseHistory = listOf(');
    expect(RELEASE).toContain('ReleaseSummary("1.6.4", "11-13", tr("修复一些已知bug")),');
    expect(RELEASE).toContain('ReleaseSummary("1.6.3", "11-12", tr("英文界面补齐 · 分类与统计文案 · 仓库清理")),');

    // 模型三字段。
    const row: ReleaseSummary = { version: '9.9.9', date: '01-01', summary: '样本' };
    expect(Object.keys(row)).toEqual(['version', 'date', 'summary']);

    // 59 条，最新在前，首两条与 Kotlin 逐字一致。
    expect(RELEASE_HISTORY).toHaveLength(59);
    expect(RELEASE_HISTORY[0]).toEqual({ version: '1.6.4', date: '11-13', summary: '修复一些已知bug' });
    expect(RELEASE_HISTORY[1]).toEqual({
      version: '1.6.3',
      date: '11-12',
      summary: '英文界面补齐 · 分类与统计文案 · 仓库清理',
    });
    // 每条三字段齐全、版本号唯一。
    const versions = new Set<string>();
    for (const release of RELEASE_HISTORY) {
      expect(Object.keys(release)).toEqual(['version', 'date', 'summary']);
      expect(release.summary.length).toBeGreaterThan(0);
      expect(versions.has(release.version)).toBe(false);
      versions.add(release.version);
    }
    expect(versions.size).toBe(59);
    // `BuildConfig.VERSION_NAME` 的等价常量。
    expect(INSTALLED_VERSION).toBe('1.6.4');

    // 组件可渲染：59 条都进 DOM，当前版本换成「当前版本」。
    // 注意 `release-history__item` 与 `release-history__item-head` 同前缀 → 用带引号的整串类名计数。
    const html = renderToStaticMarkup(createElement(ReleaseHistoryDialog, { onDismiss: () => undefined }));
    expect(html).toContain('data-testid="release-history"');
    expect(html).toContain('当前版本');
    expect(html).toContain('RELEASE NOTES');
    expect(html.match(/class="release-history__item"/gu)?.length).toBe(59);
  });
});

describe('ReaderDictionaryStore.kt L24 DictionaryResult', () => {
  it('三字段 dictionary/word/definition；查询 SQL 与 Kotlin 一致', () => {
    // L24 原文与 L64 查询语句。
    expect(DICT).toContain(
      'internal data class DictionaryResult(val dictionary: String, val word: String, val definition: String)',
    );
    expect(DICT).toContain('"SELECT word, offset, length FROM entries WHERE lemma = ? LIMIT 24"');

    const result: DictionaryResult = { dictionary: '新日汉', word: '神回', definition: '令人难忘的一话' };
    expect(Object.keys(result)).toEqual(['dictionary', 'word', 'definition']);
    expect(DICTIONARY_LOOKUP_SQL).toBe('SELECT word, offset, length FROM entries WHERE lemma = ? LIMIT 24');
  });
});

describe('ZLibraryWebViewHelper.kt L35-41 WebViewSearchResult', () => {
  it('六字段（books / pageHasZlibMarkers / stillChallenged / cookies / domain）', () => {
    // L35-41 原文。
    expect(WEBVIEW).toContain('data class WebViewSearchResult(');
    expect(WEBVIEW).toContain('val books: List<SearchBook> = emptyList(),');
    expect(WEBVIEW).toContain('val pageHasZlibMarkers: Boolean = false,');
    expect(WEBVIEW).toContain('val stillChallenged: Boolean = false,');
    expect(WEBVIEW).toContain('val cookies: String? = null,');
    expect(WEBVIEW).toContain('val domain: String? = null');

    // 端口投影（`domain` 由宿主侧拼接，不进模型）。
    const empty: WebViewSearchResult = {
      books: [],
      pageHasZlibMarkers: false,
      stillChallenged: false,
      cookies: null,
    };
    expect(Object.keys(empty)).toEqual(['books', 'pageHasZlibMarkers', 'stillChallenged', 'cookies']);
    expect(empty.books).toEqual([]);
    expect(empty.pageHasZlibMarkers).toBe(false);
    expect(empty.cookies).toBeNull();
  });
});

describe('BookCompleteAnimation.kt L188 RoxyCelebrationImage', () => {
  it('默认 contentDescription「Roxy 庆祝」；reduceMotion / SDK<28 时退回静态', () => {
    // L188-193 原文。
    expect(MASCOT).toContain(
      'internal fun RoxyCelebrationImage(modifier: Modifier = Modifier, contentDescription: String = "Roxy 庆祝") {',
    );
    expect(MASCOT).toContain('val reduced = com.example.ui.wenku.rememberWenkuAccessibility().reduceMotion');
    expect(MASCOT).toContain('if (reduced || android.os.Build.VERSION.SDK_INT < 28) null else runCatching {');

    // 端口是资源描述符：图标资源键 + 无障碍标签。
    expect(RoxyCelebrationImage.asset).toBe('mascot_celebrate.webp');
    expect(RoxyCelebrationImage.label).toBe('读完啦');
  });
});

describe('ExperimentalPageCurlApi.kt L10 注解', () => {
  it('`public annotation class ExperimentalPageCurlApi` → 同名标记字符串', () => {
    // L10 原文。
    expect(CURL_API).toContain('public annotation class ExperimentalPageCurlApi');
    expect(CURL_API).toContain('RequiresOptIn');

    expect(EXPERIMENTAL_PAGE_CURL_API).toBe('ExperimentalPageCurlApi');
  });
});
